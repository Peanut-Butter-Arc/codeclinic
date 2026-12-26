'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Brain,
  CheckCircle2,
  Eye,
  Lock,
  MessageSquareQuote,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Unlock,
  XCircle,
} from 'lucide-react';
import {
  DiagramStep,
  SocraticOutput,
  TriageOutput,
  VerificationSessionResult,
} from '@/lib/types/clinic';
import { CATEGORY_META } from './clinic-utils';

interface SocraticMentorPanelProps {
  sessionKey: string;
  triage: TriageOutput | null;
  socratic: SocraticOutput | null;
  unlockedHintTier: 0 | 1 | 2 | 3;
  onUnlockHintTier: (tier: 1 | 2 | 3) => void;
  verificationResult: VerificationSessionResult | null;
  onNextCase?: () => void;
  nextCaseTitle?: string | null;
}

const TIER_LABELS: Record<1 | 2 | 3, { short: string; title: string; subtitle: string }> = {
  1: {
    short: 'Tier 1: Observe',
    title: 'Observation Prompt',
    subtitle: 'Notice what happens on the failing counterexample',
  },
  2: {
    short: 'Tier 2: Mental Model',
    title: 'Mental Model Contrast',
    subtitle: 'Repair the underlying misconception invariant',
  },
  3: {
    short: 'Tier 3: Scaffold',
    title: 'Constrained Micro-Scaffold',
    subtitle: 'Fill the remaining structural blanks yourself',
  },
};

const DIAGRAM_KIND_STYLES: Record<
  DiagramStep['kind'],
  { badge: string; card: string; nodeActive: string; glow: string; label: string; stateBorder: string }
> = {
  bug: {
    badge: 'border-[var(--rose-border)] bg-[var(--rose-soft)] text-[var(--rose-text)]',
    card: 'border-[var(--rose-border)] bg-[var(--rose-soft)]',
    nodeActive: 'border-[var(--amber-border)] bg-[var(--amber)] text-[var(--bg-editor)]',
    glow: 'stepper-node-glow-bug',
    label: 'Broken Model',
    stateBorder: 'border-[var(--rose-border)]',
  },
  fix: {
    badge: 'border-[var(--emerald-border)] bg-[var(--emerald-soft)] text-[var(--emerald-text)]',
    card: 'border-[var(--emerald-border)] bg-[var(--emerald-soft)]',
    nodeActive: 'border-[var(--emerald-border)] bg-[var(--emerald)] text-[var(--bg-editor)]',
    glow: 'stepper-node-glow-fix',
    label: 'Repaired Model',
    stateBorder: 'border-[var(--emerald-border)]',
  },
  neutral: {
    badge: 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-strong)]',
    card: 'border-[var(--accent-border)] bg-[var(--accent-soft)]',
    nodeActive: 'border-[var(--accent-border)] bg-[var(--accent)] text-[var(--accent-ink)]',
    glow: 'stepper-node-glow-neutral',
    label: 'Invariant',
    stateBorder: 'border-[var(--accent-border)]',
  },
};

