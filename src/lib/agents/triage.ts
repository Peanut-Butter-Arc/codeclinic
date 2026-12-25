import { callAdaptionJson } from '@/lib/adaption/client';
import { runStudentFunction } from '@/lib/sandbox/runner';
import {
  TriageOutputSchema,
  type AdaptionMemoryContext,
  type ClinicalCase,
  type InferenceMode,
  type MisconceptionCategory,
  type TriageOutput,
} from '@/lib/types/clinic';

export interface AgentExecution<T> {
  output: T;
  mode: InferenceMode;
  model: string;
  latencyMs: number;
  fallbackReason?: string;
}

export interface RunTriageAgentInput {
  code: string;
  functionName: string;
  clinicalCase?: ClinicalCase;
  description?: string;
  memoryContext: AdaptionMemoryContext;
  retryFeedback?: string;
  previousTriage?: TriageOutput;
}

interface AstAnalysis {
  signals: string[];
  linesByCategory: Partial<Record<MisconceptionCategory, number[]>>;
  scoreByCategory: Partial<Record<MisconceptionCategory, number>>;
}

interface CategoryMentalModel {
  brokenMentalModel: string;
  correctMentalModel: string;
  diagnosisSummary: string;
  baseConfidence: number;
}

const MENTAL_MODELS: Record<MisconceptionCategory, CategoryMentalModel> = {
  CLOSURE_CAPTURE_LOOP: {
    brokenMentalModel:
      'Assumes each callback captures a frozen snapshot of the loop counter at the moment the closure is pushed, even with function-scoped `var`.',
    correctMentalModel:
      'In JavaScript, `var` creates a single function-scoped binding shared across every loop iteration; per-iteration block scoping (`let`) or parameter capture gives each closure its own lexical slot.',
    diagnosisSummary:
      'Queued callbacks share a single mutable `var` loop variable and read its final post-loop value when invoked later.',
    baseConfidence: 0.93,
  },
  MUTATION_ALIASING: {
    brokenMentalModel:
      'Assumes `slice()` (or spread on an array) deeply clones nested objects so editing elements in the copy leaves the original array intact.',
    correctMentalModel:
      'Shallow array copies duplicate only object references; nested objects remain aliased until each modified object is cloned into a fresh instance.',
    diagnosisSummary:
      'Shallow copying copies object references rather than nested records, causing in-place writes to silently corrupt the original input items.',
    baseConfidence: 0.92,
  },
  BOUNDARY_OFF_BY_ONE: {
    brokenMentalModel:
      'Assumes stopping when `low < high` and setting `high = mid` still checks every possible target index in a closed `[low, high]` search window.',
    correctMentalModel:
      'When searching a closed inclusive interval `[low, high]`, the single-element state `low === high` is still a valid candidate, and ruling out `mid` requires shrinking past it (`mid - 1` / `mid + 1`).',
    diagnosisSummary:
      'Binary search loop boundary skips the final candidate when `low === high` and retains an already-inspected midpoint on the upper bound.',
    baseConfidence: 0.92,
  },
  STATE_STALE_SNAPSHOT: {
    brokenMentalModel:
      'Assumes reading balances from an upfront snapshot stays accurate across sequential transfers inside the same batch.',
    correctMentalModel:
      'Sequential state transitions must read from and validate against the latest live state so each step observes prior debits and credits.',
    diagnosisSummary:
      'Transfers read from a stale pre-batch snapshot instead of the updated balance table, overwriting earlier updates and bypassing overdraft checks.',
    baseConfidence: 0.91,
  },
  RECURSION_BASE_CASE: {
    brokenMentalModel:
      'Assumes falsy checks (`!node.val`) safely detect missing nodes and that taking `Math.min` across both recursive calls works even when one child is absent.',
    correctMentalModel:
      'Empty nodes must be checked explicitly via nullish identity (`node === null || node === undefined`), and a node with only one child is not a leaf so recursion must follow only the existing branch.',
    diagnosisSummary:
      'Falsy node-value checking discards legitimate `0`-valued nodes, and taking `Math.min` with a missing sibling treats non-leaf nodes as depth 0.',
    baseConfidence: 0.92,
  },
  SYNTAX_OR_RUNTIME: {
    brokenMentalModel:
      'Assumes the submitted JavaScript parses cleanly, declares the target function name, and stays within safe execution constraints.',
    correctMentalModel:
      'JavaScript syntax delimiters, declared function identifiers, and sandbox rules must be satisfied before behavioral debugging can proceed.',
    diagnosisSummary:
      'The code could not execute cleanly in the isolated sandbox due to a syntax, missing-function, or safety-policy issue.',
    baseConfidence: 0.96,
  },
  LOGIC_GENERAL: {
    brokenMentalModel:
      'Assumes the current control flow and intermediate state updates preserve the intended invariant across all input cases.',
    correctMentalModel:
      'Each transformation step must preserve the task invariant on typical inputs as well as empty, boundary, and edge-case inputs.',
    diagnosisSummary:
      'Static scan found no single catalog signature; behavioral counterexamples are needed to pinpoint the broken invariant.',
    baseConfidence: 0.62,
  },
};

