import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  ClinicStreamEventSchema,
  DiagnosisSessionResultSchema,
  VerificationSessionResultSchema,
  type ClinicStreamEvent,
} from '@/lib/types/clinic';
import { getClinicalCaseById, CLINICAL_CASES } from '@/lib/cases/catalog';
import { createInitialProfile } from '@/lib/adaption/memory';
import {
  runDiagnosisPipeline,
  runVerificationPipeline,
} from '@/lib/agents/orchestrator';
import { runTriageAgent } from '@/lib/agents/triage';

describe('4-Agent Clinical Rounds & Orchestrator', () => {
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

  it('runs Triage -> TestBench -> Socratic in exact order for closure-timer-queue and emits valid stream events', async () => {
    const closureCase = getClinicalCaseById('closure-timer-queue');
    expect(closureCase).toBeDefined();

    const events: ClinicStreamEvent[] = [];
    const profile = createInitialProfile('student-closure');

    const result = await runDiagnosisPipeline({
      code: closureCase!.buggyCode,
      functionName: closureCase!.functionName,
      caseId: closureCase!.id,
      studentProfile: profile,
      onEvent: (event) => {
        const parsed = ClinicStreamEventSchema.safeParse(event);
        expect(parsed.success).toBe(true);
        events.push(event);
      },
    });

    expect(DiagnosisSessionResultSchema.safeParse(result).success).toBe(true);
    expect(result.mode).toBe('clinical-offline-fallback');
    expect(result.retriesUsed).toBe(0);

    // Exact agent lifecycle ordering
    const eventSequence = events.map((e) => {
      if (e.type === 'agent_start') return `start:${e.agent}:${e.attempt}`;
      if (e.type === 'agent_complete') return `complete:${e.agent}`;
      if (e.type === 'agent_handoff') return `handoff:${e.from}->${e.to}`;
      if (e.type === 'agent_retry') return `retry:${e.from}->${e.to}:${e.attempt}`;
      return e.type;
    });

    expect(eventSequence).toEqual([
      'adaption_memory_loaded',
      'start:triage:1',
      'complete:triage',
      'handoff:triage->testbench',
      'start:testbench:1',
      'complete:testbench',
      'handoff:testbench->socratic',
      'start:socratic:1',
      'complete:socratic',
      'session_complete',
    ]);

    // Triage diagnosis accuracy
    expect(result.triage.category).toBe('CLOSURE_CAPTURE_LOOP');
    expect(result.triage.suspectLines.length).toBeGreaterThan(0);
    expect(result.triage.astSignals.length).toBeGreaterThan(0);

    // TestBench reproduced real failure in isolated sandbox
    expect(result.testbench.reproducedFailure).toBe(true);
    expect(result.testbench.needsTriageRetry).toBe(false);
    expect(result.testbench.failingCase).toBeTruthy();
    expect(result.testbench.failingCase?.passed).toBe(false);

    // Socratic 3-tier progressive ladder with diagram steps and no leak
    expect(result.socratic.tiers).toHaveLength(3);
    expect(result.socratic.tiers.map((t) => t.level)).toEqual([1, 2, 3]);
    expect(result.socratic.diagramSteps.length).toBeGreaterThanOrEqual(3);
    expect(result.socratic.forbiddenLeakDetected).toBe(false);
    expect(result.socratic.tiers[0].prompt).not.toContain('for (let i = 0');
    expect(result.socratic.tiers[2].codeSnippet ?? '').toMatch(/TODO|___/);
  });

  it('classifies all 5 curated clinical cases to their matching MisconceptionCategory in offline fallback', async () => {
    const profile = createInitialProfile('student-catalog');
    for (const clinicalCase of CLINICAL_CASES) {
      const exec = await runTriageAgent({
        code: clinicalCase.buggyCode,
        functionName: clinicalCase.functionName,
        clinicalCase,
        memoryContext: {
          studentId: profile.studentId,
          sessionsCompleted: 0,
          recurringCategories: [],
          categoryMastery: 0,
          preferredHintStyle: 'visual',
          firstTryFixRate: 0,
          promptSummary: 'New student session.',
        },
      });
      expect(exec.output.category).toBe(clinicalCase.category);
      expect(exec.output.suspectLines.length).toBeGreaterThan(0);
      expect(exec.mode).toBe('clinical-offline-fallback');
    }
  });

  it('triggers agent_retry from testbench to triage when initial tests pass unexpectedly and terminates at retriesUsed === 1', async () => {
    const closureCase = getClinicalCaseById('closure-timer-queue')!;
    const events: ClinicStreamEvent[] = [];

    const result = await runDiagnosisPipeline({
      code: closureCase.referenceSolution,
      functionName: closureCase.functionName,
      caseId: closureCase.id,
      studentProfile: createInitialProfile('student-retry'),
      onEvent: (event) => {
        expect(ClinicStreamEventSchema.safeParse(event).success).toBe(true);
        events.push(event);
      },
    });

    expect(DiagnosisSessionResultSchema.safeParse(result).success).toBe(true);
    expect(result.retriesUsed).toBe(1);
    expect(result.testbench.needsTriageRetry).toBe(false);

    const retryEvents = events.filter((e) => e.type === 'agent_retry');
    expect(retryEvents).toHaveLength(1);
    expect(retryEvents[0]).toMatchObject({
      type: 'agent_retry',
      from: 'testbench',
      to: 'triage',
      attempt: 1,
    });

    const eventSequence = events.map((e) => {
      if (e.type === 'agent_start') return `start:${e.agent}:${e.attempt}`;
      if (e.type === 'agent_complete') return `complete:${e.agent}`;
      if (e.type === 'agent_handoff') return `handoff:${e.from}->${e.to}`;
      if (e.type === 'agent_retry') return `retry:${e.from}->${e.to}:${e.attempt}`;
      return e.type;
    });

    expect(eventSequence).toEqual([
      'adaption_memory_loaded',
      'start:triage:1',
      'complete:triage',
      'handoff:triage->testbench',
      'start:testbench:1',
      'complete:testbench',
      'retry:testbench->triage:1',
      'start:triage:2',
      'complete:triage',
      'handoff:triage->testbench',
      'start:testbench:2',
      'complete:testbench',
      'handoff:testbench->socratic',
      'start:socratic:1',
      'complete:socratic',
      'session_complete',
    ]);
  });

  it('enforces No-Solution-Leak guardrail on SocraticMentorAgent even when Adaption live response leaks full solution in Tier 1 & Tier 2', async () => {
    process.env.ADAPTION_API_KEY = 'sk-adaption-test-leak-guardrail';
    const closureCase = getClinicalCaseById('closure-timer-queue')!;

    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}'));
      const systemPrompt = String(body.messages?.[0]?.content ?? '');

      if (systemPrompt.includes('TriageAgent')) {
        return new Response(
          JSON.stringify({
            model: 'stack/codeclinic-live',
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    category: 'CLOSURE_CAPTURE_LOOP',
                    confidence: 0.94,
                    suspectLines: [5, 6],
                    brokenMentalModel: 'var creates one function-scoped binding shared by closures.',
                    correctMentalModel: 'let creates a fresh lexical binding per iteration.',
                    diagnosisSummary: 'All queued handlers share the final value of var i.',
                    astSignals: ['var-loop-counter', 'closure-in-loop'],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (systemPrompt.includes('SocraticMentorAgent')) {
        return new Response(
          JSON.stringify({
            model: 'stack/codeclinic-live',
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    openingQuestion: 'Why did all three callbacks return the same index?',
                    tiers: [
                      {
                        level: 1,
                        label: 'Observe',
                        prompt: `Look at what changed here:\n\`\`\`js\n${closureCase.referenceSolution}\n\`\`\`\nWhat does i equal once the loop finishes?`,
                        codeSnippet: closureCase.referenceSolution,
                      },
                      {
                        level: 2,
                        label: 'Mental Model',
                        prompt: `Compare your loop with this fixed version:\n\`\`\`js\n${closureCase.referenceSolution}\n\`\`\`\nHow many bindings exist?`,
                      },
                      {
                        level: 3,
                        label: 'Constrained Scaffold',
                        prompt: 'Adjust the loop declaration to create a per-iteration binding.',
                        codeSnippet:
                          'for (/* TODO: per-iteration binding */ i = 0; i < tasks.length; i++) {\n  handlers.push(() => i + ":" + tasks[i]);\n}',
                      },
                    ],
                    diagramSteps: [
                      {
                        step: 1,
                        title: 'Shared binding',
                        stateLabel: 'var i = 3',
                        explanation: 'All handlers read the same slot.',
                        kind: 'bug',
                      },
                    ],
                    forbiddenLeakDetected: false,
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(
        JSON.stringify({
          model: 'stack/codeclinic-live',
          choices: [{ message: { content: '{}' } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    vi.stubGlobal('fetch', fetchMock);

    const result = await runDiagnosisPipeline({
      code: closureCase.buggyCode,
      functionName: closureCase.functionName,
      caseId: closureCase.id,
      studentProfile: createInitialProfile('student-guardrail'),
    });

    expect(result.mode).toBe('adaption-live');
    expect(result.socratic.forbiddenLeakDetected).toBe(true);
    expect(result.socratic.tiers[0].prompt).toContain('What does i equal once the loop finishes?');
    expect(result.socratic.tiers[0].prompt).not.toContain('for (let i = 0');
    expect(result.socratic.tiers[0].codeSnippet).toBeUndefined();
    expect(result.socratic.tiers[1].prompt).toContain('How many bindings exist?');
    expect(result.socratic.tiers[1].prompt).not.toContain('for (let i = 0');
    expect(result.socratic.tiers[2].codeSnippet).toContain('TODO');
  });

  it('detects hardcoded fix in VerifierAgent and withholds mastery credit', async () => {
    const bsearchCase = getClinicalCaseById('binary-search-boundary')!;
    const hardcodedFix = `function binarySearchIndex(nums, target) {
  if (nums.length === 1 && target === 7) return 0;
  if (nums.length === 5 && target === 16) return 4;
  if (nums.length === 5 && target === 5) return 1;
  return -999;
}`;

    const initialProfile = createInitialProfile('student-hardcode');
    const result = await runVerificationPipeline({
      code: hardcodedFix,
      functionName: bsearchCase.functionName,
      caseId: bsearchCase.id,
      category: bsearchCase.category,
      hintsUsed: 1,
      studentProfile: initialProfile,
    });

    expect(VerificationSessionResultSchema.safeParse(result).success).toBe(true);
    expect(result.verifier.visiblePassed).toBe(result.verifier.visibleTotal);
    expect(result.verifier.hiddenPassed).toBeLessThan(result.verifier.hiddenTotal);
    expect(result.verifier.hardcodingDetected).toBe(true);
    expect(result.verifier.allPassed).toBe(false);
    expect(result.verifier.masteryDelta.delta).toBe(0);
    expect(result.updatedProfile.sessionsCompleted).toBe(0);
    expect(JSON.stringify(result.verifier)).not.toContain(bsearchCase.referenceSolution);
  });

  it('awards mastery delta and updates StudentMemoryProfile when genuine referenceSolution passes all visible and hidden tests', async () => {
    const bsearchCase = getClinicalCaseById('binary-search-boundary')!;
    const initialProfile = createInitialProfile('student-genuine');

    const result = await runVerificationPipeline({
      code: bsearchCase.referenceSolution,
      functionName: bsearchCase.functionName,
      caseId: bsearchCase.id,
      category: bsearchCase.category,
      hintsUsed: 1,
      studentProfile: initialProfile,
    });

    expect(VerificationSessionResultSchema.safeParse(result).success).toBe(true);
    expect(result.verifier.visiblePassed).toBe(result.verifier.visibleTotal);
    expect(result.verifier.hiddenPassed).toBe(result.verifier.hiddenTotal);
    expect(result.verifier.hardcodingDetected).toBe(false);
    expect(result.verifier.allPassed).toBe(true);
    expect(result.verifier.masteryDelta.delta).toBeGreaterThan(0);
    expect(result.updatedProfile.sessionsCompleted).toBe(1);
    expect(result.updatedProfile.masteryByCategory.BOUNDARY_OFF_BY_ONE).toBe(
      result.verifier.masteryDelta.newScore,
    );
    expect(result.updatedProfile.recentMisconceptions).toHaveLength(1);
    expect(result.updatedProfile.recentMisconceptions[0]?.resolved).toBe(true);
    expect(JSON.stringify(result.verifier)).not.toContain(bsearchCase.referenceSolution);
  });

  it('handles custom JS code with syntax error cleanly without throwing', async () => {
    const brokenCustomCode = `function brokenSum(nums) {
  let total = 0;
  for (let i = 0; i < nums.length; i++ {
    total += nums[i];
  }
  return total;
}`;

    const events: ClinicStreamEvent[] = [];
    const result = await runDiagnosisPipeline({
      code: brokenCustomCode,
      functionName: 'brokenSum',
      caseId: 'custom',
      description: 'Sum numbers in an array.',
      studentProfile: createInitialProfile('student-syntax'),
      onEvent: (event) => {
        expect(ClinicStreamEventSchema.safeParse(event).success).toBe(true);
        events.push(event);
      },
    });

    expect(DiagnosisSessionResultSchema.safeParse(result).success).toBe(true);
    expect(result.triage.category).toBe('SYNTAX_OR_RUNTIME');
    expect(result.testbench.reproducedFailure).toBe(true);
    expect(result.testbench.cases.length).toBeGreaterThan(0);
    expect(result.testbench.cases[0]?.status).toBe('syntax_error');
    expect(result.socratic.tiers).toHaveLength(3);
    expect(result.socratic.forbiddenLeakDetected).toBe(false);
    expect(events.some((e) => e.type === 'session_complete')).toBe(true);
  });

  it('handles custom code verification with zero tests without falsely claiming allPassed', async () => {
    const brokenCode = 'function oops( { return 1; }';
    const result = await runVerificationPipeline({
      code: brokenCode,
      functionName: 'oops',
      caseId: 'custom',
      hintsUsed: 0,
      studentProfile: createInitialProfile('student-custom-verify'),
    });

    expect(VerificationSessionResultSchema.safeParse(result).success).toBe(true);
    expect(result.verifier.allPassed).toBe(false);
    expect(result.verifier.hardcodingDetected).toBe(false);
    expect(result.verifier.visibleResults[0]?.status).toBe('syntax_error');
    expect(result.verifier.masteryDelta.delta).toBe(0);
    expect(result.updatedProfile.sessionsCompleted).toBe(0);
  });
});
