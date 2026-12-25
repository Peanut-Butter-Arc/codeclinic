import { z } from 'zod';
import { callAdaptionJson } from '@/lib/adaption/client';
import { computeMasteryDelta } from '@/lib/adaption/memory';
import { evaluateTestSuite, runStudentFunction } from '@/lib/sandbox/runner';
import {
  VerifierOutputSchema,
  type AdaptionMemoryContext,
  type ClinicalCase,
  type CounterexampleCase,
  type MasteryDelta,
  type MisconceptionCategory,
  type StudentMemoryProfile,
  type TestCaseSpec,
  type VerifierOutput,
} from '@/lib/types/clinic';
import type { AgentExecution } from './triage';

export interface RunVerifierAgentInput {
  code: string;
  functionName: string;
  clinicalCase?: ClinicalCase;
  category?: MisconceptionCategory;
  hintsUsed: number;
  studentProfile: StudentMemoryProfile;
  customTests?: TestCaseSpec[];
  memoryContext: AdaptionMemoryContext;
}

const VerifierFeedbackSchema = z.object({
  feedback: z.string().min(1),
});

function buildDeterministicFeedback(input: {
  allPassed: boolean;
  hardcodingDetected: boolean;
  visiblePassed: number;
  visibleTotal: number;
  hiddenPassed: number;
  hiddenTotal: number;
  visibleResults: CounterexampleCase[];
  hiddenResults: CounterexampleCase[];
  masteryDelta: MasteryDelta;
  hasTestSpecs: boolean;
}): string {
  if (!input.hasTestSpecs) {
    const probe = input.visibleResults[0];
    if (probe && probe.status !== 'ok') {
      return `Verification stopped due to ${probe.status}: ${probe.error ?? 'code could not execute cleanly'}. Fix that issue and supply test cases to earn mastery credit.`;
    }
    return 'Code parsed cleanly, but no verification test cases were provided, so mastery credit was not awarded.';
  }

  if (input.hardcodingDetected) {
    return `Hardcoding / overfitting detected: all ${input.visiblePassed}/${input.visibleTotal} visible counterexamples passed, yet only ${input.hiddenPassed}/${input.hiddenTotal} hidden generalization tests passed. Replace case-specific shortcuts with the general mental-model fix to earn mastery credit.`;
  }

  if (input.allPassed) {
    const hiddenNote =
      input.hiddenTotal > 0
        ? ` and ${input.hiddenPassed}/${input.hiddenTotal} hidden generalization tests`
        : '';
    return `Verified fix! Passed ${input.visiblePassed}/${input.visibleTotal} visible tests${hiddenNote}. Mastery for ${input.masteryDelta.category} moved from ${input.masteryDelta.previousScore} to ${input.masteryDelta.newScore} (+${input.masteryDelta.delta}).`;
  }

  const firstIssue =
    input.visibleResults.find((r) => !r.passed) ??
    input.hiddenResults.find((r) => !r.passed);

  if (firstIssue && firstIssue.status !== 'ok') {
    return `Execution halted on "${firstIssue.label}" with ${firstIssue.status}: ${firstIssue.error ?? 'runtime failure'}. Currently passing ${input.visiblePassed}/${input.visibleTotal} visible tests.`;
  }

  return `Not yet verified: passed ${input.visiblePassed}/${input.visibleTotal} visible tests${
    input.hiddenTotal > 0
      ? ` and ${input.hiddenPassed}/${input.hiddenTotal} hidden tests`
      : ''
  }. Re-check the core invariant behind the remaining failing case before verifying again.`;
}

