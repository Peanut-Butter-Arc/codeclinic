import { describe, expect, it } from 'vitest';
import {
  CLINICAL_CASES,
  getClinicalCaseById,
  getPublicClinicalCases,
  stripReferenceSolutions,
} from '@/lib/cases/catalog';
import { evaluateTestSuite } from '@/lib/sandbox/runner';
import {
  ClinicalCaseSchema,
  PublicClinicalCaseSchema,
} from '@/lib/types/clinic';

const EXPECTED_CATEGORIES = [
  'CLOSURE_CAPTURE_LOOP',
  'MUTATION_ALIASING',
  'BOUNDARY_OFF_BY_ONE',
  'STATE_STALE_SNAPSHOT',
  'RECURSION_BASE_CASE',
] as const;

const EXPECTED_IDS = [
  'closure-timer-queue',
  'cart-discount-mutation',
  'binary-search-boundary',
  'async-balance-ledger',
  'tree-min-depth',
] as const;

describe('clinical case catalog', () => {
  it('contains exactly 5 distinct curated cases across the 5 SPEC misconception categories', () => {
    expect(CLINICAL_CASES).toHaveLength(5);

    const ids = CLINICAL_CASES.map((c) => c.id);
    const categories = CLINICAL_CASES.map((c) => c.category);

    expect(new Set(ids).size).toBe(5);
    expect(new Set(categories).size).toBe(5);
    expect([...ids].sort()).toEqual([...EXPECTED_IDS].sort());
    expect([...categories].sort()).toEqual([...EXPECTED_CATEGORIES].sort());

    for (const c of CLINICAL_CASES) {
      expect(() => ClinicalCaseSchema.parse(c)).not.toThrow();
      expect(c.seedTests.length).toBeGreaterThanOrEqual(3);
      expect(c.hiddenTests.length).toBeGreaterThanOrEqual(3);
      expect(getClinicalCaseById(c.id)).toEqual(c);
    }

    expect(getClinicalCaseById('non-existent-case')).toBeUndefined();
  });

  it('every curated case buggyCode fails at least one seed test in the sandbox', () => {
    for (const c of CLINICAL_CASES) {
      const seedResults = evaluateTestSuite({
        code: c.buggyCode,
        functionName: c.functionName,
        tests: c.seedTests,
      });

      const failed = seedResults.filter((r) => !r.passed);
      expect(
        failed.length,
        `Expected buggyCode for "${c.id}" to fail at least 1 seed test`,
      ).toBeGreaterThanOrEqual(1);
    }
  });

  it('every curated case referenceSolution passes 100% of seedTests and hiddenTests in the sandbox', () => {
    for (const c of CLINICAL_CASES) {
      const seedResults = evaluateTestSuite({
        code: c.referenceSolution,
        functionName: c.functionName,
        tests: c.seedTests,
        hidden: false,
      });
      const hiddenResults = evaluateTestSuite({
        code: c.referenceSolution,
        functionName: c.functionName,
        tests: c.hiddenTests,
        hidden: true,
      });

      for (const r of [...seedResults, ...hiddenResults]) {
        expect(
          r.passed,
          `Expected referenceSolution for "${c.id}" test "${r.label}" to pass (got status=${r.status}, actual=${JSON.stringify(r.actual)}, expected=${JSON.stringify(r.expected)}, error=${r.error})`,
        ).toBe(true);
      }
    }
  });

  it('stripReferenceSolutions and getPublicClinicalCases omit referenceSolution and hiddenTests completely', () => {
    const stripped = stripReferenceSolutions(CLINICAL_CASES);
    const pub = getPublicClinicalCases();

    expect(stripped).toEqual(pub);
    expect(pub).toHaveLength(5);

    for (const item of pub) {
      expect(() => PublicClinicalCaseSchema.parse(item)).not.toThrow();
      expect('referenceSolution' in item).toBe(false);
      expect('hiddenTests' in item).toBe(false);
      expect(JSON.stringify(item)).not.toContain('referenceSolution');
      expect(JSON.stringify(item)).not.toContain('hiddenTests');
    }
  });
});
