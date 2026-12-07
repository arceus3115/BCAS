/**
 * World simulation engine (`runWorld`), counterfactual intervention hooks, and deterministic
 * exact on-demand life-course replay (`evaluateLife`, `evaluateCohort`).
 * Dual-tier Structure-of-Arrays (SoA) execution with zero per-person / per-year heap
 * allocations inside the `N = 120,000` simulation loop.
 */

import {
  initializeBaselinePopulation,
  prepareWorldDerivatives,
  T_POS_SUVR,
  type WorldDerivatives,
} from "./baseline.ts";
import {
  evaluateAmyloidLoad,
  evaluatePTau217,
  evaluateRichardsAmyloidCl,
  evaluateTauLogistic,
  evaluateTauTollSaturation,
} from "./chains/ad-cascade.ts";
import {
  evaluateBackgroundWmh,
  evaluateHippocampalAgingRatePct,
  evaluatePartTau,
} from "./chains/aging.ts";
import { evaluateWmhLesion } from "./chains/cardiovascular.ts";
import {
  evaluateEarlyNonAdFraction,
  FTLD_CTX_PCT_YR,
  FTLD_HIPP_PCT_YR,
  FTLD_WB_PCT_YR,
} from "./chains/early-non-ad.ts";
import { evaluateEngagementBase } from "./chains/engagement.ts";
import { evaluateLateFraction } from "./chains/late.ts";
import { evaluateLewyFraction, LEWY_HIPP_RATIO, LEWY_WB_RATIO } from "./chains/lewy-body.ts";
import {
  type CausalChainPlugin,
  type ChainAnnualState,
  type ChainRegistry,
  type MutableChainAnnualDelta,
  resolveCustomChainParams,
} from "./chains/registry.ts";
import { evaluateSleepDisruption } from "./chains/sleep.ts";
import {
  evaluateStrokeFraction,
  STROKE_ACUTE_CTX_PCT,
  STROKE_ACUTE_HIPP_PCT,
  STROKE_ACUTE_WB_PCT,
} from "./chains/stroke.ts";
import {
  applyBehavioralFloor,
  computeCdrSbScalar,
  computeMmse,
  getCdrStageCode,
} from "./clinical.ts";
import { clamp } from "./math.ts";
import {
  ADULT_ANCHOR_AGE,
  type AdultYearMortalityMutableStep,
  stepAdultYearMortalityInto,
} from "./mortality.ts";
import {
  createStudyYearSnapshot,
  type PopulationStore,
  type StudyYearSnapshot,
} from "./population.ts";
import {
  exponential,
  exponentialFromBase,
  normal01FromBase,
  prepareStreamPersonBase,
  StreamId,
  streamIdFor,
} from "./prng.ts";
import { AGE_MAX, AGE_MIN, DEFAULT_MORTALITY_TABLE } from "./schema.ts";
import type {
  CohortCurves,
  CustomChainParamValues,
  ExtraChannelSpec,
  InterventionKind,
  MortalityTable,
  PhenotypeId,
  WorldConfig,
  WorldParams,
  WorldState,
} from "./types.ts";

const PRE40_SLOTS = ADULT_ANCHOR_AGE - AGE_MIN + 1; // 23 slots for ages 18..40
const ALL_AGE_SLOTS = AGE_MAX - AGE_MIN + 2; // 94 slots for ages 18..111

export interface InterventionModifier {
  readonly a0: number;
  readonly kind: InterventionKind;
  /**
   * Intervention magnitude: fractional reduction `[0, 1]` for `"aging" | "ad" | "amy" | "tau" | "cv"`,
   * or SD shift for `"sleep" | "eng"`.
   */
  readonly x: number;
}

export interface RunWorldOptions {
  readonly cohort?: CohortCurves;
  readonly mortality?: MortalityTable;
  readonly precomputed?: WorldDerivatives;
  readonly chainRegistry?: ChainRegistry<WorldParams>;
  readonly interventionModifier?:
    | InterventionModifier
    | ((personId: number) => InterventionModifier | null | undefined);
}

export interface EvaluateLifeOptions {
  readonly intervention?: InterventionModifier | null;
  readonly precomputed?: WorldDerivatives;
  readonly chainRegistry?: ChainRegistry<WorldParams>;
}

export interface EvaluateCohortOptions {
  readonly intervention?:
    | InterventionModifier
    | null
    | ((personId: number, cohortIndex: number) => InterventionModifier | null | undefined);
  readonly precomputed?: WorldDerivatives;
  readonly chainRegistry?: ChainRegistry<WorldParams>;
}

