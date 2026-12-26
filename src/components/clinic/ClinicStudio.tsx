'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Code2,
  Database,
  Eye,
  Loader2,
  Moon,
  Play,
  ShieldCheck,
  Sparkles,
  Stethoscope,
  Sun,
  Workflow,
} from 'lucide-react';
import {
  buildAdaptionMemoryContext,
  createInitialProfile,
} from '@/lib/adaption/memory';
import {
  AdaptionStatus,
  AgentId,
  ClinicStreamEvent,
  ClinicStreamEventSchema,
  DiagnosisSessionResult,
  HintStyle,
  PublicClinicalCase,
  SocraticOutputSchema,
  StudentMemoryProfile,
  StudentMemoryProfileSchema,
  TestBenchOutputSchema,
  TestCaseSpec,
  TriageOutputSchema,
  VerificationSessionResult,
  VerificationSessionResultSchema,
} from '@/lib/types/clinic';
import { AdaptionMemoryPanel } from './AdaptionMemoryPanel';
import { AgentRoundsPanel } from './AgentRoundsPanel';
import {
  AGENT_META,
  AgentNodeState,
  CUSTOM_CASE_ID,
  DEFAULT_CUSTOM_CODE,
  DEFAULT_CUSTOM_DESCRIPTION,
  DEFAULT_CUSTOM_FUNCTION,
  PROFILE_STORAGE_KEY,
  createInitialAgentStates,
} from './clinic-utils';
import { CodeWorkbench } from './CodeWorkbench';
import { SocraticMentorPanel } from './SocraticMentorPanel';

interface ClinicStudioProps {
  cases: PublicClinicalCase[];
  initialStatus: AdaptionStatus;
}

const COLOR_SCHEME_STORAGE_KEY = 'color-scheme';

function parseSseFrames(rawBuffer: string): {
  events: string[];
  remainder: string;
} {
  // Hold back a trailing lone \r so a \r\n pair split across chunks stays intact
  let working = rawBuffer;
  let heldCr = '';
  if (working.endsWith('\r')) {
    heldCr = '\r';
    working = working.slice(0, -1);
  }

  const normalized = working.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split('\n\n');
  const remainder = `${blocks.pop() ?? ''}${heldCr}`;
  const events: string[] = [];

  for (const block of blocks) {
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('data:')) {
        const afterColon = line.slice(5);
        dataLines.push(afterColon.startsWith(' ') ? afterColon.slice(1) : afterColon);
      }
    }
    if (dataLines.length > 0) {
      events.push(dataLines.join('\n'));
    }
  }

  return { events, remainder };
}

function getAnnouncementForEvent(event: ClinicStreamEvent): string | null {
  switch (event.type) {
    case 'adaption_memory_loaded':
      return `Adaption memory loaded in ${event.mode === 'adaption-live' ? 'live' : 'offline fallback'} mode.`;
    case 'agent_start':
      return `${AGENT_META[event.agent].name} started: ${event.stepLabel}`;
    case 'agent_retry':
      return `Retry handoff from ${AGENT_META[event.from].shortName} to ${AGENT_META[event.to].shortName}. ${event.reason}`;
    case 'agent_handoff':
      return `${AGENT_META[event.from].shortName} handed off to ${AGENT_META[event.to].shortName}.`;
    case 'agent_complete':
      return `${AGENT_META[event.agent].name} completed in ${Math.round(event.latencyMs)} milliseconds.`;
    case 'session_complete':
      return 'Clinical rounds complete. Socratic mentor ladder is ready.';
    default:
      return null;
  }
}

