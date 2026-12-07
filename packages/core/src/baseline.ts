/**
 * World derivative calibration (`prepareWorldDerivatives` matching v104 `prep(p)`)
 * and deterministic baseline population generation (`initializeBaselinePopulation` matching `setup()`).
 * Uses SoA TypedArray buffers and stateless keyed PRNG streams with zero per-person allocations.
 */

import { evaluateDriftGrowthFactor } from "./chains/aging.ts";
import { FTLD_MAX_ONSET_AGE, FTLD_MIN_ONSET_AGE } from "./chains/early-non-ad.ts";
import { evaluateFallingResilienceMultiplier } from "./chains/falling-resilience.ts";
import {
  LEWY_HAZARD_DOUBLING_YRS,
  LEWY_HAZARD_PLATEAU_AGE,
  LEWY_ONSET_MIN_AGE,
} from "./chains/lewy-body.ts";
import {
  type CausalChainPlugin,
  type ChainBaselineContext,
  type ChainOnsetHazardContext,
  type ChainRegistry,
  type MutableOnsetHazardMultipliers,
  resolveCustomChainParams,
} from "./chains/registry.ts";
import {
  computeEducationCutpoints,
  computeEducationMoments,
  computeEducationShares,
  DEFAULT_COHORT_CURVES,
  EDU_REF,
  EDU_REF_YEAR,
} from "./cohort-effects.ts";
import { clamp, invNormalCdf, meanOneLogNormal } from "./math.ts";
import {
  ADULT_ANCHOR_AGE,
  type ChildhoodMortalityCalibration,
  computeChildhoodMortalityCalibration,
  evaluateChildhoodMortality,
  type MortalityDerivatives,
  prepareMortalityDerivatives,
} from "./mortality.ts";
import { createPopulationStore, type PopulationStore } from "./population.ts";
import {
  exponential,
  normal01,
  normal01FromBase,
  prepareStreamPersonBase,
  StreamId,
  streamIdFor,
  uniform01,
} from "./prng.ts";
import {
  AGE_MAX,
  AGE_MIN,
  APOE_E2_FREQ,
  DEFAULT_MORTALITY_TABLE,
  EDUCATION_LEVELS,
} from "./schema.ts";
import type {
  CohortCurves,
  CustomChainParamValues,
  MortalityTable,
  RareVariantCode,
  SexCode,
  WorldConfig,
  WorldParams,
} from "./types.ts";

export const ETIV_REF = 1490;
export const A_POS_CL = 20;
export const T_POS_SUVR = 1.3;

export const RARE_VARIANT_GENES = ["PSEN1", "APP", "PSEN2"] as const;
export const RARE_VARIANT_SHARES: readonly [number, number, number] = [0.7, 0.2, 0.1];
export const RARE_VARIANT_ONSET_MEAN: readonly [number, number, number] = [43.6, 50.4, 53.7];
export const RARE_VARIANT_ONSET_SD: readonly [number, number, number] = [7.2, 5.2, 7.8];
export const RARE_VARIANT_LEAD_YEARS = 25;
export const RARE_VARIANT_TAU_K_MULT = 2.5;
export const RARE_VARIANT_TAU_MAX_MULT = 1.5;

export interface WorldDerivatives {
  readonly accelRate: Float64Array;
  readonly cogRate: Float64Array;
  readonly cumAge: Float64Array;
  readonly driftGrowth: Float64Array;
  readonly resFallMult: Float64Array;
  readonly normCog: number;
  readonly normMot: number;
  readonly cdrW: number;
  readonly cdrS: number;
  readonly cdrLin: boolean;
  readonly cdrL: number;
  readonly mortality: MortalityDerivatives;
  readonly alphaA: number;
  readonly aFrom: number;
  readonly expA0: number;
  readonly h70: number;
  readonly alphaL: number;
  readonly expL0: number;
  readonly h85: number;
  readonly lamMS: number;
  readonly lnMetsSES: number;
  readonly alphaW: number;
  readonly expW0: number;
  readonly hW85: number;
  readonly alphaStroke: number;
  readonly hStroke75: number;
  readonly alphaLewy: number;
  readonly hLewy78: number;
  readonly aC: number;
  readonly sC: number;
  readonly sdS: number;
  readonly crNorm: number;
  readonly eA: number;
  readonly eS: number;
  readonly eduRes: number;
  readonly eduB: number;
  readonly eduG: number;
  readonly aCd: number;
  readonly sCd: number;
  readonly sdU: number;
  readonly eduT: Float64Array;
  readonly eduNB: number;
  readonly childCalibration: ChildhoodMortalityCalibration | null;
  readonly bufB: number;
  readonly sR: number;
  readonly sQ: number;
  readonly sM: number;
  readonly lam: number;
  readonly lamE: number;
  readonly lnE4: number;
  readonly lnE2: number;
  readonly lnPRS: number;
  readonly rvT: number;
  readonly rvCut: readonly [number, number];
  readonly slOn: number;
  readonly enOn: number;
  readonly lnSleepAmy: number;
  readonly lnSleepCV: number;
  readonly lnEngCV: number;
  readonly bEngCog: number;
  readonly bEngBrain: number;
  readonly engRes: number;
  readonly lnPA: number;
  readonly pAK: number;
  readonly pAKn: number;
  readonly aNu: number;
  readonly aNuE: number;
  readonly aNuI: number;
  readonly tLag: number;
  readonly lnPT: number;
  readonly cTY3: number;
  readonly tauRef: number;
  readonly agingOn: number;
  readonly cvOn: number;
  readonly hipAbilE: number;
  readonly ctxHipE: number;
  readonly bpfHipE: number;
  readonly bpf40: number;
  readonly hip20: number;
  readonly hip40: number;
}

/**
 * Derive world-level lookup tables, variance-reconciled schooling/reserve weights,
 * onset hazard constants, and childhood mortality calibration matching v104 `prep(p)`.
 */
