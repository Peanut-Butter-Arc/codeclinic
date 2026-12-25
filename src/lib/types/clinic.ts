import { z } from 'zod';

export const MisconceptionCategorySchema = z.enum([
  'CLOSURE_CAPTURE_LOOP',
  'MUTATION_ALIASING',
  'BOUNDARY_OFF_BY_ONE',
  'STATE_STALE_SNAPSHOT',
  'RECURSION_BASE_CASE',
  'SYNTAX_OR_RUNTIME',
  'LOGIC_GENERAL',
]);
export type MisconceptionCategory = z.infer<typeof MisconceptionCategorySchema>;

export const AgentIdSchema = z.enum([
  'triage',
  'testbench',
  'socratic',
  'verifier',
]);
export type AgentId = z.infer<typeof AgentIdSchema>;

export const InferenceModeSchema = z.enum([
  'adaption-live',
  'clinical-offline-fallback',
]);
export type InferenceMode = z.infer<typeof InferenceModeSchema>;

export const SandboxStatusSchema = z.enum([
  'ok',
  'timeout',
  'blocked',
  'syntax_error',
  'missing_function',
  'runtime_error',
]);
export type SandboxStatus = z.infer<typeof SandboxStatusSchema>;

export const SandboxRunResultSchema = z.object({
  status: SandboxStatusSchema,
  output: z.unknown().optional(),
  error: z.string().optional(),
  trace: z.array(z.string()),
  durationMs: z.number().min(0),
});
export type SandboxRunResult = z.infer<typeof SandboxRunResultSchema>;

export const TestCaseSpecSchema = z.object({
  label: z.string().min(1),
  args: z.array(z.unknown()),
  expected: z.unknown(),
});
export type TestCaseSpec = z.infer<typeof TestCaseSpecSchema>;

export const CounterexampleCaseSchema = z.object({
  label: z.string().min(1),
  args: z.array(z.unknown()),
  expected: z.unknown(),
  actual: z.unknown(),
  passed: z.boolean(),
  status: SandboxStatusSchema,
  error: z.string().optional(),
  trace: z.array(z.string()),
  durationMs: z.number().min(0),
  hidden: z.boolean().optional(),
});
export type CounterexampleCase = z.infer<typeof CounterexampleCaseSchema>;

export const PublicClinicalCaseSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  subtitle: z.string().min(1),
  difficulty: z.enum(['beginner', 'intermediate', 'advanced']),
  category: MisconceptionCategorySchema,
  bugPattern: z.string().min(1),
  description: z.string().min(1),
  functionName: z.string().min(1),
  buggyCode: z.string().min(1),
  seedTests: z.array(TestCaseSpecSchema).min(1),
});
export type PublicClinicalCase = z.infer<typeof PublicClinicalCaseSchema>;

export const ClinicalCaseSchema = PublicClinicalCaseSchema.extend({
  referenceSolution: z.string().min(1),
  hiddenTests: z.array(TestCaseSpecSchema).min(1),
});
export type ClinicalCase = z.infer<typeof ClinicalCaseSchema>;

export const TriageOutputSchema = z.object({
  category: MisconceptionCategorySchema,
  confidence: z.number().min(0).max(1),
  suspectLines: z.array(z.number().int().min(1)),
  brokenMentalModel: z.string().min(1),
  correctMentalModel: z.string().min(1),
  diagnosisSummary: z.string().min(1),
  astSignals: z.array(z.string()),
});
export type TriageOutput = z.infer<typeof TriageOutputSchema>;

export const TestBenchOutputSchema = z.object({
  reproducedFailure: z.boolean(),
  cases: z.array(CounterexampleCaseSchema),
  failingCase: CounterexampleCaseSchema.nullable().optional(),
  needsTriageRetry: z.boolean(),
  retryReason: z.string().optional(),
  executionSummary: z.string(),
});
export type TestBenchOutput = z.infer<typeof TestBenchOutputSchema>;

