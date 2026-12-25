# CodeClinic — Product & Technical Specification

**Track:** AI + Education (ForgeHacks December 2026)  
**Target Sponsors:** Adaption (Self-Improving Inference & Memory), Vixentio (Multi-Agent Coding Coordination), Prelint (Product-Intent & Drift Guardrails)  
**Deployment Target:** Vercel (Next.js App Router, TypeScript)

---

## 1. Problem & Vision

Students learning to program routinely paste broken code into generic AI chat tools, copy the fixed code back, and pass their assignment without ever repairing the **broken mental model** that caused the bug (for example: JavaScript `var` loop closures, reference aliasing on nested objects, binary search boundary invariants, async stale state, or recursion base cases).

**CodeClinic** flips AI coding assistance from an *answer vending machine* into an **interactive multi-agent debugging clinic**:

1. Instead of a single chatbot prompt, **4 specialized coding agents** run a visible, deterministic-plus-AI **Clinical Rounds Protocol** over the student's code.
2. Instead of dumping the full fix, the **Socratic Mentor Agent** enforces a **3-tier progressive learning ladder** backed by live counterexample traces and visual mental-model diagrams.
3. Instead of forgetting the student after each prompt, **Adaption** powers a **continuous learning loop** that remembers recurring misconceptions across sessions and adapts hints, diagrams, and test difficulty automatically.

---

## 2. Core User Flow

1. **Pick a Case or Paste Code:** The student selects one of 5 realistic JavaScript clinical cases (1-click instant demo for judges) or pastes custom JavaScript code.
2. **Live Multi-Agent Clinical Rounds (SSE Streaming):** Clicking **"Run Clinical Rounds"** streams live lifecycle events from 4 collaborating agents:
   - **Agent 1 — `TriageAgent`**: Runs static/structural inspection + Adaption inference to classify the exact `MisconceptionCategory`, affected line numbers, and broken mental model.
   - **Agent 2 — `TestBenchAgent`**: Synthesizes minimal failing counterexamples and executes them inside a strict isolated sandbox (`<= 250ms` timeout). If the counterexample does not actually reproduce a failure, `TestBenchAgent` issues an explicit **`agent_retry` handoff** back to `TriageAgent` with execution evidence.
   - **Agent 3 — `SocraticMentorAgent`**: Generates a 3-tier progressive Socratic ladder (Tier 1: Observation Question, Tier 2: Mental Model Diagram, Tier 3: Constrained Micro-Scaffold) conditioned on the student's Adaption memory profile and strictly filtered by the No-Solution-Leak guardrail.
3. **Student Edits & Verifies Fix:** The student modifies the code directly in the built-in editor and clicks **"Verify My Fix"**:
   - **Agent 4 — `VerifierAgent`**: Executes the updated code against both the visible failing counterexamples **and** hidden generalization edge cases to detect hardcoding, then computes a **Mastery Delta** and updates the student's **Adaption Adaptive Profile**.
4. **Transparent Adaptation Inspector:** At any time, the student or judge can open **"Inspect Adaption Context"** to view the exact prior-misconception memory payload injected into the Adaption inference request, active model/stack status, and Mastery progression across categories.

---

## 3. Curated Clinical Cases (5 Instant-Demo Cases)

| ID | Title | Misconception Category | Bug Pattern |
|---|---|---|---|
| `closure-timer-queue` | The Loop Closure Trap | `CLOSURE_CAPTURE_LOOP` | `var` binding shared across delayed/callback handlers |
| `cart-discount-mutation` | Silent Reference Aliasing | `MUTATION_ALIASING` | In-place mutation of nested cart items across preview vs original |
| `binary-search-boundary` | Off-By-One Binary Search | `BOUNDARY_OFF_BY_ONE` | `low < high` / `high = mid` skipping final element or looping infinitely |
| `async-balance-ledger` | Stale Snapshot Transfer | `STATE_STALE_SNAPSHOT` | Reading stale balance before applying batched updates |
| `tree-min-depth` | Falsy Zero & Base Case Trap | `RECURSION_BASE_CASE` | Using `\|\|` fallback or wrong base case on leaf/empty nodes |

Custom JavaScript snippets are also supported via `caseId: "custom"` (user supplies code + function name + optional description).

---

## 4. Adaption Integration Specification

- **Endpoint:** OpenAI-compatible Chat Completions API at `process.env.ADAPTION_BASE_URL` (default `https://api.prod.adaptionlabs.ai/api/v1`).
- **Model / Stack:** `process.env.ADAPTION_MODEL` (default `stack/codeclinic`, overridable for any Adaption stack or open-source model hosted on Adaption).
- **Authentication:** Server-only `process.env.ADAPTION_API_KEY`. Never exposed to client bundles, responses, or logs.
- **Continuous Adaptation:** Every diagnosis and verification call injects `buildAdaptionMemoryContext(studentProfile, category)` summarizing recurring misconceptions, first-try fix rate, and hint efficiency.
- **Honest Mode Reporting:** When `ADAPTION_API_KEY` is configured and reachable, responses report `mode: "adaption-live"`. If unconfigured or temporarily unreachable, the system degrades cleanly to `mode: "clinical-offline-fallback"` using deterministic AST + rule-based clinical synthesis and explicitly displays that badge in the UI — never fabricating live Adaption responses.

---

## 5. Non-Goals & Anti-Goals

- **Non-Goals:**
  - Multi-language execution backends (Python/C++ containers) — v1 executes JavaScript cleanly and safely inside Vercel serverless Node runtime.
  - Heavy account login / OAuth wall — judges must be able to run a full multi-agent clinical session in 1 click without creating an account.
- **Anti-Goals (Failure Conditions):**
  - Returning a full copy-paste solution on Tier 1 or Tier 2 hints (violates core educational invariant).
  - Running untrusted student code with `eval()` or host globals exposed.
  - Faking agent steps with static `setTimeout` animations without real agent handoff payloads and sandbox execution.
  - Crashing or hanging Vercel Functions on infinite loops or malformed LLM JSON.

---

## 6. Global Constraints

- **Runtime:** Node.js 24+, Next.js App Router (TypeScript strict mode), Tailwind CSS v4, Zod validation, Vitest test suite.
- **Vercel Serverless Compatibility:** Zero dependency on local writable filesystem for user state; `maxDuration = 60` on streaming API routes; emit Vercel Custom Metrics via `@vercel/functions` (`metric()`).
- **Security & Privacy:** Sandbox timeout `<= 250ms` per test case, `codeGeneration: { strings: false, wasm: false }` on `vm.createContext`, zero secret keys in `NEXT_PUBLIC_*` or error responses.
- **Accessibility & Modern Web:** Semantic landmarks, keyboard-navigable tabs/panels, `aria-live="polite"` status announcements during live agent rounds, high-contrast dark clinical palette with light-mode toggle support.
