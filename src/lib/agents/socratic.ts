import { callAdaptionJson } from '@/lib/adaption/client';
import { enforceNoSolutionLeak } from '@/lib/guardrails/socratic-leak';
import {
  SocraticOutputSchema,
  type AdaptionMemoryContext,
  type ClinicalCase,
  type DiagramStep,
  type SocraticOutput,
  type TestBenchOutput,
  type TriageOutput,
} from '@/lib/types/clinic';
import type { AgentExecution } from './triage';

export interface RunSocraticAgentInput {
  code: string;
  functionName: string;
  triage: TriageOutput;
  testbench: TestBenchOutput;
  clinicalCase?: ClinicalCase;
  memoryContext: AdaptionMemoryContext;
}

function formatCompactValue(value: unknown, maxLen = 80): string {
  if (value === undefined) return 'undefined';
  try {
    const serialized = JSON.stringify(value);
    if (!serialized) return String(value);
    return serialized.length > maxLen
      ? `${serialized.slice(0, maxLen - 3)}...`
      : serialized;
  } catch {
    return String(value);
  }
}

function buildFailureContextLine(testbench: TestBenchOutput): string {
  const failing = testbench.failingCase;
  if (!failing) {
    return 'All initial probe cases passed, so inspect edge cases carefully.';
  }
  if (failing.status !== 'ok') {
    return `On "${failing.label}", execution stopped with ${failing.status}: ${failing.error ?? 'unexpected failure'}.`;
  }
  return `On "${failing.label}", expected ${formatCompactValue(failing.expected)} but got ${formatCompactValue(failing.actual)}.`;
}

