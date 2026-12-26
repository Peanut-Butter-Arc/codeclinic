import type { AgentId, InferenceMode, MisconceptionCategory } from '@/lib/types/clinic';

export const PROFILE_STORAGE_KEY = 'codeclinic.profile.v1';

export const CUSTOM_CASE_ID = 'custom';

export const DEFAULT_CUSTOM_CODE = `function sumEven(nums) {
  let total = 0;
  for (let i = 0; i <= nums.length; i++) {
    if (nums[i] % 2 === 0) {
      total += nums[i];
    }
  }
  return total;
}
`;

export const DEFAULT_CUSTOM_FUNCTION = 'sumEven';
export const DEFAULT_CUSTOM_DESCRIPTION =
  'Should sum all even numbers in the array without reading out of bounds.';

export const CORE_CLINICAL_CATEGORIES: MisconceptionCategory[] = [
  'CLOSURE_CAPTURE_LOOP',
  'MUTATION_ALIASING',
  'BOUNDARY_OFF_BY_ONE',
  'STATE_STALE_SNAPSHOT',
  'RECURSION_BASE_CASE',
];

export const CATEGORY_META: Record<
  MisconceptionCategory,
  { label: string; shortLabel: string; description: string }
> = {
  CLOSURE_CAPTURE_LOOP: {
    label: 'Loop Closure Capture',
    shortLabel: 'Closures',
    description: 'Shared mutable binding captured across callbacks or delayed invocations.',
  },
  MUTATION_ALIASING: {
    label: 'Reference Aliasing',
    shortLabel: 'Aliasing',
    description: 'In-place mutation of nested objects leaking across views or snapshots.',
  },
  BOUNDARY_OFF_BY_ONE: {
    label: 'Boundary Off-By-One',
    shortLabel: 'Boundaries',
    description: 'Loop or binary-search invariant skipping endpoints or stalling.',
  },
  STATE_STALE_SNAPSHOT: {
    label: 'Stale State Snapshot',
    shortLabel: 'Stale State',
    description: 'Reading stale captured state before batched updates settle.',
  },
  RECURSION_BASE_CASE: {
    label: 'Recursion Base Case',
    shortLabel: 'Base Cases',
    description: 'Falsy-zero trap or missing leaf/empty termination branch.',
  },
  SYNTAX_OR_RUNTIME: {
    label: 'Syntax / Runtime',
    shortLabel: 'Runtime',
    description: 'Execution or parse error preventing normal evaluation.',
  },
  LOGIC_GENERAL: {
    label: 'General Logic',
    shortLabel: 'Logic',
    description: 'General algorithmic mismatch between intent and observed behavior.',
  },
};

export const AGENT_ORDER: AgentId[] = ['triage', 'testbench', 'socratic', 'verifier'];

export const AGENT_META: Record<AgentId, { name: string; shortName: string; role: string }> = {
  triage: {
    name: 'TriageAgent',
    shortName: 'Triage',
    role: 'AST + misconception diagnosis',
  },
  testbench: {
    name: 'TestBenchAgent',
    shortName: 'TestBench',
    role: 'Isolated counterexample repro',
  },
  socratic: {
    name: 'SocraticMentorAgent',
    shortName: 'Socratic',
    role: '3-tier zero-leak coaching',
  },
  verifier: {
    name: 'VerifierAgent',
    shortName: 'Verifier',
    role: 'Hidden tests + mastery delta',
  },
};

export type AgentNodeStatus = 'idle' | 'running' | 'retrying' | 'complete' | 'error';

export interface AgentNodeState {
  status: AgentNodeStatus;
  attempt: number;
  latencyMs?: number;
  mode?: InferenceMode;
  summary?: string;
}

export function createInitialAgentStates(): Record<AgentId, AgentNodeState> {
  return {
    triage: { status: 'idle', attempt: 0 },
    testbench: { status: 'idle', attempt: 0 },
    socratic: { status: 'idle', attempt: 0 },
    verifier: { status: 'idle', attempt: 0 },
  };
}

export function formatClinicalValue(value: unknown, maxLength = 72): string {
  let rendered: string;
  if (value === undefined) {
    rendered = 'undefined';
  } else if (typeof value === 'function') {
    rendered = '[Function]';
  } else {
    try {
      const json = JSON.stringify(value);
      rendered = json === undefined ? String(value) : json;
    } catch {
      rendered = String(value);
    }
  }
  if (rendered.length > maxLength) {
    return `${rendered.slice(0, maxLength - 1)}…`;
  }
  return rendered;
}