export function prepareWorldDerivatives(
  params: WorldParams,
  cohort: CohortCurves = DEFAULT_COHORT_CURVES,
  mortalityTable: MortalityTable = DEFAULT_MORTALITY_TABLE,
): WorldDerivatives {
  const tableLen = AGE_MAX + 2;
  const accelRate = new Float64Array(tableLen);
  const cogRate = new Float64Array(tableLen);
  const cumAge = new Float64Array(tableLen);
  const driftGrowth = new Float64Array(tableLen);
  const resFallMult = new Float64Array(tableLen);
  const cd = params.cogDbl > 0 ? params.cogDbl : params.accel;

  for (let a = 0; a <= AGE_MAX + 1; a++) {
    accelRate[a] = 2 ** ((a - 70) / params.accel);
    cogRate[a] = 2 ** ((a - 70) / cd);
    driftGrowth[a] = evaluateDriftGrowthFactor(a, params.driftDbl, params.driftTop);
    resFallMult[a] = evaluateFallingResilienceMultiplier(
      a,
      params.resil,
      params.resFallAge,
      params.resFallDbl,
    );
  }
  for (let a = AGE_MIN + 1; a <= AGE_MAX + 1; a++) {
    cumAge[a] = (cumAge[a - 1] ?? 0) + (accelRate[a - 1] ?? 0);
  }

  const agingOn = params.aging ? 1 : 0;
  const normCog = (agingOn * (params.mem70 + params.spd70 + params.exe70)) / 3;
  const normMot = agingOn * params.mot70;

  const cdrW = Math.max(0.02, params.cdrMci) / Math.LN10;
  const cdrS = Math.max(0.02, params.cdr9) / Math.log(15 / 9);
  const cdrLin = params.cdrLin !== false;
  const cdrL = 6 / Math.max(0.02, params.cdr9);

  const mortality = prepareMortalityDerivatives(params, mortalityTable);

  // Onset hazard calibration
  const alphaA = Math.LN2 / params.amyDbl;
  const aFrom = clamp(params.amyFrom, ADULT_ANCHOR_AGE, 65);
  const expA0 = Math.exp(-(70 - aFrom) * alphaA);
  const h70 =
    expA0 < 1 ? (-Math.log(1 - Math.min(99.9, params.aPos70) / 100) * alphaA) / (1 - expA0) : 0;

  const alphaL = Math.LN2 / 8;
  const expL0 = Math.exp(-(85 - ADULT_ANCHOR_AGE) * alphaL);
  const h85 = (-Math.log(1 - Math.min(99.9, params.late85) / 100) * alphaL) / (1 - expL0);

  const lamMS = -Math.log(1 - Math.min(99.9, params.mets60) / 100) / 35;
  const lnMetsSES = Math.log(params.metsSES);

  const alphaW = Math.LN2 / params.wmhDbl;
  const expW0 = Math.exp(-(85 - ADULT_ANCHOR_AGE) * alphaW);
  const hW85 = (-Math.log(1 - clamp(params.wmh85, 0, 99.9) / 100) * alphaW) / (1 - expW0);

  const alphaStroke = Math.LN2 / Math.max(0.5, params.strokeDbl);
  const expStroke0 = Math.exp(-(75 - ADULT_ANCHOR_AGE) * alphaStroke);
  const hStroke75 =
    params.stroke75 > 0 && expStroke0 < 1
      ? (-Math.log(1 - clamp(params.stroke75, 0, 99.9) / 100) * alphaStroke) / (1 - expStroke0)
      : 0;

  const alphaLewy = Math.LN2 / LEWY_HAZARD_DOUBLING_YRS;
  const lewyUnitIntegral50To80 =
    (1 - Math.exp(-(LEWY_HAZARD_PLATEAU_AGE - LEWY_ONSET_MIN_AGE) * alphaLewy)) / alphaLewy +
    Math.max(0, 80 - LEWY_HAZARD_PLATEAU_AGE);
  const hLewy78 =
    params.lewy80 > 0 && lewyUnitIntegral50To80 > 0
      ? -Math.log(1 - clamp(params.lewy80, 0, 99.9) / 100) / lewyUnitIntegral50To80
      : 0;

  // Reserve & schooling variance reconciliation
  const rr = params.rSesAbility;
  const aC = params.reserve ? params.abilityCog : 0;
  const sC = params.reserve ? params.sesCog : 0;
  const ve = aC * aC + sC * sC + 2 * aC * sC * rr;
  const sdS = Math.sqrt(Math.max(0.05, 1 - ve));
  const crNorm = Math.sqrt(Math.max(1e-12, ve));

  const eA0 = params.eduAbil || 0;
  const eS0 = params.eduSES || 0;
  const vS = eA0 * eA0 + eS0 * eS0 + 2 * eA0 * eS0 * rr;
  const sc = vS > 0.95 ? Math.sqrt(0.95 / vS) : 1;
  const eA = eA0 * sc;
  const eS = eS0 * sc;
  const eduRes = Math.sqrt(Math.max(0.05, 1 - (eA * eA + eS * eS + 2 * eA * eS * rr)));
  const eduB = params.edu ? params.eduCog || 0 : 0;

  const moW = computeEducationMoments(
    computeEducationShares(DEFAULT_COHORT_CURVES, 1, EDU_REF_YEAR),
  );
  const moM = computeEducationMoments(
    computeEducationShares(DEFAULT_COHORT_CURVES, 0, EDU_REF_YEAR),
  );
  const eduG = (moW.gamma + moM.gamma) / 2;
  const vY = (moW.variance + moM.variance) / 2;

  const aCd = aC > 0 ? aC - eduB * eduG * eA : 0;
  const sCd = sC > 0 ? sC - eduB * eduG * eS : 0;
  const vLin = aCd * aCd + sCd * sCd + 2 * aCd * sCd * rr;
  const cSL = aCd * (eA + eS * rr) + sCd * (eS + eA * rr);
  const sdU = Math.sqrt(Math.max(0.05, 1 - vLin - eduB * eduB * vY - 2 * eduB * eduG * cSL));

  const eduNB = Math.max(1, params.birthMax - params.birthMin + 1);
  const eduT = new Float64Array(2 * eduNB * 3);
  for (let f = 0; f < 2; f++) {
    const sex: SexCode = f === 0 ? 1 : 0;
    for (let j = 0; j < eduNB; j++) {
      const cuts = computeEducationCutpoints(
        computeEducationShares(cohort, sex, params.birthMin + j),
      );
      const baseIdx = (f * eduNB + j) * 3;
      eduT[baseIdx] = cuts[0];
      eduT[baseIdx + 1] = cuts[1];
      eduT[baseIdx + 2] = cuts[2];
    }
  }

  const childCalibration = params.child
    ? computeChildhoodMortalityCalibration(params, cohort, mortalityTable)
    : null;

  const bufB = params.reserve ? -Math.log(1 - Math.min(95, params.buffer) / 100) : 0;
  const sR = params.resil ? params.resistSD : 0;
  const sQ = params.resil ? params.resilSD : 0;
  const sM = params.maintOn ? params.maintSD : 0;
  const lam = Math.sqrt(params.traitR);
  const lamE = Math.sqrt(1 - params.traitR);

  const lnE4 = params.gen ? Math.log(params.e4HR) : 0;
  const lnE2 = params.gen ? Math.log(params.e2HR) : 0;
  const lnPRS = params.gen ? Math.log(params.prsHR) : 0;
  const rvT =
    params.rare && params.rareRate > 0
      ? invNormalCdf(Math.min(0.5, params.rareRate / 1e5))
      : Number.NEGATIVE_INFINITY;
  const rvCut: readonly [number, number] = [
    invNormalCdf(RARE_VARIANT_SHARES[0]),
    invNormalCdf(RARE_VARIANT_SHARES[0] + RARE_VARIANT_SHARES[1]),
  ];

  const slOn = params.sleep ? 1 : 0;
  const enOn = params.engage ? 1 : 0;
  const lnSleepAmy = params.sleep ? Math.log(params.sleepAmy) : 0;
  const lnSleepCV = params.sleep ? Math.log(params.sleepCVin) : 0;
  const lnEngCV = params.engage ? Math.log(params.engCV) : 0;
  const bEngCog = params.engage ? -Math.log(1 - Math.min(90, params.engCog) / 100) : 0;
  const bEngBrain = params.engage ? -Math.log(1 - Math.min(90, params.engBrain) / 100) : 0;
  const vE =
    params.engSES * params.engSES +
    params.engAbil * params.engAbil +
    2 * params.engSES * params.engAbil * rr;
  const engRes = Math.sqrt(Math.max(0.05, 1 - vE));

  const lnPA = Math.log(params.pAmyX);
  const pAK = Math.max(params.pAmyK, 0);
  const pAKn = pAK > 0 ? 1 - Math.exp(-88 / pAK) : 1;
  const aNu = clamp(params.amyNu, 0.02, 2);
  const aNuE = 2 ** aNu - 1;
  const aNuI = 1 / aNu;
  const tLag = params.lagPos === false ? 0.05 : Math.max(0.02, T_POS_SUVR - params.tauBase);
  const lnPT = Math.log(params.pTauX || 1);
  const cTY3 = Math.max(0, params.cogTY || 0) ** 3;
  const tauRef = params.tauMax;

  const hipAbilE = Math.sqrt(Math.max(0, 1 - params.hipAbil * params.hipAbil));
  const ctxHipE = Math.sqrt(Math.max(0, 1 - params.ctxHipR * params.ctxHipR));
  const bpfHipE = Math.sqrt(Math.max(0, 1 - params.bpfHipR * params.bpfHipR));
  const bpf40 = params.bpf20 * (1 - (20 * agingOn * params.wbAge) / 100);
  const hip20 = (params.hipShare / 100) * params.bpf20 * ETIV_REF;
  const hip40 = hip20 * Math.exp((-20 * agingOn * params.hipLoss) / 100);

  return {
    accelRate,
    cogRate,
    cumAge,
    driftGrowth,
    resFallMult,
    normCog,
    normMot,
    cdrW,
    cdrS,
    cdrLin,
    cdrL,
    mortality,
    alphaA,
    aFrom,
    expA0,
    h70,
    alphaL,
    expL0,
    h85,
    lamMS,
    lnMetsSES,
    alphaW,
    expW0,
    hW85,
    alphaStroke,
    hStroke75,
    alphaLewy,
    hLewy78,
    aC,
    sC,
    sdS,
    crNorm,
    eA,
    eS,
    eduRes,
    eduB,
    eduG,
    aCd,
    sCd,
    sdU,
    eduT,
    eduNB,
    childCalibration,
    bufB,
    sR,
    sQ,
    sM,
    lam,
    lamE,
    lnE4,
    lnE2,
    lnPRS,
    rvT,
    rvCut,
    slOn,
    enOn,
    lnSleepAmy,
    lnSleepCV,
    lnEngCV,
    bEngCog,
    bEngBrain,
    engRes,
    lnPA,
    pAK,
    pAKn,
    aNu,
    aNuE,
    aNuI,
    tLag,
    lnPT,
    cTY3,
    tauRef,
    agingOn,
    cvOn: params.mets ? 1 : 0,
    hipAbilE,
    ctxHipE,
    bpfHipE,
    bpf40,
    hip20,
    hip40,
  };
}

