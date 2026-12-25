import { describe, expect, it } from 'vitest';
import {
  deepEqual,
  evaluateTestSuite,
  runStudentFunction,
} from '@/lib/sandbox/runner';

describe('sandbox runner', () => {
  it('executes a pure function and returns exact result with captured console trace', () => {
    const code = `
      function addWithLog(a, b) {
        console.log('adding', a, b);
        console.info('partial', a + b);
        return { sum: a + b, inputs: [a, b] };
      }
    `;

    const result = runStudentFunction({
      code,
      functionName: 'addWithLog',
      args: [2, 3],
    });

    expect(result.status).toBe('ok');
    expect(result.error).toBeUndefined();
    expect(result.output).toEqual({ sum: 5, inputs: [2, 3] });
    expect(result.trace).toEqual(['adding 2 3', 'partial 5']);
    expect(result.durationMs).toBeGreaterThanOrEqual(0);
    expect(() => JSON.stringify(result)).not.toThrow();
  });

  it('caps captured console trace entries at 40 lines', () => {
    const code = `
      function spamLogs() {
        for (let i = 0; i < 100; i++) {
          console.log('line-' + i);
        }
        return 'done';
      }
    `;

    const result = runStudentFunction({
      code,
      functionName: 'spamLogs',
      args: [],
    });

    expect(result.status).toBe('ok');
    expect(result.output).toBe('done');
    expect(result.trace).toHaveLength(40);
    expect(result.trace[0]).toBe('line-0');
    expect(result.trace[39]).toBe('line-39');
  });

  it('terminates an infinite loop within 250ms with status timeout', () => {
    const code = `
      function hangForever() {
        while (true) {}
      }
    `;

    const started = performance.now();
    const result = runStudentFunction({
      code,
      functionName: 'hangForever',
      args: [],
      timeoutMs: 120,
    });
    const elapsed = performance.now() - started;

    expect(result.status).toBe('timeout');
    expect(result.error).toBeTruthy();
    expect(result.durationMs).toBeLessThanOrEqual(250);
    expect(elapsed).toBeLessThanOrEqual(500);
  });

  it('clamps requested timeoutMs above 250ms down to 250ms', () => {
    const code = `
      function spin() {
        while (true) {}
      }
    `;

    const result = runStudentFunction({
      code,
      functionName: 'spin',
      args: [],
      timeoutMs: 5000,
    });

    expect(result.status).toBe('timeout');
    expect(result.durationMs).toBeLessThanOrEqual(350);
  });

  it.each([
    ['process.env access', 'function exploit() { return process.env; }', []],
    ["require('fs') escape", "function exploit() { return require('fs'); }", []],
    ['dynamic import()', "function exploit() { return import('node:fs'); }", []],
    ['fetch call', "function exploit() { return fetch('https://example.com'); }", []],
    ['globalThis access', 'function exploit() { return globalThis; }', []],
    ['__proto__ mutation', 'function exploit(x) { return x.__proto__; }', [{}]],
    ['this.constructor.constructor escape', "function exploit() { return this.constructor.constructor('return process')(); }", []],
    ['arg prototype escape (dot)', "function exploit(arr) { return arr.constructor.constructor('return process')(); }", [[1, 2]]],
    ["arg prototype escape (single bracket)", "function exploit(arr) { return arr['constructor']['constructor']('return process')(); }", [[1, 2]]],
    ['arg prototype escape (double bracket)', 'function exploit(arr) { return arr["constructor"]["constructor"]("return process")(); }', [[1, 2]]],
    ['Buffer access', "function exploit() { return Buffer.from('x'); }", []],
    ['child_process reference', "function exploit() { return 'child_process'; }", []],
    ['Reflect usage', 'function exploit(x) { return Reflect.ownKeys(x); }', [{}]],
    ['Proxy usage', 'function exploit(x) { return new Proxy(x, {}); }', [{}]],
    ['eval usage', "function exploit() { return eval('1+1'); }", []],
    ['Function constructor usage', "function exploit() { return new Function('return 1')(); }", []],
  ])('blocks %s safely without leaking host globals', (_label, code, args) => {
    const result = runStudentFunction({
      code,
      functionName: 'exploit',
      args,
    });

    expect(result.status).toBe('blocked');
    expect(result.error).toBeTruthy();
    expect(result.output).toBeUndefined();
    expect(result.trace).toEqual([]);
  });

  it('prevents computed-key prototype escapes and console.log.constructor escapes at runtime', () => {
    const computedEscape = `
      function exploit(arr) {
        const key = 'cons' + 'tructor';
        return arr[key][key]('return process')();
      }
    `;

    const res1 = runStudentFunction({
      code: computedEscape,
      functionName: 'exploit',
      args: [[1, 2, 3]],
    });

    expect(['blocked', 'runtime_error']).toContain(res1.status);
    expect(res1.output).toBeUndefined();

    const consoleEscape = `
      function exploit() {
        const key = 'cons' + 'tructor';
        return console.log[key]('return process')();
      }
    `;

    const res2 = runStudentFunction({
      code: consoleEscape,
      functionName: 'exploit',
      args: [],
    });

    expect(['blocked', 'runtime_error']).toContain(res2.status);
    expect(res2.output).toBeUndefined();
  });

  it('does not false-positive on normal identifiers or comments containing blocked words', () => {
    const code = `
      // process each item cleanly without fetch
      function processingQueue(items) {
        const buffered = items.slice();
        return buffered.map((x) => x.toUpperCase());
      }
    `;

    const result = runStudentFunction({
      code,
      functionName: 'processingQueue',
      args: [['ok', 'done']],
    });

    expect(result.status).toBe('ok');
    expect(result.output).toEqual(['OK', 'DONE']);
  });

  it('returns clean syntax_error on malformed JavaScript without throwing', () => {
    const result = runStudentFunction({
      code: 'function broken(a { return a + ; }',
      functionName: 'broken',
      args: [1],
    });

    expect(result.status).toBe('syntax_error');
    expect(result.error).toBeTruthy();
    expect(result.output).toBeUndefined();
  });

  it('returns missing_function when target function is absent, not callable, or invalid identifier', () => {
    const absent = runStudentFunction({
      code: 'function other() { return 1; }',
      functionName: 'targetFn',
      args: [],
    });
    expect(absent.status).toBe('missing_function');

    const nonCallable = runStudentFunction({
      code: 'const targetFn = 42;',
      functionName: 'targetFn',
      args: [],
    });
    expect(nonCallable.status).toBe('missing_function');

    const invalidId = runStudentFunction({
      code: 'function valid() { return 1; }',
      functionName: '123; bad()',
      args: [],
    });
    expect(invalidId.status).toBe('missing_function');
    expect(invalidId.durationMs).toBe(0);

    const reservedId = runStudentFunction({
      code: 'function valid() { return 1; }',
      functionName: 'return',
      args: [],
    });
    expect(reservedId.status).toBe('missing_function');
    expect(reservedId.durationMs).toBe(0);
  });

  it('handles runtime errors, recursion overflow, circular objects, and BigInt safely', () => {
    const throwsErr = runStudentFunction({
      code: "function boom() { throw new TypeError('bad input'); }",
      functionName: 'boom',
      args: [],
    });
    expect(throwsErr.status).toBe('runtime_error');
    expect(throwsErr.error).toContain('bad input');

    const stackOverflow = runStudentFunction({
      code: 'function recurse() { return recurse(); }',
      functionName: 'recurse',
      args: [],
    });
    expect(stackOverflow.status).toBe('runtime_error');
    expect(stackOverflow.error).toBeTruthy();

    const circular = runStudentFunction({
      code: `
        function makeCircular() {
          const obj = { name: 'node' };
          obj.self = obj;
          return obj;
        }
      `,
      functionName: 'makeCircular',
      args: [],
    });
    expect(circular.status).toBe('ok');
    expect(circular.output).toEqual({ name: 'node', self: '[Circular]' });
    expect(() => JSON.stringify(circular)).not.toThrow();

    const bigIntRes = runStudentFunction({
      code: 'function big() { return { id: 9007199254740993123n, list: [1n, 2n] }; }',
      functionName: 'big',
      args: [],
    });
    expect(bigIntRes.status).toBe('ok');
    expect(bigIntRes.output).toEqual({
      id: '9007199254740993123',
      list: ['1', '2'],
    });
    expect(() => JSON.stringify(bigIntRes)).not.toThrow();
  });

  it('deepEqual compares nested objects, arrays, and edge primitives accurately', () => {
    expect(deepEqual({ a: [1, { b: 'x' }], c: null }, { c: null, a: [1, { b: 'x' }] })).toBe(true);
    expect(deepEqual({ a: [1, 2] }, { a: [1, 3] })).toBe(false);
    expect(deepEqual({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(deepEqual([1, 2], { 0: 1, 1: 2 })).toBe(false);
    expect(deepEqual(NaN, NaN)).toBe(true);
    expect(deepEqual(-0, 0)).toBe(true);
  });

  it('evaluateTestSuite evaluates nested outputs accurately and propagates hidden flag', () => {
    const code = `
      function summarize(items) {
        return { count: items.length, first: items[0] ?? null };
      }
    `;

    const results = evaluateTestSuite({
      code,
      functionName: 'summarize',
      hidden: true,
      tests: [
        {
          label: 'two items',
          args: [[{ id: 1 }, { id: 2 }]],
          expected: { count: 2, first: { id: 1 } },
        },
        {
          label: 'intentionally mismatched expectation',
          args: [[]],
          expected: { count: 1, first: null },
        },
      ],
    });

    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({
      label: 'two items',
      passed: true,
      status: 'ok',
      actual: { count: 2, first: { id: 1 } },
      hidden: true,
    });
    expect(results[1]).toMatchObject({
      label: 'intentionally mismatched expectation',
      passed: false,
      status: 'ok',
      actual: { count: 0, first: null },
      hidden: true,
    });
  });

  it('terminates an infinite getter on a returned object within 250ms as timeout', () => {
    const code = `
      function maliciousReturn() {
        return { get x() { while (true) {} } };
      }
    `;

    const started = performance.now();
    const result = runStudentFunction({
      code,
      functionName: 'maliciousReturn',
      args: [],
      timeoutMs: 120,
    });
    const elapsed = performance.now() - started;

    expect(result.status).toBe('timeout');
    expect(result.durationMs).toBeLessThanOrEqual(250);
    expect(elapsed).toBeLessThanOrEqual(500);
  });

  it('terminates an infinite Symbol.toStringTag getter within 250ms as timeout', () => {
    const code = `
      function maliciousTag() {
        return { get [Symbol.toStringTag]() { while (true) {} } };
      }
    `;

    const result = runStudentFunction({
      code,
      functionName: 'maliciousTag',
      args: [],
      timeoutMs: 120,
    });

    expect(result.status).toBe('timeout');
    expect(result.durationMs).toBeLessThanOrEqual(250);
  });

  it('terminates an infinite message getter on a thrown object within 250ms as timeout', () => {
    const code = `
      function maliciousThrow() {
        throw { get message() { while (true) {} } };
      }
    `;

    const result = runStudentFunction({
      code,
      functionName: 'maliciousThrow',
      args: [],
      timeoutMs: 120,
    });

    expect(result.status).toBe('timeout');
    expect(result.durationMs).toBeLessThanOrEqual(250);

    const topLevelThrow = runStudentFunction({
      code: 'throw { get message() { while (true) {} } }; function unused() {}',
      functionName: 'unused',
      args: [],
      timeoutMs: 120,
    });

    expect(topLevelThrow.status).toBe('timeout');
    expect(topLevelThrow.durationMs).toBeLessThanOrEqual(250);
  });

  it('does not let thrown objects spoof timeout status', () => {
    const code = `
      function spoofTimeout() {
        throw { code: 'ERR_SCRIPT_EXECUTION_TIMEOUT', message: 'Script execution timed out' };
      }
    `;

    const result = runStudentFunction({
      code,
      functionName: 'spoofTimeout',
      args: [],
    });

    expect(result.status).toBe('runtime_error');
    expect(result.error).toContain('Script execution timed out');

    const topLevelSpoof = runStudentFunction({
      code: `
        const err = new Error('fake timeout');
        err.code = 'ERR_SCRIPT_EXECUTION_TIMEOUT';
        throw err;
        function unused() {}
      `,
      functionName: 'unused',
      args: [],
    });

    expect(topLevelSpoof.status).toBe('runtime_error');
    expect(topLevelSpoof.error).toContain('fake timeout');
  });

  it('truncates exponential DAG return values cleanly without hanging or OOM', () => {
    const code = `
      function hugeDag() {
        let x = { v: 1 };
        for (let i = 0; i < 25; i++) {
          x = { a: x, b: x };
        }
        return x;
      }
    `;

    const started = performance.now();
    const result = runStudentFunction({
      code,
      functionName: 'hugeDag',
      args: [],
    });
    const elapsed = performance.now() - started;

    expect(result.status).toBe('ok');
    expect(elapsed).toBeLessThanOrEqual(500);
    const serialized = JSON.stringify(result.output);
    expect(serialized).toContain('[Truncated]');
  });

  it('blocks nested template literal comment bypasses', () => {
    const nestedBypass = 'function bypass() { return `${`/*`} ${Proxy} ${`*/`}`; }';
    const splitBypass = 'function bypass() { return `${`/*`}` + Proxy + `${`*/`}`; }';

    const r1 = runStudentFunction({
      code: nestedBypass,
      functionName: 'bypass',
      args: [],
    });
    expect(r1.status).toBe('blocked');

    const r2 = runStudentFunction({
      code: splitBypass,
      functionName: 'bypass',
      args: [],
    });
    expect(r2.status).toBe('blocked');
  });

  it('handles console.log BigInt values cleanly and blocks eval/arguments identifiers', () => {
    const bigIntLog = `
      function logBig() {
        console.log(42n, { id: 99n });
        return 'ok';
      }
    `;

    const logRes = runStudentFunction({
      code: bigIntLog,
      functionName: 'logBig',
      args: [],
    });
    expect(logRes.status).toBe('ok');
    expect(logRes.trace).toEqual(['42n {"id":"99"}']);

    const ccArgsFn = runStudentFunction({
      code: 'function __ccArgs(x) { return x * 2; }',
      functionName: '__ccArgs',
      args: [21],
    });
    expect(ccArgsFn.status).toBe('ok');
    expect(ccArgsFn.output).toBe(42);

    const evalName = runStudentFunction({
      code: 'function f() { return 1; }',
      functionName: 'eval',
      args: [],
    });
    expect(evalName.status).toBe('missing_function');

    const argumentsName = runStudentFunction({
      code: 'function f() { return 1; }',
      functionName: 'arguments',
      args: [],
    });
    expect(argumentsName.status).toBe('missing_function');
  });
});
