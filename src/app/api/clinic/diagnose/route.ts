import { metric } from '@vercel/functions';
import { runDiagnosisPipeline } from '@/lib/agents/orchestrator';
import {
  DiagnoseRequestSchema,
  type ClinicStreamEvent,
} from '@/lib/types/clinic';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store',
} as const;

const SSE_HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
} as const;

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    metric('clinic.diagnose.runs', 1, {
      outcome: 'invalid_request',
      mode: 'unknown',
      category: 'unknown',
    });
    return Response.json(
      { error: 'Invalid JSON request body' },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const parsed = DiagnoseRequestSchema.safeParse(body);
  if (!parsed.success) {
    metric('clinic.diagnose.runs', 1, {
      outcome: 'invalid_request',
      mode: 'unknown',
      category: 'unknown',
    });
    return Response.json(
      {
        error: 'Validation failed',
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const payload = parsed.data;
  const encoder = new TextEncoder();
  const startedAt = performance.now();
  let streamClosed = request.signal.aborted;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const closeStream = (): void => {
        if (streamClosed) return;
        streamClosed = true;
        try {
          controller.close();
        } catch {
          // Stream may already be closed or cancelled by client disconnect
        }
      };

      const onAbort = (): void => {
        closeStream();
      };

      if (request.signal.aborted) {
        closeStream();
        return;
      }

      request.signal.addEventListener('abort', onAbort, { once: true });

      const enqueueEvent = (event: ClinicStreamEvent): void => {
        if (streamClosed || request.signal.aborted) return;
        const sseFrame = `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
        try {
          controller.enqueue(encoder.encode(sseFrame));
        } catch {
          streamClosed = true;
        }
      };

      try {
        const result = await runDiagnosisPipeline({
          ...payload,
          onEvent: enqueueEvent,
        });

        const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
        const tags = {
          outcome: 'success',
          mode: result.mode,
          category: result.triage.category,
        };
        metric('clinic.diagnose.runs', 1, tags);
        metric('clinic.diagnose.duration_ms', durationMs, tags);
      } catch {
        const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
        const tags = {
          outcome: 'error',
          mode: 'unknown',
          category: 'unknown',
        };
        metric('clinic.diagnose.runs', 1, tags);
        metric('clinic.diagnose.duration_ms', durationMs, tags);

        enqueueEvent({
          type: 'session_error',
          code: 'DIAGNOSIS_PIPELINE_ERROR',
          message: 'Diagnosis pipeline failed unexpectedly.',
          timestamp: new Date().toISOString(),
        });
      } finally {
        request.signal.removeEventListener('abort', onAbort);
        closeStream();
      }
    },
    cancel() {
      streamClosed = true;
    },
  });

  return new Response(stream, {
    status: 200,
    headers: SSE_HEADERS,
  });
}
