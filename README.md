# CodeClinic

**AI + Education Track — ForgeHacks December 2026**

> Turn AI coding help from an *answer vending machine* into an interactive multi-agent debugging & mental-model clinic.

---

## Overview & Value Proposition

Students learning to program often paste buggy code into generic AI chat tools, copy back the fixed snippet, and pass their assignment without ever repairing the **broken mental model** that caused the bug—whether it is `var` loop closure capture, shallow reference aliasing, off-by-one binary search bounds, stale state snapshots, or recursion base cases.

**CodeClinic** replaces single-prompt answer dumping with a structured **4-Agent Clinical Rounds Protocol**:

1. **Diagnose, Don't Spoil:** `TriageAgent` classifies the exact misconception category and faulty line ranges while `TestBenchAgent` proves the bug with minimal failing counterexamples in a locked-down sandbox.
2. **Guided Mental-Model Repair:** `SocraticMentorAgent` delivers a 3-tier progressive hint ladder (Observation Question -> Mental-Model Diagram -> Constrained `/* TODO */` Micro-Scaffold) guarded by a deterministic **No-Solution-Leak** filter (`ADR-001`).
3. **Anti-Hardcoding Verification:** `VerifierAgent` checks student fixes against both visible counterexamples and hidden generalization edge cases before awarding mastery credit.
4. **Continuous Adaptation:** Powered by **Adaption**, CodeClinic injects the student's recurring-misconception profile (`codeclinic.profile.v1`) into every round and transparently reports live vs. offline fallback inference.

---

## Architecture

```mermaid
flowchart TD
    UI["Student Studio UI (3-Pane ClinicStudio)"]
    API_D["POST /api/clinic/diagnose (SSE Stream)"]
    API_V["POST /api/clinic/verify (JSON)"]
    API_S["GET /api/clinic/status (Read-Only)"]

    subgraph ORCH["4-Agent Clinical Orchestrator"]
        direction LR
        A1["TriageAgent (Misconception Classifier)"]
        A2["TestBenchAgent (Counterexample Runner)"]
        A3["SocraticMentorAgent (ADR-001 No-Solution-Leak)"]
        A4["VerifierAgent (Visible + Hidden Edge Cases)"]

        A1 -->|"Typed Handoff"| A2
        A2 -->|"agent_retry (maxRetries = 1)"| A1
        A2 -->|"Typed Handoff"| A3
        A3 -->|"Student Edits & Verifies"| A4
    end

    SB["Isolated node:vm Sandbox (<= 250ms, Zero Host Globals)"]
    AD["Single Adaption Gateway (src/lib/adaption/client.ts)"]
    MEM["Student Adaptive Profile (codeclinic.profile.v1)"]
    MET["Vercel Custom Metrics (@vercel/functions)"]

    UI --> API_D
    UI --> API_V
    UI --> API_S

    API_D --> ORCH
    API_V --> A4
    API_S --> AD

    A1 --> AD
    A3 --> AD
    A4 --> AD
    MEM --> AD

    A2 --> SB
    A4 --> SB

    API_D --> MET
    API_V --> MET
```

---

## Sponsor Track Highlights

### Adaption — Self-Improving Inference & Memory
- **Single OpenAI-Compatible Gateway:** All inference routes through [`src/lib/adaption/client.ts`](src/lib/adaption/client.ts) using `ADAPTION_BASE_URL` (default `https://api.prod.adaptionlabs.ai/api/v1`), `ADAPTION_MODEL` (default `stack/codeclinic`), and server-only `ADAPTION_API_KEY`.
- **Continuous Student Memory Injection:** `buildAdaptionMemoryContext` in [`src/lib/adaption/memory.ts`](src/lib/adaption/memory.ts) summarizes prior misconceptions, category mastery scores, and hint efficiency from the versioned `codeclinic.profile.v1` profile into every diagnosis and verification call.
- **Honest Mode Reporting:** Responses explicitly report `mode: "adaption-live"` when Adaption is configured and reachable, or degrade gracefully to `mode: "clinical-offline-fallback"` using deterministic AST/rule-based clinical synthesis—never fabricating live inference.
- **Transparent Inspection:** Students and judges can open the **"Inspect Adaption Context"** dialog in the Studio UI at any time to view the exact memory context payload, active model/stack status, and per-category mastery progression.

