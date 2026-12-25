# CodeClinic Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and deploy **CodeClinic**, a multi-agent interactive debugging and mental-model clinic powered by Adaption self-improving inference stacks, 4 collaborating coding agents, a safe JS execution sandbox, and Vercel deployment with Prelint-enforced PR guardrails.

**Architecture:** Next.js App Router (TypeScript strict) monolith deployed on Vercel. The backend runs a typed 4-agent clinical pipeline (`Triage → TestBench ⇄ Retry → Socratic → Verifier`) behind a single Adaption OpenAI-compatible gateway (`src/lib/adaption/client.ts`) and an isolated `node:vm` sandbox (`src/lib/sandbox/runner.ts`), streaming live agent lifecycle events over SSE to a 3-pane interactive CodeClinic Studio UI.

**Tech Stack:** Next.js 15/16 (App Router), React 19, TypeScript 5, Tailwind CSS v4, Zod, `@vercel/functions` (`>= 3.9.0`), `lucide-react`, Vitest, Node `vm`.

**Spec:** `docs/SPEC.md` and `docs/ADRS.md`

## Global Constraints

- TypeScript strict mode (`"strict": true`) across `src/` with zero `@ts-ignore` suppressions.
- All student JavaScript executes strictly inside `src/lib/sandbox/runner.ts` (`vm.createContext` with `codeGeneration: { strings: false, wasm: false }`, timeout `<= 250ms`, zero host globals) — per `ADR-002`.
- All Adaption/LLM calls go strictly through `src/lib/adaption/client.ts` with Zod validation and explicit `mode: "adaption-live" | "clinical-offline-fallback"` — per `ADR-003`.
- Tier 1 and Tier 2 Socratic outputs must pass `enforceNoSolutionLeak` (`src/lib/guardrails/socratic-leak.ts`) so full solutions are never leaked prematurely — per `ADR-001`.
- Zero secrets in `NEXT_PUBLIC_*`, API responses, logs, or metric tags — per `ADR-005` & `ADR-006`.
- Server route handlers (`diagnose`, `verify`) emit low-cardinality Vercel Custom Metrics via `metric()` from `@vercel/functions` (`>= 3.9.0`) — per `ADR-006`.
- Every feature task ships on its own branch + Pull Request after Prelint is connected to `Peanut-Butter-Arc/codeclinic`.

## Review Focus

1. **Infinite loop or sandbox escape in student code (`while(true){}`, `process.env`, `this.constructor.constructor`)** — must terminate within `<= 250ms` returning structured `timeout`/`blocked` error without crashing the server or leaking host globals (pinned in Task 2).
2. **Socratic agent leaking full solution code in Tier 1 or Tier 2** — `enforceNoSolutionLeak` must strip complete function solutions, preserve pedagogical question text, and set `forbiddenLeakDetected: true` (pinned in Task 3).
3. **Student hardcoding visible counterexample output instead of fixing the algorithm** — `VerifierAgent` must run hidden edge-case tests, set `hardcodingDetected: true`, deny mastery increase, and explain the missed generalization (pinned in Task 5).
4. **Adaption API key missing, returning HTTP 5xx, or malformed JSON** — `callAdaptionJson` must fall back cleanly to `"clinical-offline-fallback"`, never leak `ADAPTION_API_KEY`, and return valid Zod-typed output (pinned in Task 4).
5. **Custom student code containing a JavaScript syntax error or missing target function** — diagnosis and verification pipelines must emit clean structured diagnostics with error detail rather than unhandled HTTP 500 or stuck UI spinners (pinned in Task 2 & Task 6).

---

## File Structure Map