function addLine(
  target: Partial<Record<MisconceptionCategory, number[]>>,
  category: MisconceptionCategory,
  lineNumber: number,
): void {
  if (lineNumber < 1) return;
  const list = target[category] ?? [];
  if (!list.includes(lineNumber)) {
    list.push(lineNumber);
    list.sort((a, b) => a - b);
  }
  target[category] = list;
}

function addScore(
  target: Partial<Record<MisconceptionCategory, number>>,
  category: MisconceptionCategory,
  points: number,
): void {
  target[category] = (target[category] ?? 0) + points;
}

function addSignal(signals: string[], signal: string): void {
  if (!signals.includes(signal)) {
    signals.push(signal);
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function extractAstSignals(code: string, functionName: string): AstAnalysis {
  const lines = code.split(/\r?\n/);
  const signals: string[] = [];
  const linesByCategory: Partial<Record<MisconceptionCategory, number[]>> = {};
  const scoreByCategory: Partial<Record<MisconceptionCategory, number>> = {};

  let insideLoopDepth = 0;
  let sawVarLoop = false;
  let sawShallowCopy = false;
  let sawSnapshotCopy = false;
  let sawRecursion = false;
  let sawOneChildGuard = false;

  const trimmedFn = functionName.trim();
  const recursionPattern =
    trimmedFn.length > 0 ? new RegExp(`\\b${escapeRegExp(trimmedFn)}\\s*\\(`) : null;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineNumber = idx + 1;
    const rawLine = lines[idx] ?? '';
    const line = rawLine.trim();

    if (!line || line.startsWith('//') || line.startsWith('*') || line.startsWith('/*')) {
      continue;
    }

    if (/\b(?:for|while)\s*\(/.test(line)) {
      insideLoopDepth += 1;
    }

    // 1. CLOSURE_CAPTURE_LOOP
    if (/\bfor\s*\(\s*var\b/.test(line)) {
      sawVarLoop = true;
      addSignal(signals, 'var-loop-counter');
      addLine(linesByCategory, 'CLOSURE_CAPTURE_LOOP', lineNumber);
      addScore(scoreByCategory, 'CLOSURE_CAPTURE_LOOP', 3);
    }
    if (
      insideLoopDepth > 0 &&
      (/\.\s*push\s*\(\s*(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/.test(line) ||
        /\bsetTimeout\s*\(/.test(line))
    ) {
      addSignal(signals, 'closure-in-loop');
      addLine(linesByCategory, 'CLOSURE_CAPTURE_LOOP', lineNumber);
      addScore(scoreByCategory, 'CLOSURE_CAPTURE_LOOP', sawVarLoop ? 3 : 1);
    }

    // 2. MUTATION_ALIASING
    if (/\.slice\s*\(\s*\)/.test(line) || /\[\s*\.\.\./.test(line)) {
      sawShallowCopy = true;
      addSignal(signals, 'shallow-copy-slice');
      addLine(linesByCategory, 'MUTATION_ALIASING', lineNumber);
      addScore(scoreByCategory, 'MUTATION_ALIASING', 2);
    }
    if (
      insideLoopDepth > 0 &&
      /\b[A-Za-z_$][\w$]*\s*\.\s*[A-Za-z_$][\w$]*\s*=(?!=)/.test(line)
    ) {
      addSignal(signals, 'nested-property-mutation');
      addLine(linesByCategory, 'MUTATION_ALIASING', lineNumber);
      addScore(scoreByCategory, 'MUTATION_ALIASING', sawShallowCopy ? 4 : 2);
    }

    // 3. BOUNDARY_OFF_BY_ONE
    if (/\bwhile\s*\(\s*[A-Za-z_$][\w$]*\s*<\s*[A-Za-z_$][\w$]*\s*\)/.test(line)) {
      addSignal(signals, 'strict-loop-bound-lt');
      addLine(linesByCategory, 'BOUNDARY_OFF_BY_ONE', lineNumber);
      addScore(scoreByCategory, 'BOUNDARY_OFF_BY_ONE', 3);
    }
    if (/\b(?:high|right|end)\s*=\s*mid\s*;/.test(line)) {
      addSignal(signals, 'non-shrinking-upper-bound');
      addLine(linesByCategory, 'BOUNDARY_OFF_BY_ONE', lineNumber);
      addScore(scoreByCategory, 'BOUNDARY_OFF_BY_ONE', 3);
    }
    if (/Math\.floor\s*\(\s*\([^)]*\+\s*[^)]*\)\s*\/\s*2\s*\)/.test(line)) {
      addSignal(signals, 'midpoint-binary-search');
      addScore(scoreByCategory, 'BOUNDARY_OFF_BY_ONE', 1);
    }

    // 4. STATE_STALE_SNAPSHOT
    if (/\bsnapshot\s*=\s*\{/.test(line) || /\b(?:prev|initial)[A-Z]\w*\s*=\s*\{/.test(line)) {
      sawSnapshotCopy = true;
      addSignal(signals, 'upfront-state-snapshot');
      addLine(linesByCategory, 'STATE_STALE_SNAPSHOT', lineNumber);
      addScore(scoreByCategory, 'STATE_STALE_SNAPSHOT', 2);
    }
    if (sawSnapshotCopy && /\bsnapshot\s*\[/.test(line)) {
      addSignal(signals, 'stale-snapshot-read');
      addLine(linesByCategory, 'STATE_STALE_SNAPSHOT', lineNumber);
      addScore(scoreByCategory, 'STATE_STALE_SNAPSHOT', 3);
    }
    if (
      insideLoopDepth > 0 &&
      /\bnextBalances\s*\[/.test(line) &&
      sawSnapshotCopy
    ) {
      addSignal(signals, 'ledger-balance-overwrite');
      addLine(linesByCategory, 'STATE_STALE_SNAPSHOT', lineNumber);
      addScore(scoreByCategory, 'STATE_STALE_SNAPSHOT', 2);
    }

    // 5. RECURSION_BASE_CASE
    if (/!\s*[A-Za-z_$][\w$]*\s*\.\s*(?:val|value)\b/.test(line)) {
      addSignal(signals, 'falsy-zero-value-guard');
      addLine(linesByCategory, 'RECURSION_BASE_CASE', lineNumber);
      addScore(scoreByCategory, 'RECURSION_BASE_CASE', 4);
    }
    if (
      /if\s*\(\s*!\s*[A-Za-z_$][\w$]*\s*\.\s*left\s*\)/.test(line) ||
      /if\s*\(\s*!\s*[A-Za-z_$][\w$]*\s*\.\s*right\s*\)/.test(line)
    ) {
      sawOneChildGuard = true;
    }
    if (
      recursionPattern &&
      recursionPattern.test(line) &&
      !/^\s*(?:export\s+)?(?:async\s+)?function\s+/.test(line)
    ) {
      sawRecursion = true;
      addSignal(signals, 'recursive-self-call');
      addScore(scoreByCategory, 'RECURSION_BASE_CASE', 1);
    }
    if (/\bMath\.min\s*\(/.test(line) && sawRecursion && !sawOneChildGuard) {
      addSignal(signals, 'unchecked-single-child-branch');
      addLine(linesByCategory, 'RECURSION_BASE_CASE', lineNumber);
      addScore(scoreByCategory, 'RECURSION_BASE_CASE', 3);
    }

    const opens = (line.match(/\{/g) ?? []).length;
    const closes = (line.match(/\}/g) ?? []).length;
    if (insideLoopDepth > 0 && closes > opens) {
      insideLoopDepth = Math.max(0, insideLoopDepth - (closes - opens));
    }
  }

  return { signals, linesByCategory, scoreByCategory };
}

function inferSyntaxSuspectLines(code: string, errorMessage?: string): number[] {
  if (errorMessage) {
    const match = errorMessage.match(/(?:student\.js:|line\s+)(\d+)/i);
    if (match?.[1]) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isInteger(parsed) && parsed >= 1) {
        return [parsed];
      }
    }
  }

  const stack: Array<{ char: string; line: number }> = [];
  const openers = new Set(['(', '{', '[']);
  const pairs: Record<string, string> = { ')': '(', '}': '{', ']': '[' };
  const lines = code.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    let quote: "'" | '"' | '`' | null = null;
    for (let c = 0; c < line.length; c += 1) {
      const ch = line[c];
      const next = line[c + 1];

      if (quote !== null) {
        if (ch === '\\') {
          c += 1;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }

      if (ch === '/' && next === '/') {
        break;
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        quote = ch;
        continue;
      }
      if (openers.has(ch)) {
        stack.push({ char: ch, line: i + 1 });
      } else if (ch in pairs) {
        const top = stack[stack.length - 1];
        if (!top || top.char !== pairs[ch]) {
          return [i + 1];
        }
        stack.pop();
      }
    }
  }

  const unclosed = stack[stack.length - 1];
  return [unclosed ? unclosed.line : 1];
}

function pickTopCategory(
  analysis: AstAnalysis,
  clinicalCase?: ClinicalCase,
): MisconceptionCategory {
  let bestCategory: MisconceptionCategory | null = null;
  let bestScore = 0;

  for (const [cat, score] of Object.entries(analysis.scoreByCategory)) {
    if (typeof score === 'number' && score > bestScore) {
      bestScore = score;
      bestCategory = cat as MisconceptionCategory;
    }
  }

  if (bestCategory && bestScore >= 3) {
    return bestCategory;
  }
  if (clinicalCase) {
    return clinicalCase.category;
  }
  return bestCategory ?? 'LOGIC_GENERAL';
}

function buildDeterministicTriage(
  input: RunTriageAgentInput,
  analysis: AstAnalysis,
  probeIssue: {
    status: 'syntax_error' | 'blocked' | 'missing_function';
    error?: string;
  } | null,
): TriageOutput {
  if (probeIssue) {
    const suspectLines =
      probeIssue.status === 'syntax_error'
        ? inferSyntaxSuspectLines(input.code, probeIssue.error)
        : [1];
    const signal =
      probeIssue.status === 'syntax_error'
        ? 'syntax-parse-error'
        : probeIssue.status === 'blocked'
          ? 'sandbox-policy-violation'
          : 'missing-target-function';

    const detail = probeIssue.error ?? `Sandbox reported ${probeIssue.status}.`;
    const base = MENTAL_MODELS.SYNTAX_OR_RUNTIME;
    const summaryPrefix = input.retryFeedback
      ? `Retry review confirmed ${probeIssue.status}: `
      : '';

    return TriageOutputSchema.parse({
      category: 'SYNTAX_OR_RUNTIME',
      confidence: 0.97,
      suspectLines,
      brokenMentalModel: base.brokenMentalModel,
      correctMentalModel: base.correctMentalModel,
      diagnosisSummary: `${summaryPrefix}${detail}`,
      astSignals: input.retryFeedback ? [signal, 'retry-refined-hypothesis'] : [signal],
    });
  }

  const category = pickTopCategory(analysis, input.clinicalCase);
  const modelInfo = MENTAL_MODELS[category];
  const matchedLines = analysis.linesByCategory[category] ?? [];
  const suspectLines = matchedLines.length > 0 ? matchedLines : [1];

  const signals = [...analysis.signals];
  if (signals.length === 0) {
    signals.push(input.clinicalCase ? `case-metadata:${input.clinicalCase.category}` : 'no-static-signature');
  }

  let confidence = modelInfo.baseConfidence;
  let diagnosisSummary = modelInfo.diagnosisSummary;

  if (input.clinicalCase && matchedLines.length === 0) {
    confidence = Math.max(0.55, Number((confidence - 0.18).toFixed(2)));
  }

  if (input.retryFeedback) {
    if (!signals.includes('retry-refined-hypothesis')) {
      signals.push('retry-refined-hypothesis');
    }
    confidence = Math.max(0.42, Number((confidence - 0.16).toFixed(2)));
    diagnosisSummary = `Refined after TestBench retry: ${input.retryFeedback} Initial pattern check pointed to ${category}; inspect edge cases or confirm whether the bug is already resolved.`;
  }

  return TriageOutputSchema.parse({
    category,
    confidence,
    suspectLines,
    brokenMentalModel: modelInfo.brokenMentalModel,
    correctMentalModel: modelInfo.correctMentalModel,
    diagnosisSummary,
    astSignals: signals,
  });
}

function buildNumberedCode(code: string): string {
  return code
    .split(/\r?\n/)
    .map((line, idx) => `${idx + 1}: ${line}`)
    .join('\n');
}

export async function runTriageAgent(
  input: RunTriageAgentInput,
): Promise<AgentExecution<TriageOutput>> {
  const analysis = extractAstSignals(input.code, input.functionName);

  // Use the isolated sandbox (never eval()) to catch syntax/policy/missing-function errors cleanly.
  const probe = runStudentFunction({
    code: input.code,
    functionName: input.functionName,
    args: [],
    timeoutMs: 120,
  });

  const probeIssue =
    probe.status === 'syntax_error' ||
    probe.status === 'blocked' ||
    probe.status === 'missing_function'
      ? { status: probe.status, error: probe.error }
      : null;

  const fallbackOutput = buildDeterministicTriage(input, analysis, probeIssue);

  const systemPrompt = [
    'You are TriageAgent, Agent 1 in CodeClinic\'s 4-agent clinical debugging rounds.',
    'Classify the student\'s JavaScript bug into exactly one MisconceptionCategory:',
    'CLOSURE_CAPTURE_LOOP | MUTATION_ALIASING | BOUNDARY_OFF_BY_ONE | STATE_STALE_SNAPSHOT | RECURSION_BASE_CASE | SYNTAX_OR_RUNTIME | LOGIC_GENERAL.',
    'Return ONLY valid JSON with keys: category, confidence (0..1), suspectLines (1-based ints), brokenMentalModel, correctMentalModel, diagnosisSummary, astSignals (string[]).',
    'Never output full solution code in your diagnosis.',
  ].join('\n');

  const userPromptParts = [
    `Function name: ${input.functionName}`,
    input.clinicalCase
      ? `Case: ${input.clinicalCase.id} (${input.clinicalCase.title}) — expected category hint: ${input.clinicalCase.category}`
      : 'Case: custom student submission',
    input.description ? `Description: ${input.description}` : '',
    `Deterministic AST signals: ${analysis.signals.join(', ') || 'none'}`,
    probeIssue ? `Sandbox pre-check issue: ${probeIssue.status} (${probeIssue.error ?? 'no detail'})` : 'Sandbox pre-check: parsed cleanly',
    input.retryFeedback
      ? `RETRY FEEDBACK from TestBenchAgent: ${input.retryFeedback}`
      : '',
    input.previousTriage
      ? `Previous triage hypothesis: ${JSON.stringify(input.previousTriage)}`
      : '',
    'Numbered code:',
    buildNumberedCode(input.code),
  ].filter(Boolean);

  const result = await callAdaptionJson({
    agent: 'triage',
    systemPrompt,
    userPrompt: userPromptParts.join('\n\n'),
    schema: TriageOutputSchema,
    memoryContext: input.memoryContext,
    fallback: () => fallbackOutput,
    temperature: 0.1,
  });

  const validated = TriageOutputSchema.parse(result.data);

  return {
    output: validated,
    mode: result.mode,
    model: result.model,
    latencyMs: result.latencyMs,
    ...(result.fallbackReason ? { fallbackReason: result.fallbackReason } : {}),
  };
}
