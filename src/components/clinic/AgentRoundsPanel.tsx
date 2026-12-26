'use client';

import { useId } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Clock,
  FlaskConical,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Stethoscope,
  Terminal,
  XCircle,
} from 'lucide-react';
import {
  AgentId,
  ClinicStreamEvent,
  CounterexampleCase,
  InferenceMode,
  SandboxStatus,
  TestBenchOutput,
} from '@/lib/types/clinic';
import {
  AGENT_META,
  AGENT_ORDER,
  AgentNodeState,
  formatClinicalValue,
  formatClockTime,
} from './clinic-utils';

interface AgentRoundsPanelProps {
  agentStates: Record<AgentId, AgentNodeState>;
  events: ClinicStreamEvent[];
  testbench: TestBenchOutput | null;
  verifierCases: CounterexampleCase[] | null;
  retriesUsed: number;
  sessionError: string | null;
  isDiagnosing: boolean;
  inferenceMode: InferenceMode;
  onRetryRounds: () => void;
}

const AGENT_ICONS: Record<AgentId, React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>> = {
  triage: Stethoscope,
  testbench: FlaskConical,
  socratic: ShieldCheck,
  verifier: CheckCircle2,
};

const NODE_TONE_CLASSES: Record<AgentNodeState['status'], string> = {
  idle: 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--ink-muted)]',
  running: 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-strong)]',
  retrying: 'border-[var(--amber-border)] bg-[var(--amber-soft)] text-[var(--amber-text)]',
  complete: 'border-[var(--emerald-border)] bg-[var(--emerald-soft)] text-[var(--emerald-text)]',
  error: 'border-[var(--rose-border)] bg-[var(--rose-soft)] text-[var(--rose-text)]',
};

const STATUS_BADGE_CLASSES: Record<SandboxStatus, string> = {
  ok: 'border-[var(--emerald-border)] bg-[var(--emerald-soft)] text-[var(--emerald-text)]',
  timeout: 'border-[var(--rose-border)] bg-[var(--rose-soft)] text-[var(--rose-text)]',
  blocked: 'border-[var(--rose-border)] bg-[var(--rose-soft)] text-[var(--rose-text)]',
  syntax_error: 'border-[var(--amber-border)] bg-[var(--amber-soft)] text-[var(--amber-text)]',
  missing_function: 'border-[var(--amber-border)] bg-[var(--amber-soft)] text-[var(--amber-text)]',
  runtime_error: 'border-[var(--rose-border)] bg-[var(--rose-soft)] text-[var(--rose-text)]',
};