function drawApoeAllele(u: number, e4Freq: number): 2 | 3 | 4 {
  if (u < e4Freq) return 4;
  if (u < e4Freq + APOE_E2_FREQ) return 2;
  return 3;
}

/**
 * Allocation-free piecewise hazard integration for WMH lesion onset matching v104 `wmhOnset`.
 */
function computeWmhOnsetAge(
  msOn: number,
  aOn: number,
  fWv: number,
  fWa: number,
  alphaW: number,
  hW85: number,
  wE: number,
): number {
  const hasMs = Number.isFinite(msOn) && msOn > ADULT_ANCHOR_AGE && msOn < 200;
  const hasAmy = Number.isFinite(aOn) && aOn > ADULT_ANCHOR_AGE && aOn < 200;
  let cut0 = Number.NaN;
  let cut1 = Number.NaN;
  if (hasMs && hasAmy) {
    cut0 = Math.min(msOn, aOn);
    cut1 = Math.max(msOn, aOn);
  } else if (hasMs) {
    cut0 = msOn;
  } else if (hasAmy) {
    cut0 = aOn;
  }

  let a0 = ADULT_ANCHOR_AGE;
  let hCum = 0;

  if (Number.isFinite(cut0)) {
    const m =
      (Number.isFinite(msOn) && a0 >= msOn ? fWv : 1) *
      (Number.isFinite(aOn) && a0 >= aOn ? fWa : 1);
    const e0 = Math.exp(alphaW * (a0 - 85));
    const dH = ((m * hW85) / alphaW) * (Math.exp(alphaW * (cut0 - 85)) - e0);
    if (hCum + dH < wE) {
      hCum += dH;
      a0 = cut0;
    } else {
      return 85 + Math.log(((wE - hCum) * alphaW) / (m * hW85) + e0) / alphaW;
    }
  }

  if (Number.isFinite(cut1)) {
    const m =
      (Number.isFinite(msOn) && a0 >= msOn ? fWv : 1) *
      (Number.isFinite(aOn) && a0 >= aOn ? fWa : 1);
    const e0 = Math.exp(alphaW * (a0 - 85));
    const dH = ((m * hW85) / alphaW) * (Math.exp(alphaW * (cut1 - 85)) - e0);
    if (hCum + dH < wE) {
      hCum += dH;
      a0 = cut1;
    } else {
      return 85 + Math.log(((wE - hCum) * alphaW) / (m * hW85) + e0) / alphaW;
    }
  }

  const mFinal =
    (Number.isFinite(msOn) && a0 >= msOn ? fWv : 1) * (Number.isFinite(aOn) && a0 >= aOn ? fWa : 1);
  const eFinal = Math.exp(alphaW * (a0 - 85));
  return 85 + Math.log(((wE - hCum) * alphaW) / (mFinal * hW85) + eFinal) / alphaW;
}

