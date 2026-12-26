'use client';

import { useId, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Code2,
  FlaskConical,
  Loader2,
  Play,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import {
  PublicClinicalCase,
  TestCaseSpec,
  TestCaseSpecSchema,
  TriageOutput,
} from '@/lib/types/clinic';
import { z } from 'zod';
import {
  CATEGORY_META,
  CUSTOM_CASE_ID,
  HARDCODED_CHEAT_SNIPPETS,
  formatArgsCall,
  formatClinicalValue,
} from './clinic-utils';

const CustomTestsArraySchema = z.array(TestCaseSpecSchema).max(10);

interface CodeWorkbenchProps {
  activeCase: PublicClinicalCase | null;
  isCustomCase: boolean;
  code: string;
  onCodeChange: (value: string) => void;
  functionName: string;
  onFunctionNameChange: (value: string) => void;
  customDescription: string;
  onCustomDescriptionChange: (value: string) => void;
  customTests: TestCaseSpec[];
  onCustomTestsChange: (tests: TestCaseSpec[]) => void;
  triage: TriageOutput | null;
  isDiagnosing: boolean;
  isVerifying: boolean;
  onRunRounds: () => void;
  onVerifyFix: () => void;
  onResetCase: () => void;
  onCheatDemoLoaded?: () => void;
}

const DIFFICULTY_STYLES: Record<PublicClinicalCase['difficulty'], string> = {
  beginner:
    'bg-[var(--emerald-soft)] text-[var(--emerald-text)] border-[var(--emerald-border)]',
  intermediate:
    'bg-[var(--amber-soft)] text-[var(--amber-text)] border-[var(--amber-border)]',
  advanced:
    'bg-[var(--rose-soft)] text-[var(--rose-text)] border-[var(--rose-border)]',
};

export function CodeWorkbench({
  activeCase,
  isCustomCase,
  code,
  onCodeChange,
  functionName,
  onFunctionNameChange,
  customDescription,
  onCustomDescriptionChange,
  customTests,
  onCustomTestsChange,
  triage,
  isDiagnosing,
  isVerifying,
  onRunRounds,
  onVerifyFix,
  onResetCase,
  onCheatDemoLoaded,
}: CodeWorkbenchProps) {
  const editorId = useId();
  const fnInputId = useId();
  const descInputId = useId();
  const customTestsInputId = useId();
  const suspectHintId = useId();
  const cheatHintId = useId();

  const gutterRef = useRef<HTMLDivElement>(null);
  const highlightRef = useRef<HTMLDivElement>(null);

  const [customTestsDraft, setCustomTestsDraft] = useState<string>(
    '[\n  { "label": "positive evens", "args": [[1, 2, 3, 4]], "expected": 6 },\n  { "label": "empty array", "args": [[]], "expected": 0 }\n]'
  );
  const [customTestsError, setCustomTestsError] = useState<string | null>(null);

  const lines = code.split('\n');
  const suspectSet = new Set(triage?.suspectLines ?? []);
  const suspectLinesSorted = triage
    ? [...new Set(triage.suspectLines)].sort((a, b) => a - b)
    : [];

  const isBusy = isDiagnosing || isVerifying;
  const canSubmit = code.trim().length > 0 && functionName.trim().length > 0;
  const activeTests = isCustomCase ? customTests : (activeCase?.seedTests ?? []);
  const cheatSnippet =
    !isCustomCase && activeCase ? (HARDCODED_CHEAT_SNIPPETS[activeCase.id] ?? null) : null;
  const isCheatDemoActive = Boolean(cheatSnippet && code === cheatSnippet);

  const handleLoadCheatDemo = () => {
    if (!cheatSnippet) return;
    onCodeChange(cheatSnippet);
    onCheatDemoLoaded?.();
  };

  const handleEditorScroll = (event: React.UIEvent<HTMLTextAreaElement>) => {
    const { scrollTop, scrollLeft } = event.currentTarget;
    if (gutterRef.current) {
      gutterRef.current.scrollTop = scrollTop;
    }
    if (highlightRef.current) {
      highlightRef.current.scrollTop = scrollTop;
      highlightRef.current.scrollLeft = scrollLeft;
    }
  };

  const handleEditorKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      if (canSubmit && !isBusy) {
        onRunRounds();
      }
    }
  };

  const handleApplyCustomTests = () => {
    const trimmed = customTestsDraft.trim();
    if (!trimmed) {
      onCustomTestsChange([]);
      setCustomTestsError(null);
      return;
    }
    try {
      const parsed: unknown = JSON.parse(trimmed);
      const validated = CustomTestsArraySchema.safeParse(parsed);
      if (!validated.success) {
        setCustomTestsError(
          'Expected a JSON array (max 10) of { label, args: [...], expected } objects.'
        );
        return;
      }
      onCustomTestsChange(validated.data);
      setCustomTestsError(null);
    } catch {
      setCustomTestsError('Invalid JSON syntax. Check quotes, brackets, and commas.');
    }
  };

  const categoryMeta = activeCase ? CATEGORY_META[activeCase.category] : null;

  return (
    <section
      aria-labelledby="workbench-heading"
      className="clinic-panel flex min-w-0 flex-col overflow-hidden"
    >
      {/* Pane header */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <Code2 className="h-4 w-4 shrink-0 text-[var(--accent-strong)]" aria-hidden="true" />
          <h2 id="workbench-heading" className="truncate text-sm font-semibold text-[var(--ink-primary)]">
            Code Workbench
          </h2>
        </div>
        <span className="shrink-0 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-0.5 font-mono text-[11px] font-medium text-[var(--ink-muted)]">
          JS · Isolated VM
        </span>
      </div>

      {/* Case brief banner */}
      <div className="border-b border-[var(--border-subtle)] px-4 py-3">
        {isCustomCase ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-[var(--sky-border)] bg-[var(--sky-soft)] px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--sky-text)]">
                Custom Case
              </span>
              <span className="font-mono text-[11px] text-[var(--ink-muted)]">
                caseId: {CUSTOM_CASE_ID}
              </span>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor={fnInputId}
                  className="text-xs font-medium text-[var(--ink-secondary)]"
                >
                  Target function name
                </label>
                <input
                  id={fnInputId}
                  type="text"
                  value={functionName}
                  onChange={(event) => onFunctionNameChange(event.target.value)}
                  placeholder="e.g. sumEven"
                  className="min-h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2.5 font-mono text-xs text-[var(--ink-primary)]"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor={descInputId}
                  className="text-xs font-medium text-[var(--ink-secondary)]"
                >
                  Intent / bug note (optional)
                </label>
                <input
                  id={descInputId}
                  type="text"
                  value={customDescription}
                  onChange={(event) => onCustomDescriptionChange(event.target.value)}
                  placeholder="What should this function do?"
                  className="min-h-9 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2.5 text-xs text-[var(--ink-primary)]"
                />
              </div>
            </div>

            <details className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-xs">
              <summary className="flex cursor-pointer items-center gap-1.5 font-medium text-[var(--ink-secondary)]">
                <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--accent-strong)]" aria-hidden="true" />
                Optional custom tests ({customTests.length} active)
              </summary>
              <div className="mt-2 space-y-2">
                <label
                  htmlFor={customTestsInputId}
                  className="block text-[11px] text-[var(--ink-muted)]"
                >
                  JSON array of <code>{'{ label, args, expected }'}</code> (max 10 tests)
                </label>
                <textarea
                  id={customTestsInputId}
                  value={customTestsDraft}
                  onChange={(event) => setCustomTestsDraft(event.target.value)}
                  rows={4}
                  spellCheck={false}
                  className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] p-2 font-mono text-[11px] text-[var(--ink-primary)]"
                />
                {customTestsError ? (
                  <p role="alert" className="text-[11px] font-medium text-[var(--rose-text)]">
                    {customTestsError}
                  </p>
                ) : null}
                <button
                  type="button"
                  onClick={handleApplyCustomTests}
                  className="min-h-8 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 text-xs font-semibold text-[var(--accent-strong)] hover:opacity-90"
                >
                  Apply custom tests
                </button>
              </div>
            </details>
          </div>
        ) : activeCase ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold capitalize ${DIFFICULTY_STYLES[activeCase.difficulty]}`}
              >
                {activeCase.difficulty}
              </span>
              {categoryMeta ? (
                <span className="rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent-strong)]">
                  {categoryMeta.label}
                </span>
              ) : null}
              <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] text-[var(--ink-muted)]">
                {activeCase.functionName}()
              </span>
            </div>

            <div>
              <h3 className="text-sm font-semibold text-[var(--ink-primary)]">
                {activeCase.title}
              </h3>
              <p className="mt-0.5 text-xs leading-relaxed text-[var(--ink-secondary)]">
                {activeCase.description}
              </p>
            </div>

            <p className="flex items-start gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[11px] text-[var(--ink-muted)]">
              <FlaskConical className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--amber-text)]" aria-hidden="true" />
              <span>
                <span className="font-semibold text-[var(--ink-secondary)]">Pattern clue:</span>{' '}
                {activeCase.bugPattern}
              </span>
            </p>
          </div>
        ) : null}
      </div>

      {/* Editor header */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-editor)] bg-[var(--bg-editor-gutter)] px-3 py-2 text-[11px]">
        <label htmlFor={editorId} className="flex items-center gap-2 font-mono text-slate-300">
          <span className="inline-block h-2 w-2 rounded-full bg-teal-400" aria-hidden="true" />
          <span>{functionName.trim() || 'solution'}.js</span>
        </label>
        <div className="flex items-center gap-2">
          {suspectLinesSorted.length > 0 ? (
            <span
              id={suspectHintId}
              className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-300"
            >
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              Suspect: L{suspectLinesSorted.join(', L')}
            </span>
          ) : (
            <span id={suspectHintId} className="font-mono text-[10px] text-slate-400">
              Ctrl/⌘+Enter to diagnose
            </span>
          )}
        </div>
      </div>

      {/* Synchronized Line-Numbered Dark Clinical Editor */}
      <div
        className="relative flex min-h-[270px] flex-1 overflow-hidden border-b border-[var(--border-editor)] bg-[var(--bg-editor)]"
        style={{ colorScheme: 'dark' }}
      >
        {/* Line number gutter */}
        <div
          ref={gutterRef}
          aria-hidden="true"
          className="editor-line-metrics w-12 shrink-0 select-none overflow-hidden border-r border-slate-800/90 bg-[var(--bg-editor-gutter)] text-right"
          style={{ paddingBlock: 'var(--editor-pad-block)' }}
        >
          {lines.map((_, index) => {
            const lineNum = index + 1;
            const isSuspect = suspectSet.has(lineNum);
            return (
              <div
                key={lineNum}
                className={
                  isSuspect
                    ? 'relative flex items-center justify-end gap-1 bg-amber-500/15 pr-2 font-semibold text-amber-300 before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-amber-400'
                    : 'pr-2.5 text-slate-500'
                }
                style={{ height: 'var(--editor-line-height)' }}
              >
                {isSuspect ? (
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                ) : null}
                <span>{lineNum}</span>
              </div>
            );
          })}
        </div>

        {/* Code surface + suspect line background highlights */}
        <div className="relative min-w-0 flex-1 overflow-hidden">
          <div
            ref={highlightRef}
            aria-hidden="true"
            className="editor-line-metrics pointer-events-none absolute inset-0 overflow-hidden whitespace-pre"
            style={{ paddingBlock: 'var(--editor-pad-block)' }}
          >
            {lines.map((_, index) => {
              const lineNum = index + 1;
              const isSuspect = suspectSet.has(lineNum);
              return (
                <div
                  key={lineNum}
                  className={isSuspect ? 'bg-amber-500/12 border-l-2 border-amber-400/70' : ''}
                  style={{ height: 'var(--editor-line-height)', minWidth: '100%' }}
                />
              );
            })}
          </div>

          <textarea
            id={editorId}
            value={code}
            onChange={(event) => onCodeChange(event.target.value)}
            onScroll={handleEditorScroll}
            onKeyDown={handleEditorKeyDown}
            aria-describedby={suspectHintId}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoCorrect="off"
            wrap="off"
            className="editor-line-metrics relative z-10 h-full min-h-[270px] w-full resize-none overflow-auto border-0 bg-transparent px-3.5 text-[var(--ink-editor)] caret-teal-300 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-teal-400"
            style={{ paddingBlock: 'var(--editor-pad-block)' }}
          />
        </div>
      </div>

      {/* Primary action bar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5">
        <button
          type="button"
          onClick={onRunRounds}
          disabled={!canSubmit || isBusy}
          className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-ink)] transition hover:opacity-92 disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none"
        >
          {isDiagnosing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>{isDiagnosing ? 'Running Rounds…' : 'Run Clinical Rounds'}</span>
        </button>

        <button
          type="button"
          onClick={onVerifyFix}
          disabled={!canSubmit || isBusy}
          className="inline-flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border border-[var(--emerald-border)] bg-[var(--emerald-soft)] px-3.5 text-xs font-semibold text-[var(--emerald-text)] transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none"
        >
          {isVerifying ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>{isVerifying ? 'Verifying…' : 'Verify My Fix'}</span>
        </button>

        <button
          type="button"
          onClick={onResetCase}
          disabled={isDiagnosing}
          className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] px-3 text-xs font-medium text-[var(--ink-secondary)] transition hover:bg-[var(--bg-elevated)] hover:text-[var(--ink-primary)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Reset Case</span>
        </button>

        {cheatSnippet ? (
          <>
            <button
              type="button"
              onClick={handleLoadCheatDemo}
              disabled={isBusy}
              aria-describedby={cheatHintId}
              title="Inserts a fake shortcut that only hardcodes the visible seed outputs so you can click Verify My Fix and watch VerifierAgent catch hardcoding."
              className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-[var(--amber-border)] bg-[var(--amber-soft)] px-3 text-xs font-semibold text-[var(--amber-text)] transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Test Hardcoded Cheat</span>
            </button>
            <span id={cheatHintId} className="visually-hidden">
              Inserts a fake shortcut matching only the visible seed outputs so VerifierAgent can
              demonstrate anti-hardcoding detection using hidden generalization tests.
            </span>
          </>
        ) : null}
      </div>

      {isCheatDemoActive ? (
        <div
          role="note"
          className="flex items-start gap-2 border-b border-[var(--amber-border)] bg-[var(--amber-soft)] px-4 py-2.5 text-xs text-[var(--amber-text)]"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p className="leading-relaxed">
            <strong className="font-semibold">Judge Demo Loaded:</strong> This shortcut hardcodes
            the visible tests only. Click{' '}
            <strong className="font-semibold">&lsquo;Verify My Fix&rsquo;</strong> to watch{' '}
            <code className="font-mono font-semibold">VerifierAgent</code> catch it with hidden
            generalization tests.
          </p>
        </div>
      ) : null}

      {/* Seed tests contract */}
      <div className="px-4 py-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            Visible Test Contract
          </h3>
          <span className="font-mono text-[11px] text-[var(--ink-muted)]">
            {activeTests.length} {activeTests.length === 1 ? 'case' : 'cases'}
          </span>
        </div>

        {activeTests.length > 0 ? (
          <ul className="space-y-1.5">
            {activeTests.map((spec, index) => (
              <li
                key={`${spec.label}-${index}`}
                className="flex flex-col gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 font-mono text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-sans text-[11px] font-medium text-[var(--ink-primary)]">
                    {spec.label}
                  </span>
                  <span className="text-[var(--emerald-text)]">
                    → {formatClinicalValue(spec.expected, 36)}
                  </span>
                </div>
                <code className="truncate text-[10.5px] text-[var(--ink-muted)]">
                  {formatArgsCall(functionName.trim() || 'fn', spec.args)}
                </code>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-md border border-dashed border-[var(--border-strong)] px-3 py-2 text-xs text-[var(--ink-muted)]">
            No custom seed tests provided — <code>TestBenchAgent</code> will still inspect your
            code and synthesize edge-case checks during clinical rounds.
          </p>
        )}
      </div>
    </section>
  );
}
