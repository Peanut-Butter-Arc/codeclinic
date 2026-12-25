import crypto from 'node:crypto';
import { getAdaptionStatus } from '@/lib/adaption/client';
import {
  applyVerificationToProfile,
  buildAdaptionMemoryContext,
  createInitialProfile,
} from '@/lib/adaption/memory';
import { getClinicalCaseById } from '@/lib/cases/catalog';
import {
  ClinicStreamEventSchema,
  DiagnosisSessionResultSchema,
  VerificationSessionResultSchema,
  type ClinicStreamEvent,
  type DiagnosisSessionResult,
  type InferenceMode,
  type MisconceptionCategory,
  type StudentMemoryProfile,
  type TestCaseSpec,
  type VerificationSessionResult,
} from '@/lib/types/clinic';
import { runSocraticAgent } from './socratic';
import { runTestBenchAgent } from './testbench';
import { runTriageAgent, type AgentExecution } from './triage';
import { runVerifierAgent } from './verifier';

export interface RunDiagnosisPipelineInput {
  code: string;
  functionName: string;
  caseId?: string;
  description?: string;
  studentProfile?: StudentMemoryProfile;
  customTests?: TestCaseSpec[];
  onEvent?: (event: ClinicStreamEvent) => void;
}

export interface RunVerificationPipelineInput {
  code: string;
  functionName: string;
  caseId?: string;
  category?: MisconceptionCategory;
  hintsUsed?: number;
  studentProfile?: StudentMemoryProfile;
  customTests?: TestCaseSpec[];
  onEvent?: (event: ClinicStreamEvent) => void;
}

function nowIso(): string {
  return new Date().toISOString();
}

function emitEvent(
  onEvent: ((event: ClinicStreamEvent) => void) | undefined,
  event: ClinicStreamEvent,
): void {
  const validated = ClinicStreamEventSchema.parse(event);
  onEvent?.(validated);
}

function computeSessionMode(
  executions: ReadonlyArray<AgentExecution<unknown>>,
): InferenceMode {
  return executions.some((exec) => exec.mode === 'adaption-live')
    ? 'adaption-live'
    : 'clinical-offline-fallback';
}

function pickSessionModel(
  executions: ReadonlyArray<AgentExecution<unknown>>,
  fallbackModel: string,
): string {
  const live = executions.find((exec) => exec.mode === 'adaption-live');
  return live?.model ?? executions[0]?.model ?? fallbackModel;
}