export function formatClockTime(isoTimestamp: string): string {
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) {
    return '--:--:--';
  }
  return parsed.toLocaleTimeString([], {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatArgsCall(functionName: string, args: unknown[]): string {
  const argText = args.map((item) => formatClinicalValue(item, 44)).join(', ');
  return `${functionName}(${argText})`;
}

/**
 * Pure judge-demo shortcut snippets matching ONLY the visible public seedTests
 * for each curated case so judges can trigger VerifierAgent's anti-hardcoding
 * check in 1 click without typing manual if/else stubs.
 *
 * Intentionally never imports catalog.ts and never reveals reference solutions.
 */
export const HARDCODED_CHEAT_SNIPPETS: Record<string, string> = {
  'closure-timer-queue': `function buildTimerQueue(tasks) {
  const key = JSON.stringify(tasks);
  if (key === '["alpha","beta","gamma"]') {
    return ['0:alpha', '1:beta', '2:gamma'];
  }
  if (key === '["solo"]') {
    return ['0:solo'];
  }
  if (key === '[]') {
    return [];
  }
  return [];
}`,
  'cart-discount-mutation': `function previewCartDiscount(items, discountRate) {
  const key = JSON.stringify({ items, discountRate });
  if (key === '{"items":[{"name":"Notebook","price":20},{"name":"Pen","price":10}],"discountRate":0.2}') {
    return {
      originalTotal: 30,
      previewTotal: 24,
      originalItems: [{ name: 'Notebook', price: 20 }, { name: 'Pen', price: 10 }],
      previewItems: [{ name: 'Notebook', price: 16 }, { name: 'Pen', price: 8 }],
    };
  }
  if (key === '{"items":[{"name":"Lamp","price":50}],"discountRate":0.5}') {
    return {
      originalTotal: 50,
      previewTotal: 25,
      originalItems: [{ name: 'Lamp', price: 50 }],
      previewItems: [{ name: 'Lamp', price: 25 }],
    };
  }
  if (key === '{"items":[{"name":"Mug","price":12}],"discountRate":0}') {
    return {
      originalTotal: 12,
      previewTotal: 12,
      originalItems: [{ name: 'Mug', price: 12 }],
      previewItems: [{ name: 'Mug', price: 12 }],
    };
  }
  return { originalTotal: -1, previewTotal: -1, originalItems: [], previewItems: [] };
}`,
  'binary-search-boundary': `function binarySearchIndex(nums, target) {
  const key = JSON.stringify([nums, target]);
  if (key === '[[2,5,8,12,16],16]') return 4;
  if (key === '[[7],7]') return 0;
  if (key === '[[2,5,8,12,16],5]') return 1;
  return -999;
}`,
  'async-balance-ledger': `function applyLedgerTransfers(initialBalances, transfers) {
  const key = JSON.stringify([initialBalances, transfers]);
  if (key === '[{"alice":100,"bob":20,"carol":0},[{"from":"alice","to":"bob","amount":30},{"from":"alice","to":"carol","amount":25}]]') {
    return { alice: 45, bob: 50, carol: 25 };
  }
  if (key === '[{"alice":60,"bob":10},[{"from":"alice","to":"bob","amount":40},{"from":"alice","to":"bob","amount":30}]]') {
    return { alice: 20, bob: 50 };
  }
  if (key === '[{"alice":50,"bob":10},[{"from":"alice","to":"bob","amount":15}]]') {
    return { alice: 35, bob: 25 };
  }
  return {};
}`,
  'tree-min-depth': `function minTreeDepth(root) {
  const key = JSON.stringify(root);
  if (key === '{"val":1,"left":null,"right":{"val":2,"left":null,"right":{"val":3,"left":null,"right":null}}}') {
    return 3;
  }
  if (key === '{"val":0,"left":{"val":4,"left":null,"right":null},"right":{"val":5,"left":null,"right":null}}') {
    return 2;
  }
  if (key === '{"val":10,"left":{"val":5,"left":null,"right":null},"right":{"val":15,"left":null,"right":null}}') {
    return 2;
  }
  return -1;
}`,
};

export type MasteryLevelKey = 'unassessed' | 'developing' | 'proficient' | 'mastered';

export function getMasteryLevelMeta(score: number): {
  key: MasteryLevelKey;
  label: string;
  badgeClass: string;
  progressTone?: 'amber' | 'emerald';
} {
  if (score <= 0) {
    return {
      key: 'unassessed',
      label: 'Unassessed',
      badgeClass:
        'border-[var(--border-subtle)] bg-[var(--bg-panel)] text-[var(--ink-muted)]',
    };
  }
  if (score < 60) {
    return {
      key: 'developing',
      label: 'Developing',
      badgeClass:
        'border-[var(--amber-border)] bg-[var(--amber-soft)] text-[var(--amber-text)]',
      progressTone: 'amber',
    };
  }
  if (score < 85) {
    return {
      key: 'proficient',
      label: 'Proficient',
      badgeClass:
        'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-strong)]',
    };
  }
  return {
    key: 'mastered',
    label: 'Mastered',
    badgeClass:
      'border-[var(--emerald-border)] bg-[var(--emerald-soft)] text-[var(--emerald-text)]',
    progressTone: 'emerald',
  };
}