/**
 * Allocation-free piecewise hazard integration for acute clinical stroke onset (`>= 40`).
 */
function computeStrokeOnsetAge(
  msOn: number,
  sexMult: number,
  metsHR: number,
  alphaS: number,
  hS75: number,
  eStroke: number,
): number {
  const baseH = hS75 * sexMult;
  if (baseH <= 0) return Number.NaN;
  const hasMs = Number.isFinite(msOn) && msOn < 200;
  let a0 = ADULT_ANCHOR_AGE;
  let hCum = 0;

  if (hasMs && msOn > ADULT_ANCHOR_AGE) {
    const e0 = Math.exp(alphaS * (a0 - 75));
    const dH = (baseH / alphaS) * (Math.exp(alphaS * (msOn - 75)) - e0);
    if (hCum + dH >= eStroke) {
      return 75 + Math.log(((eStroke - hCum) * alphaS) / baseH + e0) / alphaS;
    }
    hCum += dH;
    a0 = msOn;
  }

  const mFinal = hasMs && a0 >= msOn ? baseH * metsHR : baseH;
  const eFinal = Math.exp(alphaS * (a0 - 75));
  return 75 + Math.log(((eStroke - hCum) * alphaS) / mFinal + eFinal) / alphaS;
}

/**
 * Allocation-free piecewise hazard integration for Lewy body onset (`>= 50`),
 * with exponential growth until `LEWY_HAZARD_PLATEAU_AGE` (78) and constant hazard thereafter,
 * plus co-pathology multiplier `lewyAD` after amyloid onset `aOn`.
 */
function computeLewyOnsetAge(
  aOn: number,
  sexMult: number,
  lewyAD: number,
  alphaL: number,
  h78: number,
  eLewy: number,
): number {
  const baseH = h78 * sexMult;
  if (baseH <= 0) return Number.NaN;
  const pAge = LEWY_HAZARD_PLATEAU_AGE;
  const hasAmy = Number.isFinite(aOn) && aOn < 200;

  let cut0 = Number.NaN;
  let cut1 = Number.NaN;
  if (hasAmy && aOn > LEWY_ONSET_MIN_AGE) {
    if (aOn < pAge) {
      cut0 = aOn;
      cut1 = pAge;
    } else if (aOn > pAge) {
      cut0 = pAge;
      cut1 = aOn;
    } else {
      cut0 = pAge;
    }
  } else {
    cut0 = pAge;
  }

  let a0 = LEWY_ONSET_MIN_AGE;
  let hCum = 0;

  const trySegment = (segEnd: number): number => {
    const m = hasAmy && a0 >= aOn ? baseH * lewyAD : baseH;
    if (segEnd <= pAge) {
      const e0 = Math.exp(alphaL * (a0 - pAge));
      const dH = (m / alphaL) * (Math.exp(alphaL * (segEnd - pAge)) - e0);
      if (hCum + dH >= eLewy) {
        return pAge + Math.log(((eLewy - hCum) * alphaL) / m + e0) / alphaL;
      }
      hCum += dH;
      a0 = segEnd;
      return Number.NaN;
    }
    const dH = m * (segEnd - a0);
    if (hCum + dH >= eLewy) {
      return a0 + (eLewy - hCum) / m;
    }
    hCum += dH;
    a0 = segEnd;
    return Number.NaN;
  };

  if (Number.isFinite(cut0) && cut0 > a0) {
    const hit = trySegment(cut0);
    if (Number.isFinite(hit)) return hit;
  }
  if (Number.isFinite(cut1) && cut1 > a0) {
    const hit = trySegment(cut1);
    if (Number.isFinite(hit)) return hit;
  }

  const mFinal = hasAmy && a0 >= aOn ? baseH * lewyAD : baseH;
  return a0 + (eLewy - hCum) / mFinal;
}

/**
 * Generate all `N` simulated individuals' static baseline traits, age-20/40 baselines,
 * childhood mortality outcomes (if enabled), and baseline event onset ages into a
 * Structure-of-Arrays `PopulationStore`.
 */
