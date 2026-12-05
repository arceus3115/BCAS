/**
 * Dual-tier Structure-of-Arrays (SoA) TypedArray buffers for BCAS.
 * Tier 1 (`PopulationStore`) holds static life-course traits, age-20/40 baselines,
 * kinetic parameters, and continuous event ages.
 * Tier 2 (`StudyYearSnapshot`) holds the 15 true phenotypes and clinical flags at `studyYear`.
 * Zero per-person JavaScript objects are allocated.
 */

import type { PhenotypeId } from "./types.ts";

/** Tier 1 Structure-of-Arrays store for `count` simulated individuals. */
export interface PopulationStore {
  readonly count: number;

  // Demographics & genetics
  readonly birthYear: Int16Array;
  readonly dayOfYear: Uint16Array;
  readonly sex: Uint8Array;
  readonly apoeGenotype: Uint8Array;
  readonly apoeE4: Uint8Array;
  readonly apoeE2: Uint8Array;
  readonly prs: Float32Array;
  readonly rareVariant: Uint8Array;
  readonly rareVariantOnsetAge: Float32Array;
  readonly tivMl: Float32Array;

  // Early-life, schooling, reserve, resilience & lifestyle traits
  readonly familySes: Float32Array;
  readonly childhoodAbility: Float32Array;
  readonly educationLevel: Uint8Array;
  readonly educationYears: Float32Array;
  readonly educationPropensity: Float32Array;
  readonly resistance: Float32Array;
  readonly resilience: Float32Array;
  readonly maintenance: Float32Array;
  readonly reserveZ: Float32Array;
  readonly sleepTrait: Float32Array;
  readonly engagementTrait: Float32Array;
  readonly diedInChildhood: Uint8Array;

  // Derived individual multipliers & kinetics
  readonly maintenanceFactor: Float32Array;
  readonly resilienceBrainFactor: Float32Array;
  readonly resilienceCogFactor: Float32Array;
  readonly mortalityFixHr: Float32Array;
  readonly amyloidMidAge: Float32Array;
  readonly tauCurveOnsetAge: Float32Array;
  readonly tauRate: Float32Array;
  readonly tauMaxDeltaSuvr: Float32Array;
  readonly tauMidAge: Float32Array;
  readonly wmhGrowthRate: Float32Array;
  readonly wmhTopMl: Float32Array;
  readonly terminalPace: Float32Array;

  // Age-20 / Age-40 / Age-50 baseline structure, biomarkers & cognition
  readonly hipp20Ml: Float32Array;
  readonly hipp40Ml: Float32Array;
  readonly hippRef40Ml: Float32Array;
  readonly hippLossRatePct: Float32Array;
  readonly hippKneeAge: Float32Array;
  readonly wb20Ml: Float32Array;
  readonly wb40Ml: Float32Array;
  readonly wb40Fraction: Float32Array;
  readonly wbLossRatePct: Float32Array;
  readonly cortex40Mm: Float32Array;
  readonly wmh50Ml: Float32Array;
  readonly amyloidBaseCl: Float32Array;
  readonly amyloidMaxCl: Float32Array;
  readonly tauBaseSuvr: Float32Array;
  readonly partRateSuvr: Float32Array;
  readonly ptauBasePgMl: Float32Array;
  readonly episodic40: Float32Array;
  readonly semantic40: Float32Array;
  readonly speed40: Float32Array;
  readonly executive40: Float32Array;
  readonly motivation40: Float32Array;
  readonly globalCog40: Float32Array;

  // Life-course event ages (`NaN` if never reached or chain inactive)
  readonly deathAge: Float32Array;
  readonly terminalOnsetAge: Float32Array;
  readonly amyloidOnsetAge: Float32Array;
  readonly tauOnsetAge: Float32Array;
  readonly atrophyOnsetAge: Float32Array;
  readonly cogTollOnsetAge: Float32Array;
  readonly lateOnsetAge: Float32Array;
  readonly cvRiskOnsetAge: Float32Array;
  readonly wmhOnsetAge: Float32Array;
  readonly strokeOnsetAge: Float32Array;
  readonly strokeSeverity: Float32Array;
  readonly lewyOnsetAge: Float32Array;
  readonly earlyNonAdOnsetAge: Float32Array;
  readonly mciOnsetAge: Float32Array;
  readonly dementiaOnsetAge: Float32Array;

