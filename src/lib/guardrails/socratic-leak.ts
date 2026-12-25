import type {
  DiagramStep,
  SocraticOutput,
  SocraticTier,
} from '@/lib/types/clinic';

export interface EnforceNoSolutionLeakOptions {
  functionName: string;
  referenceSolution?: string;
  /** Set true ONLY after the student has already passed verification (ADR-001). */
  studentVerified?: boolean;
}

const TOKEN_OVERLAP_THRESHOLD = 0.72;
const MIN_MULTILINE_STATEMENTS = 3;
const MIN_REFERENCE_TOKENS = 4;

const TIER12_REDIRECT =
  '[CodeClinic Socratic Guardrail: full solution code withheld — trace the mental model and counterexample step by step before editing your code.]';

const TIER3_PROMPT_REDIRECT =
  '[CodeClinic Socratic Guardrail: full copy-paste solution withheld — complete the constrained /* TODO */ scaffold yourself to repair the mental model.]';

const SCAFFOLD_BLANK_PATTERN = /\/\*\s*TODO\b|\/\/\s*TODO\b|_{3,}/i;

const COMMENT_OR_STRING_PATTERN =
  /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;

const CODE_TOKEN_PATTERN =
  /[A-Za-z_$][A-Za-z0-9_$]*|\d+(?:\.\d+)?|===|!==|<=|>=|=>|\+\+|--|&&|\|\||==|!=|[=+\-*/%<>!?:]/g;

const FENCED_BLOCK_PATTERN = /```[^\n]*\r?\n([\s\S]*?)```/g;

const GENERIC_FUNCTION_DECL_PATTERN =
  /(?:^|[;\n\r{}])\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+[A-Za-z_$][A-Za-z0-9_$]*\s*\([^)]*\)\s*\{/;

const GENERIC_ARROW_DECL_PATTERN =
  /(?:^|[;\n\r{}])\s*(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][A-Za-z0-9_$]*\s*=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>\s*\{/;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stripJsComments(code: string): string {
  return code.replace(COMMENT_OR_STRING_PATTERN, (match) => {
    if (match.startsWith('//') || match.startsWith('/*')) {
      return match.includes('\n') ? '\n' : ' ';
    }
    return match;
  });
}

function tokenizeCode(code: string): string[] {
  const uncommented = stripJsComments(code);
  return uncommented.match(CODE_TOKEN_PATTERN) ?? [];
}

function hasScaffoldBlanks(code: string): boolean {
  return SCAFFOLD_BLANK_PATTERN.test(code);
}

function computeTokenOverlap(
  candidateCode: string,
  referenceTokens: readonly string[],
): number {
  if (referenceTokens.length < MIN_REFERENCE_TOKENS) {
    return 0;
  }

  const candidateTokens = tokenizeCode(candidateCode);
  if (candidateTokens.length < Math.min(MIN_REFERENCE_TOKENS, referenceTokens.length)) {
    return 0;
  }

  const refCounts = new Map<string, number>();
  for (const token of referenceTokens) {
    refCounts.set(token, (refCounts.get(token) ?? 0) + 1);
  }

  let matched = 0;
  for (const token of candidateTokens) {
    const remaining = refCounts.get(token);
    if (remaining !== undefined && remaining > 0) {
      matched += 1;
      refCounts.set(token, remaining - 1);
    }
  }

  return matched / referenceTokens.length;
}

function countCodeStatements(code: string): number {
  const uncommented = stripJsComments(code);
  // Collapse `for (init; cond; update)` headers so a single for-loop header counts as 1 statement.
  const normalized = uncommented.replace(/\bfor\s*\([^)]*\)/g, 'for ()');

  let count = 0;
  for (const rawLine of normalized.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || /^[{}()[\];,]+$/.test(trimmed)) {
      continue;
    }

    const parts = trimmed
      .split(';')
      .map((part) => part.trim())
      .filter((part) => part.length > 0 && !/^[{}()[\],]+$/.test(part));

    count += Math.max(1, parts.length);
  }

  return count;
}

function containsFunctionDeclaration(code: string, functionName: string): boolean {
  const uncommented = stripJsComments(code);
  const trimmedName = functionName.trim();

  if (trimmedName.length > 0) {
    const escaped = escapeRegExp(trimmedName);
    const namedFnPattern = new RegExp(
      `(?:^|[;\\n\\r{}])\\s*(?:export\\s+(?:default\\s+)?)?(?:async\\s+)?function\\s+${escaped}\\s*\\(`,
    );
    const namedVarFnPattern = new RegExp(
      `(?:^|[;\\n\\r{}])\\s*(?:export\\s+)?(?:const|let|var)\\s+${escaped}\\s*=\\s*(?:async\\s+)?(?:function\\b|\\([^)]*\\)\\s*=>|[A-Za-z_$][A-Za-z0-9_$]*\\s*=>)`,
    );

    if (namedFnPattern.test(uncommented) || namedVarFnPattern.test(uncommented)) {
      return true;
    }
  }

  return (
    GENERIC_FUNCTION_DECL_PATTERN.test(uncommented) ||
    GENERIC_ARROW_DECL_PATTERN.test(uncommented)
  );
}

