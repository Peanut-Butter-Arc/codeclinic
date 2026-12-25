import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  AdaptionStatusSchema,
  ClinicStreamEventSchema,
  VerificationSessionResultSchema,
  type ClinicStreamEvent,
} from '@/lib/types/clinic';
import { getClinicalCaseById } from '@/lib/cases/catalog';
import { createInitialProfile } from '@/lib/adaption/memory';
import * as orchestrator from '@/lib/agents/orchestrator';

const metricMock = vi.fn();
vi.mock('@vercel/functions', () => ({
  metric: (...args: unknown[]) => metricMock(...args),
}));

import { GET as getStatus } from '@/app/api/clinic/status/route';
import { POST as postDiagnose } from '@/app/api/clinic/diagnose/route';
import { POST as postVerify } from '@/app/api/clinic/verify/route';

interface ParsedSseFrame {
  event: string;
  data: ClinicStreamEvent;
}

function parseSseStreamText(raw: string): ParsedSseFrame[] {
  const frames: ParsedSseFrame[] = [];
  const normalized = raw.replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n').filter((block) => block.trim().length > 0);

  for (const block of blocks) {
    let eventName = '';
    const dataLines: string[] = [];

    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    expect(eventName.length).toBeGreaterThan(0);
    expect(dataLines.length).toBeGreaterThan(0);

    const parsedJson: unknown = JSON.parse(dataLines.join('\n'));
    const validated = ClinicStreamEventSchema.safeParse(parsedJson);
    expect(validated.success).toBe(true);
    if (validated.success) {
      expect(validated.data.type).toBe(eventName);
      frames.push({ event: eventName, data: validated.data });
    }
  }

  return frames;
}

function makeJsonRequest(url: string, body: unknown): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function makeRawRequest(url: string, rawBody: string): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: rawBody,
  });
}