export const DiagramStepSchema = z.object({
  step: z.number().int().min(1),
  title: z.string().min(1),
  stateLabel: z.string().min(1),
  explanation: z.string().min(1),
  kind: z.enum(['bug', 'fix', 'neutral']),
});
export type DiagramStep = z.infer<typeof DiagramStepSchema>;

export const SocraticTierSchema = z.object({
  level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  label: z.string().min(1),
  prompt: z.string().min(1),
  codeSnippet: z.string().optional(),
});
export type SocraticTier = z.infer<typeof SocraticTierSchema>;

export const SocraticOutputSchema = z.object({
  openingQuestion: z.string().min(1),
  tiers: z
    .array(SocraticTierSchema)
    .length(3)
    .refine(
      (tiers) =>
        tiers[0]?.level === 1 && tiers[1]?.level === 2 && tiers[2]?.level === 3,
      { message: 'Tiers must be ordered progressively as levels 1, 2, 3' },
    ),
  diagramSteps: z.array(DiagramStepSchema).default([]),
  forbiddenLeakDetected: z.boolean(),
});
export type SocraticOutput = z.infer<typeof SocraticOutputSchema>;

export const MisconceptionHistoryEntrySchema = z.object({
  caseId: z.string().min(1),
  category: MisconceptionCategorySchema,
  resolved: z.boolean(),
  hintsUsed: z.number().int().min(0).max(3),
  timestamp: z.string(),
});
export type MisconceptionHistoryEntry = z.infer<typeof MisconceptionHistoryEntrySchema>;

export const HintStyleSchema = z.enum(['visual', 'verbal', 'trace-first']);
export type HintStyle = z.infer<typeof HintStyleSchema>;

export const StudentMemoryProfileSchema = z.object({
  schemaVersion: z.literal('codeclinic.profile.v1'),
  studentId: z.string().min(1),
  sessionsCompleted: z.number().int().min(0),
  masteryByCategory: z
    .record(z.string(), z.number().min(0).max(100))
    .refine(
      (record) =>
        Object.keys(record).every((key) => MisconceptionCategorySchema.safeParse(key).success),
      { message: 'masteryByCategory keys must be valid MisconceptionCategory values' },
    ),
  recentMisconceptions: z.array(MisconceptionHistoryEntrySchema),
  preferredHintStyle: HintStyleSchema.default('visual'),
  firstTryFixes: z.number().int().min(0).optional(),
  totalVerifications: z.number().int().min(0).optional(),
});
export type StudentMemoryProfile = z.infer<typeof StudentMemoryProfileSchema>;

export const AdaptionMemoryContextSchema = z.object({
  studentId: z.string().min(1),
  sessionsCompleted: z.number().int().min(0),
  recurringCategories: z.array(MisconceptionCategorySchema),
  categoryMastery: z.number().min(0).max(100),
  preferredHintStyle: HintStyleSchema,
  firstTryFixRate: z.number().min(0).max(1),
  promptSummary: z.string().min(1),
});
export type AdaptionMemoryContext = z.infer<typeof AdaptionMemoryContextSchema>;

export const AdaptionStatusSchema = z.object({
  configured: z.boolean(),
  mode: InferenceModeSchema,
  model: z.string().min(1),
  baseUrlHost: z.string().min(1),
});
export type AdaptionStatus = z.infer<typeof AdaptionStatusSchema>;

export const MasteryDeltaSchema = z.object({
  category: MisconceptionCategorySchema,
  previousScore: z.number().min(0).max(100),
  newScore: z.number().min(0).max(100),
  delta: z.number(),
  reason: z.string().min(1),
});
export type MasteryDelta = z.infer<typeof MasteryDeltaSchema>;