function buildDiagramSteps(
  category: TriageOutput['category'],
  functionName: string,
): DiagramStep[] {
  switch (category) {
    case 'CLOSURE_CAPTURE_LOOP':
      return [
        {
          step: 1,
          title: 'Loop registers callbacks',
          stateLabel: 'shared var i: 0 -> 1 -> 2 -> 3',
          explanation:
            'Every queued handler closes over the same function-scoped slot instead of copying the iteration number.',
          kind: 'neutral',
        },
        {
          step: 2,
          title: 'Loop finishes before callbacks run',
          stateLabel: 'post-loop i === tasks.length',
          explanation:
            'The shared counter stops at the exit condition value before the first callback executes.',
          kind: 'bug',
        },
        {
          step: 3,
          title: 'Queued handlers read stale index',
          stateLabel: 'all handlers -> tasks[3] (undefined)',
          explanation:
            'Invoking each stored handler resolves the exact same binding, yielding repeated out-of-bounds indices.',
          kind: 'bug',
        },
        {
          step: 4,
          title: 'Per-iteration lexical slots',
          stateLabel: 'slot0=0, slot1=1, slot2=2',
          explanation:
            'With a block-scoped binding per iteration, each closure retains its own index when executed later.',
          kind: 'fix',
        },
      ];
    case 'MUTATION_ALIASING':
      return [
        {
          step: 1,
          title: 'Shallow copy duplicates outer array',
          stateLabel: 'preview[0] === items[0] (same ref)',
          explanation:
            'Copying only the container array leaves every element pointing to the original nested item object.',
          kind: 'neutral',
        },
        {
          step: 2,
          title: 'Discount mutates shared item',
          stateLabel: 'item#A.price: 20 -> 16',
          explanation:
            'Updating a property through the preview array modifies the exact object referenced by the original cart.',
          kind: 'bug',
        },
        {
          step: 3,
          title: 'Totals collapse together',
          stateLabel: 'originalTotal === previewTotal',
          explanation:
            'Both totals read the mutated item prices, erasing the untouched original snapshot.',
          kind: 'bug',
        },
        {
          step: 4,
          title: 'Clone each item before updating',
          stateLabel: 'items[0]=#A(20), preview[0]=#B(16)',
          explanation:
            'Giving the preview array distinct cloned item objects isolates the discount mutation safely.',
          kind: 'fix',
        },
      ];
    case 'BOUNDARY_OFF_BY_ONE':
      return [
        {
          step: 1,
          title: 'Closed search window starts full',
          stateLabel: '[low=0 .. high=len-1]',
          explanation:
            'Both endpoints represent valid candidate indices inside the sorted array.',
          kind: 'neutral',
        },
        {
          step: 2,
          title: 'Upper branch keeps inspected mid',
          stateLabel: 'high = mid (mid already checked)',
          explanation:
            'Because `nums[mid]` was already greater than target, leaving `mid` inside the window risks stalling.',
          kind: 'bug',
        },
        {
          step: 3,
          title: 'Loop exits one step too early',
          stateLabel: 'low === high -> loop skipped',
          explanation:
            'Strict `low < high` stops before inspecting the final remaining candidate, returning `-1` erroneously.',
          kind: 'bug',
        },
        {
          step: 4,
          title: 'Shrink strictly and include equality',
          stateLabel: 'closed [low, high] shrinks past mid; checks single-element window',
          explanation:
            'Inspecting the final single-element interval and excluding the already-checked midpoint guarantees termination while visiting every candidate.',
          kind: 'fix',
        },
      ];
    case 'STATE_STALE_SNAPSHOT':
      return [
        {
          step: 1,
          title: 'Snapshot frozen before batch',
          stateLabel: 'snapshot.alice = 100',
          explanation:
            'A static pre-loop copy records starting balances before any transfer executes.',
          kind: 'neutral',
        },
        {
          step: 2,
          title: 'Transfer 1 updates live ledger',
          stateLabel: 'next.alice = 70 (snapshot still 100)',
          explanation:
            'The first debit updates `nextBalances`, leaving `snapshot` outdated.',
          kind: 'bug',
        },
        {
          step: 3,
          title: 'Transfer 2 reads stale snapshot',
          stateLabel: 'reads 100 -> overwrites next.alice = 75',
          explanation:
            'Validating and subtracting against the old snapshot clobbers transfer 1 and breaks overdraft checks.',
          kind: 'bug',
        },
        {
          step: 4,
          title: 'Read from evolving ledger state',
          stateLabel: 'tx2 reads next.alice = 70 -> 45',
          explanation:
            'Reading and writing the same live balance record preserves sequential conservation across the batch.',
          kind: 'fix',
        },
      ];
    case 'RECURSION_BASE_CASE':
      return [
        {
          step: 1,
          title: 'Falsy check treats 0 as empty',
          stateLabel: 'node.val === 0 -> !node.val is true',
          explanation:
            'A real node holding numeric `0` gets discarded as if no node existed.',
          kind: 'bug',
        },
        {
          step: 2,
          title: 'Skewed node has one missing child',
          stateLabel: 'left=null (0), right=subtree (2)',
          explanation:
            'A node with one child is not a leaf, yet the missing sibling returns depth `0`.',
          kind: 'bug',
        },
        {
          step: 3,
          title: 'Math.min chooses phantom branch',
          stateLabel: '1 + Math.min(0, 2) === 1',
          explanation:
            'Taking the minimum with the null branch terminates prematurely above any true leaf.',
          kind: 'bug',
        },
        {
          step: 4,
          title: 'Check null explicitly and follow existing child',
          stateLabel: 'only descend non-null child until leaf',
          explanation:
            'Only nodes with both children missing count as leaves, so single-child nodes recurse down their valid side.',
          kind: 'fix',
        },
      ];
    case 'SYNTAX_OR_RUNTIME':
      return [
        {
          step: 1,
          title: 'Sandbox parses source code',
          stateLabel: `${functionName} parse stage`,
          explanation:
            'Before any test inputs run, the VM must parse delimiters, syntax, and allowed identifiers.',
          kind: 'neutral',
        },
        {
          step: 2,
          title: 'Execution halted before logic runs',
          stateLabel: 'syntax / policy / symbol error',
          explanation:
            'A broken delimiter, missing function name, or blocked construct prevented execution.',
          kind: 'bug',
        },
        {
          step: 3,
          title: 'Fix structure then re-run rounds',
          stateLabel: 'parse ok -> behavioral tests execute',
          explanation:
            'Once the code parses cleanly and exports the expected function name, counterexamples can probe logic bugs.',
          kind: 'fix',
        },
      ];
    case 'LOGIC_GENERAL':
      return [
        {
          step: 1,
          title: 'Input enters function',
          stateLabel: `${functionName}(args)`,
          explanation:
            'Trace the initial values of parameters and accumulator variables.',
          kind: 'neutral',
        },
        {
          step: 2,
          title: 'Invariant diverges from expectation',
          stateLabel: 'actual !== expected',
          explanation:
            'At least one branch or update produces an output that disagrees with the failing counterexample.',
          kind: 'bug',
        },
        {
          step: 3,
          title: 'Verify boundary & general cases',
          stateLabel: 'visible + hidden checks pass',
          explanation:
            'Repairing the underlying rule ensures both the failing case and unseen edge cases hold.',
          kind: 'fix',
        },
      ];
  }
}

