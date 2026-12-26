# CodeClinic — Devpost Submission Package & Demo Script

**Hackathon:** ForgeHacks December 2026  
**Track:** AI + Education  
**Target Sponsors:** Adaption · Vixentio · Prelint  
**Repository:** [github.com/Peanut-Butter-Arc/codeclinic](https://github.com/Peanut-Butter-Arc/codeclinic)  
**Live Demo:** [codeclinic-delat2.vercel.app](https://codeclinic-delat2.vercel.app)

> Every architectural claim, file path, test count, and feature below is grounded in the verified `CodeClinic` codebase and production Next.js build.

---

## 1. Quick Devpost Form Fields

Copy and paste these fields directly into the Devpost submission form:

| Field | Value |
|---|---|
| **Project Name** | `CodeClinic` |
| **Tagline** *(54 / 60 chars)* | `A 4-agent debugging clinic that teaches, never spoils.` |
| **Elevator Pitch** *(137 / 140 chars)* | `4 AI agents diagnose JS bugs in a 250ms VM sandbox, coach with zero-leak Socratic hints, catch hardcoding, and adapt via Adaption memory.` |
| **Official Track** | `AI + Education` |
| **Sponsor Prizes to Select** | `Adaption`, `Vixentio`, `Prelint` |
| **Built With Tags** | `next.js`, `react`, `typescript`, `tailwindcss`, `zod`, `vitest`, `node.js`, `vercel`, `adaption`, `vixentio`, `prelint`, `server-sent-events` |

### Links ("Try it out")
- **Live Demo:** `https://codeclinic-delat2.vercel.app`
- **GitHub Repo:** `https://github.com/Peanut-Butter-Arc/codeclinic`

---

## 2. Full Devpost Project Story

*(Ready to copy and paste directly into the Devpost "About the project" Markdown editor.)*

### Inspiration

Ask any CS educator what changed most after LLMs entered the classroom, and you'll hear the same story: students paste buggy code into a generic chatbot, copy the fixed function back, pass the autograder, and walk away with the **exact same broken mental model**—whether it's `var` loop closure capture, shallow reference aliasing, off-by-one binary search bounds, stale state snapshots, or falsy-zero recursion base cases.

We call this the **copy-paste AI answer trap**. The issue isn't that AI is too weak at debugging—it's that single-prompt chat interfaces are designed to optimize for *giving the answer fastest*, not *repairing how a student thinks*.

**CodeClinic** flips AI coding assistance from an *answer vending machine* into an interactive **multi-agent debugging clinic**.

### What it does

In one click—with zero login wall—students and judges can open any of **5 realistic JavaScript clinical cases** or switch to **Custom JS mode** (`caseId: "custom"`) to paste their own function and optional JSON test specs (up to 10 cases):

| Case | Function | Misconception Category | Bug Pattern | Visible / Hidden Tests |
|---|---|---|---|---|
| **The Loop Closure Trap** *(beginner)* | `buildTimerQueue` | `CLOSURE_CAPTURE_LOOP` | `var` loop counter shared across all closures after loop exits | 3 / 3 |
| **Silent Reference Aliasing** *(intermediate)* | `previewCartDiscount` | `MUTATION_ALIASING` | `slice()` copies object references, corrupting original cart prices | 3 / 3 |
| **Off-By-One Binary Search** *(intermediate)* | `binarySearchIndex` | `BOUNDARY_OFF_BY_ONE` | `while (low < high)` with `high = mid` skips `low === high` | 3 / 4 |
| **Stale Snapshot Transfer** *(intermediate)* | `applyLedgerTransfers` | `STATE_STALE_SNAPSHOT` | Reading pre-batch snapshot clobbers updates and overdraft checks | 3 / 3 |
| **Falsy Zero & Base Case Trap** *(advanced)* | `minTreeDepth` | `RECURSION_BASE_CASE` | `!root.val` drops `val: 0` nodes and `Math.min` picks missing branches | 3 / 4 |

Clicking **Run Clinical Rounds** kicks off a live **4-Agent Clinical Rounds Protocol** streamed over Server-Sent Events (SSE):

1. **`TriageAgent`** inspects the code's structure and the student's Adaption memory context to classify the exact `MisconceptionCategory`, highlight suspect line numbers directly in the editor gutter, and describe the broken mental model.
2. **`TestBenchAgent`** executes minimal counterexamples inside an isolated **`node:vm` sandbox (`<= 250ms` timeout)**. If a failure can't be reproduced on the first pass, it fires a bounded **`agent_retry` handoff** (`maxRetries = 1`) back to `TriageAgent` with concrete execution evidence.
3. **`SocraticMentorAgent`** builds a **3-tier progressive Socratic ladder**—**Tier 1: Observe** (observation question), **Tier 2: Mental Model** (broken vs. target model contrast), and **Tier 3: Scaffold** (constrained `/* TODO */` micro-scaffold)—plus an **Interactive Mental-Model Trace** step diagram. Every output passes through a deterministic **Zero-Leak Guardrail (`ADR-001`)** that intercepts and scrubs leaked solutions before the student sees them.
4. **`VerifierAgent`** runs when the student edits their code and clicks **Verify My Fix**. It checks **both visible counterexamples and hidden generalization edge cases** (32 curated tests total across the 5 cases). Hardcoded shortcuts that only match visible inputs trigger `Hardcoding Detected — Mastery Withheld` (`hardcodingDetected: true`, `+0` pts). Genuine fixes earn a hint-weighted **Mastery Delta** (`+28` base + `+6` first-try bonus at 0 hints down to `+10` at 3 hints) and persist into the student's **Adaption Learning Memory** (`codeclinic.profile.v1`).

Students and judges can also open **Inspect Adaption Context** at any time to see the exact `promptSummary`, JSON `AdaptionMemoryContext`, model/host status, security notice, and misconception history injected into inference calls.

### How we built it

**Core Stack:** Next.js `15.5` (App Router), React `19`, TypeScript (strict mode), Tailwind CSS v4, Zod (`3.24`), Vitest (`3.2`), `lucide-react`, `@vercel/functions` (`^3.9.0`), Node.js `node:vm`, deployed on **Vercel**.

#### Architecture & End-to-End Pipeline
- **3-Pane Clinical Studio UI (`src/components/clinic/*`):**
  - `ClinicStudio.tsx` manages live SSE parsing (`parseSseFrames`), abort cleanup, keyboard-roving tabs, light/dark theme toggle (`color-scheme` meta + CSS `light-dark()`), and centralized `aria-live="polite"` / `aria-live="assertive"` screen-reader regions.
  - `CodeWorkbench.tsx` pairs a synchronized line-numbered dark editor with amber suspect-line gutter highlights, Custom JS inputs, and the visible test contract.
  - `AgentRoundsPanel.tsx` displays the 4-agent stepper graph, live typed SSE event stream, retry-handoff badge, and sandbox counterexample traces.
  - `SocraticMentorPanel.tsx` renders the `ADR-001` guardrail badge, progressive Tier 1→2→3 tabs, interactive step-by-step mental-model trace diagram, and verification report card.
  - `AdaptionMemoryPanel.tsx` shows 5-category `<progress>` mastery bars, first-try fix rate, preferred hint style (`visual`, `verbal`, `trace-first`), and a native `<dialog closedby="any">` **Adaption Context Inspector** (with pointer-bounds fallback for browsers without `closedBy`).
- **Typed API & Observability (`src/app/api/clinic/*`):**
  - `POST /api/clinic/diagnose` (`runtime = 'nodejs'`, `maxDuration = 60`) streams Zod-validated `ClinicStreamEvent` frames (`adaption_memory_loaded`, `agent_start`, `agent_handoff`, `agent_retry`, `agent_complete`, `session_complete`, `session_error`).
  - `POST /api/clinic/verify` executes visible + hidden suites via `VerifierAgent` and returns the updated student profile.
  - `GET /api/clinic/status` exposes safe metadata (`mode`, `model`, `baseUrlHost`) without secrets.
  - Route handlers emit low-cardinality **Vercel Custom Metrics** via `metric()` from `@vercel/functions` (`clinic.diagnose.runs`, `clinic.diagnose.duration_ms`, `clinic.verify.runs`, `clinic.verify.duration_ms`) with bounded tags (`outcome`, `mode`, `category`)—zero raw code or PII.
- **Hardened Sandbox (`src/lib/sandbox/runner.ts`, `ADR-002`):**
  - Fresh null-prototype `node:vm` context with `codeGeneration: { strings: false, wasm: false }`, zero host globals (`process`, `require`, `fetch`, `fs`, `Buffer`, `globalThis`), static denylist pre-check, in-VM deletion of `Proxy` and `Reflect`, hardened `stripComments`, hard `<= 250ms` timeout, in-VM value/error/trace normalization capped by `MAX_NORMALIZE_NODES = 10_000` (`MAX_NORMALIZE_DEPTH = 32`, `MAX_ARRAY_LENGTH = 10_000`, `MAX_TRACE_ENTRIES = 40`), and `isHostTimeoutError` anti-spoofing.
- **Deterministic Socratic Guardrail (`src/lib/guardrails/socratic-leak.ts`, `ADR-001`):**
  - `enforceNoSolutionLeak` strips leaked full function declarations and high-overlap code (`TOKEN_OVERLAP_THRESHOLD = 0.72`), requires genuine constrained blanks (`/* TODO */`) in Tier 3, sanitizes `diagramSteps[].title`, and flags `forbiddenLeakDetected: true` when an interception occurs.
- **Accessibility & Modern Web Standards (`src/app/globals.css`, `src/app/layout.tsx`):**
  - Semantic landmarks, skip link, roving-tabindex tabs, native `<dialog>` light-dismiss, high-contrast dual-theme tokens including WCAG AA light-mode `--accent: #0f766e`, and `IBM Plex Sans` + `JetBrains Mono` typography.

#### Sponsor Integrations

- **Adaption — Self-Improving Inference & Memory (`ADR-003`, `ADR-005`):**
  All inference flows through a single OpenAI-compatible gateway (`src/lib/adaption/client.ts`) targeting `ADAPTION_BASE_URL` (default `https://api.prod.adaptionlabs.ai/api/v1`) and `ADAPTION_MODEL` (default `stack/codeclinic`) with server-only `ADAPTION_API_KEY`. On every diagnosis and verification call, `buildAdaptionMemoryContext` (`src/lib/adaption/memory.ts`) injects the student's recurring misconceptions, mastery scores, first-try fix rate, and preferred hint style from `codeclinic.profile.v1`. Placeholder or missing keys are cleanly detected so the app reports `mode: "adaption-live"` when Adaption is connected and honestly surfaces `mode: "clinical-offline-fallback"` (deterministic AST + clinical synthesis) otherwise—never faking live responses or exposing API keys.
- **Vixentio — Multi-Agent Coding Coordination (`ADR-004`):**
  Instead of one monolithic prompt, `src/lib/agents/orchestrator.ts` coordinates 4 specialized coding agents (`triage.ts`, `testbench.ts`, `socratic.ts`, `verifier.ts`) across strict Zod-validated inter-agent contracts (`src/lib/types/clinic.ts`). Every handoff is streamed live as a typed SSE frame, including bounded `TestBenchAgent → TriageAgent` `agent_retry` recovery loops (`maxRetries = 1`) and `VerifierAgent` anti-hardcoding checks against server-only hidden tests (`referenceSolution` and `hiddenTests` never leave the server via `stripReferenceSolutions`).
- **Prelint — Product-Intent & Drift Guardrails (`docs/SPEC.md`, `docs/ADRS.md`):**
  We treated architectural intent as executable engineering rules, codifying **`ADR-001` through `ADR-006`** before building: zero solution leakage (`ADR-001`), isolated `node:vm` sandbox only (`ADR-002`), single Adaption gateway (`ADR-003`), typed multi-agent handoffs & retries (`ADR-004`), secret isolation (`ADR-005`), and stateless serverless persistence + bounded Vercel metrics (`ADR-006`). Every guardrail is paired with targeted Vitest regression tests (`tests/guardrails/socratic-leak.test.ts`, `tests/sandbox/runner.test.ts`, `tests/adaption/client.test.ts`, `tests/agents/orchestrator.test.ts`).

### Challenges we ran into

1. **Preventing host-side `node:vm` 250ms timeout bypasses (Infinite getters & exponential DAG DoS):**
   Running student code with a `250ms` VM timeout stops `while (true) {}`, *until* the student returns a cyclic/exponentially nested object graph or a malicious getter that triggers work during **host-side** serialization, equality checks, or error inspection—bypassing the VM timer completely. We moved value, error, and trace normalization **inside** the VM under a shared `MAX_NORMALIZE_NODES = 10_000` budget, deleted `Proxy` and `Reflect` inside the VM context, hardened `stripComments`, and added `isHostTimeoutError` anti-spoofing so user-thrown fake timeout objects can't mislead error handling. That module alone now has **34 security & edge-case tests**.
2. **Closing a subtle Tier-3 Socratic leak bypass (`// TODO` laundering):**
   During guardrail testing, we realized an LLM could obey the surface rule *"include a TODO comment in Tier 3"* by outputting the **verbatim reference solution** and simply appending `// TODO` at the end. We hardened `enforceNoSolutionLeak` in `src/lib/guardrails/socratic-leak.ts` to catch intact reference-token payloads even when a trailing `// TODO` is present, and extended sanitization to `diagramSteps[].title` so solutions can't sneak into step headings either.
3. **Handling split `\r\n` TCP chunks and premature SSE closes without stuck UI spinners:**
   Real HTTP streams can split `\r\n` frame delimiters right between chunks, or close before emitting a terminal `session_complete` / `session_error` event. In `ClinicStudio.tsx`, we updated `parseSseFrames` to hold back a trailing lone `\r` across chunk boundaries, flush any final non-terminated frame on EOF, track `hasTerminalEvent` so dropped streams immediately surface a retryable error instead of spinning forever, and clean up active `AbortController` streams on case switches and unmount.

### Accomplishments that we're proud of

- **88 / 88 passing automated Vitest tests across 8 suites** (in ~4.8s):
  - `tests/sandbox/runner.test.ts` — 34 tests (security, timeouts, normalization caps, anti-spoofing)
  - `tests/guardrails/socratic-leak.test.ts` — 12 tests (Tier 1/2 blocking, Tier 3 `// TODO` laundering, diagram sanitization)
  - `tests/types/clinic.test.ts` — 10 tests (Zod schemas & inter-agent contracts)
  - `tests/api/clinic-routes.test.ts` — 10 tests (SSE streaming, verify, status, metrics)
  - `tests/agents/orchestrator.test.ts` — 8 tests (4-agent pipeline & bounded `agent_retry`)
  - `tests/adaption/memory.test.ts` — 6 tests (`codeclinic.profile.v1`, mastery deltas, first-try bonus)
  - `tests/adaption/client.test.ts` — 4 tests (gateway validation, placeholder-key fallback, secret scrubbing)
  - `tests/cases/catalog.test.ts` — 4 tests (curated reference solutions pass; buggy code fails)
- **Strict 0-error TypeScript** (`tsc --noEmit`) across the entire app, tests, and API routes.
- **Clean 142 kB Next.js production build** deployed live on Vercel with zero writable-disk state and zero login friction.
- **Zero-leak Socratic coaching** backed by a deterministic post-processor rather than hopeful prompt wording alone.
- **Real anti-hardcoding catch** using server-only hidden generalization tests that deny mastery credit on visible-only cheats.
- **Genuine multi-agent `agent_retry` protocol** streamed live over SSE with transparent Adaption context inspection and honest live vs. offline-fallback reporting.

### What we learned

- **Pedagogical invariants require deterministic code, not just better prompts.** Asking an LLM "please don't give the answer" fails reliably under pressure; wrapping it in `enforceNoSolutionLeak` makes "no spoilers" a testable guarantee.
- **Sandboxing JavaScript means guarding the *boundary*, not just `eval()`.** Serialization, getters, prototypes, `Proxy`/`Reflect`, and error objects matter just as much as the execution timeout.
- **Transparency builds judge and student trust.** Explicitly labeling `adaption-live` vs. `clinical-offline-fallback` and letting users open the exact injected memory payload turns AI adaptation from a black box into a teachable tool.
- **Writing ADRs before coding pays off fast.** Having `ADR-001` through `ADR-006` in `docs/ADRS.md` kept our multi-agent contracts, security review, and UI polish tightly aligned with product intent.

### What's next for CodeClinic

- **Instructor Misconception Heatmaps:** Aggregate anonymized `MisconceptionCategory` trends and hint-tier friction points across cohorts so professors see *which* mental model broke before the next lecture.
- **Multi-Language Isolated Sandbox Workers:** Extend beyond JavaScript to Python, Java, and C++ using ephemeral containerized execution workers while keeping the exact same 4-agent Clinical Rounds protocol.
- **Expanded Clinical Case Packs:** Curate tracks for async/promises, React hooks/closures, SQL joins, and data structures—plus instructor-authored custom case packs with hidden test suites.
- **Adaption Stack Fine-Tuning Loop:** Feed anonymized misconception-repair traces (hint efficiency + first-try outcomes) back into custom **Adaption** stacks so coaching adapts not only per student, but across entire curricula.

---

## 3. 2:30-Minute Demo Video Script (Max 3:00 Limit — Shot-by-Shot)

> **Recording Tip (International Judges):** Record in **English voiceover** for maximum judge clarity (or record in Spanish using the *Guion de Voz* column with crisp **English subtitles** turned on / burned in). Total target runtime: **2:35** (25 seconds under the 3:00 limit).
>
> **UI Controls:** All live demo shortcuts (**Launch Live 4-Agent Demo**, **Run Clinical Rounds**, **Test Hardcoded Cheat**, **Verify My Fix**, **Unlock Tier 1 / 2 / 3**, **Inspect Adaption Context**, **Next Clinical Case**, and the top-right **theme toggle**) are built directly into the deployed studio at `https://codeclinic-delat2.vercel.app`.

| Timestamp | On-Screen Action | Voiceover (English) | Guion de Voz (Español) |
|---|---|---|---|
| **0:00–0:20** | Open `https://codeclinic-delat2.vercel.app` cleanly at 1080p (full-width browser, Dark Mode). Hover briefly over the **5 case tabs** (`The Loop Closure Trap` selected) and the top **Adaption status badge**. | "When students paste buggy code into generic AI chat, they copy back the fix—and never repair the broken mental model. Meet **CodeClinic**: a multi-agent Socratic debugging clinic that diagnoses bugs, guides discovery without spoiling answers, and remembers what each student struggles with." | "Cuando los estudiantes pegan código con bugs en un chat de IA genérico, solo copian la solución—y nunca corrigen su modelo mental. Conoce **CodeClinic**: una clínica de depuración socrática multi-agente que diagnostica errores, guía sin regalar respuestas y recuerda en qué se equivoca cada estudiante." |
| **0:20–1:05** | Click **"Launch Live 4-Agent Demo"** *(or **"Run Clinical Rounds"** on `The Loop Closure Trap`)* and watch the SSE stream run in real time. Point cursor to: (1) amber suspect-line highlights (`var i`) in **Code Workbench**, (2) the 4-agent stepper (`TriageAgent` → `TestBenchAgent` → `SocraticMentorAgent`) and live SSE event log + counterexample trace table in **Clinical Rounds Pipeline** (highlighting `<= 250ms` isolated VM output). | "Instead of one black-box prompt, **CodeClinic** streams a real 4-agent **Clinical Rounds Protocol** over SSE. First, `TriageAgent` flags the `CLOSURE_CAPTURE_LOOP` misconception and highlights the suspect lines. Next, `TestBenchAgent` proves the bug inside a locked-down `node:vm` sandbox—250ms hard timeout, zero host globals—producing minimal failing counterexamples. And if a repro ever misses, it fires a bounded `agent_retry` handoff back to `TriageAgent`. Then `SocraticMentorAgent` builds a progressive coaching ladder." | "En lugar de un solo prompt opaco, **CodeClinic** transmite por SSE un protocolo real de **4 agentes**. Primero, `TriageAgent` detecta `CLOSURE_CAPTURE_LOOP` y resalta las líneas sospechosas. Luego, `TestBenchAgent` prueba el error en un sandbox `node:vm` aislado—límite estricto de 250ms, sin globales del host—generando contraejemplos mínimos. Si no reproduce el fallo, lanza un `agent_retry` acotado hacia `TriageAgent`. Después, `SocraticMentorAgent` prepara la guía progresiva." |
| **1:05–1:45** | Focus on **Socratic Mentor & Verification**. Point to the green **`ADR-001 Guardrail Active — Zero Solution Leaks`** badge. Click **Unlock Tier 1**, then **Unlock Tier 2** (pause briefly on the **Current Broken Model** vs. **Target Mental Model** cards), then **Unlock Tier 3** (show the `/* TODO */` scaffold—no copy-paste answer!). Click **Next trace step** twice through the **Interactive Mental-Model Trace** diagram. | "Every hint passes through our deterministic **ADR-001 No-Solution-Leak guardrail**—blocking full solutions even if an LLM tries to sneak a verbatim fix behind a trailing `// TODO`. Tier 1 asks an observation question. Tier 2 contrasts the broken vs. target mental model. Tier 3 only unlocks a constrained `/* TODO */` scaffold, paired with an interactive step-by-step trace diagram showing why `var i` ends up capturing the final index on every closure." | "Cada pista pasa por nuestro guardrail determinista **ADR-001 Zero-Leak**, que bloquea soluciones completas incluso si un LLM añade un `// TODO` al final. El Nivel 1 hace una pregunta de observación. El Nivel 2 contrasta el modelo mental erróneo con el correcto. El Nivel 3 solo desbloquea una plantilla con `/* TODO */`, acompañada de un diagrama interactivo paso a paso que muestra por qué `var i` termina capturando el índice final." |
| **1:45–2:15** | First click **"Test Hardcoded Cheat"** *(or paste a visible-only shortcut in `buildTimerQueue`, e.g., `if (tasks.length === 3) return ['0:alpha','1:beta','2:gamma']; if (tasks.length === 1) return ['0:solo']; return [];`)* → click **"Verify My Fix"**. Hold 3 seconds on the red **`Hardcoding Detected — Mastery Withheld`** card (`3/3` visible vs. failing hidden tests, `+0 pts`). Then click **Reset Case** (or replace `var i` → `let i` and `var j` → `let j`) → click **"Verify My Fix"**. Hold on the green **`Fix Verified Across All Tests`** card and updated **Adaption Learning Memory** mastery bar at the bottom. | "What if a student tries to game the grader? Watch this: hardcoded outputs pass all visible checks—and `VerifierAgent` immediately catches them against server-only hidden generalization tests, withholding mastery credit. Now let's fix the real mental model—changing `var` to block-scoped `let`—and click **Verify My Fix**. All visible and hidden tests pass, mastery jumps up, and **Adaption** records the attempt." | "¿Y si un estudiante intenta hacer trampa? Un retorno hardcodeado pasa los casos visibles—pero `VerifierAgent` lo detecta al instante con pruebas ocultas de generalización y retiene el crédito de maestría. Ahora arreglamos el concepto real—cambiando `var` por `let`—y hacemos clic en **Verify My Fix**. Todas las pruebas visibles y ocultas pasan, sube la maestría y **Adaption** registra el progreso." |
| **2:15–2:35** | Click **"Inspect Adaption Context"** in the header to open the modal. Briefly scroll to show **`Inference Mode`**, **`Model / Stack`**, **`ADAPTION_API_KEY` server-only note**, **`promptSummary`**, and the **Recent Misconception History** table. Close the modal, click the **theme toggle** (top right) to briefly flash crisp **Light Mode**, and stop on the full 3-pane workspace. | "Judges can inspect everything **Adaption** injects via the Context Inspector—with honest live vs. offline-fallback reporting and zero API keys exposed to the client. Accessible in both dark and light mode, backed by 88 passing Vitest tests, strict TypeScript, and ADR guardrails. Try **CodeClinic** live on Vercel—no login required." | "Los jueces pueden inspeccionar exactamente qué inyecta **Adaption** desde el Inspector de Contexto—con reporte honesto de modo live u offline y cero llaves expuestas al cliente. Accesible en modo oscuro y claro, respaldado por 88 pruebas Vitest, TypeScript estricto y guardrails ADR. Prueba **CodeClinic** en vivo en Vercel—sin iniciar sesión." |

---

## 4. Devpost Gallery Screenshots (Ready to Upload from `docs/screenshots/`)

5 crisp Retina (`1440×900 @2x`) screenshots are already captured in `docs/screenshots/` and ready to drag-and-drop into Devpost in exact story order:

| # | File in `docs/screenshots/` | Exact Ready-to-Paste Caption |
|---|---|---|
| **1** | `docs/screenshots/01-hero-studio.png` | `CodeClinic Studio landing view (Dark Mode): value proposition overview, 5 instant-demo clinical cases + Custom JS mode, isolated JS Code Workbench, 4-Agent Clinical Rounds Pipeline, and ADR-001 Socratic Mentor.` |
| **2** | `docs/screenshots/02-live-clinical-rounds.png` | `Live 4-agent Clinical Rounds diagnosis over SSE: TriageAgent highlights suspect lines, TestBenchAgent proves the bug inside a <=250ms node:vm sandbox, and SocraticMentorAgent renders Tier 1→3 hints plus an interactive Mental-Model Trace without spoiling the fix.` |
| **3** | `docs/screenshots/03-anti-hardcoding-catch.png` | `1-click Judge Demo ("Test Hardcoded Cheat"): VerifierAgent runs server-only hidden generalization edge cases, immediately intercepting visible-only hardcoded shortcuts (3/3 visible vs. 0/3 hidden) and withholding mastery credit (+0).` |
| **4** | `docs/screenshots/04-verified-mastery-and-adaption.png` | `Fixing the real mental model (var → let) passes every visible and hidden check ("Mental Model Verified"), awarding hint-weighted mastery credit that updates the Clinical Mastery Index ring and codeclinic.profile.v1 Adaption memory.` |
| **5** | `docs/screenshots/05-adaption-context-inspector.png` | `Full transparency via the native <dialog> Adaption Context Inspector (shown in crisp WCAG AA Light Mode): inspect the exact student memory prompt, model/stack host, honest live vs. offline-fallback badge, and recent misconception history.` |

---

## 5. Optional Prelint "Best Prelint Catch" Social Post Template (X / LinkedIn)

> **Deadline:** Submit before **December 27, 2026 at 12:00 PM EST (11:00 AM CST)**.  
> **Rule:** Never post a made-up PR catch! Replace the bracketed placeholder strictly with a **real** finding Prelint flags on your PR.

### Exact 3-Step Setup Instructions
1. **Claim credits:** Sign up / log in at Prelint and redeem promo code **`FORGEDEC26`** for your hackathon credits.
2. **Install on repo:** Connect the Prelint GitHub App to **`Peanut-Butter-Arc/codeclinic`** and open a real pull request (for example, a small feature or refactor touching `src/lib/guardrails/socratic-leak.ts`, `src/lib/sandbox/runner.ts`, or `src/components/clinic/*`) so Prelint reviews it against `docs/SPEC.md` and `docs/ADRS.md`.
3. **Share the real catch:** Screenshot Prelint's inline PR comment + link to the PR, post it publicly using one of the templates below (tagging Prelint and ForgeHacks), and submit the post link per the hackathon sponsor instructions before **Dec 27, 12:00 PM EST (11:00 AM CST)**.

### X (Twitter) Template *(adjust to stay <= 280 chars after pasting your real catch)*
```text
Shipped CodeClinic for ForgeHacks Dec 2026 — a 4-agent Socratic debugging clinic guarded by ADR-001 to ADR-006.

Best @Prelint catch on our PR: [1-sentence summary of the real drift/bug Prelint caught against docs/ADRS.md].

Saved us before shipping to judges!
Repo: https://github.com/Peanut-Butter-Arc/codeclinic
#ForgeHacks #Prelint #AI
```

### LinkedIn Template
```text
Built CodeClinic for ForgeHacks December 2026 (AI + Education track) — a 4-agent Socratic debugging clinic that diagnoses JavaScript misconceptions in a <=250ms node:vm sandbox, blocks copy-paste spoilers (ADR-001), catches hardcoded answers with hidden tests, and remembers recurring student bugs via Adaption.

We codified our non-negotiable product intent and security rules in docs/SPEC.md and docs/ADRS.md (ADR-001 through ADR-006) and connected Prelint to Peanut-Butter-Arc/codeclinic to catch drift on pull requests.

Our favorite real Prelint catch before demo day:
• PR: [link to your real PR]
• What Prelint flagged: [describe the exact real issue Prelint caught—e.g., guardrail drift, secret/sandbox boundary, or spec mismatch]
• Why it mattered: [1 sentence on how fixing it improved reliability, pedagogy, or security]

Live demo: https://codeclinic-delat2.vercel.app
Source & ADRs: https://github.com/Peanut-Butter-Arc/codeclinic

#ForgeHacks #AIEducation #Prelint #Adaption #Vixentio #DeveloperTools
```