export const VerifierOutputSchema = z.object({
  allPassed: z.boolean(),
  visiblePassed: z.number().int().min(0),
  visibleTotal: z.number().int().min(0),
  hiddenPassed: z.number().int().min(0),
  hiddenTotal: z.number().int().min(0),
  hardcodingDetected: z.boolean(),
  visibleResults: z.array(CounterexampleCaseSchema),
  hiddenResults: z.array(CounterexampleCaseSchema),
  masteryDelta: MasteryDeltaSchema,
  feedback: z.string().min(1),
});
export type VerifierOutput = z.infer<typeof VerifierOutputSchema>;

export const DiagnosisSessionResultSchema = z.object({
  sessionId: z.string().min(1),
  caseId: z.string().min(1),
  functionName: z.string().min(1),
  mode: InferenceModeSchema,
  model: z.string().min(1),
  memoryContext: AdaptionMemoryContextSchema,
  triage: TriageOutputSchema,
  testbench: TestBenchOutputSchema,
  socratic: SocraticOutputSchema,
  retriesUsed: z.number().int().min(0),
  totalLatencyMs: z.number().min(0),
});
export type DiagnosisSessionResult = z.infer<typeof DiagnosisSessionResultSchema>;

export const VerificationSessionResultSchema = z.object({
  caseId: z.string().min(1),
  functionName: z.string().min(1),
  mode: InferenceModeSchema,
  model: z.string().min(1),
  verifier: VerifierOutputSchema,
  updatedProfile: StudentMemoryProfileSchema,
  memoryContext: AdaptionMemoryContextSchema,
});
export type VerificationSessionResult = z.infer<typeof VerificationSessionResultSchema>;

export const ClinicStreamEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('adaption_memory_loaded'),
    memoryContext: AdaptionMemoryContextSchema,
    mode: InferenceModeSchema,
    model: z.string().min(1).optional(),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('agent_start'),
    agent: AgentIdSchema,
    stepLabel: z.string().min(1),
    attempt: z.number().int().min(1),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('agent_handoff'),
    from: AgentIdSchema,
    to: AgentIdSchema,
    summary: z.string().min(1),
    payloadPreview: z.record(z.string(), z.unknown()).optional(),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('agent_retry'),
    from: AgentIdSchema,
    to: AgentIdSchema,
    reason: z.string().min(1),
    attempt: z.number().int().min(1),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('agent_complete'),
    agent: AgentIdSchema,
    mode: InferenceModeSchema,
    latencyMs: z.number().min(0),
    summary: z.string().min(1),
    output: z.unknown(),
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('session_complete'),
    mode: InferenceModeSchema,
    model: z.string().min(1),
    totalLatencyMs: z.number().min(0),
    diagnosis: DiagnosisSessionResultSchema,
    timestamp: z.string(),
  }),
  z.object({
    type: z.literal('session_error'),
    code: z.string().min(1),
    message: z.string().min(1),
    timestamp: z.string(),
  }),
]);
export type ClinicStreamEvent = z.infer<typeof ClinicStreamEventSchema>;

export const DiagnoseRequestSchema = z.object({
  code: z
    .string()
    .refine((value) => value.trim().length > 0, { message: 'Code cannot be empty' }),
  functionName: z.string().trim().min(1, 'Function name is required'),
  caseId: z.string().trim().optional().default('custom'),
  description: z.string().max(1000).optional(),
  studentProfile: StudentMemoryProfileSchema.optional(),
  customTests: z.array(TestCaseSpecSchema).max(10).optional(),
});
export type DiagnoseRequest = z.infer<typeof DiagnoseRequestSchema>;

export const VerifyRequestSchema = z.object({
  code: z
    .string()
    .refine((value) => value.trim().length > 0, { message: 'Code cannot be empty' }),
  functionName: z.string().trim().min(1, 'Function name is required'),
  caseId: z.string().trim().optional().default('custom'),
  category: MisconceptionCategorySchema.optional(),
  hintsUsed: z.number().int().min(0).max(3).default(0),
  studentProfile: StudentMemoryProfileSchema.optional(),
  customTests: z.array(TestCaseSpecSchema).max(10).optional(),
});
export type VerifyRequest = z.infer<typeof VerifyRequestSchema>;