- `package.json`, `tsconfig.json`, `vitest.config.ts`, `next.config.ts`, `.env.example`, `.gitignore` — project & test setup (Task 1)
- `src/lib/types/clinic.ts` — Zod schemas & TS types for cases, agents, handoffs, memory, and SSE events (Task 1)
- `src/lib/cases/catalog.ts` — 5 curated clinical cases with deterministic oracles, seed inputs, and hidden anti-hardcoding tests (Task 2)
- `src/lib/sandbox/runner.ts` — strict isolated `node:vm` execution sandbox & test suite runner (Task 2)
- `src/lib/guardrails/socratic-leak.ts` — deterministic No-Solution-Leak sanitizer & detector (Task 3)
- `src/lib/adaption/memory.ts` — student adaptive mastery profile, delta engine, and Adaption memory prompt builder (Task 4)
- `src/lib/adaption/client.ts` — single Adaption OpenAI-compatible gateway + telemetry + Zod parsing + safe fallback (Task 4)
- `src/lib/agents/triage.ts` — Agent 1: AST/heuristic signal extractor + Adaption misconception classifier (Task 5)
- `src/lib/agents/testbench.ts` — Agent 2: counterexample generator/runner + retry handoff requester (Task 5)
- `src/lib/agents/socratic.ts` — Agent 3: 3-tier progressive Socratic ladder + diagram synthesizer + leak guardrail (Task 5)
- `src/lib/agents/verifier.ts` — Agent 4: visible + hidden test verifier + anti-hardcoding check + mastery delta (Task 5)
- `src/lib/agents/orchestrator.ts` — 4-agent clinical rounds coordinator emitting `ClinicStreamEvent` (Task 5)
- `src/app/api/clinic/diagnose/route.ts` — SSE streaming diagnosis endpoint + Vercel `metric()` (Task 6)
- `src/app/api/clinic/verify/route.ts` — Verification endpoint + Vercel `metric()` (Task 6)
- `src/app/api/clinic/status/route.ts` — Read-only Adaption & app status endpoint (Task 6)
- `src/app/layout.tsx`, `src/app/globals.css`, `src/app/page.tsx` — App shell, clinical design tokens, dark/light theme support (Task 7)
- `src/components/clinic/ClinicStudio.tsx` — 3-pane responsive studio orchestrating SSE stream & localStorage profile `codeclinic.profile.v1` (Task 7)
- `src/components/clinic/CodeWorkbench.tsx` — Case picker, numbered code editor, faulty-line highlights, Run/Verify actions (Task 7)
- `src/components/clinic/AgentRoundsPanel.tsx` — Live 4-agent orchestration graph, handoff inspector, counterexample table (Task 7)
- `src/components/clinic/SocraticMentorPanel.tsx` — 3-tier progressive hint ladder, visual mental-model step diagram, verification report (Task 7)
- `src/components/clinic/AdaptionMemoryPanel.tsx` — Mastery bars, session history, and "Inspect Adaption Context" dialog (Task 7)
- `README.md` — Hackathon documentation, Mermaid architecture diagram, Vercel demo link, Adaption/Vixentio/Prelint highlights (Task 8)

---

### Task 1: Project Scaffold, Config & Core Schemas (Base `main`)

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `vitest.config.ts`, `.env.example`, `.gitignore`
- Create: `src/lib/types/clinic.ts`
- Test: `tests/types/clinic.test.ts`

**Interfaces:**
- Produces: `MisconceptionCategorySchema`, `ClinicalCase`, `TriageOutputSchema`, `CounterexampleCaseSchema`, `TestBenchOutputSchema`, `SocraticTierSchema`, `SocraticOutputSchema`, `VerifierOutputSchema`, `StudentMemoryProfileSchema`, `ClinicStreamEventSchema`, `DiagnoseRequestSchema`, `VerifyRequestSchema` in `src/lib/types/clinic.ts`.

- [ ] **Step 1: Initialize Next.js + TypeScript + Tailwind v4 + Zod + `@vercel/functions` (`>= 3.9.0`) + `lucide-react` + Vitest**
  Configure `package.json` scripts (`dev`, `build`, `start`, `test`, `typecheck`), strict `tsconfig.json` with `@/*` path alias, `vitest.config.ts` with `@` alias, `.env.example` documenting `ADAPTION_API_KEY`, `ADAPTION_BASE_URL`, `ADAPTION_MODEL`, and `.gitignore` ignoring `.env*` (except `.env.example`), `.next`, `node_modules`, `.vercel`.

