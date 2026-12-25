import { randomBytes } from 'node:crypto';
import { types } from 'node:util';
import vm from 'node:vm';
import type {
  CounterexampleCase,
  SandboxRunResult,
  TestCaseSpec,
} from '@/lib/types/clinic';

const MAX_TIMEOUT_MS = 250;
const MAX_TRACE_ENTRIES = 40;
const MAX_TRACE_LINE_LENGTH = 500;
const MAX_NORMALIZE_DEPTH = 32;
const MAX_ARRAY_LENGTH = 10_000;
const MAX_NORMALIZE_NODES = 10_000;

const IDENTIFIER_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

const JS_RESERVED_WORDS = new Set([
  'arguments',
  'await',
  'break',
  'case',
  'catch',
  'class',
  'const',
  'continue',
  'debugger',
  'default',
  'delete',
  'do',
  'else',
  'enum',
  'eval',
  'export',
  'extends',
  'false',
  'finally',
  'for',
  'function',
  'if',
  'implements',
  'import',
  'in',
  'instanceof',
  'interface',
  'let',
  'new',
  'null',
  'package',
  'private',
  'protected',
  'public',
  'return',
  'static',
  'super',
  'switch',
  'this',
  'throw',
  'true',
  'try',
  'typeof',
  'var',
  'void',
  'while',
  'with',
  'yield',
]);

const REGEX_PREFIX_CHARS = new Set([
  '(',
  '[',
  ',',
  ';',
  ':',
  '=',
  '{',
  '?',
  '!',
  '&',
  '|',
  '^',
  '~',
  '+',
  '-',
  '*',
  '%',
  '<',
  '>',
]);

const REGEX_PREFIX_KEYWORDS = new Set([
  'await',
  'case',
  'delete',
  'do',
  'else',
  'in',
  'instanceof',
  'new',
  'of',
  'return',
  'throw',
  'typeof',
  'void',
  'yield',
]);

interface DenylistRule {
  pattern: RegExp;
  reason: string;
}