### Vixentio — Multi-Agent Coding Coordination
- **Typed 4-Agent Collaboration:** `TriageAgent`, `TestBenchAgent`, `SocraticMentorAgent`, and `VerifierAgent` exchange Zod-validated payloads defined in [`src/lib/types/clinic.ts`](src/lib/types/clinic.ts).
- **Live SSE Handoff Inspection:** `POST /api/clinic/diagnose` streams real-time `ClinicStreamEvent` frames (`adaption_memory_loaded`, `agent_start`, `agent_handoff`, `agent_retry`, `agent_complete`, `session_complete`, `session_error`) into the Agent Rounds Panel.
- **Bounded Retry Loop:** If `TestBenchAgent` cannot reproduce a failure on the first pass, it issues an `agent_retry` handoff back to `TriageAgent` with concrete execution observations, bounded to `maxRetries = 1` to guarantee termination.
- **Anti-Hardcoding Hidden Verification:** `VerifierAgent` runs both visible counterexamples and hidden generalization cases so hardcoding a single output sets `hardcodingDetected: true` and withholds mastery credit.

### Prelint — Product-Intent & Drift Guardrails
- **Documented Architectural Invariants:** Product boundaries and security invariants are codified in [`docs/SPEC.md`](docs/SPEC.md) and [`docs/ADRS.md`](docs/ADRS.md) (`ADR-001` through `ADR-006`).
- **Deterministic Enforcement & Tests:** Core invariants—such as `enforceNoSolutionLeak` in [`src/lib/guardrails/socratic-leak.ts`](src/lib/guardrails/socratic-leak.ts), `node:vm` sandbox isolation in [`src/lib/sandbox/runner.ts`](src/lib/sandbox/runner.ts), and Zod contract validation—are verified by the Vitest test suite in `tests/`.

---

## Curated Clinical Cases & Custom JS Mode

All 5 instant-demo cases live in [`src/lib/cases/catalog.ts`](src/lib/cases/catalog.ts), alongside **Custom JS mode** (`caseId: "custom"`), where users can paste any JavaScript function, specify `functionName`, and add an optional description.

| Case ID | Title | Function Name | Misconception Category | Difficulty | Bug Pattern |
|---|---|---|---|---|---|
| `closure-timer-queue` | The Loop Closure Trap | `buildTimerQueue` | `CLOSURE_CAPTURE_LOOP` | `beginner` | `var` loop counter shared across all closures after loop exits |
| `cart-discount-mutation` | Silent Reference Aliasing | `previewCartDiscount` | `MUTATION_ALIASING` | `intermediate` | `slice()` copies object references, corrupting original cart prices |
| `binary-search-boundary` | Off-By-One Binary Search | `binarySearchIndex` | `BOUNDARY_OFF_BY_ONE` | `intermediate` | `while (low < high)` with `high = mid` terminates before checking `low === high` |
| `async-balance-ledger` | Stale Snapshot Transfer | `applyLedgerTransfers` | `STATE_STALE_SNAPSHOT` | `intermediate` | Reading pre-batch snapshot balances clobbers earlier updates and overdraft checks |
| `tree-min-depth` | Falsy Zero & Base Case Trap | `minTreeDepth` | `RECURSION_BASE_CASE` | `advanced` | `!root.val` drops zero-valued nodes and `Math.min` picks `0` from missing sibling branch |

---

## Architectural Invariants (ADR Summary)

