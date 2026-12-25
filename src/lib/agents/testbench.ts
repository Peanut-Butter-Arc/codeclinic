import { callAdaptionJson, getAdaptionStatus } from '@/lib/adaption/client';
import { evaluateTestSuite } from '@/lib/sandbox/runner';
import {
  TestBenchOutputSchema,
  TestCaseSpecSchema,
  type AdaptionMemoryContext,
  type ClinicalCase,
  type CounterexampleCase,
  type TestBenchOutput,
  type TestCaseSpec,
  type TriageOutput,
} from '@/lib/types/clinic';
import { z } from 'zod';
import type { AgentExecution } from './triage';

export interface RunTestBenchAgentInput {
  code: string;
  functionName: string;
  triage: TriageOutput;
  clinicalCase?: ClinicalCase;
  customTests?: TestCaseSpec[];
  memoryContext: AdaptionMemoryContext;
  attempt: number;
}

const SynthesizedProbesSchema = z.object({
  tests: z.array(TestCaseSpecSchema).min(1).max(3),
});

function buildDefaultProbeTest(functionName: string, triage: TriageOutput): TestCaseSpec {
  return {
    label:
      triage.category === 'SYNTAX_OR_RUNTIME'
        ? `syntax & runtime probe for ${functionName}`
        : `initial probe invocation for ${functionName}`,
    args: [],
    expected: null,
  };
}

function summarizeCases(
  cases: CounterexampleCase[],
  attempt: number,
  reproducedFailure: boolean,
): string {
  const failedCount = cases.filter((c) => !c.passed).length;
  const passedCount = cases.length - failedCount;

  if (cases.length === 0) {
    return 'No test cases were available to execute.';
  }

  const firstFailure = cases.find((c) => !c.passed);
  if (reproducedFailure && firstFailure) {
    const failureKind =
      firstFailure.status !== 'ok' ? ` (${firstFailure.status})` : '';
    return `Attempt ${attempt}: reproduced failure on "${firstFailure.label}"${failureKind} (${failedCount}/${cases.length} failing).`;
  }

  if (attempt === 1) {
    return `Attempt 1: all ${passedCount}/${cases.length} initial test case(s) passed unexpectedly; requesting TriageAgent retry review.`;
  }

  return `Attempt ${attempt}: all ${passedCount}/${cases.length} probe case(s) passed after retry review; retry budget exhausted.`;
}

function buildRetryReason(cases: CounterexampleCase[], category: string): string {
  const labels = cases.map((c) => `"${c.label}"`).join(', ');
  return `All ${cases.length} initial counterexample(s) (${labels}) passed under hypothesis ${category}; re-evaluate suspect lines or edge cases.`;
}

export async function runTestBenchAgent(
  input: RunTestBenchAgentInput,
): Promise<AgentExecution<TestBenchOutput>> {
  const startedAt = performance.now();
  const status = getAdaptionStatus();

  const hasExplicitTests =
    Boolean(input.clinicalCase?.seedTests.length) ||
    Boolean(input.customTests && input.customTests.length > 0);

  let mode: AgentExecution<TestBenchOutput>['mode'] = 'clinical-offline-fallback';
  let model = status.model;
  let fallbackReason: string | undefined;

  let testsToRun: TestCaseSpec[];

  if (hasExplicitTests) {
    testsToRun = input.clinicalCase
      ? input.clinicalCase.seedTests
      : input.customTests!;
  } else {
    const fallbackProbe = buildDefaultProbeTest(input.functionName, input.triage);

    if (input.triage.category === 'SYNTAX_OR_RUNTIME') {
      testsToRun = [fallbackProbe];
    } else {
      const synthResult = await callAdaptionJson({
        agent: 'testbench',
        systemPrompt: [
          'You are TestBenchAgent, Agent 2 in CodeClinic\'s clinical debugging rounds.',
          'Synthesize 1 to 3 minimal JavaScript counterexample test specs to probe the suspected bug.',
          'Return ONLY valid JSON: { "tests": [{ "label": string, "args": unknown[], "expected": unknown }] }.',
        ].join('\n'),
        userPrompt: [
          `Function: ${input.functionName}`,
          `Suspected category: ${input.triage.category}`,
          `Diagnosis: ${input.triage.diagnosisSummary}`,
          `Attempt: ${input.attempt}`,
          'Code:',
          input.code,
        ].join('\n\n'),
        schema: SynthesizedProbesSchema,
        memoryContext: input.memoryContext,
        fallback: () => ({ tests: [fallbackProbe] }),
        temperature: 0.1,
      });

      testsToRun = synthResult.data.tests;
      mode = synthResult.mode;
      model = synthResult.model;
      fallbackReason = synthResult.fallbackReason;
    }
  }

  // Strictly execute all student code inside the isolated VM sandbox (ADR-002).
  const cases = evaluateTestSuite({
    code: input.code,
    functionName: input.functionName,
    tests: testsToRun,
    hidden: false,
  });

  const failingCase = cases.find((entry) => !entry.passed) ?? null;
  const reproducedFailure = failingCase !== null;

  // Bounded retry protocol (ADR-004): maxRetries = 1. Never retry when attempt >= 2.
  const needsTriageRetry =
    !reproducedFailure && input.attempt === 1 && cases.length > 0;
  const retryReason = needsTriageRetry
    ? buildRetryReason(cases, input.triage.category)
    : undefined;

  const executionSummary = summarizeCases(cases, input.attempt, reproducedFailure);

  const output = TestBenchOutputSchema.parse({
    reproducedFailure,
    cases,
    failingCase,
    needsTriageRetry,
    ...(retryReason ? { retryReason } : {}),
    executionSummary,
  });

  const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));

  return {
    output,
    mode,
    model,
    latencyMs,
    ...(fallbackReason ? { fallbackReason } : {}),
  };
}