- [ ] **Step 2: Write failing schema contract tests in `tests/types/clinic.test.ts`**
  ```ts
  import { describe, it, expect } from 'vitest';
  import {
    DiagnoseRequestSchema,
    SocraticOutputSchema,
    StudentMemoryProfileSchema,
    ClinicStreamEventSchema,
  } from '@/lib/types/clinic';

  describe('clinic schemas', () => {
    it('rejects empty code in DiagnoseRequestSchema', () => {
      const parsed = DiagnoseRequestSchema.safeParse({ code: '   ', functionName: 'foo' });
      expect(parsed.success).toBe(false);
    });

    it('requires exactly 3 progressive tiers in SocraticOutputSchema', () => {
      const bad = SocraticOutputSchema.safeParse({
        openingQuestion: 'What happens?',
        tiers: [{ level: 1, label: 'Observe', prompt: 'Look at i' }],
        forbiddenLeakDetected: false,
      });
      expect(bad.success).toBe(false);
    });

    it('validates agent_retry event shape', () => {
      const evt = ClinicStreamEventSchema.safeParse({
        type: 'agent_retry',
        from: 'testbench',
        to: 'triage',
        reason: 'Seed inputs passed unexpectedly',
        attempt: 1,
        timestamp: new Date().toISOString(),
      });
      expect(evt.success).toBe(true);
    });

    it('validates versioned StudentMemoryProfileSchema', () => {
      const ok = StudentMemoryProfileSchema.safeParse({
        schemaVersion: 'codeclinic.profile.v1',
        studentId: 'local-student',
        sessionsCompleted: 0,
        masteryByCategory: {},
        recentMisconceptions: [],
        preferredHintStyle: 'visual',
      });
      expect(ok.success).toBe(true);
    });
  });
  ```

- [ ] **Step 3: Run tests to verify failure**
  Run: `npm test -- tests/types/clinic.test.ts`
  Expected: FAIL because `src/lib/types/clinic.ts` does not exist yet.

- [ ] **Step 4: Implement `src/lib/types/clinic.ts`**
  Define all Zod schemas and inferred TypeScript types matching `docs/SPEC.md` and `docs/ADRS.md`.

- [ ] **Step 5: Run tests & typecheck to verify pass**
  Run: `npm test -- tests/types/clinic.test.ts` and `npm run typecheck`
  Expected: PASS (4/4 tests) and 0 TS errors.

- [ ] **Step 6: Commit base scaffold to `main`**
  Commit `docs/SPEC.md`, `docs/ADRS.md`, plan, scaffold, and `src/lib/types/clinic.ts`, push to `Peanut-Butter-Arc/codeclinic`, and pause for user to connect Prelint GitHub App (`FORGEDEC26`) before opening PR #1.

---

### Task 2: Isolated JavaScript Sandbox & 5 Curated Clinical Cases (`PR #1: feat/sandbox-and-cases`)

**Files:**
- Create: `src/lib/sandbox/runner.ts`
- Create: `src/lib/cases/catalog.ts`
- Test: `tests/sandbox/runner.test.ts`
- Test: `tests/cases/catalog.test.ts`

**Interfaces:**
- Consumes: `CounterexampleCase`, `ClinicalCase`, `MisconceptionCategory` from `src/lib/types/clinic.ts`.
- Produces:
  - `runStudentFunction(input: { code: string; functionName: string; args: unknown[]; timeoutMs?: number }): SandboxRunResult`
  - `evaluateTestSuite(input: { code: string; functionName: string; tests: Array<{ label: string; args: unknown[]; expected: unknown }>; timeoutMs?: number }): CounterexampleCase[]`
  - `CLINICAL_CASES: ClinicalCase[]`, `getClinicalCaseById(id: string): ClinicalCase | undefined`