export async function runDiagnosisPipeline(
  input: RunDiagnosisPipelineInput,
): Promise<DiagnosisSessionResult> {
  const startedAt = performance.now();
  const profile = input.studentProfile ?? createInitialProfile();
  const clinicalCase =
    input.caseId && input.caseId !== 'custom'
      ? getClinicalCaseById(input.caseId)
      : undefined;
  const resolvedCaseId = clinicalCase?.id ?? input.caseId ?? 'custom';

  const adaptionStatus = getAdaptionStatus();
  const memoryContext = buildAdaptionMemoryContext(profile, clinicalCase?.category);
  const executions: Array<AgentExecution<unknown>> = [];

  emitEvent(input.onEvent, {
    type: 'adaption_memory_loaded',
    memoryContext,
    mode: adaptionStatus.mode,
    model: adaptionStatus.model,
    timestamp: nowIso(),
  });

  // Agent 1 — TriageAgent (Attempt 1)
  emitEvent(input.onEvent, {
    type: 'agent_start',
    agent: 'triage',
    stepLabel: 'Running AST signal extraction and mental-model triage',
    attempt: 1,
    timestamp: nowIso(),
  });
  let triageExec = await runTriageAgent({
    code: input.code,
    functionName: input.functionName,
    clinicalCase,
    description: input.description,
    memoryContext,
  });
  executions.push(triageExec);

  emitEvent(input.onEvent, {
    type: 'agent_complete',
    agent: 'triage',
    mode: triageExec.mode,
    latencyMs: triageExec.latencyMs,
    summary: `Classified ${triageExec.output.category} (confidence ${Math.round(triageExec.output.confidence * 100)}%) on line(s) ${triageExec.output.suspectLines.join(', ')}.`,
    output: triageExec.output,
    timestamp: nowIso(),
  });

  emitEvent(input.onEvent, {
    type: 'agent_handoff',
    from: 'triage',
    to: 'testbench',
    summary: `Handing ${triageExec.output.category} hypothesis to TestBenchAgent for sandbox reproduction.`,
    payloadPreview: {
      category: triageExec.output.category,
      confidence: triageExec.output.confidence,
      suspectLines: triageExec.output.suspectLines,
    },
    timestamp: nowIso(),
  });

  // Agent 2 — TestBenchAgent (Attempt 1)
  emitEvent(input.onEvent, {
    type: 'agent_start',
    agent: 'testbench',
    stepLabel: 'Executing sandboxed counterexamples (<=250ms timeout)',
    attempt: 1,
    timestamp: nowIso(),
  });
  let testbenchExec = await runTestBenchAgent({
    code: input.code,
    functionName: input.functionName,
    triage: triageExec.output,
    clinicalCase,
    customTests: input.customTests,
    memoryContext,
    attempt: 1,
  });
  executions.push(testbenchExec);

  emitEvent(input.onEvent, {
    type: 'agent_complete',
    agent: 'testbench',
    mode: testbenchExec.mode,
    latencyMs: testbenchExec.latencyMs,
    summary: testbenchExec.output.executionSummary,
    output: testbenchExec.output,
    timestamp: nowIso(),
  });

  // Bounded retry protocol (ADR-004): maxRetries = 1
  let retriesUsed = 0;
  if (testbenchExec.output.needsTriageRetry) {
    retriesUsed = 1;
    const reason =
      testbenchExec.output.retryReason ??
      'Initial counterexamples passed unexpectedly; re-evaluating diagnosis.';

    emitEvent(input.onEvent, {
      type: 'agent_retry',
      from: 'testbench',
      to: 'triage',
      reason,
      attempt: 1,
      timestamp: nowIso(),
    });

    emitEvent(input.onEvent, {
      type: 'agent_start',
      agent: 'triage',
      stepLabel: 'Refining triage hypothesis with TestBench execution feedback',
      attempt: 2,
      timestamp: nowIso(),
    });
    triageExec = await runTriageAgent({
      code: input.code,
      functionName: input.functionName,
      clinicalCase,
      description: input.description,
      memoryContext,
      retryFeedback: reason,
      previousTriage: triageExec.output,
    });
    executions.push(triageExec);

    emitEvent(input.onEvent, {
      type: 'agent_complete',
      agent: 'triage',
      mode: triageExec.mode,
      latencyMs: triageExec.latencyMs,
      summary: `Retry triage refined hypothesis to ${triageExec.output.category} (confidence ${Math.round(triageExec.output.confidence * 100)}%).`,
      output: triageExec.output,
      timestamp: nowIso(),
    });

    emitEvent(input.onEvent, {
      type: 'agent_handoff',
      from: 'triage',
      to: 'testbench',
      summary: `Handing refined ${triageExec.output.category} hypothesis to TestBenchAgent for final probe pass.`,
      payloadPreview: {
        category: triageExec.output.category,
        confidence: triageExec.output.confidence,
        suspectLines: triageExec.output.suspectLines,
        retry: true,
      },
      timestamp: nowIso(),
    });

    emitEvent(input.onEvent, {
      type: 'agent_start',
      agent: 'testbench',
      stepLabel: 'Running bounded retry sandbox probe pass',
      attempt: 2,
      timestamp: nowIso(),
    });
    testbenchExec = await runTestBenchAgent({
      code: input.code,
      functionName: input.functionName,
      triage: triageExec.output,
      clinicalCase,
      customTests: input.customTests,
      memoryContext,
      attempt: 2,
    });
    executions.push(testbenchExec);

    emitEvent(input.onEvent, {
      type: 'agent_complete',
      agent: 'testbench',
      mode: testbenchExec.mode,
      latencyMs: testbenchExec.latencyMs,
      summary: testbenchExec.output.executionSummary,
      output: testbenchExec.output,
      timestamp: nowIso(),
    });
  }

  emitEvent(input.onEvent, {
    type: 'agent_handoff',
    from: 'testbench',
    to: 'socratic',
    summary: testbenchExec.output.reproducedFailure
      ? `Handing failing counterexample "${testbenchExec.output.failingCase?.label ?? 'probe'}" to SocraticMentorAgent.`
      : 'Handing passing probe evidence to SocraticMentorAgent for edge-case questioning.',
    payloadPreview: {
      reproducedFailure: testbenchExec.output.reproducedFailure,
      failingLabel: testbenchExec.output.failingCase?.label ?? null,
    },
    timestamp: nowIso(),
  });

  // Agent 3 — SocraticMentorAgent
  emitEvent(input.onEvent, {
    type: 'agent_start',
    agent: 'socratic',
    stepLabel: 'Building 3-tier Socratic ladder with No-Solution-Leak guardrail',
    attempt: 1,
    timestamp: nowIso(),
  });
  const socraticExec = await runSocraticAgent({
    code: input.code,
    functionName: input.functionName,
    triage: triageExec.output,
    testbench: testbenchExec.output,
    clinicalCase,
    memoryContext,
  });
  executions.push(socraticExec);

  emitEvent(input.onEvent, {
    type: 'agent_complete',
    agent: 'socratic',
    mode: socraticExec.mode,
    latencyMs: socraticExec.latencyMs,
    summary: socraticExec.output.forbiddenLeakDetected
      ? 'Socratic ladder generated; guardrail intercepted and redacted solution leak.'
      : 'Generated 3-tier Socratic ladder and mental-model diagram steps.',
    output: socraticExec.output,
    timestamp: nowIso(),
  });

  const mode = computeSessionMode(executions);
  const model = pickSessionModel(executions, adaptionStatus.model);
  const totalLatencyMs = Math.max(0, Math.round(performance.now() - startedAt));

  const diagnosis = DiagnosisSessionResultSchema.parse({
    sessionId: crypto.randomUUID(),
    caseId: resolvedCaseId,
    functionName: input.functionName,
    mode,
    model,
    memoryContext,
    triage: triageExec.output,
    testbench: testbenchExec.output,
    socratic: socraticExec.output,
    retriesUsed,
    totalLatencyMs,
  });

  emitEvent(input.onEvent, {
    type: 'session_complete',
    mode,
    model,
    totalLatencyMs,
    diagnosis,
    timestamp: nowIso(),
  });

  return diagnosis;
}