function buildDeterministicSocratic(input: RunSocraticAgentInput): SocraticOutput {
  const { triage, testbench, memoryContext, functionName } = input;
  const lineHint =
    triage.suspectLines.length > 0
      ? `line(s) ${triage.suspectLines.join(', ')}`
      : 'the main function body';
  const failureSummary = buildFailureContextLine(testbench);
  const isRecurring = memoryContext.recurringCategories.includes(triage.category);
  const memoryNote = isRecurring
    ? ` Since ${triage.category} has appeared before in your sessions, slow down and trace each state change explicitly.`
    : '';
  const styleNote =
    memoryContext.preferredHintStyle === 'trace-first'
      ? ' Write down variable values at each step before editing.'
      : memoryContext.preferredHintStyle === 'visual'
        ? ' Pair your trace with the state-transition diagram below.'
        : ' Explain the invariant aloud in one sentence before editing.';

  const templates: Record<
    TriageOutput['category'],
    {
      opening: string;
      tier1: string;
      tier2: string;
      tier3Prompt: string;
      tier3Snippet: string;
    }
  > = {
    CLOSURE_CAPTURE_LOOP: {
      opening: `${failureSummary} When those queued callbacks run after the loop exits, which value of the loop counter do they actually read?`,
      tier1: `Inspect ${lineHint}.${memoryNote} At the moment the callbacks are invoked (not created), what is the loop variable equal to?${styleNote}`,
      tier2:
        'Contrast how a single function-scoped `var` box behaves across loop iterations versus giving each iteration its own lexical binding. How many slots exist in memory when the loop finishes?',
      tier3Prompt:
        'Change only the loop binding declaration so each iteration captures its own lexical index (keep the rest of the structure intact).',
      tier3Snippet: `// Fill in the TODO blanks only:\nfor (/* TODO: per-iteration block-scoped keyword */ i = 0; i < tasks.length; i++) {\n  /* TODO: keep callback reading its own iteration slot */\n}`,
    },
    MUTATION_ALIASING: {
      opening: `${failureSummary} Why did the original cart total and items change when your loop only wrote to the preview array?`,
      tier1: `Look at how the preview array is created on ${lineHint}.${memoryNote} Does copying an array duplicate the nested objects inside it, or only the pointers to them?${styleNote}`,
      tier2:
        'Picture two array variables holding references to the same item object in memory. If you update `.price` through one array, what must the other array see?',
      tier3Prompt:
        'Clone each item object when constructing `preview` so mutating `item.price` affects only the new copy.',
      tier3Snippet: `// Fill in the TODO blank to break shared object references:\nconst preview = items.map((item) => (/* TODO: return a shallow copy of item */));`,
    },
    BOUNDARY_OFF_BY_ONE: {
      opening: `${failureSummary} What happens to the loop condition and upper pointer when only one candidate index remains?`,
      tier1: `Trace \`low\`, \`high\`, and \`mid\` on ${lineHint} for a single-element input.${memoryNote} Does the loop body ever execute when \`low === high\`?${styleNote}`,
      tier2:
        'When your interval `[low, high]` is closed (both ends valid), compare what must happen when `low === high` and why setting `high = mid` keeps an already-checked element inside the window.',
      tier3Prompt:
        'Update both the loop condition and the upper-bound contraction so the closed interval shrinks strictly and checks the last element.',
      tier3Snippet: `// Fill in the TODO blanks for a closed [low, high] invariant:\nwhile (/* TODO: include single-element window */) {\n  // ...\n  high = /* TODO: exclude already-checked mid */;\n}`,
    },
    STATE_STALE_SNAPSHOT: {
      opening: `${failureSummary} When transfer #2 runs inside the loop, which balance object does it read from?`,
      tier1: `Check ${lineHint}.${memoryNote} Compare the sender balance right after transfer #1 against the value read at the start of transfer #2.${styleNote}`,
      tier2:
        'Think about sequential consistency: if a pre-loop snapshot stays frozen while writes go to `nextBalances`, what happens to both earlier debits and subsequent overdraft guards?',
      tier3Prompt:
        'Point the per-transfer balance reads at the live updated object instead of the frozen pre-loop copy.',
      tier3Snippet: `// Fill in the TODO blanks to read live state:\nconst fromBal = /* TODO: read current sender balance */;\nconst toBal = /* TODO: read current receiver balance */;`,
    },
    RECURSION_BASE_CASE: {
      opening: `${failureSummary} How does your base case treat a valid node whose \`val\` is \`0\`, and what does it return for a missing sibling branch?`,
      tier1: `Trace ${lineHint} with a node holding \`val: 0\` and with a right-skewed chain.${memoryNote} Which guard fires early before reaching a true leaf?${styleNote}`,
      tier2:
        'Separate two different questions: (1) is this node actually missing (`null` / `undefined`), and (2) is a node with one child allowed to count the missing sibling as depth `0` inside `Math.min`?',
      tier3Prompt:
        'Check nullish identity explicitly, then handle one-child nodes before calling `Math.min`.',
      tier3Snippet: `// Fill in the TODO guards (zero is a valid node value!):\nif (/* TODO: strict null/undefined check */) return 0;\nif (!root.left) return /* TODO: follow existing right subtree */;\nif (!root.right) return /* TODO: follow existing left subtree */;`,
    },
    SYNTAX_OR_RUNTIME: {
      opening: `${failureSummary} Which delimiter, keyword, or function declaration around ${lineHint} stops JavaScript from executing \`${functionName}\`?`,
      tier1: `Check ${lineHint} character by character for matching parentheses, braces, brackets, or exact function naming.${memoryNote}${styleNote}`,
      tier2:
        'JavaScript parses structure before running any logic: every opened `(`, `{`, or `[` must match a closing partner, and the exported function name must match the expected identifier.',
      tier3Prompt:
        'Repair the structural error around the flagged line before moving on to behavioral tests.',
      tier3Snippet: `// /* TODO: balance delimiters around ${lineHint} and verify function name "${functionName}" */`,
    },
    LOGIC_GENERAL: {
      opening: `${failureSummary} Which assumption in your current logic breaks on that input?`,
      tier1: `Walk through ${lineHint} step by step with the failing input.${memoryNote} Where does the actual state first diverge from what you expected?${styleNote}`,
      tier2:
        'State the invariant that should remain true before and after every iteration or branch. Which edge case (empty, single-element, boundary, or duplicate) violates that invariant?',
      tier3Prompt:
        'Update only the condition or state update where the invariant first breaks, using the scaffold below.',
      tier3Snippet: `// /* TODO: repair the invariant check inside ${functionName}(...) near ${lineHint} */`,
    },
  };

  const selected = templates[triage.category];

  return SocraticOutputSchema.parse({
    openingQuestion: selected.opening,
    tiers: [
      {
        level: 1,
        label: 'Observe',
        prompt: selected.tier1,
      },
      {
        level: 2,
        label: 'Mental Model',
        prompt: selected.tier2,
      },
      {
        level: 3,
        label: 'Constrained Scaffold',
        prompt: selected.tier3Prompt,
        codeSnippet: selected.tier3Snippet,
      },
    ],
    diagramSteps: buildDiagramSteps(triage.category, functionName),
    forbiddenLeakDetected: false,
  });
}