- [ ] **Step 1: Write failing sandbox & catalog tests**
  In `tests/sandbox/runner.test.ts`:
  - `executes pure function and returns exact result`
  - `terminates infinite loop within 250ms with status timeout` *(Review Focus #1)*
  - `blocks process, require, fetch, and constructor.constructor escape attempts with status blocked` *(Review Focus #1)*
  - `returns clean syntax_error result on malformed JS without throwing` *(Review Focus #5)*
  - `returns missing_function error when target functionName is absent` *(Review Focus #5)*
  In `tests/cases/catalog.test.ts`:
  - `contains 5 distinct clinical cases across distinct misconception categories`
  - `every curated case buggyCode actually FAILS at least one seed test in sandbox`
  - `every curated case referenceSolution PASSES all seed and hidden tests in sandbox`

- [ ] **Step 2: Run tests to verify failure**
  Run: `npm test -- tests/sandbox/runner.test.ts tests/cases/catalog.test.ts`
  Expected: FAIL with missing module errors.

- [ ] **Step 3: Implement `src/lib/sandbox/runner.ts` and `src/lib/cases/catalog.ts`**
  - In `runner.ts`: static pattern denylist (`/(\bprocess\b|\brequire\b|\bimport\s*\(|\bglobalThis\b|\b__proto__\b|constructor\s*\.\s*constructor|\bfetch\b|\bBuffer\b)/`), `vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } })`, frozen console collector capturing `trace: string[]`, clamped `timeoutMs = Math.min(input.timeoutMs ?? 250, 250)`, deep equality comparison for `expected` vs `actual`.
  - In `catalog.ts`: author all 5 cases (`closure-timer-queue`, `cart-discount-mutation`, `binary-search-boundary`, `async-balance-ledger`, `tree-min-depth`) with clean synchronous testable JS functions, `buggyCode`, `referenceSolution` (kept server/test-only, never exposed in public case payload!), `seedTests`, and `hiddenTests` (at least 3 hidden anti-hardcoding tests per case).

- [ ] **Step 4: Run tests to verify pass**
  Run: `npm test -- tests/sandbox/runner.test.ts tests/cases/catalog.test.ts`
  Expected: PASS (all sandbox security + all 5 cases verified fail-on-buggy / pass-on-reference).

- [ ] **Step 5: Push branch `feat/sandbox-and-cases` and open PR #1 (for Prelint review)**

---

### Task 3: No-Solution-Leak Socratic Guardrail (`PR #1` or `PR #2`)

**Files:**
- Create: `src/lib/guardrails/socratic-leak.ts`
- Test: `tests/guardrails/socratic-leak.test.ts`

**Interfaces:**
- Consumes: `SocraticOutput` from `src/lib/types/clinic.ts`.
- Produces: `enforceNoSolutionLeak(output: SocraticOutput, options: { functionName: string; referenceSolution?: string }): SocraticOutput`.

- [ ] **Step 1: Write failing guardrail tests in `tests/guardrails/socratic-leak.test.ts`**
  - `passes clean Socratic prompts without flagging forbiddenLeakDetected`
  - `redacts full function declaration leaked in Tier 1 or Tier 2 and sets forbiddenLeakDetected true` *(Review Focus #2)*
  - `redacts high-similarity copy of referenceSolution in Tier 3 unless it contains TODO blanks` *(Review Focus #2)*

- [ ] **Step 2: Run test to verify failure**
  Run: `npm test -- tests/guardrails/socratic-leak.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/guardrails/socratic-leak.ts`**
  Check Tier 1 & Tier 2 for fenced code blocks containing `function <name>` / arrow assignments with multi-line bodies (`>= 3` code statements) or normalized token overlap `>= 0.72` against `referenceSolution`; replace offending code blocks with a Socratic coaching redirect and set `forbiddenLeakDetected: true`. For Tier 3, require scaffold blanks (`/* TODO` or `___`) if code resembles `referenceSolution`.

- [ ] **Step 4: Run test to verify pass**
  Run: `npm test -- tests/guardrails/socratic-leak.test.ts`
  Expected: PASS.

---

### Task 4: Adaption Gateway & Adaptive Student Memory Engine (`PR #2: feat/adaption-engine`)

**Files:**
- Create: `src/lib/adaption/memory.ts`
- Create: `src/lib/adaption/client.ts`
- Test: `tests/adaption/memory.test.ts`
- Test: `tests/adaption/client.test.ts`

**Interfaces:**
- Consumes: `StudentMemoryProfile`, `MisconceptionCategory`, `MasteryDelta` from `src/lib/types/clinic.ts`.
- Produces:
  - `createInitialProfile(studentId?: string): StudentMemoryProfile`
  - `buildAdaptionMemoryContext(profile: StudentMemoryProfile, category?: MisconceptionCategory): AdaptionMemoryContext`
  - `computeMasteryDelta(profile: StudentMemoryProfile, input: { category: MisconceptionCategory; allPassed: boolean; hardcodingDetected: boolean; hintsUsed: number }): MasteryDelta`
  - `applyVerificationToProfile(profile: StudentMemoryProfile, input: { caseId: string; category: MisconceptionCategory; delta: MasteryDelta; allPassed: boolean; hintsUsed: number }): StudentMemoryProfile`
  - `getAdaptionStatus(): AdaptionStatus`
  - `callAdaptionJson<T>(input: AdaptionJsonCallInput<T>): Promise<AdaptionJsonResult<T>>`

- [ ] **Step 1: Write failing tests for memory & Adaption client**
  In `tests/adaption/memory.test.ts`:
  - `increases mastery more on first-try low-hint fix than 3-hint fix`
  - `denies positive mastery delta when hardcodingDetected is true`
  - `serializes recurring misconceptions into AdaptionMemoryContext prompt summary`
  In `tests/adaption/client.test.ts`:
  - `returns clinical-offline-fallback when ADAPTION_API_KEY is missing without throwing` *(Review Focus #4)*
  - `calls OpenAI-compatible chat/completions endpoint with Authorization header and parses Zod JSON into adaption-live`
  - `falls back cleanly on HTTP 500 or malformed JSON and never exposes API key in error metadata` *(Review Focus #4)*
  - `getAdaptionStatus never returns raw key value`

- [ ] **Step 2: Run tests to verify failure**
  Run: `npm test -- tests/adaption/memory.test.ts tests/adaption/client.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement `src/lib/adaption/memory.ts` and `src/lib/adaption/client.ts`**
  - `client.ts`: reads `process.env.ADAPTION_API_KEY`, `process.env.ADAPTION_BASE_URL ?? 'https://api.prod.adaptionlabs.ai/api/v1'`, `process.env.ADAPTION_MODEL ?? 'stack/codeclinic'`. Uses `fetch` with `AbortSignal.timeout(15000)`, `response_format: { type: 'json_object' }`, extracts JSON safely (stripping markdown fences if returned), validates with Zod `schema`, returns `{ data, mode, model, latencyMs, usage, fallbackReason }`.

- [ ] **Step 4: Run tests to verify pass**
  Run: `npm test -- tests/adaption/memory.test.ts tests/adaption/client.test.ts`
  Expected: PASS.

- [ ] **Step 5: Push branch `feat/adaption-engine` and open PR #2**

---

### Task 5: 4-Agent Clinical Rounds & Orchestrator (`PR #3: feat/multi-agent-rounds`)

**Files:**
- Create: `src/lib/agents/triage.ts`
- Create: `src/lib/agents/testbench.ts`
- Create: `src/lib/agents/socratic.ts`
- Create: `src/lib/agents/verifier.ts`
- Create: `src/lib/agents/orchestrator.ts`
- Test: `tests/agents/orchestrator.test.ts`

**Interfaces:**
- Consumes: `runner.ts`, `catalog.ts`, `socratic-leak.ts`, `memory.ts`, `client.ts`.
- Produces:
  - `runTriageAgent(input): Promise<AgentExecution<TriageOutput>>`
  - `runTestBenchAgent(input): Promise<AgentExecution<TestBenchOutput>>`
  - `runSocraticAgent(input): Promise<AgentExecution<SocraticOutput>>`
  - `runVerifierAgent(input): Promise<AgentExecution<VerifierOutput>>`
  - `runDiagnosisPipeline(input: { code: string; functionName: string; caseId?: string; studentProfile: StudentMemoryProfile; onEvent?: (e: ClinicStreamEvent) => void }): Promise<DiagnosisSessionResult>`
  - `runVerificationPipeline(input: { code: string; functionName: string; caseId?: string; studentProfile: StudentMemoryProfile; hintsUsed: number; customTests?: Array<{ label: string; args: unknown[]; expected: unknown }>; onEvent?: (e: ClinicStreamEvent) => void }): Promise<VerificationSessionResult>`

- [ ] **Step 1: Write failing multi-agent pipeline tests in `tests/agents/orchestrator.test.ts`**
  - `runs Triage -> TestBench -> Socratic in order and emits typed handoff events for closure-timer-queue`
  - `triggers agent_retry from TestBench back to Triage when initial counterexamples pass unexpectedly, bounded to 1 retry`
  - `enforces No-Solution-Leak guardrail on Socratic output even when model tries to leak solution`
  - `detects hardcoded fix in VerifierAgent when seed tests pass but hidden tests fail` *(Review Focus #3)*
  - `awards mastery delta and updates StudentMemoryProfile when genuine fix passes both seed and hidden tests`

- [ ] **Step 2: Run test to verify failure**
  Run: `npm test -- tests/agents/orchestrator.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement the 4 agents + `orchestrator.ts`**
  - Each agent builds a rich, deterministic clinical baseline (AST/pattern signals, real sandbox counterexamples, visual step diagrams tailored to `MisconceptionCategory`) and enriches/generates via `callAdaptionJson` with `memoryContext` when Adaption is live.
  - `orchestrator.ts` coordinates sequential + retry handoffs and invokes `onEvent` at every boundary (`adaption_memory_loaded`, `agent_start`, `agent_handoff`, `agent_retry`, `agent_complete`, `session_complete`).

- [ ] **Step 4: Run test to verify pass**
  Run: `npm test -- tests/agents/orchestrator.test.ts`
  Expected: PASS.

- [ ] **Step 5: Push branch `feat/multi-agent-rounds` and open PR #3**

---

### Task 6: Streaming API Routes & Vercel Custom Metrics (`PR #4: feat/clinic-api-routes`)

**Files:**
- Create: `src/app/api/clinic/diagnose/route.ts`
- Create: `src/app/api/clinic/verify/route.ts`
- Create: `src/app/api/clinic/status/route.ts`
- Test: `tests/api/clinic-routes.test.ts`

**Interfaces:**
- Consumes: `runDiagnosisPipeline`, `runVerificationPipeline`, `getAdaptionStatus`, `DiagnoseRequestSchema`, `VerifyRequestSchema`, `metric` from `@vercel/functions`.
- Produces:
  - `POST /api/clinic/diagnose` (`text/event-stream`, `maxDuration = 60`)
  - `POST /api/clinic/verify` (`application/json`, `maxDuration = 60`)
  - `GET /api/clinic/status` (`application/json`)

- [ ] **Step 1: Write failing API route tests in `tests/api/clinic-routes.test.ts`**
  - `GET /api/clinic/status returns sanitized config without any API key`
  - `POST /api/clinic/diagnose returns 400 on invalid payload`
  - `POST /api/clinic/diagnose streams SSE events ending with session_complete for curated case`
  - `POST /api/clinic/diagnose returns structured syntax diagnostic without 500 on broken JS` *(Review Focus #5)*
  - `POST /api/clinic/verify flags hardcoding and returns updatedProfile on valid fix`

- [ ] **Step 2: Run test to verify failure**
  Run: `npm test -- tests/api/clinic-routes.test.ts`
  Expected: FAIL.

- [ ] **Step 3: Implement the 3 route handlers with `metric()` instrumentation**
  Emit `clinic.diagnose.runs`, `clinic.diagnose.duration_ms`, `clinic.verify.runs`, `clinic.verify.duration_ms` with bounded tags `{ outcome, mode, category }`. Never pass raw code or student IDs in metric tags.

- [ ] **Step 4: Run tests to verify pass**
  Run: `npm test -- tests/api/clinic-routes.test.ts`
  Expected: PASS.

- [ ] **Step 5: Push branch `feat/clinic-api-routes` and open PR #4**

---

### Task 7: CodeClinic Studio UI (3-Pane Live Multi-Agent Interface) (`PR #5: feat/codeclinic-studio-ui`)

**Files:**
- Create: `src/app/layout.tsx`, `src/app/globals.css`, `src/app/page.tsx`
- Create: `src/components/clinic/ClinicStudio.tsx`
- Create: `src/components/clinic/CodeWorkbench.tsx`
- Create: `src/components/clinic/AgentRoundsPanel.tsx`
- Create: `src/components/clinic/SocraticMentorPanel.tsx`
- Create: `src/components/clinic/AdaptionMemoryPanel.tsx`

**Interfaces:**
- Consumes: `/api/clinic/diagnose` (SSE), `/api/clinic/verify`, `/api/clinic/status`, public case metadata from `src/lib/cases/catalog.ts` (never importing `referenceSolution` in client components!).
- Produces: Complete accessible, responsive 3-pane studio with dark/light toggle, `aria-live="polite"` agent status stream, keyboard-navigable case & hint tabs, visual mental-model step diagram, and native `<dialog>` Adaption Context Inspector.

- [ ] **Step 1: Retrieve `modern-web-guidance` guides (`tabs`, `dark-mode-toggle`, `dialog`, `accessibility`) before writing CSS/UI**
- [ ] **Step 2: Implement clinical design system (`globals.css`, `layout.tsx`)**
  Clinical surgical-teal (`#14b8a6` / `#0d9488`), deep slate canvas, amber diagnostic highlights, emerald verified states, crisp monospace code typography (`JetBrains Mono` / `IBM Plex Sans`), `color-scheme: light dark`, zero visual clutter.
- [ ] **Step 3: Implement the 5 client components + server `page.tsx`**
  - `page.tsx` passes sanitized public clinical cases (`stripReferenceSolutions`) and initial `getAdaptionStatus()` to `ClinicStudio`.
  - Follow Vercel React Best Practices: direct icon imports from `lucide-react`, derived state during render, `useId()` for ARIA/tab wiring, `localStorage` versioned key `codeclinic.profile.v1`.
- [ ] **Step 4: Verify production build & typecheck**
  Run: `npm run typecheck && npm run build && npm test`
  Expected: Zero TypeScript errors, clean Next.js production build, all Vitest suites passing.
- [ ] **Step 5: Push branch `feat/codeclinic-studio-ui` and open PR #5**

---

### Task 8: Production Vercel Deployment, E2E Browser Audit & README (`PR #6: chore/polish-and-docs`)

**Files:**
- Create: `README.md`
- Modify: Any polish/responsive fixes found during live browser verification.

- [ ] **Step 1: Create/link Vercel project under `delat` connected to `Peanut-Butter-Arc/codeclinic`, configure `ADAPTION_API_KEY` / `ADAPTION_BASE_URL` / `ADAPTION_MODEL` env vars**
- [ ] **Step 2: Deploy to production on Vercel and run full live E2E check via browser subagent**
  Verify: landing load, 1-click case run, live 4-agent SSE stream, Tier 1→2→3 progressive hints, interactive diagram, intentional hardcoding rejection, real fix verification, Mastery update, and "Inspect Adaption Context" dialog — zero console errors, responsive desktop + mobile.
- [ ] **Step 3: Write `README.md` with Mermaid architecture diagram, live Vercel link, Adaption/Vixentio/Prelint sections, and setup instructions**
- [ ] **Step 4: Push branch `chore/polish-and-docs` and open PR #6 (final Prelint review!)**

---

## Self-Review Check

- **Spec coverage:** Every requirement in `docs/SPEC.md` and `docs/ADRS.md` (5 clinical cases, custom JS mode, `vm` sandbox `<= 250ms`, No-Solution-Leak guardrail, single Adaption client with honest fallback, 4 collaborating agents + retry loop, SSE streaming, Vercel Custom Metrics, 3-pane UI + Adaption Context Inspector) maps directly to Tasks 1–8.
- **Type consistency:** Schemas and signatures (`runStudentFunction`, `enforceNoSolutionLeak`, `callAdaptionJson`, `buildAdaptionMemoryContext`, `runDiagnosisPipeline`, `runVerificationPipeline`) match cleanly across all tasks.
- **Review Focus coverage:** All 5 failure modes are explicitly pinned with failing-first TDD tests in Tasks 2, 3, 4, 5, and 6.
