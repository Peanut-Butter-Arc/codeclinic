import { z } from 'zod';
import {
  AdaptionMemoryContext,
  AdaptionStatus,
  AdaptionStatusSchema,
  AgentId,
  InferenceMode,
} from '@/lib/types/clinic';

export const DEFAULT_ADAPTION_BASE_URL = 'https://api.prod.adaptionlabs.ai/api/v1';
export const DEFAULT_ADAPTION_MODEL = 'stack/codeclinic';
const DEFAULT_ADAPTION_TIMEOUT_MS = 15_000;
const MAX_FALLBACK_REASON_LENGTH = 240;

export interface AdaptionUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface AdaptionJsonCallInput<T> {
  agent: AgentId;
  systemPrompt: string;
  userPrompt: string;
  schema: z.ZodType<T>;
  fallback: () => T;
  memoryContext?: AdaptionMemoryContext;
  temperature?: number;
  timeoutMs?: number;
}

export interface AdaptionJsonResult<T> {
  data: T;
  mode: InferenceMode;
  model: string;
  latencyMs: number;
  usage?: AdaptionUsage;
  fallbackReason?: string;
}

const ChatCompletionEnvelopeSchema = z.object({
  model: z.string().min(1).optional(),
  choices: z
    .array(
      z.object({
        message: z
          .object({
            content: z.union([
              z.string(),
              z.array(
                z.object({
                  type: z.string().optional(),
                  text: z.string().optional(),
                })
              ),
              z.null(),
            ]),
          })
          .optional(),
      })
    )
    .optional(),
  usage: z
    .object({
      prompt_tokens: z.number().optional(),
      completion_tokens: z.number().optional(),
      total_tokens: z.number().optional(),
    })
    .optional(),
});

const PLACEHOLDER_API_KEYS = new Set([
  'your_adaption_api_key_here',
  'your-adaption-api-key-here',
  'replace_me',
  'changeme',
]);

function readAdaptionConfig() {
  const rawKey = process.env.ADAPTION_API_KEY?.trim() || '';
  const apiKey = PLACEHOLDER_API_KEYS.has(rawKey.toLowerCase()) ? '' : rawKey;
  const baseUrl = (process.env.ADAPTION_BASE_URL?.trim() || DEFAULT_ADAPTION_BASE_URL).replace(
    /\/+$/,
    ''
  );
  const model = process.env.ADAPTION_MODEL?.trim() || DEFAULT_ADAPTION_MODEL;
  return { apiKey, baseUrl, model };
}

function extractSafeHost(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return parsed.host || 'api.prod.adaptionlabs.ai';
  } catch {
    return 'api.prod.adaptionlabs.ai';
  }
}

function sanitizeSecretText(message: string, apiKey: string): string {
  let clean = message;
  if (apiKey.length >= 4) {
    clean = clean.split(apiKey).join('[REDACTED]');
  }
  clean = clean.replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]');
  clean = clean.replace(/\b(?:sk|adp)[-_][A-Za-z0-9_-]{6,}\b/g, '[REDACTED]');
  clean = clean.replace(/\s+/g, ' ').trim();
  if (clean.length > MAX_FALLBACK_REASON_LENGTH) {
    return `${clean.slice(0, MAX_FALLBACK_REASON_LENGTH - 3)}...`;
  }
  return clean;
}

function extractMessageText(
  content: string | Array<{ type?: string; text?: string }> | null | undefined
): string | null {
  if (typeof content === 'string') {
    return content;
  }
  if (Array.isArray(content)) {
    const joined = content
      .map((part) => (typeof part.text === 'string' ? part.text : ''))
      .join('')
      .trim();
    return joined.length > 0 ? joined : null;
  }
  return null;
}

function extractFirstJsonObject(text: string): string | null {
  const start = text.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }

  return null;
}

