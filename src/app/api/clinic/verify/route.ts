import { metric } from '@vercel/functions';
import { runVerificationPipeline } from '@/lib/agents/orchestrator';
import { VerifyRequestSchema } from '@/lib/types/clinic';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store',
} as const;

export async function POST(request: Request): Promise<Response> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    metric('clinic.verify.runs', 1, {
      outcome: 'invalid_request',
      mode: 'unknown',
      category: 'unknown',
    });
    return Response.json(
      { error: 'Invalid JSON request body' },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const parsed = VerifyRequestSchema.safeParse(body);
  if (!parsed.success) {
    metric('clinic.verify.runs', 1, {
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

  const startedAt = performance.now();
  try {
    const result = await runVerificationPipeline(parsed.data);
    const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
    const outcome = result.verifier.hardcodingDetected
      ? 'hardcoded'
      : result.verifier.allPassed
        ? 'passed'
        : 'failed';
    const tags = {
      outcome,
      mode: result.mode,
      category: result.verifier.masteryDelta.category,
    };

    metric('clinic.verify.runs', 1, tags);
    metric('clinic.verify.duration_ms', durationMs, tags);

    return Response.json(result, {
      status: 200,
      headers: NO_STORE_HEADERS,
    });
  } catch {
    const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
    const tags = {
      outcome: 'error',
      mode: 'unknown',
      category: 'unknown',
    };

    metric('clinic.verify.runs', 1, tags);
    metric('clinic.verify.duration_ms', durationMs, tags);

    return Response.json(
      { error: 'Verification pipeline failed unexpectedly.' },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
