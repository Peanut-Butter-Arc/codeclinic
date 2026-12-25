import { describe, it, expect } from 'vitest';
import {
  AdaptionMemoryContextSchema,
  MasteryDeltaSchema,
  StudentMemoryProfileSchema,
} from '@/lib/types/clinic';
import {
  applyVerificationToProfile,
  buildAdaptionMemoryContext,
  computeMasteryDelta,
  createInitialProfile,
} from '@/lib/adaption/memory';

describe('adaption student memory engine', () => {
  it('creates a valid versioned initial profile with defaults', () => {
    const profile = createInitialProfile();
    expect(StudentMemoryProfileSchema.safeParse(profile).success).toBe(true);
    expect(profile.schemaVersion).toBe('codeclinic.profile.v1');
    expect(profile.studentId).toBe('local-student');
    expect(profile.sessionsCompleted).toBe(0);
    expect(profile.masteryByCategory).toEqual({});
    expect(profile.recentMisconceptions).toEqual([]);
    expect(profile.preferredHintStyle).toBe('visual');

    const named = createInitialProfile('student-42');
    expect(named.studentId).toBe('student-42');
  });

  it('increases mastery more on first-try low-hint fix than 3-hint fix', () => {
    const profile = createInitialProfile('student-1');

    const firstTryZeroHints = computeMasteryDelta(profile, {
      category: 'CLOSURE_CAPTURE_LOOP',
      allPassed: true,
      hardcodingDetected: false,
      hintsUsed: 0,
    });
    const firstTryOneHint = computeMasteryDelta(profile, {
      category: 'CLOSURE_CAPTURE_LOOP',
      allPassed: true,
      hardcodingDetected: false,
      hintsUsed: 1,
    });
    const threeHints = computeMasteryDelta(profile, {
      category: 'CLOSURE_CAPTURE_LOOP',
      allPassed: true,
      hardcodingDetected: false,
      hintsUsed: 3,
    });

    expect(MasteryDeltaSchema.safeParse(firstTryZeroHints).success).toBe(true);
    expect(MasteryDeltaSchema.safeParse(threeHints).success).toBe(true);

    expect(firstTryZeroHints.delta).toBeGreaterThan(firstTryOneHint.delta);
    expect(firstTryOneHint.delta).toBeGreaterThan(threeHints.delta);
    expect(threeHints.delta).toBeGreaterThan(0);
    expect(firstTryZeroHints.newScore).toBe(
      firstTryZeroHints.previousScore + firstTryZeroHints.delta
    );
  });

  it('denies positive mastery delta when hardcodingDetected is true', () => {
    const seeded = {
      ...createInitialProfile('student-2'),
      masteryByCategory: {
        BOUNDARY_OFF_BY_ONE: 40,
      },
    };

    const delta = computeMasteryDelta(seeded, {
      category: 'BOUNDARY_OFF_BY_ONE',
      allPassed: false,
      hardcodingDetected: true,
      hintsUsed: 0,
    });

    expect(delta.delta).toBeLessThanOrEqual(0);
    expect(delta.newScore).toBeLessThanOrEqual(40);
    expect(delta.reason.toLowerCase()).toMatch(/hardcod|generaliz/);

    // Even if a caller mistakenly passed allPassed: true alongside hardcodingDetected: true,
    // mastery credit must still be denied.
    const defensiveDelta = computeMasteryDelta(seeded, {
      category: 'BOUNDARY_OFF_BY_ONE',
      allPassed: true,
      hardcodingDetected: true,
      hintsUsed: 0,
    });
    expect(defensiveDelta.delta).toBeLessThanOrEqual(0);
    expect(defensiveDelta.newScore).toBe(40);
  });

  it('clamps mastery at 100 and keeps score unchanged on failing non-hardcoded attempts', () => {
    const highMasteryProfile = {
      ...createInitialProfile('student-3'),
      masteryByCategory: {
        MUTATION_ALIASING: 92,
      },
    };

    const capped = computeMasteryDelta(highMasteryProfile, {
      category: 'MUTATION_ALIASING',
      allPassed: true,
      hardcodingDetected: false,
      hintsUsed: 0,
    });
    expect(capped.newScore).toBe(100);
    expect(capped.delta).toBe(8);

    const failed = computeMasteryDelta(highMasteryProfile, {
      category: 'MUTATION_ALIASING',
      allPassed: false,
      hardcodingDetected: false,
      hintsUsed: 2,
    });
    expect(failed.newScore).toBe(92);
    expect(failed.delta).toBe(0);
  });

  it('immutably applies verification results to profile mastery, first-try counts, and history', () => {
    const initial = createInitialProfile('student-4');
    const firstDelta = computeMasteryDelta(initial, {
      category: 'STATE_STALE_SNAPSHOT',
      allPassed: true,
      hardcodingDetected: false,
      hintsUsed: 1,
    });

    const afterFirst = applyVerificationToProfile(initial, {
      caseId: 'async-balance-ledger',
      category: 'STATE_STALE_SNAPSHOT',
      delta: firstDelta,
      allPassed: true,
      hintsUsed: 1,
    });

    // Original profile must remain untouched
    expect(initial.sessionsCompleted).toBe(0);
    expect(initial.masteryByCategory).toEqual({});
    expect(initial.recentMisconceptions).toEqual([]);

    expect(StudentMemoryProfileSchema.safeParse(afterFirst).success).toBe(true);
    expect(afterFirst.sessionsCompleted).toBe(1);
    expect(afterFirst.masteryByCategory.STATE_STALE_SNAPSHOT).toBe(firstDelta.newScore);
    expect(afterFirst.firstTryFixes).toBe(1);
    expect(afterFirst.totalVerifications).toBe(1);
    expect(afterFirst.recentMisconceptions).toHaveLength(1);
    expect(afterFirst.recentMisconceptions[0]?.caseId).toBe('async-balance-ledger');
    expect(afterFirst.recentMisconceptions[0]?.resolved).toBe(true);

    const secondDelta = computeMasteryDelta(afterFirst, {
      category: 'STATE_STALE_SNAPSHOT',
      allPassed: true,
      hardcodingDetected: false,
      hintsUsed: 3,
    });
    const afterSecond = applyVerificationToProfile(afterFirst, {
      caseId: 'async-balance-ledger',
      category: 'STATE_STALE_SNAPSHOT',
      delta: secondDelta,
      allPassed: true,
      hintsUsed: 3,
    });

    expect(afterSecond.masteryByCategory.STATE_STALE_SNAPSHOT).toBe(secondDelta.newScore);
    expect(afterSecond.firstTryFixes).toBe(1);
    expect(afterSecond.totalVerifications).toBe(2);
    expect(afterSecond.sessionsCompleted).toBe(2);

    const failedDelta = computeMasteryDelta(afterSecond, {
      category: 'BOUNDARY_OFF_BY_ONE',
      allPassed: false,
      hardcodingDetected: true,
      hintsUsed: 0,
    });
    const afterFailed = applyVerificationToProfile(afterSecond, {
      caseId: 'binary-search-boundary',
      category: 'BOUNDARY_OFF_BY_ONE',
      delta: failedDelta,
      allPassed: false,
      hintsUsed: 0,
    });
    expect(afterFailed.sessionsCompleted).toBe(2);
    expect(afterFailed.totalVerifications).toBe(3);
    expect(afterFailed.firstTryFixes).toBe(1);
    expect(afterFailed.masteryByCategory.BOUNDARY_OFF_BY_ONE).toBe(0);
  });

  it('serializes recurring misconceptions into AdaptionMemoryContext prompt summary', () => {
    const profile = {
      ...createInitialProfile('student-5'),
      sessionsCompleted: 4,
      preferredHintStyle: 'trace-first' as const,
      firstTryFixes: 1,
      totalVerifications: 3,
      masteryByCategory: {
        CLOSURE_CAPTURE_LOOP: 35,
        RECURSION_BASE_CASE: 80,
      },
      recentMisconceptions: [
        {
          caseId: 'tree-min-depth',
          category: 'RECURSION_BASE_CASE' as const,
          resolved: true,
          hintsUsed: 0,
          timestamp: '2026-12-25T10:05:00.000Z',
        },
        {
          caseId: 'closure-timer-queue',
          category: 'CLOSURE_CAPTURE_LOOP' as const,
          resolved: false,
          hintsUsed: 3,
          timestamp: '2026-12-25T10:10:00.000Z',
        },
        {
          caseId: 'closure-timer-queue',
          category: 'CLOSURE_CAPTURE_LOOP' as const,
          resolved: true,
          hintsUsed: 2,
          timestamp: '2026-12-25T10:15:00.000Z',
        },
      ],
    };

    const ctx = buildAdaptionMemoryContext(profile, 'CLOSURE_CAPTURE_LOOP');

    expect(AdaptionMemoryContextSchema.safeParse(ctx).success).toBe(true);
    expect(ctx.studentId).toBe('student-5');
    expect(ctx.sessionsCompleted).toBe(4);
    expect(ctx.recurringCategories).toContain('CLOSURE_CAPTURE_LOOP');
    expect(ctx.recurringCategories).not.toContain('RECURSION_BASE_CASE');
    expect(ctx.categoryMastery).toBe(35);
    expect(ctx.preferredHintStyle).toBe('trace-first');
    expect(ctx.firstTryFixRate).toBeCloseTo(0.33, 2);
    expect(ctx.promptSummary).toContain('CLOSURE_CAPTURE_LOOP');
    expect(ctx.promptSummary).toContain('35/100');
    expect(ctx.promptSummary).toContain('trace-first');
    expect(ctx.promptSummary).toContain('33%');
  });
});
