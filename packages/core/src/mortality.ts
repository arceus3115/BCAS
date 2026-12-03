/**
 * Adult Gompertz + Weibull terminal-phase mortality, Odense CDR-stage hazard multipliers,
 * Bell & Miller (2005) childhood mortality, and 2023 period life table calculations.
 */

import { computeChildhoodMortalityPct } from "./cohort-effects.ts";
import { clamp } from "./math.ts";
import type { PopulationStore } from "./population.ts";
import { exponential, StreamId } from "./prng.ts";
import { AGE_MAX, AGE_MIN, DEFAULT_MORTALITY_TABLE } from "./schema.ts";
import type {
  AdultGompertzMortalitySpec,
  CdrStageHazardMultipliers,
  CohortCurves,
  MortalityTable,
  SexCode,
  WorldParams,
} from "./types.ts";

export const ADULT_ANCHOR_AGE = 40;
export const TERM_K = 3;
export const TERM_GAMMA = 0.8929795115692493;
export const DEFAULT_BACKGROUND_HAZARD = 0.0005;
export const DEFAULT_RARE_VARIANT_MORTALITY = 0.12;

export interface ChildhoodMortalityCalibration {
  readonly birthMin: number;
  readonly birthYearCount: number;
  readonly chH: Float64Array;
  readonly chPF: Float64Array;
  readonly chBs: number;
  readonly chBa: number;
  readonly chV: number;
}

export interface MortalityDerivatives {
  readonly theta: number;
  readonly gomp: Float64Array;
  readonly backgroundHazard: number;
  readonly rareVariantMortality: number;
  readonly termOn: boolean;
  readonly tShare: number;
  readonly tScl: number;
  readonly tLead: number;
  readonly hrMets: number;
  readonly hrDem: number;
  readonly hrDem1: number;
  readonly hrDem2: number;
  readonly hrDem3: number;
  readonly lnFem: number;
  readonly lnSes: number;
  readonly lnImp: number;
}

export interface AdultYearMortalityInput {
  readonly age: number;
  readonly fixedHr: number;
  readonly hasVascularRisk: boolean;
  readonly vascularCvFactor?: number;
  readonly hasDementia: boolean;
  readonly cdrSb: number;
  readonly hasRareVariant: boolean;
  readonly derivatives: MortalityDerivatives;
  readonly terminalOnsetAge?: number;
  readonly terminalCumulativeHazard?: number;
  readonly terminalFixed?: boolean;
  readonly eTerm?: number;
}

export interface AdultYearMortalityStep {
  readonly baseHazard: number;
  readonly hazard: number;
  readonly terminalOnsetAge: number;
  readonly nextTerminalCumulativeHazard: number;
  readonly enteredTerminalPhase: boolean;
}

export interface AdultYearMortalityMutableStep {
  baseHazard: number;
  hazard: number;
  terminalOnsetAge: number;
  nextTerminalCumulativeHazard: number;
  enteredTerminalPhase: boolean;
}

export interface PeriodLifeTableRow {
  readonly age: number;
  readonly nAtRisk: number;
  readonly deaths: number;
  readonly qx: number;
  readonly lx: number;
}

export interface PeriodLifeTableResult {
  readonly referenceYear: number;
  readonly anchorAge: number;
  readonly medianAgeAtDeathAll: number;
  readonly medianAgeAtDeathFemale: number;
  readonly medianAgeAtDeathMale: number;
  readonly rowsAll: readonly PeriodLifeTableRow[];
  readonly rowsFemale: readonly PeriodLifeTableRow[];
  readonly rowsMale: readonly PeriodLifeTableRow[];
}