export interface LifeTrajectory {
  readonly personId: number;
  readonly ages: Float64Array;
  readonly alive: Uint8Array;
  readonly clinicalStage: Uint8Array;
  readonly cdrStage: Uint8Array;
  readonly dementiaFlag: Uint8Array;
  readonly vascularRiskFlag: Uint8Array;
  readonly lateFlag: Uint8Array;
  readonly deathAge: number;
  readonly terminalOnsetAge: number;
  readonly amyloidOnsetAge: number;
  readonly tauOnsetAge: number;
  readonly atrophyOnsetAge: number;
  readonly cogTollOnsetAge: number;
  readonly mciOnsetAge: number;
  readonly dementiaOnsetAge: number;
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

export interface CohortTrajectories {
  readonly count: number;
  readonly personIds: Int32Array;
  readonly trajectories: readonly LifeTrajectory[];
}

/**
 * Allocation-free read-only view over `SimulationScratch` integer-age slots (`age - ageMin`),
 * reused across individuals in `replayCohortSlots` for high-speed Reality Check evaluation.
 */
export interface SimulatedLifeSlots {
  readonly personId: number;
  readonly ageMin: number;
  readonly maxAgeSimulated: number;
  readonly deathAge: number;
  readonly dementiaOnsetAge: number;
  readonly slotValid: Uint8Array;
  readonly dementiaFlag: Uint8Array;
  readonly amyloidCl: Float64Array;
  readonly ptau217: Float64Array;
  readonly tauSuvr: Float64Array;
  readonly hippocampusMl: Float64Array;
  readonly wholeBrainMl: Float64Array;
  readonly cortexMm: Float64Array;
  readonly wmhMl: Float64Array;
  readonly globalCog: Float64Array;
  readonly mmse: Float64Array;
  readonly cdrSb: Float64Array;
  readonly episodicOut: Float64Array;
  readonly semanticOut: Float64Array;
  readonly speedOut: Float64Array;
  readonly executiveOut: Float64Array;
  readonly motivationOut: Float64Array;
  readonly extraChannels: Readonly<Record<string, Float64Array>>;
}

export interface ReplayCohortSlotsOptions {
  readonly precomputed?: WorldDerivatives;
  readonly intervention?: InterventionModifier | null;
  readonly chainRegistry?: ChainRegistry<WorldParams>;
  readonly minAgeFn?: number | ((personId: number, cohortIndex: number) => number);
  readonly realityChecksFastPath?: boolean;
}

interface HookStepEntry {
  readonly pluginId: string;
  readonly extParams: CustomChainParamValues;
  readonly stepYear: NonNullable<NonNullable<CausalChainPlugin<WorldParams>["hooks"]>["stepYear"]>;
}

interface ChainHookRuntime {
  readonly extraChannelSpecs: Readonly<Record<string, ExtraChannelSpec>>;
  readonly extraChannelIds: readonly string[];
  readonly baselineChannelIds: readonly string[];
  readonly annualChannelIds: readonly string[];
  readonly stepEntries: readonly HookStepEntry[];
}

interface MutableChainAnnualStateView {
  personId: number;
  age: number;
  seed: number;
  female: boolean;
  store: PopulationStore;
  config: WorldConfig;
  extParams: CustomChainParamValues;
  amyloidCl: number;
  amyloidLoad: number;
  tauSuvr: number;
  wmhMl: number;
  hippocampusMl: number;
  cortexMm: number;
  wholeBrainFraction: number;
  vascularRisk: boolean;
  lateActive: boolean;
  dementia: boolean;
  getExtraChannel(channelId: string): number;
  streamId(varName: string): number;
}

interface SimulationScratch {
  readonly yMem: Float64Array;
  readonly ySpd: Float64Array;
  readonly yExe: Float64Array;
  readonly yMot: Float64Array;
  readonly yEMem: Float64Array;
  readonly yESpd: Float64Array;
  readonly yEExe: Float64Array;
  readonly yEMot: Float64Array;
  readonly hipB: Float64Array;
  readonly ctxB: Float64Array;
  readonly bpfB: Float64Array;
  readonly pre40D: Float64Array;
  readonly pre40Tad: Float64Array;
  readonly pre40TadW: Float64Array;
  readonly pre40Cl: Float64Array;
  readonly pre40Af: Float64Array;
  readonly pre40Tau: Float64Array;
  readonly pre40Ptau: Float64Array;
  readonly pre40Gc: Float64Array;
  readonly mortStep: AdultYearMortalityMutableStep;
  // Replay age-slot buffers (`0..93` corresponding to ages `18..111`)
  readonly slotValid: Uint8Array;
  readonly slotMemRaw: Float64Array;
  readonly slotSpdRaw: Float64Array;
  readonly slotExeRaw: Float64Array;
  readonly slotMotRaw: Float64Array;
  readonly slotSemRaw: Float64Array;
  readonly slotCl: Float64Array;
  readonly slotPtau: Float64Array;
  readonly slotTau: Float64Array;
  readonly slotHip: Float64Array;
  readonly slotWba: Float64Array;
  readonly slotCtx: Float64Array;
  readonly slotWmh: Float64Array;
  readonly slotDem: Uint8Array;
  readonly slotMs: Uint8Array;
  readonly slotLate: Uint8Array;
  readonly slotMmse: Float64Array;
  readonly slotCdr: Float64Array;
  readonly slotG: Float64Array;
  readonly slotMemOut: Float64Array;
  readonly slotSpdOut: Float64Array;
  readonly slotExeOut: Float64Array;
  readonly slotMotOut: Float64Array;
  readonly slotSemOut: Float64Array;
  readonly slotExtraChannels: Record<string, Float64Array>;
  readonly currentExtraValues: Record<string, number>;
  readonly hookState: MutableChainAnnualStateView;
  readonly hookDelta: MutableChainAnnualDelta;
  activeHookPluginId: string;
}

function prepareChainHookRuntime(
  chainRegistry: ChainRegistry<WorldParams> | undefined,
  config: WorldConfig,
): ChainHookRuntime | null {
  if (!chainRegistry) return null;
  const extraChannelSpecs = chainRegistry.getExtraChannelSpecs();
  const extraChannelIds = Object.keys(extraChannelSpecs);
  const baselineChannelIds: string[] = [];
  const annualChannelIds: string[] = [];
  for (const id of extraChannelIds) {
    const spec = extraChannelSpecs[id];
    if (!spec) continue;
    if (spec.tier === "baseline") baselineChannelIds.push(id);
    else annualChannelIds.push(id);
  }
  const stepEntries: HookStepEntry[] = [];
  for (const plugin of chainRegistry.getHookedChains()) {
    const stepFn = plugin.hooks?.stepYear;
    if (stepFn) {
      stepEntries.push({
        pluginId: plugin.id,
        extParams: resolveCustomChainParams(plugin, config),
        stepYear: stepFn,
      });
    }
  }
  if (extraChannelIds.length === 0 && stepEntries.length === 0) {
    return null;
  }
  return {
    extraChannelSpecs,
    extraChannelIds,
    baselineChannelIds,
    annualChannelIds,
    stepEntries,
  };
}

function createSimulationScratch(hookRuntime: ChainHookRuntime | null = null): SimulationScratch {
  const slotExtraChannels: Record<string, Float64Array> = {};
  const currentExtraValues: Record<string, number> = {};
  if (hookRuntime) {
    for (const id of hookRuntime.extraChannelIds) {
      slotExtraChannels[id] = new Float64Array(ALL_AGE_SLOTS);
      currentExtraValues[id] = Number.NaN;
    }
  }
  const scratch: SimulationScratch = {
    yMem: new Float64Array(PRE40_SLOTS),
    ySpd: new Float64Array(PRE40_SLOTS),
    yExe: new Float64Array(PRE40_SLOTS),
    yMot: new Float64Array(PRE40_SLOTS),
    yEMem: new Float64Array(PRE40_SLOTS),
    yESpd: new Float64Array(PRE40_SLOTS),
    yEExe: new Float64Array(PRE40_SLOTS),
    yEMot: new Float64Array(PRE40_SLOTS),
    hipB: new Float64Array(PRE40_SLOTS),
    ctxB: new Float64Array(PRE40_SLOTS),
    bpfB: new Float64Array(PRE40_SLOTS),
    pre40D: new Float64Array(PRE40_SLOTS),
    pre40Tad: new Float64Array(PRE40_SLOTS),
    pre40TadW: new Float64Array(PRE40_SLOTS),
    pre40Cl: new Float64Array(PRE40_SLOTS),
    pre40Af: new Float64Array(PRE40_SLOTS),
    pre40Tau: new Float64Array(PRE40_SLOTS),
    pre40Ptau: new Float64Array(PRE40_SLOTS),
    pre40Gc: new Float64Array(PRE40_SLOTS),
    mortStep: {
      baseHazard: 0,
      hazard: 0,
      terminalOnsetAge: Number.NaN,
      nextTerminalCumulativeHazard: 0,
      enteredTerminalPhase: false,
    },
    slotValid: new Uint8Array(ALL_AGE_SLOTS),
    slotMemRaw: new Float64Array(ALL_AGE_SLOTS),
    slotSpdRaw: new Float64Array(ALL_AGE_SLOTS),
    slotExeRaw: new Float64Array(ALL_AGE_SLOTS),
    slotMotRaw: new Float64Array(ALL_AGE_SLOTS),
    slotSemRaw: new Float64Array(ALL_AGE_SLOTS),
    slotCl: new Float64Array(ALL_AGE_SLOTS),
    slotPtau: new Float64Array(ALL_AGE_SLOTS),
    slotTau: new Float64Array(ALL_AGE_SLOTS),
    slotHip: new Float64Array(ALL_AGE_SLOTS),
    slotWba: new Float64Array(ALL_AGE_SLOTS),
    slotCtx: new Float64Array(ALL_AGE_SLOTS),
    slotWmh: new Float64Array(ALL_AGE_SLOTS),
    slotDem: new Uint8Array(ALL_AGE_SLOTS),
    slotMs: new Uint8Array(ALL_AGE_SLOTS),
    slotLate: new Uint8Array(ALL_AGE_SLOTS),
    slotMmse: new Float64Array(ALL_AGE_SLOTS),
    slotCdr: new Float64Array(ALL_AGE_SLOTS),
    slotG: new Float64Array(ALL_AGE_SLOTS),
    slotMemOut: new Float64Array(ALL_AGE_SLOTS),
    slotSpdOut: new Float64Array(ALL_AGE_SLOTS),
    slotExeOut: new Float64Array(ALL_AGE_SLOTS),
    slotMotOut: new Float64Array(ALL_AGE_SLOTS),
    slotSemOut: new Float64Array(ALL_AGE_SLOTS),
    slotExtraChannels,
    currentExtraValues,
    activeHookPluginId: "",
    hookState: {
      personId: 0,
      age: 0,
      seed: 0,
      female: false,
      store: null as unknown as PopulationStore,
      config: null as unknown as WorldConfig,
      extParams: {},
      amyloidCl: 0,
      amyloidLoad: 0,
      tauSuvr: 0,
      wmhMl: 0,
      hippocampusMl: 0,
      cortexMm: 0,
      wholeBrainFraction: 0,
      vascularRisk: false,
      lateActive: false,
      dementia: false,
      getExtraChannel(channelId: string): number {
        const val = currentExtraValues[channelId];
        return val === undefined ? Number.NaN : val;
      },
      streamId(varName: string): number {
        return streamIdFor(`lab:${scratch.activeHookPluginId}:${varName}`);
      },
    },
    hookDelta: {
      dMem: 0,
      dSpd: 0,
      dExe: 0,
      dMot: 0,
      dSem: 0,
      dHippPct: 0,
      dCtxPct: 0,
      dWbPct: 0,
      dWmhMl: 0,
      dAmyloidCl: 0,
      dTauSuvr: 0,
      mortalityHrMult: 1,
      setExtraChannel(channelId: string, value: number): void {
        currentExtraValues[channelId] = value;
      },
    },
  };
  return scratch;
}

interface MutableOutcomeSink {
  deathAge: number;
  terminalOnsetAge: number;
  tauOnsetAge: number;
  atrophyOnsetAge: number;
  cogTollOnsetAge: number;
  mciOnsetAge: number;
  dementiaOnsetAge: number;
  g0: number;
}

/**
 * Core allocation-free simulation for a single person `i`.
 * - When `snapshot !== null` and `recordEventsToStore === true`, writes Tier 1 events
 *   to `store` and Tier 2 snapshot at `studyYearAge` to `snapshot`.
 * - When `recordAllSlots === true`, populates `scratch.slot*` across `18..maxAgeStop`
 *   for exact deterministic replay (including fractional-age interpolation).
 */
function simulatePersonLife(
  i: number,
  store: PopulationStore,
  config: WorldConfig,
  p: WorldParams,
  k: WorldDerivatives,
  scratch: SimulationScratch,
  snapshot: StudyYearSnapshot | null,
  recordEventsToStore: boolean,
  recordAllSlots: boolean,
  maxAgeStop: number,
  studyYearAge: number,
  iv: InterventionModifier | null | undefined,
  outcomes: MutableOutcomeSink,
  hookRuntime: ChainHookRuntime | null,
  minSlotAge = AGE_MIN,
  lightweightCheckSlots = false,
): void {
  const seed = p.seed;
  const female = store.sex[i] === 1;
  const md = k.mortality;

  if (hookRuntime !== null) {
    for (let idx = 0; idx < hookRuntime.baselineChannelIds.length; idx++) {
      const id = hookRuntime.baselineChannelIds[idx];
      if (!id) continue;
      scratch.currentExtraValues[id] = store.extraChannels[id]?.[i] ?? Number.NaN;
    }
    for (let idx = 0; idx < hookRuntime.annualChannelIds.length; idx++) {
      const id = hookRuntime.annualChannelIds[idx];
      if (!id) continue;
      scratch.currentExtraValues[id] = 0;
    }
  }

  outcomes.deathAge = Number.NaN;
  outcomes.terminalOnsetAge = Number.NaN;
  outcomes.tauOnsetAge = Number.NaN;
  outcomes.atrophyOnsetAge = Number.NaN;
  outcomes.cogTollOnsetAge = Number.NaN;
  outcomes.mciOnsetAge = Number.NaN;
  outcomes.dementiaOnsetAge = Number.NaN;
  outcomes.g0 = store.globalCog40[i] ?? 0;

  if (snapshot !== null) {
    snapshot.ageAtStudyYear[i] = studyYearAge >= 0 ? studyYearAge : -1;
    snapshot.aliveAtStudyYear[i] = 0;
  }

  if (store.diedInChildhood[i] === 1) {
    outcomes.deathAge = store.deathAge[i] ?? Number.NaN;
    return;
  }

  const rv = store.rareVariant[i] ?? 0;
  const mfac = store.maintenanceFactor[i] ?? 1;
  const bBrain = store.resilienceBrainFactor[i] ?? 1;
  const bCog = store.resilienceCogFactor[i] ?? 1;
  const sT = store.sleepTrait[i] ?? 0;
  const eT = store.engagementTrait[i] ?? 0;

  const mem0 = store.episodic40[i] ?? 0;
  const spd0 = store.speed40[i] ?? 0;
  const exe0 = store.executive40[i] ?? 0;
  const sem0 = store.semantic40[i] ?? 0;
  const mot0 = store.motivation40[i] ?? 0;

  const etiv = store.tivMl[i] ?? 1500;
  const hipAt40 = store.hipp40Ml[i] ?? 7.9;
  const hPre = store.hippLossRatePct[i] ?? 0;
  const knee = store.hippKneeAge[i] ?? 53;
  const bpf40 = store.wb40Fraction[i] ?? 0.8;
  const wbAbs = p.bpf20 * (store.wbLossRatePct[i] ?? 0);
  const ctx40 = store.cortex40Mm[i] ?? 2.9;
  const wmh50 = store.wmh50Ml[i] ?? 1.6;
  const tb = store.tauBaseSuvr[i] ?? 1.12;
  const part = store.partRateSuvr[i] ?? 0;
  const ptau0 = store.ptauBasePgMl[i] ?? 0.25;
  const clb = store.amyloidBaseCl[i] ?? 2;
  const clmax = store.amyloidMaxCl[i] ?? 150;
  const aOn = store.amyloidOnsetAge[i] ?? Number.NaN;
  const aMid = store.amyloidMidAge[i] ?? Number.NaN;
  const kT = store.tauRate[i] ?? 0;
  const tmax = store.tauMaxDeltaSuvr[i] ?? p.tauMax;
  const tMid = store.tauMidAge[i] ?? Number.NaN;
  const lOn = store.lateOnsetAge[i] ?? Number.NaN;
  const msOn = store.cvRiskOnsetAge[i] ?? Number.NaN;
  const wOn = store.wmhOnsetAge[i] ?? Number.NaN;
  const sOn = store.strokeOnsetAge[i] ?? Number.NaN;
  const sSev = store.strokeSeverity[i] ?? 1;
  const lewyOn = store.lewyOnsetAge[i] ?? Number.NaN;
  const ftldOn = store.earlyNonAdOnsetAge[i] ?? Number.NaN;
  const wGrow = store.wmhGrowthRate[i] ?? 0;
  const wTop = store.wmhTopMl[i] ?? 70;
  const wRat = wTop / p.wmhSeed - 1;
  const tR = store.terminalPace[i] ?? 0;
  const fixHr = store.mortalityFixHr[i] ?? 1;

  const fxA = female ? p.sexAging : 1;
  const fxC = female ? p.sexCV : 1;
  const fxD = female ? p.sexAD : 1;
  const fxS = female ? p.sexSleep : 1;
  const fxE = female ? p.sexEng : 1;
  const fxL = female ? p.sexLate : 1;

  const ag = k.agingOn;
  const ageFactor = ag * mfac * fxA;
  const rMem = ageFactor * p.mem70;
  const lMem = ageFactor * p.memLin;
  const rSpd = ageFactor * p.spd70;
  const lSpd = ageFactor * p.spdLin;
  const rExe = ageFactor * p.exe70;
  const lExe = ageFactor * p.exeLin;
  const rMot = ageFactor * p.mot70;
  const rCtx = ageFactor * p.ctx70;
  const hipSlope = ageFactor * p.hipAge;
  const hipAcc = p.hipAcc / 1000;
  const gW = (p.wmhAge / 100) * ageFactor;
  const pAgeRate = (p.pAge / 100) * ag * fxA;
  const semAgeRate = p.semAge * ag * fxA;

  const mDrMem = ag * p.memDrift;
  const mDrSpd = ag * p.spdDrift;
  const mDrExe = ag * p.exeDrift;
  const mDrSem = ag * p.semDrift;
  const mDrG = ag * p.gDrift;
  const hasDrift = mDrMem > 0 || mDrSpd > 0 || mDrExe > 0 || mDrSem > 0 || mDrG > 0;
  const driftBase = hasDrift ? prepareStreamPersonBase(seed, StreamId.PERSONAL_DRIFT, i) : 0;

  const adActive = Boolean(p.ad || p.adx) && Number.isFinite(aOn);
  const adxOn = Boolean(p.adx) && !p.ad;
  const wL = adxOn ? p.xwL : 1;
  const wC = adxOn ? p.xwC : 0;
  const wA = adxOn ? p.xwA : 0;
  const adDrv = adxOn ? p.xDrv / 100 : 0;
  const adOn = p.adOnsets !== false;

  const lateActive = p.late && Number.isFinite(lOn);
  const strokeActive = p.stroke && Number.isFinite(sOn);
  const lewyActive = p.lewy && Number.isFinite(lewyOn);
  const ftldActive = p.ftld && Number.isFinite(ftldOn);
  const metsActive = p.mets;
  const slOn = k.slOn;
  const enOn = k.enOn;

  const amyK = p.amyK;
  const cogCap = p.cogCap;
  const wmhSeed = p.wmhSeed;
  const sleepSD = p.sleepSD;
  const sleepAge = p.sleepAge;
  const sleepCV = p.sleepCV;
  const sleepAD = p.sleepAD;
  const engAge = p.engAge;
  const engRetire = p.engRetire;
  const engDem = p.engDem;
  const engCVill = p.engCVill;
  const tauMemFxD = p.tauMem * fxD;
  const amyMemFxD = p.amyMem * fxD;
  const tauSpdFxD = p.tauSpd * fxD;
  const amySpdFxD = p.amySpd * fxD;
  const tauExeFxD = p.tauExe * fxD;
  const amyExeFxD = p.amyExe * fxD;
  const tauMotFxD = p.tauMot * fxD;
  const tauSem = p.tauSem;
  const lateMem = p.lateMem;
  const lateSpd = p.lateSpd;
  const lateExe = p.lateExe;
  const strokeMem = p.strokeMem;
  const strokeSpd = p.strokeSpd;
  const strokeExe = p.strokeExe;
  const strokeMot = p.strokeMot;
  const lewyMem = p.lewyMem;
  const lewySpd = p.lewySpd;
  const lewyExe = p.lewyExe;
  const lewyMot = p.lewyMot;
  const ftldMem = p.ftldMem;
  const ftldSpd = p.ftldSpd;
  const ftldExe = p.ftldExe;
  const ftldMot = p.ftldMot;
  const ftldSem = p.ftldSem;
  const wmhMemFxC = p.wmhMem * fxC;
  const wmhSpdFxC = p.wmhSpd * fxC;
  const wmhExeFxC = p.wmhExe * fxC;
  const wmhMotFxC = p.wmhMot * fxC;
  const sleepMemFxS = p.sleepMem * fxS;
  const sleepSpdFxS = p.sleepSpd * fxS;
  const sleepExeFxS = p.sleepExe * fxS;
  const sleepMotFxS = p.sleepMot * fxS;
  const engMotFxE = p.engMot * fxE;
  const termOn = p.term;
  const hipMem = p.hipMem;
  const demThresh = p.demThresh;
  const demDecline = p.demDecline;
  const semCdr = p.semCdr;
  const mmseMid = p.mmseMid;
  const cogFloor = p.cogFloor;
  const strokeMortHR = p.strokeMortHR;
  const lewyMortHR = p.lewyMortHR;
  const ftldMortHR = p.ftldMortHR;
  const linAge = p.linAge;
  const spdLinAge = p.spdLinAge;
  const driftAge = p.driftAge;
  const lewyCtx = p.lewyCtx;
  const tauHipp = p.tauHipp;
  const tauHippFxD = tauHipp * fxD;
  const amyHippFxD = p.amyHipp * fxD;
  const tauCtx = p.tauCtx;
  const tauCtxFxD = tauCtx * fxD;
  const amyCtxFxD = p.amyCtx * fxD;
  const tauWB = p.tauWB;
  const tauWBFxD = tauWB * fxD;
  const amyWBFxD = p.amyWB * fxD;
  const lateHipp = p.lateHipp;
  const lateCtx = p.lateCtx;
  const lateWB = p.lateWB;
  const metsAtrophyFxC = p.metsAtrophy * fxC;
  const metsCtxFxC = p.metsCtx * fxC;
  const cvWBFxC = p.cvWB * fxC;

  const aNuE = k.aNuE;
  const aNuI = k.aNuI;
  const pAK = k.pAK;
  const pAKn = k.pAKn;
  const lnPA = k.lnPA;
  const lnPT = k.lnPT;
  const cTY3 = k.cTY3;
  const bEngCog = k.bEngCog;
  const bEngBrain = k.bEngBrain;
  const cdrW = k.cdrW;
  const cdrS = k.cdrS;
  const cdrL = k.cdrL;
  const cdrLin = k.cdrLin;
  const driftGrowth = k.driftGrowth;
  const resFallMult = k.resFallMult;

  let dN = 0;
  let dC = 0;
  if (adActive && adOn && (p.nLag > 0 || p.cLag > 0)) {
    const tauLagBase = prepareStreamPersonBase(seed, StreamId.TAU_RATE, i);
    if (p.nLag > 0) dN = p.nLag * Math.exp(p.nLagSD * normal01FromBase(tauLagBase, 3));
    if (p.cLag > 0) dC = p.cLag * Math.exp(p.cLagSD * normal01FromBase(tauLagBase, 4));
  }

  const mortBase = prepareStreamPersonBase(seed, StreamId.MORTALITY_ADULT, i);
  const eYoung = exponentialFromBase(1, mortBase, 1);
  const eDeath = exponentialFromBase(1, mortBase, 0);
  const eTerm = exponential(1, seed, StreamId.TERMINAL_ONSET, i, 0);

  const hasIv = iv != null;
  const ivA0 = hasIv ? Math.max(ADULT_ANCHOR_AGE, iv.a0) : 999;
  const ivX = hasIv ? iv.x : 0;
  const ivS = hasIv ? Math.max(0, 1 - ivX) : 1;
  const ivAG = hasIv && iv.kind === "aging";
  const ivAD = hasIv && iv.kind === "ad";
  const ivAM = hasIv && iv.kind === "amy";
  const ivTA = hasIv && iv.kind === "tau";
  const ivCV = hasIv && iv.kind === "cv";
  const ivSL = hasIv && iv.kind === "sleep";
  const ivEN = hasIv && iv.kind === "eng";

  const cogRate = k.cogRate;
  const accelRate = k.accelRate;
  const mortStep = scratch.mortStep;

  let tauOnset = Number.NaN;
  let tauOnsetN = Number.NaN;
  let nOn = Number.NaN;
  let cOn = Number.NaN;
  let nOnN = Number.NaN;
  let cOnN = Number.NaN;
  let tPrev = -1;
  let tPrevN = -1;
  let dCum = 0;
  let dSem = 0;

  const needPre40Ad = adActive && aOn < 45;
  const canSkipPre40Slots =
    minSlotAge >= ADULT_ANCHOR_AGE && !needPre40Ad && demDecline > 0 && sleepAge >= 0;
  const needYoungValues =
    (recordAllSlots && !canSkipPre40Slots) ||
    (snapshot !== null && studyYearAge >= AGE_MIN && studyYearAge < ADULT_ANCHOR_AGE);

  // --------------------------------------------------------------------------
  // Phase 1: Young Adulthood (`18..39`) survival + optional pre-40 state
  // --------------------------------------------------------------------------
  let hYoung = 0;
  let diedYoung = false;
  let youngDeathAge = Number.NaN;

  if (needYoungValues) {
    scratch.yMem[0] = 0;
    scratch.ySpd[0] = 0;
    scratch.yExe[0] = 0;
    scratch.yMot[0] = 0;
    scratch.yEMem[0] = 0;
    scratch.yESpd[0] = 0;
    scratch.yEExe[0] = 0;
    scratch.yEMot[0] = 0;
    scratch.hipB[PRE40_SLOTS - 1] = hipAt40;
    scratch.ctxB[PRE40_SLOTS - 1] = ctx40;
    scratch.bpfB[PRE40_SLOTS - 1] = bpf40;
  }

  for (let a = AGE_MIN; a < ADULT_ANCHOR_AGE; a++) {
    const slot = a - AGE_MIN;
    const ms = metsActive && Number.isFinite(msOn) && a >= msOn;

    let cl = clb;
    let af = 0;
    let tad = 0;
    let tadW = 0;
    let tau = tb;
    let ptau = ptau0;
    let gC = 0;

    if (needPre40Ad) {
      const clC = evaluateRichardsAmyloidCl(clb, clmax, amyK, aNuE, aNuI, aMid, a);
      cl = clC;
      af = evaluateAmyloidLoad(cl);
      const tadC = evaluateTauLogistic(tmax, kT, tMid, a);
      tad = tadC;
      tau = tb + tad;
      if (!Number.isFinite(tauOnset) && tau >= T_POS_SUVR) {
        tauOnset = tPrev < 0 ? a : a - 1 + (T_POS_SUVR - tPrev) / (tau - tPrev);
        if (adOn) {
          nOn = tauOnset + dN;
          cOn = nOn + dC;
        }
      }
      tPrev = tau;
      if (!Number.isFinite(tauOnsetN) && tau >= T_POS_SUVR) {
        tauOnsetN = tPrevN < 0 ? a : a - 1 + (T_POS_SUVR - tPrevN) / (tau - tPrevN);
        if (adOn) {
          nOnN = tauOnsetN + dN;
          cOnN = nOnN + dC;
        }
      }
      tPrevN = tau;
      gC = adOn ? (Number.isFinite(cOn) ? clamp(a - cOn, 0, 1) : 0) : 1;
      tadW = (wL + wC + wA) * tad;
      ptau = lightweightCheckSlots
        ? 0
        : evaluatePTau217(ptau0, pAgeRate, a, cl, af, pAK, pAKn, lnPA, lnPT, tad, tmax);
    } else if (tau >= T_POS_SUVR && !Number.isFinite(tauOnset)) {
      tauOnset = a;
      tPrev = tau;
      tPrevN = tau;
    } else {
      tPrev = tau;
      tPrevN = tau;
    }

    if (needYoungValues) {
      scratch.pre40D[slot] = dCum;
      scratch.pre40Tad[slot] = tad;
      scratch.pre40TadW[slot] = tadW;
      scratch.pre40Cl[slot] = cl;
      scratch.pre40Af[slot] = af;
      scratch.pre40Tau[slot] = tau;
      scratch.pre40Ptau[slot] = ptau;
      scratch.pre40Gc[slot] = gC;

      const dMem = rMem * (cogRate[a] ?? 0) + (a >= linAge ? lMem : 0);
      const dSpd = rSpd * (cogRate[a] ?? 0) + (a >= spdLinAge ? lSpd : 0);
      const dExe = rExe * (cogRate[a] ?? 0) + (a >= linAge ? lExe : 0);
      const dMot = rMot * (accelRate[a] ?? 0);
      const er = evaluateEngagementBase(
        enOn,
        eT,
        a,
        engAge,
        engRetire,
        false,
        engDem,
        ms,
        engCVill,
        fxC,
        1,
      );
      const pc = 1 - Math.exp(-bEngCog * er);

      scratch.yMem[slot + 1] = (scratch.yMem[slot] ?? 0) + dMem;
      scratch.ySpd[slot + 1] = (scratch.ySpd[slot] ?? 0) + dSpd;
      scratch.yExe[slot + 1] = (scratch.yExe[slot] ?? 0) + dExe;
      scratch.yMot[slot + 1] = (scratch.yMot[slot] ?? 0) + dMot;
      scratch.yEMem[slot + 1] = (scratch.yEMem[slot] ?? 0) + dMem * pc;
      scratch.yESpd[slot + 1] = (scratch.yESpd[slot] ?? 0) + dSpd * pc;
      scratch.yEExe[slot + 1] = (scratch.yEExe[slot] ?? 0) + dExe * pc;
      scratch.yEMot[slot + 1] = (scratch.yEMot[slot] ?? 0) + dMot * pc;
    }

    if (!diedYoung) {
      stepAdultYearMortalityInto(
        mortStep,
        a,
        fixHr,
        ms,
        1,
        false,
        0,
        rv > 0,
        md,
        Number.NaN,
        0,
        true,
        Number.NaN,
      );
      if (hYoung + mortStep.hazard >= eYoung) {
        diedYoung = true;
        youngDeathAge = a + (eYoung - hYoung) / mortStep.hazard;
      } else {
        hYoung += mortStep.hazard;
      }
    }

    if (needPre40Ad) {
      dCum += tadW * gC;
    }
  }

  // Backward structural reconstruction for `20..39` and flat age-20 hold for `< 20`
  if (needYoungValues) {
    for (let u = ADULT_ANCHOR_AGE - 1; u >= 20; u--) {
      const slot = u - AGE_MIN;
      const ms = metsActive && Number.isFinite(msOn) && u >= msOn;
      const er = evaluateEngagementBase(
        enOn,
        eT,
        u,
        engAge,
        engRetire,
        false,
        engDem,
        ms,
        engCVill,
        fxC,
        1,
      );
      const fB = Math.exp(-bEngBrain * er);
      const wK = 1 / (1 + Math.exp(-(u - knee) / 2));
      const pk = u > knee ? u - knee : 0;
      const hAPre = (1 - wK) * hPre * fB;
      const hAPost = wK * hipSlope * (1 + hipAcc * pk) * hipAt40 * fB;
      const hM = ms ? metsAtrophyFxC : 0;
      const cA = rCtx * (accelRate[u] ?? 0) * fB;
      const cM = ms ? metsCtxFxC : 0;
      const wM = ms ? cvWBFxC : 0;

      let hD = 0;
      let cD = 0;
      let wD = 0;
      if (needPre40Ad) {
        const tadVal = scratch.pre40Tad[slot] ?? 0;
        const tadWVal = scratch.pre40TadW[slot] ?? 0;
        const afVal = scratch.pre40Af[slot] ?? 0;
        const gN = adOn ? (Number.isFinite(nOn) ? clamp(u - nOn, 0, 1) : 0) : 1;
        const gNn = adOn ? (Number.isFinite(nOnN) ? clamp(u - nOnN, 0, 1) : 0) : 1;
        const tadE = wL * tadVal;
        const tadX = tadWVal - tadE;
        hD =
          bBrain * gN * (tauHippFxD * tadE + amyHippFxD * afVal) +
          bBrain * gNn * tauHipp * fxD * tadX;
        cD =
          bBrain * gN * (tauCtxFxD * tadE + amyCtxFxD * afVal) + bBrain * gNn * tauCtx * fxD * tadX;
        wD = bBrain * gN * (tauWBFxD * tadE + amyWBFxD * afVal) + bBrain * gNn * tauWB * fxD * tadX;
      }

      const hipNext = scratch.hipB[slot + 1] ?? hipAt40;
      const ctxNext = scratch.ctxB[slot + 1] ?? ctx40;
      const bpfNext = scratch.bpfB[slot + 1] ?? bpf40;

      scratch.hipB[slot] = (hipNext + hAPost / 100) / Math.max(0.5, 1 - (hAPre + hD + hM) / 100);
      scratch.ctxB[slot] = ctxNext / Math.max(0.5, 1 - (cA + cD + cM) / 100);
      scratch.bpfB[slot] = (bpfNext + (wbAbs * fB) / 100) / Math.max(0.5, 1 - (wD + wM) / 100);
    }
    const hip20Calc = scratch.hipB[20 - AGE_MIN] ?? hipAt40;
    const ctx20Calc = scratch.ctxB[20 - AGE_MIN] ?? ctx40;
    const bpf20Calc = scratch.bpfB[20 - AGE_MIN] ?? bpf40;
    scratch.hipB[0] = hip20Calc;
    scratch.hipB[1] = hip20Calc;
    scratch.ctxB[0] = ctx20Calc;
    scratch.ctxB[1] = ctx20Calc;
    scratch.bpfB[0] = bpf20Calc;
    scratch.bpfB[1] = bpf20Calc;
  }

  // Compute age-40 `g0` baseline (AD-free age-40 global cognition) so `< 40` staging is well-defined
  let tadW40 = 0;
  if (adActive) {
    const tadC40 = evaluateTauLogistic(tmax, kT, tMid, ADULT_ANCHOR_AGE);
    const tadE40 = wL * tadC40;
    const tadX40 = (wC + wA) * tadC40;
    tadW40 = tadE40 + tadX40;
  }
  const ms40 = metsActive && Number.isFinite(msOn) && ADULT_ANCHOR_AGE >= msOn;
  const wBg40 = evaluateBackgroundWmh(wmh50, gW, ADULT_ANCHOR_AGE);
  const lbp40 = wBg40 > 1 ? Math.log2(wBg40) : 0;
  const s40 = evaluateSleepDisruption(
    slOn,
    sT,
    sleepSD,
    sleepAge,
    ADULT_ANCHOR_AGE,
    ms40,
    sleepCV,
    fxC,
    1,
    sleepAD,
    fxD,
    tadW40,
    false,
    0,
  );
  const mem40Base = mem0 - wmhMemFxC * lbp40 - sleepMemFxS * s40;
  const spd40Base = spd0 - wmhSpdFxC * lbp40 - sleepSpdFxS * s40;
  const exe40Base = exe0 - wmhExeFxC * lbp40 - sleepExeFxS * s40;
  const g0 = (mem40Base + spd40Base + exe40Base) / 3;
  outcomes.g0 = g0;

  let youngDem = false;
  let youngMciRecorded = false;

  // Populate `< 40` snapshot or replay slots if needed
  if (needYoungValues) {
    const yMemTot = scratch.yMem[PRE40_SLOTS - 1] ?? 0;
    const ySpdTot = scratch.ySpd[PRE40_SLOTS - 1] ?? 0;
    const yExeTot = scratch.yExe[PRE40_SLOTS - 1] ?? 0;
    const yMotTot = scratch.yMot[PRE40_SLOTS - 1] ?? 0;
    const yEMemTot = scratch.yEMem[PRE40_SLOTS - 1] ?? 0;
    const yESpdTot = scratch.yESpd[PRE40_SLOTS - 1] ?? 0;
    const yEExeTot = scratch.yEExe[PRE40_SLOTS - 1] ?? 0;
    const yEMotTot = scratch.yEMot[PRE40_SLOTS - 1] ?? 0;

    for (let a = AGE_MIN; a < ADULT_ANCHOR_AGE; a++) {
      if (diedYoung && a > youngDeathAge) break;
      const slot = a - AGE_MIN;
      const ms = metsActive && Number.isFinite(msOn) && a >= msOn;
      const aMemY = (scratch.yMem[slot] ?? 0) - yMemTot;
      const aSpdY = (scratch.ySpd[slot] ?? 0) - ySpdTot;
      const aExeY = (scratch.yExe[slot] ?? 0) - yExeTot;
      const eMemY = (scratch.yEMem[slot] ?? 0) - yEMemTot;
      const eSpdY = (scratch.yESpd[slot] ?? 0) - yESpdTot;
      const eExeY = (scratch.yEExe[slot] ?? 0) - yEExeTot;

      const hipY = scratch.hipB[slot] ?? hipAt40;
      const wBgY = evaluateBackgroundWmh(wmh50, gW, a);
      const lbpY = wBgY > 1 ? Math.log2(wBgY) : 0;

      const clY = scratch.pre40Cl[slot] ?? clb;
      const afY = scratch.pre40Af[slot] ?? 0;
      const tadWY = scratch.pre40TadW[slot] ?? 0;
      const dPre = scratch.pre40D[slot] ?? 0;
      const gCY = scratch.pre40Gc[slot] ?? 0;
      const cTY = adActive ? evaluateTauTollSaturation(dPre, cogCap, cTY3) : 0;

      const sY = evaluateSleepDisruption(
        slOn,
        sT,
        sleepSD,
        sleepAge,
        a,
        ms,
        sleepCV,
        fxC,
        1,
        sleepAD,
        fxD,
        tadWY,
        false,
        0,
      );

      const adMY = bCog * (tauMemFxD * cTY + amyMemFxD * afY * gCY);
      const adSY = bCog * (tauSpdFxD * cTY + amySpdFxD * afY * gCY);
      const adEY = bCog * (tauExeFxD * cTY + amyExeFxD * afY * gCY);

      const memRawY =
        mem0 -
        aMemY -
        wmhMemFxC * lbpY +
        eMemY -
        adMY -
        sleepMemFxS * sY +
        hipMem * (hipY - hipAt40);
      const spdRawY = spd0 - aSpdY - wmhSpdFxC * lbpY + eSpdY - adSY - sleepSpdFxS * sY;
      const exeRawY = exe0 - aExeY - wmhExeFxC * lbpY + eExeY - adEY - sleepExeFxS * sY;

      const gY = (memRawY + spdRawY + exeRawY) / 3;
      if (!youngDem && gY <= demThresh && g0 - gY >= demDecline) {
        youngDem = true;
        if (!Number.isFinite(outcomes.dementiaOnsetAge)) outcomes.dementiaOnsetAge = a;
      }
      const cdrY = computeCdrSbScalar(
        gY,
        g0,
        youngDem,
        cdrW,
        cdrS,
        cdrL,
        cdrLin,
        demThresh,
        demDecline,
      );
      if (!youngMciRecorded && !youngDem && cdrY > 0) {
        youngMciRecorded = true;
        outcomes.mciOnsetAge = a;
      }

      const captureYoungSlot = recordAllSlots && a >= minSlotAge;
      const captureYoungSnap = snapshot !== null && a === studyYearAge;
      if (captureYoungSlot || captureYoungSnap) {
        const memOutY = applyBehavioralFloor(mem0, memRawY, cogFloor);
        if (lightweightCheckSlots && captureYoungSlot && !captureYoungSnap) {
          scratch.slotValid[slot] = 1;
          scratch.slotCl[slot] = clY;
          scratch.slotHip[slot] = hipY;
          scratch.slotDem[slot] = youngDem ? 1 : 0;
          scratch.slotCdr[slot] = cdrY;
          scratch.slotG[slot] = gY;
          scratch.slotMemOut[slot] = memOutY;
          if (hookRuntime !== null) {
            for (let chIdx = 0; chIdx < hookRuntime.extraChannelIds.length; chIdx++) {
              const chId = hookRuntime.extraChannelIds[chIdx];
              if (!chId) continue;
              const buf = scratch.slotExtraChannels[chId];
              if (buf) buf[slot] = scratch.currentExtraValues[chId] ?? Number.NaN;
            }
          }
        } else {
          const aMotY = (scratch.yMot[slot] ?? 0) - yMotTot;
          const eMotY = (scratch.yEMot[slot] ?? 0) - yEMotTot;
          const ctxY = scratch.ctxB[slot] ?? ctx40;
          const wbaY = (scratch.bpfB[slot] ?? bpf40) * etiv;
          const tauY = scratch.pre40Tau[slot] ?? tb;
          const ptauY = scratch.pre40Ptau[slot] ?? ptau0;
          const eY = evaluateEngagementBase(
            enOn,
            eT,
            a,
            engAge,
            engRetire,
            youngDem,
            engDem,
            ms,
            engCVill,
            fxC,
            1,
          );
          const adOY = bCog * (tauMotFxD * cTY);
          const motRawY =
            mot0 - aMotY - wmhMotFxC * lbpY + eMotY + engMotFxE * eY - adOY - sleepMotFxS * sY;
          const semRawY = sem0 + semAgeRate * (a - ADULT_ANCHOR_AGE);
          const mmseY = computeMmse(gY, mmseMid);
          const spdOutY = applyBehavioralFloor(spd0, spdRawY, cogFloor);
          const exeOutY = applyBehavioralFloor(exe0, exeRawY, cogFloor);
          const motOutY = applyBehavioralFloor(mot0, motRawY, cogFloor);
          const semOutY = applyBehavioralFloor(sem0, semRawY, cogFloor);

          if (captureYoungSlot) {
            scratch.slotValid[slot] = 1;
            scratch.slotMemRaw[slot] = memRawY;
            scratch.slotSpdRaw[slot] = spdRawY;
            scratch.slotExeRaw[slot] = exeRawY;
            scratch.slotMotRaw[slot] = motRawY;
            scratch.slotSemRaw[slot] = semRawY;
            scratch.slotCl[slot] = clY;
            scratch.slotPtau[slot] = ptauY;
            scratch.slotTau[slot] = tauY;
            scratch.slotHip[slot] = hipY;
            scratch.slotWba[slot] = wbaY;
            scratch.slotCtx[slot] = ctxY;
            scratch.slotWmh[slot] = wBgY;
            scratch.slotDem[slot] = youngDem ? 1 : 0;
            scratch.slotMs[slot] = ms ? 1 : 0;
            scratch.slotLate[slot] = 0;
            scratch.slotMmse[slot] = mmseY;
            scratch.slotCdr[slot] = cdrY;
            scratch.slotG[slot] = gY;
            scratch.slotMemOut[slot] = memOutY;
            scratch.slotSpdOut[slot] = spdOutY;
            scratch.slotExeOut[slot] = exeOutY;
            scratch.slotMotOut[slot] = motOutY;
            scratch.slotSemOut[slot] = semOutY;
            if (hookRuntime !== null) {
              for (let chIdx = 0; chIdx < hookRuntime.extraChannelIds.length; chIdx++) {
                const chId = hookRuntime.extraChannelIds[chIdx];
                if (!chId) continue;
                const buf = scratch.slotExtraChannels[chId];
                if (buf) buf[slot] = scratch.currentExtraValues[chId] ?? Number.NaN;
              }
            }
          }

          if (captureYoungSnap && snapshot !== null) {
            snapshot.aliveAtStudyYear[i] = 1;
            snapshot.clinicalStage[i] = youngDem ? 2 : cdrY > 0 ? 1 : 0;
            snapshot.cdrStage[i] = getCdrStageCode(cdrY);
            snapshot.dementiaFlag[i] = youngDem ? 1 : 0;
            snapshot.vascularRiskFlag[i] = ms ? 1 : 0;
            snapshot.lateFlag[i] = 0;
            snapshot.globalCog[i] = gY;
            snapshot.amyloidCl[i] = clY;
            snapshot.ptau217[i] = ptauY;
            snapshot.tauSuvr[i] = tauY;
            snapshot.hippocampusMl[i] = hipY;
            snapshot.wholeBrainMl[i] = wbaY;
            snapshot.cortexMm[i] = ctxY;
            snapshot.wmhMl[i] = wBgY;
            snapshot.tivMl[i] = etiv;
            snapshot.episodic[i] = memOutY;
            snapshot.semantic[i] = semOutY;
            snapshot.speed[i] = spdOutY;
            snapshot.executive[i] = exeOutY;
            snapshot.motivation[i] = motOutY;
            snapshot.mmse[i] = mmseY;
            snapshot.cdrSb[i] = cdrY;
            if (hookRuntime !== null) {
              for (let chIdx = 0; chIdx < hookRuntime.extraChannelIds.length; chIdx++) {
                const chId = hookRuntime.extraChannelIds[chIdx];
                if (!chId) continue;
                const snapBuf = snapshot.extraChannels[chId];
                if (snapBuf) snapBuf[i] = scratch.currentExtraValues[chId] ?? Number.NaN;
              }
            }
          }
        }
      }
    }
  }

  if (diedYoung) {
    outcomes.deathAge = youngDeathAge;
    if (recordEventsToStore) {
      store.deathAge[i] = youngDeathAge;
      if (Number.isFinite(tauOnset)) store.tauOnsetAge[i] = tauOnset;
      if (adActive && adOn && Number.isFinite(nOn)) store.atrophyOnsetAge[i] = nOn;
      if (adActive && adOn && Number.isFinite(cOn)) store.cogTollOnsetAge[i] = cOn;
      if (Number.isFinite(outcomes.mciOnsetAge)) store.mciOnsetAge[i] = outcomes.mciOnsetAge;
      if (Number.isFinite(outcomes.dementiaOnsetAge)) {
        store.dementiaOnsetAge[i] = outcomes.dementiaOnsetAge;
      }
    }
    return;
  }

  // --------------------------------------------------------------------------
  // Phase 2: Adult life course (`40 .. maxAgeStop`)
  // --------------------------------------------------------------------------
  let aMem = 0;
  let aSpd = 0;
  let aExe = 0;
  let aMot = 0;
  let eMem = 0;
  let eSpd = 0;
  let eExe = 0;
  let eMot = 0;
  let oM = 0;
  let oS = 0;
  let oE = 0;
  let oSm = 0;
  let oG = 0;
  let hip = hipAt40;
  let ctx = ctx40;
  let bpf = bpf40;
  let tPath =
    adActive && needPre40Ad && needYoungValues ? (scratch.pre40Tad[PRE40_SLOTS - 2] ?? 0) : 0;
  let dem = youngDem;
  let mciRecorded = youngMciRecorded;
  let hAdult = 0;
  let ht = 0;
  let tmOn = Number.NaN;
  let diedAdult = false;
  let postDeathExtraStepDone = false;
  let cumHookMem = 0;
  let cumHookSpd = 0;
  let cumHookExe = 0;
  let cumHookMot = 0;
  let cumHookSem = 0;

  const loopEnd = recordAllSlots ? Math.min(AGE_MAX + 1, maxAgeStop + 1) : AGE_MAX;
  const maxSemOutputAge = lightweightCheckSlots
    ? -1
    : recordAllSlots
      ? loopEnd
      : snapshot !== null && studyYearAge >= ADULT_ANCHOR_AGE
        ? studyYearAge
        : -1;

  for (let a = ADULT_ANCHOR_AGE; a <= loopEnd; a++) {
    const on = hasIv && a >= ivA0;
    const onL = hasIv && a > ivA0;
    const aAG = ivAG && onL ? ivA0 + (a - ivA0) * ivS : a;
    const agF = ivAG && on ? ivS : 1;
    const aAD = ivAD && onL ? ivA0 + (a - ivA0) * ivS : a;
    const cvF = ivCV && on ? ivS : 1;
    const cvL = ivCV && onL ? ivS : 1;

    // 1. AD Cascade
    const captureSnap = !diedAdult && snapshot !== null && a === studyYearAge;
    const captureSlot = recordAllSlots && a >= minSlotAge;
    const needOutputs = captureSlot || captureSnap;
    const needFullOutputs = needOutputs && !lightweightCheckSlots;
    const tPart = evaluatePartTau(ag, part, aAG);
    let cl = clb;
    let af = 0;
    let tad = 0;
    let tadE = 0;
    let tadX = 0;
    let tadW = 0;
    let tau = tb + tPart;
    let gN = 0;
    let gC = 0;
    let gNn = 0;
    let gCn = 0;
    let cT = 0;
    let ptau = needFullOutputs ? ptau0 * Math.exp(aAG > 60 ? pAgeRate * (aAG - 60) : 0) : 0;

    if (adActive) {
      const clC = evaluateRichardsAmyloidCl(clb, clmax, amyK, aNuE, aNuI, aMid, aAD);
      cl = ivAM && onL ? clb + ivS * (clC - clb) : clC;
      af = evaluateAmyloidLoad(cl);

      const tadC = evaluateTauLogistic(tmax, kT, tMid, aAD);
      if (ivAM && onL && adDrv > 0) {
        const aADPrev = ivAD && a - 1 > ivA0 ? ivA0 + (a - 1 - ivA0) * ivS : a - 1;
        const tadCPrev = evaluateTauLogistic(tmax, kT, tMid, aADPrev);
        const fAtPrev = a - 1 > ivA0 ? ivS : 1;
        const fAtCurr = ivS;
        tPath += (tadC - tadCPrev) * (1 - adDrv + adDrv * 0.5 * (fAtPrev + fAtCurr));
      } else {
        tPath = tadC;
      }

      tad = ivTA && onL ? ivS * tPath : tPath;
      tau = tb + tPart + tad;
      const tauN = tb + tPart + tadC;

      if (!diedAdult && !Number.isFinite(tauOnset) && tau >= T_POS_SUVR) {
        tauOnset = tPrev < 0 ? a : a - 1 + (T_POS_SUVR - tPrev) / (tau - tPrev);
        if (adOn) {
          nOn = tauOnset + dN;
          cOn = nOn + dC;
        }
      }
      tPrev = tau;

      if (!diedAdult && !Number.isFinite(tauOnsetN) && tauN >= T_POS_SUVR) {
        tauOnsetN = tPrevN < 0 ? a : a - 1 + (T_POS_SUVR - tPrevN) / (tauN - tPrevN);
        if (adOn) {
          nOnN = tauOnsetN + dN;
          cOnN = nOnN + dC;
        }
      }
      tPrevN = tauN;

      if (adOn) {
        gN = Number.isFinite(nOn) ? clamp(a - nOn, 0, 1) : 0;
        gC = Number.isFinite(cOn) ? clamp(a - cOn, 0, 1) : 0;
        gNn = Number.isFinite(nOnN) ? clamp(a - nOnN, 0, 1) : 0;
        gCn = Number.isFinite(cOnN) ? clamp(a - cOnN, 0, 1) : 0;
      } else {
        gN = 1;
        gC = 1;
        gNn = 1;
        gCn = 1;
      }

      let rAx = 1;
      let rCx = 1;
      if (adxOn && (wC !== 0 || wA !== 0)) {
        if (ivAM && on) {
          const fAtCurr = onL ? ivS : 1;
          rAx = 0.5 * (fAtCurr + ivS);
          rCx = 1 - adDrv + adDrv * rAx;
        } else if (ivTA && on) {
          const aADNext = ivAD && a + 1 > ivA0 ? ivA0 + (a + 1 - ivA0) * ivS : a + 1;
          const tadCNext = evaluateTauLogistic(tmax, kT, tMid, aADNext);
          const fTtCurr = onL ? ivS : 1;
          const denom = tadCNext - tadC;
          rCx = denom > 1e-12 ? clamp((ivS * tadCNext - fTtCurr * tadC) / denom, 0, 1) : ivS;
        }
      }

      tadE = wL * tad;
      tadX = (wC * rCx + wA * rAx) * tadC;
      tadW = tadE + tadX;

      cT = dCum > 0 ? evaluateTauTollSaturation(dCum, cogCap, cTY3) : 0;
      if (needFullOutputs) {
        ptau = evaluatePTau217(ptau0, pAgeRate, aAG, cl, af, pAK, pAKn, lnPA, lnPT, tad, tmax);
      }
    } else {
      if (!diedAdult && !Number.isFinite(tauOnset) && tau >= T_POS_SUVR) {
        tauOnset = tPrev < 0 ? a : a - 1 + (T_POS_SUVR - tPrev) / (tau - tPrev);
      }
      tPrev = tau;
    }

    // 2. LATE, Stroke, Lewy Body, and Early-Onset Non-AD (FTLD)
    const lf = evaluateLateFraction(lateActive, lOn, a);
    const lateFlagVal = lateActive && a >= lOn ? 1 : 0;
    const sf = evaluateStrokeFraction(strokeActive, sOn, a, ivCV, ivA0, ivS);
    const strokeFlagVal = strokeActive && a >= sOn ? 1 : 0;
    const lbf = evaluateLewyFraction(lewyActive, lewyOn, a);
    const lewyFlagVal = lewyActive && a >= lewyOn ? 1 : 0;
    const ftf = evaluateEarlyNonAdFraction(ftldActive, ftldOn, a);
    const ftldFlagVal = ftldActive && a >= ftldOn ? 1 : 0;

    // 3. Cardiovascular & WMH
    const ms = metsActive && Number.isFinite(msOn) && a >= msOn;
    const wBg = evaluateBackgroundWmh(wmh50, gW, aAG);
    const wLes = evaluateWmhLesion(metsActive, wOn, a, wGrow, wTop, wRat, wmhSeed, ivCV, ivA0, ivS);
    let wmh = wBg + wLes;
    const lbp = wBg > 1 ? Math.log2(wBg) : 0;
    let lwp = wLes === 0 ? lbp : wmh > 1 ? Math.log2(wmh) : 0;
    let lsp = lwp - lbp;

    // 4. Sleep
    const sleepVal = evaluateSleepDisruption(
      slOn,
      sT,
      sleepSD,
      sleepAge,
      a,
      ms,
      sleepCV,
      fxC,
      cvL,
      sleepAD,
      fxD,
      tadW,
      ivSL && onL,
      ivX,
    );

    // 5. Engagement
    const e0Val = evaluateEngagementBase(
      enOn,
      eT,
      a,
      engAge,
      engRetire,
      dem,
      engDem,
      ms,
      engCVill,
      fxC,
      cvL,
    );
    const engDisplay = e0Val + (enOn && ivEN && onL ? ivX : 0);
    const engRate = e0Val + (enOn && ivEN && on ? ivX : 0);

    // 6. Falling resilience multiplier
    const vm = resFallMult[a] ?? 1;
    const bC = bCog * vm;

    let yearHookHippPct = 0;
    let yearHookCtxPct = 0;
    let yearHookWbPct = 0;
    let yearHookMortMult = 1;

    if (hookRuntime !== null && hookRuntime.stepEntries.length > 0) {
      const hs = scratch.hookState;
      const hd = scratch.hookDelta;
      hs.personId = i;
      hs.age = a;
      hs.seed = seed;
      hs.female = female;
      hs.store = store;
      hs.config = config;
      hs.amyloidCl = cl;
      hs.amyloidLoad = af;
      hs.tauSuvr = tau;
      hs.wmhMl = wmh;
      hs.hippocampusMl = hip;
      hs.cortexMm = ctx;
      hs.wholeBrainFraction = bpf;
      hs.vascularRisk = ms;
      hs.lateActive = lateFlagVal === 1;
      hs.dementia = dem;

      let dClSum = 0;
      let dTauSum = 0;
      let dWmhSum = 0;
      const stepCount = hookRuntime.stepEntries.length;
      for (let hIdx = 0; hIdx < stepCount; hIdx++) {
        const entry = hookRuntime.stepEntries[hIdx];
        if (!entry) continue;
        scratch.activeHookPluginId = entry.pluginId;
        hs.extParams = entry.extParams;
        hd.dMem = 0;
        hd.dSpd = 0;
        hd.dExe = 0;
        hd.dMot = 0;
        hd.dSem = 0;
        hd.dHippPct = 0;
        hd.dCtxPct = 0;
        hd.dWbPct = 0;
        hd.dWmhMl = 0;
        hd.dAmyloidCl = 0;
        hd.dTauSuvr = 0;
        hd.mortalityHrMult = 1;
        entry.stepYear(hs as ChainAnnualState, hd);
        cumHookMem += hd.dMem;
        cumHookSpd += hd.dSpd;
        cumHookExe += hd.dExe;
        cumHookMot += hd.dMot;
        cumHookSem += hd.dSem;
        yearHookHippPct += hd.dHippPct;
        yearHookCtxPct += hd.dCtxPct;
        yearHookWbPct += hd.dWbPct;
        dWmhSum += hd.dWmhMl;
        dClSum += hd.dAmyloidCl;
        dTauSum += hd.dTauSuvr;
        if (Number.isFinite(hd.mortalityHrMult)) {
          yearHookMortMult *= Math.max(0, hd.mortalityHrMult);
        }
      }
      if (dClSum !== 0) {
        cl = Math.max(0, cl + dClSum);
        af = evaluateAmyloidLoad(cl);
      }
      if (dTauSum !== 0) {
        tau = Math.max(0, tau + dTauSum);
      }
      if (dWmhSum !== 0) {
        wmh = Math.max(0, wmh + dWmhSum);
        lwp = wmh > 1 ? Math.log2(wmh) : 0;
        lsp = lwp - lbp;
      }
    }

    // 7. Domain cognition & motivation (unfloored)
    const adM = bC * (tauMemFxD * cT + amyMemFxD * af * gC);
    const adS = bC * (tauSpdFxD * cT + amySpdFxD * af * gC);
    const adE = bC * (tauExeFxD * cT + amyExeFxD * af * gC);

    const ltM = bC * lateMem * fxL * lf;
    const ltS = bC * lateSpd * fxL * lf;
    const ltE = bC * lateExe * fxL * lf;

    const stScale = sf > 0 ? bC * sSev * sf : 0;
    const stM = stScale * strokeMem;
    const stS = stScale * strokeSpd;
    const stE = stScale * strokeExe;

    const lbScale = lbf > 0 ? bC * lbf : 0;
    const lbM = lbScale * lewyMem;
    const lbS = lbScale * lewySpd;
    const lbE = lbScale * lewyExe;

    const ftScale = ftf > 0 ? bC * ftf : 0;
    const ftM = ftScale * ftldMem;
    const ftS = ftScale * ftldSpd;
    const ftE = ftScale * ftldExe;

    const cvM = wmhMemFxC * lsp * vm;
    const wkM = wmhMemFxC * lbp * vm;
    const cvS = wmhSpdFxC * lsp * vm;
    const wkS = wmhSpdFxC * lbp * vm;
    const cvE = wmhExeFxC * lsp * vm;
    const wkE = wmhExeFxC * lbp * vm;

    const tq = termOn && tR > 0 && Number.isFinite(tmOn) && a > tmOn ? tR * (a - tmOn) : 0;
    const brainMem = hipMem * (hip - hipAt40);

    const memRaw =
      mem0 -
      aMem -
      wkM +
      oM +
      oG +
      eMem -
      adM -
      ltM -
      stM -
      lbM -
      ftM -
      cvM -
      sleepMemFxS * sleepVal +
      brainMem -
      tq +
      cumHookMem;
    const spdRaw =
      spd0 -
      aSpd -
      wkS +
      oS +
      oG +
      eSpd -
      adS -
      ltS -
      stS -
      lbS -
      ftS -
      cvS -
      sleepSpdFxS * sleepVal -
      tq +
      cumHookSpd;
    const exeRaw =
      exe0 -
      aExe -
      wkE +
      oE +
      oG +
      eExe -
      adE -
      ltE -
      stE -
      lbE -
      ftE -
      cvE -
      sleepExeFxS * sleepVal -
      tq +
      cumHookExe;

    // 8. Clinical staging (uses unfloored domain scores)
    const g = (memRaw + spdRaw + exeRaw) / 3;
    if (a === ADULT_ANCHOR_AGE) {
      outcomes.g0 = g + (adM + adS + adE) / 3;
    }
    const curG0 = outcomes.g0;

    if (!dem && g <= demThresh && curG0 - g >= demDecline) {
      dem = true;
      if (!diedAdult && !Number.isFinite(outcomes.dementiaOnsetAge)) {
        outcomes.dementiaOnsetAge = a;
      }
    }

    const needCdr = needOutputs || dem || !mciRecorded || (!lightweightCheckSlots && semCdr <= 2.5);
    const cdrSb = needCdr
      ? computeCdrSbScalar(g, curG0, dem, cdrW, cdrS, cdrL, cdrLin, demThresh, demDecline)
      : 0;
    if (!diedAdult && !mciRecorded && !dem && cdrSb > 0) {
      mciRecorded = true;
      outcomes.mciOnsetAge = a;
    }

    // 9. Behavioral floor & outputs (only computed when capturing snapshot or replay slots)
    if (needOutputs) {
      const memOut = applyBehavioralFloor(mem0, memRaw, cogFloor);
      if (lightweightCheckSlots && captureSlot && !captureSnap) {
        const slot = a - AGE_MIN;
        scratch.slotValid[slot] = 1;
        scratch.slotCl[slot] = cl;
        scratch.slotHip[slot] = hip;
        scratch.slotDem[slot] = dem ? 1 : 0;
        scratch.slotCdr[slot] = cdrSb;
        scratch.slotG[slot] = g;
        scratch.slotMemOut[slot] = memOut;
        if (hookRuntime !== null) {
          for (let chIdx = 0; chIdx < hookRuntime.extraChannelIds.length; chIdx++) {
            const chId = hookRuntime.extraChannelIds[chIdx];
            if (!chId) continue;
            const buf = scratch.slotExtraChannels[chId];
            if (buf) buf[slot] = scratch.currentExtraValues[chId] ?? Number.NaN;
          }
        }
      } else {
        const adO = bC * (tauMotFxD * cT);
        const stO = stScale * strokeMot;
        const lbO = lbScale * lewyMot;
        const ftO = ftScale * ftldMot;
        const ftSem = ftScale * ftldSem;
        const cvO = wmhMotFxC * lsp * vm;
        const wkO = wmhMotFxC * lbp * vm;
        const motRaw =
          mot0 -
          aMot -
          wkO +
          eMot +
          engMotFxE * engDisplay -
          adO -
          stO -
          lbO -
          ftO -
          cvO -
          sleepMotFxS * sleepVal +
          cumHookMot;
        const cSem = adActive && dSem > 0 ? evaluateTauTollSaturation(dSem, cogCap, cTY3) : 0;
        const semRaw =
          sem0 +
          semAgeRate * (aAG - ADULT_ANCHOR_AGE) +
          oSm -
          bC * tauSem * fxD * cSem -
          ftSem -
          tq +
          cumHookSem;

        const mmse = computeMmse(g, mmseMid);
        const clinStage = dem ? 2 : cdrSb > 0 ? 1 : 0;
        const cdrCode = getCdrStageCode(cdrSb);
        const spdOut = applyBehavioralFloor(spd0, spdRaw, cogFloor);
        const exeOut = applyBehavioralFloor(exe0, exeRaw, cogFloor);
        const motOut = applyBehavioralFloor(mot0, motRaw, cogFloor);
        const semOut = applyBehavioralFloor(sem0, semRaw, cogFloor);
        const wba = bpf * etiv;

        if (captureSlot) {
          const slot = a - AGE_MIN;
          scratch.slotValid[slot] = 1;
          scratch.slotMemRaw[slot] = memRaw;
          scratch.slotSpdRaw[slot] = spdRaw;
          scratch.slotExeRaw[slot] = exeRaw;
          scratch.slotMotRaw[slot] = motRaw;
          scratch.slotSemRaw[slot] = semRaw;
          scratch.slotCl[slot] = cl;
          scratch.slotPtau[slot] = ptau;
          scratch.slotTau[slot] = tau;
          scratch.slotHip[slot] = hip;
          scratch.slotWba[slot] = wba;
          scratch.slotCtx[slot] = ctx;
          scratch.slotWmh[slot] = wmh;
          scratch.slotDem[slot] = dem ? 1 : 0;
          scratch.slotMs[slot] = ms ? 1 : 0;
          scratch.slotLate[slot] = lateFlagVal;
          scratch.slotMmse[slot] = mmse;
          scratch.slotCdr[slot] = cdrSb;
          scratch.slotG[slot] = g;
          scratch.slotMemOut[slot] = memOut;
          scratch.slotSpdOut[slot] = spdOut;
          scratch.slotExeOut[slot] = exeOut;
          scratch.slotMotOut[slot] = motOut;
          scratch.slotSemOut[slot] = semOut;
          if (hookRuntime !== null) {
            for (let chIdx = 0; chIdx < hookRuntime.extraChannelIds.length; chIdx++) {
              const chId = hookRuntime.extraChannelIds[chIdx];
              if (!chId) continue;
              const buf = scratch.slotExtraChannels[chId];
              if (buf) buf[slot] = scratch.currentExtraValues[chId] ?? Number.NaN;
            }
          }
        }

        if (captureSnap && snapshot !== null) {
          snapshot.aliveAtStudyYear[i] = 1;
          snapshot.clinicalStage[i] = clinStage;
          snapshot.cdrStage[i] = cdrCode;
          snapshot.dementiaFlag[i] = dem ? 1 : 0;
          snapshot.vascularRiskFlag[i] = ms ? 1 : 0;
          snapshot.lateFlag[i] = lateFlagVal;
          snapshot.strokeFlag[i] = strokeFlagVal;
          snapshot.lewyFlag[i] = lewyFlagVal;
          snapshot.earlyNonAdFlag[i] = ftldFlagVal;
          snapshot.globalCog[i] = g;
          snapshot.amyloidCl[i] = cl;
          snapshot.ptau217[i] = ptau;
          snapshot.tauSuvr[i] = tau;
          snapshot.hippocampusMl[i] = hip;
          snapshot.wholeBrainMl[i] = wba;
          snapshot.cortexMm[i] = ctx;
          snapshot.wmhMl[i] = wmh;
          snapshot.tivMl[i] = etiv;
          snapshot.episodic[i] = memOut;
          snapshot.semantic[i] = semOut;
          snapshot.speed[i] = spdOut;
          snapshot.executive[i] = exeOut;
          snapshot.motivation[i] = motOut;
          snapshot.mmse[i] = mmse;
          snapshot.cdrSb[i] = cdrSb;
          if (hookRuntime !== null) {
            for (let chIdx = 0; chIdx < hookRuntime.extraChannelIds.length; chIdx++) {
              const chId = hookRuntime.extraChannelIds[chIdx];
              if (!chId) continue;
              const snapBuf = snapshot.extraChannels[chId];
              if (snapBuf) snapBuf[i] = scratch.currentExtraValues[chId] ?? Number.NaN;
            }
          }
        }
      }
    }

    // If we already ran the extra +1 slot for fractional-age interpolation after death, stop now.
    if (diedAdult) {
      postDeathExtraStepDone = true;
      break;
    }

    // 10. Adult mortality check over `[a, a + 1)`
    if (a <= AGE_MAX) {
      stepAdultYearMortalityInto(
        mortStep,
        a,
        fixHr,
        ms,
        cvF,
        dem,
        cdrSb,
        rv > 0,
        md,
        tmOn,
        ht,
        false,
        eTerm,
      );
      tmOn = mortStep.terminalOnsetAge;
      ht = mortStep.nextTerminalCumulativeHazard;
      let extraMortMult = yearHookMortMult;
      if (strokeFlagVal === 1 && strokeMortHR > 1) {
        const strokeHrEff = ivCV && sOn >= ivA0 ? 1 + (strokeMortHR - 1) * ivS : strokeMortHR;
        extraMortMult *= strokeHrEff;
      }
      if (lbf >= 0.25 && lewyMortHR > 1) {
        extraMortMult *= lewyMortHR;
      }
      if (ftldFlagVal === 1 && ftldMortHR > 1) {
        extraMortMult *= ftldMortHR;
      }
      if (extraMortMult !== 1) {
        mortStep.hazard *= extraMortMult;
      }

      if (hAdult + mortStep.hazard >= eDeath) {
        const deathAge = a + (eDeath - hAdult) / mortStep.hazard;
        outcomes.deathAge = deathAge;
        outcomes.terminalOnsetAge = Number.isFinite(tmOn) && tmOn < deathAge ? tmOn : Number.NaN;
        diedAdult = true;
        // In `runWorld` (not replaying fractional ages), we can terminate immediately!
        if (!recordAllSlots || a >= maxAgeStop) {
          break;
        }
      } else {
        hAdult += mortStep.hazard;
      }
    }

    if (!recordAllSlots && a === AGE_MAX) {
      break;
    }
    if (recordAllSlots && !diedAdult && a >= maxAgeStop) {
      break;
    }

    // 11. Advance annual accumulators to `a + 1`
    if (adActive) {
      dCum += tadE * gC + tadX * gCn;
      if (!lightweightCheckSlots && cdrSb >= semCdr) dSem += tadW;
    }

    const fC = Math.exp(-bEngCog * engRate);
    const fB = Math.exp(-bEngBrain * engRate);
    const pc = 1 - fC;

    const dMem = (rMem * (cogRate[a] ?? 0) + (a >= linAge ? lMem : 0)) * agF;
    const dSpd = (rSpd * (cogRate[a] ?? 0) + (a >= spdLinAge ? lSpd : 0)) * agF;
    const dExe = (rExe * (cogRate[a] ?? 0) + (a >= linAge ? lExe : 0)) * agF;
    const dMot = rMot * (accelRate[a] ?? 0) * agF;

    aMem += dMem;
    aSpd += dSpd;
    aExe += dExe;
    aMot += dMot;
    eMem += dMem * pc;
    eSpd += dSpd * pc;
    eExe += dExe * pc;
    eMot += dMot * pc;

    if (hasDrift && a >= driftAge) {
      const grw = driftGrowth[a] ?? 1;
      const scale = (agF === 1 ? 1 : Math.sqrt(agF)) * grw;
      if (mDrMem > 0) oM += mDrMem * scale * normal01FromBase(driftBase, 100 + a);
      if (mDrSpd > 0) oS += mDrSpd * scale * normal01FromBase(driftBase, 300 + a);
      if (mDrExe > 0) oE += mDrExe * scale * normal01FromBase(driftBase, 500 + a);
      if (mDrSem > 0 && a < maxSemOutputAge) {
        oSm += mDrSem * scale * normal01FromBase(driftBase, 700 + a);
      }
      if (mDrG > 0) oG += mDrG * scale * normal01FromBase(driftBase, 900 + a);
    }

    const stAcute =
      strokeActive && a <= sOn && sOn < a + 1 ? bBrain * sSev * (ivCV && sOn >= ivA0 ? ivS : 1) : 0;
    const hSt = stAcute * STROKE_ACUTE_HIPP_PCT;
    const cSt = stAcute * STROKE_ACUTE_CTX_PCT;
    const wSt = stAcute * STROKE_ACUTE_WB_PCT;

    const cLb = lbf > 0 ? bBrain * lewyCtx * lbf : 0;
    const hLb = cLb * LEWY_HIPP_RATIO;
    const wLb = cLb * LEWY_WB_RATIO;

    const hFt = ftf > 0 ? bBrain * FTLD_HIPP_PCT_YR * ftf : 0;
    const cFt = ftf > 0 ? bBrain * FTLD_CTX_PCT_YR * ftf : 0;
    const wFt = ftf > 0 ? bBrain * FTLD_WB_PCT_YR * ftf : 0;

    const hA = evaluateHippocampalAgingRatePct(a, knee, hPre, hipSlope, hipAcc, hipAt40, hip, agF);
    const hE = hA * (fB - 1);
    const hD =
      bBrain * gN * (tauHippFxD * tadE + amyHippFxD * af) + bBrain * gNn * tauHipp * fxD * tadX;
    const hL = bBrain * lateHipp * fxL * lf;
    const hM = ms ? metsAtrophyFxC * cvF : 0;
    const rH = Math.min(
      50,
      Math.max(0, hA + hE + hD + hL + hM + hSt + hLb + hFt + yearHookHippPct),
    );

    const cA = rCtx * (accelRate[a] ?? 0) * agF;
    const cE = cA * (fB - 1);
    const cD =
      bBrain * gN * (tauCtxFxD * tadE + amyCtxFxD * af) + bBrain * gNn * tauCtx * fxD * tadX;
    const cL = bBrain * lateCtx * fxL * lf;
    const cM = ms ? metsCtxFxC * cvF : 0;
    const rC = Math.min(50, Math.max(0, cA + cE + cD + cL + cM + cSt + cLb + cFt + yearHookCtxPct));

    const wAgePct = (wbAbs / bpf) * agF;
    const wEng = wAgePct * (fB - 1);
    const wAd = bBrain * gN * (tauWBFxD * tadE + amyWBFxD * af) + bBrain * gNn * tauWB * fxD * tadX;
    const wLate = bBrain * lateWB * fxL * lf;
    const wCv = ms ? cvWBFxC * cvF : 0;
    const rW = Math.min(
      50,
      Math.max(0, wAgePct + wEng + wAd + wLate + wCv + wSt + wLb + wFt + yearHookWbPct),
    );

    hip *= 1 - rH / 100;
    ctx *= 1 - rC / 100;
    bpf *= 1 - rW / 100;
  }

  if (!diedAdult && !postDeathExtraStepDone) {
    outcomes.deathAge = AGE_MAX + 1;
    outcomes.terminalOnsetAge = Number.isFinite(tmOn) && tmOn < AGE_MAX + 1 ? tmOn : Number.NaN;
  }

  outcomes.tauOnsetAge = tauOnset;
  outcomes.atrophyOnsetAge = adActive && adOn ? nOn : Number.NaN;
  outcomes.cogTollOnsetAge = adActive && adOn ? cOn : Number.NaN;

  if (recordEventsToStore) {
    store.deathAge[i] = outcomes.deathAge;
    store.terminalOnsetAge[i] = outcomes.terminalOnsetAge;
    store.tauOnsetAge[i] = outcomes.tauOnsetAge;
    store.atrophyOnsetAge[i] = outcomes.atrophyOnsetAge;
    store.cogTollOnsetAge[i] = outcomes.cogTollOnsetAge;
    store.mciOnsetAge[i] = outcomes.mciOnsetAge;
    store.dementiaOnsetAge[i] = outcomes.dementiaOnsetAge;
  }
}

function isCohortCurvesObject(value: unknown): value is CohortCurves {
  return (
    typeof value === "object" &&
    value !== null &&
    "edu" in value &&
    "smoking" in value &&
    "ch18" in value
  );
}

/**
 * Execute the full BCAS World simulation across `config.p.N` individuals (`18 .. deathAge`),
 * populating Tier 1 life-course event ages in `PopulationStore` and Tier 2 `studyYear`
 * true phenotype snapshots in `StudyYearSnapshot`.
 *
 * Accepts either `runWorld(config, options?)` (preferred) or the legacy positional form
 * `runWorld(config, curves?, mortalityTable?, options?)`.
 */
export function runWorld(config: WorldConfig, options?: RunWorldOptions): WorldState;
export function runWorld(
  config: WorldConfig,
  curves: CohortCurves | undefined,
  mortalityTable?: MortalityTable,
  options?: RunWorldOptions,
): WorldState;
export function runWorld(
  config: WorldConfig,
  curvesOrOptions?: CohortCurves | RunWorldOptions,
  mortalityTableArg?: MortalityTable,
  optionsArg?: RunWorldOptions,
): WorldState {
  const isOptionsSecondArg =
    curvesOrOptions !== undefined &&
    !isCohortCurvesObject(curvesOrOptions) &&
    mortalityTableArg === undefined &&
    optionsArg === undefined;
  const options: RunWorldOptions | undefined = isOptionsSecondArg ? curvesOrOptions : optionsArg;
  const curves: CohortCurves = isOptionsSecondArg
    ? (options?.cohort ?? config.cohort)
    : ((curvesOrOptions as CohortCurves | undefined) ?? options?.cohort ?? config.cohort);
  const mortalityTable: MortalityTable = isOptionsSecondArg
    ? (options?.mortality ?? config.mortality ?? DEFAULT_MORTALITY_TABLE)
    : (mortalityTableArg ?? options?.mortality ?? config.mortality ?? DEFAULT_MORTALITY_TABLE);

  const p: WorldParams = { ...config.p };
  const registry = options?.chainRegistry;
  const k = options?.precomputed ?? prepareWorldDerivatives(p, curves, mortalityTable);
  const hookRuntime = prepareChainHookRuntime(registry, config);
  const store = initializeBaselinePopulation(config, curves, k, registry);
  const snapshot = createStudyYearSnapshot(p.N, hookRuntime ? hookRuntime.extraChannelIds : []);
  const scratch = createSimulationScratch(hookRuntime);
  const outcomes: MutableOutcomeSink = {
    deathAge: Number.NaN,
    terminalOnsetAge: Number.NaN,
    tauOnsetAge: Number.NaN,
    atrophyOnsetAge: Number.NaN,
    cogTollOnsetAge: Number.NaN,
    mciOnsetAge: Number.NaN,
    dementiaOnsetAge: Number.NaN,
    g0: 0,
  };

  const ivOpt = options?.interventionModifier;
  const ivIsFn = typeof ivOpt === "function";
  const ivConst = !ivIsFn ? (ivOpt ?? null) : null;
  const studyYear = p.studyYear;
  const n = p.N;

  for (let i = 0; i < n; i++) {
    const studyYearAge = studyYear - (store.birthYear[i] ?? 1950);
    const iv = ivIsFn ? (ivOpt(i) ?? null) : ivConst;
    simulatePersonLife(
      i,
      store,
      config,
      p,
      k,
      scratch,
      snapshot,
      true,
      false,
      AGE_MAX,
      studyYearAge,
      iv,
      outcomes,
      hookRuntime,
    );
  }

  return {
    seed: p.seed,
    count: n,
    studyYear,
    config,
    population: store,
    snapshot,
    ...(hookRuntime ? { extraChannelSpecs: hookRuntime.extraChannelSpecs } : {}),
    ...(registry ? { chainRegistry: registry } : {}),
  };
}

function createEmptyLifeTrajectory(
  personId: number,
  ages: readonly number[],
  extraChannelIds: readonly string[] = [],
): LifeTrajectory {
  const len = ages.length;
  const nanBuf = (): Float32Array => {
    const arr = new Float32Array(len);
    arr.fill(Number.NaN);
    return arr;
  };
  const amyloidCl = nanBuf();
  const ptau217 = nanBuf();
  const tauSuvr = nanBuf();
  const hippocampusMl = nanBuf();
  const wholeBrainMl = nanBuf();
  const cortexMm = nanBuf();
  const wmhMl = nanBuf();
  const tivMl = nanBuf();
  const episodic = nanBuf();
  const semantic = nanBuf();
  const speed = nanBuf();
  const executive = nanBuf();
  const motivation = nanBuf();
  const mmse = nanBuf();
  const cdrSb = nanBuf();
  const extraChannels: Record<string, Float32Array> = {};
  for (let i = 0; i < extraChannelIds.length; i++) {
    const chId = extraChannelIds[i];
    if (chId) extraChannels[chId] = nanBuf();
  }

  return {
    personId,
    ages: Float64Array.from(ages),
    alive: new Uint8Array(len),
    clinicalStage: new Uint8Array(len),
    cdrStage: new Uint8Array(len),
    dementiaFlag: new Uint8Array(len),
    vascularRiskFlag: new Uint8Array(len),
    lateFlag: new Uint8Array(len),
    deathAge: Number.NaN,
    terminalOnsetAge: Number.NaN,
    amyloidOnsetAge: Number.NaN,
    tauOnsetAge: Number.NaN,
    atrophyOnsetAge: Number.NaN,
    cogTollOnsetAge: Number.NaN,
    mciOnsetAge: Number.NaN,
    dementiaOnsetAge: Number.NaN,
    globalCog: nanBuf(),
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
    extraChannels,
  };
}

function replaySinglePerson(
  world: WorldState,
  personId: number,
  ages: readonly number[],
  fastP: WorldParams,
  k: WorldDerivatives,
  scratch: SimulationScratch,
  outcomes: MutableOutcomeSink,
  iv: InterventionModifier | null | undefined,
  hookRuntime: ChainHookRuntime | null,
): LifeTrajectory {
  if (!Number.isInteger(personId) || personId < 0 || personId >= world.count) {
    throw new RangeError(`personId ${personId} out of bounds [0, ${world.count - 1}]`);
  }

  const p = fastP;
  const store = world.population;
  const traj = createEmptyLifeTrajectory(
    personId,
    ages,
    hookRuntime ? hookRuntime.extraChannelIds : [],
  );

  if (ages.length === 0) return traj;

  let maxReq = AGE_MIN;
  for (let idx = 0; idx < ages.length; idx++) {
    const a = ages[idx] ?? Number.NaN;
    if (Number.isFinite(a) && a <= AGE_MAX && a > maxReq) {
      maxReq = a;
    }
  }
  const maxAgeStop = Math.min(AGE_MAX, Math.ceil(maxReq));

  scratch.slotValid.fill(0);
  simulatePersonLife(
    personId,
    store,
    world.config,
    p,
    k,
    scratch,
    null,
    false,
    true,
    maxAgeStop,
    -1,
    iv,
    outcomes,
    hookRuntime,
  );

  const deathAge = outcomes.deathAge;
  const etiv = store.tivMl[personId] ?? Number.NaN;
  const mem0 = store.episodic40[personId] ?? 0;
  const spd0 = store.speed40[personId] ?? 0;
  const exe0 = store.executive40[personId] ?? 0;
  const mot0 = store.motivation40[personId] ?? 0;
  const sem0 = store.semantic40[personId] ?? 0;
  const g0 = outcomes.g0;

  for (let idx = 0; idx < ages.length; idx++) {
    const reqAge = ages[idx] ?? Number.NaN;
    if (!Number.isFinite(reqAge) || reqAge < AGE_MIN || reqAge > AGE_MAX) continue;
    if (store.diedInChildhood[personId] === 1) continue;

    const aFloor = Math.floor(reqAge);
    const frac = reqAge - aFloor;
    const slot0 = aFloor - AGE_MIN;

    if (frac === 0) {
      // Exact integer age: must match `runWorld()` snapshot bit-for-bit
      if (scratch.slotValid[slot0] !== 1 || aFloor > deathAge) continue;
      const demFlag = scratch.slotDem[slot0] ?? 0;
      const cdrVal = scratch.slotCdr[slot0] ?? 0;
      traj.alive[idx] = 1;
      traj.clinicalStage[idx] = demFlag === 1 ? 2 : cdrVal > 0 ? 1 : 0;
      traj.cdrStage[idx] = getCdrStageCode(cdrVal);
      traj.dementiaFlag[idx] = demFlag;
      traj.vascularRiskFlag[idx] = scratch.slotMs[slot0] ?? 0;
      traj.lateFlag[idx] = scratch.slotLate[slot0] ?? 0;
      traj.globalCog[idx] = scratch.slotG[slot0] ?? Number.NaN;
      traj.amyloidCl[idx] = scratch.slotCl[slot0] ?? Number.NaN;
      traj.ptau217[idx] = scratch.slotPtau[slot0] ?? Number.NaN;
      traj.tauSuvr[idx] = scratch.slotTau[slot0] ?? Number.NaN;
      traj.hippocampusMl[idx] = scratch.slotHip[slot0] ?? Number.NaN;
      traj.wholeBrainMl[idx] = scratch.slotWba[slot0] ?? Number.NaN;
      traj.cortexMm[idx] = scratch.slotCtx[slot0] ?? Number.NaN;
      traj.wmhMl[idx] = scratch.slotWmh[slot0] ?? Number.NaN;
      traj.tivMl[idx] = etiv;
      traj.episodic[idx] = scratch.slotMemOut[slot0] ?? Number.NaN;
      traj.semantic[idx] = scratch.slotSemOut[slot0] ?? Number.NaN;
      traj.speed[idx] = scratch.slotSpdOut[slot0] ?? Number.NaN;
      traj.executive[idx] = scratch.slotExeOut[slot0] ?? Number.NaN;
      traj.motivation[idx] = scratch.slotMotOut[slot0] ?? Number.NaN;
      traj.mmse[idx] = scratch.slotMmse[slot0] ?? Number.NaN;
      traj.cdrSb[idx] = cdrVal;
      if (hookRuntime !== null) {
        for (let chIdx = 0; chIdx < hookRuntime.extraChannelIds.length; chIdx++) {
          const chId = hookRuntime.extraChannelIds[chIdx];
          if (!chId) continue;
          const outArr = traj.extraChannels[chId];
          const srcArr = scratch.slotExtraChannels[chId];
          if (outArr && srcArr) outArr[idx] = srcArr[slot0] ?? Number.NaN;
        }
      }
    } else {
      // Fractional age: alive while strictly before `deathAge`, linear interpolation between `aFloor` and `aFloor + 1`
      if (reqAge >= deathAge) continue;
      const slot1 = slot0 + 1;
      if (scratch.slotValid[slot0] !== 1 || scratch.slotValid[slot1] !== 1) continue;
      const w0 = 1 - frac;
      const w1 = frac;

      const memRaw = w0 * (scratch.slotMemRaw[slot0] ?? 0) + w1 * (scratch.slotMemRaw[slot1] ?? 0);
      const spdRaw = w0 * (scratch.slotSpdRaw[slot0] ?? 0) + w1 * (scratch.slotSpdRaw[slot1] ?? 0);
      const exeRaw = w0 * (scratch.slotExeRaw[slot0] ?? 0) + w1 * (scratch.slotExeRaw[slot1] ?? 0);
      const motRaw = w0 * (scratch.slotMotRaw[slot0] ?? 0) + w1 * (scratch.slotMotRaw[slot1] ?? 0);
      const semRaw = w0 * (scratch.slotSemRaw[slot0] ?? 0) + w1 * (scratch.slotSemRaw[slot1] ?? 0);

      const g = (memRaw + spdRaw + exeRaw) / 3;
      const demBool = scratch.slotDem[slot0] === 1 || (g <= p.demThresh && g0 - g >= p.demDecline);
      const mmse = computeMmse(g, p.mmseMid);
      const cdrVal = computeCdrSbScalar(
        g,
        g0,
        demBool,
        k.cdrW,
        k.cdrS,
        k.cdrL,
        k.cdrLin,
        p.demThresh,
        p.demDecline,
      );

      traj.alive[idx] = 1;
      traj.clinicalStage[idx] = demBool ? 2 : cdrVal > 0 ? 1 : 0;
      traj.cdrStage[idx] = getCdrStageCode(cdrVal);
      traj.dementiaFlag[idx] = demBool ? 1 : 0;
      traj.vascularRiskFlag[idx] = scratch.slotMs[slot0] ?? 0;
      traj.lateFlag[idx] = scratch.slotLate[slot0] ?? 0;
      traj.globalCog[idx] = g;
      traj.amyloidCl[idx] = w0 * (scratch.slotCl[slot0] ?? 0) + w1 * (scratch.slotCl[slot1] ?? 0);
      traj.ptau217[idx] = w0 * (scratch.slotPtau[slot0] ?? 0) + w1 * (scratch.slotPtau[slot1] ?? 0);
      traj.tauSuvr[idx] = w0 * (scratch.slotTau[slot0] ?? 0) + w1 * (scratch.slotTau[slot1] ?? 0);
      traj.hippocampusMl[idx] =
        w0 * (scratch.slotHip[slot0] ?? 0) + w1 * (scratch.slotHip[slot1] ?? 0);
      traj.wholeBrainMl[idx] =
        w0 * (scratch.slotWba[slot0] ?? 0) + w1 * (scratch.slotWba[slot1] ?? 0);
      traj.cortexMm[idx] = w0 * (scratch.slotCtx[slot0] ?? 0) + w1 * (scratch.slotCtx[slot1] ?? 0);
      traj.wmhMl[idx] = w0 * (scratch.slotWmh[slot0] ?? 0) + w1 * (scratch.slotWmh[slot1] ?? 0);
      traj.tivMl[idx] = etiv;
      traj.episodic[idx] = applyBehavioralFloor(mem0, memRaw, p.cogFloor);
      traj.semantic[idx] = applyBehavioralFloor(sem0, semRaw, p.cogFloor);
      traj.speed[idx] = applyBehavioralFloor(spd0, spdRaw, p.cogFloor);
      traj.executive[idx] = applyBehavioralFloor(exe0, exeRaw, p.cogFloor);
      traj.motivation[idx] = applyBehavioralFloor(mot0, motRaw, p.cogFloor);
      traj.mmse[idx] = mmse;
      traj.cdrSb[idx] = cdrVal;
      if (hookRuntime !== null) {
        for (let chIdx = 0; chIdx < hookRuntime.extraChannelIds.length; chIdx++) {
          const chId = hookRuntime.extraChannelIds[chIdx];
          if (!chId) continue;
          const outArr = traj.extraChannels[chId];
          const srcArr = scratch.slotExtraChannels[chId];
          if (outArr && srcArr) {
            outArr[idx] = w0 * (srcArr[slot0] ?? 0) + w1 * (srcArr[slot1] ?? 0);
          }
        }
      }
    }
  }

  return {
    ...traj,
    deathAge: outcomes.deathAge,
    terminalOnsetAge: outcomes.terminalOnsetAge,
    amyloidOnsetAge: store.amyloidOnsetAge[personId] ?? Number.NaN,
    tauOnsetAge: outcomes.tauOnsetAge,
    atrophyOnsetAge: outcomes.atrophyOnsetAge,
    cogTollOnsetAge: outcomes.cogTollOnsetAge,
    mciOnsetAge: outcomes.mciOnsetAge,
    dementiaOnsetAge: outcomes.dementiaOnsetAge,
  };
}

/**
 * Deterministic exact on-demand replay for one individual across arbitrary ages `[18..110]`
 * (including fractional ages for sub-annual follow-up visits and counterfactual interventions).
 * Matches `world.snapshot` bit-for-bit at `age = world.studyYear - birthYear`.
 */
export function evaluateLife(
  world: WorldState,
  personId: number,
  ages: readonly number[],
  options?: EvaluateLifeOptions,
): LifeTrajectory {
  const fastP: WorldParams = { ...world.config.p };
  const k =
    options?.precomputed ??
    prepareWorldDerivatives(
      fastP,
      world.config.cohort,
      world.config.mortality ?? DEFAULT_MORTALITY_TABLE,
    );
  const hookRuntime = prepareChainHookRuntime(
    options?.chainRegistry ?? world.chainRegistry,
    world.config,
  );
  const scratch = createSimulationScratch(hookRuntime);
  const outcomes: MutableOutcomeSink = {
    deathAge: Number.NaN,
    terminalOnsetAge: Number.NaN,
    tauOnsetAge: Number.NaN,
    atrophyOnsetAge: Number.NaN,
    cogTollOnsetAge: Number.NaN,
    mciOnsetAge: Number.NaN,
    dementiaOnsetAge: Number.NaN,
    g0: 0,
  };
  return replaySinglePerson(
    world,
    personId,
    ages,
    fastP,
    k,
    scratch,
    outcomes,
    options?.intervention,
    hookRuntime,
  );
}

/**
 * Deterministic batch replay across a cohort of `personIds` (sharing `WorldDerivatives`
 * and scratch buffers across the cohort for zero per-person setup overhead).
 */
export function evaluateCohort(
  world: WorldState,
  personIds: readonly number[] | Int32Array | Uint32Array,
  ages: readonly number[] | ((personId: number, cohortIndex: number) => readonly number[]),
  options?: EvaluateCohortOptions,
): CohortTrajectories {
  const fastP: WorldParams = { ...world.config.p };
  const k =
    options?.precomputed ??
    prepareWorldDerivatives(
      fastP,
      world.config.cohort,
      world.config.mortality ?? DEFAULT_MORTALITY_TABLE,
    );
  const hookRuntime = prepareChainHookRuntime(
    options?.chainRegistry ?? world.chainRegistry,
    world.config,
  );
  const scratch = createSimulationScratch(hookRuntime);
  const outcomes: MutableOutcomeSink = {
    deathAge: Number.NaN,
    terminalOnsetAge: Number.NaN,
    tauOnsetAge: Number.NaN,
    atrophyOnsetAge: Number.NaN,
    cogTollOnsetAge: Number.NaN,
    mciOnsetAge: Number.NaN,
    dementiaOnsetAge: Number.NaN,
    g0: 0,
  };
  const count = personIds.length;
  const idsOut = new Int32Array(count);
  const trajectories: LifeTrajectory[] = new Array<LifeTrajectory>(count);
  const agesIsFn = typeof ages === "function";
  const ivOpt = options?.intervention;
  const ivIsFn = typeof ivOpt === "function";
  const ivConst = !ivIsFn ? (ivOpt ?? null) : null;

  for (let idx = 0; idx < count; idx++) {
    const personId = personIds[idx] ?? -1;
    idsOut[idx] = personId;
    const personAges = agesIsFn ? ages(personId, idx) : ages;
    const personIv = ivIsFn ? (ivOpt(personId, idx) ?? null) : ivConst;
    trajectories[idx] = replaySinglePerson(
      world,
      personId,
      personAges,
      fastP,
      k,
      scratch,
      outcomes,
      personIv,
      hookRuntime,
    );
  }

  return {
    count,
    personIds: idsOut,
    trajectories,
  };
}

/**
 * High-throughput, zero-allocation cohort slot replay for empirical Reality Checks and
 * population audits. Calls `visitor(slots)` once per person with `slots` populated up to
 * `maxAgeFn(personId)` (clamped to `[AGE_MIN, AGE_MAX]`).
 */
export function replayCohortSlots(
  world: WorldState,
  personIds: readonly number[] | Int32Array | Uint32Array,
  maxAgeFn: number | ((personId: number, cohortIndex: number) => number),
  visitor: (slots: SimulatedLifeSlots) => void,
  options?: ReplayCohortSlotsOptions,
): void {
  const fastP: WorldParams = { ...world.config.p };
  const k =
    options?.precomputed ??
    prepareWorldDerivatives(
      fastP,
      world.config.cohort,
      world.config.mortality ?? DEFAULT_MORTALITY_TABLE,
    );
  const hookRuntime = prepareChainHookRuntime(
    options?.chainRegistry ?? world.chainRegistry,
    world.config,
  );
  const scratch = createSimulationScratch(hookRuntime);
  const outcomes: MutableOutcomeSink = {
    deathAge: Number.NaN,
    terminalOnsetAge: Number.NaN,
    tauOnsetAge: Number.NaN,
    atrophyOnsetAge: Number.NaN,
    cogTollOnsetAge: Number.NaN,
    mciOnsetAge: Number.NaN,
    dementiaOnsetAge: Number.NaN,
    g0: 0,
  };
  const slotView = {
    personId: 0,
    ageMin: AGE_MIN,
    maxAgeSimulated: AGE_MIN,
    deathAge: Number.NaN,
    dementiaOnsetAge: Number.NaN,
    slotValid: scratch.slotValid,
    dementiaFlag: scratch.slotDem,
    amyloidCl: scratch.slotCl,
    ptau217: scratch.slotPtau,
    tauSuvr: scratch.slotTau,
    hippocampusMl: scratch.slotHip,
    wholeBrainMl: scratch.slotWba,
    cortexMm: scratch.slotCtx,
    wmhMl: scratch.slotWmh,
    globalCog: scratch.slotG,
    mmse: scratch.slotMmse,
    cdrSb: scratch.slotCdr,
    episodicOut: scratch.slotMemOut,
    semanticOut: scratch.slotSemOut,
    speedOut: scratch.slotSpdOut,
    executiveOut: scratch.slotExeOut,
    motivationOut: scratch.slotMotOut,
    extraChannels: scratch.slotExtraChannels,
  };

  const store = world.population;
  const maxIsFn = typeof maxAgeFn === "function";
  const minAgeOpt = options?.minAgeFn;
  const minIsFn = typeof minAgeOpt === "function";
  const minConst = !minIsFn && typeof minAgeOpt === "number" ? minAgeOpt : AGE_MIN;
  const lightweightCheckSlots = options?.realityChecksFastPath === true;
  const iv = options?.intervention ?? null;
  const count = personIds.length;

  for (let idx = 0; idx < count; idx++) {
    const personId = personIds[idx] ?? -1;
    if (!Number.isInteger(personId) || personId < 0 || personId >= world.count) {
      throw new RangeError(`personId ${personId} out of bounds [0, ${world.count - 1}]`);
    }
    const reqMax = maxIsFn ? maxAgeFn(personId, idx) : maxAgeFn;
    const maxAgeStop = clamp(Math.ceil(reqMax), AGE_MIN, AGE_MAX);
    const reqMin = minIsFn ? minAgeOpt(personId, idx) : minConst;
    const minSlotAge = clamp(Math.floor(reqMin), AGE_MIN, maxAgeStop);
    scratch.slotValid.fill(0);
    simulatePersonLife(
      personId,
      store,
      world.config,
      fastP,
      k,
      scratch,
      null,
      false,
      true,
      maxAgeStop,
      -1,
      iv,
      outcomes,
      hookRuntime,
      minSlotAge,
      lightweightCheckSlots,
    );
    slotView.personId = personId;
    slotView.maxAgeSimulated = maxAgeStop;
    slotView.deathAge = outcomes.deathAge;
    slotView.dementiaOnsetAge = outcomes.dementiaOnsetAge;
    visitor(slotView);
  }
}