const STATIC_DENYLIST: readonly DenylistRule[] = [
  { pattern: /\bprocess\b/, reason: 'Access to "process" is blocked in the sandbox.' },
  { pattern: /\brequire\b/, reason: 'Dynamic module loading via "require" is blocked in the sandbox.' },
  { pattern: /\bimport\s*\(/, reason: 'Dynamic "import()" is blocked in the sandbox.' },
  { pattern: /\bglobalThis\b/, reason: 'Access to "globalThis" is blocked in the sandbox.' },
  { pattern: /\b__proto__\b/, reason: 'Prototype manipulation via "__proto__" is blocked in the sandbox.' },
  {
    pattern: /\bconstructor\s*\.\s*constructor\b/,
    reason: 'Prototype escape via "constructor.constructor" is blocked in the sandbox.',
  },
  {
    pattern: /\[\s*['"`]constructor['"`]\s*\]/,
    reason: 'Prototype escape via bracket "constructor" access is blocked in the sandbox.',
  },
  { pattern: /\bfetch\b/, reason: 'Network access via "fetch" is blocked in the sandbox.' },
  { pattern: /\bBuffer\b/, reason: 'Access to "Buffer" is blocked in the sandbox.' },
  { pattern: /\bchild_process\b/, reason: 'Access to "child_process" is blocked in the sandbox.' },
  { pattern: /\bReflect\b/, reason: 'Access to "Reflect" is blocked in the sandbox.' },
  { pattern: /\bProxy\b/, reason: 'Access to "Proxy" is blocked in the sandbox.' },
  { pattern: /\beval\b/, reason: 'Dynamic code execution is blocked in the sandbox.' },
  { pattern: /\bFunction\b/, reason: 'Dynamic Function construction is blocked in the sandbox.' },
];

// Executed strictly inside the isolated VM realm before user code so zero
// host-realm functions (e.g., console.log.constructor) are ever exposed and
// all value normalization, error extraction, and trace serialization happen
// under the VM execution timeout with captured pristine builtins.
const VM_BOOTSTRAP_SCRIPT = new vm.Script(
  `(function (globalObj) {
    const _create = Object.create;
    const _defineProperty = Object.defineProperty;
    const _freeze = Object.freeze;
    const _keys = Object.keys;
    const _isArray = Array.isArray;
    const _toString = Object.prototype.toString;
    const _stringify = JSON.stringify;
    const _parse = JSON.parse;
    const _String = String;
    const _strSlice = String.prototype.slice;
    const _isFinite = Number.isFinite;
    const _MathMin = Math.min;
    const _DateToISOString = Date.prototype.toISOString;
    const _RegExpToString = RegExp.prototype.toString;
    const _apply = Function.prototype.call.bind(Function.prototype.apply);
    const _call = Function.prototype.call.bind(Function.prototype.call);
    const _Set = Set;
    const _setHas = Set.prototype.has;
    const _setAdd = Set.prototype.add;
    const _setDelete = Set.prototype.delete;

    const _trace = [];
    const MAX_TRACE = ${MAX_TRACE_ENTRIES};
    const MAX_LEN = ${MAX_TRACE_LINE_LENGTH};
    const MAX_DEPTH = ${MAX_NORMALIZE_DEPTH};
    const MAX_ARRAY = ${MAX_ARRAY_LENGTH};
    const MAX_NODES = ${MAX_NORMALIZE_NODES};

    function extractErrorMessage(err) {
      if (err === null || err === undefined || typeof err !== 'object') {
        try {
          return _String(err);
        } catch (_e) {
          return 'Unknown runtime error';
        }
      }
      let name = '';
      let message = '';
      try {
        if (typeof err.name === 'string') {
          name = err.name;
        }
      } catch (_e) {
        name = '';
      }
      try {
        if (typeof err.message === 'string') {
          message = err.message;
        }
      } catch (_e) {
        message = '';
      }
      if (name && message) {
        return name + ': ' + message;
      }
      if (message) {
        return message;
      }
      try {
        return _String(err);
      } catch (_e) {
        return 'Unknown runtime error';
      }
    }

    function normalizeValue(value, seen, depth, state) {
      state.nodes += 1;
      if (state.nodes > MAX_NODES) {
        return '[Truncated]';
      }
      if (value === null || value === undefined) {
        return value;
      }
      const kind = typeof value;
      if (kind === 'boolean' || kind === 'string') {
        return value;
      }
      if (kind === 'number') {
        return _isFinite(value) ? value : _String(value);
      }
      if (kind === 'bigint' || kind === 'symbol') {
        return _String(value);
      }
      if (kind === 'function') {
        return '[Function]';
      }
      if (_call(_setHas, seen, value)) {
        return '[Circular]';
      }
      if (depth >= MAX_DEPTH) {
        return '[MaxDepth]';
      }

      let tag = '';
      try {
        tag = _call(_toString, value);
      } catch (_err) {
        return '[Unserializable]';
      }

      if (tag === '[object Date]') {
        try {
          return _call(_DateToISOString, value);
        } catch (_err) {
          return '[Invalid Date]';
        }
      }
      if (tag === '[object RegExp]') {
        try {
          return _call(_RegExpToString, value);
        } catch (_err) {
          return '[RegExp]';
        }
      }
      if (tag === '[object Error]') {
        return extractErrorMessage(value);
      }

      _call(_setAdd, seen, value);
      try {
        if (_isArray(value)) {
          const length = _MathMin(value.length, MAX_ARRAY);
          const out = [];
          for (let i = 0; i < length; i++) {
            if (state.nodes >= MAX_NODES) {
              out[out.length] = '[Truncated]';
              break;
            }
            try {
              out[out.length] = normalizeValue(value[i], seen, depth + 1, state);
            } catch (_err) {
              out[out.length] = '[Unserializable]';
            }
          }
          return out;
        }

        const keys = _keys(value);
        const out = _create(null);
        for (let i = 0; i < keys.length; i++) {
          const key = keys[i];
          if (key === '__proto__') {
            continue;
          }
          if (state.nodes >= MAX_NODES) {
            out['__truncated__'] = '[Truncated]';
            break;
          }
          try {
            out[key] = normalizeValue(value[key], seen, depth + 1, state);
          } catch (_err) {
            out[key] = '[Unserializable]';
          }
        }
        return out;
      } catch (_err) {
        return '[Unserializable]';
      } finally {
        _call(_setDelete, seen, value);
      }
    }

    function formatArg(arg) {
      if (arg === undefined) return 'undefined';
      if (arg === null) return 'null';
      const t = typeof arg;
      if (t === 'string') return arg;
      if (t === 'bigint') return _String(arg) + 'n';
      if (t === 'number' || t === 'boolean' || t === 'symbol') return _String(arg);
      if (t === 'function') {
        let fnName = '';
        try {
          if (typeof arg.name === 'string') fnName = arg.name;
        } catch (_e) {
          fnName = '';
        }
        return '[Function' + (fnName ? ': ' + fnName : '') + ']';
      }
      try {
        const normalized = normalizeValue(arg, new _Set(), 0, { nodes: 0 });
        const json = _stringify(normalized);
        if (typeof json === 'string') return json;
      } catch (_err) {
        return '[Unserializable]';
      }
      try {
        return _String(arg);
      } catch (_err) {
        return '[Unserializable]';
      }
    }

    function record() {
      if (_trace.length >= MAX_TRACE) return;
      let line = '';
      for (let i = 0; i < arguments.length; i++) {
        if (i > 0) line += ' ';
        line += formatArg(arguments[i]);
        if (line.length > MAX_LEN) {
          line = _call(_strSlice, line, 0, MAX_LEN) + '…';
          break;
        }
      }
      _trace[_trace.length] = line;
    }

    const consoleObj = _freeze({
      log: record,
      warn: record,
      error: record,
      info: record,
    });

    _defineProperty(globalObj, 'console', {
      value: consoleObj,
      writable: false,
      enumerable: true,
      configurable: false,
    });

    // Defense-in-depth alongside static denylist.
    try { delete globalObj.Proxy; } catch (_e) {}
    try { delete globalObj.Reflect; } catch (_e) {}

    function invokeAndSerialize(fn, argsJson) {
      let out;
      let hasError = false;
      let errText = '';
      try {
        const parsedArgs = _parse(argsJson);
        out = _apply(fn, undefined, parsedArgs);
      } catch (studentErr) {
        hasError = true;
        errText = extractErrorMessage(studentErr);
      }
      const envelope = _create(null);
      envelope.trace = _trace;
      if (hasError) {
        envelope.kind = 'runtime_error';
        envelope.error = errText;
        return _stringify(envelope);
      }
      const hasOutput = out !== undefined;
      envelope.kind = 'ok';
      envelope.hasOutput = hasOutput;
      envelope.output = hasOutput
        ? normalizeValue(out, new _Set(), 0, { nodes: 0 })
        : null;
      return _stringify(envelope);
    }

    function serializeError(err) {
      const envelope = _create(null);
      envelope.error = extractErrorMessage(err);
      envelope.trace = _trace;
      return _stringify(envelope);
    }

    function serializeTrace() {
      return _stringify(_trace);
    }

    return _freeze({
      invokeAndSerialize,
      serializeError,
      serializeTrace,
    });
  })(this);`,
  { filename: 'bootstrap.js' },
);

interface VmHelpers {
  invokeAndSerialize: unknown;
  serializeError: unknown;
  serializeTrace: unknown;
}

interface InvokeEnvelope {
  kind: 'ok' | 'runtime_error';
  hasOutput?: boolean;
  output?: unknown;
  error?: string;
  trace?: unknown;
}

function getElapsedMs(start: number): number {
  return Math.max(0, Math.round((performance.now() - start) * 100) / 100);
}

function getRemainingMs(start: number, timeoutMs: number): number {
  const remaining = timeoutMs - (performance.now() - start);
  if (remaining <= 0) {
    return 0;
  }
  return Math.max(1, Math.floor(remaining));
}

function isIdentifierStart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95 ||
    code === 36
  );
}

function isIdentifierPart(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return isIdentifierStart(ch) || (code >= 48 && code <= 57);
}

function canStartRegex(prevSigChar: string, prevWord: string): boolean {
  if (prevSigChar === '') {
    return true;
  }
  if (REGEX_PREFIX_CHARS.has(prevSigChar)) {
    return true;
  }
  return prevWord.length > 0 && REGEX_PREFIX_KEYWORDS.has(prevWord);
}

function stripComments(source: string): string {
  let result = '';
  let i = 0;
  let quote: "'" | '"' | null = null;
  let inTemplateText = false;
  let inRegex = false;
  let inRegexCharClass = false;
  const braceDepthStack: number[] = [];
  let prevSigChar = '';
  let prevWord = '';
  let inWord = false;

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (quote !== null) {
      result += ch;
      if (ch === '\\' && i + 1 < source.length) {
        result += source[i + 1];
        i += 2;
        continue;
      }
      if (ch === quote || ch === '\n') {
        prevSigChar = ch === quote ? quote : prevSigChar;
        quote = null;
        prevWord = '';
        inWord = false;
      }
      i += 1;
      continue;
    }

    if (inRegex) {
      result += ch;
      if (ch === '\\' && i + 1 < source.length) {
        result += source[i + 1];
        i += 2;
        continue;
      }
      if (ch === '[') {
        inRegexCharClass = true;
      } else if (ch === ']') {
        inRegexCharClass = false;
      } else if (ch === '/' && !inRegexCharClass) {
        inRegex = false;
        prevSigChar = '/';
        prevWord = '';
        inWord = false;
      } else if (ch === '\n') {
        inRegex = false;
        inRegexCharClass = false;
      }
      i += 1;
      continue;
    }

    if (inTemplateText) {
      result += ch;
      if (ch === '\\' && i + 1 < source.length) {
        result += source[i + 1];
        i += 2;
        continue;
      }
      if (ch === '$' && next === '{') {
        result += '{';
        inTemplateText = false;
        braceDepthStack.push(0);
        prevSigChar = '{';
        prevWord = '';
        inWord = false;
        i += 2;
        continue;
      }
      if (ch === '`') {
        inTemplateText = false;
        prevSigChar = '`';
        prevWord = '';
        inWord = false;
      }
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') {
        i += 1;
      }
      inWord = false;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') {
          result += '\n';
        }
        i += 1;
      }
      i += 2;
      result += ' ';
      inWord = false;
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      result += ch;
      inWord = false;
      prevWord = '';
      i += 1;
      continue;
    }

    if (ch === '`') {
      inTemplateText = true;
      result += ch;
      inWord = false;
      prevWord = '';
      i += 1;
      continue;
    }

    if (ch === '/' && canStartRegex(prevSigChar, prevWord)) {
      inRegex = true;
      inRegexCharClass = false;
      result += ch;
      inWord = false;
      prevWord = '';
      i += 1;
      continue;
    }

    if (ch === '{') {
      if (braceDepthStack.length > 0) {
        braceDepthStack[braceDepthStack.length - 1] += 1;
      }
      result += ch;
      prevSigChar = '{';
      prevWord = '';
      inWord = false;
      i += 1;
      continue;
    }

    if (ch === '}') {
      if (braceDepthStack.length > 0) {
        const top = braceDepthStack[braceDepthStack.length - 1];
        if (top === 0) {
          braceDepthStack.pop();
          inTemplateText = true;
          result += ch;
          prevSigChar = '}';
          prevWord = '';
          inWord = false;
          i += 1;
          continue;
        }
        braceDepthStack[braceDepthStack.length - 1] = top - 1;
      }
      result += ch;
      prevSigChar = '}';
      prevWord = '';
      inWord = false;
      i += 1;
      continue;
    }

    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      result += ch;
      inWord = false;
      i += 1;
      continue;
    }

    if (isIdentifierPart(ch)) {
      if (!inWord) {
        prevWord = isIdentifierStart(ch) ? ch : '';
        inWord = true;
      } else if (prevWord.length > 0) {
        prevWord += ch;
      }
      prevSigChar = ch;
      result += ch;
      i += 1;
      continue;
    }

    prevSigChar = ch;
    prevWord = '';
    inWord = false;
    result += ch;
    i += 1;
  }

  return result;
}

