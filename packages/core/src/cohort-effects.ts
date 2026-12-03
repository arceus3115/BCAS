/**
 * Cohort curve interpolation (`1926-2026`, sex-specific Women / Men / Both) and
 * US Census CPS Table A-1 schooling share / moment calculations matching v104.
 */

import { clamp, invNormalCdf, normalPdf } from "./math.ts";
import { COHORT_YEARS, createDefaultCohortCurves, EDUCATION_LEVELS } from "./schema.ts";
import type { CohortCurveKey, CohortCurves, Sex, SexCode } from "./types.ts";

export const COHORT_BASE_YEAR = 1926;
export const COHORT_STEP_YEARS = 5;
export const EDU_REF_YEAR = 1950;

export type CohortSexView = "both" | "women" | "men" | "Both" | "Women" | "Men" | Sex | SexCode;

export type EducationShares = readonly [number, number, number, number];
export type EducationCutpoints = readonly [number, number, number];

export interface EducationMoments {
  readonly mean: number;
  readonly variance: number;
  readonly gamma: number;
}

/**
 * US Census CPS Table A-1 conditional completion fractions (`1926-2026`, 5-year knots):
 * - `EDU_BACHELORS_SHARE_*`: share of college entrants completing a Bachelor's degree or more.
 * - `EDU_LT_HS_SHARE_*`: share of non-college individuals leaving without a high school diploma.
 */
export const EDU_BACHELORS_SHARE_WOMEN: readonly number[] = [
  0.35, 0.36, 0.41, 0.43, 0.48, 0.47, 0.48, 0.48, 0.46, 0.5, 0.53, 0.55, 0.57, 0.62, 0.65, 0.65,
  0.65, 0.65, 0.65, 0.65, 0.65,
];

export const EDU_BACHELORS_SHARE_MEN: readonly number[] = [
  0.49, 0.5, 0.53, 0.52, 0.53, 0.51, 0.5, 0.5, 0.49, 0.52, 0.51, 0.52, 0.55, 0.58, 0.6, 0.6, 0.6,
  0.6, 0.6, 0.6, 0.6,
];

export const EDU_LT_HS_SHARE_WOMEN: readonly number[] = [
  0.49, 0.5, 0.42, 0.37, 0.31, 0.27, 0.25, 0.26, 0.27, 0.29, 0.31, 0.29, 0.27, 0.21, 0.18, 0.18,
  0.18, 0.18, 0.18, 0.18, 0.18,
];

export const EDU_LT_HS_SHARE_MEN: readonly number[] = [
  0.6, 0.6, 0.46, 0.4, 0.33, 0.29, 0.27, 0.28, 0.29, 0.29, 0.31, 0.29, 0.25, 0.2, 0.17, 0.17, 0.17,
  0.17, 0.17, 0.17, 0.17,
];

export const DEFAULT_COHORT_CURVES: CohortCurves = createDefaultCohortCurves();

function isFemaleInput(sex: Sex | SexCode): boolean {
  return sex === 1 || sex === "female";
}

function normalizeSexView(sex: CohortSexView): "both" | "women" | "men" {
  if (sex === 1 || sex === "female" || sex === "women" || sex === "Women") return "women";
  if (sex === 0 || sex === "male" || sex === "men" || sex === "Men") return "men";
  return "both";
}

/**
 * Piecewise-linear interpolation with endpoint clamping matching v104 `curveAt(arr, y0, dy, b)`.
 */
export function interpolateCurve(
  values: readonly number[],
  y0: number,
  dy: number,
  year: number,
): number {
  const n = values.length;
  if (n === 0) return Number.NaN;
  if (n === 1) return values[0] ?? Number.NaN;
  const x = clamp((year - y0) / dy, 0, n - 1);
  const j = Math.min(n - 2, Math.floor(x));
  const v0 = values[j] ?? 0;
  const v1 = values[j + 1] ?? v0;
  return v0 + (v1 - v0) * (x - j);
}

/**
 * Interpolate any of the 10 cohort curves at `year` for `"women"`, `"men"`, or `"both"`
 * (unweighted mean of women and men).
 */
export function interpolateCohortCurve(
  curves: CohortCurves,
  key: CohortCurveKey,
  year: number,
  sex: CohortSexView = "both",
): number {
  const curve = curves[key];
  const view = normalizeSexView(sex);
  if (view === "women") {
    return interpolateCurve(curve.w, COHORT_BASE_YEAR, COHORT_STEP_YEARS, year);
  }
  if (view === "men") {
    return interpolateCurve(curve.m, COHORT_BASE_YEAR, COHORT_STEP_YEARS, year);
  }
  const wVal = interpolateCurve(curve.w, COHORT_BASE_YEAR, COHORT_STEP_YEARS, year);
  const mVal = interpolateCurve(curve.m, COHORT_BASE_YEAR, COHORT_STEP_YEARS, year);
  return 0.5 * (wVal + mVal);
}

/**
 * Interpolate all 10 cohort curves simultaneously at `year` for the requested sex view.
 */