interface LeakCheckContext {
  functionName: string;
  referenceTokens: readonly string[];
  studentVerified: boolean;
}

function isTier1Or2Leak(code: string, ctx: LeakCheckContext): boolean {
  if (containsFunctionDeclaration(code, ctx.functionName)) {
    return true;
  }
  if (countCodeStatements(code) >= MIN_MULTILINE_STATEMENTS) {
    return true;
  }
  if (computeTokenOverlap(code, ctx.referenceTokens) >= TOKEN_OVERLAP_THRESHOLD) {
    return true;
  }
  return false;
}

function isTier3Leak(code: string, ctx: LeakCheckContext): boolean {
  if (ctx.studentVerified) {
    return false;
  }
  const overlap = computeTokenOverlap(code, ctx.referenceTokens);
  // If every single reference token is intact (e.g., verbatim solution + trailing `// TODO`),
  // nothing was actually blanked out — treat it as a full copy-paste leak.
  if (ctx.referenceTokens.length >= MIN_REFERENCE_TOKENS && overlap >= 1) {
    return true;
  }
  if (hasScaffoldBlanks(code)) {
    return false;
  }
  if (overlap >= TOKEN_OVERLAP_THRESHOLD) {
    return true;
  }
  if (
    containsFunctionDeclaration(code, ctx.functionName) &&
    countCodeStatements(code) >= MIN_MULTILINE_STATEMENTS
  ) {
    return true;
  }
  return false;
}

function findMatchingBraceEnd(text: string, openBraceIndex: number): number {
  let depth = 0;
  let quote: '"' | "'" | '`' | null = null;

  for (let i = openBraceIndex; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (quote !== null) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '/' && next === '/') {
      const nl = text.indexOf('\n', i + 2);
      if (nl === -1) return -1;
      i = nl;
      continue;
    }

    if (ch === '/' && next === '*') {
      const endComment = text.indexOf('*/', i + 2);
      if (endComment === -1) return -1;
      i = endComment + 1;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }

    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }

  return -1;
}