| ADR | Title | Enforced Invariant |
|---|---|---|
| **ADR-001** | Strict No-Solution-Leakage Socratic Guardrail | `SocraticMentorAgent` must pass outputs through `enforceNoSolutionLeak`; Tier 1 & Tier 2 never leak complete solutions, Tier 3 uses constrained `/* TODO */` scaffolds, and stripped leaks set `forbiddenLeakDetected: true`. |
| **ADR-002** | Isolated Sandboxed Execution Only | All student code executes exclusively in [`src/lib/sandbox/runner.ts`](src/lib/sandbox/runner.ts) via `node:vm` (`codeGeneration: { strings: false, wasm: false }`), zero host globals, static denylist pre-check, and `<= 250ms` hard timeout. |
| **ADR-003** | Single Adaption Inference Gateway | All LLM/Adaption requests route through [`src/lib/adaption/client.ts`](src/lib/adaption/client.ts) with Zod validation and explicit `"adaption-live"` vs. `"clinical-offline-fallback"` mode reporting. |
| **ADR-004** | Typed Multi-Agent Handoffs and Retry Protocol | Inter-agent messages and `ClinicStreamEvent` payloads conform to Zod schemas in [`src/lib/types/clinic.ts`](src/lib/types/clinic.ts); `TestBenchAgent` -> `TriageAgent` retries are bounded (`maxRetries = 1`), and `VerifierAgent` checks hidden generalization tests. |
| **ADR-005** | Secret Isolation and Zero Client Exposure | `ADAPTION_API_KEY` is strictly server-only (never `NEXT_PUBLIC_*`), omitted from `/api/clinic/status` and error payloads, and `.env*` secrets stay gitignored. |
| **ADR-006** | Stateless Serverless Persistence and Vercel Observability | Student profiles persist client-side under `codeclinic.profile.v1` and route handlers emit low-cardinality `@vercel/functions` `metric()` events without raw code or PII tags. |

---

## Quick Start & Local Development

### Prerequisites
- **Node.js 22+ or 24+** (Node 24+ targeted for production parity)
- **pnpm** (recommended; `pnpm-lock.yaml` included) or **npm**

### 1. Install Dependencies
```bash
pnpm install
# or
npm install
```

### 2. Configure Environment (Optional)
Copy the example environment file:
```bash
cp .env.example .env.local
```
> **Zero-Key Offline Mode:** CodeClinic works out of the box with **zero API keys**. If `ADAPTION_API_KEY` is unset or left as the placeholder in `.env.example`, the gateway automatically activates `clinical-offline-fallback` mode and surfaces that status clearly in the UI.

### 3. Run & Verify Locally
```bash
# Start the development server
npm run dev

# Run the Vitest suite
npm test

# Run strict TypeScript typechecking
npm run typecheck

# Build for production
npm run build
```

---

## Deployment & Observability (Vercel)

### Environment Variables
Configure the following **server-only** environment variables in your Vercel Project Settings (never prefix with `NEXT_PUBLIC_`):

| Variable | Default | Description |
|---|---|---|
| `ADAPTION_API_KEY` | *(none)* | Server-only API key for Adaption inference; falls back to `clinical-offline-fallback` if unset |
| `ADAPTION_BASE_URL` | `https://api.prod.adaptionlabs.ai/api/v1` | OpenAI-compatible Adaption inference endpoint |
| `ADAPTION_MODEL` | `stack/codeclinic` | Adaption stack or model identifier |

### Vercel Custom Metrics
Server route handlers emit low-cardinality observability metrics via `metric()` from `@vercel/functions` (`^3.9.0`) with bounded tags (`outcome`, `mode`, `category`) and zero raw student code or PII:
- `clinic.diagnose.runs`
- `clinic.diagnose.duration_ms`
- `clinic.verify.runs`
- `clinic.verify.duration_ms`

### Live Demo
- **Live Vercel Production URL:** https://codeclinic-delat2.vercel.app
- **GitHub Repository:** https://github.com/Peanut-Butter-Arc/codeclinic