export function SocraticMentorPanel({
  sessionKey,
  triage,
  socratic,
  unlockedHintTier,
  onUnlockHintTier,
  verificationResult,
  onNextCase,
  nextCaseTitle,
}: SocraticMentorPanelProps) {
  const baseId = useId();
  const [selectedTier, setSelectedTier] = useState<1 | 2 | 3>(1);
  const [activeStepIndex, setActiveStepIndex] = useState(0);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    setSelectedTier(1);
    setActiveStepIndex(0);
  }, [sessionKey]);

  const diagramSteps = socratic?.diagramSteps ?? [];
  const safeStepIndex = Math.min(activeStepIndex, Math.max(0, diagramSteps.length - 1));
  const currentStep = diagramSteps[safeStepIndex];

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const tiers: Array<1 | 2 | 3> = [1, 2, 3];
    let nextIndex = index;

    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % tiers.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + tiers.length) % tiers.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = tiers.length - 1;
    } else {
      return;
    }

    event.preventDefault();
    const targetTier = tiers[nextIndex];
    setSelectedTier(targetTier);
    const button = tabRefs.current[nextIndex];
    button?.focus();
    button?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  const verifier = verificationResult?.verifier ?? null;
  const showModelContrast = Boolean(
    triage && (unlockedHintTier >= 2 || verifier?.allPassed)
  );
  const categoryMeta = triage ? CATEGORY_META[triage.category] : null;
  const confidencePct = triage ? Math.round(triage.confidence * 100) : 0;

  return (
    <section
      aria-labelledby="mentor-heading"
      className="clinic-panel flex min-w-0 flex-col overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <Brain className="h-4 w-4 shrink-0 text-[var(--accent-strong)]" aria-hidden="true" />
          <h2 id="mentor-heading" className="truncate text-sm font-semibold text-[var(--ink-primary)]">
            Socratic Mentor & Verification
          </h2>
        </div>
        {socratic ? (
          <span className="shrink-0 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-0.5 font-mono text-[10.5px] font-medium text-[var(--ink-secondary)]">
            Hints: {unlockedHintTier}/3
          </span>
        ) : (
          <span className="shrink-0 rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--accent-strong)]">
            ADR-001
          </span>
        )}
      </div>

      <div className="clinic-scroll flex flex-1 flex-col gap-4 overflow-y-auto p-4">
        {/* Verification report card (appears immediately on Verify My Fix) */}
        {verifier && verificationResult ? (
          <div
            aria-label="Verification report"
            className={`rounded-xl border p-4 shadow-sm ${
              verifier.hardcodingDetected
                ? 'border-[var(--rose-border)] bg-[var(--rose-soft)]'
                : verifier.allPassed
                  ? 'border-[var(--emerald-border)] bg-[var(--emerald-soft)]'
                  : 'border-[var(--amber-border)] bg-[var(--amber-soft)]'
            }`}
          >
            {verifier.hardcodingDetected ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <ShieldAlert
                      className="mt-0.5 h-5 w-5 shrink-0 text-[var(--rose-text)]"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="font-mono text-[10.5px] font-bold uppercase tracking-wider text-[var(--rose-text)]">
                        Forensic Anti-Hardcoding Alert
                      </p>
                      <h3 className="text-sm font-bold text-[var(--ink-primary)]">
                        Hardcoding Intercepted — Generalization Failed
                      </h3>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full border border-[var(--rose-border)] bg-[var(--bg-panel)] px-2.5 py-1 font-mono text-[11px] font-bold text-[var(--rose-text)]">
                    Mastery Credit: {verifier.masteryDelta.delta >= 0 ? `+${verifier.masteryDelta.delta}` : verifier.masteryDelta.delta} (Withheld)
                  </span>
                </div>

                <div className="flex flex-wrap gap-2 font-mono text-[11px]">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--amber-border)] bg-[var(--bg-panel)] px-2.5 py-1 font-semibold text-[var(--amber-text)]">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Visible {verifier.visiblePassed}/{verifier.visibleTotal} Passed
                  </span>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--rose-border)] bg-[var(--bg-panel)] px-2.5 py-1 font-bold text-[var(--rose-text)]">
                    <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    Hidden {verifier.hiddenTotal - verifier.hiddenPassed}/{verifier.hiddenTotal} Failed
                  </span>
                </div>

                <p className="rounded-lg border border-[var(--rose-border)] bg-[var(--bg-panel)] px-3 py-2 text-xs font-medium leading-relaxed text-[var(--rose-text)]">
                  Your code matched visible counterexamples but failed hidden generalization edge
                  cases. Adaption withheld mastery credit until the root logic generalizes.
                </p>
              </div>
            ) : verifier.allPassed ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <CheckCircle2
                      className="mt-0.5 h-5 w-5 shrink-0 text-[var(--emerald-text)]"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="font-mono text-[10.5px] font-bold uppercase tracking-wider text-[var(--emerald-text)]">
                        Clinical Clearance
                      </p>
                      <h3 className="text-sm font-bold text-[var(--ink-primary)]">
                        Mental Model Verified ✓
                      </h3>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full border border-[var(--emerald-border)] bg-[var(--bg-panel)] px-2.5 py-1 font-mono text-xs font-bold text-[var(--emerald-text)]">
                    <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {verifier.masteryDelta.delta >= 0
                        ? `+${verifier.masteryDelta.delta}`
                        : verifier.masteryDelta.delta}{' '}
                      Mastery
                    </span>
                    <span className="font-normal text-[var(--ink-muted)]">
                      ({verifier.masteryDelta.previousScore}→{verifier.masteryDelta.newScore})
                    </span>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                  <span className="inline-flex items-center gap-1 rounded-full border border-[var(--emerald-border)] bg-[var(--bg-panel)] px-2.5 py-1 font-semibold text-[var(--emerald-text)]">
                    Visible {verifier.visiblePassed}/{verifier.visibleTotal} Passed
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-[var(--emerald-border)] bg-[var(--bg-panel)] px-2.5 py-1 font-semibold text-[var(--emerald-text)]">
                    Hidden {verifier.hiddenPassed}/{verifier.hiddenTotal} Passed
                  </span>
                </div>

                {onNextCase ? (
                  <button
                    type="button"
                    onClick={onNextCase}
                    className="inline-flex min-h-9 w-full items-center justify-center gap-2 rounded-lg bg-[var(--emerald-text)] px-3.5 text-xs font-bold text-[var(--bg-panel)] shadow-sm transition hover:opacity-92 sm:w-auto"
                  >
                    <span>
                      Next Clinical Case{nextCaseTitle ? `: ${nextCaseTitle}` : ''}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <XCircle className="h-4 w-4 shrink-0 text-[var(--amber-text)]" aria-hidden="true" />
                    <h3 className="text-sm font-semibold text-[var(--ink-primary)]">
                      Keep Debugging — Some Tests Fail
                    </h3>
                  </div>
                  <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2.5 py-0.5 font-mono text-xs font-semibold text-[var(--ink-primary)]">
                    <TrendingUp className="h-3.5 w-3.5 text-[var(--accent-strong)]" aria-hidden="true" />
                    <span>
                      {verifier.masteryDelta.delta > 0
                        ? `+${verifier.masteryDelta.delta} pts`
                        : `${verifier.masteryDelta.delta} pts`}
                    </span>
                    <span className="font-normal text-[var(--ink-muted)]">
                      ({verifier.masteryDelta.previousScore}→{verifier.masteryDelta.newScore})
                    </span>
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-2">
                    <p className="text-[10.5px] font-medium uppercase tracking-wide text-[var(--ink-muted)]">
                      Visible Tests
                    </p>
                    <p className="mt-0.5 font-mono text-base font-semibold text-[var(--ink-primary)]">
                      {verifier.visiblePassed}/{verifier.visibleTotal}
                    </p>
                  </div>
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-2">
                    <p className="text-[10.5px] font-medium uppercase tracking-wide text-[var(--ink-muted)]">
                      Hidden Generalization
                    </p>
                    <p className="mt-0.5 font-mono text-base font-semibold text-[var(--ink-primary)]">
                      {verifier.hiddenPassed}/{verifier.hiddenTotal}
                    </p>
                  </div>
                </div>
              </div>
            )}

            <p className="mt-2.5 text-xs leading-relaxed text-[var(--ink-primary)]">
              {verifier.feedback}
            </p>
            <p className="mt-1 text-[11px] text-[var(--ink-secondary)]">
              {verifier.masteryDelta.reason}
            </p>

            {verifier.hiddenResults.length > 0 ? (
              <details className="mt-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1.5 text-[11px]">
                <summary className="cursor-pointer font-medium text-[var(--ink-secondary)]">
                  Hidden test check status ({verifier.hiddenPassed}/{verifier.hiddenTotal} passed)
                </summary>
                <ul className="mt-1.5 space-y-1">
                  {verifier.hiddenResults.map((result, idx) => (
                    <li
                      key={`${result.label}-${idx}`}
                      className="flex items-center justify-between gap-2 font-mono text-[10.5px]"
                    >
                      <span className="truncate text-[var(--ink-secondary)]">{result.label}</span>
                      <span
                        className={
                          result.passed
                            ? 'shrink-0 text-[var(--emerald-text)]'
                            : 'shrink-0 text-[var(--rose-text)]'
                        }
                      >
                        {result.passed ? 'PASS' : `FAIL (${result.status})`} ·{' '}
                        {result.durationMs.toFixed(1)}ms
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </div>
        ) : null}

        {/* Empty state before diagnosis */}
        {!triage || !socratic ? (
          <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] p-6 text-center">
            <Sparkles className="mb-2.5 h-6 w-6 text-[var(--accent-strong)]" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-[var(--ink-primary)]">
              Socratic Coaching Awaits Diagnosis
            </h3>
            <p className="mt-1.5 max-w-[34ch] text-xs leading-relaxed text-[var(--ink-muted)]">
              Instead of handing out copy-paste fixes, CodeClinic guides you through a 3-tier
              learning ladder guarded by deterministic leak protection (ADR-001).
            </p>
            <ol className="mt-4 w-full max-w-[260px] space-y-1.5 text-left text-[11px] text-[var(--ink-secondary)]">
              <li className="flex items-center gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1.5">
                <Eye className="h-3.5 w-3.5 shrink-0 text-[var(--accent-strong)]" aria-hidden="true" />
                <span>Tier 1: Observe failing behavior</span>
              </li>
              <li className="flex items-center gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1.5">
                <Brain className="h-3.5 w-3.5 shrink-0 text-[var(--amber-text)]" aria-hidden="true" />
                <span>Tier 2: Repair mental model</span>
              </li>
              <li className="flex items-center gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-1.5">
                <Unlock className="h-3.5 w-3.5 shrink-0 text-[var(--emerald-text)]" aria-hidden="true" />
                <span>Tier 3: Constrained scaffold</span>
              </li>
            </ol>
          </div>
        ) : (
          <>
            {/* Triage Diagnosis Summary */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="rounded-full border border-[var(--amber-border)] bg-[var(--amber-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--amber-text)]">
                  {categoryMeta?.label ?? triage.category}
                </span>
                <span className="font-mono text-[11px] text-[var(--ink-muted)]">
                  Confidence {confidencePct}%
                </span>
              </div>
              <progress
                className="clinic-progress mt-2"
                data-tone="amber"
                max={100}
                value={confidencePct}
                aria-label="Diagnosis confidence percentage"
              />
              <p className="mt-2 text-xs leading-relaxed text-[var(--ink-secondary)]">
                {triage.diagnosisSummary}
              </p>
              {triage.astSignals.length > 0 ? (
                <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Detected code signals">
                  {triage.astSignals.slice(0, 5).map((signal, idx) => (
                    <li
                      key={idx}
                      className="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--ink-muted)]"
                    >
                      {signal}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            {/* ADR-001 Guardrail Status */}
            <div
              className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                socratic.forbiddenLeakDetected
                  ? 'border-[var(--amber-border)] bg-[var(--amber-soft)] text-[var(--amber-text)]'
                  : 'border-[var(--emerald-border)] bg-[var(--emerald-soft)] text-[var(--emerald-text)]'
              }`}
            >
              {socratic.forbiddenLeakDetected ? (
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <div>
                <p className="font-semibold">
                  {socratic.forbiddenLeakDetected
                    ? 'ADR-001 Guardrail Intercepted & Sanitized a Solution Leak'
                    : 'ADR-001 Guardrail Active — Zero Solution Leaks'}
                </p>
                <p className="mt-0.5 text-[11px] opacity-90">
                  {socratic.forbiddenLeakDetected
                    ? 'A draft response included a full solution pattern and was deterministically scrubbed before display.'
                    : 'Hints stay strictly Socratic; no copy-paste solution code is exposed on Tier 1 or Tier 2.'}
                </p>
              </div>
            </div>

            {/* Opening Socratic Question */}
            <div className="rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] p-3.5">
              <div className="flex items-start gap-2">
                <MessageSquareQuote
                  className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-strong)]"
                  aria-hidden="true"
                />
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--accent-strong)]">
                    Opening Question
                  </p>
                  <p className="mt-1 text-sm font-medium leading-snug text-[var(--ink-primary)]">
                    {socratic.openingQuestion}
                  </p>
                </div>
              </div>
            </div>

            {/* Progressive 3-Tier Accessible Tabs */}
            <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-panel)]">
              <div
                role="tablist"
                aria-label="Socratic hint ladder"
                className="clinic-tablist border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)]"
              >
                {socratic.tiers.map((tier, index) => {
                  const isSelected = selectedTier === tier.level;
                  const isUnlocked = unlockedHintTier >= tier.level;
                  const tabId = `${baseId}-tier-tab-${tier.level}`;

                  return (
                    <button
                      key={tier.level}
                      ref={(element) => {
                        tabRefs.current[index] = element;
                      }}
                      id={tabId}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      tabIndex={isSelected ? 0 : -1}
                      onClick={() => setSelectedTier(tier.level)}
                      onKeyDown={(event) => handleTabKeyDown(event, index)}
                      className="clinic-tab inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-2 text-xs font-semibold"
                    >
                      {isUnlocked ? (
                        <Unlock className="h-3 w-3 shrink-0" aria-hidden="true" />
                      ) : (
                        <Lock className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
                      )}
                      <span>{TIER_LABELS[tier.level].short}</span>
                    </button>
                  );
                })}
              </div>

              {socratic.tiers.map((tier) => {
                const isSelected = selectedTier === tier.level;
                const isUnlocked = unlockedHintTier >= tier.level;
                const tabId = `${baseId}-tier-tab-${tier.level}`;

                return (
                  <div
                    key={tier.level}
                    role="tabpanel"
                    aria-labelledby={tabId}
                    hidden={!isSelected}
                    tabIndex={isSelected ? 0 : undefined}
                  >
                    <div className="space-y-3 p-3.5">
                      {!isUnlocked ? (
                        <div className="flex flex-col items-start gap-2.5 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] p-3.5">
                          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink-primary)]">
                            <Lock className="h-3.5 w-3.5 text-[var(--amber-text)]" aria-hidden="true" />
                            <span>{TIER_LABELS[tier.level].title} is locked</span>
                          </div>
                          <p className="text-xs leading-relaxed text-[var(--ink-muted)]">
                            {TIER_LABELS[tier.level].subtitle}. Unlocking this tier updates your
                            hint count to <strong>{tier.level}/3</strong> for mastery scoring.
                          </p>
                          <button
                            type="button"
                            onClick={() => onUnlockHintTier(tier.level)}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3 text-xs font-semibold text-[var(--accent-strong)] hover:opacity-90"
                          >
                            <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Unlock Tier {tier.level}</span>
                          </button>
                        </div>
                      ) : (
                        <>
                          <div>
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--accent-strong)]">
                              {tier.label}
                            </p>
                            <p className="mt-1 text-xs leading-relaxed text-[var(--ink-primary)]">
                              {tier.prompt}
                            </p>
                          </div>

                          {tier.codeSnippet ? (
                            <pre className="clinic-scroll overflow-x-auto rounded-lg border border-[var(--border-editor)] bg-[var(--bg-editor)] p-3 font-mono text-[11.5px] leading-relaxed text-slate-200">
                              <code>{tier.codeSnippet}</code>
                            </pre>
                          ) : null}

                          {tier.level === 2 && showModelContrast ? (
                            <div className="grid gap-2 sm:grid-cols-2">
                              <div className="rounded-lg border border-[var(--amber-border)] bg-[var(--amber-soft)] p-2.5">
                                <p className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--amber-text)]">
                                  Current Broken Model
                                </p>
                                <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--ink-primary)]">
                                  {triage.brokenMentalModel}
                                </p>
                              </div>
                              <div className="rounded-lg border border-[var(--emerald-border)] bg-[var(--emerald-soft)] p-2.5">
                                <p className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--emerald-text)]">
                                  Target Mental Model
                                </p>
                                <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--ink-primary)]">
                                  {triage.correctMentalModel}
                                </p>
                              </div>
                            </div>
                          ) : null}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Interactive Visual Mental-Model Step Diagram (Connected State-Machine Stepper) */}
            {diagramSteps.length > 0 && currentStep ? (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
                    Interactive Mental-Model Trace
                  </h3>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setActiveStepIndex((prev) => Math.max(0, prev - 1))}
                      disabled={safeStepIndex === 0}
                      aria-label="Previous trace step"
                      className="inline-flex min-h-8 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2 text-[11px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Prev</span>
                    </button>
                    <span className="px-1 font-mono text-[11px] font-semibold text-[var(--ink-secondary)]">
                      {safeStepIndex + 1}/{diagramSteps.length}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setActiveStepIndex((prev) => Math.min(diagramSteps.length - 1, prev + 1))
                      }
                      disabled={safeStepIndex >= diagramSteps.length - 1}
                      aria-label="Next trace step"
                      className="inline-flex min-h-8 items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2 text-[11px] font-medium text-[var(--ink-secondary)] hover:bg-[var(--bg-elevated)] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <span>Next</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Connected horizontal progress nodes */}
                <ol
                  className="mt-3.5 flex items-center justify-between"
                  aria-label="Mental-model state transitions"
                >
                  {diagramSteps.map((step, index) => {
                    const isCurrent = index === safeStepIndex;
                    const isCompleted = index < safeStepIndex;
                    const kindStyle = DIAGRAM_KIND_STYLES[step.kind];
                    return (
                      <li
                        key={`${step.step}-${index}`}
                        className={`flex items-center ${index < diagramSteps.length - 1 ? 'flex-1' : ''}`}
                      >
                        <button
                          type="button"
                          onClick={() => setActiveStepIndex(index)}
                          aria-current={isCurrent ? 'step' : undefined}
                          aria-label={`Step ${step.step}: ${step.title} (${kindStyle.label})`}
                          className={`relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 font-mono text-xs font-bold transition ${
                            isCurrent
                              ? `${kindStyle.nodeActive} ${kindStyle.glow}`
                              : isCompleted
                                ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-strong)]'
                                : 'border-[var(--border-strong)] bg-[var(--bg-panel)] text-[var(--ink-muted)] hover:border-[var(--accent-border)] hover:text-[var(--ink-primary)]'
                          }`}
                        >
                          {step.step}
                        </button>
                        {index < diagramSteps.length - 1 ? (
                          <span
                            aria-hidden="true"
                            className={`h-[2px] flex-1 transition-colors ${
                              isCompleted ? 'bg-[var(--accent)]' : 'bg-[var(--border-strong)]'
                            }`}
                          />
                        ) : null}
                      </li>
                    );
                  })}
                </ol>

                {/* Active step detail card */}
                <div
                  className={`mt-3 rounded-lg border p-3.5 ${DIAGRAM_KIND_STYLES[currentStep.kind].card}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {currentStep.kind === 'bug' ? (
                        <AlertTriangle className="h-3.5 w-3.5 text-[var(--rose-text)]" aria-hidden="true" />
                      ) : currentStep.kind === 'fix' ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-[var(--emerald-text)]" aria-hidden="true" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5 text-[var(--accent-strong)]" aria-hidden="true" />
                      )}
                      <h4 className="text-xs font-semibold text-[var(--ink-primary)]">
                        Step {currentStep.step}: {currentStep.title}
                      </h4>
                    </div>
                    <span
                      className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wide ${DIAGRAM_KIND_STYLES[currentStep.kind].badge}`}
                    >
                      {DIAGRAM_KIND_STYLES[currentStep.kind].label}
                    </span>
                  </div>

                  <div
                    className={`mt-2.5 rounded-md border bg-[var(--bg-editor)] px-3 py-2 font-mono text-[11.5px] leading-relaxed text-slate-100 ${DIAGRAM_KIND_STYLES[currentStep.kind].stateBorder}`}
                  >
                    <span className="mr-1.5 select-none text-slate-400" aria-hidden="true">
                      state&gt;
                    </span>
                    <code>{currentStep.stateLabel}</code>
                  </div>
                  <p className="mt-2.5 text-xs leading-relaxed text-[var(--ink-primary)]">
                    {currentStep.explanation}
                  </p>
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