function redactUnfencedFunctions(
  prose: string,
  functionName: string,
  isLeak: (code: string) => boolean,
  redirect: string,
): { text: string; leaked: boolean } {
  const headerPattern =
    /\b(?:(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+[A-Za-z_$][A-Za-z0-9_$]*\s*\([^)]*\)\s*\{|(?:export\s+)?(?:const|let|var)\s+[A-Za-z_$][A-Za-z0-9_$]*\s*=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>\s*\{)/g;

  let output = '';
  let cursor = 0;
  let leaked = false;

  for (let match = headerPattern.exec(prose); match !== null; match = headerPattern.exec(prose)) {
    const startIndex = match.index;
    if (startIndex < cursor) {
      continue;
    }

    const openBraceIndex = startIndex + match[0].lastIndexOf('{');
    const closeBraceIndex = findMatchingBraceEnd(prose, openBraceIndex);
    if (closeBraceIndex === -1) {
      continue;
    }

    let endIndex = closeBraceIndex + 1;
    if (prose[endIndex] === ';') {
      endIndex += 1;
    }

    const extracted = prose.slice(startIndex, endIndex);
    if (isLeak(extracted)) {
      output += prose.slice(cursor, startIndex) + redirect;
      cursor = endIndex;
      leaked = true;
      headerPattern.lastIndex = endIndex;
    }
  }

  let currentText = leaked ? output + prose.slice(cursor) : prose;

  const trimmedName = functionName.trim();
  if (trimmedName.length > 0) {
    const escaped = escapeRegExp(trimmedName);
    const exprArrowPattern = new RegExp(
      `\\b(?:export\\s+)?(?:const|let|var)\\s+${escaped}\\s*=\\s*(?:async\\s+)?(?:\\([^)]*\\)|[A-Za-z_$][A-Za-z0-9_$]*)\\s*=>\\s*(?!\\{)[^\\n;]+;?`,
      'g',
    );
    currentText = currentText.replace(exprArrowPattern, (match) => {
      if (isLeak(match)) {
        leaked = true;
        return redirect;
      }
      return match;
    });
  }

  return { text: currentText, leaked };
}

function sanitizeText(
  text: string,
  functionName: string,
  isLeak: (code: string) => boolean,
  redirect: string,
): { text: string; leaked: boolean } {
  let result = '';
  let lastIndex = 0;
  let leaked = false;

  const fenceRegex = new RegExp(FENCED_BLOCK_PATTERN.source, 'g');
  for (let match = fenceRegex.exec(text); match !== null; match = fenceRegex.exec(text)) {
    const proseSegment = text.slice(lastIndex, match.index);
    const sanitizedProse = redactUnfencedFunctions(
      proseSegment,
      functionName,
      isLeak,
      redirect,
    );
    if (sanitizedProse.leaked) {
      leaked = true;
    }
    result += sanitizedProse.text;

    const fullBlock = match[0];
    const blockBody = match[1] ?? '';
    if (isLeak(blockBody)) {
      leaked = true;
      result += redirect;
    } else {
      result += fullBlock;
    }

    lastIndex = match.index + fullBlock.length;
  }

  const trailingProse = text.slice(lastIndex);
  const sanitizedTrailing = redactUnfencedFunctions(
    trailingProse,
    functionName,
    isLeak,
    redirect,
  );
  if (sanitizedTrailing.leaked) {
    leaked = true;
  }
  result += sanitizedTrailing.text;

  return { text: result, leaked };
}

function sanitizeDiagramSteps(
  steps: readonly DiagramStep[],
  ctx: LeakCheckContext,
): { steps: DiagramStep[]; leaked: boolean } {
  const check = (code: string) => isTier1Or2Leak(code, ctx);
  let leaked = false;

  const sanitized = steps.map((step) => {
    const title = sanitizeText(step.title, ctx.functionName, check, TIER12_REDIRECT);
    const explanation = sanitizeText(step.explanation, ctx.functionName, check, TIER12_REDIRECT);
    const stateLabel = sanitizeText(step.stateLabel, ctx.functionName, check, TIER12_REDIRECT);
    if (title.leaked || explanation.leaked || stateLabel.leaked) {
      leaked = true;
    }
    return {
      ...step,
      title: title.text,
      stateLabel: stateLabel.text,
      explanation: explanation.text,
    };
  });

  return { steps: sanitized, leaked };
}

function makeTier3Placeholder(functionName: string): string {
  const safeName = functionName.trim() || 'targetFunction';
  return `// /* TODO: apply the mental-model fix inside ${safeName}(...) — full solution withheld by Socratic guardrail */`;
}

export function enforceNoSolutionLeak(
  output: SocraticOutput,
  options: EnforceNoSolutionLeakOptions,
): SocraticOutput {
  const ctx: LeakCheckContext = {
    functionName: options.functionName,
    referenceTokens: options.referenceSolution ? tokenizeCode(options.referenceSolution) : [],
    studentVerified: Boolean(options.studentVerified),
  };

  let forbiddenLeakDetected = Boolean(output.forbiddenLeakDetected);

  const sanitizedOpening = sanitizeText(
    output.openingQuestion,
    ctx.functionName,
    (code) => isTier1Or2Leak(code, ctx),
    TIER12_REDIRECT,
  );
  if (sanitizedOpening.leaked) {
    forbiddenLeakDetected = true;
  }

  const sanitizedTiers: SocraticTier[] = output.tiers.map((tier) => {
    const isTier3 = tier.level === 3;
    const checkLeak = isTier3
      ? (code: string) => isTier3Leak(code, ctx)
      : (code: string) => isTier1Or2Leak(code, ctx);
    const redirect = isTier3 ? TIER3_PROMPT_REDIRECT : TIER12_REDIRECT;

    const sanitizedPrompt = sanitizeText(tier.prompt, ctx.functionName, checkLeak, redirect);
    if (sanitizedPrompt.leaked) {
      forbiddenLeakDetected = true;
    }

    const nextTier: SocraticTier = {
      ...tier,
      prompt: sanitizedPrompt.text,
    };

    if (typeof tier.codeSnippet === 'string' && checkLeak(tier.codeSnippet)) {
      forbiddenLeakDetected = true;
      if (isTier3) {
        nextTier.codeSnippet = makeTier3Placeholder(ctx.functionName);
      } else {
        delete nextTier.codeSnippet;
      }
    }

    return nextTier;
  });

  const sanitizedDiagramSteps = sanitizeDiagramSteps(output.diagramSteps ?? [], ctx);
  if (sanitizedDiagramSteps.leaked) {
    forbiddenLeakDetected = true;
  }

  return {
    ...output,
    openingQuestion: sanitizedOpening.text,
    tiers: sanitizedTiers,
    diagramSteps: sanitizedDiagramSteps.steps,
    forbiddenLeakDetected,
  };
}
