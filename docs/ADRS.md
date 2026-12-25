# CodeClinic — Architectural Decision Records (ADRs)

These ADRs define the non-negotiable product intent, security boundaries, and architecture invariants for **CodeClinic**. Every pull request must preserve these invariants.

---

## ADR-001: Strict No-Solution-Leakage Socratic Guardrail

**Status:** Accepted  
**Context:** CodeClinic exists to repair broken mental models rather than act as an answer generator. LLMs naturally drift toward printing the complete corrected function even when prompted to stay Socratic.  
**Decision:**
- The Socratic Mentor Agent (`src/lib/agents/socratic.ts`) MUST always pass its output through the deterministic guardrail `enforceNoSolutionLeak` (`src/lib/guardrails/socratic-leak.ts`) before returning or streaming to the client.
- Tier 1 (`level: 1`) and Tier 2 (`level: 2`) hints MUST NEVER contain full corrected function declarations or complete multi-line solution code blocks.
- Even when Tier 3 (`level: 3`) is unlocked, it may provide only a constrained scaffold snippet with deliberate blanks (`/* TODO */`), never a full copy-paste solution unless the student has already passed verification.
- Any stripped leak MUST set `forbiddenLeakDetected: true` for telemetry and auditability.

---

## ADR-002: Isolated Sandboxed Execution Only for Student Code

**Status:** Accepted  
**Context:** CodeClinic runs arbitrary student-edited JavaScript to verify counterexamples and fixes inside Vercel serverless functions.  
**Decision:**
- Student code MUST ONLY be executed through `src/lib/sandbox/runner.ts`.
- Direct `eval()`, `new Function()`, or `child_process` calls on student input anywhere else in `src/` are strictly forbidden.
- Every execution MUST run inside a fresh `node:vm` null-prototype context created with `{ codeGeneration: { strings: false, wasm: false } }`, zero host globals (`process`, `require`, `fetch`, `fs`, `Buffer`, `globalThis`), a static denylist pre-check, and a hard timeout of **`<= 250ms`** per test invocation.
- Timeouts and blocked-pattern attempts MUST resolve to structured `SandboxRunResult` errors (`timeout` or `blocked`) and never throw unhandled exceptions across API boundaries.

---

## ADR-003: Single Adaption Inference Gateway

**Status:** Accepted  
**Context:** Adaption is a core sponsor integration providing self-improving inference stacks and persistent context adaptation. Scattered `fetch` calls break telemetry, memory injection, schema validation, and secret isolation.  
**Decision:**
- ALL LLM/Adaption API requests MUST go through `src/lib/adaption/client.ts`.
- UI components (`src/components/**`) and route handlers (`src/app/api/**`) MUST NOT call `https://api.prod.adaptionlabs.ai` or any external LLM endpoint directly.
- Every Adaption request MUST validate structured responses with a Zod schema and record latency, model identifier, and `mode` (`"adaption-live"` vs `"clinical-offline-fallback"`).
- Offline fallback responses MUST explicitly report `mode: "clinical-offline-fallback"` and MUST NEVER masquerade as `"adaption-live"`.

---

## ADR-004: Typed Multi-Agent Handoffs and Retry Protocol

**Status:** Accepted  
**Context:** CodeClinic coordinates 4 distinct coding agents (`triage`, `testbench`, `socratic`, `verifier`) whose collaboration must be genuine, inspectable, and resilient.  
**Decision:**
- Inter-agent messages MUST conform to Zod schemas defined in `src/lib/types/clinic.ts`.
- `orchestrator.ts` MUST emit typed `ClinicStreamEvent` events (`adaption_memory_loaded`, `agent_start`, `agent_handoff`, `agent_retry`, `agent_complete`, `session_complete`, `session_error`).
- If `TestBenchAgent` cannot reproduce a failure on the student's code during initial diagnosis (on a case expected to have a bug or custom code), it MUST trigger an `agent_retry` event handing concrete execution observations back to `TriageAgent` (bounded to `maxRetries = 1` to guarantee termination).
- `VerifierAgent` MUST execute both visible counterexamples and hidden generalization tests so hardcoded answers are detected (`hardcodingDetected: true`) and denied mastery credit.

---

## ADR-005: Secret Isolation and Zero Client Exposure

**Status:** Accepted  
**Context:** API keys (`ADAPTION_API_KEY`) must remain protected in server environments and Vercel Environment Variables.  
**Decision:**
- Secret keys MUST NEVER use the `NEXT_PUBLIC_` prefix.
- `GET /api/clinic/status` and all error responses MUST NEVER include raw API keys, Authorization headers, or internal stack traces.
- `.env*` files containing live keys MUST remain gitignored; only `.env.example` with placeholder values may be committed.

---

## ADR-006: Stateless Serverless Persistence and Vercel Observability

**Status:** Accepted  
**Context:** Vercel Functions are stateless and ephemeral; writing user profiles to local disk fails across invocations and regions.  
**Decision:**
- Student mastery profiles MUST be carried as versioned, Zod-validated client-persisted state (`localStorage` schema version `codeclinic.profile.v1`) transmitted to server routes for Adaption memory injection and returned updated after verification.
- Server route handlers (`diagnose`, `verify`) MUST emit low-cardinality Vercel Custom Metrics using `metric()` from `@vercel/functions` (`>= 3.9.0`) with bounded tags (`outcome`, `mode`, `category`) and MUST NEVER attach raw student code or user identifiers as metric tags.
