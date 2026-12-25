import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { z } from 'zod';
import { AdaptionStatusSchema } from '@/lib/types/clinic';
import { callAdaptionJson, getAdaptionStatus } from '@/lib/adaption/client';
import { buildAdaptionMemoryContext, createInitialProfile } from '@/lib/adaption/memory';

const SampleResponseSchema = z.object({
  diagnosis: z.string().min(1),
  confidence: z.number().min(0).max(1),
});

describe('adaption gateway client', () => {
  const originalEnv = {
    ADAPTION_API_KEY: process.env.ADAPTION_API_KEY,
    ADAPTION_BASE_URL: process.env.ADAPTION_BASE_URL,
    ADAPTION_MODEL: process.env.ADAPTION_MODEL,
  };

  beforeEach(() => {
    delete process.env.ADAPTION_API_KEY;
    delete process.env.ADAPTION_BASE_URL;
    delete process.env.ADAPTION_MODEL;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();

    if (originalEnv.ADAPTION_API_KEY === undefined) {
      delete process.env.ADAPTION_API_KEY;
    } else {
      process.env.ADAPTION_API_KEY = originalEnv.ADAPTION_API_KEY;
    }

    if (originalEnv.ADAPTION_BASE_URL === undefined) {
      delete process.env.ADAPTION_BASE_URL;
    } else {
      process.env.ADAPTION_BASE_URL = originalEnv.ADAPTION_BASE_URL;
    }

    if (originalEnv.ADAPTION_MODEL === undefined) {
      delete process.env.ADAPTION_MODEL;
    } else {
      process.env.ADAPTION_MODEL = originalEnv.ADAPTION_MODEL;
    }
  });

  it('returns clinical-offline-fallback when ADAPTION_API_KEY is missing without throwing', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const result = await callAdaptionJson({
      agent: 'triage',
      systemPrompt: 'Classify the bug.',
      userPrompt: 'for (var i = 0; i < 3; i++) {}',
      schema: SampleResponseSchema,
      fallback: () => ({ diagnosis: 'offline-closure-bug', confidence: 0.85 }),
    });

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.mode).toBe('clinical-offline-fallback');
    expect(result.model).toBe('stack/codeclinic');
    expect(result.data).toEqual({ diagnosis: 'offline-closure-bug', confidence: 0.85 });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.fallbackReason).toBeTruthy();
  });

  it('calls OpenAI-compatible chat/completions endpoint with Authorization header and parses Zod JSON into adaption-live', async () => {
    process.env.ADAPTION_API_KEY = 'sk-adaption-test-secret-999';
    process.env.ADAPTION_BASE_URL = 'https://api.prod.adaptionlabs.ai/api/v1/';
    process.env.ADAPTION_MODEL = 'stack/codeclinic-v2';

    const memoryContext = buildAdaptionMemoryContext(
      createInitialProfile('student-live'),
      'CLOSURE_CAPTURE_LOOP'
    );

    const capturedRequests: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      capturedRequests.push({ url: String(input), init });
      return new Response(
        JSON.stringify({
          id: 'chatcmpl-123',
          model: 'stack/codeclinic-v2',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: '```json\n{"diagnosis":"Shared var loop binding","confidence":0.96}\n```',
              },
            },
          ],
          usage: {
            prompt_tokens: 140,
            completion_tokens: 32,
            total_tokens: 172,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await callAdaptionJson({
      agent: 'triage',
      systemPrompt: 'You are TriageAgent.',
      userPrompt: 'Analyze this JS snippet.',
      schema: SampleResponseSchema,
      memoryContext,
      fallback: () => ({ diagnosis: 'fallback', confidence: 0.5 }),
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(capturedRequests[0]?.url).toBe('https://api.prod.adaptionlabs.ai/api/v1/chat/completions');
    expect(capturedRequests[0]?.init?.method).toBe('POST');

    const headers = new Headers(capturedRequests[0]?.init?.headers);
    expect(headers.get('Authorization')).toBe('Bearer sk-adaption-test-secret-999');
    expect(headers.get('Content-Type')).toBe('application/json');

    const sentBody = JSON.parse(String(capturedRequests[0]?.init?.body));
    expect(sentBody.model).toBe('stack/codeclinic-v2');
    expect(sentBody.response_format).toEqual({ type: 'json_object' });
    expect(sentBody.messages[0].role).toBe('system');
    expect(sentBody.messages[0].content).toContain(memoryContext.promptSummary);

    expect(result.mode).toBe('adaption-live');
    expect(result.model).toBe('stack/codeclinic-v2');
    expect(result.data).toEqual({ diagnosis: 'Shared var loop binding', confidence: 0.96 });
    expect(result.usage).toEqual({
      promptTokens: 140,
      completionTokens: 32,
      totalTokens: 172,
    });
    expect(result.fallbackReason).toBeUndefined();
  });

  it('falls back cleanly on HTTP 500, malformed JSON, schema mismatch, or network error and never exposes API key', async () => {
    const secretKey = 'sk-adaption-ultra-secret-do-not-leak';
    process.env.ADAPTION_API_KEY = secretKey;

    // 1. HTTP 500 echoing the key in error body
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(`Upstream failure for Bearer ${secretKey}`, { status: 500 }))
    );
    const http500Result = await callAdaptionJson({
      agent: 'socratic',
      systemPrompt: 'Generate hints.',
      userPrompt: 'Code',
      schema: SampleResponseSchema,
      fallback: () => ({ diagnosis: 'fallback-500', confidence: 0.7 }),
    });
    expect(http500Result.mode).toBe('clinical-offline-fallback');
    expect(http500Result.data.diagnosis).toBe('fallback-500');
    expect(http500Result.fallbackReason).toContain('500');
    expect(JSON.stringify(http500Result)).not.toContain(secretKey);

    // 2. Malformed JSON in choices[0].message.content
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              choices: [{ message: { content: 'Sure! Here is broken json: {diagnosis: ' } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
      )
    );
    const malformedResult = await callAdaptionJson({
      agent: 'triage',
      systemPrompt: 'Classify.',
      userPrompt: 'Code',
      schema: SampleResponseSchema,
      fallback: () => ({ diagnosis: 'fallback-malformed', confidence: 0.65 }),
    });
    expect(malformedResult.mode).toBe('clinical-offline-fallback');
    expect(malformedResult.data.diagnosis).toBe('fallback-malformed');
    expect(malformedResult.fallbackReason).toBeTruthy();
    expect(JSON.stringify(malformedResult)).not.toContain(secretKey);

    // 3. Valid JSON that fails Zod schema validation
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              choices: [{ message: { content: JSON.stringify({ diagnosis: '', confidence: 42 }) } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
      )
    );
    const invalidSchemaResult = await callAdaptionJson({
      agent: 'verifier',
      systemPrompt: 'Verify.',
      userPrompt: 'Code',
      schema: SampleResponseSchema,
      fallback: () => ({ diagnosis: 'fallback-zod', confidence: 0.6 }),
    });
    expect(invalidSchemaResult.mode).toBe('clinical-offline-fallback');
    expect(invalidSchemaResult.data.diagnosis).toBe('fallback-zod');
    expect(invalidSchemaResult.fallbackReason?.toLowerCase()).toContain('schema');
    expect(JSON.stringify(invalidSchemaResult)).not.toContain(secretKey);

    // 4. Thrown network error accidentally containing the Authorization token
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error(`ECONNRESET with header Authorization: Bearer ${secretKey}`);
      })
    );
    const networkErrResult = await callAdaptionJson({
      agent: 'testbench',
      systemPrompt: 'Synthesize tests.',
      userPrompt: 'Code',
      schema: SampleResponseSchema,
      fallback: () => ({ diagnosis: 'fallback-net', confidence: 0.55 }),
    });
    expect(networkErrResult.mode).toBe('clinical-offline-fallback');
    expect(networkErrResult.data.diagnosis).toBe('fallback-net');
    expect(networkErrResult.fallbackReason).toBeTruthy();
    expect(JSON.stringify(networkErrResult)).not.toContain(secretKey);
  });

  it('getAdaptionStatus reports sanitized config and never returns raw key value', () => {
    const unconfigured = getAdaptionStatus();
    expect(AdaptionStatusSchema.safeParse(unconfigured).success).toBe(true);
    expect(unconfigured).toEqual({
      configured: false,
      mode: 'clinical-offline-fallback',
      model: 'stack/codeclinic',
      baseUrlHost: 'api.prod.adaptionlabs.ai',
    });

    const rawSecret = 'sk-live-never-expose-me-777';
    process.env.ADAPTION_API_KEY = rawSecret;
    process.env.ADAPTION_BASE_URL = 'https://user:secretpass@adaption.example.com/api/v1';
    process.env.ADAPTION_MODEL = 'stack/custom-clinic';

    const configured = getAdaptionStatus();
    expect(AdaptionStatusSchema.safeParse(configured).success).toBe(true);
    expect(configured).toEqual({
      configured: true,
      mode: 'adaption-live',
      model: 'stack/custom-clinic',
      baseUrlHost: 'adaption.example.com',
    });
    expect(JSON.stringify(configured)).not.toContain(rawSecret);
    expect(JSON.stringify(configured)).not.toContain('secretpass');

    process.env.ADAPTION_API_KEY = 'your_adaption_api_key_here';
    const placeholder = getAdaptionStatus();
    expect(placeholder.configured).toBe(false);
    expect(placeholder.mode).toBe('clinical-offline-fallback');
  });
});