export async function runVerifierAgent(
  input: RunVerifierAgentInput,
): Promise<AgentExecution<VerifierOutput>> {
  const resolvedCategory: MisconceptionCategory =
    input.category ?? input.clinicalCase?.category ?? 'LOGIC_GENERAL';

  const visibleSpecs: TestCaseSpec[] = input.clinicalCase
    ? input.clinicalCase.seedTests
    : input.customTests ?? [];
  const hiddenSpecs: TestCaseSpec[] = input.clinicalCase
    ? input.clinicalCase.hiddenTests
    : [];

  const hasTestSpecs = visibleSpecs.length > 0 || hiddenSpecs.length > 0;

  let visibleResults: CounterexampleCase[];
  if (hasTestSpecs) {
    visibleResults = evaluateTestSuite({
      code: input.code,
      functionName: input.functionName,
      tests: visibleSpecs,
      hidden: false,
    });
  } else {
    const probe = runStudentFunction({
      code: input.code,
      functionName: input.functionName,
      args: [],
    });
    visibleResults = [
      {
        label: 'probe invocation',
        args: [],
        expected: 'valid test suite required',
        actual: probe.output,
        passed: false,
        status: probe.status,
        ...(probe.error !== undefined ? { error: probe.error } : {}),
        trace: probe.trace,
        durationMs: probe.durationMs,
        hidden: false,
      },
    ];
  }

  const hiddenResults = evaluateTestSuite({
    code: input.code,
    functionName: input.functionName,
    tests: hiddenSpecs,
    hidden: true,
  });

  const visiblePassed = visibleResults.filter((r) => r.passed).length;
  const visibleTotal = visibleResults.length;
  const hiddenPassed = hiddenResults.filter((r) => r.passed).length;
  const hiddenTotal = hiddenResults.length;

  // Hardcoding detection per ADR-004: visible tests all pass, hidden tests fail.
  const hardcodingDetected =
    hasTestSpecs &&
    visibleTotal > 0 &&
    visiblePassed === visibleTotal &&
    hiddenTotal > 0 &&
    hiddenPassed < hiddenTotal;

  const allPassed =
    hasTestSpecs &&
    visibleTotal > 0 &&
    visiblePassed === visibleTotal &&
    hiddenPassed === hiddenTotal &&
    !hardcodingDetected;

  const masteryDelta = computeMasteryDelta(input.studentProfile, {
    category: resolvedCategory,
    allPassed,
    hardcodingDetected,
    hintsUsed: input.hintsUsed,
  });

  const fallbackFeedback = buildDeterministicFeedback({
    allPassed,
    hardcodingDetected,
    visiblePassed,
    visibleTotal,
    hiddenPassed,
    hiddenTotal,
    visibleResults,
    hiddenResults,
    masteryDelta,
    hasTestSpecs,
  });

  const feedbackResult = await callAdaptionJson({
    agent: 'verifier',
    systemPrompt: [
      'You are VerifierAgent, Agent 4 in CodeClinic\'s clinical debugging rounds.',
      'Write concise, encouraging, honest verification feedback explaining test results and mastery updates.',
      'Never output any reference solution code.',
      'Return ONLY valid JSON: { "feedback": string }.',
    ].join('\n'),
    userPrompt: [
      `Category: ${resolvedCategory}`,
      `Visible: ${visiblePassed}/${visibleTotal}`,
      `Hidden: ${hiddenPassed}/${hiddenTotal}`,
      `Hardcoding detected: ${hardcodingDetected}`,
      `All passed: ${allPassed}`,
      `Mastery delta: ${masteryDelta.previousScore} -> ${masteryDelta.newScore} (${masteryDelta.delta >= 0 ? '+' : ''}${masteryDelta.delta})`,
      `Summary basis: ${fallbackFeedback}`,
    ].join('\n'),
    schema: VerifierFeedbackSchema,
    memoryContext: input.memoryContext,
    fallback: () => ({ feedback: fallbackFeedback }),
    temperature: 0.2,
  });

  const output = VerifierOutputSchema.parse({
    allPassed,
    visiblePassed,
    visibleTotal,
    hiddenPassed,
    hiddenTotal,
    hardcodingDetected,
    visibleResults,
    hiddenResults,
    masteryDelta,
    feedback: feedbackResult.data.feedback,
  });

  return {
    output,
    mode: feedbackResult.mode,
    model: feedbackResult.model,
    latencyMs: feedbackResult.latencyMs,
    ...(feedbackResult.fallbackReason
      ? { fallbackReason: feedbackResult.fallbackReason }
      : {}),
  };
}