export function AgentRoundsPanel({
  agentStates,
  events,
  testbench,
  verifierCases,
  retriesUsed,
  sessionError,
  isDiagnosing,
  inferenceMode,
  onRetryRounds,
}: AgentRoundsPanelProps) {
  const tableCaptionId = useId();
  const isAnyRetrying = AGENT_ORDER.some((id) => agentStates[id].status === 'retrying');
  const hasRetryEvent =
    retriesUsed > 0 || isAnyRetrying || events.some((event) => event.type === 'agent_retry');

  const sessionCompleteEvent = events.find(
    (event): event is Extract<ClinicStreamEvent, { type: 'session_complete' }> =>
      event.type === 'session_complete'
  );
  const summedLatencyMs = AGENT_ORDER.reduce(
    (sum, id) => sum + (agentStates[id].latencyMs ?? 0),
    0
  );
  const displayTotalLatencyMs = sessionCompleteEvent
    ? Math.round(sessionCompleteEvent.totalLatencyMs)
    : Math.round(summedLatencyMs);
  const effectiveMode: InferenceMode = sessionCompleteEvent?.mode ?? inferenceMode;
  const hasTelemetry =
    events.length > 0 ||
    isDiagnosing ||
    AGENT_ORDER.some((id) => agentStates[id].status !== 'idle');

  const displayCases =
    verifierCases && verifierCases.length > 0 ? verifierCases : (testbench?.cases ?? []);
  const passedCaseCount = displayCases.filter((item) => item.passed).length;
  const retryCount = retriesUsed > 0 ? retriesUsed : hasRetryEvent ? 1 : 0;
  const tableTitle =
    verifierCases && verifierCases.length > 0
      ? 'Latest VerifierAgent Visible Results'
      : 'Sandbox Counterexample Traces';

  return (
    <section
      aria-labelledby="rounds-heading"
      className="clinic-panel flex min-w-0 flex-col overflow-hidden"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <Activity className="h-4 w-4 shrink-0 text-[var(--accent-strong)]" aria-hidden="true" />
          <h2 id="rounds-heading" className="truncate text-sm font-semibold text-[var(--ink-primary)]">
            Clinical Rounds Pipeline
          </h2>
        </div>
        {hasRetryEvent ? (
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--amber-border)] bg-[var(--amber-soft)] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--amber-text)]">
            <ArrowLeftRight className="h-3 w-3" aria-hidden="true" />
            <span>Retry Loop{retryCount > 0 ? ` (${retryCount})` : ''}</span>
          </span>
        ) : (
          <span className="shrink-0 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-0.5 font-mono text-[11px] text-[var(--ink-muted)]">
            SSE · 4 Agents
          </span>
        )}
      </div>

      {/* Live Session Telemetry Strip */}
      {hasTelemetry ? (
        <div
          aria-label="Live session telemetry"
          className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3.5 py-2 font-mono text-[10.5px]"
        >
          <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[var(--ink-secondary)]">
            <Clock className="h-3 w-3 text-[var(--accent-strong)]" aria-hidden="true" />
            <span>
              {sessionCompleteEvent ? '' : '~'}
              {displayTotalLatencyMs}ms
            </span>
          </span>

          <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-semibold ${
              effectiveMode === 'adaption-live'
                ? 'border-[var(--emerald-border)] bg-[var(--emerald-soft)] text-[var(--emerald-text)]'
                : 'border-[var(--amber-border)] bg-[var(--amber-soft)] text-[var(--amber-text)]'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                effectiveMode === 'adaption-live' ? 'bg-[var(--emerald)]' : 'bg-[var(--amber)]'
              }`}
              aria-hidden="true"
            />
            {effectiveMode === 'adaption-live' ? 'Adaption Live' : 'Clinical Offline Fallback'}
          </span>

          <span
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 ${
              retryCount > 0
                ? 'border-[var(--amber-border)] bg-[var(--amber-soft)] font-semibold text-[var(--amber-text)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--ink-muted)]'
            }`}
          >
            <ArrowLeftRight className="h-3 w-3" aria-hidden="true" />
            {retryCount} {retryCount === 1 ? 'retry' : 'retries'}
          </span>

          {displayCases.length > 0 ? (
            <span
              className={`ml-auto inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-semibold ${
                passedCaseCount === displayCases.length
                  ? 'border-[var(--emerald-border)] bg-[var(--emerald-soft)] text-[var(--emerald-text)]'
                  : 'border-[var(--rose-border)] bg-[var(--rose-soft)] text-[var(--rose-text)]'
              }`}
            >
              {passedCaseCount}/{displayCases.length} passed
            </span>
          ) : null}
        </div>
      ) : null}

      {/* 4-Agent Stepper Graph */}
      <div className="agent-circuit-container border-b border-[var(--border-subtle)] p-3.5">
        <ol
          aria-label="Multi-agent clinical pipeline"
          className="agent-circuit-list"
        >
          {AGENT_ORDER.map((agentId, index) => {
            const meta = AGENT_META[agentId];
            const state = agentStates[agentId];
            const Icon = AGENT_ICONS[agentId];
            const isActive = state.status === 'running' || state.status === 'retrying';
            const stageNum = String(index + 1).padStart(2, '0');

            return (
              <li
                key={agentId}
                className={`agent-circuit-item flex min-w-0 flex-col gap-1.5 rounded-lg border p-2.5 transition-colors ${NODE_TONE_CLASSES[state.status]}`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    {isActive ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                    ) : (
                      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden={true} />
                    )}
                    <span className="truncate text-xs font-semibold text-[var(--ink-primary)]">
                      <span className="mr-1 font-mono text-[10px] font-bold opacity-75">
                        {stageNum}
                      </span>
                      {meta.shortName}
                    </span>
                  </span>
                  {state.status === 'complete' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--emerald-text)]" aria-hidden="true" />
                  ) : state.status === 'error' ? (
                    <XCircle className="h-3.5 w-3.5 shrink-0 text-[var(--rose-text)]" aria-hidden="true" />
                  ) : state.status === 'retrying' ? (
                    <RefreshCw className="h-3.5 w-3.5 shrink-0 text-[var(--amber-text)]" aria-hidden="true" />
                  ) : state.status === 'running' ? (
                    <span className="clinic-pulse-dot h-2 w-2 shrink-0 rounded-full bg-[var(--accent-strong)]" aria-hidden="true" />
                  ) : null}
                </div>

                <p className="line-clamp-1 text-[10.5px] text-[var(--ink-muted)]">{meta.role}</p>

                <div className="mt-auto flex flex-wrap items-center justify-between gap-1 font-mono text-[10px]">
                  <span className="capitalize">
                    {state.status}
                    {state.attempt > 1 ? ` #${state.attempt}` : ''}
                  </span>
                  {state.latencyMs !== undefined ? (
                    <span className="text-[var(--ink-secondary)]">{Math.round(state.latencyMs)}ms</span>
                  ) : null}
                </div>
                {state.mode ? (
                  <span className="w-fit rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[9.5px] font-medium text-[var(--ink-secondary)]">
                    {state.mode === 'adaption-live' ? 'Live' : 'Fallback'}
                  </span>
                ) : null}

                {index < AGENT_ORDER.length - 1 ? (
                  <span className="agent-circuit-arrow" aria-hidden="true">
                    <ArrowRight className="h-3.5 w-3.5" />
                  </span>
                ) : null}
              </li>
            );
          })}
        </ol>

        {hasRetryEvent ? (
          <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-[var(--amber-border)] bg-[var(--amber-soft)] px-3 py-2 text-xs text-[var(--amber-text)]">
            <ArrowLeftRight className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <p>
              <strong className="font-semibold">⇄ Retry Loop triggered (TestBench ⇄ Triage):</strong>{' '}
              {testbench?.retryReason ??
                'Counterexample did not reproduce a failure initially, so execution evidence was handed back to TriageAgent.'}
            </p>
          </div>
        ) : null}
      </div>

      {/* Error banner (announced centrally via ClinicStudio's assertive live region) */}
      {sessionError ? (
        <div
          className="mx-3.5 mt-3 flex flex-wrap items-start justify-between gap-2 rounded-lg border border-[var(--rose-border)] bg-[var(--rose-soft)] p-3 text-xs text-[var(--rose-text)]"
        >
          <div className="flex min-w-0 items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <p className="font-semibold">Clinical rounds interrupted</p>
              <p className="mt-0.5 break-words">{sessionError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onRetryRounds}
            disabled={isDiagnosing}
            className="min-h-8 shrink-0 rounded-md border border-[var(--rose-border)] bg-[var(--bg-panel)] px-2.5 text-xs font-semibold text-[var(--rose-text)] hover:opacity-90"
          >
            Retry
          </button>
        </div>
      ) : null}

      {/* Sandbox Counterexample Table */}
      <div className="border-b border-[var(--border-subtle)] p-3.5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            <Terminal className="h-3.5 w-3.5 text-[var(--accent-strong)]" aria-hidden="true" />
            {tableTitle}
          </h3>
          {verifierCases && verifierCases.length > 0 ? (
            <span
              className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                passedCaseCount === displayCases.length
                  ? 'border-[var(--emerald-border)] bg-[var(--emerald-soft)] text-[var(--emerald-text)]'
                  : 'border-[var(--rose-border)] bg-[var(--rose-soft)] text-[var(--rose-text)]'
              }`}
            >
              {passedCaseCount === displayCases.length
                ? `${passedCaseCount}/${displayCases.length} visible passed`
                : `${displayCases.length - passedCaseCount} visible failed`}
            </span>
          ) : testbench ? (
            <span
              className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                testbench.reproducedFailure
                  ? 'border-[var(--amber-border)] bg-[var(--amber-soft)] text-[var(--amber-text)]'
                  : 'border-[var(--emerald-border)] bg-[var(--emerald-soft)] text-[var(--emerald-text)]'
              }`}
            >
              {testbench.reproducedFailure ? 'Failure reproduced' : 'No failure reproduced'}
            </span>
          ) : null}
        </div>

        {displayCases.length > 0 ? (
          <>
            <div
              tabIndex={0}
              role="region"
              aria-labelledby={tableCaptionId}
              className="table-wrapper clinic-scroll"
            >
              <table className="clinic-table">
                <caption id={tableCaptionId} className="visually-hidden">
                  {tableTitle}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Case</th>
                    <th scope="col">Input</th>
                    <th scope="col">Expected</th>
                    <th scope="col">Actual</th>
                    <th scope="col">Status</th>
                    <th scope="col">Time</th>
                    <th scope="col">Trace</th>
                  </tr>
                </thead>
                <tbody>
                  {displayCases.map((item, idx) => (
                    <tr key={`${item.label}-${idx}`}>
                      <th scope="row" className="min-w-[116px]">
                        <div className="flex flex-col gap-1">
                          <span className="flex items-center gap-1.5">
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${
                                item.passed ? 'bg-[var(--emerald)]' : 'bg-[var(--rose)]'
                              }`}
                              aria-hidden="true"
                            />
                            <span>{item.label}</span>
                          </span>
                          <span
                            className={`w-fit rounded border px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase leading-none ${
                              item.passed
                                ? 'border-[var(--emerald-border)] bg-[var(--emerald-soft)] text-[var(--emerald-text)]'
                                : 'border-[var(--rose-border)] bg-[var(--rose-soft)] text-[var(--rose-text)]'
                            }`}
                          >
                            {item.passed ? 'PASS' : 'FAIL'}
                          </span>
                        </div>
                      </th>
                      <td className="font-mono text-[11px] text-[var(--ink-secondary)]">
                        {formatClinicalValue(item.args, 42)}
                      </td>
                      <td>
                        <span className="inline-block rounded border border-[var(--emerald-border)] bg-[var(--emerald-soft)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--emerald-text)]">
                          {formatClinicalValue(item.expected, 36)}
                        </span>
                      </td>
                      <td>
                        <span
                          className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10.5px] ${
                            item.passed
                              ? 'border-[var(--emerald-border)] bg-[var(--emerald-soft)] text-[var(--emerald-text)]'
                              : item.status === 'syntax_error' || item.status === 'missing_function'
                                ? 'border-[var(--amber-border)] bg-[var(--amber-soft)] text-[var(--amber-text)]'
                                : 'border-[var(--rose-border)] bg-[var(--rose-soft)] text-[var(--rose-text)]'
                          }`}
                        >
                          {item.error ? item.error : formatClinicalValue(item.actual, 36)}
                        </span>
                      </td>
                      <td>
                        <span
                          className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium ${STATUS_BADGE_CLASSES[item.status]}`}
                        >
                          {item.status}
                        </span>
                      </td>
                      <td className="whitespace-nowrap font-mono text-[11px] text-[var(--ink-muted)]">
                        {item.durationMs.toFixed(1)}ms
                      </td>
                      <td className="font-mono text-[10.5px] text-[var(--ink-muted)]">
                        {item.trace.length > 0 ? (
                          <details>
                            <summary className="cursor-pointer font-sans text-[11px] font-medium text-[var(--accent-strong)]">
                              {item.trace.length} log{item.trace.length === 1 ? '' : 's'}
                            </summary>
                            <ul className="mt-1 space-y-0.5">
                              {item.trace.map((line, traceIdx) => (
                                <li key={traceIdx} className="break-words text-[10.5px]">
                                  {line}
                                </li>
                              ))}
                            </ul>
                          </details>
                        ) : (
                          <span>—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {testbench?.executionSummary ? (
              <p className="mt-2 text-[11px] leading-relaxed text-[var(--ink-muted)]">
                {testbench.executionSummary}
              </p>
            ) : null}
          </>
        ) : (
          <div className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3 py-5 text-center text-xs text-[var(--ink-muted)]">
            No sandbox execution yet. Click <strong className="text-[var(--ink-secondary)]">Run Clinical Rounds</strong> to execute isolated counterexamples (≤ 250ms timeout).
          </div>
        )}
      </div>

      {/* Live Event Stream & Handoff Inspector */}
      <div className="flex min-h-0 flex-1 flex-col p-3.5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            Live Agent Event Log
          </h3>
          <span className="font-mono text-[10.5px] text-[var(--ink-muted)]">
            {events.length} event{events.length === 1 ? '' : 's'}
          </span>
        </div>

        {events.length > 0 ? (
          <ol className="clinic-scroll max-h-[300px] flex-1 space-y-1.5 overflow-y-auto pr-1">
            {events.map((event, idx) => (
              <EventRow key={`${event.type}-${event.timestamp}-${idx}`} event={event} />
            ))}
          </ol>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-subtle)] px-4 py-8 text-center">
            <Activity className="mb-2 h-5 w-5 text-[var(--ink-muted)]" aria-hidden="true" />
            <p className="text-xs font-medium text-[var(--ink-secondary)]">
              Ready for clinical rounds
            </p>
            <p className="mt-1 max-w-[30ch] text-[11px] leading-relaxed text-[var(--ink-muted)]">
              Typed SSE events from Adaption memory, Triage, TestBench retries, Socratic guardrails,
              and Verifier will stream here live.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

function EventRow({ event }: { event: ClinicStreamEvent }) {
  const time = formatClockTime(event.timestamp);

  if (event.type === 'adaption_memory_loaded') {
    return (
      <li className="rounded-lg border border-[var(--sky-border)] bg-[var(--sky-soft)] px-2.5 py-2 text-[11px]">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="font-mono font-semibold text-[var(--sky-text)]">
            adaption_memory_loaded
          </span>
          <span className="font-mono text-[10px] text-[var(--ink-muted)]">{time}</span>
        </div>
        <p className="mt-0.5 text-[var(--ink-secondary)]">
          Loaded profile <code className="font-mono">{event.memoryContext.studentId}</code> ·{' '}
          {event.memoryContext.sessionsCompleted} session(s) ·{' '}
          <span className="font-mono">
            {event.mode === 'adaption-live' ? 'adaption-live' : 'clinical-offline-fallback'}
          </span>
        </p>
      </li>
    );
  }

  if (event.type === 'agent_start') {
    return (
      <li className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[11px]">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="flex items-center gap-1.5 font-mono text-[var(--ink-primary)]">
            <ChevronRight className="h-3 w-3 text-[var(--accent-strong)]" aria-hidden="true" />
            <strong>{AGENT_META[event.agent].name}</strong>
            <span className="text-[var(--ink-muted)]">#{event.attempt}</span>
          </span>
          <span className="font-mono text-[10px] text-[var(--ink-muted)]">{time}</span>
        </div>
        <p className="mt-0.5 pl-4 text-[var(--ink-secondary)]">{event.stepLabel}</p>
      </li>
    );
  }

  if (event.type === 'agent_handoff') {
    return (
      <li className="rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-2 text-[11px]">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="inline-flex items-center gap-1 font-mono font-semibold text-[var(--accent-strong)]">
            <span>{AGENT_META[event.from].shortName}</span>
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
            <span>{AGENT_META[event.to].shortName}</span>
            <span className="font-normal text-[var(--ink-muted)]">handoff</span>
          </span>
          <span className="font-mono text-[10px] text-[var(--ink-muted)]">{time}</span>
        </div>
        <p className="mt-0.5 text-[var(--ink-secondary)]">{event.summary}</p>
        {event.payloadPreview && Object.keys(event.payloadPreview).length > 0 ? (
          <details className="mt-1.5">
            <summary className="cursor-pointer font-mono text-[10px] font-medium text-[var(--accent-strong)]">
              Inspect handoff payload
            </summary>
            <pre className="clinic-scroll mt-1 max-h-36 overflow-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-editor)] p-2 font-mono text-[10px] leading-relaxed text-slate-200">
              <code>{JSON.stringify(event.payloadPreview, null, 2)}</code>
            </pre>
          </details>
        ) : null}
      </li>
    );
  }

  if (event.type === 'agent_retry') {
    return (
      <li className="rounded-lg border border-[var(--amber-border)] bg-[var(--amber-soft)] px-2.5 py-2 text-[11px]">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="inline-flex items-center gap-1 font-mono font-semibold text-[var(--amber-text)]">
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            <span>agent_retry</span>
            <span>
              ({AGENT_META[event.from].shortName} → {AGENT_META[event.to].shortName}, attempt #
              {event.attempt})
            </span>
          </span>
          <span className="font-mono text-[10px] text-[var(--ink-muted)]">{time}</span>
        </div>
        <p className="mt-0.5 text-[var(--ink-primary)]">{event.reason}</p>
      </li>
    );
  }

  if (event.type === 'agent_complete') {
    return (
      <li className="rounded-lg border border-[var(--emerald-border)] bg-[var(--emerald-soft)] px-2.5 py-1.5 text-[11px]">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-[var(--emerald-text)]">
            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
            <span>{AGENT_META[event.agent].name}</span>
            <span className="font-normal text-[var(--ink-muted)]">
              {Math.round(event.latencyMs)}ms
            </span>
          </span>
          <span className="font-mono text-[10px] text-[var(--ink-muted)]">{time}</span>
        </div>
        <p className="mt-0.5 text-[var(--ink-secondary)]">{event.summary}</p>
      </li>
    );
  }

  if (event.type === 'session_complete') {
    return (
      <li className="rounded-lg border border-[var(--emerald-border)] bg-[var(--bg-elevated)] px-2.5 py-2 text-[11px]">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="font-mono font-semibold text-[var(--emerald-text)]">
            session_complete · {Math.round(event.totalLatencyMs)}ms
          </span>
          <span className="font-mono text-[10px] text-[var(--ink-muted)]">{time}</span>
        </div>
        <p className="mt-0.5 text-[var(--ink-secondary)]">
          Model: <code className="font-mono">{event.model}</code> · Mode:{' '}
          <code className="font-mono">{event.mode}</code>
        </p>
      </li>
    );
  }

  return (
    <li className="rounded-lg border border-[var(--rose-border)] bg-[var(--rose-soft)] px-2.5 py-2 text-[11px]">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="inline-flex items-center gap-1 font-mono font-semibold text-[var(--rose-text)]">
          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
          session_error ({event.code})
        </span>
        <span className="font-mono text-[10px] text-[var(--ink-muted)]">{time}</span>
      </div>
      <p className="mt-0.5 text-[var(--rose-text)]">{event.message}</p>
    </li>
  );
}