export function initializeBaselinePopulation(
  config: WorldConfig,
  curves: CohortCurves = config.cohort,
  precomputed?: WorldDerivatives,
  chainRegistry?: ChainRegistry<WorldParams>,
): PopulationStore {
  const p: WorldParams = { ...config.p };
  const k =
    precomputed ?? prepareWorldDerivatives(p, curves, config.mortality ?? DEFAULT_MORTALITY_TABLE);
  const extraSpecs = chainRegistry ? chainRegistry.getExtraChannelSpecs() : {};
  const baselineChannelIds = Object.values(extraSpecs)
    .filter((spec) => spec.tier === "baseline")
    .map((spec) => spec.id);
  const store = createPopulationStore(p.N, baselineChannelIds);
  const n = p.N;
  const seed = p.seed;

  const birthMin = p.birthMin;
  const birthMax = p.birthMax;
  const birthSpan = birthMax - birthMin + 1;
  const rr = p.rSesAbility;
  const abilResidualScale = Math.sqrt(Math.max(0, 1 - rr * rr));
  const ta = p.tivAbil || 0;
  const tivResidualScale = Math.sqrt(Math.max(0, 1 - ta * ta));
  const eduYearsTable = EDUCATION_LEVELS.years;
  const adActive = Boolean(p.ad || p.adx);
  const tsd = p.termSD || 0;
  const defaultFemaleProb = p.pctFemale / 100;

  const sexAging = p.sexAging;
  const sexCV = p.sexCV;
  const sexAD = p.sexAD;
  const sexSleep = p.sexSleep;
  const sexEng = p.sexEng;
  const e4Freq = p.e4Freq;
  const rareOn = p.rare;
  const engSES = p.engSES;
  const engAbil = p.engAbil;
  const cohortCog = p.cohortCog;
  const sexMem = p.sexMem;
  const etivF = p.etivF;
  const etivM = p.etivM;
  const etivSD = p.etivSD;
  const hipAbil = p.hipAbil;
  const hipLoss = p.hipLoss;
  const hipLossSD = p.hipLossSD;
  const hipKnee = p.hipKnee;
  const hipKneeSD = p.hipKneeSD;
  const ctxHipR = p.ctxHipR;
  const ctxMean = p.ctxMean;
  const ctxSD = p.ctxSD;
  const bpfHipR = p.bpfHipR;
  const wbAge = p.wbAge;
  const wbSD = p.wbSD;
  const bpf20 = p.bpf20;
  const wmh50P = p.wmh50;
  const wmhSD = p.wmhSD;
  const tauBase = p.tauBase;
  const tauBaseSD = p.tauBaseSD;
  const partRate = p.partRate;
  const partSD = p.partSD;
  const ptauBase = p.ptauBase;
  const ptauSD = p.ptauSD;
  const amyBase = p.amyBase;
  const amyBaseSD = p.amyBaseSD;
  const amyMax = p.amyMax;
  const amyMaxSD = p.amyMaxSD;
  const genOn = p.gen;
  const e44HR = p.e44HR;
  const amyK = p.amyK;
  const lag = p.lag;
  const lagSD = p.lagSD;
  const lagAge = p.lagAge;
  const tauK = p.tauK;
  const tauKSD = p.tauKSD;
  const tauE4 = p.tauE4;
  const tauFem = p.tauFem;
  const tauMax = p.tauMax;
  const tauMaxSD = p.tauMaxSD;
  const lateOn = p.late;
  const lateAD = p.lateAD;
  const metsOn = p.mets;
  const wmhGrow = p.wmhGrow;
  const wmhGrowSD = p.wmhGrowSD;
  const wmhSeed = p.wmhSeed;
  const wmhCap = p.wmhCap;
  const wmhCapSD = p.wmhCapSD;
  const wmhHR = p.wmhHR;
  const amyWMH = p.amyWMH;
  const strokeOn = p.stroke;
  const sexStroke = p.sexStroke;
  const strokeMetsHR = p.strokeMetsHR;
  const strokeSevSD = p.strokeSevSD;
  const lewyOn = p.lewy;
  const sexLewy = p.sexLewy;
  const lewyAD = p.lewyAD;
  const ftldOn = p.ftld;
  const ftldRisk = p.ftldRisk;
  const ftldPeakAge = p.ftldPeakAge;
  const ftldPeakSD = p.ftldPeakSD;
  const termRate = p.termRate || 0;

  const kChildCal = k.childCalibration;
  const kEduNB = k.eduNB;
  const kEduT = k.eduT;
  const kRvT = k.rvT;
  const kRvCut0 = k.rvCut[0];
  const kRvCut1 = k.rvCut[1];
  const kLam = k.lam;
  const kLamE = k.lamE;
  const kSM = k.sM;
  const kSQ = k.sQ;
  const kSR = k.sR;
  const kAC = k.aC;
  const kSC = k.sC;
  const kCrNorm = k.crNorm;
  const kBufB = k.bufB;
  const kEngRes = k.engRes;
  const kES = k.eS;
  const kEA = k.eA;
  const kEduRes = k.eduRes;
  const kACd = k.aCd;
  const kSCd = k.sCd;
  const kEduB = k.eduB;
  const kSdU = k.sdU;
  const kSdS = k.sdS;
  const kAgingOn = k.agingOn;
  const kHipAbilE = k.hipAbilE;
  const kHip20 = k.hip20;
  const kCtxHipE = k.ctxHipE;
  const kBpfHipE = k.bpfHipE;
  const kH70 = k.h70;
  const kLnE4 = k.lnE4;
  const kLnE2 = k.lnE2;
  const kLnPRS = k.lnPRS;
  const kLnSleepAmy = k.lnSleepAmy;
  const kAlphaA = k.alphaA;
  const kExpA0 = k.expA0;
  const kANu = k.aNu;
  const kANuE = k.aNuE;
  const kTLag = k.tLag;
  const kH85 = k.h85;
  const kAlphaL = k.alphaL;
  const kExpL0 = k.expL0;
  const kLnMetsSES = k.lnMetsSES;
  const kLnEngCV = k.lnEngCV;
  const kLnSleepCV = k.lnSleepCV;
  const kLamMS = k.lamMS;
  const kHW85 = k.hW85;
  const kAlphaW = k.alphaW;
  const kHStroke75 = k.hStroke75;
  const kAlphaStroke = k.alphaStroke;
  const kHLewy78 = k.hLewy78;
  const kAlphaLewy = k.alphaLewy;
  const lnFem = k.mortality.lnFem;
  const lnSes = k.mortality.lnSes;
  const lnImp = k.mortality.lnImp;

  const onsetEntries: {
    readonly plugin: CausalChainPlugin<WorldParams>;
    readonly modifyOnsetHazards: NonNullable<
      NonNullable<CausalChainPlugin<WorldParams>["hooks"]>["modifyOnsetHazards"]
    >;
    readonly extParams: CustomChainParamValues;
  }[] = [];
  if (chainRegistry) {
    for (const plugin of chainRegistry.getHookedChains()) {
      const fn = plugin.hooks?.modifyOnsetHazards;
      if (fn) {
        onsetEntries.push({
          plugin,
          modifyOnsetHazards: fn,
          extParams: resolveCustomChainParams(plugin, config),
        });
      }
    }
  }
  const hasOnsetHooks = onsetEntries.length > 0;
  let activeOnsetPluginId = "";
  const onsetMults: MutableOnsetHazardMultipliers = {
    amyloidHrMult: 1,
    lateHrMult: 1,
    cvRiskHrMult: 1,
    wmhHrMult: 1,
  };
  const onsetCtx = {
    personId: 0,
    seed,
    birthYear: 0,
    female: false,
    ses: 0,
    childhoodAbility: 0,
    educationYears: 0,
    apoeE4: 0,
    apoeE2: 0,
    prs: 0,
    resistance: 0,
    resilience: 0,
    maintenance: 0,
    sleepTrait: 0,
    engagementTrait: 0,
    store,
    config,
    extParams: {} as CustomChainParamValues,
    streamId(varName: string): number {
      return streamIdFor(`lab:${activeOnsetPluginId}:${varName}`);
    },
  };

  for (let i = 0; i < n; i++) {
    // 1. Birth year, day of year & sex
    const yb = uniform01(seed, StreamId.BIRTH_YEAR, i, 0) * birthSpan;
    const ybFloor = Math.floor(yb);
    const birthYear = Math.min(birthMax, birthMin + ybFloor);
    const doy = Math.min(364, Math.floor((yb - ybFloor) * 365));
    const jb = clamp(birthYear - birthMin, 0, kEduNB - 1);
    const coh = (birthYear - 1950) / 10;

    const femaleProb = kChildCal ? (kChildCal.chPF[jb] ?? defaultFemaleProb) : defaultFemaleProb;
    const female: SexCode = uniform01(seed, StreamId.SEX, i, 0) < femaleProb ? 1 : 0;

    store.birthYear[i] = birthYear;
    store.dayOfYear[i] = doy;
    store.sex[i] = female;

    const fxA = female === 1 ? sexAging : 1;
    const fxC = female === 1 ? sexCV : 1;
    const fxD = female === 1 ? sexAD : 1;
    const fxS = female === 1 ? sexSleep : 1;
    const fxE = female === 1 ? sexEng : 1;

    // 2. Family SES & childhood ability
    const reserveBase = prepareStreamPersonBase(seed, StreamId.RESERVE, i);
    const ses = normal01FromBase(reserveBase, 0);
    const abil = rr * ses + abilResidualScale * normal01FromBase(reserveBase, 1);
    store.familySes[i] = ses;
    store.childhoodAbility[i] = abil;

    // 3. Childhood mortality (`child` toggle)
    if (kChildCal) {
      const childOutcome = evaluateChildhoodMortality(
        female,
        ses,
        abil,
        birthYear,
        kChildCal,
        seed,
        i,
      );
      if (childOutcome.died) {
        store.diedInChildhood[i] = 1;
        store.deathAge[i] = childOutcome.deathAge;
      }
    }

    // 4. Genetics (APOE, PRS, rare autosomal dominant variants)
    const a1 = drawApoeAllele(uniform01(seed, StreamId.APOE, i, 0), e4Freq);
    const a2 = drawApoeAllele(uniform01(seed, StreamId.APOE, i, 1), e4Freq);
    const n4 = (a1 === 4 ? 1 : 0) + (a2 === 4 ? 1 : 0);
    const n2 = (a1 === 2 ? 1 : 0) + (a2 === 2 ? 1 : 0);
    const geno = n2 === 2 ? 0 : n2 === 1 ? (n4 > 0 ? 2 : 1) : n4 === 0 ? 3 : n4 === 1 ? 4 : 5;
    const prs = normal01(seed, StreamId.APOE, i, 2);

    store.apoeE4[i] = n4;
    store.apoeE2[i] = n2;
    store.apoeGenotype[i] = geno;
    store.prs[i] = prs;

    let rv: RareVariantCode = 0;
    let rvX = Number.NaN;
    if (rareOn && normal01(seed, StreamId.RARE_VARIANT, i, 0) < kRvT) {
      const rvBase = prepareStreamPersonBase(seed, StreamId.RARE_VARIANT, i);
      const zRvGene = normal01FromBase(rvBase, 1);
      rv = zRvGene < kRvCut0 ? 1 : zRvGene < kRvCut1 ? 2 : 3;
      const zRvOnset = normal01FromBase(rvBase, 2);
      const meanOnset = RARE_VARIANT_ONSET_MEAN[rv - 1] ?? 43.6;
      const sdOnset = RARE_VARIANT_ONSET_SD[rv - 1] ?? 7.2;
      rvX = meanOnset + sdOnset * zRvOnset;
    }
    store.rareVariant[i] = rv;
    store.rareVariantOnsetAge[i] = rvX;

    // 5. Resistance, resilience, maintenance & cognitive reserve
    const resilBase = prepareStreamPersonBase(seed, StreamId.RESILIENCE, i);
    const zShared = normal01FromBase(resilBase, 0);
    const R = kLam * zShared + kLamE * normal01FromBase(resilBase, 1);
    const Q = kLam * zShared + kLamE * normal01FromBase(resilBase, 2);
    const M = normal01FromBase(resilBase, 3);
    const mfac = meanOneLogNormal(-kSM, M);
    const bBrain = meanOneLogNormal(-kSQ, Q);
    const crz = kCrNorm > 1e-6 ? (kAC * abil + kSC * ses) / kCrNorm : 0;
    const bRes = meanOneLogNormal(-kBufB, crz);
    const bCog = bBrain * bRes;

    store.resistance[i] = R;
    store.resilience[i] = Q;
    store.maintenance[i] = M;
    store.reserveZ[i] = crz;
    store.maintenanceFactor[i] = mfac;
    store.resilienceBrainFactor[i] = bBrain;
    store.resilienceCogFactor[i] = bCog;

    // 6. Sleep & engagement baseline traits
    const sT = normal01(seed, StreamId.SLEEP_TRAIT, i, 0);
    const eT =
      engSES * ses + engAbil * abil + kEngRes * normal01(seed, StreamId.ENGAGEMENT_TRAIT, i, 0);
    store.sleepTrait[i] = sT;
    store.engagementTrait[i] = eT;

    // 7. Schooling attainment
    const eduS = kES * ses + kEA * abil + kEduRes * normal01(seed, StreamId.EDU_NOISE, i, 0);
    const tBase = ((female === 1 ? 0 : 1) * kEduNB + jb) * 3;
    const t0 = kEduT[tBase] ?? 0;
    const t1 = kEduT[tBase + 1] ?? 0;
    const t2 = kEduT[tBase + 2] ?? 0;
    const eduLevel = eduS < t0 ? 0 : eduS < t1 ? 1 : eduS < t2 ? 2 : 3;
    const eduY = eduYearsTable[eduLevel] ?? 12;
    store.educationPropensity[i] = eduS;
    store.educationLevel[i] = eduLevel;
    store.educationYears[i] = eduY;

    // 8. Age-40 cognitive & motivation baselines
    const mCoh = cohortCog * coh;
    const mAbil = kACd * abil;
    const mSes = kSCd * ses;
    const mEdu = kEduB * (eduY - EDU_REF);
    const mSex = (female === 1 ? 0.5 : -0.5) * sexMem;
    const sharedCog = mCoh + mAbil + mSes + mEdu;

    const baseCogBase = prepareStreamPersonBase(seed, StreamId.BASELINE_COG, i);
    const mem0 = sharedCog + mSex + kSdU * normal01FromBase(baseCogBase, 0);
    const exe0 = sharedCog + kSdU * normal01FromBase(baseCogBase, 1);
    const spd0 = sharedCog + kSdU * normal01FromBase(baseCogBase, 2);
    const sem0 = kAC * abil + kSC * ses + kSdS * normal01FromBase(baseCogBase, 3);
    const mot0 = normal01FromBase(baseCogBase, 4);

    store.episodic40[i] = mem0;
    store.executive40[i] = exe0;
    store.speed40[i] = spd0;
    store.semantic40[i] = sem0;
    store.motivation40[i] = mot0;
    store.globalCog40[i] = (mem0 + spd0 + exe0) / 3;

    // 9. Age-20/40 structural & biomarker baselines
    const etiv =
      (female === 1 ? etivF : etivM) +
      etivSD * (ta * abil + tivResidualScale * normal01FromBase(reserveBase, 2));
    const hs = etiv / ETIV_REF;
    const zh = hipAbil * abil + kHipAbilE * normal01FromBase(reserveBase, 3);
    const hipRate = kAgingOn * (hipLoss - hipLossSD * zh);
    const hipRef40 = Math.max(0.5, kHip20 * Math.exp((-20 * hipRate) / 100));
    const agingBase = prepareStreamPersonBase(seed, StreamId.AGING_RATE, i);
    const knee = hipKnee + hipKneeSD * normal01FromBase(agingBase, 0);
    const zc = ctxHipR * zh + kCtxHipE * normal01FromBase(reserveBase, 4);
    const ctx0 = Math.max(0.5, ctxMean + ctxSD * zc);
    const zb = bpfHipR * zh + kBpfHipE * normal01FromBase(reserveBase, 5);
    const wbSlope = Math.max(0, kAgingOn * (wbAge * mfac * fxA - wbSD * zb));
    const bpf0 = clamp(bpf20 * (1 - (20 * wbSlope) / 100), 0.4, 0.95);

    store.tivMl[i] = etiv;
    store.hipp20Ml[i] = kHip20 * hs;
    store.hipp40Ml[i] = hipRef40 * hs;
    store.hippRef40Ml[i] = hipRef40;
    store.hippLossRatePct[i] = hipRate;
    store.hippKneeAge[i] = knee;
    store.wb20Ml[i] = bpf20 * etiv;
    store.wb40Ml[i] = bpf0 * etiv;
    store.wb40Fraction[i] = bpf0;
    store.wbLossRatePct[i] = wbSlope;
    store.cortex40Mm[i] = ctx0;

    store.wmh50Ml[i] = wmh50P * Math.exp(wmhSD * normal01(seed, StreamId.EARLY_WMH, i, 0));
    const tauSuscBase = prepareStreamPersonBase(seed, StreamId.TAU_SUSCEPTIBILITY, i);
    store.tauBaseSuvr[i] = tauBase + tauBaseSD * normal01FromBase(tauSuscBase, 0);
    store.partRateSuvr[i] = partRate * meanOneLogNormal(partSD, normal01FromBase(agingBase, 1));
    store.ptauBasePgMl[i] = ptauBase * Math.exp(ptauSD * normal01FromBase(tauSuscBase, 1));

    const amySeedBase = prepareStreamPersonBase(seed, StreamId.AMYLOID_SEED, i);
    const clb = amyBase + amyBaseSD * normal01FromBase(amySeedBase, 0);
    const clmax = amyMax * Math.exp(amyMaxSD * normal01FromBase(amySeedBase, 1));
    store.amyloidBaseCl[i] = clb;
    store.amyloidMaxCl[i] = clmax;

    // 10. Pre-onset plugin hazard multipliers (zero overhead when unused)
    let amyHookMult = 1;
    let lateHookMult = 1;
    let cvHookMult = 1;
    let wmhHookMult = 1;
    if (hasOnsetHooks) {
      onsetMults.amyloidHrMult = 1;
      onsetMults.lateHrMult = 1;
      onsetMults.cvRiskHrMult = 1;
      onsetMults.wmhHrMult = 1;
      onsetCtx.personId = i;
      onsetCtx.birthYear = birthYear;
      onsetCtx.female = female === 1;
      onsetCtx.ses = ses;
      onsetCtx.childhoodAbility = abil;
      onsetCtx.educationYears = eduY;
      onsetCtx.apoeE4 = n4;
      onsetCtx.apoeE2 = n2;
      onsetCtx.prs = prs;
      onsetCtx.resistance = R;
      onsetCtx.resilience = Q;
      onsetCtx.maintenance = M;
      onsetCtx.sleepTrait = sT;
      onsetCtx.engagementTrait = eT;
      for (let hIdx = 0; hIdx < onsetEntries.length; hIdx++) {
        const entry = onsetEntries[hIdx];
        if (!entry) continue;
        activeOnsetPluginId = entry.plugin.id;
        onsetCtx.extParams = entry.extParams;
        entry.modifyOnsetHazards(onsetCtx as ChainOnsetHazardContext, onsetMults);
      }
      amyHookMult =
        Number.isFinite(onsetMults.amyloidHrMult) && onsetMults.amyloidHrMult >= 0
          ? onsetMults.amyloidHrMult
          : 1;
      lateHookMult =
        Number.isFinite(onsetMults.lateHrMult) && onsetMults.lateHrMult >= 0
          ? onsetMults.lateHrMult
          : 1;
      cvHookMult =
        Number.isFinite(onsetMults.cvRiskHrMult) && onsetMults.cvRiskHrMult >= 0
          ? onsetMults.cvRiskHrMult
          : 1;
      wmhHookMult =
        Number.isFinite(onsetMults.wmhHrMult) && onsetMults.wmhHrMult >= 0
          ? onsetMults.wmhHrMult
          : 1;
    }

    // 11. Amyloid & AD tau cascade onset/kinetics
    let aOn = Number.NaN;
    if (adActive) {
      if (rv > 0) {
        aOn = Math.max(AGE_MIN, rvX - RARE_VARIANT_LEAD_YEARS);
      } else if (kH70 > 0 && amyHookMult > 0) {
        const fE4 = n4 === 2 && genOn && e44HR > 0 ? e44HR : Math.exp(kLnE4 * n4);
        const fE2 = Math.exp(kLnE2 * n2);
        const fPRS = meanOneLogNormal(kLnPRS, prs);
        const fRes = meanOneLogNormal(-kSR, R);
        const fSleep = meanOneLogNormal(kLnSleepAmy * fxS, sT);
        const eAmy = exponential(1, seed, StreamId.AMYLOID_SUSCEPTIBILITY, i, 0);
        aOn =
          70 +
          Math.log(
            (eAmy * kAlphaA) / (kH70 * fE4 * fE2 * fPRS * fRes * fSleep * amyHookMult) + kExpA0,
          ) /
            kAlphaA;
      }
    }
    store.amyloidOnsetAge[i] = aOn;

    if (Number.isFinite(aOn)) {
      const f0 = clamp((A_POS_CL - clb) / clmax, 0.02, 0.9);
      const aMid = aOn + Math.log((f0 ** -kANu - 1) / kANuE) / amyK;
      const dA = clamp(aOn - 70, -30, 40);
      const tauRateBase = prepareStreamPersonBase(seed, StreamId.TAU_RATE, i);
      const zLag = normal01FromBase(tauRateBase, 0);
      const zTauK = normal01FromBase(tauRateBase, 1);
      const zTauMax = normal01FromBase(tauRateBase, 2);
      const tOn = aOn + lag * Math.exp(lagSD * zLag - (lagAge / 100) * dA);
      const kT =
        tauK *
        Math.exp(tauKSD * zTauK - 0.5 * kSR * R) *
        (genOn ? tauE4 ** n4 : 1) *
        (female === 1 ? tauFem : 1) *
        (rv > 0 ? RARE_VARIANT_TAU_K_MULT : 1);
      const tmax = tauMax * Math.exp(tauMaxSD * zTauMax) * (rv > 0 ? RARE_VARIANT_TAU_MAX_MULT : 1);
      const tMid = tOn + Math.log(Math.max(1.0001, tmax / kTLag) - 1) / kT;

      store.amyloidMidAge[i] = aMid;
      store.tauCurveOnsetAge[i] = tOn;
      store.tauRate[i] = kT;
      store.tauMaxDeltaSuvr[i] = tmax;
      store.tauMidAge[i] = tMid;
    }

    // 12. LATE onset
    const h85Eff = kH85 * lateHookMult;
    if (lateOn && h85Eff > 0) {
      const eLate = exponential(1, seed, StreamId.LATE_ONSET, i, 0);
      const aOnForLate = Number.isFinite(aOn) ? aOn : 999;
      const ea = Math.exp(kAlphaL * (clamp(aOnForLate, ADULT_ANCHOR_AGE, 130) - 85));
      const h1 = (h85Eff / kAlphaL) * (ea - kExpL0);
      if (eLate <= h1) {
        store.lateOnsetAge[i] = 85 + Math.log((eLate * kAlphaL) / h85Eff + kExpL0) / kAlphaL;
      } else {
        const lateMult = fxD === 1 ? lateAD : lateAD ** fxD;
        store.lateOnsetAge[i] =
          85 + Math.log(((eLate - h1) * kAlphaL) / (h85Eff * lateMult) + ea) / kAlphaL;
      }
    }

    // 13. Cardiovascular risk & WMH onset
    const fCvSES = meanOneLogNormal(-kLnMetsSES, ses);
    const fCvEng = meanOneLogNormal(kLnEngCV * fxE, eT);
    const fCvSleep = meanOneLogNormal(kLnSleepCV * fxS, sT);
    let msOn = Number.NaN;
    if (metsOn && kLamMS > 0 && cvHookMult > 0) {
      const eMets = exponential(1, seed, StreamId.VASCULAR_RISK, i, 0);
      msOn = 25 + eMets / (kLamMS * fCvSES * fCvEng * fCvSleep * cvHookMult);
    }
    store.cvRiskOnsetAge[i] = msOn;

    const cvdTrajBase = prepareStreamPersonBase(seed, StreamId.CVD_TRAJECTORY, i);
    store.wmhGrowthRate[i] =
      (wmhGrow / 100) * Math.exp(wmhGrowSD * normal01FromBase(cvdTrajBase, 0));
    store.wmhTopMl[i] = Math.max(
      2 * wmhSeed,
      wmhCap * Math.exp(wmhCapSD * normal01FromBase(cvdTrajBase, 1)),
    );

    const hW85Eff = kHW85 * wmhHookMult;
    if (metsOn && hW85Eff > 0) {
      const fWv = wmhHR ** fxC;
      const fWa = amyWMH ** fxD;
      const wE = exponential(1, seed, StreamId.CVD_ONSET, i, 0);
      store.wmhOnsetAge[i] = computeWmhOnsetAge(msOn, aOn, fWv, fWa, kAlphaW, hW85Eff, wE);
    }

    // 14. Acute Clinical Stroke onset & severity (v20)
    if (strokeOn && kHStroke75 > 0) {
      const strokeSexMult = female === 1 ? sexStroke : 1;
      const eStroke = exponential(1, seed, StreamId.STROKE_ONSET, i, 0);
      store.strokeOnsetAge[i] = computeStrokeOnsetAge(
        msOn,
        strokeSexMult,
        strokeMetsHR,
        kAlphaStroke,
        kHStroke75,
        eStroke,
      );
      store.strokeSeverity[i] = meanOneLogNormal(
        strokeSevSD,
        normal01(seed, StreamId.STROKE_SEVERITY, i, 0),
      );
    }

    // 15. Lewy Body / Alpha-Synuclein onset (v20)
    if (lewyOn && kHLewy78 > 0) {
      const lewySexMult = female === 1 ? sexLewy : 1;
      const eLewy = exponential(1, seed, StreamId.LEWY_ONSET, i, 0);
      store.lewyOnsetAge[i] = computeLewyOnsetAge(
        aOn,
        lewySexMult,
        lewyAD,
        kAlphaLewy,
        kHLewy78,
        eLewy,
      );
    }

    // 16. Frontotemporal & Early-Onset Non-AD Dementia onset (v20)
    if (ftldOn && ftldRisk > 0) {
      const uFtld = uniform01(seed, StreamId.EARLY_NON_AD_ONSET, i, 0);
      if (uFtld < ftldRisk / 100) {
        const zFtld = normal01(seed, StreamId.EARLY_NON_AD_TRAJECTORY, i, 0);
        store.earlyNonAdOnsetAge[i] = clamp(
          ftldPeakAge + ftldPeakSD * zFtld,
          FTLD_MIN_ONSET_AGE,
          FTLD_MAX_ONSET_AGE,
        );
      }
    }

    // 17. Terminal decline pace & fixed mortality hazard multiplier
    const tPace = meanOneLogNormal(tsd, normal01(seed, StreamId.TERMINAL_DECLINE, i, 0));
    store.terminalPace[i] = termRate * tPace;
    store.mortalityFixHr[i] = Math.exp((female === 1 ? lnFem : 0) + lnSes * ses + lnImp * coh);
  }

  if (chainRegistry) {
    const initEntries: {
      readonly plugin: CausalChainPlugin<WorldParams>;
      readonly initPerson: NonNullable<
        NonNullable<CausalChainPlugin<WorldParams>["hooks"]>["initPerson"]
      >;
      readonly extParams: CustomChainParamValues;
    }[] = [];
    for (const plugin of chainRegistry.getHookedChains()) {
      const initFn = plugin.hooks?.initPerson;
      if (initFn) {
        initEntries.push({
          plugin,
          initPerson: initFn,
          extParams: resolveCustomChainParams(plugin, config),
        });
      }
    }
    if (initEntries.length > 0) {
      let activePluginId = "";
      const ctx: {
        personId: number;
        readonly seed: number;
        readonly store: PopulationStore;
        readonly config: WorldConfig;
        extParams: CustomChainParamValues;
        streamId(varName: string): number;
      } = {
        personId: 0,
        seed,
        store,
        config,
        extParams: {},
        streamId(varName: string): number {
          return streamIdFor(`lab:${activePluginId}:${varName}`);
        },
      };
      for (let hIdx = 0; hIdx < initEntries.length; hIdx++) {
        const entry = initEntries[hIdx];
        if (!entry) continue;
        activePluginId = entry.plugin.id;
        ctx.extParams = entry.extParams;
        for (let i = 0; i < n; i++) {
          ctx.personId = i;
          entry.initPerson(ctx as ChainBaselineContext);
        }
      }
    }
  }

  return store;
}