function checkDenylist(code: string): string | null {
  const sanitized = stripComments(code);
  for (const rule of STATIC_DENYLIST) {
    if (rule.pattern.test(sanitized)) {
      return rule.reason;
    }
  }
  return null;
}

// Host-side timeout check NEVER reads getters. Node constructs
// ERR_SCRIPT_EXECUTION_TIMEOUT inside the VM context's Error realm (so
// `err instanceof Error` is false across realms), so combine native-error
// inspection + own data descriptor check + optional elapsed-time guard for
// unwrapped top-level userScript throws.
function isHostTimeoutError(
  err: unknown,
  stepTimeoutMs?: number,
  stepStart?: number,
): boolean {
  if (typeof err !== 'object' || err === null || !types.isNativeError(err)) {
    return false;
  }
  const codeDesc = Object.getOwnPropertyDescriptor(err, 'code');
  if (!codeDesc || !('value' in codeDesc) || codeDesc.value !== 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
    return false;
  }
  if (stepTimeoutMs !== undefined && stepStart !== undefined && stepTimeoutMs > 20) {
    return performance.now() - stepStart >= stepTimeoutMs - 15;
  }
  return true;
}

function sanitizeTrace(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const trace: string[] = [];
  const limit = Math.min(raw.length, MAX_TRACE_ENTRIES);
  for (let i = 0; i < limit; i++) {
    if (typeof raw[i] === 'string') {
      trace.push(raw[i]);
    }
  }
  return trace;
}

