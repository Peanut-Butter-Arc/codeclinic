import { describe, it, expect } from 'vitest';
import {
  DiagnoseRequestSchema,
  VerifyRequestSchema,
  SocraticOutputSchema,
  StudentMemoryProfileSchema,
  ClinicStreamEventSchema,
  TriageOutputSchema,
  CounterexampleCaseSchema,
  TestBenchOutputSchema,
  VerifierOutputSchema,
  MisconceptionCategorySchema,
  ClinicalCaseSchema,
  PublicClinicalCaseSchema,
} from '@/lib/types/clinic';

describe('clinic schemas', () => {
  it('rejects empty code in DiagnoseRequestSchema', () => {
    const parsed = DiagnoseRequestSchema.safeParse({ code: '   ', functionName: 'foo' });
    expect(parsed.success).toBe(false);
  });

  it('preserves leading indentation in DiagnoseRequestSchema code while trimming functionName', () => {
    const parsed = DiagnoseRequestSchema.safeParse({
      code: '  function foo(x) {\n    return x;\n  }',
      functionName: '  foo  ',
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.code.startsWith('  function foo')).toBe(true);
      expect(parsed.data.functionName).toBe('foo');
    }
  });

  it('requires exactly 3 progressive tiers in SocraticOutputSchema', () => {
    const bad = SocraticOutputSchema.safeParse({
      openingQuestion: 'What happens?',
      tiers: [{ level: 1, label: 'Observe', prompt: 'Look at i' }],
      forbiddenLeakDetected: false,
    });
    expect(bad.success).toBe(false);
  });

  it('rejects SocraticOutputSchema when tier levels are not strictly [1, 2, 3]', () => {
    const bad = SocraticOutputSchema.safeParse({
      openingQuestion: 'What happens?',
      tiers: [
        { level: 1, label: 'Observe', prompt: 'Look at i' },
        { level: 1, label: 'Duplicate level', prompt: 'Look again' },
        { level: 3, label: 'Scaffold', prompt: 'Use /* TODO */' },
      ],
      forbiddenLeakDetected: false,
    });
    expect(bad.success).toBe(false);
  });

  it('accepts valid 3-tier SocraticOutputSchema and defaults diagramSteps', () => {
    const ok = SocraticOutputSchema.safeParse({
      openingQuestion: 'Why do all scheduled callbacks print 3?',
      tiers: [
        { level: 1, label: 'Observe', prompt: 'Check the value of i after the loop finishes.' },
        { level: 2, label: 'Mental Model', prompt: 'Compare function scope vs block scope.' },
        {
          level: 3,
          label: 'Constrained Scaffold',
          prompt: 'Give each iteration its own lexical slot.',
          codeSnippet: 'for (/* TODO */ i = 0; i < count; i++) {}',
        },
      ],
      forbiddenLeakDetected: false,
    });
    expect(ok.success).toBe(true);
    if (ok.success) {
      expect(ok.data.diagramSteps).toEqual([]);
    }
  });

  it('validates agent_retry event shape', () => {
    const evt = ClinicStreamEventSchema.safeParse({
      type: 'agent_retry',
      from: 'testbench',
      to: 'triage',
      reason: 'Seed inputs passed unexpectedly',
      attempt: 1,
      timestamp: new Date().toISOString(),
    });
    expect(evt.success).toBe(true);
  });

  it('validates all 7 ADR-004 ClinicStreamEventSchema variants', () => {
    const now = new Date().toISOString();
    const memoryContext = {
      studentId: 'local-student',
      sessionsCompleted: 2,
      recurringCategories: ['CLOSURE_CAPTURE_LOOP'],
      categoryMastery: 35,
      preferredHintStyle: 'visual',
      firstTryFixRate: 0.5,
      promptSummary: 'Recurring misconception: CLOSURE_CAPTURE_LOOP (mastery 35/100).',
    };
    const failingCase = {
      label: '3 callbacks',
      args: [3],
      expected: [0, 1, 2],
      actual: [3, 3, 3],
      passed: false,
      status: 'ok' as const,
      durationMs: 2,
      trace: [],
    };
    const triage = {
      category: 'CLOSURE_CAPTURE_LOOP' as const,
      confidence: 0.94,
      suspectLines: [3],
      brokenMentalModel: 'Assumes var allocates a fresh variable per loop iteration.',
      correctMentalModel: 'var is function-scoped; let creates a per-iteration binding.',
      diagnosisSummary: 'Callbacks capture one shared var binding.',
      astSignals: ['var-in-for-loop'],
    };
    const testbench = {
      reproducedFailure: true,
      cases: [failingCase],
      failingCase,
      needsTriageRetry: false,
      executionSummary: '1 of 1 seed cases reproduced the failure.',
    };
    const socratic = {
      openingQuestion: 'What value does i have when callbacks execute?',
      tiers: [
        { level: 1 as const, label: 'Observe', prompt: 'Compare actual [3,3,3] with expected [0,1,2].' },
        { level: 2 as const, label: 'Mental Model', prompt: 'How many bindings of i exist with var?' },
        { level: 3 as const, label: 'Scaffold', prompt: 'Replace var with /* TODO */.' },
      ],
      diagramSteps: [],
      forbiddenLeakDetected: false,
    };

    const events = [
      {
        type: 'adaption_memory_loaded',
        memoryContext,
        mode: 'clinical-offline-fallback',
        timestamp: now,
      },
      {
        type: 'agent_start',
        agent: 'triage',
        stepLabel: 'Inspecting AST signals & classifying misconception',
        attempt: 1,
        timestamp: now,
      },
      {
        type: 'agent_handoff',
        from: 'triage',
        to: 'testbench',
        summary: 'Handing off CLOSURE_CAPTURE_LOOP diagnosis',
        payloadPreview: { category: 'CLOSURE_CAPTURE_LOOP', suspectLines: [3] },
        timestamp: now,
      },
      {
        type: 'agent_retry',
        from: 'testbench',
        to: 'triage',
        reason: 'Seed inputs passed unexpectedly',
        attempt: 1,
        timestamp: now,
      },
      {
        type: 'agent_complete',
        agent: 'testbench',
        mode: 'clinical-offline-fallback',
        latencyMs: 11,
        summary: 'Reproduced counterexample in sandbox',
        output: testbench,
        timestamp: now,
      },
      {
        type: 'session_complete',
        mode: 'clinical-offline-fallback',
        model: 'stack/codeclinic',
        totalLatencyMs: 38,
        diagnosis: {
          sessionId: 'sess-123',
          caseId: 'closure-timer-queue',
          functionName: 'scheduleLabels',
          mode: 'clinical-offline-fallback',
          model: 'stack/codeclinic',
          memoryContext,
          triage,
          testbench,
          socratic,
          retriesUsed: 0,
          totalLatencyMs: 38,
        },
        timestamp: now,
      },
      {
        type: 'session_error',
        code: 'SANDBOX_TIMEOUT',
        message: 'Student execution exceeded 250ms limit',
        timestamp: now,
      },
    ];

    for (const evt of events) {
      const parsed = ClinicStreamEventSchema.safeParse(evt);
      expect(parsed.success, `Failed validating event ${evt.type}`).toBe(true);
    }
  });

  it('validates versioned StudentMemoryProfileSchema', () => {
    const ok = StudentMemoryProfileSchema.safeParse({
      schemaVersion: 'codeclinic.profile.v1',
      studentId: 'local-student',
      sessionsCompleted: 0,
      masteryByCategory: {},
      recentMisconceptions: [],
      preferredHintStyle: 'visual',
    });
    expect(ok.success).toBe(true);
  });

  it('rejects wrong schemaVersion, unknown mastery category, or out-of-range score in StudentMemoryProfileSchema', () => {
    expect(
      StudentMemoryProfileSchema.safeParse({
        schemaVersion: 'codeclinic.profile.v2',
        studentId: 'local-student',
        sessionsCompleted: 0,
        masteryByCategory: {},
        recentMisconceptions: [],
        preferredHintStyle: 'visual',
      }).success,
    ).toBe(false);

    expect(
      StudentMemoryProfileSchema.safeParse({
        schemaVersion: 'codeclinic.profile.v1',
        studentId: 'local-student',
        sessionsCompleted: 1,
        masteryByCategory: { CLOSURE_CAPTURE_LOOP: 105 },
        recentMisconceptions: [],
        preferredHintStyle: 'visual',
      }).success,
    ).toBe(false);

    expect(
      StudentMemoryProfileSchema.safeParse({
        schemaVersion: 'codeclinic.profile.v1',
        studentId: 'local-student',
        sessionsCompleted: 1,
        masteryByCategory: { UNKNOWN_BUCKET: 50 },
        recentMisconceptions: [],
        preferredHintStyle: 'visual',
      }).success,
    ).toBe(false);
  });

  it('validates MisconceptionCategorySchema, agent outputs, ClinicalCase, and VerifyRequestSchema', () => {
    const categories = [
      'CLOSURE_CAPTURE_LOOP',
      'MUTATION_ALIASING',
      'BOUNDARY_OFF_BY_ONE',
      'STATE_STALE_SNAPSHOT',
      'RECURSION_BASE_CASE',
      'SYNTAX_OR_RUNTIME',
      'LOGIC_GENERAL',
    ];
    for (const category of categories) {
      expect(MisconceptionCategorySchema.safeParse(category).success).toBe(true);
    }

    expect(
      TriageOutputSchema.safeParse({
        category: 'BOUNDARY_OFF_BY_ONE',
        confidence: 0.91,
        suspectLines: [3, 8],
        brokenMentalModel: 'Uses low < high which skips single-element intervals.',
        correctMentalModel: 'Use low <= high with inclusive bounds.',
        diagnosisSummary: 'Off-by-one boundary condition.',
        astSignals: ['while-lt-condition'],
      }).success,
    ).toBe(true);

    const counterexample = {
      label: 'single-element match',
      args: [[7], 7],
      expected: 0,
      actual: -1,
      passed: false,
      status: 'ok' as const,
      durationMs: 1,
      trace: [],
    };
    expect(CounterexampleCaseSchema.safeParse(counterexample).success).toBe(true);
    expect(
      TestBenchOutputSchema.safeParse({
        reproducedFailure: true,
        cases: [counterexample],
        failingCase: counterexample,
        needsTriageRetry: false,
        executionSummary: '1 failing counterexample',
      }).success,
    ).toBe(true);

    expect(
      VerifierOutputSchema.safeParse({
        allPassed: false,
        visiblePassed: 2,
        visibleTotal: 2,
        hiddenPassed: 0,
        hiddenTotal: 3,
        hardcodingDetected: true,
        visibleResults: [],
        hiddenResults: [counterexample],
        masteryDelta: {
          category: 'BOUNDARY_OFF_BY_ONE',
          previousScore: 20,
          newScore: 20,
          delta: 0,
          reason: 'Hardcoding detected on hidden tests; mastery credit denied.',
        },
        feedback: 'Visible tests passed, but hidden generalization cases failed.',
      }).success,
    ).toBe(true);

    const fullCase = {
      id: 'closure-timer-queue',
      title: 'The Loop Closure Trap',
      subtitle: 'Shared var bindings in scheduled callbacks',
      difficulty: 'beginner' as const,
      category: 'CLOSURE_CAPTURE_LOOP' as const,
      bugPattern: 'var binding shared across callback handlers',
      description: 'Fix the callback queue so each item captures its own index.',
      functionName: 'scheduleLabels',
      buggyCode: 'function scheduleLabels(n) { return []; }',
      referenceSolution: 'function scheduleLabels(n) { return Array.from({ length: n }, (_, i) => i); }',
      seedTests: [{ label: 'n=3', args: [3], expected: [0, 1, 2] }],
      hiddenTests: [{ label: 'n=5', args: [5], expected: [0, 1, 2, 3, 4] }],
    };
    expect(ClinicalCaseSchema.safeParse(fullCase).success).toBe(true);
    expect(PublicClinicalCaseSchema.safeParse(fullCase).success).toBe(true);

    expect(
      VerifyRequestSchema.safeParse({
        code: 'function scheduleLabels(n) { return [0, 1, 2]; }',
        functionName: 'scheduleLabels',
        caseId: 'closure-timer-queue',
        hintsUsed: 1,
      }).success,
    ).toBe(true);
  });
});