describe('CodeClinic API Routes & Vercel Custom Metrics', () => {
  const originalEnv = {
    ADAPTION_API_KEY: process.env.ADAPTION_API_KEY,
    ADAPTION_BASE_URL: process.env.ADAPTION_BASE_URL,
    ADAPTION_MODEL: process.env.ADAPTION_MODEL,
  };

  beforeEach(() => {
    metricMock.mockClear();
    delete process.env.ADAPTION_API_KEY;
    delete process.env.ADAPTION_BASE_URL;
    delete process.env.ADAPTION_MODEL;
  });

  afterEach(() => {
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

  describe('GET /api/clinic/status', () => {
    it('returns sanitized AdaptionStatus without leaking ADAPTION_API_KEY when configured', async () => {
      const secretKey = 'sk-adaption-never-expose-987654321';
      process.env.ADAPTION_API_KEY = secretKey;
      process.env.ADAPTION_BASE_URL = 'https://api.prod.adaptionlabs.ai/api/v1';
      process.env.ADAPTION_MODEL = 'stack/codeclinic-pro';

      const response = await getStatus();
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('no-store');

      const rawText = await response.text();
      expect(rawText).not.toContain(secretKey);
      expect(rawText).not.toContain('Authorization');
      expect(rawText).not.toContain('Bearer');

      const parsed = AdaptionStatusSchema.safeParse(JSON.parse(rawText));
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data).toEqual({
          configured: true,
          mode: 'adaption-live',
          model: 'stack/codeclinic-pro',
          baseUrlHost: 'api.prod.adaptionlabs.ai',
        });
      }

      expect(metricMock).not.toHaveBeenCalled();
    });
  });

  describe('POST /api/clinic/diagnose', () => {
    it('returns HTTP 400 on malformed JSON and emits invalid_request metric', async () => {
      const response = await postDiagnose(
        makeRawRequest('http://localhost/api/clinic/diagnose', '{invalid-json'),
      );

      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body).toEqual({ error: 'Invalid JSON request body' });

      expect(metricMock).toHaveBeenCalledTimes(1);
      expect(metricMock).toHaveBeenCalledWith('clinic.diagnose.runs', 1, {
        outcome: 'invalid_request',
        mode: 'unknown',
        category: 'unknown',
      });
    });

    it('returns HTTP 400 on invalid payload (empty code or missing functionName)', async () => {
      const emptyCodeRes = await postDiagnose(
        makeJsonRequest('http://localhost/api/clinic/diagnose', {
          code: '   ',
          functionName: 'foo',
        }),
      );
      expect(emptyCodeRes.status).toBe(400);
      const emptyCodeBody = await emptyCodeRes.json();
      expect(emptyCodeBody.error).toBe('Validation failed');
      expect(emptyCodeBody.details?.code).toBeDefined();

      const missingFnRes = await postDiagnose(
        makeJsonRequest('http://localhost/api/clinic/diagnose', {
          code: 'function foo() { return 1; }',
        }),
      );
      expect(missingFnRes.status).toBe(400);
      const missingFnBody = await missingFnRes.json();
      expect(missingFnBody.error).toBe('Validation failed');
      expect(missingFnBody.details?.functionName).toBeDefined();

      expect(metricMock).toHaveBeenCalledTimes(2);
      for (const call of metricMock.mock.calls) {
        expect(call).toEqual([
          'clinic.diagnose.runs',
          1,
          {
            outcome: 'invalid_request',
            mode: 'unknown',
            category: 'unknown',
          },
        ]);
      }
    });

    it('streams valid SSE ClinicStreamEvents ending with session_complete for closure-timer-queue and emits bounded metrics', async () => {
      const closureCase = getClinicalCaseById('closure-timer-queue')!;
      const profile = createInitialProfile('student-private-id-123');

      const response = await postDiagnose(
        makeJsonRequest('http://localhost/api/clinic/diagnose', {
          code: closureCase.buggyCode,
          functionName: closureCase.functionName,
          caseId: closureCase.id,
          studentProfile: profile,
        }),
      );

      expect(response.status).toBe(200);
      expect(response.headers.get('Content-Type')).toBe('text/event-stream; charset=utf-8');
      expect(response.headers.get('Cache-Control')).toBe('no-cache, no-transform');
      expect(response.headers.get('Connection')).toBe('keep-alive');
      expect(response.headers.get('X-Accel-Buffering')).toBe('no');

      const rawSse = await response.text();
      const frames = parseSseStreamText(rawSse);
      expect(frames.length).toBeGreaterThanOrEqual(8);
      expect(frames[0]?.event).toBe('adaption_memory_loaded');
      expect(frames[frames.length - 1]?.event).toBe('session_complete');

      const finalEvent = frames[frames.length - 1]?.data;
      expect(finalEvent?.type).toBe('session_complete');
      if (finalEvent?.type === 'session_complete') {
        expect(finalEvent.diagnosis.triage.category).toBe('CLOSURE_CAPTURE_LOOP');
        expect(finalEvent.mode).toBe('clinical-offline-fallback');
      }

      expect(metricMock).toHaveBeenCalledWith('clinic.diagnose.runs', 1, {
        outcome: 'success',
        mode: 'clinical-offline-fallback',
        category: 'CLOSURE_CAPTURE_LOOP',
      });
      const durationCall = metricMock.mock.calls.find(
        (call) => call[0] === 'clinic.diagnose.duration_ms',
      );
      expect(durationCall).toBeDefined();
      expect(typeof durationCall?.[1]).toBe('number');
      expect(durationCall?.[1]).toBeGreaterThanOrEqual(0);
      expect(durationCall?.[2]).toEqual({
        outcome: 'success',
        mode: 'clinical-offline-fallback',
        category: 'CLOSURE_CAPTURE_LOOP',
      });

      const serializedMetrics = JSON.stringify(metricMock.mock.calls);
      expect(serializedMetrics).not.toContain(closureCase.buggyCode);
      expect(serializedMetrics).not.toContain('student-private-id-123');
    });

    it('handles custom JS with a syntax error cleanly via SSE session_complete with zero HTTP 500', async () => {
      const brokenCustomCode = `function brokenSum(nums) {
  for (let i = 0; i < nums.length; i++ {
    return nums[i];
  }
}`;

      const response = await postDiagnose(
        makeJsonRequest('http://localhost/api/clinic/diagnose', {
          code: brokenCustomCode,
          functionName: 'brokenSum',
          caseId: 'custom',
          description: 'Sum array elements',
        }),
      );

      expect(response.status).toBe(200);
      const rawSse = await response.text();
      const frames = parseSseStreamText(rawSse);

      const lastFrame = frames[frames.length - 1]?.data;
      expect(lastFrame?.type).toBe('session_complete');
      if (lastFrame?.type === 'session_complete') {
        expect(lastFrame.diagnosis.triage.category).toBe('SYNTAX_OR_RUNTIME');
        expect(lastFrame.diagnosis.testbench.cases[0]?.status).toBe('syntax_error');
      }

      expect(metricMock).toHaveBeenCalledWith('clinic.diagnose.runs', 1, {
        outcome: 'success',
        mode: 'clinical-offline-fallback',
        category: 'SYNTAX_OR_RUNTIME',
      });
    });

    it('emits sanitized session_error event and error metrics on unexpected pipeline exception', async () => {
      const secretKey = 'sk-adaption-secret-in-crash-xyz';
      process.env.ADAPTION_API_KEY = secretKey;
      vi.spyOn(orchestrator, 'runDiagnosisPipeline').mockRejectedValueOnce(
        new Error(`Bearer ${secretKey} failed at C:\\internal\\secret.ts:42`),
      );

      const closureCase = getClinicalCaseById('closure-timer-queue')!;
      const response = await postDiagnose(
        makeJsonRequest('http://localhost/api/clinic/diagnose', {
          code: closureCase.buggyCode,
          functionName: closureCase.functionName,
          caseId: closureCase.id,
        }),
      );

      expect(response.status).toBe(200);
      const rawSse = await response.text();
      expect(rawSse).not.toContain(secretKey);
      expect(rawSse).not.toContain('secret.ts');
      expect(rawSse).not.toContain('Bearer');

      const frames = parseSseStreamText(rawSse);
      expect(frames).toHaveLength(1);
      expect(frames[0]?.event).toBe('session_error');

      expect(metricMock).toHaveBeenCalledWith('clinic.diagnose.runs', 1, {
        outcome: 'error',
        mode: 'unknown',
        category: 'unknown',
      });
      const durationCall = metricMock.mock.calls.find(
        (call) => call[0] === 'clinic.diagnose.duration_ms',
      );
      expect(durationCall?.[2]).toEqual({
        outcome: 'error',
        mode: 'unknown',
        category: 'unknown',
      });
    });
  });

  describe('POST /api/clinic/verify', () => {
    it('returns HTTP 400 on malformed JSON or invalid payload and emits invalid_request metric', async () => {
      const malformedRes = await postVerify(
        makeRawRequest('http://localhost/api/clinic/verify', '{not-json'),
      );
      expect(malformedRes.status).toBe(400);
      expect(await malformedRes.json()).toEqual({ error: 'Invalid JSON request body' });

      const invalidRes = await postVerify(
        makeJsonRequest('http://localhost/api/clinic/verify', {
          code: '',
          functionName: '',
        }),
      );
      expect(invalidRes.status).toBe(400);
      const invalidBody = await invalidRes.json();
      expect(invalidBody.error).toBe('Validation failed');
      expect(invalidBody.details).toBeDefined();

      expect(metricMock).toHaveBeenCalledTimes(2);
      for (const call of metricMock.mock.calls) {
        expect(call).toEqual([
          'clinic.verify.runs',
          1,
          {
            outcome: 'invalid_request',
            mode: 'unknown',
            category: 'unknown',
          },
        ]);
      }
    });

    it('flags hardcodingDetected: true when visible outputs are hardcoded and withholds mastery credit', async () => {
      const bsearchCase = getClinicalCaseById('binary-search-boundary')!;
      const hardcodedCode = `function binarySearchIndex(nums, target) {
  if (nums.length === 1 && target === 7) return 0;
  if (nums.length === 5 && target === 16) return 4;
  if (nums.length === 5 && target === 5) return 1;
  return -999;
}`;

      const response = await postVerify(
        makeJsonRequest('http://localhost/api/clinic/verify', {
          code: hardcodedCode,
          functionName: bsearchCase.functionName,
          caseId: bsearchCase.id,
          category: bsearchCase.category,
          hintsUsed: 1,
          studentProfile: createInitialProfile('student-hardcode-id'),
        }),
      );

      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      const body = await response.json();
      const parsed = VerificationSessionResultSchema.safeParse(body);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.verifier.hardcodingDetected).toBe(true);
        expect(parsed.data.verifier.allPassed).toBe(false);
        expect(parsed.data.verifier.masteryDelta.delta).toBe(0);
        expect(parsed.data.updatedProfile.sessionsCompleted).toBe(0);
      }

      expect(metricMock).toHaveBeenCalledWith('clinic.verify.runs', 1, {
        outcome: 'hardcoded',
        mode: 'clinical-offline-fallback',
        category: 'BOUNDARY_OFF_BY_ONE',
      });
      const serializedMetrics = JSON.stringify(metricMock.mock.calls);
      expect(serializedMetrics).not.toContain(hardcodedCode);
      expect(serializedMetrics).not.toContain('student-hardcode-id');
    });

    it('awards positive mastery delta and returns updatedProfile for genuine referenceSolution with bounded metrics', async () => {
      const bsearchCase = getClinicalCaseById('binary-search-boundary')!;
      const studentId = 'student-secret-uuid-9999';

      const response = await postVerify(
        makeJsonRequest('http://localhost/api/clinic/verify', {
          code: bsearchCase.referenceSolution,
          functionName: bsearchCase.functionName,
          caseId: bsearchCase.id,
          category: bsearchCase.category,
          hintsUsed: 1,
          studentProfile: createInitialProfile(studentId),
        }),
      );

      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('no-store');

      const body = await response.json();
      const parsed = VerificationSessionResultSchema.safeParse(body);
      expect(parsed.success).toBe(true);
      if (parsed.success) {
        expect(parsed.data.verifier.allPassed).toBe(true);
        expect(parsed.data.verifier.hardcodingDetected).toBe(false);
        expect(parsed.data.verifier.masteryDelta.delta).toBeGreaterThan(0);
        expect(parsed.data.updatedProfile.sessionsCompleted).toBe(1);
        expect(parsed.data.updatedProfile.masteryByCategory.BOUNDARY_OFF_BY_ONE).toBe(
          parsed.data.verifier.masteryDelta.newScore,
        );
      }

      expect(metricMock).toHaveBeenCalledWith('clinic.verify.runs', 1, {
        outcome: 'passed',
        mode: 'clinical-offline-fallback',
        category: 'BOUNDARY_OFF_BY_ONE',
      });
      const durationCall = metricMock.mock.calls.find(
        (call) => call[0] === 'clinic.verify.duration_ms',
      );
      expect(durationCall).toBeDefined();
      expect(typeof durationCall?.[1]).toBe('number');
      expect(durationCall?.[1]).toBeGreaterThanOrEqual(0);
      expect(durationCall?.[2]).toEqual({
        outcome: 'passed',
        mode: 'clinical-offline-fallback',
        category: 'BOUNDARY_OFF_BY_ONE',
      });

      const serializedMetrics = JSON.stringify(metricMock.mock.calls);
      expect(serializedMetrics).not.toContain(bsearchCase.referenceSolution);
      expect(serializedMetrics).not.toContain(studentId);
      expect(serializedMetrics).not.toContain('studentId');
      expect(serializedMetrics).not.toContain('function binarySearchIndex');
    });

    it('returns sanitized HTTP 500 and emits error metrics on unexpected pipeline exception', async () => {
      const secretKey = 'sk-adaption-verify-crash-secret';
      process.env.ADAPTION_API_KEY = secretKey;
      vi.spyOn(orchestrator, 'runVerificationPipeline').mockRejectedValueOnce(
        new Error(`Crash with ${secretKey} at stack line`),
      );

      const bsearchCase = getClinicalCaseById('binary-search-boundary')!;
      const response = await postVerify(
        makeJsonRequest('http://localhost/api/clinic/verify', {
          code: bsearchCase.buggyCode,
          functionName: bsearchCase.functionName,
          caseId: bsearchCase.id,
        }),
      );

      expect(response.status).toBe(500);
      const rawText = await response.text();
      expect(rawText).not.toContain(secretKey);
      expect(rawText).not.toContain('stack line');
      expect(JSON.parse(rawText)).toEqual({
        error: 'Verification pipeline failed unexpectedly.',
      });

      expect(metricMock).toHaveBeenCalledWith('clinic.verify.runs', 1, {
        outcome: 'error',
        mode: 'unknown',
        category: 'unknown',
      });
      const durationCall = metricMock.mock.calls.find(
        (call) => call[0] === 'clinic.verify.duration_ms',
      );
      expect(durationCall?.[2]).toEqual({
        outcome: 'error',
        mode: 'unknown',
        category: 'unknown',
      });
    });
  });
});