function escapeJsStringLiteral(value: string): string {
  return JSON.stringify(value)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function makeBridgeKey(): string {
  return `__cc_${randomBytes(16).toString('hex')}`;
}

function runBridgeScript(
  context: vm.Context,
  sandbox: Record<string, unknown>,
  scriptSource: string,
  bindings: ReadonlyArray<readonly [string, unknown]>,
  timeoutMs: number,
  filename: string,
): unknown {
  for (const [key, value] of bindings) {
    Object.defineProperty(sandbox, key, {
      value,
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }
  try {
    const script = new vm.Script(scriptSource, { filename });
    return script.runInContext(context, { timeout: timeoutMs });
  } finally {
    for (const [key] of bindings) {
      try {
        delete sandbox[key];
      } catch {
        // Ignore if global object was frozen during execution.
      }
    }
  }
}

function readTraceViaVm(
  context: vm.Context,
  sandbox: Record<string, unknown>,
  helpers: VmHelpers | null,
  start: number,
  timeoutMs: number,
): string[] {
  if (!helpers) {
    return [];
  }
  const remainingMs = getRemainingMs(start, timeoutMs);
  if (remainingMs <= 0) {
    return [];
  }
  try {
    const key = makeBridgeKey();
    const keyLiteral = escapeJsStringLiteral(key);
    const json = runBridgeScript(
      context,
      sandbox,
      `(function () {
        const _fn = this[${keyLiteral}];
        delete this[${keyLiteral}];
        return _fn();
      }).call(this);`,
      [[key, helpers.serializeTrace]],
      remainingMs,
      'trace.js',
    );
    if (typeof json !== 'string') {
      return [];
    }
    return sanitizeTrace(JSON.parse(json));
  } catch {
    return [];
  }
}

export function deepEqual(
  a: unknown,
  b: unknown,
  seen: WeakMap<object, WeakSet<object>> = new WeakMap(),
): boolean {
  if (a === b) {
    return true;
  }
  if (typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b)) {
    return true;
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }

  let paired = seen.get(a);
  if (paired?.has(b)) {
    return true;
  }
  if (!paired) {
    paired = new WeakSet();
    seen.set(a, paired);
  }
  paired.add(b);

  const aIsArray = Array.isArray(a);
  const bIsArray = Array.isArray(b);
  if (aIsArray !== bIsArray) {
    return false;
  }

  if (aIsArray && bIsArray) {
    if (a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i], seen)) {
        return false;
      }
    }
    return true;
  }

  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) {
    return false;
  }

  const aRecord = a as Record<string, unknown>;
  const bRecord = b as Record<string, unknown>;
  for (const key of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(bRecord, key)) {
      return false;
    }
    if (!deepEqual(aRecord[key], bRecord[key], seen)) {
      return false;
    }
  }
  return true;
}