export function interpolateAllCohortCurves(
  curves: CohortCurves,
  year: number,
  sex: CohortSexView = "both",
): Record<CohortCurveKey, number> {
  return {
    edu: interpolateCohortCurve(curves, "edu", year, sex),
    ch18: interpolateCohortCurve(curves, "ch18", year, sex),
    vacc: interpolateCohortCurve(curves, "vacc", year, sex),
    depression: interpolateCohortCurve(curves, "depression", year, sex),
    war: interpolateCohortCurve(curves, "war", year, sex),
    smoking: interpolateCohortCurve(curves, "smoking", year, sex),
    pandemic: interpolateCohortCurve(curves, "pandemic", year, sex),
    folic: interpolateCohortCurve(curves, "folic", year, sex),
    screen: interpolateCohortCurve(curves, "screen", year, sex),
    ai: interpolateCohortCurve(curves, "ai", year, sex),
  };
}

/**
 * Extract the 11 decade-knot values (`1926, 1936, ..., 2026`) for a cohort curve
 * (`COHORT_YEARS` at even indices `0, 2, ..., 20`).
 */
export function getCohortCurveAtDecadeKnots(
  curves: CohortCurves,
  key: CohortCurveKey,
  sex: CohortSexView = "both",
): { readonly years: readonly number[]; readonly values: readonly number[] } {
  const years: number[] = [];
  const values: number[] = [];
  for (let idx = 0; idx < COHORT_YEARS.length; idx += 2) {
    const year = COHORT_YEARS[idx];
    if (year === undefined) continue;
    years.push(year);
    values.push(interpolateCohortCurve(curves, key, year, sex));
  }
  return { years, values };
}

/**
 * Compute `[<HS, HS, Some college, Bachelor's+]` educational attainment shares
 * for a given sex and birth year, matching v104 `eduShares(p, female, b)`.
 */
export function computeEducationShares(
  curves: CohortCurves,
  sex: Sex | SexCode,
  birthYear: number,
): EducationShares {
  const female = isFemaleInput(sex);
  const collegeArr = female ? curves.edu.w : curves.edu.m;
  const c = clamp(
    interpolateCurve(collegeArr, COHORT_BASE_YEAR, COHORT_STEP_YEARS, birthYear) / 100,
    0.001,
    0.999,
  );
  const ba = interpolateCurve(
    female ? EDU_BACHELORS_SHARE_WOMEN : EDU_BACHELORS_SHARE_MEN,
    COHORT_BASE_YEAR,
    COHORT_STEP_YEARS,
    birthYear,
  );
  const lt = interpolateCurve(
    female ? EDU_LT_HS_SHARE_WOMEN : EDU_LT_HS_SHARE_MEN,
    COHORT_BASE_YEAR,
    COHORT_STEP_YEARS,
    birthYear,
  );
  return [(1 - c) * lt, (1 - c) * (1 - lt), c * (1 - ba), c * ba];
}

/**
 * Mean years of schooling for a sex and birth year under CPS Table A-1 level mappings
 * `[8.5, 12, 14, 16.5]`, matching v104 `eduMean(p, female, b)`.
 */
export function computeMeanEducationYears(
  curves: CohortCurves,
  sex: Sex | SexCode,
  birthYear: number,
): number {
  const shares = computeEducationShares(curves, sex, birthYear);
  const years = EDUCATION_LEVELS.years;
  return shares[0] * years[0] + shares[1] * years[1] + shares[2] * years[2] + shares[3] * years[3];
}

/**
 * Exact unweighted sex-averaged mean schooling years at birth year 1950 under default curves
 * (`13.010349999999999`, matching v104 `EDU_REF`).
 */
export const EDU_REF: number =
  (computeMeanEducationYears(DEFAULT_COHORT_CURVES, 1, EDU_REF_YEAR) +
    computeMeanEducationYears(DEFAULT_COHORT_CURVES, 0, EDU_REF_YEAR)) /
  2;

/**
 * Standard-normal propensity thresholds `[t0, t1, t2]` separating the 4 schooling categories.
 */
export function computeEducationCutpoints(shares: EducationShares): EducationCutpoints {
  return [
    invNormalCdf(shares[0]),
    invNormalCdf(shares[0] + shares[1]),
    invNormalCdf(1 - shares[3]),
  ];
}

/**
 * Mean, variance, and propensity covariance `gamma = Cov(years, S)` of schooling years
 * induced by truncating `S ~ N(0, 1)` at `shares`, matching v104 `eduMoments(sh)`.
 */
export function computeEducationMoments(shares: EducationShares): EducationMoments {
  const t = computeEducationCutpoints(shares);
  const ph: readonly number[] = [0, normalPdf(t[0]), normalPdf(t[1]), normalPdf(t[2]), 0];
  const years = EDUCATION_LEVELS.years;
  let mean = 0;
  let meanSq = 0;
  let gamma = 0;
  for (let l = 0; l < 4; l++) {
    const y = years[l] ?? 0;
    const s = shares[l] ?? 0;
    const pLo = ph[l] ?? 0;
    const pHi = ph[l + 1] ?? 0;
    mean += s * y;
    meanSq += s * y * y;
    gamma += y * (pLo - pHi);
  }
  return {
    mean,
    variance: meanSq - mean * mean,
    gamma,
  };
}

/**
 * Interpolated probability (%) of dying before age 18 for a birth year and sex,
 * clamped to `[0, 99.9]` matching v104 `childQ(p, female, b)`.
 */
export function computeChildhoodMortalityPct(
  curves: CohortCurves,
  sex: Sex | SexCode,
  birthYear: number,
): number {
  const arr = isFemaleInput(sex) ? curves.ch18.w : curves.ch18.m;
  return clamp(interpolateCurve(arr, COHORT_BASE_YEAR, COHORT_STEP_YEARS, birthYear), 0, 99.9);
}