function sameNumberArray(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function resolveChildhoodRates(
  curves: CohortCurves,
  table: MortalityTable,
  sex: SexCode,
  birthYear: number,
): number {
  const defChild = DEFAULT_MORTALITY_TABLE.childhoodByBirthYear;
  const tableChild = table.childhoodByBirthYear;
  const tableCustom =
    !sameNumberArray(tableChild.w, defChild.w) || !sameNumberArray(tableChild.m, defChild.m);
  const curveDefault =
    sameNumberArray(curves.ch18.w, defChild.w) && sameNumberArray(curves.ch18.m, defChild.m);

  if (tableCustom && curveDefault) {
    const overriddenCurves: CohortCurves = {
      ...curves,
      ch18: { w: tableChild.w, m: tableChild.m },
    };
    return computeChildhoodMortalityPct(overriddenCurves, sex, birthYear);
  }
  return computeChildhoodMortalityPct(curves, sex, birthYear);
}

/**
 * Build the age-indexed Gompertz baseline mortality hazard table (`0 .. maxAge + 1`),
 * matching v104 `k.gomp[a] = (mort70 / 100) * exp(theta * (a - 70))`.
 */
export function buildGompertzTable(
  mort70Pct: number,
  spec: AdultGompertzMortalitySpec = DEFAULT_MORTALITY_TABLE.adultGompertz,
): Float64Array {
  const theta = Math.LN2 / spec.doublingYears;
  const gomp = new Float64Array(spec.maxAge + 2);
  for (let a = 0; a <= spec.maxAge + 1; a++) {
    gomp[a] = (mort70Pct / 100) * Math.exp(theta * (a - spec.anchorAge));
  }
  return gomp;
}

/**
 * Odense Study (Andersen et al. 2010) CDR-stage hazard multiplier for demented individuals:
 * - CDR-SB <= 4 (CDR 0.5, very mild): `1.82`
 * - CDR-SB <= 9 (CDR 1, mild): `2.92`
 * - CDR-SB <= 15.5 (CDR 2, moderate): `3.85`
 * - CDR-SB > 15.5 (CDR 3, severe): `9.52`
 */
export function getCdrMortalityMultiplier(
  cdrSb: number,
  multipliers:
    | Pick<WorldParams, "demHR" | "demHR1" | "demHR2" | "demHR3">
    | CdrStageHazardMultipliers,
): number {
  if ("cdr0_5" in multipliers) {
    if (cdrSb > 15.5) return multipliers.cdr3;
    if (cdrSb > 9) return multipliers.cdr2;
    if (cdrSb > 4) return multipliers.cdr1;
    return multipliers.cdr0_5;
  }
  if (cdrSb > 15.5) return multipliers.demHR3;
  if (cdrSb > 9) return multipliers.demHR2;
  if (cdrSb > 4) return multipliers.demHR1;
  return multipliers.demHR;
}

/**
 * Precompute derived mortality tables and Weibull terminal-decline constants matching v104 `prep(p)`.
 */
export function prepareMortalityDerivatives(
  params: WorldParams,
  table: MortalityTable = DEFAULT_MORTALITY_TABLE,
): MortalityDerivatives {
  const spec = table.adultGompertz;
  const theta = Math.LN2 / spec.doublingYears;
  const gomp = buildGompertzTable(params.mort70, spec);
  const termDur = Math.max(0, params.termDur || 0);
  const tScl = Math.max(0.05, params.termDur || 0) / TERM_GAMMA;
  const tLead = Math.exp(theta * termDur);

  return {
    theta,
    gomp,
    backgroundHazard: spec.backgroundHazard,
    rareVariantMortality: table.rareVariantAddedMortality,
    termOn: Boolean(params.term),
    tShare: clamp((params.termShare || 0) / 100, 0, 1),
    tScl,
    tLead,
    hrMets: params.metsHR,
    hrDem: params.demHR,
    hrDem1: params.demHR1 ?? params.demHR,
    hrDem2: params.demHR2 ?? params.demHR,
    hrDem3: params.demHR3 ?? params.demHR,
    lnFem: Math.log(params.femHR),
    lnSes: Math.log(params.sesHR),
    lnImp: Math.log(1 - params.mortImprove / 100),
  };
}

/**
 * Fixed person-level adult mortality hazard multiplier from sex, family SES, and birth cohort.
 */
export function computeFixedAdultMortalityMultiplier(
  sex: SexCode,
  ses: number,
  birthYear: number,
  params: Pick<WorldParams, "femHR" | "sesHR" | "mortImprove">,
): number {
  const coh = (birthYear - 1950) / 10;
  const lnFix =
    (sex === 1 ? Math.log(params.femHR) : 0) +
    Math.log(params.sesHR) * ses +
    Math.log(1 - params.mortImprove / 100) * coh;
  return Math.exp(lnFix);
}

/**
 * Calibrate cohort childhood mortality hazards (`< 18`) and birth-sex ratio adjustments
 * so adult survivors at age 18 preserve `pctFemale` and mean cohort hazards.
 */
export function computeChildhoodMortalityCalibration(
  params: Pick<
    WorldParams,
    "birthMin" | "birthMax" | "pctFemale" | "chSesHR" | "chAbilHR" | "rSesAbility"
  >,
  curves: CohortCurves,
  table: MortalityTable = DEFAULT_MORTALITY_TABLE,
): ChildhoodMortalityCalibration {
  const birthYearCount = Math.max(1, params.birthMax - params.birthMin + 1);
  const chH = new Float64Array(2 * birthYearCount);
  const chPF = new Float64Array(birthYearCount);
  const chBs = Math.log(params.chSesHR);
  const chBa = Math.log(params.chAbilHR);
  const chV = chBs * chBs + chBa * chBa + 2 * params.rSesAbility * chBs * chBa;
  const pF = params.pctFemale / 100;

  for (let j = 0; j < birthYearCount; j++) {
    const birthYear = params.birthMin + j;
    const qw = resolveChildhoodRates(curves, table, 1, birthYear) / 100;
    const qm = resolveChildhoodRates(curves, table, 0, birthYear) / 100;
    chH[j] = -Math.log(1 - qw);
    chH[birthYearCount + j] = -Math.log(1 - qm);
    chPF[j] = qw === qm ? pF : (pF * (1 - qm)) / (pF * (1 - qm) + (1 - pF) * (1 - qw));
  }

  return {
    birthMin: params.birthMin,
    birthYearCount,
    chH,
    chPF,
    chBs,
    chBa,
    chV,
  };
}

/**
 * Evaluate deterministic childhood mortality before age 18 for one individual.
 * Uses `StreamId.MORTALITY_CHILD` so toggling `child` leaves all adult traits isolated.
 */
export function evaluateChildhoodMortality(
  sex: SexCode,
  ses: number,
  ability: number,
  birthYear: number,
  calibration: ChildhoodMortalityCalibration,
  seed: number,
  personId: number,
): { readonly died: boolean; readonly deathAge: number } {
  const jb = clamp(birthYear - calibration.birthMin, 0, calibration.birthYearCount - 1);
  const baseHazard = calibration.chH[(sex === 1 ? 0 : calibration.birthYearCount) + jb] ?? 0;
  const hazard =
    baseHazard *
    Math.exp(calibration.chBs * ses + calibration.chBa * ability - 0.5 * calibration.chV);
  const eChild = exponential(1, seed, StreamId.MORTALITY_CHILD, personId, 0);
  if (eChild < hazard) {
    return {
      died: true,
      deathAge: (AGE_MIN * eChild) / hazard,
    };
  }
  return { died: false, deathAge: Number.NaN };
}

/**
 * Allocation-free scalar Odense CDR-stage hazard multiplier lookup for hot simulation loops.
 */
export function getCdrMortalityMultiplierScalar(
  cdrSb: number,
  demHr0_5: number,
  demHr1: number,
  demHr2: number,
  demHr3: number,
): number {
  if (cdrSb > 15.5) return demHr3;
  if (cdrSb > 9) return demHr2;
  if (cdrSb > 4) return demHr1;
  return demHr0_5;
}

/**
 * Allocation-free adult year `[age, age + 1)` hazard step writing into a caller-owned
 * `AdultYearMortalityMutableStep` buffer.
 */
export function stepAdultYearMortalityInto(
  out: AdultYearMortalityMutableStep,
  age: number,
  fixedHr: number,
  hasVascularRisk: boolean,
  vascularCvFactor: number,
  hasDementia: boolean,
  cdrSb: number,
  hasRareVariant: boolean,
  d: MortalityDerivatives,
  prevTmOn: number,
  ht: number,
  terminalFixed: boolean,
  eTerm: number,
): void {
  const metsMult = hasVascularRisk
    ? vascularCvFactor === 1
      ? d.hrMets
      : d.hrMets ** vascularCvFactor
    : 1;
  const demMult = hasDementia
    ? getCdrMortalityMultiplierScalar(cdrSb, d.hrDem, d.hrDem1, d.hrDem2, d.hrDem3)
    : 1;
  const gompVal = d.gomp[age] ?? 0;
  const baseHazard =
    gompVal * fixedHr * metsMult * demMult +
    d.backgroundHazard +
    (hasDementia && hasRareVariant ? d.rareVariantMortality : 0);

  out.baseHazard = baseHazard;

  if (!d.termOn || age < ADULT_ANCHOR_AGE) {
    out.hazard = baseHazard;
    out.terminalOnsetAge = prevTmOn;
    out.nextTerminalCumulativeHazard = ht;
    out.enteredTerminalPhase = false;
    return;
  }

  if (Number.isFinite(prevTmOn) && age >= prevTmOn) {
    const s0 = (age - prevTmOn) / d.tScl;
    const s1 = (age + 1 - prevTmOn) / d.tScl;
    out.hazard = baseHazard * (1 - d.tShare) + (s1 * s1 * s1 - s0 * s0 * s0);
    out.terminalOnsetAge = prevTmOn;
    out.nextTerminalCumulativeHazard = ht;
    out.enteredTerminalPhase = false;
    return;
  }

  const rT = baseHazard * d.tShare * d.tLead;
  const muS = baseHazard * (1 - d.tShare);
  if (!terminalFixed && Number.isFinite(eTerm) && rT > 0 && ht + rT >= eTerm) {
    const enteredAge = age + (eTerm - ht) / rT;
    const s1 = (age + 1 - enteredAge) / d.tScl;
    out.hazard = muS + s1 * s1 * s1;
    out.terminalOnsetAge = enteredAge;
    out.nextTerminalCumulativeHazard = ht;
    out.enteredTerminalPhase = true;
    return;
  }

  out.hazard = muS;
  out.terminalOnsetAge = prevTmOn;
  out.nextTerminalCumulativeHazard = ht + rT;
  out.enteredTerminalPhase = false;
}

/**
 * Evaluate one adult year `[age, age + 1)` hazard including Gompertz aging, background hazard,
 * vascular risk, Odense CDR dementia multiplier, rare-variant surcharge, and Weibull terminal phase.
 */
export function stepAdultYearMortality(input: AdultYearMortalityInput): AdultYearMortalityStep {
  const out: AdultYearMortalityMutableStep = {
    baseHazard: 0,
    hazard: 0,
    terminalOnsetAge: Number.NaN,
    nextTerminalCumulativeHazard: 0,
    enteredTerminalPhase: false,
  };
  stepAdultYearMortalityInto(
    out,
    input.age,
    input.fixedHr,
    input.hasVascularRisk,
    input.vascularCvFactor ?? 1,
    input.hasDementia,
    input.cdrSb,
    input.hasRareVariant,
    input.derivatives,
    input.terminalOnsetAge ?? Number.NaN,
    input.terminalCumulativeHazard ?? 0,
    Boolean(input.terminalFixed),
    input.eTerm ?? Number.NaN,
  );
  return out;
}

/**
 * Simulate one individual's baseline adult death age (`18 .. 111`) using the keyed
 * `MORTALITY_ADULT` and `TERMINAL_ONSET` PRNG streams (without neurodegenerative cascades).
 */
export function simulateBaselineAdultDeathAge(
  person: {
    readonly seed: number;
    readonly personId: number;
    readonly sex: SexCode;
    readonly birthYear: number;
    readonly ses: number;
    readonly cvRiskOnsetAge?: number;
    readonly diedInChildhood?: boolean;
    readonly childhoodDeathAge?: number;
  },
  worldParams: WorldParams,
  table: MortalityTable = DEFAULT_MORTALITY_TABLE,
  precomputed?: MortalityDerivatives,
): { readonly deathAge: number; readonly terminalOnsetAge: number } {
  if (person.diedInChildhood) {
    return {
      deathAge: person.childhoodDeathAge ?? Number.NaN,
      terminalOnsetAge: Number.NaN,
    };
  }

  const d = precomputed ?? prepareMortalityDerivatives(worldParams, table);
  const fixedHr = computeFixedAdultMortalityMultiplier(
    person.sex,
    person.ses,
    person.birthYear,
    worldParams,
  );
  const eYoung = exponential(1, person.seed, StreamId.MORTALITY_ADULT, person.personId, 1);
  const eDeath = exponential(1, person.seed, StreamId.MORTALITY_ADULT, person.personId, 0);
  const eTerm = exponential(1, person.seed, StreamId.TERMINAL_ONSET, person.personId, 0);
  const msOn = person.cvRiskOnsetAge ?? Number.NaN;

  let hYoung = 0;
  let hAdult = 0;
  let ht = 0;
  let tmOn = Number.NaN;

  for (let age = AGE_MIN; age <= AGE_MAX; age++) {
    const hasVascularRisk = Number.isFinite(msOn) && age >= msOn;
    const step = stepAdultYearMortality({
      age,
      fixedHr,
      hasVascularRisk,
      hasDementia: false,
      cdrSb: 0,
      hasRareVariant: false,
      derivatives: d,
      terminalOnsetAge: tmOn,
      terminalCumulativeHazard: ht,
      eTerm,
    });
    tmOn = step.terminalOnsetAge;
    ht = step.nextTerminalCumulativeHazard;

    if (age < ADULT_ANCHOR_AGE) {
      if (hYoung + step.hazard >= eYoung) {
        return {
          deathAge: age + (eYoung - hYoung) / step.hazard,
          terminalOnsetAge: Number.NaN,
        };
      }
      hYoung += step.hazard;
    } else {
      if (hAdult + step.hazard >= eDeath) {
        const deathAge = age + (eDeath - hAdult) / step.hazard;
        return {
          deathAge,
          terminalOnsetAge: Number.isFinite(tmOn) && tmOn < deathAge ? tmOn : Number.NaN,
        };
      }
      hAdult += step.hazard;
    }
  }

  return {
    deathAge: AGE_MAX + 1,
    terminalOnsetAge: Number.isFinite(tmOn) && tmOn < AGE_MAX + 1 ? tmOn : Number.NaN,
  };
}

/**
 * Populate `deathAge` and `terminalOnsetAge` across a `PopulationStore` using baseline adult
 * mortality (plus `cvRiskOnsetAge` when active). Preserves existing childhood deaths `< 18`.
 */
export function simulateBaselineAdultMortality(
  population: PopulationStore,
  worldParams: WorldParams,
  table: MortalityTable = DEFAULT_MORTALITY_TABLE,
): void {
  const derivatives = prepareMortalityDerivatives(worldParams, table);
  const n = population.count;
  for (let i = 0; i < n; i++) {
    if (population.diedInChildhood[i] === 1) {
      continue;
    }
    const res = simulateBaselineAdultDeathAge(
      {
        seed: worldParams.seed,
        personId: i,
        sex: (population.sex[i] ?? 0) as SexCode,
        birthYear: population.birthYear[i] ?? 1950,
        ses: population.familySes[i] ?? 0,
        cvRiskOnsetAge: population.cvRiskOnsetAge[i] ?? Number.NaN,
        diedInChildhood: false,
      },
      worldParams,
      table,
      derivatives,
    );
    population.deathAge[i] = res.deathAge;
    population.terminalOnsetAge[i] = res.terminalOnsetAge;
  }
}

function buildPeriodTableRows(
  nArr: Int32Array,
  dArr: Int32Array,
  anchorAge: number,
): { readonly rows: readonly PeriodLifeTableRow[]; readonly median: number } {
  const rows: PeriodLifeTableRow[] = [];
  let l = 1;
  let median = Number.NaN;

  for (let age = anchorAge; age < AGE_MAX; age++) {
    const idx = age - AGE_MIN;
    const nAtRisk = nArr[idx] ?? 0;
    const deaths = dArr[idx] ?? 0;
    if (nAtRisk <= 0) {
      if (!Number.isFinite(median)) return { rows, median: Number.NaN };
      break;
    }
    const qx = deaths / nAtRisk;
    const lNext = l * (1 - qx);
    rows.push({ age, nAtRisk, deaths, qx, lx: l });
    if (!Number.isFinite(median) && lNext < 0.5) {
      median = age + (l - 0.5) / (l - lNext);
    }
    l = lNext;
  }

  return { rows, median: Number.isFinite(median) ? median : AGE_MAX };
}

/**
 * Compute a period life table in `referenceYear` (default `2023`) conditional on survival
 * to `anchorAge` (default `40`), matching v104 Reality Check #9 (`med23`).
 */
export function computePeriodLifeTable(
  population: Pick<PopulationStore, "count" | "birthYear" | "sex" | "deathAge">,
  options?: { readonly referenceYear?: number; readonly anchorAge?: number },
): PeriodLifeTableResult {
  const referenceYear =
    options?.referenceYear ?? DEFAULT_MORTALITY_TABLE.ssa2023PeriodBenchmark.referenceYear;
  const anchorAge = options?.anchorAge ?? DEFAULT_MORTALITY_TABLE.ssa2023PeriodBenchmark.anchorAge;
  const ageSpan = AGE_MAX - AGE_MIN + 1;

  const nFemale = new Int32Array(ageSpan);
  const dFemale = new Int32Array(ageSpan);
  const nMale = new Int32Array(ageSpan);
  const dMale = new Int32Array(ageSpan);
  const nAll = new Int32Array(ageSpan);
  const dAll = new Int32Array(ageSpan);

  const count = population.count;
  for (let i = 0; i < count; i++) {
    const birthYear = population.birthYear[i] ?? 0;
    const deathAge = population.deathAge[i] ?? Number.NaN;
    const ageInRef = referenceYear - birthYear;
    if (ageInRef < AGE_MIN || ageInRef > AGE_MAX || !Number.isFinite(deathAge)) {
      continue;
    }
    if (deathAge >= ageInRef) {
      const idx = ageInRef - AGE_MIN;
      const diedInYear = deathAge < ageInRef + 1 ? 1 : 0;
      nAll[idx] = (nAll[idx] ?? 0) + 1;
      dAll[idx] = (dAll[idx] ?? 0) + diedInYear;
      if (population.sex[i] === 1) {
        nFemale[idx] = (nFemale[idx] ?? 0) + 1;
        dFemale[idx] = (dFemale[idx] ?? 0) + diedInYear;
      } else {
        nMale[idx] = (nMale[idx] ?? 0) + 1;
        dMale[idx] = (dMale[idx] ?? 0) + diedInYear;
      }
    }
  }

  const allRes = buildPeriodTableRows(nAll, dAll, anchorAge);
  const femRes = buildPeriodTableRows(nFemale, dFemale, anchorAge);
  const maleRes = buildPeriodTableRows(nMale, dMale, anchorAge);

  return {
    referenceYear,
    anchorAge,
    medianAgeAtDeathAll: allRes.median,
    medianAgeAtDeathFemale: femRes.median,
    medianAgeAtDeathMale: maleRes.median,
    rowsAll: allRes.rows,
    rowsFemale: femRes.rows,
    rowsMale: maleRes.rows,
  };
}