export function runStudentFunction(input: {
  code: string;
  functionName: string;
  args: unknown[];
  timeoutMs?: number;
}): SandboxRunResult {
  const start = performance.now();

  if (
    !IDENTIFIER_PATTERN.test(input.functionName) ||
    JS_RESERVED_WORDS.has(input.functionName)
  ) {
    return {
      status: 'missing_function',
      error: `Invalid function name "${input.functionName}".`,
      trace: [],
      durationMs: 0,
    };
  }

  const blockedReason = checkDenylist(input.code);
  if (blockedReason) {
    return {
      status: 'blocked',
      error: blockedReason,
      trace: [],
      durationMs: getElapsedMs(start),
    };
  }

  const timeoutMs = Math.max(1, Math.min(input.timeoutMs ?? MAX_TIMEOUT_MS, MAX_TIMEOUT_MS));

  let userScript: vm.Script;
  try {
    userScript = new vm.Script(input.code, { filename: 'student.js' });
  } catch (err) {
    const message =
      err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return {
      status: 'syntax_error',
      error: message,
      trace: [],
      durationMs: getElapsedMs(start),
    };
  }

  let serializedArgs: string;
  try {
    serializedArgs = JSON.stringify(input.args) ?? '[]';
  } catch (err) {
    const message =
      err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    return {
      status: 'runtime_error',
      error: `Could not serialize test arguments: ${message}`,
      trace: [],
      durationMs: getElapsedMs(start),
    };
  }

  const argsLiteral = escapeJsStringLiteral(serializedArgs);
  const sandbox = Object.create(null) as Record<string, unknown>;
  const context = vm.createContext(sandbox, {
    codeGeneration: { strings: false, wasm: false },
  });

  let helpers: VmHelpers | null = null;
  let userStepTimeout = timeoutMs;
  let userStepStart = start;
  try {
    const bootstrapRemaining = getRemainingMs(start, timeoutMs);
    if (bootstrapRemaining <= 0) {
      return {
        status: 'timeout',
        error: `Execution timed out after ${timeoutMs}ms.`,
        trace: [],
        durationMs: getElapsedMs(start),
      };
    }

    helpers = VM_BOOTSTRAP_SCRIPT.runInContext(context, {
      timeout: bootstrapRemaining,
    }) as VmHelpers;

    const userRemaining = getRemainingMs(start, timeoutMs);
    if (userRemaining <= 0) {
      return {
        status: 'timeout',
        error: `Execution timed out after ${timeoutMs}ms.`,
        trace: [],
        durationMs: getElapsedMs(start),
      };
    }

    userStepTimeout = userRemaining;
    userStepStart = performance.now();
    userScript.runInContext(context, { timeout: userRemaining });
  } catch (err) {
    if (isHostTimeoutError(err, userStepTimeout, userStepStart)) {
      return {
        status: 'timeout',
        error: `Execution timed out after ${timeoutMs}ms.`,
        trace: readTraceViaVm(context, sandbox, helpers, start, timeoutMs),
        durationMs: getElapsedMs(start),
      };
    }

    if (helpers) {
      const errRemaining = getRemainingMs(start, timeoutMs);
      if (errRemaining <= 0) {
        return {
          status: 'timeout',
          error: `Execution timed out after ${timeoutMs}ms.`,
          trace: [],
          durationMs: getElapsedMs(start),
        };
      }
      try {
        const serKey = makeBridgeKey();
        const errKey = makeBridgeKey();
        const serKeyLit = escapeJsStringLiteral(serKey);
        const errKeyLit = escapeJsStringLiteral(errKey);
        const errJson = runBridgeScript(
          context,
          sandbox,
          `(function () {
            const _ser = this[${serKeyLit}];
            const _err = this[${errKeyLit}];
            delete this[${serKeyLit}];
            delete this[${errKeyLit}];
            return _ser(_err);
          }).call(this);`,
          [
            [serKey, helpers.serializeError],
            [errKey, err],
          ],
          errRemaining,
          'error.js',
        );
        if (typeof errJson === 'string') {
          const parsed = JSON.parse(errJson) as { error?: unknown; trace?: unknown };
          return {
            status: 'runtime_error',
            error: typeof parsed.error === 'string' ? parsed.error : 'Unknown runtime error',
            trace: sanitizeTrace(parsed.trace),
            durationMs: getElapsedMs(start),
          };
        }
      } catch (serErr) {
        if (isHostTimeoutError(serErr)) {
          return {
            status: 'timeout',
            error: `Execution timed out after ${timeoutMs}ms.`,
            trace: [],
            durationMs: getElapsedMs(start),
          };
        }
      }
    }

    return {
      status: 'runtime_error',
      error: 'Unknown runtime error',
      trace: [],
      durationMs: getElapsedMs(start),
    };
  }

  let studentFn: unknown;
  try {
    const lookupRemaining = getRemainingMs(start, timeoutMs);
    if (lookupRemaining <= 0) {
      return {
        status: 'timeout',
        error: `Execution timed out after ${timeoutMs}ms.`,
        trace: [],
        durationMs: getElapsedMs(start),
      };
    }

    const lookupScript = new vm.Script(
      `(function () {
        try {
          return typeof ${input.functionName} === 'function' ? ${input.functionName} : undefined;
        } catch (_ccLookupErr) {
          return undefined;
        }
      })();`,
      { filename: 'lookup.js' },
    );
    studentFn = lookupScript.runInContext(context, { timeout: lookupRemaining });
  } catch (err) {
    if (isHostTimeoutError(err)) {
      return {
        status: 'timeout',
        error: `Execution timed out after ${timeoutMs}ms.`,
        trace: [],
        durationMs: getElapsedMs(start),
      };
    }
    return {
      status: 'runtime_error',
      error: 'Failed to inspect target function.',
      trace: readTraceViaVm(context, sandbox, helpers, start, timeoutMs),
      durationMs: getElapsedMs(start),
    };
  }

  if (typeof studentFn !== 'function') {
    return {
      status: 'missing_function',
      error: `Function "${input.functionName}" was not found or is not callable.`,
      trace: readTraceViaVm(context, sandbox, helpers, start, timeoutMs),
      durationMs: getElapsedMs(start),
    };
  }

  try {
    const invokeRemaining = getRemainingMs(start, timeoutMs);
    if (invokeRemaining <= 0) {
      return {
        status: 'timeout',
        error: `Execution timed out after ${timeoutMs}ms.`,
        trace: [],
        durationMs: getElapsedMs(start),
      };
    }

    const runKey = makeBridgeKey();
    const fnKey = makeBridgeKey();
    const runKeyLit = escapeJsStringLiteral(runKey);
    const fnKeyLit = escapeJsStringLiteral(fnKey);

    const resultJson = runBridgeScript(
      context,
      sandbox,
      `(function () {
        const _run = this[${runKeyLit}];
        const _fn = this[${fnKeyLit}];
        delete this[${runKeyLit}];
        delete this[${fnKeyLit}];
        return _run(_fn, ${argsLiteral});
      }).call(this);`,
      [
        [runKey, helpers.invokeAndSerialize],
        [fnKey, studentFn],
      ],
      invokeRemaining,
      'invoke.js',
    );

    if (typeof resultJson !== 'string') {
      return {
        status: 'runtime_error',
        error: 'Sandbox returned an invalid payload.',
        trace: [],
        durationMs: getElapsedMs(start),
      };
    }

    const parsed = JSON.parse(resultJson) as InvokeEnvelope;
    const trace = sanitizeTrace(parsed.trace);

    if (parsed.kind === 'runtime_error') {
      return {
        status: 'runtime_error',
        error: typeof parsed.error === 'string' ? parsed.error : 'Unknown runtime error',
        trace,
        durationMs: getElapsedMs(start),
      };
    }

    return {
      status: 'ok',
      output: parsed.hasOutput ? parsed.output : undefined,
      trace,
      durationMs: getElapsedMs(start),
    };
  } catch (err) {
    if (isHostTimeoutError(err)) {
      return {
        status: 'timeout',
        error: `Execution timed out after ${timeoutMs}ms.`,
        trace: [],
        durationMs: getElapsedMs(start),
      };
    }
    return {
      status: 'runtime_error',
      error: 'Unknown runtime error',
      trace: readTraceViaVm(context, sandbox, helpers, start, timeoutMs),
      durationMs: getElapsedMs(start),
    };
  }
}

export function evaluateTestSuite(input: {
  code: string;
  functionName: string;
  tests: TestCaseSpec[];
  timeoutMs?: number;
  hidden?: boolean;
}): CounterexampleCase[] {
  return input.tests.map((test) => {
    const result = runStudentFunction({
      code: input.code,
      functionName: input.functionName,
      args: test.args,
      timeoutMs: input.timeoutMs,
    });

    const passed = result.status === 'ok' && deepEqual(result.output, test.expected);

    const entry: CounterexampleCase = {
      label: test.label,
      args: test.args,
      expected: test.expected,
      actual: result.output,
      passed,
      status: result.status,
      trace: result.trace,
      durationMs: result.durationMs,
    };

    if (result.error !== undefined) {
      entry.error = result.error;
    }
    if (input.hidden !== undefined) {
      entry.hidden = input.hidden;
    }

    return entry;
  });
}
