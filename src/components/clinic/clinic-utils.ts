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