  // Optional custom baseline/trait channels allocated for lab chain plugins
  readonly extraChannels: Readonly<Record<string, Float32Array>>;
}

/** Tier 2 Structure-of-Arrays study-year snapshot for all `count` individuals. */
export interface StudyYearSnapshot {
  readonly count: number;
  readonly ageAtStudyYear: Int16Array;
  readonly aliveAtStudyYear: Uint8Array;
  readonly clinicalStage: Uint8Array;
  readonly cdrStage: Uint8Array;
  readonly dementiaFlag: Uint8Array;
  readonly vascularRiskFlag: Uint8Array;
  readonly lateFlag: Uint8Array;
  readonly strokeFlag: Uint8Array;
  readonly lewyFlag: Uint8Array;
  readonly earlyNonAdFlag: Uint8Array;
  readonly globalCog: Float32Array;
  readonly amyloidCl: Float32Array;
  readonly ptau217: Float32Array;
  readonly tauSuvr: Float32Array;
  readonly hippocampusMl: Float32Array;
  readonly wholeBrainMl: Float32Array;
  readonly cortexMm: Float32Array;
  readonly wmhMl: Float32Array;
  readonly tivMl: Float32Array;
  readonly episodic: Float32Array;
  readonly semantic: Float32Array;
  readonly speed: Float32Array;
  readonly executive: Float32Array;
  readonly motivation: Float32Array;
  readonly mmse: Float32Array;
  readonly cdrSb: Float32Array;
  readonly byPhenotype: Readonly<Record<PhenotypeId, Float32Array>>;
  readonly extraChannels: Readonly<Record<string, Float32Array>>;
}

function assertValidCount(count: number): void {
  if (!Number.isInteger(count) || count < 0) {
    throw new RangeError(`Population count must be a non-negative integer, got ${count}`);
  }
}

function nanFloat32(count: number): Float32Array {
  const arr = new Float32Array(count);
  arr.fill(Number.NaN);
  return arr;
}

function createExtraChannelBuffers(
  count: number,
  extraChannelIds: readonly string[],
): Record<string, Float32Array> {
  if (extraChannelIds.length === 0) return {};
  const out: Record<string, Float32Array> = {};
  for (let i = 0; i < extraChannelIds.length; i++) {
    const id = extraChannelIds[i];
    if (id && id.length > 0 && !(id in out)) {
      out[id] = nanFloat32(count);
    }
  }
  return out;
}