function parseModelJsonContent(rawText: string): { ok: true; value: unknown } | { ok: false } {
  const trimmed = rawText.trim();
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    return { ok: true, value: JSON.parse(unfenced) };
  } catch {
    const extracted = extractFirstJsonObject(unfenced);
    if (!extracted) {
      return { ok: false };
    }
    try {
      return { ok: true, value: JSON.parse(extracted) };
    } catch {
      return { ok: false };
    }
  }
}

export function getAdaptionStatus(): AdaptionStatus {
  const { apiKey, baseUrl, model } = readAdaptionConfig();
  const configured = apiKey.length > 0;

  return AdaptionStatusSchema.parse({
    configured,
    mode: configured ? 'adaption-live' : 'clinical-offline-fallback',
    model,
    baseUrlHost: extractSafeHost(baseUrl),
  });
}

export async function callAdaptionJson<T>(
  input: AdaptionJsonCallInput<T>
): Promise<AdaptionJsonResult<T>> {
  const startedAt = performance.now();
  const { apiKey, baseUrl, model } = readAdaptionConfig();

  const makeFallback = (reason: string): AdaptionJsonResult<T> => {
    const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
    const fallbackData = input.schema.parse(input.fallback());
    return {
      data: fallbackData,
      mode: 'clinical-offline-fallback',
      model,
      latencyMs,
      fallbackReason: sanitizeSecretText(reason, apiKey),
    };
  };

  if (!apiKey) {
    return makeFallback('ADAPTION_API_KEY is not configured; using deterministic clinical synthesis.');
  }

  const composedSystemPrompt = input.memoryContext
    ? [
        input.systemPrompt.trim(),
        '',
        '## Adaption Student Memory Context',
        input.memoryContext.promptSummary,
        'Respond strictly with a single valid JSON object matching the requested schema.',
      ].join('\n')
    : [
        input.systemPrompt.trim(),
        '',
        'Respond strictly with a single valid JSON object matching the requested schema.',
      ].join('\n');

  const endpoint = `${baseUrl}/chat/completions`;
  const timeoutMs = input.timeoutMs ?? DEFAULT_ADAPTION_TIMEOUT_MS;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: input.temperature ?? 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: composedSystemPrompt },
          { role: 'user', content: input.userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      return makeFallback(`Adaption gateway returned HTTP ${response.status} for ${input.agent} agent.`);
    }

    let rawEnvelope: unknown;
    try {
      rawEnvelope = await response.json();
    } catch {
      return makeFallback('Adaption gateway returned non-JSON HTTP response body.');
    }

    const parsedEnvelope = ChatCompletionEnvelopeSchema.safeParse(rawEnvelope);
    if (!parsedEnvelope.success) {
      return makeFallback('Adaption response envelope did not match OpenAI Chat Completions format.');
    }

    const messageText = extractMessageText(parsedEnvelope.data.choices?.[0]?.message?.content);
    if (!messageText) {
      return makeFallback('Adaption response did not contain assistant message content.');
    }

    const parsedContent = parseModelJsonContent(messageText);
    if (!parsedContent.ok) {
      return makeFallback('Adaption model returned malformed JSON content.');
    }

    const validated = input.schema.safeParse(parsedContent.value);
    if (!validated.success) {
      const firstIssue = validated.error.issues[0];
      const issueSummary = firstIssue
        ? `${firstIssue.path.join('.') || 'root'}: ${firstIssue.message}`
        : 'validation error';
      return makeFallback(`Adaption JSON failed schema validation (${issueSummary}).`);
    }

    const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
    const usage = parsedEnvelope.data.usage
      ? {
          promptTokens: parsedEnvelope.data.usage.prompt_tokens,
          completionTokens: parsedEnvelope.data.usage.completion_tokens,
          totalTokens: parsedEnvelope.data.usage.total_tokens,
        }
      : undefined;

    return {
      data: validated.data,
      mode: 'adaption-live',
      model: parsedEnvelope.data.model ?? model,
      latencyMs,
      usage,
    };
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message : 'Unknown network failure';
    return makeFallback(`Adaption request failed: ${rawMsg}`);
  }
}
