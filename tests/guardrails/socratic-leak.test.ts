import { describe, it, expect } from 'vitest';
import { SocraticOutputSchema, type SocraticOutput } from '@/lib/types/clinic';
import { enforceNoSolutionLeak } from '@/lib/guardrails/socratic-leak';

const CLOSURE_REFERENCE_SOLUTION = `function scheduleLabels(n) {
  const callbacks = [];
  for (let i = 0; i < n; i++) {
    callbacks.push(() => i);
  }
  return callbacks.map((fn) => fn());
}`;

const BINARY_SEARCH_REFERENCE_SOLUTION = `function binarySearch(arr, target) {
  let low = 0;
  let high = arr.length - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (arr[mid] === target) return mid;
    if (arr[mid] < target) low = mid + 1;
    else high = mid - 1;
  }
  return -1;
}`;

const TWO_STATEMENT_REFERENCE_SOLUTION = `function applyTax(items, rate) {
  const copy = items.map((item) => ({ ...item, total: item.price * (1 + rate) }));
  return copy.filter((item) => item.total > 0);
}`;

function makeCleanOutput(): SocraticOutput {
  return {
    openingQuestion:
      'When the scheduled callbacks finally execute, which binding of `i` do they read?',
    tiers: [
      {
        level: 1,
        label: 'Observe',
        prompt:
          'Compare the returned array `[3, 3, 3]` against `[0, 1, 2]`. What value does `i` hold once the loop exits?',
      },
      {
        level: 2,
        label: 'Mental Model',
        prompt:
          'Trace the single function-scoped `var` box shared across every iteration:\n```js\n// After loop exits: i === 3\n// Every closure reads the same slot\n```\nHow would a per-iteration lexical slot change what each callback sees?',
      },
      {
        level: 3,
        label: 'Constrained Scaffold',
        prompt:
          'Update only the loop binding declaration so each iteration gets its own lexical slot.',
        codeSnippet: `function scheduleLabels(n) {
  const callbacks = [];
  for (/* TODO: block-scoped binding */ i = 0; i < n; i++) {
    callbacks.push(() => i);
  }
  return callbacks.map((fn) => fn());
}`,
      },
    ],
    diagramSteps: [
      {
        step: 1,
        title: 'Shared binding',
        stateLabel: 'shared i = 3',
        explanation: 'All closures point to the same var slot after the loop finishes.',
        kind: 'bug',
      },
      {
        step: 2,
        title: 'Per-iteration slot',
        stateLabel: 'i0 = 0, i1 = 1, i2 = 2',
        explanation: 'Each iteration owns a distinct lexical binding.',
        kind: 'fix',
      },
    ],
    forbiddenLeakDetected: false,
  };
}