/** Allocate an initialized Tier 1 SoA `PopulationStore` for `count` individuals. */
export function createPopulationStore(
  count: number,
  extraChannelIds: readonly string[] = [],
): PopulationStore {
  assertValidCount(count);
  return {
    count,
    birthYear: new Int16Array(count),
    dayOfYear: new Uint16Array(count),
    sex: new Uint8Array(count),
    apoeGenotype: new Uint8Array(count),
    apoeE4: new Uint8Array(count),
    apoeE2: new Uint8Array(count),
    prs: new Float32Array(count),
    rareVariant: new Uint8Array(count),
    rareVariantOnsetAge: nanFloat32(count),
    tivMl: new Float32Array(count),
    familySes: new Float32Array(count),
    childhoodAbility: new Float32Array(count),
    educationLevel: new Uint8Array(count),
    educationYears: new Float32Array(count),
    educationPropensity: new Float32Array(count),
    resistance: new Float32Array(count),
    resilience: new Float32Array(count),
    maintenance: new Float32Array(count),
    reserveZ: new Float32Array(count),
    sleepTrait: new Float32Array(count),
    engagementTrait: new Float32Array(count),
    diedInChildhood: new Uint8Array(count),
    maintenanceFactor: new Float32Array(count),
    resilienceBrainFactor: new Float32Array(count),
    resilienceCogFactor: new Float32Array(count),
    mortalityFixHr: new Float32Array(count),
    amyloidMidAge: nanFloat32(count),
    tauCurveOnsetAge: nanFloat32(count),
    tauRate: nanFloat32(count),
    tauMaxDeltaSuvr: nanFloat32(count),
    tauMidAge: nanFloat32(count),
    wmhGrowthRate: new Float32Array(count),
    wmhTopMl: new Float32Array(count),
    terminalPace: new Float32Array(count),
    hipp20Ml: new Float32Array(count),
    hipp40Ml: new Float32Array(count),
    hippRef40Ml: new Float32Array(count),
    hippLossRatePct: new Float32Array(count),
    hippKneeAge: new Float32Array(count),
    wb20Ml: new Float32Array(count),
    wb40Ml: new Float32Array(count),
    wb40Fraction: new Float32Array(count),
    wbLossRatePct: new Float32Array(count),
    cortex40Mm: new Float32Array(count),
    wmh50Ml: new Float32Array(count),
    amyloidBaseCl: new Float32Array(count),
    amyloidMaxCl: new Float32Array(count),
    tauBaseSuvr: new Float32Array(count),
    partRateSuvr: new Float32Array(count),
    ptauBasePgMl: new Float32Array(count),
    episodic40: new Float32Array(count),
    semantic40: new Float32Array(count),
    speed40: new Float32Array(count),
    executive40: new Float32Array(count),
    motivation40: new Float32Array(count),
    globalCog40: new Float32Array(count),
    deathAge: nanFloat32(count),
    terminalOnsetAge: nanFloat32(count),
    amyloidOnsetAge: nanFloat32(count),
    tauOnsetAge: nanFloat32(count),
    atrophyOnsetAge: nanFloat32(count),
    cogTollOnsetAge: nanFloat32(count),
    lateOnsetAge: nanFloat32(count),
    cvRiskOnsetAge: nanFloat32(count),
    wmhOnsetAge: nanFloat32(count),
    strokeOnsetAge: nanFloat32(count),
    strokeSeverity: new Float32Array(count),
    lewyOnsetAge: nanFloat32(count),
    earlyNonAdOnsetAge: nanFloat32(count),
    mciOnsetAge: nanFloat32(count),
    dementiaOnsetAge: nanFloat32(count),
    extraChannels: createExtraChannelBuffers(count, extraChannelIds),
  };
}

/** Allocate an initialized Tier 2 SoA `StudyYearSnapshot` for `count` individuals. */
export function createStudyYearSnapshot(
  count: number,
  extraChannelIds: readonly string[] = [],
): StudyYearSnapshot {
  assertValidCount(count);
  const ageAtStudyYear = new Int16Array(count);
  ageAtStudyYear.fill(-1);
  const amyloidCl = nanFloat32(count);
  const ptau217 = nanFloat32(count);
  const tauSuvr = nanFloat32(count);
  const hippocampusMl = nanFloat32(count);
  const wholeBrainMl = nanFloat32(count);
  const cortexMm = nanFloat32(count);
  const wmhMl = nanFloat32(count);
  const tivMl = nanFloat32(count);
  const episodic = nanFloat32(count);
  const semantic = nanFloat32(count);
  const speed = nanFloat32(count);
  const executive = nanFloat32(count);
  const motivation = nanFloat32(count);
  const mmse = nanFloat32(count);
  const cdrSb = nanFloat32(count);

  return {
    count,
    ageAtStudyYear,
    aliveAtStudyYear: new Uint8Array(count),
    clinicalStage: new Uint8Array(count),
    cdrStage: new Uint8Array(count),
    dementiaFlag: new Uint8Array(count),
    vascularRiskFlag: new Uint8Array(count),
    lateFlag: new Uint8Array(count),
    strokeFlag: new Uint8Array(count),
    lewyFlag: new Uint8Array(count),
    earlyNonAdFlag: new Uint8Array(count),
    globalCog: nanFloat32(count),
    amyloidCl,
    ptau217,
    tauSuvr,
    hippocampusMl,
    wholeBrainMl,
    cortexMm,
    wmhMl,
    tivMl,
    episodic,
    semantic,
    speed,
    executive,
    motivation,
    mmse,
    cdrSb,
    byPhenotype: {
      mem: episodic,
      sem: semantic,
      spd: speed,
      exe: executive,
      mot: motivation,
      mmse,
      cdr: cdrSb,
      wba: wholeBrainMl,
      tiv: tivMl,
      hip: hippocampusMl,
      ctx: cortexMm,
      wmh: wmhMl,
      amy: amyloidCl,
      ptau: ptau217,
      tau: tauSuvr,
    },
    extraChannels: createExtraChannelBuffers(count, extraChannelIds),
  };
}