export async function runSocraticAgent(
  input: RunSocraticAgentInput,
): Promise<AgentExecution<SocraticOutput>> {
  const fallbackOutput = buildDeterministicSocratic(input);

  const systemPrompt = [
    'You are SocraticMentorAgent, Agent 3 in CodeClinic\'s 4-agent clinical debugging rounds.',
    'Guide the student to repair their broken mental model WITHOUT revealing the solution.',
    'Strict educational rules:',
    '- Tier 1 (level 1, "Observe"): ask a sharp observation question pointing to the failing counterexample and suspect lines. ZERO solution code.',
    '- Tier 2 (level 2, "Mental Model"): contrast the broken vs correct mental model. ZERO solution code.',
    '- Tier 3 (level 3, "Constrained Scaffold"): provide targeted guidance with a codeSnippet containing deliberate /* TODO: ... */ blanks. NEVER write a full copy-paste solution.',
    '- Include 3 to 4 diagramSteps with kind "bug", "neutral", or "fix".',
    'Return ONLY valid JSON matching SocraticOutputSchema.',
  ].join('\n');

  const userPrompt = [
    `Function name: ${input.functionName}`,
    `MisconceptionCategory: ${input.triage.category}`,
    `Suspect lines: ${input.triage.suspectLines.join(', ')}`,
    `Broken mental model: ${input.triage.brokenMentalModel}`,
    `Correct mental model: ${input.triage.correctMentalModel}`,
    `TestBench finding: ${buildFailureContextLine(input.testbench)}`,
    `Student preferred hint style: ${input.memoryContext.preferredHintStyle}`,
    `Recurring misconceptions: ${input.memoryContext.recurringCategories.join(', ') || 'none'}`,
    'Student code:',
    input.code,
  ].join('\n\n');

  const result = await callAdaptionJson({
    agent: 'socratic',
    systemPrompt,
    userPrompt,
    schema: SocraticOutputSchema,
    memoryContext: input.memoryContext,
    fallback: () => fallbackOutput,
    temperature: 0.3,
  });

  const normalizedData = SocraticOutputSchema.parse(result.data);

  // MANDATORY ADR-001: enforce strict No-Solution-Leak guardrail before returning.
  const guarded = enforceNoSolutionLeak(normalizedData, {
    functionName: input.functionName,
    referenceSolution: input.clinicalCase?.referenceSolution,
    studentVerified: false,
  });

  const validated = SocraticOutputSchema.parse(guarded);

  return {
    output: validated,
    mode: result.mode,
    model: result.model,
    latencyMs: result.latencyMs,
    ...(result.fallbackReason ? { fallbackReason: result.fallbackReason } : {}),
  };
}