export async function runVerificationPipeline(
  input: RunVerificationPipelineInput,
): Promise<VerificationSessionResult> {
  const profile = input.studentProfile ?? createInitialProfile();
  const clinicalCase =
    input.caseId && input.caseId !== 'custom'
      ? getClinicalCaseById(input.caseId)
      : undefined;
  const resolvedCaseId = clinicalCase?.id ?? input.caseId ?? 'custom';
  const resolvedCategory: MisconceptionCategory =
    input.category ?? clinicalCase?.category ?? 'LOGIC_GENERAL';
  const hintsUsed = input.hintsUsed ?? 0;

  const adaptionStatus = getAdaptionStatus();
  const initialMemoryContext = buildAdaptionMemoryContext(profile, resolvedCategory);

  emitEvent(input.onEvent, {
    type: 'adaption_memory_loaded',
    memoryContext: initialMemoryContext,
    mode: adaptionStatus.mode,
    model: adaptionStatus.model,
    timestamp: nowIso(),
  });

  emitEvent(input.onEvent, {
    type: 'agent_start',
    agent: 'verifier',
    stepLabel: 'Running visible counterexamples and hidden generalization checks',
    attempt: 1,
    timestamp: nowIso(),
  });

  const verifierExec = await runVerifierAgent({
    code: input.code,
    functionName: input.functionName,
    clinicalCase,
    category: resolvedCategory,
    hintsUsed,
    studentProfile: profile,
    customTests: input.customTests,
    memoryContext: initialMemoryContext,
  });

  const updatedProfile = applyVerificationToProfile(profile, {
    caseId: resolvedCaseId,
    category: resolvedCategory,
    delta: verifierExec.output.masteryDelta,
    allPassed: verifierExec.output.allPassed,
    hintsUsed,
  });

  const updatedMemoryContext = buildAdaptionMemoryContext(
    updatedProfile,
    resolvedCategory,
  );

  emitEvent(input.onEvent, {
    type: 'agent_complete',
    agent: 'verifier',
    mode: verifierExec.mode,
    latencyMs: verifierExec.latencyMs,
    summary: verifierExec.output.hardcodingDetected
      ? 'Hardcoding detected across hidden tests; mastery credit withheld.'
      : verifierExec.output.allPassed
        ? `All visible and hidden tests passed (+${verifierExec.output.masteryDelta.delta} mastery).`
        : 'Verification found failing checks; mastery score unchanged.',
    output: verifierExec.output,
    timestamp: nowIso(),
  });

  return VerificationSessionResultSchema.parse({
    caseId: resolvedCaseId,
    functionName: input.functionName,
    mode: verifierExec.mode,
    model: verifierExec.model,
    verifier: verifierExec.output,
    updatedProfile,
    memoryContext: updatedMemoryContext,
  });
}
