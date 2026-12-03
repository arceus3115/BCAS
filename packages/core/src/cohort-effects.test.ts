import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeChildhoodMortalityPct,
  computeEducationCutpoints,
  computeEducationMoments,
  computeEducationShares,
  computeMeanEducationYears,
  DEFAULT_COHORT_CURVES,
  EDU_REF,
  getCohortCurveAtDecadeKnots,
  interpolateAllCohortCurves,
  interpolateCohortCurve,
  interpolateCurve,
} from "./cohort-effects.ts";
import { COHORT_CURVE_DEFS } from "./schema.ts";

describe("@bcas/core cohort curves and CPS schooling mapping", () => {
  it("interpolates all 10 cohort curves across the 11 decade knots with sex specificity", () => {
    for (const def of COHORT_CURVE_DEFS) {
      const decadeBoth = getCohortCurveAtDecadeKnots(DEFAULT_COHORT_CURVES, def.key, "Both");
      const decadeWomen = getCohortCurveAtDecadeKnots(DEFAULT_COHORT_CURVES, def.key, "Women");
      const decadeMen = getCohortCurveAtDecadeKnots(DEFAULT_COHORT_CURVES, def.key, "Men");

      assert.equal(decadeBoth.years.length, 11);
      assert.equal(decadeBoth.years[0], 1926);
      assert.equal(decadeBoth.years[10], 2026);
      assert.equal(decadeWomen.values.length, 11);
      assert.equal(decadeMen.values.length, 11);

      for (let i = 0; i < 11; i++) {
        const y = decadeBoth.years[i] ?? 1926;
        const expectedBoth = 0.5 * ((decadeWomen.values[i] ?? 0) + (decadeMen.values[i] ?? 0));
        assert.ok(Math.abs((decadeBoth.values[i] ?? 0) - expectedBoth) < 1e-12);
        assert.equal(
          interpolateCohortCurve(DEFAULT_COHORT_CURVES, def.key, y, "women"),
          decadeWomen.values[i],
        );
        assert.equal(
          interpolateCohortCurve(DEFAULT_COHORT_CURVES, def.key, y, "men"),
          decadeMen.values[i],
        );
      }
    }

    // Endpoint clamping before 1926 and after 2026
    assert.equal(
      interpolateCohortCurve(DEFAULT_COHORT_CURVES, "smoking", 1900, "men"),
      DEFAULT_COHORT_CURVES.smoking.m[0],
    );
    assert.equal(
      interpolateCohortCurve(DEFAULT_COHORT_CURVES, "smoking", 2050, "women"),
      DEFAULT_COHORT_CURVES.smoking.w[20],
    );

    // Mid-interval interpolation (1928.5 is halfway between 1926 and 1931 knots)
    const midSmoke = interpolateCohortCurve(DEFAULT_COHORT_CURVES, "smoking", 1928.5, "men");
    assert.ok(Math.abs(midSmoke - 45.5) < 1e-12);

    const all1951 = interpolateAllCohortCurves(DEFAULT_COHORT_CURVES, 1951, "Both");
    assert.equal(Object.keys(all1951).length, 10);
    assert.ok(Math.abs(all1951.edu - 0.5 * (44 + 53)) < 1e-12);

    assert.ok(Number.isNaN(interpolateCurve([], 1926, 5, 1950)));
    assert.equal(interpolateCurve([42], 1926, 5, 1950), 42);
  });

  it("matches exact v104 EDU_REF and US Census CPS schooling shares and moments", () => {
    assert.equal(EDU_REF, 13.010349999999999);

    for (let b = 1920; b <= 2030; b += 2) {
      for (const sex of [0, 1] as const) {
        const shares = computeEducationShares(DEFAULT_COHORT_CURVES, sex, b);
        const total = shares[0] + shares[1] + shares[2] + shares[3];
        assert.ok(Math.abs(total - 1) < 1e-12, `Shares did not sum to 1 at ${b}: ${total}`);
        for (const s of shares) {
          assert.ok(s > 0 && s < 1);
        }
        const cuts = computeEducationCutpoints(shares);
        assert.ok(cuts[0] < cuts[1] && cuts[1] < cuts[2]);
        const moments = computeEducationMoments(shares);
        assert.ok(moments.variance > 0);
        assert.ok(moments.gamma > 0);
        assert.ok(
          Math.abs(moments.mean - computeMeanEducationYears(DEFAULT_COHORT_CURVES, sex, b)) < 1e-12,
        );
      }
    }

    // Bachelor's+ share grows substantially from 1926 (~10%) to 2008 (~38%)
    const ba1926 =
      0.5 *
      (computeEducationShares(DEFAULT_COHORT_CURVES, 1, 1926)[3] +
        computeEducationShares(DEFAULT_COHORT_CURVES, 0, 1926)[3]);
    const ba2008 =
      0.5 *
      (computeEducationShares(DEFAULT_COHORT_CURVES, 1, 2008)[3] +
        computeEducationShares(DEFAULT_COHORT_CURVES, 0, 2008)[3]);
    assert.ok(Math.abs(ba1926 - 0.1) < 0.015, `Unexpected 1926 BA share: ${ba1926}`);
    assert.ok(Math.abs(ba2008 - 0.38) < 0.02, `Unexpected 2008 BA share: ${ba2008}`);

    // Childhood mortality curve matches Bell & Miller 2005 endpoints
    assert.equal(computeChildhoodMortalityPct(DEFAULT_COHORT_CURVES, 1, 1926), 9.44);
    assert.equal(computeChildhoodMortalityPct(DEFAULT_COHORT_CURVES, 0, 1926), 11.59);
  });
});
