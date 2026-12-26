'use client';

import { useEffect, useId, useRef } from 'react';
import {
  CheckCircle2,
  Cpu,
  Database,
  Eye,
  Lock,
  RotateCcw,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import {
  AdaptionMemoryContext,
  AdaptionStatus,
  HintStyle,
  MisconceptionCategory,
  StudentMemoryProfile,
} from '@/lib/types/clinic';
import {
  CATEGORY_META,
  CORE_CLINICAL_CATEGORIES,
  formatClockTime,
  getMasteryLevelMeta,
} from './clinic-utils';

interface AdaptionMemoryPanelProps {
  profile: StudentMemoryProfile;
  memoryContext: AdaptionMemoryContext;
  status: AdaptionStatus;
  activeCategory?: MisconceptionCategory;
  onHintStyleChange: (style: HintStyle) => void;
  onResetProfile: () => void;
  dialogOpenSignal: number;
}

const HINT_STYLE_OPTIONS: Array<{ value: HintStyle; label: string }> = [
  { value: 'visual', label: 'Visual' },
  { value: 'verbal', label: 'Verbal' },
  { value: 'trace-first', label: 'Trace-first' },
];

export function AdaptionMemoryPanel({
  profile,
  memoryContext,
  status,
  activeCategory,
  onHintStyleChange,
  onResetProfile,
  dialogOpenSignal,
}: AdaptionMemoryPanelProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pointerDownOutsideRef = useRef(false);
  const dialogTitleId = useId();
  const tableCaptionId = useId();

  const openContextDialog = () => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
  };

  useEffect(() => {
    if (dialogOpenSignal > 0) {
      openContextDialog();
    }
  }, [dialogOpenSignal]);

  // Fallback for browsers without <dialog closedby="any"> support (e.g. Safari)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if ('closedBy' in HTMLDialogElement.prototype) return;

    const isOutsideRect = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      );
    };

    const handlePointerDown = (event: PointerEvent) => {
      pointerDownOutsideRef.current = event.target === dialog && isOutsideRect(event);
    };

    const handlePointerUp = (event: PointerEvent) => {
      if (pointerDownOutsideRef.current && event.target === dialog && isOutsideRect(event)) {
        dialog.close();
      }
      pointerDownOutsideRef.current = false;
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  const firstTryPct = Math.round(memoryContext.firstTryFixRate * 100);
  const recentEntries = [...profile.recentMisconceptions].reverse().slice(0, 5);
  const overallMastery = Math.round(
    CORE_CLINICAL_CATEGORIES.reduce(
      (sum, category) => sum + (profile.masteryByCategory[category] ?? 0),
      0
    ) / CORE_CLINICAL_CATEGORIES.length
  );
  const overallMeta = getMasteryLevelMeta(overallMastery);
  const ringRadius = 26;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - overallMastery / 100);

  return (
    <aside
      aria-label="Adaptive learning profile"
      className="clinic-panel overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <Database className="h-4 w-4 shrink-0 text-[var(--accent-strong)]" aria-hidden="true" />
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
              Adaption Learning Memory
            </h2>
            <p className="text-[11px] text-[var(--ink-muted)]">
              Persisted locally via <code className="font-mono">codeclinic.profile.v1</code> and
              injected into Adaption system prompts
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openContextDialog}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3 text-xs font-semibold text-[var(--accent-strong)] hover:opacity-90"
          >
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Inspect Adaption Context</span>
          </button>

          <button
            type="button"
            onClick={onResetProfile}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] px-3 text-xs font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--ink-primary)]"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset Profile</span>
          </button>
        </div>
      </div>

      <div className="grid gap-4 p-4 lg:grid-cols-[minmax(285px,0.92fr)_minmax(0,1.5fr)]">
        {/* Session stats + Clinical Mastery Index ring + preferred hint style */}
        <div className="space-y-3">
          <div className="flex items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
            <div className="relative inline-flex h-16 w-16 shrink-0 items-center justify-center">
              <svg
                role="img"
                viewBox="0 0 64 64"
                className="clinic-mastery-ring h-16 w-16 -rotate-90"
              >
                <title>{`Clinical Mastery Index: ${overallMastery}% (${overallMeta.label})`}</title>
                <circle
                  cx="32"
                  cy="32"
                  r={ringRadius}
                  fill="none"
                  strokeWidth="6"
                  className="clinic-mastery-track"
                />
                <circle
                  cx="32"
                  cy="32"
                  r={ringRadius}
                  fill="none"
                  strokeWidth="6"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringDashOffset}
                  className="clinic-mastery-fill"
                  data-level={overallMeta.key}
                />
              </svg>
              <span
                aria-hidden="true"
                className="pointer-events-none absolute font-mono text-sm font-bold text-[var(--ink-primary)]"
              >
                {overallMastery}%
              </span>
            </div>

            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                  Clinical Mastery Index
                </p>
                <span
                  className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${overallMeta.badgeClass}`}
                >
                  {overallMeta.label}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <p className="text-[10.5px] text-[var(--ink-muted)]">Sessions Completed</p>
                  <p className="font-mono text-base font-semibold leading-tight text-[var(--ink-primary)]">
                    {profile.sessionsCompleted}
                  </p>
                </div>
                <div>
                  <p className="text-[10.5px] text-[var(--ink-muted)]">First-Try Fix Rate</p>
                  <p className="font-mono text-base font-semibold leading-tight text-[var(--accent-strong)]">
                    {firstTryPct}%
                  </p>
                </div>
              </div>
            </div>
          </div>

          <fieldset className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-2.5">
            <legend className="px-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
              Preferred Hint Style
            </legend>
            <div className="mt-1 grid grid-cols-3 gap-1.5">
              {HINT_STYLE_OPTIONS.map((option) => {
                const active = profile.preferredHintStyle === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onHintStyleChange(option.value)}
                    className={`min-h-8 rounded-md border px-2 text-xs font-medium transition ${
                      active
                        ? 'border-[var(--accent-border)] bg-[var(--accent)] font-semibold text-[var(--accent-ink)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-panel)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {recentEntries.length > 0 ? (
            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                Recent Attempts
              </p>
              <ul className="flex flex-wrap gap-1.5">
                {recentEntries.map((entry, idx) => (
                  <li
                    key={`${entry.caseId}-${entry.timestamp}-${idx}`}
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10.5px] ${
                      entry.resolved
                        ? 'border-[var(--emerald-border)] bg-[var(--emerald-soft)] text-[var(--emerald-text)]'
                        : 'border-[var(--amber-border)] bg-[var(--amber-soft)] text-[var(--amber-text)]'
                    }`}
                  >
                    {entry.resolved ? (
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    ) : (
                      <XCircle className="h-3 w-3" aria-hidden="true" />
                    )}
                    <span className="max-w-[14ch] truncate">{entry.caseId}</span>
                    <span className="opacity-75">· {entry.hintsUsed}h</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>

        {/* 5-Category Mastery Progress Bars */}
        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {CORE_CLINICAL_CATEGORIES.map((category) => {
            const score = Math.round(profile.masteryByCategory[category] ?? 0);
            const meta = CATEGORY_META[category];
            const isRecurring = memoryContext.recurringCategories.includes(category);
            const isActiveCategory = activeCategory === category;
            const levelMeta = getMasteryLevelMeta(score);

            return (
              <div
                key={category}
                className={`flex flex-col justify-between gap-2 rounded-lg border p-3 transition-shadow ${
                  isActiveCategory
                    ? 'clinic-category-active bg-[var(--bg-panel)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="truncate text-xs font-semibold text-[var(--ink-primary)]">
                        {meta.shortLabel}
                      </p>
                      {isActiveCategory ? (
                        <span className="rounded border border-[var(--accent-border)] bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase text-[var(--accent-strong)]">
                          Active Case
                        </span>
                      ) : null}
                    </div>
                    <p className="truncate font-mono text-[10px] text-[var(--ink-muted)]">
                      {category}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono text-xs font-semibold text-[var(--ink-primary)]">
                    {score}%
                  </span>
                </div>

                <progress
                  className="clinic-progress"
                  data-tone={levelMeta.progressTone}
                  max={100}
                  value={score}
                  aria-label={`${meta.label} mastery score`}
                />

                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span
                    className={`w-fit rounded-full border px-2 py-0.5 text-[10px] font-semibold ${levelMeta.badgeClass}`}
                  >
                    {levelMeta.label}
                  </span>
                  {isRecurring ? (
                    <span className="w-fit rounded border border-[var(--amber-border)] bg-[var(--amber-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--amber-text)]">
                      Recurring focus
                    </span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Native <dialog> — Inspect Adaption Context */}
      <dialog
        ref={dialogRef}
        aria-labelledby={dialogTitleId}
        className="clinic-dialog"
        {...({ closedby: 'any' } as Record<string, string>)}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-5 py-4">
          <div className="min-w-0">
            <h1
              id={dialogTitleId}
              className="flex items-center gap-2 text-base font-semibold text-[var(--ink-primary)]"
            >
              <Sparkles className="h-4 w-4 shrink-0 text-[var(--accent-strong)]" aria-hidden="true" />
              Adaption Context Inspector
            </h1>
            <p className="mt-0.5 text-xs text-[var(--ink-muted)]">
              Transparent snapshot of the adaptive memory injected into every clinical request.
            </p>
          </div>
          <form method="dialog">
            <button
              type="submit"
              aria-label="Close Adaption Context dialog"
              className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2.5 text-xs font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--ink-primary)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
              <span className="ml-1 hidden sm:inline">Close</span>
            </button>
          </form>
        </div>

        {/* Scrollable body */}
        <div className="clinic-scroll flex-1 space-y-4 overflow-y-auto p-5">
          {/* Status grid */}
          <div className="grid gap-2.5 sm:grid-cols-3">
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                Inference Mode
              </p>
              <p
                className={`mt-1 inline-flex items-center gap-1.5 font-mono text-xs font-semibold ${
                  status.mode === 'adaption-live'
                    ? 'text-[var(--emerald-text)]'
                    : 'text-[var(--amber-text)]'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    status.mode === 'adaption-live' ? 'bg-[var(--emerald)]' : 'bg-[var(--amber)]'
                  }`}
                  aria-hidden="true"
                />
                {status.mode === 'adaption-live' ? 'adaption-live' : 'clinical-offline-fallback'}
              </p>
            </div>
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                Model / Stack
              </p>
              <p className="mt-1 flex items-center gap-1.5 truncate font-mono text-xs font-semibold text-[var(--ink-primary)]">
                <Cpu className="h-3.5 w-3.5 shrink-0 text-[var(--accent-strong)]" aria-hidden="true" />
                <span className="truncate">{status.model}</span>
              </p>
            </div>
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--ink-muted)]">
                Endpoint Host
              </p>
              <p className="mt-1 truncate font-mono text-xs font-semibold text-[var(--ink-primary)]">
                {status.baseUrlHost}
              </p>
            </div>
          </div>

          {/* Security callout */}
          <div className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--ink-secondary)]">
            <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-strong)]" aria-hidden="true" />
            <p>
              <code className="font-mono font-semibold text-[var(--ink-primary)]">
                ADAPTION_API_KEY
              </code>{' '}
              is server-only and never transmitted to the browser, serialized into client bundles, or
              logged in API responses (ADR-005).
            </p>
          </div>

          {/* Exact promptSummary */}
          <div>
            <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              Injected System Prompt Summary
            </h3>
            <blockquote className="rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] p-3 font-mono text-xs leading-relaxed text-[var(--ink-primary)]">
              {memoryContext.promptSummary}
            </blockquote>
          </div>

          {/* Full JSON payload */}
          <div>
            <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              AdaptionMemoryContext JSON
            </h3>
            <pre className="clinic-scroll max-h-56 overflow-auto rounded-lg border border-[var(--border-editor)] bg-[var(--bg-editor)] p-3 font-mono text-[11px] leading-relaxed text-slate-200">
              <code>{JSON.stringify(memoryContext, null, 2)}</code>
            </pre>
          </div>

          {/* Recent misconception history table */}
          <div>
            <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              Recent Misconception History ({profile.recentMisconceptions.length})
            </h3>
            {profile.recentMisconceptions.length > 0 ? (
              <div
                tabIndex={0}
                role="region"
                aria-labelledby={tableCaptionId}
                className="overflow-auto rounded-lg border border-[var(--border-subtle)]"
              >
                <table className="w-full border-collapse text-left text-xs">
                  <caption id={tableCaptionId} className="visually-hidden">
                    Recent misconception attempts recorded in local student profile
                  </caption>
                  <thead className="bg-[var(--bg-elevated)] text-[10.5px] uppercase tracking-wider text-[var(--ink-muted)]">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-semibold">Case</th>
                      <th scope="col" className="px-3 py-2 font-semibold">Category</th>
                      <th scope="col" className="px-3 py-2 font-semibold">Outcome</th>
                      <th scope="col" className="px-3 py-2 font-semibold">Hints</th>
                      <th scope="col" className="px-3 py-2 font-semibold">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)] bg-[var(--bg-panel)]">
                    {[...profile.recentMisconceptions].reverse().map((entry, idx) => (
                      <tr key={`${entry.caseId}-${entry.timestamp}-${idx}`}>
                        <th scope="row" className="px-3 py-2 font-mono text-[11px] font-medium text-[var(--ink-primary)]">
                          {entry.caseId}
                        </th>
                        <td className="px-3 py-2 font-mono text-[11px] text-[var(--ink-secondary)]">
                          {entry.category}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`inline-block rounded-full border px-2 py-0.5 text-[10.5px] font-semibold ${
                              entry.resolved
                                ? 'border-[var(--emerald-border)] bg-[var(--emerald-soft)] text-[var(--emerald-text)]'
                                : 'border-[var(--amber-border)] bg-[var(--amber-soft)] text-[var(--amber-text)]'
                            }`}
                          >
                            {entry.resolved ? 'Resolved' : 'Needs work'}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-mono text-[11px] text-[var(--ink-muted)]">
                          {entry.hintsUsed}/3
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-[var(--ink-muted)]">
                          {formatClockTime(entry.timestamp)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3 py-4 text-center text-xs text-[var(--ink-muted)]">
                Complete a verification attempt to populate your cross-session Adaption history.
              </p>
            )}
          </div>
        </div>
      </dialog>
    </aside>
  );
}