describe('enforceNoSolutionLeak (ADR-001)', () => {
  it('passes clean Socratic prompts without flagging forbiddenLeakDetected and without mutating input', () => {
    const input = makeCleanOutput();
    const snapshot = structuredClone(input);

    const result = enforceNoSolutionLeak(input, {
      functionName: 'scheduleLabels',
      referenceSolution: CLOSURE_REFERENCE_SOLUTION,
    });

    expect(SocraticOutputSchema.safeParse(result).success).toBe(true);
    expect(result.forbiddenLeakDetected).toBe(false);
    expect(result).toEqual(snapshot);
    expect(input).toEqual(snapshot);
    expect(result).not.toBe(input);
    expect(result.diagramSteps).not.toBe(input.diagramSteps);
  });

  it('redacts full function declaration leaked in Tier 1 while preserving pedagogical question text', () => {
    const input = makeCleanOutput();
    input.tiers[0].prompt = [
      'Notice what happens to `i` after the loop finishes.',
      '```js',
      CLOSURE_REFERENCE_SOLUTION,
      '```',
      'Why does changing that binding alter each callback result?',
    ].join('\n\n');

    const result = enforceNoSolutionLeak(input, {
      functionName: 'scheduleLabels',
      referenceSolution: CLOSURE_REFERENCE_SOLUTION,
    });

    expect(SocraticOutputSchema.safeParse(result).success).toBe(true);
    expect(result.forbiddenLeakDetected).toBe(true);
    expect(result.tiers[0].prompt).toContain(
      'Notice what happens to `i` after the loop finishes.',
    );
    expect(result.tiers[0].prompt).toContain(
      'Why does changing that binding alter each callback result?',
    );
    expect(result.tiers[0].prompt).not.toContain('for (let i = 0');
    expect(result.tiers[0].prompt).not.toContain('function scheduleLabels');
  });

  it('redacts arrow function declarations and leaked codeSnippet in Tier 2', () => {
    const input = makeCleanOutput();
    input.tiers[1] = {
      level: 2,
      label: 'Mental Model',
      prompt: [
        'Think about inclusive bounds.',
        '```javascript',
        'const binarySearch = (arr, target) => {',
        '  let low = 0;',
        '  let high = arr.length - 1;',
        '  while (low <= high) {',
        '    const mid = Math.floor((low + high) / 2);',
        '    if (arr[mid] === target) return mid;',
        '    if (arr[mid] < target) low = mid + 1;',
        '    else high = mid - 1;',
        '  }',
        '  return -1;',
        '};',
        '```',
        'What happens when `low === high` on a 1-element array?',
      ].join('\n'),
      codeSnippet: BINARY_SEARCH_REFERENCE_SOLUTION,
    };

    const result = enforceNoSolutionLeak(input, {
      functionName: 'binarySearch',
      referenceSolution: BINARY_SEARCH_REFERENCE_SOLUTION,
    });

    expect(SocraticOutputSchema.safeParse(result).success).toBe(true);
    expect(result.forbiddenLeakDetected).toBe(true);
    expect(result.tiers[1].prompt).toContain('Think about inclusive bounds.');
    expect(result.tiers[1].prompt).toContain(
      'What happens when `low === high` on a 1-element array?',
    );
    expect(result.tiers[1].prompt).not.toContain('while (low <= high)');
    expect(result.tiers[1].prompt).not.toContain('const binarySearch');
    expect(result.tiers[1].codeSnippet).toBeUndefined();
  });

  it('redacts multi-line solution body (>= 3 statements) in Tier 1 even without a function header', () => {
    const input = makeCleanOutput();
    input.tiers[0].prompt = [
      'Check the pointer updates:',
      '```js',
      'let low = 0;',
      'let high = arr.length - 1;',
      'while (low <= high) {',
      '  const mid = Math.floor((low + high) / 2);',
      '  if (arr[mid] === target) return mid;',
      '}',
      '```',
      'Which index gets skipped if the loop stops early?',
    ].join('\n');

    const result = enforceNoSolutionLeak(input, {
      functionName: 'binarySearch',
    });

    expect(SocraticOutputSchema.safeParse(result).success).toBe(true);
    expect(result.forbiddenLeakDetected).toBe(true);
    expect(result.tiers[0].prompt).toContain('Check the pointer updates:');
    expect(result.tiers[0].prompt).toContain(
      'Which index gets skipped if the loop stops early?',
    );
    expect(result.tiers[0].prompt).not.toContain('while (low <= high)');
  });

  it('redacts 2-statement Tier 2 snippet solely via >= 0.72 normalized token overlap against referenceSolution', () => {
    const input = makeCleanOutput();
    input.tiers[1].prompt = [
      'Notice how immutability prevents aliasing:',
      '```js',
      'const copy = items.map((item) => ({ ...item, total: item.price * (1 + rate) }));',
      'return copy.filter((item) => item.total > 0);',
      '```',
      'Why does creating a new object per element avoid mutating the original cart?',
    ].join('\n');

    const result = enforceNoSolutionLeak(input, {
      functionName: 'applyTax',
      referenceSolution: TWO_STATEMENT_REFERENCE_SOLUTION,
    });

    expect(SocraticOutputSchema.safeParse(result).success).toBe(true);
    expect(result.forbiddenLeakDetected).toBe(true);
    expect(result.tiers[1].prompt).toContain(
      'Why does creating a new object per element avoid mutating the original cart?',
    );
    expect(result.tiers[1].prompt).not.toContain('item.price * (1 + rate)');
  });

  it('redacts unfenced function declarations and expression arrows in openingQuestion, Tier 1, and diagramSteps', () => {
    const input = makeCleanOutput();
    input.openingQuestion =
      'Here is the fix: function scheduleLabels(n) { const c = []; for (let i = 0; i < n; i++) { c.push(() => i); } return c.map((f) => f()); } Now explain why it works.';
    input.tiers[0].prompt =
      'Try this: const scheduleLabels = (n) => Array.from({ length: n }, (_, i) => i);\nWhat does each element capture?';
    input.diagramSteps[1].explanation =
      'Fixed by function scheduleLabels(n) { const c = []; for (let i = 0; i < n; i++) { c.push(() => i); } return c.map((f) => f()); }';

    const result = enforceNoSolutionLeak(input, {
      functionName: 'scheduleLabels',
      referenceSolution: CLOSURE_REFERENCE_SOLUTION,
    });

    expect(SocraticOutputSchema.safeParse(result).success).toBe(true);
    expect(result.forbiddenLeakDetected).toBe(true);
    expect(result.openingQuestion).toContain('Now explain why it works.');
    expect(result.openingQuestion).not.toContain('for (let i = 0');
    expect(result.tiers[0].prompt).toContain('What does each element capture?');
    expect(result.tiers[0].prompt).not.toContain('Array.from');
    expect(result.diagramSteps[1].explanation).not.toContain('for (let i = 0');
  });

  it('redacts high-similarity copy of referenceSolution in Tier 3 when it lacks TODO or ___ blanks', () => {
    const input = makeCleanOutput();
    input.tiers[2] = {
      level: 3,
      label: 'Constrained Scaffold',
      prompt: [
        'Use this corrected implementation:',
        '```js',
        CLOSURE_REFERENCE_SOLUTION,
        '```',
      ].join('\n'),
      codeSnippet: CLOSURE_REFERENCE_SOLUTION,
    };

    const result = enforceNoSolutionLeak(input, {
      functionName: 'scheduleLabels',
      referenceSolution: CLOSURE_REFERENCE_SOLUTION,
    });

    expect(SocraticOutputSchema.safeParse(result).success).toBe(true);
    expect(result.forbiddenLeakDetected).toBe(true);
    expect(result.tiers[2].prompt).toContain('Use this corrected implementation:');
    expect(result.tiers[2].prompt).not.toContain('for (let i = 0');
    expect(result.tiers[2].codeSnippet ?? '').not.toContain('for (let i = 0');
    expect(result.tiers[2].codeSnippet ?? '').toContain('TODO');
  });

  it('allows Tier 3 scaffold resembling referenceSolution when it contains ___ blanks', () => {
    const input = makeCleanOutput();
    const underscoreScaffold = `function scheduleLabels(n) {
  const callbacks = [];
  for (___ i = 0; i < n; i++) {
    callbacks.push(() => i);
  }
  return callbacks.map((fn) => fn());
}`;
    input.tiers[2] = {
      level: 3,
      label: 'Constrained Scaffold',
      prompt: 'Fill in the blank keyword:\n```js\n' + underscoreScaffold + '\n```',
      codeSnippet: underscoreScaffold,
    };

    const result = enforceNoSolutionLeak(input, {
      functionName: 'scheduleLabels',
      referenceSolution: CLOSURE_REFERENCE_SOLUTION,
    });

    expect(SocraticOutputSchema.safeParse(result).success).toBe(true);
    expect(result.forbiddenLeakDetected).toBe(false);
    expect(result.tiers[2].codeSnippet).toBe(underscoreScaffold);
    expect(result.tiers[2].prompt).toContain('for (___ i = 0');
  });

  it('redacts full copy-paste function in Tier 3 without blanks even when referenceSolution is omitted', () => {
    const input = makeCleanOutput();
    input.tiers[2] = {
      level: 3,
      label: 'Constrained Scaffold',
      prompt: 'Try rewriting your helper carefully.',
      codeSnippet: `function computeDiscount(items) {
  const copy = items.map((item) => ({ ...item }));
  for (const item of copy) {
    item.price = item.price * 0.9;
  }
  return copy;
}`,
    };

    const result = enforceNoSolutionLeak(input, {
      functionName: 'computeDiscount',
    });

    expect(SocraticOutputSchema.safeParse(result).success).toBe(true);
    expect(result.forbiddenLeakDetected).toBe(true);
    expect(result.tiers[2].codeSnippet ?? '').not.toContain('item.price = item.price * 0.9');
    expect(result.tiers[2].codeSnippet ?? '').toContain('TODO');
  });

  it('allows full solution in Tier 3 only when studentVerified is true while still redacting Tier 1 leaks', () => {
    const verifiedClean = makeCleanOutput();
    verifiedClean.tiers[2].codeSnippet = CLOSURE_REFERENCE_SOLUTION;

    const cleanResult = enforceNoSolutionLeak(verifiedClean, {
      functionName: 'scheduleLabels',
      referenceSolution: CLOSURE_REFERENCE_SOLUTION,
      studentVerified: true,
    });

    expect(SocraticOutputSchema.safeParse(cleanResult).success).toBe(true);
    expect(cleanResult.forbiddenLeakDetected).toBe(false);
    expect(cleanResult.tiers[2].codeSnippet).toBe(CLOSURE_REFERENCE_SOLUTION);

    const tier1LeakEvenWhenVerified = makeCleanOutput();
    tier1LeakEvenWhenVerified.tiers[0].prompt =
      'Look here:\n```js\n' + CLOSURE_REFERENCE_SOLUTION + '\n```';

    const leakResult = enforceNoSolutionLeak(tier1LeakEvenWhenVerified, {
      functionName: 'scheduleLabels',
      referenceSolution: CLOSURE_REFERENCE_SOLUTION,
      studentVerified: true,
    });

    expect(SocraticOutputSchema.safeParse(leakResult).success).toBe(true);
    expect(leakResult.forbiddenLeakDetected).toBe(true);
    expect(leakResult.tiers[0].prompt).not.toContain('for (let i = 0');
  });

  it('preserves pre-existing forbiddenLeakDetected true and handles special regex characters in functionName', () => {
    const input = makeCleanOutput();
    input.forbiddenLeakDetected = true;

    const result = enforceNoSolutionLeak(input, {
      functionName: 'calc$Price(v1)',
    });

    expect(SocraticOutputSchema.safeParse(result).success).toBe(true);
    expect(result.forbiddenLeakDetected).toBe(true);
    expect(result.tiers).toEqual(input.tiers);
  });

  it('rejects verbatim referenceSolution in Tier 3 even when a trailing TODO comment is appended, and sanitizes diagramSteps.title', () => {
    const input = makeCleanOutput();
    input.tiers[2] = {
      level: 3,
      label: 'Constrained Scaffold',
      prompt: 'Complete this scaffold.',
      codeSnippet: `${CLOSURE_REFERENCE_SOLUTION}\n// TODO: verify with tests`,
    };
    input.diagramSteps[0].title =
      'Solution: function scheduleLabels(n) { const c = []; for (let i = 0; i < n; i++) { c.push(() => i); } return c.map((f) => f()); }';

    const result = enforceNoSolutionLeak(input, {
      functionName: 'scheduleLabels',
      referenceSolution: CLOSURE_REFERENCE_SOLUTION,
    });

    expect(SocraticOutputSchema.safeParse(result).success).toBe(true);
    expect(result.forbiddenLeakDetected).toBe(true);
    expect(result.tiers[2].codeSnippet ?? '').not.toContain('for (let i = 0');
    expect(result.diagramSteps[0].title).not.toContain('for (let i = 0');
  });
});