export function ClinicStudio({ cases, initialStatus }: ClinicStudioProps) {
  const firstCase = cases[0] ?? null;
  const caseTabBaseId = useId();
  const caseTabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const diagnoseAbortRef = useRef<AbortController | null>(null);
  const verifyAbortRef = useRef<AbortController | null>(null);

  const [activeCaseId, setActiveCaseId] = useState<string>(firstCase?.id ?? CUSTOM_CASE_ID);
  const [code, setCode] = useState<string>(firstCase?.buggyCode ?? DEFAULT_CUSTOM_CODE);
  const [customFunctionName, setCustomFunctionName] = useState<string>(DEFAULT_CUSTOM_FUNCTION);
  const [customDescription, setCustomDescription] = useState<string>(DEFAULT_CUSTOM_DESCRIPTION);
  const [customTests, setCustomTests] = useState<TestCaseSpec[]>([]);

  const [profile, setProfile] = useState<StudentMemoryProfile>(() => createInitialProfile());
  const [status, setStatus] = useState<AdaptionStatus>(initialStatus);

  const [agentStates, setAgentStates] = useState<Record<AgentId, AgentNodeState>>(() =>
    createInitialAgentStates()
  );
  const [events, setEvents] = useState<ClinicStreamEvent[]>([]);
  const [diagnosis, setDiagnosis] = useState<DiagnosisSessionResult | null>(null);
  const [liveTriage, setLiveTriage] = useState<DiagnosisSessionResult['triage'] | null>(null);
  const [liveTestbench, setLiveTestbench] = useState<DiagnosisSessionResult['testbench'] | null>(
    null
  );
  const [liveSocratic, setLiveSocratic] = useState<DiagnosisSessionResult['socratic'] | null>(null);
  const [retriesUsed, setRetriesUsed] = useState<number>(0);

  const [unlockedHintTier, setUnlockedHintTier] = useState<0 | 1 | 2 | 3>(0);
  const [runCounter, setRunCounter] = useState<number>(0);
  const [verificationResult, setVerificationResult] = useState<VerificationSessionResult | null>(
    null
  );
  const [sessionError, setSessionError] = useState<string | null>(null);

  const [isDiagnosing, setIsDiagnosing] = useState<boolean>(false);
  const [isVerifying, setIsVerifying] = useState<boolean>(false);

  const [politeAnnouncement, setPoliteAnnouncement] = useState<string>('');
  const [assertiveAnnouncement, setAssertiveAnnouncement] = useState<string>('');
  const [dialogOpenSignal, setDialogOpenSignal] = useState<number>(0);
  const [showOverview, setShowOverview] = useState<boolean>(true);
  const overviewContentId = useId();

  const isCustomCase = activeCaseId === CUSTOM_CASE_ID;
  const activeCase = isCustomCase ? null : (cases.find((item) => item.id === activeCaseId) ?? null);
  const activeFunctionName = isCustomCase
    ? customFunctionName
    : (activeCase?.functionName ?? DEFAULT_CUSTOM_FUNCTION);

  const effectiveTriage = diagnosis?.triage ?? liveTriage;
  const effectiveTestbench = diagnosis?.testbench ?? liveTestbench;
  const effectiveSocratic = diagnosis?.socratic ?? liveSocratic;
  const activeCategory = effectiveTriage?.category ?? activeCase?.category;

  // Memoized derived context to avoid Zod parsing on every editor keystroke
  const memoryContext = useMemo(
    () => buildAdaptionMemoryContext(profile, activeCategory),
    [profile, activeCategory]
  );

  // Hydrate persisted profile once on client mount
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(PROFILE_STORAGE_KEY);
      if (!raw) return;
      const parsedJson: unknown = JSON.parse(raw);
      const validated = StudentMemoryProfileSchema.safeParse(parsedJson);
      if (validated.success) {
        setProfile(validated.data);
      }
    } catch {
      // Ignore corrupt or unavailable localStorage; fall back to clean initial profile
    }
  }, []);

  // Sync color-scheme <meta> across browser tabs
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== COLOR_SCHEME_STORAGE_KEY) return;
      const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
      if (!meta) return;
      meta.content =
        event.newValue === 'light' || event.newValue === 'dark' ? event.newValue : 'light dark';
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  // Cleanup any active fetch streams on unmount
  useEffect(() => {
    return () => {
      diagnoseAbortRef.current?.abort();
      verifyAbortRef.current?.abort();
    };
  }, []);

  const persistProfile = useCallback((nextProfile: StudentMemoryProfile) => {
    setProfile(nextProfile);
    try {
      window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(nextProfile));
    } catch {
      // Safe no-op when storage quota or privacy mode blocks writes
    }
  }, []);

  const abortActiveRequests = useCallback(() => {
    diagnoseAbortRef.current?.abort();
    diagnoseAbortRef.current = null;
    verifyAbortRef.current?.abort();
    verifyAbortRef.current = null;
    setIsDiagnosing(false);
    setIsVerifying(false);
  }, []);

  const clearSessionState = useCallback(() => {
    setAgentStates(createInitialAgentStates());
    setEvents([]);
    setDiagnosis(null);
    setLiveTriage(null);
    setLiveTestbench(null);
    setLiveSocratic(null);
    setRetriesUsed(0);
    setUnlockedHintTier(0);
    setVerificationResult(null);
    setSessionError(null);
    setIsDiagnosing(false);
    setIsVerifying(false);
    setAssertiveAnnouncement('');
  }, []);

  const handleSelectCase = useCallback(
    (nextCaseId: string) => {
      if (nextCaseId === activeCaseId) return;
      abortActiveRequests();
      clearSessionState();
      setActiveCaseId(nextCaseId);

      if (nextCaseId === CUSTOM_CASE_ID) {
        setCode(DEFAULT_CUSTOM_CODE);
        setPoliteAnnouncement('Switched to custom JavaScript case.');
        return;
      }

      const target = cases.find((item) => item.id === nextCaseId);
      if (target) {
        setCode(target.buggyCode);
        setPoliteAnnouncement(`Loaded clinical case: ${target.title}.`);
      }
    },
    [abortActiveRequests, activeCaseId, cases, clearSessionState]
  );

  const handleResetCase = useCallback(() => {
    abortActiveRequests();
    clearSessionState();
    if (isCustomCase) {
      setCode(DEFAULT_CUSTOM_CODE);
      setCustomFunctionName(DEFAULT_CUSTOM_FUNCTION);
      setCustomDescription(DEFAULT_CUSTOM_DESCRIPTION);
      setCustomTests([]);
      setPoliteAnnouncement('Custom case reset to starter snippet.');
    } else if (activeCase) {
      setCode(activeCase.buggyCode);
      setPoliteAnnouncement(`Reset ${activeCase.title} to starter buggy code.`);
    }
  }, [abortActiveRequests, activeCase, clearSessionState, isCustomCase]);

  const handleHintStyleChange = useCallback(
    (style: HintStyle) => {
      persistProfile({ ...profile, preferredHintStyle: style });
      setPoliteAnnouncement(`Preferred hint style set to ${style}.`);
    },
    [persistProfile, profile]
  );

  const handleResetProfile = useCallback(() => {
    const fresh = createInitialProfile(profile.studentId);
    persistProfile(fresh);
    setPoliteAnnouncement('Adaption learning profile reset.');
  }, [persistProfile, profile.studentId]);

  const handleUnlockHintTier = useCallback((tier: 1 | 2 | 3) => {
    setUnlockedHintTier((prev) => (tier > prev ? tier : prev));
    setPoliteAnnouncement(`Unlocked Socratic hint tier ${tier} of 3.`);
  }, []);

  const handleToggleTheme = useCallback(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (!meta) return;

    const systemPrefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const systemScheme = systemPrefersDark ? 'dark' : 'light';
    const currentRendered =
      meta.content === 'light' || meta.content === 'dark' ? meta.content : systemScheme;
    const targetScheme = currentRendered === 'dark' ? 'light' : 'dark';

    if (targetScheme !== systemScheme) {
      meta.content = targetScheme;
      try {
        window.localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, targetScheme);
      } catch {
        // Apply visually even if storage is unavailable
      }
    } else {
      meta.content = 'light dark';
      try {
        window.localStorage.removeItem(COLOR_SCHEME_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
    }

    setPoliteAnnouncement(`Switched theme to ${targetScheme} mode.`);
  }, []);

  const applyStreamEvent = useCallback((event: ClinicStreamEvent) => {
    setEvents((prev) => [...prev, event]);

    const note = getAnnouncementForEvent(event);
    if (note) {
      setPoliteAnnouncement(note);
    }

    switch (event.type) {
      case 'adaption_memory_loaded': {
        setStatus((prev) => ({
          ...prev,
          mode: event.mode,
          model: event.model ?? prev.model,
        }));
        break;
      }

      case 'agent_start': {
        setAgentStates((prev) => ({
          ...prev,
          [event.agent]: {
            ...prev[event.agent],
            status: 'running',
            attempt: event.attempt,
          },
        }));
        break;
      }

      case 'agent_retry': {
        setRetriesUsed((prev) => Math.max(prev + 1, event.attempt));
        setAgentStates((prev) => ({
          ...prev,
          [event.to]: {
            ...prev[event.to],
            status: 'retrying',
            attempt: event.attempt,
          },
        }));
        break;
      }

      case 'agent_complete': {
        setAgentStates((prev) => ({
          ...prev,
          [event.agent]: {
            ...prev[event.agent],
            status: 'complete',
            latencyMs: event.latencyMs,
            mode: event.mode,
            summary: event.summary,
          },
        }));
        setStatus((prev) => ({ ...prev, mode: event.mode }));

        if (event.agent === 'triage') {
          const parsedTriage = TriageOutputSchema.safeParse(event.output);
          if (parsedTriage.success) {
            setLiveTriage(parsedTriage.data);
          }
        } else if (event.agent === 'testbench') {
          const parsedTestbench = TestBenchOutputSchema.safeParse(event.output);
          if (parsedTestbench.success) {
            setLiveTestbench(parsedTestbench.data);
          }
        } else if (event.agent === 'socratic') {
          const parsedSocratic = SocraticOutputSchema.safeParse(event.output);
          if (parsedSocratic.success) {
            setLiveSocratic(parsedSocratic.data);
            setUnlockedHintTier((prev) => (prev === 0 ? 1 : prev));
          }
        }
        break;
      }

      case 'session_complete': {
        setDiagnosis(event.diagnosis);
        setLiveTriage(event.diagnosis.triage);
        setLiveTestbench(event.diagnosis.testbench);
        setLiveSocratic(event.diagnosis.socratic);
        setRetriesUsed(event.diagnosis.retriesUsed);
        setUnlockedHintTier((prev) => (prev === 0 ? 1 : prev));
        setStatus((prev) => ({
          ...prev,
          mode: event.mode,
          model: event.model,
        }));
        break;
      }

      case 'session_error': {
        setSessionError(event.message);
        setAssertiveAnnouncement(`Clinical rounds error: ${event.message}`);
        setAgentStates((prev) => {
          const next = { ...prev };
          for (const key of ['triage', 'testbench', 'socratic', 'verifier'] as AgentId[]) {
            if (next[key].status === 'running' || next[key].status === 'retrying') {
              next[key] = { ...next[key], status: 'error' };
            }
          }
          return next;
        });
        break;
      }

      default:
        break;
    }
  }, []);

  const handleRunRounds = useCallback(async () => {
    const trimmedFn = activeFunctionName.trim();
    if (!code.trim() || !trimmedFn) {
      setSessionError('Please provide both JavaScript code and a target function name.');
      setAssertiveAnnouncement('Please provide both JavaScript code and a target function name.');
      return;
    }

    abortActiveRequests();
    const controller = new AbortController();
    diagnoseAbortRef.current = controller;

    setSessionError(null);
    setAssertiveAnnouncement('');
    setVerificationResult(null);
    setDiagnosis(null);
    setLiveTriage(null);
    setLiveTestbench(null);
    setLiveSocratic(null);
    setRetriesUsed(0);
    setUnlockedHintTier(0);
    setRunCounter((prev) => prev + 1);
    setEvents([]);
    setAgentStates(createInitialAgentStates());
    setIsDiagnosing(true);
    setPoliteAnnouncement('Starting multi-agent clinical rounds.');

    let hasTerminalEvent = false;

    try {
      const response = await fetch('/api/clinic/diagnose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          code,
          functionName: trimmedFn,
          caseId: activeCaseId,
          description: isCustomCase ? customDescription.trim() || undefined : activeCase?.description,
          studentProfile: profile,
          customTests: isCustomCase && customTests.length > 0 ? customTests : undefined,
        }),
      });

      if (!response.ok) {
        let message = `Diagnosis request failed (HTTP ${response.status}).`;
        try {
          const errJson: unknown = await response.json();
          if (
            errJson &&
            typeof errJson === 'object' &&
            'error' in errJson &&
            typeof errJson.error === 'string'
          ) {
            message = errJson.error;
          }
        } catch {
          // Use generic HTTP status error
        }
        setSessionError(message);
        setAssertiveAnnouncement(`Clinical rounds failed: ${message}`);
        return;
      }

      if (!response.body) {
        const message = 'Streaming response body was empty.';
        setSessionError(message);
        setAssertiveAnnouncement(message);
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const { events: rawFrames, remainder } = parseSseFrames(buffer);
        buffer = remainder;

        for (const frame of rawFrames) {
          if (frame === '[DONE]') continue;
          try {
            const parsedJson: unknown = JSON.parse(frame);
            const validated = ClinicStreamEventSchema.safeParse(parsedJson);
            if (validated.success) {
              if (
                validated.data.type === 'session_complete' ||
                validated.data.type === 'session_error'
              ) {
                hasTerminalEvent = true;
              }
              applyStreamEvent(validated.data);
            }
          } catch {
            // Skip malformed SSE frame without aborting the session
          }
        }
      }

      // Flush final frame if server closed stream without trailing blank line
      if (buffer.trim().length > 0) {
        const { events: finalFrames } = parseSseFrames(`${buffer}\n\n`);
        for (const frame of finalFrames) {
          if (frame === '[DONE]') continue;
          try {
            const parsedJson: unknown = JSON.parse(frame);
            const validated = ClinicStreamEventSchema.safeParse(parsedJson);
            if (validated.success) {
              if (
                validated.data.type === 'session_complete' ||
                validated.data.type === 'session_error'
              ) {
                hasTerminalEvent = true;
              }
              applyStreamEvent(validated.data);
            }
          } catch {
            // Ignore malformed trailing frame
          }
        }
      }

      if (!hasTerminalEvent && !controller.signal.aborted) {
        const message =
          'Clinical stream ended before completing all rounds. Retry to reconnect.';
        setSessionError(message);
        setAssertiveAnnouncement(`Clinical rounds error: ${message}`);
        setAgentStates((prev) => {
          const next = { ...prev };
          for (const key of ['triage', 'testbench', 'socratic', 'verifier'] as AgentId[]) {
            if (next[key].status === 'running' || next[key].status === 'retrying') {
              next[key] = { ...next[key], status: 'error' };
            }
          }
          return next;
        });
      }
    } catch (error) {
      if (
        (error instanceof Error || error instanceof DOMException) &&
        error.name === 'AbortError'
      ) {
        return;
      }
      const message =
        error instanceof Error ? error.message : 'Network error during clinical rounds.';
      setSessionError(message);
      setAssertiveAnnouncement(`Clinical rounds failed: ${message}`);
      setAgentStates((prev) => {
        const next = { ...prev };
        for (const key of ['triage', 'testbench', 'socratic', 'verifier'] as AgentId[]) {
          if (next[key].status === 'running' || next[key].status === 'retrying') {
            next[key] = { ...next[key], status: 'error' };
          }
        }
        return next;
      });
    } finally {
      if (diagnoseAbortRef.current === controller) {
        diagnoseAbortRef.current = null;
        setIsDiagnosing(false);
      }
    }
  }, [
    abortActiveRequests,
    activeCase?.description,
    activeCaseId,
    activeFunctionName,
    applyStreamEvent,
    code,
    customDescription,
    customTests,
    isCustomCase,
    profile,
  ]);

  const handleVerifyFix = useCallback(async () => {
    const trimmedFn = activeFunctionName.trim();
    if (!code.trim() || !trimmedFn) {
      setSessionError('Please provide both JavaScript code and a target function name.');
      setAssertiveAnnouncement('Please provide both JavaScript code and a target function name.');
      return;
    }

    abortActiveRequests();
    const controller = new AbortController();
    verifyAbortRef.current = controller;
    const startedAt = performance.now();

    setSessionError(null);
    setAssertiveAnnouncement('');
    setIsVerifying(true);
    setAgentStates((prev) => ({
      ...prev,
      verifier: { status: 'running', attempt: prev.verifier.attempt + 1 },
    }));
    setPoliteAnnouncement('VerifierAgent started checking visible and hidden tests.');

    try {
      const response = await fetch('/api/clinic/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          code,
          functionName: trimmedFn,
          caseId: activeCaseId,
          category: activeCategory,
          hintsUsed: unlockedHintTier,
          studentProfile: profile,
          customTests: isCustomCase && customTests.length > 0 ? customTests : undefined,
        }),
      });

      const rawBody: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        const message =
          rawBody &&
          typeof rawBody === 'object' &&
          'error' in rawBody &&
          typeof rawBody.error === 'string'
            ? rawBody.error
            : `Verification failed (HTTP ${response.status}).`;
        setSessionError(message);
        setAssertiveAnnouncement(`Verification error: ${message}`);
        setAgentStates((prev) => ({
          ...prev,
          verifier: { ...prev.verifier, status: 'error' },
        }));
        return;
      }

      const validated = VerificationSessionResultSchema.safeParse(rawBody);
      if (!validated.success) {
        const message = 'Verification response did not match expected schema.';
        setSessionError(message);
        setAssertiveAnnouncement(message);
        setAgentStates((prev) => ({
          ...prev,
          verifier: { ...prev.verifier, status: 'error' },
        }));
        return;
      }

      const latencyMs = Math.max(0, Math.round(performance.now() - startedAt));
      const result = validated.data;
      setVerificationResult(result);
      persistProfile(result.updatedProfile);
      setStatus((prev) => ({
        ...prev,
        mode: result.mode,
        model: result.model,
      }));
      setAgentStates((prev) => ({
        ...prev,
        verifier: {
          ...prev.verifier,
          status: 'complete',
          latencyMs,
          mode: result.mode,
          summary: `${result.verifier.visiblePassed}/${result.verifier.visibleTotal} visible, ${result.verifier.hiddenPassed}/${result.verifier.hiddenTotal} hidden passed.`,
        },
      }));

      const announceText = result.verifier.hardcodingDetected
        ? 'Hardcoding detected. Hidden generalization tests failed, so mastery credit was withheld.'
        : result.verifier.allPassed
          ? `VerifierAgent passed ${result.verifier.visiblePassed} of ${result.verifier.visibleTotal} visible tests and ${result.verifier.hiddenPassed} of ${result.verifier.hiddenTotal} hidden tests. Mastery delta ${result.verifier.masteryDelta.delta >= 0 ? '+' : ''}${result.verifier.masteryDelta.delta}.`
          : `VerifierAgent found failing cases: ${result.verifier.visiblePassed}/${result.verifier.visibleTotal} visible and ${result.verifier.hiddenPassed}/${result.verifier.hiddenTotal} hidden passed.`;
      setPoliteAnnouncement(announceText);
    } catch (error) {
      if (
        (error instanceof Error || error instanceof DOMException) &&
        error.name === 'AbortError'
      ) {
        return;
      }
      const message = error instanceof Error ? error.message : 'Network error during verification.';
      setSessionError(message);
      setAssertiveAnnouncement(`Verification error: ${message}`);
      setAgentStates((prev) => ({
        ...prev,
        verifier: { ...prev.verifier, status: 'error' },
      }));
    } finally {
      if (verifyAbortRef.current === controller) {
        verifyAbortRef.current = null;
        setIsVerifying(false);
      }
    }
  }, [
    abortActiveRequests,
    activeCategory,
    activeCaseId,
    activeFunctionName,
    code,
    customTests,
    isCustomCase,
    persistProfile,
    profile,
    unlockedHintTier,
  ]);

  const tabItems = [
    ...cases.map((item) => ({
      id: item.id,
      title: item.title,
      badge: item.difficulty,
    })),
    {
      id: CUSTOM_CASE_ID,
      title: 'Custom JS',
      badge: 'custom',
    },
  ];

  const handleCaseTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex = index;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % tabItems.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + tabItems.length) % tabItems.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = tabItems.length - 1;
    } else {
      return;
    }

    event.preventDefault();
    const target = tabItems[nextIndex];
    handleSelectCase(target.id);
    const btn = caseTabRefs.current[nextIndex];
    btn?.focus();
    btn?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  const activeTabId = `${caseTabBaseId}-tab-${activeCaseId}`;

  const nextCase = useMemo(() => {
    if (cases.length === 0) return null;
    if (isCustomCase) return cases[0];
    const currentIdx = cases.findIndex((item) => item.id === activeCaseId);
    if (currentIdx === -1) return cases[0];
    if (cases.length === 1) return null;
    return cases[(currentIdx + 1) % cases.length];
  }, [activeCaseId, cases, isCustomCase]);

  const handleNextCase = useCallback(() => {
    if (!nextCase) return;
    handleSelectCase(nextCase.id);
    const tabIdx = cases.findIndex((item) => item.id === nextCase.id);
    if (tabIdx >= 0) {
      caseTabRefs.current[tabIdx]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [cases, handleSelectCase, nextCase]);

  const handleCheatDemoLoaded = useCallback(() => {
    setPoliteAnnouncement(
      'Judge demo loaded: hardcoded visible tests only. Click Verify My Fix to watch VerifierAgent catch it.'
    );
  }, []);

  return (
    <div className="min-h-dvh">
      <a href="#clinic-main" className="skip-link visually-hidden">
        Skip to workspace
      </a>

      {/* Centralized accessible live regions */}
      <div role="status" aria-live="polite" aria-atomic="true" className="visually-hidden">
        {politeAnnouncement}
      </div>
      <div role="alert" aria-live="assertive" aria-atomic="true" className="visually-hidden">
        {assertiveAnnouncement}
      </div>

      {/* Top Clinical Bar */}
      <header className="sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-[var(--bg-header)] backdrop-blur-md">
        <div className="mx-auto flex max-w-[1640px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Brand */}
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-strong)]">
              <Stethoscope className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-base font-bold tracking-tight text-[var(--ink-primary)] sm:text-lg">
                  CodeClinic
                </h1>
                <span className="hidden rounded border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--ink-muted)] sm:inline">
                  Studio
                </span>
              </div>
              <p className="truncate text-[11px] text-[var(--ink-muted)]">
                Multi-Agent Socratic Debugging Clinic · Adaption + Zero-Leak Guardrails
              </p>
            </div>
          </div>

          {/* Right status & actions */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Honest Adaption Mode Badge */}
            <div
              className={`inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-xs font-medium ${
                status.mode === 'adaption-live'
                  ? 'border-[var(--emerald-border)] bg-[var(--emerald-soft)] text-[var(--emerald-text)]'
                  : 'border-[var(--amber-border)] bg-[var(--amber-soft)] text-[var(--amber-text)]'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  status.mode === 'adaption-live'
                    ? 'bg-[var(--emerald)] clinic-pulse-dot'
                    : 'bg-[var(--amber)]'
                }`}
                aria-hidden="true"
              />
              <span className="font-semibold">
                {status.mode === 'adaption-live' ? 'Adaption Live' : 'Clinical Offline Fallback'}
              </span>
              <span className="hidden border-l border-current/25 pl-2 font-mono text-[10.5px] opacity-90 md:inline">
                {status.model}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setDialogOpenSignal((prev) => prev + 1)}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] px-3 text-xs font-semibold text-[var(--ink-primary)] transition hover:bg-[var(--bg-elevated)]"
            >
              <Eye className="h-3.5 w-3.5 text-[var(--accent-strong)]" aria-hidden="true" />
              <span className="hidden sm:inline">Inspect Adaption Context</span>
              <span className="sm:hidden">Context</span>
            </button>

            <button
              type="button"
              onClick={handleToggleTheme}
              className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2.5 text-xs font-medium text-[var(--ink-secondary)] transition hover:bg-[var(--bg-elevated)] hover:text-[var(--ink-primary)]"
            >
              <span className="theme-toggle-light-icon items-center gap-1.5">
                <Moon className="h-4 w-4" aria-hidden="true" />
                <span className="visually-hidden">Switch to dark theme</span>
              </span>
              <span className="theme-toggle-dark-icon items-center gap-1.5">
                <Sun className="h-4 w-4" aria-hidden="true" />
                <span className="visually-hidden">Switch to light theme</span>
              </span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      <main
        id="clinic-main"
        tabIndex={-1}
        className="mx-auto flex max-w-[1640px] flex-col gap-4 px-4 py-4 outline-none sm:px-6"
      >
        {/* Collapsible Product Pitch Hero Strip */}
        {showOverview ? (
          <section
            aria-labelledby="clinic-hero-heading"
            className="clinic-hero overflow-hidden p-4 sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 font-mono text-[10.5px] font-semibold uppercase tracking-wide text-[var(--accent-strong)]">
                <Sparkles className="h-3 w-3" aria-hidden="true" />
                ForgeHacks 2026 · AI + Education
              </span>
              <button
                type="button"
                aria-expanded={true}
                aria-controls={overviewContentId}
                onClick={() => setShowOverview(false)}
                className="inline-flex min-h-8 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 text-xs font-medium text-[var(--ink-secondary)] transition hover:bg-[var(--bg-elevated)] hover:text-[var(--ink-primary)]"
              >
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Hide Overview</span>
              </button>
            </div>

            <div id={overviewContentId} className="mt-3 space-y-4">
              <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
                <div className="max-w-3xl space-y-1.5">
                  <h2
                    id="clinic-hero-heading"
                    className="text-xl font-bold tracking-tight text-[var(--ink-primary)] sm:text-2xl"
                  >
                    Stop copying AI fixes. Repair the broken mental model.
                  </h2>
                  <p className="text-xs leading-relaxed text-[var(--ink-secondary)] sm:text-sm">
                    Four collaborating agents diagnose JS misconceptions, prove bugs with live
                    isolated counterexamples (≤ 250ms), coach via a zero-leak 3-tier Socratic
                    ladder, and adapt via Adaption memory.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
                  <button
                    type="button"
                    onClick={handleRunRounds}
                    disabled={isDiagnosing || isVerifying || !code.trim() || !activeFunctionName.trim()}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-ink)] shadow-sm transition hover:opacity-92 disabled:cursor-not-allowed disabled:opacity-55 sm:text-sm"
                  >
                    {isDiagnosing ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Play className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>{isDiagnosing ? 'Running Live Demo…' : 'Launch Live 4-Agent Demo'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDialogOpenSignal((prev) => prev + 1)}
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-panel)] px-3.5 text-xs font-semibold text-[var(--ink-primary)] transition hover:bg-[var(--bg-elevated)] sm:text-sm"
                  >
                    <Eye className="h-4 w-4 text-[var(--accent-strong)]" aria-hidden="true" />
                    <span>Inspect Adaption Memory</span>
                  </button>
                </div>
              </div>

              <ul
                aria-label="Core architecture pillars"
                className="grid grid-cols-1 gap-2 md:grid-cols-3"
              >
                <li className="clinic-hero-pillar flex items-start gap-2.5 px-3 py-2.5">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-strong)]">
                    <Workflow className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[var(--ink-primary)]">
                      4-Agent Clinical Rounds
                    </p>
                    <p className="mt-0.5 truncate font-mono text-[10.5px] text-[var(--ink-muted)]">
                      Triage → TestBench ⇄ Retry → Socratic → Verifier
                    </p>
                  </div>
                </li>

                <li className="clinic-hero-pillar flex items-start gap-2.5 px-3 py-2.5">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--emerald-border)] bg-[var(--emerald-soft)] text-[var(--emerald-text)]">
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[var(--ink-primary)]">
                      Zero-Leak &amp; Isolated VM
                    </p>
                    <p className="mt-0.5 truncate font-mono text-[10.5px] text-[var(--ink-muted)]">
                      ADR-001 Guardrail · ADR-002 ≤250ms node:vm
                    </p>
                  </div>
                </li>

                <li className="clinic-hero-pillar flex items-start gap-2.5 px-3 py-2.5">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--sky-border)] bg-[var(--sky-soft)] text-[var(--sky-text)]">
                    <Database className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[var(--ink-primary)]">
                      Adaption Continuous Memory
                    </p>
                    <p className="mt-0.5 truncate font-mono text-[10.5px] text-[var(--ink-muted)]">
                      Persistent misconception profile + anti-hardcoding
                    </p>
                  </div>
                </li>
              </ul>
            </div>
          </section>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3.5 py-2 shadow-sm">
            <p className="truncate text-xs text-[var(--ink-secondary)]">
              <strong className="font-semibold text-[var(--ink-primary)]">
                Stop copying AI fixes.
              </strong>{' '}
              4-agent diagnosis · ≤250ms isolated VM · zero-leak Socratic coaching.
            </p>
            <button
              type="button"
              aria-expanded={false}
              onClick={() => setShowOverview(true)}
              className="inline-flex min-h-7 shrink-0 items-center gap-1 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 text-xs font-semibold text-[var(--accent-strong)] transition hover:opacity-90"
            >
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Show Overview</span>
            </button>
          </div>
        )}

        {/* Case Selection Ribbon (Single-row accessible tablist) */}
        <div className="clinic-panel overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2">
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
              <Activity className="h-3.5 w-3.5 text-[var(--accent-strong)]" aria-hidden="true" />
              <span>1-Click Clinical Cases</span>
            </div>
            <span className="font-mono text-[10.5px] text-[var(--ink-muted)]">
              Use arrow keys to browse
            </span>
          </div>

          <div
            role="tablist"
            aria-label="Clinical debugging cases"
            className="clinic-tablist px-2"
          >
            {tabItems.map((tab, index) => {
              const isSelected = activeCaseId === tab.id;
              const tabId = `${caseTabBaseId}-tab-${tab.id}`;
              return (
                <button
                  key={tab.id}
                  ref={(el) => {
                    caseTabRefs.current[index] = el;
                  }}
                  id={tabId}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  onClick={() => handleSelectCase(tab.id)}
                  onKeyDown={(event) => handleCaseTabKeyDown(event, index)}
                  className="clinic-tab inline-flex items-center gap-1.5 whitespace-nowrap px-2.5 py-2.5 text-xs font-semibold"
                >
                  {tab.id === CUSTOM_CASE_ID ? (
                    <Code2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  ) : null}
                  <span>{tab.title}</span>
                  <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-1.5 py-0.5 font-mono text-[9.5px] font-medium uppercase text-[var(--ink-muted)]">
                    {tab.badge}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 3-Pane Clinical Studio Tabpanel */}
        <div role="tabpanel" aria-labelledby={activeTabId}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-[minmax(330px,1.03fr)_minmax(360px,1.08fr)_minmax(340px,1.08fr)]">
            <CodeWorkbench
              activeCase={activeCase}
              isCustomCase={isCustomCase}
              code={code}
              onCodeChange={setCode}
              functionName={activeFunctionName}
              onFunctionNameChange={setCustomFunctionName}
              customDescription={customDescription}
              onCustomDescriptionChange={setCustomDescription}
              customTests={customTests}
              onCustomTestsChange={setCustomTests}
              triage={effectiveTriage}
              isDiagnosing={isDiagnosing}
              isVerifying={isVerifying}
              onRunRounds={handleRunRounds}
              onVerifyFix={handleVerifyFix}
              onResetCase={handleResetCase}
              onCheatDemoLoaded={handleCheatDemoLoaded}
            />

            <AgentRoundsPanel
              agentStates={agentStates}
              events={events}
              testbench={effectiveTestbench}
              verifierCases={verificationResult?.verifier.visibleResults ?? null}
              retriesUsed={retriesUsed}
              sessionError={sessionError}
              isDiagnosing={isDiagnosing}
              inferenceMode={status.mode}
              onRetryRounds={handleRunRounds}
            />

            <div className="grid md:col-span-2 xl:col-span-1">
              <SocraticMentorPanel
                sessionKey={`${activeCaseId}:${runCounter}`}
                triage={effectiveTriage}
                socratic={effectiveSocratic}
                unlockedHintTier={unlockedHintTier}
                onUnlockHintTier={handleUnlockHintTier}
                verificationResult={verificationResult}
                onNextCase={nextCase ? handleNextCase : undefined}
                nextCaseTitle={nextCase?.title ?? null}
              />
            </div>
          </div>
        </div>

        {/* Bottom Adaptive Learning Strip */}
        <AdaptionMemoryPanel
          profile={profile}
          memoryContext={memoryContext}
          status={status}
          activeCategory={activeCategory}
          onHintStyleChange={handleHintStyleChange}
          onResetProfile={handleResetProfile}
          dialogOpenSignal={dialogOpenSignal}
        />
      </main>
    </div>
  );
}
