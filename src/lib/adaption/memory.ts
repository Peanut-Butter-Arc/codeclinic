import {
  AdaptionMemoryContext,
  AdaptionMemoryContextSchema,
  MasteryDelta,
  MasteryDeltaSchema,
  MisconceptionCategory,
  MisconceptionCategorySchema,
  StudentMemoryProfile,
  StudentMemoryProfileSchema,
} from '@/lib/types/clinic';

const DEFAULT_STUDENT_ID = 'local-student';
const MAX_RECENT_MISCONCEPTIONS = 25;

const BASE_MASTERY_GAIN_BY_HINTS: Record<number, number> = {
  0: 28,
  1: 22,
  2: 15,
  3: 10,
};

const FIRST_TRY_BONUS_BY_HINTS: Record<number, number> = {
  0: 6,
  1: 4,
  2: 2,
  3: 0,
};

export interface ComputeMasteryDeltaInput {
  category: MisconceptionCategory;
  allPassed: boolean;
  hardcodingDetected: boolean;
  hintsUsed: number;
}

export interface ApplyVerificationToProfileInput {
  caseId: string;
  category: MisconceptionCategory;
  delta: MasteryDelta;
  allPassed: boolean;
  hintsUsed: number;
  timestamp?: string;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function createInitialProfile(studentId?: string): StudentMemoryProfile {
  const cleanId = studentId?.trim() ? studentId.trim() : DEFAULT_STUDENT_ID;

  return StudentMemoryProfileSchema.parse({
    schemaVersion: 'codeclinic.profile.v1',
    studentId: cleanId,
    sessionsCompleted: 0,
    masteryByCategory: {},
    recentMisconceptions: [],
    preferredHintStyle: 'visual',
    firstTryFixes: 0,
    totalVerifications: 0,
  });
}

export function computeMasteryDelta(
  profile: StudentMemoryProfile,
  input: ComputeMasteryDeltaInput
): MasteryDelta {
  const previousScore = clamp(profile.masteryByCategory[input.category] ?? 0, 0, 100);
  const clampedHints = clamp(Math.round(input.hintsUsed), 0, 3);

  if (input.hardcodingDetected) {
    return MasteryDeltaSchema.parse({
      category: input.category,
      previousScore,
      newScore: previousScore,
      delta: 0,
      reason:
        'Hardcoded output for visible counterexamples detected while hidden generalization tests failed; mastery credit withheld.',
    });
  }

  if (!input.allPassed) {
    return MasteryDeltaSchema.parse({
      category: input.category,
      previousScore,
      newScore: previousScore,
      delta: 0,
      reason:
        'Verification tests did not all pass yet; mastery score remains unchanged until visible and hidden cases pass.',
    });
  }

  const hasPriorCategoryAttempt = profile.recentMisconceptions.some(
    (entry) => entry.category === input.category
  );
  const isFirstTry = !hasPriorCategoryAttempt && previousScore === 0;
  const baseGain = BASE_MASTERY_GAIN_BY_HINTS[clampedHints] ?? 10;
  const firstTryBonus = isFirstTry ? (FIRST_TRY_BONUS_BY_HINTS[clampedHints] ?? 0) : 0;
  const rawGain = baseGain + firstTryBonus;
  const newScore = clamp(previousScore + rawGain, 0, 100);
  const delta = newScore - previousScore;

  const hintLabel = clampedHints === 1 ? '1 hint' : `${clampedHints} hints`;
  const attemptNote = isFirstTry ? 'on first attempt' : 'after iterative debugging';
  const reason =
    delta > 0
      ? `Genuine fix verified across visible and hidden tests ${attemptNote} with ${hintLabel} (+${delta} mastery).`
      : `Genuine fix verified across visible and hidden tests with ${hintLabel}; mastery is already at 100/100.`;

  return MasteryDeltaSchema.parse({
    category: input.category,
    previousScore,
    newScore,
    delta,
    reason,
  });
}

export function applyVerificationToProfile(
  profile: StudentMemoryProfile,
  input: ApplyVerificationToProfileInput
): StudentMemoryProfile {
  const now = input.timestamp ?? new Date().toISOString();
  const clampedHints = clamp(Math.round(input.hintsUsed), 0, 3);

  const hasPriorCaseAttempt = profile.recentMisconceptions.some(
    (entry) => entry.caseId === input.caseId && entry.category === input.category
  );
  const earnedFirstTryFix = input.allPassed && !hasPriorCaseAttempt;

  const previousTotalVerifications =
    profile.totalVerifications ?? profile.recentMisconceptions.length;
  const previousFirstTryFixes = profile.firstTryFixes ?? 0;

  const nextRecent = [
    ...profile.recentMisconceptions,
    {
      caseId: input.caseId,
      category: input.category,
      resolved: input.allPassed,
      hintsUsed: clampedHints,
      timestamp: now,
    },
  ].slice(-MAX_RECENT_MISCONCEPTIONS);

  return StudentMemoryProfileSchema.parse({
    ...profile,
    sessionsCompleted: profile.sessionsCompleted + (input.allPassed ? 1 : 0),
    masteryByCategory: {
      ...profile.masteryByCategory,
      [input.category]: clamp(input.delta.newScore, 0, 100),
    },
    recentMisconceptions: nextRecent,
    firstTryFixes: previousFirstTryFixes + (earnedFirstTryFix ? 1 : 0),
    totalVerifications: previousTotalVerifications + 1,
  });
}

function inferFirstTryFixesFromHistory(profile: StudentMemoryProfile): number {
  const seenKeys = new Set<string>();
  let count = 0;

  for (const entry of profile.recentMisconceptions) {
    const key = `${entry.caseId}::${entry.category}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      if (entry.resolved) {
        count += 1;
      }
    }
  }

  return count;
}

export function buildAdaptionMemoryContext(
  profile: StudentMemoryProfile,
  category?: MisconceptionCategory
): AdaptionMemoryContext {
  const categoryStats = new Map<
    MisconceptionCategory,
    { count: number; unresolvedCount: number; lastTimestamp: string }
  >();

  let totalHints = 0;
  for (const event of profile.recentMisconceptions) {
    totalHints += event.hintsUsed;
    const prev = categoryStats.get(event.category);
    const nextTimestamp =
      !prev || event.timestamp > prev.lastTimestamp ? event.timestamp : prev.lastTimestamp;
    categoryStats.set(event.category, {
      count: (prev?.count ?? 0) + 1,
      unresolvedCount: (prev?.unresolvedCount ?? 0) + (event.resolved ? 0 : 1),
      lastTimestamp: nextTimestamp,
    });
  }

  const recurringCategories = Array.from(categoryStats.entries())
    .filter(([cat, stats]) => MisconceptionCategorySchema.safeParse(cat).success && stats.count >= 2)
    .sort((a, b) => {
      if (b[1].count !== a[1].count) {
        return b[1].count - a[1].count;
      }
      return b[1].lastTimestamp.localeCompare(a[1].lastTimestamp);
    })
    .map(([cat]) => cat);

  const masteryValues = Object.values(profile.masteryByCategory);
  const categoryMastery = category
    ? clamp(profile.masteryByCategory[category] ?? 0, 0, 100)
    : masteryValues.length > 0
      ? clamp(
          roundTo(masteryValues.reduce((sum, score) => sum + score, 0) / masteryValues.length, 1),
          0,
          100
        )
      : 0;

  const totalVerifications = profile.totalVerifications ?? profile.recentMisconceptions.length;
  const firstTryFixes =
    profile.firstTryFixes !== undefined
      ? profile.firstTryFixes
      : inferFirstTryFixesFromHistory(profile);
  const firstTryFixRate =
    totalVerifications > 0 ? clamp(roundTo(firstTryFixes / totalVerifications, 2), 0, 1) : 0;

  const averageHintsUsed =
    profile.recentMisconceptions.length > 0
      ? clamp(roundTo(totalHints / profile.recentMisconceptions.length, 2), 0, 3)
      : 0;

  const recurringSummary =
    recurringCategories.length > 0 ? recurringCategories.join(', ') : 'none recorded yet';
  const focusSummary = category
    ? `Active focus: ${category} (mastery ${categoryMastery}/100).`
    : `Overall mastery average: ${categoryMastery}/100.`;
  const coachingDirective =
    category && recurringCategories.includes(category)
      ? `Student has recurring difficulty with ${category}; emphasize step-by-step mental-model contrast and concrete counterexample tracing while keeping hints strictly Socratic.`
      : categoryMastery >= 75
        ? 'Student shows solid mastery; use concise probing questions and challenge edge-case reasoning.'
        : `Adapt scaffolding to preferred hint style (${profile.preferredHintStyle}) and reinforce causal invariants without revealing full solutions.`;

  const promptSummary = [
    `Student profile (${profile.studentId}): ${profile.sessionsCompleted} completed session(s), preferred hint style: ${profile.preferredHintStyle}.`,
    focusSummary,
    `Recurring misconceptions: ${recurringSummary}.`,
    `Hint efficiency: avg ${averageHintsUsed}/3 hints per attempt; first-try fix rate ${Math.round(firstTryFixRate * 100)}%.`,
    coachingDirective,
  ].join(' ');

  return AdaptionMemoryContextSchema.parse({
    studentId: profile.studentId,
    sessionsCompleted: profile.sessionsCompleted,
    recurringCategories,
    categoryMastery,
    preferredHintStyle: profile.preferredHintStyle,
    firstTryFixRate,
    promptSummary,
  });
}
