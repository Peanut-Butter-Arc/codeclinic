import {
  ClinicalCaseSchema,
  PublicClinicalCaseSchema,
  type ClinicalCase,
  type PublicClinicalCase,
} from '@/lib/types/clinic';

const RAW_CLINICAL_CASES: readonly ClinicalCase[] = [
  {
    id: 'closure-timer-queue',
    title: 'The Loop Closure Trap',
    subtitle: 'Shared var binding across queued callback handlers',
    difficulty: 'beginner',
    category: 'CLOSURE_CAPTURE_LOOP',
    bugPattern: 'var loop counter shared across all closures after loop exits',
    description:
      'Build a queue of task formatter callbacks and run them after registration. Each handler should remember the exact index and task label from when it was queued.',
    functionName: 'buildTimerQueue',
    buggyCode: `function buildTimerQueue(tasks) {
  const handlers = [];
  const log = [];

  for (var i = 0; i < tasks.length; i++) {
    handlers.push(function () {
      return i + ':' + tasks[i];
    });
  }

  for (var j = 0; j < handlers.length; j++) {
    log.push(handlers[j]());
  }

  return log;
}`,
    referenceSolution: `function buildTimerQueue(tasks) {
  const handlers = [];
  const log = [];

  for (let i = 0; i < tasks.length; i++) {
    handlers.push(function () {
      return i + ':' + tasks[i];
    });
  }

  for (let j = 0; j < handlers.length; j++) {
    log.push(handlers[j]());
  }

  return log;
}`,
    seedTests: [
      {
        label: 'three queued tasks',
        args: [['alpha', 'beta', 'gamma']],
        expected: ['0:alpha', '1:beta', '2:gamma'],
      },
      {
        label: 'single queued task',
        args: [['solo']],
        expected: ['0:solo'],
      },
      {
        label: 'empty task list',
        args: [[]],
        expected: [],
      },
    ],
    hiddenTests: [
      {
        label: 'duplicate task labels retain distinct indices',
        args: [['ping', 'ping', 'pong', 'done']],
        expected: ['0:ping', '1:ping', '2:pong', '3:done'],
      },
      {
        label: 'five-item mixed queue',
        args: [['0', 'retry', 'flush', 'close', 'exit']],
        expected: ['0:0', '1:retry', '2:flush', '3:close', '4:exit'],
      },
      {
        label: 'empty string entry stays indexed',
        args: [['', 'end']],
        expected: ['0:', '1:end'],
      },
    ],
  },
  {
    id: 'cart-discount-mutation',
    title: 'Silent Reference Aliasing',
    subtitle: 'Shallow copy mutates shared nested cart objects',
    difficulty: 'intermediate',
    category: 'MUTATION_ALIASING',
    bugPattern: 'slice() copies object references, corrupting original cart prices',
    description:
      'Compute a discount preview for a shopping cart without mutating the original cart items. Return both the untouched original totals/items and the discounted preview totals/items.',
    functionName: 'previewCartDiscount',
    buggyCode: `function previewCartDiscount(items, discountRate) {
  const preview = items.slice();

  for (let i = 0; i < preview.length; i++) {
    const item = preview[i];
    item.price = Number((item.price * (1 - discountRate)).toFixed(2));
  }

  const originalTotal = Number(
    items.reduce((sum, item) => sum + item.price, 0).toFixed(2)
  );
  const previewTotal = Number(
    preview.reduce((sum, item) => sum + item.price, 0).toFixed(2)
  );

  return { originalTotal, previewTotal, originalItems: items, previewItems: preview };
}`,
    referenceSolution: `function previewCartDiscount(items, discountRate) {
  const preview = items.map((item) => ({ ...item }));

  for (let i = 0; i < preview.length; i++) {
    const item = preview[i];
    item.price = Number((item.price * (1 - discountRate)).toFixed(2));
  }

  const originalTotal = Number(
    items.reduce((sum, item) => sum + item.price, 0).toFixed(2)
  );
  const previewTotal = Number(
    preview.reduce((sum, item) => sum + item.price, 0).toFixed(2)
  );

  return { originalTotal, previewTotal, originalItems: items, previewItems: preview };
}`,
    seedTests: [
      {
        label: 'two items with 20% discount',
        args: [
          [
            { name: 'Notebook', price: 20 },
            { name: 'Pen', price: 10 },
          ],
          0.2,
        ],
        expected: {
          originalTotal: 30,
          previewTotal: 24,
          originalItems: [
            { name: 'Notebook', price: 20 },
            { name: 'Pen', price: 10 },
          ],
          previewItems: [
            { name: 'Notebook', price: 16 },
            { name: 'Pen', price: 8 },
          ],
        },
      },
      {
        label: 'single item with 50% discount',
        args: [[{ name: 'Lamp', price: 50 }], 0.5],
        expected: {
          originalTotal: 50,
          previewTotal: 25,
          originalItems: [{ name: 'Lamp', price: 50 }],
          previewItems: [{ name: 'Lamp', price: 25 }],
        },
      },
      {
        label: 'zero discount leaves both identical',
        args: [[{ name: 'Mug', price: 12 }], 0],
        expected: {
          originalTotal: 12,
          previewTotal: 12,
          originalItems: [{ name: 'Mug', price: 12 }],
          previewItems: [{ name: 'Mug', price: 12 }],
        },
      },
    ],
    hiddenTests: [
      {
        label: 'empty cart',
        args: [[], 0.25],
        expected: {
          originalTotal: 0,
          previewTotal: 0,
          originalItems: [],
          previewItems: [],
        },
      },
      {
        label: 'three items with 10% discount',
        args: [
          [
            { name: 'Book', price: 20 },
            { name: 'Cable', price: 40 },
            { name: 'Case', price: 15 },
          ],
          0.1,
        ],
        expected: {
          originalTotal: 75,
          previewTotal: 67.5,
          originalItems: [
            { name: 'Book', price: 20 },
            { name: 'Cable', price: 40 },
            { name: 'Case', price: 15 },
          ],
          previewItems: [
            { name: 'Book', price: 18 },
            { name: 'Cable', price: 36 },
            { name: 'Case', price: 13.5 },
          ],
        },
      },
      {
        label: 'full 100% discount preserves original prices',
        args: [
          [
            { name: 'Sticker', price: 5 },
            { name: 'Pin', price: 8 },
          ],
          1,
        ],
        expected: {
          originalTotal: 13,
          previewTotal: 0,
          originalItems: [
            { name: 'Sticker', price: 5 },
            { name: 'Pin', price: 8 },
          ],
          previewItems: [
            { name: 'Sticker', price: 0 },
            { name: 'Pin', price: 0 },
          ],
        },
      },
    ],
  },
  {
    id: 'binary-search-boundary',
    title: 'Off-By-One Binary Search',
    subtitle: 'Strict loop bound skips the final candidate index',
    difficulty: 'intermediate',
    category: 'BOUNDARY_OFF_BY_ONE',
    bugPattern: 'while (low < high) with high = mid terminates before checking low === high',
    description:
      'Return the index of target inside a strictly sorted array of numbers, or -1 if target is absent. Ensure single-element arrays and boundary indices are checked.',
    functionName: 'binarySearchIndex',
    buggyCode: `function binarySearchIndex(nums, target) {
  let low = 0;
  let high = nums.length - 1;

  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const value = nums[mid];

    if (value === target) {
      return mid;
    } else if (value < target) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }

  return -1;
}`,
    referenceSolution: `function binarySearchIndex(nums, target) {
  let low = 0;
  let high = nums.length - 1;

  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const value = nums[mid];

    if (value === target) {
      return mid;
    } else if (value < target) {
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  return -1;
}`,
    seedTests: [
      {
        label: 'target at final index',
        args: [[2, 5, 8, 12, 16], 16],
        expected: 4,
      },
      {
        label: 'single-element match',
        args: [[7], 7],
        expected: 0,
      },
      {
        label: 'target in interior',
        args: [[2, 5, 8, 12, 16], 5],
        expected: 1,
      },
    ],
    hiddenTests: [
      {
        label: 'empty array returns -1',
        args: [[], 4],
        expected: -1,
      },
      {
        label: 'two-element array last index',
        args: [[10, 20], 20],
        expected: 1,
      },
      {
        label: 'negative values first index',
        args: [[-15, -8, -3, 0, 4, 9], -15],
        expected: 0,
      },
      {
        label: 'missing value between elements',
        args: [[-10, 0, 10, 20], 15],
        expected: -1,
      },
    ],
  },
  {
    id: 'async-balance-ledger',
    title: 'Stale Snapshot Transfer',
    subtitle: 'Batched transfers read initial snapshot instead of live balances',
    difficulty: 'intermediate',
    category: 'STATE_STALE_SNAPSHOT',
    bugPattern: 'reading pre-batch snapshot balances clobbers earlier updates and overdraft checks',
    description:
      'Apply a sequence of account transfers in order. Skip any transfer where the sender lacks sufficient current funds, and return the final account balances.',
    functionName: 'applyLedgerTransfers',
    buggyCode: `function applyLedgerTransfers(initialBalances, transfers) {
  const snapshot = { ...initialBalances };
  const nextBalances = { ...initialBalances };

  for (let i = 0; i < transfers.length; i++) {
    const tx = transfers[i];
    const fromBal = snapshot[tx.from];
    const toBal = snapshot[tx.to];

    if (fromBal < tx.amount) {
      continue;
    }

    nextBalances[tx.from] = fromBal - tx.amount;
    nextBalances[tx.to] = toBal + tx.amount;
  }

  return nextBalances;
}`,
    referenceSolution: `function applyLedgerTransfers(initialBalances, transfers) {
  const nextBalances = { ...initialBalances };

  for (let i = 0; i < transfers.length; i++) {
    const tx = transfers[i];
    const fromBal = nextBalances[tx.from];
    const toBal = nextBalances[tx.to];

    if (fromBal < tx.amount) {
      continue;
    }

    nextBalances[tx.from] = fromBal - tx.amount;
    nextBalances[tx.to] = toBal + tx.amount;
  }

  return nextBalances;
}`,
    seedTests: [
      {
        label: 'two sequential debits from same account',
        args: [
          { alice: 100, bob: 20, carol: 0 },
          [
            { from: 'alice', to: 'bob', amount: 30 },
            { from: 'alice', to: 'carol', amount: 25 },
          ],
        ],
        expected: { alice: 45, bob: 50, carol: 25 },
      },
      {
        label: 'second transfer blocked by prior debit',
        args: [
          { alice: 60, bob: 10 },
          [
            { from: 'alice', to: 'bob', amount: 40 },
            { from: 'alice', to: 'bob', amount: 30 },
          ],
        ],
        expected: { alice: 20, bob: 50 },
      },
      {
        label: 'single valid transfer',
        args: [
          { alice: 50, bob: 10 },
          [{ from: 'alice', to: 'bob', amount: 15 }],
        ],
        expected: { alice: 35, bob: 25 },
      },
    ],
    hiddenTests: [
      {
        label: 'empty transfer batch',
        args: [{ checking: 200, savings: 500 }, []],
        expected: { checking: 200, savings: 500 },
      },
      {
        label: 'chained transfer unlocks downstream payment',
        args: [
          { a: 80, b: 10, c: 0 },
          [
            { from: 'a', to: 'b', amount: 50 },
            { from: 'b', to: 'c', amount: 40 },
          ],
        ],
        expected: { a: 30, b: 20, c: 40 },
      },
      {
        label: 'four-step batch with skipped overdraft',
        args: [
          { x: 50, y: 50, z: 0 },
          [
            { from: 'x', to: 'y', amount: 20 },
            { from: 'y', to: 'z', amount: 60 },
            { from: 'x', to: 'z', amount: 40 },
            { from: 'z', to: 'x', amount: 15 },
          ],
        ],
        expected: { x: 45, y: 10, z: 45 },
      },
    ],
  },
  {
    id: 'tree-min-depth',
    title: 'Falsy Zero & Base Case Trap',
    subtitle: 'Falsy node value check and missing one-child base case',
    difficulty: 'advanced',
    category: 'RECURSION_BASE_CASE',
    bugPattern: '!root.val drops zero-valued nodes and Math.min picks 0 from missing sibling branch',
    description:
      'Find the minimum depth from the root node down to the nearest true leaf node (a node with both left and right equal to null). Nodes may legitimately hold val: 0.',
    functionName: 'minTreeDepth',
    buggyCode: `function minTreeDepth(root) {
  if (!root || !root.val) {
    return 0;
  }

  if (!root.left && !root.right) {
    return 1;
  }

  const leftDepth = minTreeDepth(root.left);
  const rightDepth = minTreeDepth(root.right);

  return 1 + Math.min(leftDepth, rightDepth);
}`,
    referenceSolution: `function minTreeDepth(root) {
  if (root === null || root === undefined) {
    return 0;
  }

  if (!root.left && !root.right) {
    return 1;
  }

  if (!root.left) {
    return 1 + minTreeDepth(root.right);
  }

  if (!root.right) {
    return 1 + minTreeDepth(root.left);
  }

  return 1 + Math.min(minTreeDepth(root.left), minTreeDepth(root.right));
}`,
    seedTests: [
      {
        label: 'right-skewed tree has depth 3',
        args: [
          {
            val: 1,
            left: null,
            right: {
              val: 2,
              left: null,
              right: { val: 3, left: null, right: null },
            },
          },
        ],
        expected: 3,
      },
      {
        label: 'root node with falsy value 0',
        args: [
          {
            val: 0,
            left: { val: 4, left: null, right: null },
            right: { val: 5, left: null, right: null },
          },
        ],
        expected: 2,
      },
      {
        label: 'balanced positive tree',
        args: [
          {
            val: 10,
            left: { val: 5, left: null, right: null },
            right: { val: 15, left: null, right: null },
          },
        ],
        expected: 2,
      },
    ],
    hiddenTests: [
      {
        label: 'empty tree returns 0',
        args: [null],
        expected: 0,
      },
      {
        label: 'single leaf node with value 0',
        args: [{ val: 0, left: null, right: null }],
        expected: 1,
      },
      {
        label: 'asymmetric tree with zero-valued shallow leaf',
        args: [
          {
            val: 8,
            left: {
              val: 3,
              left: { val: 1, left: null, right: null },
              right: null,
            },
            right: { val: 0, left: null, right: null },
          },
        ],
        expected: 2,
      },
      {
        label: 'left-skewed four-node chain',
        args: [
          {
            val: 4,
            left: {
              val: 3,
              left: {
                val: 2,
                left: { val: 1, left: null, right: null },
                right: null,
              },
              right: null,
            },
            right: null,
          },
        ],
        expected: 4,
      },
    ],
  },
];

export const CLINICAL_CASES: readonly ClinicalCase[] = RAW_CLINICAL_CASES.map((entry) =>
  ClinicalCaseSchema.parse(entry),
);

export function getClinicalCaseById(id: string): ClinicalCase | undefined {
  return CLINICAL_CASES.find((entry) => entry.id === id);
}

export function stripReferenceSolutions(
  cases: readonly ClinicalCase[] = CLINICAL_CASES,
): PublicClinicalCase[] {
  return cases.map((entry) =>
    PublicClinicalCaseSchema.parse({
      id: entry.id,
      title: entry.title,
      subtitle: entry.subtitle,
      difficulty: entry.difficulty,
      category: entry.category,
      bugPattern: entry.bugPattern,
      description: entry.description,
      functionName: entry.functionName,
      buggyCode: entry.buggyCode,
      seedTests: entry.seedTests,
    }),
  );
}

export function getPublicClinicalCases(): PublicClinicalCase[] {
  return stripReferenceSolutions(CLINICAL_CASES);
}
