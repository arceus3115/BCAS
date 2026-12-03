import {
  A_POS_CL,
  AGE_MAX,
  AGE_MIN,
  type AnalysisConfig,
  CdrStageCode,
  ClinicalStageCode,
  classifySuperAgersNwRule,
  computePracticeExposure,
  computePracticeGain,
  createPopulationStore,
  createStudyYearSnapshot,
  DEFAULT_MORTALITY_TABLE,
  describeWorldEquations,
  evaluateLife,
  evaluateRealityChecks,
  MEASUREMENT_PHENOTYPE_SPECS,
  measureSnapshot,
  PHENOTYPE_IDS,
  type PhenotypeId,
  prepareWorldDerivatives,
  RARE_VARIANT_GENES,
  type RealityCheckScorecard,
  replayCohortSlots,
  runWorld,
  type SettingsDocument,
  type SimulatedLifeSlots,
  T_POS_SUVR,
  VisitAttendanceCode,
  validateMeasurementConfig,
  validateWorldConfig,
  WORLD_PARAM_DEFS,
  type WorldConfig,
  type WorldEquationsSummary,
  type WorldState,
} from "@bcas/core";
import {
  type AnalysisStageOutput,
  computeDescriptiveStats,
  computePearsonCorrelation,
  createDefaultStageRegistry,
  createSelectionPresetConfig,
  type EnrollmentStageOutput,
  type ExportStageOutput,
  type FollowupStageOutput,
  type InterventionStageOutput,
  type MeasurementStageOutput,
  resolveSelectionCriteria,
  runPipeline,
  type SelectionPresetId,
  type SelectionStageConfig,
  type SelectionStageOutput,
  type StageContext,
  type StagePlugin,
  selectionStage,
  settingsToStageConfigs,
  studentTTwoSidedPValue,
  type WorldStageOutput,
} from "@bcas/stages";
import {
  type AggregateCausalPayload,
  type AggregateChainId,
  type AggregatePhenoKey,
  type AnalysisColorMode,
  type AnalysisLinearFit,
  type AnalysisPopulationTrendPoint,
  type AnalysisScatterPoint,
  type AnalysisSplitBarGroup,
  type AnalysisSplitGroupStat,
  type AnalysisSplitSummary,
  type AnalysisViewMode,
  type AttritionCurvePoint,
  type EnrollmentComparisonRow,
  type EvaluateLifePayload,
  type ExportCsvPayload,
  type FollowupAgeBandCurve,
  type FollowupCourseTrace,
  type FollowupVisitAttendancePct,
  type InterventionArmStat,
  type InterventionCourseTrace,
  type InterventionTreatmentEffect,
  type InterventionVisitAttendanceRow,
  type LifeEventMarker,
  type LifePoint,
  type MeasurementPhenoRow,
  type MeasurementScatterPoint,
  type PersonQuickInfo,
  type PhenotypeAgeBinStats,
  type PipelineCachedStageName,
  type PracticeCadenceCurve,
  type RunPipelinePayload,
  type RunWorldPayload,
  type SelectionMisclassification,
  type SelectionPlotPoint,
  type SelectionResilienceFit,
  type SelectionThresholdLine,
  SPAGHETTI_FLAG_BITS,
  type SurvivalAgePoint,
  type WorkerRequest,
  type WorkerResponse,
  type WorldAgeBinSummary,
  type WorldOverviewSummary,
  type WorldPopulationCurves,
  type WorldSpaghettiData,
  type WorldSpaghettiQuantiles,
} from "./protocol.ts";

const APOE_LABELS = ["e2/e2", "e2/e3", "e2/e4", "e3/e3", "e3/e4", "e4/e4"] as const;

interface CachedStageEntry {
  readonly key: string;
  readonly output: unknown;
}

export interface WorkerSessionState {
  worldConfigKey: string | null;
  world: WorldState | null;
  scorecard: RealityCheckScorecard | null;
  equations: WorldEquationsSummary | null;
  sdAt85: Readonly<Record<PhenotypeId, number>> | null;
  cachedStages: Partial<Record<PipelineCachedStageName, CachedStageEntry>>;
  aggCache: Map<string, AggregateCausalPayload>;
}

/** Create an empty mutable session state for the Web Worker or Node handler tests. */
export function createWorkerSessionState(): WorkerSessionState {
  return {
    worldConfigKey: null,
    world: null,
    scorecard: null,
    equations: null,
    sdAt85: null,
    cachedStages: {},
    aggCache: new Map(),
  };
}

function nullableFinite(value: number | undefined): number | null {
  return value !== undefined && Number.isFinite(value) ? value : null;
}

function buildPersonQuickInfo(world: WorldState, personId: number): PersonQuickInfo {
  const pop = world.population;
  const snap = world.snapshot;
  const stageCode = snap.clinicalStage[personId] ?? 0;
  const clinicalStage: PersonQuickInfo["clinicalStage"] =
    stageCode === ClinicalStageCode.DEMENTIA
      ? "Dementia"
      : stageCode === ClinicalStageCode.MCI
        ? "MCI"
        : "CU";
  const apoeCode = pop.apoeGenotype[personId] ?? 3;
  return {
    personId,
    birthYear: pop.birthYear[personId] ?? 1950,
    age: snap.ageAtStudyYear[personId] ?? world.studyYear - (pop.birthYear[personId] ?? 1950),
    sex: pop.sex[personId] === 1 ? "female" : "male",
    apoeLabel: APOE_LABELS[apoeCode] ?? "e3/e3",
    clinicalStage,
    amyloidOnsetAge: nullableFinite(pop.amyloidOnsetAge[personId]),
    dementiaOnsetAge: nullableFinite(pop.dementiaOnsetAge[personId]),
    deathAge: nullableFinite(pop.deathAge[personId]),
  };
}

function selectSamplePersons(world: WorldState): PersonQuickInfo[] {
  const pop = world.population;
  const snap = world.snapshot;
  const chosen = new Set<number>();

  const pickFirst = (predicate: (i: number) => boolean): void => {
    for (let i = 0; i < world.count; i++) {
      if (!chosen.has(i) && predicate(i)) {
        chosen.add(i);
        return;
      }
    }
  };

  // Curate representative profiles so users can immediately explore diverse trajectories
  pickFirst(
    (i) =>
      snap.aliveAtStudyYear[i] === 1 &&
      snap.dementiaFlag[i] === 1 &&
      Number.isFinite(pop.amyloidOnsetAge[i]),
  );
  pickFirst(
    (i) =>
      snap.aliveAtStudyYear[i] === 1 &&
      snap.clinicalStage[i] === ClinicalStageCode.MCI &&
      Number.isFinite(pop.amyloidOnsetAge[i]),
  );
  pickFirst(
    (i) =>
      snap.aliveAtStudyYear[i] === 1 &&
      snap.clinicalStage[i] === ClinicalStageCode.UNIMPAIRED &&
      (snap.ageAtStudyYear[i] ?? 0) >= 80 &&
      (snap.amyloidCl[i] ?? 0) >= A_POS_CL,
  );
  pickFirst(
    (i) =>
      snap.aliveAtStudyYear[i] === 1 &&
      snap.clinicalStage[i] === ClinicalStageCode.UNIMPAIRED &&
      (snap.ageAtStudyYear[i] ?? 0) >= 85 &&
      (snap.amyloidCl[i] ?? 0) < A_POS_CL,
  );
  pickFirst((i) => pop.apoeE4[i] === 2 && (snap.ageAtStudyYear[i] ?? 0) >= 65);
  pickFirst((i) => Number.isFinite(pop.terminalOnsetAge[i]) && Number.isFinite(pop.deathAge[i]));
  pickFirst((i) => snap.aliveAtStudyYear[i] === 1 && (snap.ageAtStudyYear[i] ?? 0) >= 65);

  for (let i = 0; i < world.count && chosen.size < 16; i++) {
    if (pop.diedInChildhood[i] !== 1) {
      chosen.add(i);
    }
  }
  if (chosen.size === 0 && world.count > 0) {
    chosen.add(0);
  }

  return Array.from(chosen).map((id) => buildPersonQuickInfo(world, id));
}

function summarizeWorldOverview(
  world: WorldState,
  worldMs: number,
  checksMs: number,
  samplePersons: readonly PersonQuickInfo[],
): WorldOverviewSummary {
  const snap = world.snapshot;
  const pop = world.population;
  let livingCount = 0;
  let femaleCount = 0;
  let ageSum = 0;
  let mciCount = 0;
  let dementiaCount = 0;
  let amyPosCount = 0;
  let tauPosCount = 0;

  for (let i = 0; i < world.count; i++) {
    if (snap.aliveAtStudyYear[i] !== 1) continue;
    livingCount++;
    if (pop.sex[i] === 1) femaleCount++;
    ageSum += snap.ageAtStudyYear[i] ?? 0;
    if (snap.clinicalStage[i] === ClinicalStageCode.MCI) mciCount++;
    if (snap.dementiaFlag[i] === 1) dementiaCount++;
    if ((snap.amyloidCl[i] ?? Number.NEGATIVE_INFINITY) >= A_POS_CL) amyPosCount++;
    if ((snap.tauSuvr[i] ?? 0) >= T_POS_SUVR) tauPosCount++;
  }

  const denom = livingCount > 0 ? livingCount : 1;
  return {
    count: world.count,
    seed: world.seed,
    studyYear: world.studyYear,
    worldMs,
    checksMs,
    livingCount,
    femaleLivingPct: livingCount > 0 ? (100 * femaleCount) / denom : 0,
    meanAgeLiving: livingCount > 0 ? ageSum / denom : 0,
    mciLivingPct: livingCount > 0 ? (100 * mciCount) / denom : 0,
    dementiaLivingPct: livingCount > 0 ? (100 * dementiaCount) / denom : 0,
    amyloidPosLivingPct: livingCount > 0 ? (100 * amyPosCount) / denom : 0,
    tauPosLivingPct: livingCount > 0 ? (100 * tauPosCount) / denom : 0,
    samplePersons,
  };
}

function computeSnapshotSdAt85Fallback(world: WorldState): Readonly<Record<PhenotypeId, number>> {
  const snap = world.snapshot;
  const obj: Record<string, number> = {};
  for (const pheno of PHENOTYPE_IDS) {
    const arr = snap.byPhenotype[pheno];
    const isLog = PHENO_HIST_SPECS[pheno].log;
    let n = 0;
    let sum = 0;
    let sumSq = 0;
    for (let i = 0; i < world.count; i++) {
      if (snap.aliveAtStudyYear[i] !== 1) continue;
      const age = snap.ageAtStudyYear[i] ?? 0;
      if (age < 80 || age > 89) continue;
      const raw = arr[i] ?? Number.NaN;
      if (!Number.isFinite(raw)) continue;
      const v = isLog ? Math.log(Math.max(1e-6, raw)) : raw;
      n++;
      sum += v;
      sumSq += v * v;
    }
    const variance = n >= 2 ? Math.max(1e-6, (sumSq - (sum * sum) / n) / (n - 1)) : 1;
    obj[pheno] = Math.sqrt(variance);
  }
  return obj as unknown as Readonly<Record<PhenotypeId, number>>;
}

function buildLifePayload(
  world: WorldState,
  personId: number,
  minAge?: number,
  maxAge = AGE_MAX,
  sdAt85Arg?: Readonly<Record<PhenotypeId, number>>,
): EvaluateLifePayload {
  if (!Number.isInteger(personId) || personId < 0 || personId >= world.count) {
    throw new RangeError(`personId ${personId} out of bounds [0, ${Math.max(0, world.count - 1)}]`);
  }

  const pop = world.population;
  const snap = world.snapshot;
  const rareCode = pop.rareVariant[personId] ?? 0;
  const rareVariantLabel = rareCode > 0 ? (RARE_VARIANT_GENES[rareCode - 1] ?? null) : null;
  const earlyRare = rareCode > 0 && (pop.amyloidOnsetAge[personId] ?? 999) < 40;
  const defaultMinAge = earlyRare ? AGE_MIN : 40;
  const loAge = Math.max(AGE_MIN, Math.min(AGE_MAX, Math.floor(minAge ?? defaultMinAge)));
  const hiAge = Math.max(loAge, Math.min(AGE_MAX, Math.floor(maxAge)));
  const ages: number[] = [];
  for (let a = loAge; a <= hiAge; a++) {
    ages.push(a);
  }

  const traj = evaluateLife(world, personId, ages);
  const points: LifePoint[] = [];
  for (let idx = 0; idx < ages.length; idx++) {
    if (traj.alive[idx] !== 1) continue;
    points.push({
      age: traj.ages[idx] ?? loAge + idx,
      alive: true,
      clinicalStage: traj.clinicalStage[idx] ?? 0,
      globalCog: traj.globalCog[idx] ?? Number.NaN,
      mem: traj.episodic[idx] ?? Number.NaN,
      sem: traj.semantic[idx] ?? Number.NaN,
      spd: traj.speed[idx] ?? Number.NaN,
      exe: traj.executive[idx] ?? Number.NaN,
      mot: traj.motivation[idx] ?? Number.NaN,
      mmse: traj.mmse[idx] ?? Number.NaN,
      cdrSb: traj.cdrSb[idx] ?? Number.NaN,
      amyloidCl: traj.amyloidCl[idx] ?? Number.NaN,
      tauSuvr: traj.tauSuvr[idx] ?? Number.NaN,
      ptau217: traj.ptau217[idx] ?? Number.NaN,
      hippocampusMl: traj.hippocampusMl[idx] ?? Number.NaN,
      wholeBrainMl: traj.wholeBrainMl[idx] ?? Number.NaN,
      cortexMm: traj.cortexMm[idx] ?? Number.NaN,
      wmhMl: traj.wmhMl[idx] ?? Number.NaN,
    });
  }

  const deathLimit = Number.isFinite(traj.deathAge) ? traj.deathAge + 1e-6 : hiAge;
  const markers: LifeEventMarker[] = [];
  const pushMarker = (
    kind: LifeEventMarker["kind"],
    label: string,
    ageValue: number,
    allowClampLo = false,
  ): void => {
    if (!Number.isFinite(ageValue)) return;
    if (allowClampLo && ageValue < loAge && ageValue <= deathLimit) {
      markers.push({ kind, label: `${label} <${loAge}`, age: loAge });
      return;
    }
    if (ageValue >= loAge && ageValue <= Math.min(hiAge, deathLimit)) {
      markers.push({ kind, label, age: ageValue });
    }
  };

  const cvOn = pop.cvRiskOnsetAge[personId] ?? Number.NaN;
  if (Number.isFinite(cvOn) && cvOn < (Number.isFinite(traj.deathAge) ? traj.deathAge : 999)) {
    pushMarker("vascular", "Vascular", cvOn, true);
  }
  const wmhOn = pop.wmhOnsetAge[personId] ?? Number.NaN;
  if (Number.isFinite(wmhOn) && wmhOn < (Number.isFinite(traj.deathAge) ? traj.deathAge : 999)) {
    pushMarker("wmh", "WMH", wmhOn);
  }
  const knee = pop.hippKneeAge[personId] ?? Number.NaN;
  if (
    world.config.p.aging &&
    Number.isFinite(knee) &&
    knee < (Number.isFinite(traj.deathAge) ? traj.deathAge : 999)
  ) {
    pushMarker("hippKnee", "Hipp. knee", knee);
  }
  pushMarker("amyloid", "Aβ+", traj.amyloidOnsetAge);
  pushMarker("tau", "tau+", traj.tauOnsetAge);
  const lateOn = pop.lateOnsetAge[personId] ?? Number.NaN;
  if (Number.isFinite(lateOn) && lateOn < (Number.isFinite(traj.deathAge) ? traj.deathAge : 999)) {
    pushMarker("late", "LATE", lateOn);
  }
  pushMarker("mci", "MCI", traj.mciOnsetAge);
  pushMarker("dementia", "Dementia", traj.dementiaOnsetAge);

  // First CDR global stages 1, 2, 3 occurring after dementia diagnosis
  let sawCdr1 = false;
  let sawCdr2 = false;
  let sawCdr3 = false;
  const demThresholdAge = Number.isFinite(traj.dementiaOnsetAge) ? traj.dementiaOnsetAge : 999;
  for (let idx = 0; idx < ages.length; idx++) {
    if (traj.alive[idx] !== 1) continue;
    const a = traj.ages[idx] ?? loAge + idx;
    if (a <= demThresholdAge) continue;
    const cdrCode = traj.cdrStage[idx] ?? CdrStageCode.UNIMPAIRED;
    if (!sawCdr1 && cdrCode >= CdrStageCode.MILD) {
      sawCdr1 = true;
      pushMarker("cdr1", "CDR 1", a);
    }
    if (!sawCdr2 && cdrCode >= CdrStageCode.MODERATE) {
      sawCdr2 = true;
      pushMarker("cdr2", "CDR 2", a);
    }
    if (!sawCdr3 && cdrCode >= CdrStageCode.SEVERE) {
      sawCdr3 = true;
      pushMarker("cdr3", "CDR 3", a);
    }
  }

  pushMarker("terminal", "Terminal", traj.terminalOnsetAge);

  const studyYearAgeRaw = world.studyYear - (pop.birthYear[personId] ?? 1950);
  const studyYearAge =
    snap.aliveAtStudyYear[personId] === 1 &&
    studyYearAgeRaw >= AGE_MIN &&
    studyYearAgeRaw <= AGE_MAX
      ? studyYearAgeRaw
      : null;

  let isSuperAger = false;
  if (studyYearAge !== null && studyYearAge >= 80 && snap.dementiaFlag[personId] !== 1) {
    const saRes = classifySuperAgersNwRule(
      {
        count: world.count,
        alive: snap.aliveAtStudyYear,
        age: snap.ageAtStudyYear,
        dementia: snap.dementiaFlag,
        mem: snap.episodic,
        exe: snap.executive,
        sem: snap.semantic,
      },
      world.config.p.saThr,
    );
    isSuperAger = saRes.isSuperAger[personId] === 1;
    if (isSuperAger) {
      pushMarker("superAger", "SuperAger", studyYearAge);
    }
  }

  if (studyYearAge !== null) {
    pushMarker("studyYear", `${studyYearAge}y in ${world.studyYear}`, studyYearAge);
  }
  pushMarker("death", "Death", traj.deathAge);
  markers.sort((a, b) => a.age - b.age);

  const apoeCode = pop.apoeGenotype[personId] ?? 3;
  return {
    personId,
    birthYear: pop.birthYear[personId] ?? 1950,
    sex: pop.sex[personId] === 1 ? "female" : "male",
    apoeLabel: APOE_LABELS[apoeCode] ?? "e3/e3",
    educationYears: pop.educationYears[personId] ?? 12,
    tivMl: pop.tivMl[personId] ?? 1500,
    baseAge: points[0]?.age ?? loAge,
    studyYearAge,
    isSuperAger,
    rareVariantLabel,
    sdAt85: sdAt85Arg ?? computeSnapshotSdAt85Fallback(world),
    deathAge: nullableFinite(traj.deathAge),
    amyloidOnsetAge: nullableFinite(traj.amyloidOnsetAge),
    tauOnsetAge: nullableFinite(traj.tauOnsetAge),
    mciOnsetAge: nullableFinite(traj.mciOnsetAge),
    dementiaOnsetAge: nullableFinite(traj.dementiaOnsetAge),
    terminalOnsetAge: nullableFinite(traj.terminalOnsetAge),
    markers,
    points,
  };
}

function summarizeWorldOutput(
  world: WorldState,
  scorecard: RealityCheckScorecard,
): Record<string, number | string | boolean> {
  const snap = world.snapshot;
  let livingCount = 0;
  let dementiaCount = 0;
  let amyPosCount = 0;
  let tauPosCount = 0;

  for (let i = 0; i < world.count; i++) {
    if (snap.aliveAtStudyYear[i] !== 1) continue;
    livingCount++;
    if (snap.dementiaFlag[i] === 1) dementiaCount++;
    if ((snap.amyloidCl[i] ?? Number.NEGATIVE_INFINITY) >= A_POS_CL) amyPosCount++;
    if ((snap.tauSuvr[i] ?? 0) >= T_POS_SUVR) tauPosCount++;
  }

  return {
    seed: world.seed,
    count: world.count,
    studyYear: world.studyYear,
    livingCount,
    dementiaCount,
    dementiaPrevalencePct: livingCount > 0 ? (100 * dementiaCount) / livingCount : 0,
    amyloidPositivePct: livingCount > 0 ? (100 * amyPosCount) / livingCount : 0,
    tauPositivePct: livingCount > 0 ? (100 * tauPosCount) / livingCount : 0,
    realityChecksPassing: scorecard.passCount,
    realityChecksTotal: scorecard.totalCount,
  };
}

function ensureCachedWorld(
  worldConfig: WorldConfig,
  state: WorkerSessionState,
): {
  readonly world: WorldState;
  readonly scorecard: RealityCheckScorecard;
  readonly equations: WorldEquationsSummary;
  readonly worldMs: number;
  readonly checksMs: number;
} {
  const validation = validateWorldConfig(worldConfig);
  if (!validation.valid) {
    const first = validation.issues.find((i) => i.severity === "error");
    throw new Error(
      `Invalid WorldConfig: ${first?.path ?? ""} ${first?.message ?? "validation failed"}`.trim(),
    );
  }

  const key = JSON.stringify(worldConfig);
  if (
    state.world !== null &&
    state.scorecard !== null &&
    state.equations !== null &&
    state.worldConfigKey === key
  ) {
    return {
      world: state.world,
      scorecard: state.scorecard,
      equations: state.equations,
      worldMs: 0,
      checksMs: state.scorecard.elapsedMs,
    };
  }

  const t0 = performance.now();
  const world = runWorld(worldConfig);
  const worldMs = performance.now() - t0;
  const scorecard = evaluateRealityChecks(world);
  const equations = describeWorldEquations(worldConfig);

  state.worldConfigKey = key;
  state.world = world;
  state.scorecard = scorecard;
  state.equations = equations;
  state.sdAt85 = null;
  state.cachedStages = {};
  state.aggCache.clear();

  return {
    world,
    scorecard,
    equations,
    worldMs,
    checksMs: scorecard.elapsedMs,
  };
}

function createStageRegistryWithWorld(worldConfig: WorldConfig, state: WorkerSessionState) {
  const registry = createDefaultStageRegistry();
  const key = JSON.stringify(worldConfig);
  if (
    state.world !== null &&
    state.scorecard !== null &&
    state.equations !== null &&
    state.worldConfigKey === key
  ) {
    const cachedWorld = state.world;
    const cachedChecks = state.scorecard;
    const cachedEqs = state.equations;
    const cachedWorldStage: StagePlugin<WorldConfig, WorldStageOutput> = {
      id: "world",
      label: "World",
      dependsOn: [],
      defaultConfig: structuredClone(worldConfig),
      paramsSchema: WORLD_PARAM_DEFS,
      validateConfig(cfg: unknown) {
        return validateWorldConfig(cfg).issues;
      },
      execute(): WorldStageOutput {
        return {
          world: cachedWorld,
          realityChecks: cachedChecks,
          equations: cachedEqs,
          summary: summarizeWorldOutput(cachedWorld, cachedChecks),
        };
      },
    };
    registry.register(cachedWorldStage, { replace: true });
  }
  return registry;
}

function buildStageConfigs(
  settings: SettingsDocument,
  selectionPreset?: SelectionPresetId,
): Record<string, unknown> {
  const configs = settingsToStageConfigs(settings);
  if (selectionPreset !== undefined) {
    const basis: "true" | "measured" = settings.select.meas ? "measured" : "true";
    const baseSel = createSelectionPresetConfig(selectionPreset, {
      seed: settings.select.seed,
      criterionBasis: basis,
      y: settings.select.y,
    });
    const mergedQ = structuredClone(baseSel.q);
    for (const [k, v] of Object.entries(settings.select.q)) {
      mergedQ[k] = { ...(mergedQ[k] ?? {}), ...v };
    }
    if (selectionPreset === "biomarker_negative") {
      mergedQ.nondem = { ...(mergedQ.nondem ?? {}), bneg: true };
    }
    const selConfig: SelectionStageConfig = {
      ...baseSel,
      q: mergedQ,
    };
    configs.selection = selConfig;
  }
  return configs;
}

function validateMeasurementPrecheck(settings: SettingsDocument): void {
  const res = validateMeasurementConfig(settings.measure.ms, settings.measure.mx);
  if (!res.valid) {
    const first = res.issues.find((i) => i.severity === "error");
    throw new Error(
      `Invalid MeasurementConfig: ${first?.path ?? ""} ${first?.message ?? "validation failed"}`.trim(),
    );
  }
}

const AGE_BIN_START = 20;
const AGE_BIN_WIDTH = 2;
const AGE_BIN_COUNT = 41; // 20..21 through 100..101
const HIST_BINS = 128;

interface PhenoHistSpec {
  readonly lo: number;
  readonly hi: number;
  readonly log: boolean;
}

const PHENO_HIST_SPECS: Readonly<Record<PhenotypeId, PhenoHistSpec>> = {
  mem: { lo: -8, hi: 4, log: false },
  sem: { lo: -8, hi: 4, log: false },
  spd: { lo: -8, hi: 4, log: false },
  exe: { lo: -8, hi: 4, log: false },
  mot: { lo: -8, hi: 4, log: false },
  mmse: { lo: 0, hi: 30.5, log: false },
  cdr: { lo: 0, hi: 18.2, log: false },
  wba: { lo: 500, hi: 1700, log: false },
  tiv: { lo: 1000, hi: 2100, log: false },
  hip: { lo: 0.5, hi: 12.5, log: false },
  ctx: { lo: 1.6, hi: 3.6, log: false },
  wmh: { lo: Math.log(0.02), hi: Math.log(500), log: true },
  amy: { lo: -25, hi: 200, log: false },
  ptau: { lo: Math.log(0.03), hi: Math.log(12), log: true },
  tau: { lo: 0.85, hi: 3.6, log: false },
};

function histQuantile(
  hist: Uint32Array,
  offset: number,
  total: number,
  q: number,
  spec: PhenoHistSpec,
): number {
  if (total <= 0) return Number.NaN;
  const target = q * (total - 1);
  let cum = 0;
  for (let h = 0; h < HIST_BINS; h++) {
    const c = hist[offset + h] ?? 0;
    const nextCum = cum + c;
    if (nextCum > target || h === HIST_BINS - 1) {
      const frac = c > 0 ? Math.max(0, Math.min(1, (target - cum) / c)) : 0.5;
      const u = (h + frac) / HIST_BINS;
      const raw = spec.lo + u * (spec.hi - spec.lo);
      return spec.log ? Math.exp(raw) : raw;
    }
    cum = nextCum;
  }
  return Number.NaN;
}

function computeWorldPopulationCurves(world: WorldState): WorldPopulationCurves {
  const snap = world.snapshot;
  const pop = world.population;
  const nPhenos = PHENOTYPE_IDS.length;
  const cells = AGE_BIN_COUNT * nPhenos;

  const binLiving = new Uint32Array(AGE_BIN_COUNT);
  const binCu = new Uint32Array(AGE_BIN_COUNT);
  const binMci = new Uint32Array(AGE_BIN_COUNT);
  const binDem = new Uint32Array(AGE_BIN_COUNT);
  const binAmyPos = new Uint32Array(AGE_BIN_COUNT);
  const binTauPos = new Uint32Array(AGE_BIN_COUNT);

  const countAll = new Uint32Array(cells);
  const sumAll = new Float64Array(cells);
  const sumSqAll = new Float64Array(cells);
  const countF = new Uint32Array(cells);
  const sumF = new Float64Array(cells);
  const countM = new Uint32Array(cells);
  const sumM = new Float64Array(cells);
  const countE4Pos = new Uint32Array(cells);
  const sumE4Pos = new Float64Array(cells);
  const countE4Neg = new Uint32Array(cells);
  const sumE4Neg = new Float64Array(cells);
  const countNonDem = new Uint32Array(cells);
  const sumNonDem = new Float64Array(cells);
  const countDem = new Uint32Array(cells);
  const sumDem = new Float64Array(cells);
  const hist = new Uint32Array(cells * HIST_BINS);

  // Survival accumulators over ages 0..106
  const deadAtAll = new Uint32Array(107);
  const deadAtF = new Uint32Array(107);
  const deadAtM = new Uint32Array(107);
  let totalAll = 0;
  let totalF = 0;
  let totalM = 0;

  const phenoArrays = PHENOTYPE_IDS.map((k) => snap.byPhenotype[k]);
  const phenoSpecs = PHENOTYPE_IDS.map((k) => PHENO_HIST_SPECS[k]);

  for (let i = 0; i < world.count; i++) {
    const isFemale = pop.sex[i] === 1;
    totalAll++;
    if (isFemale) totalF++;
    else totalM++;

    const rawDeath = pop.deathAge[i];
    if (pop.diedInChildhood[i] === 1) {
      deadAtAll[0] = (deadAtAll[0] ?? 0) + 1;
      if (isFemale) deadAtF[0] = (deadAtF[0] ?? 0) + 1;
      else deadAtM[0] = (deadAtM[0] ?? 0) + 1;
    } else if (rawDeath !== undefined && Number.isFinite(rawDeath)) {
      const bucket = rawDeath < 18 ? 0 : Math.min(106, Math.floor(rawDeath));
      deadAtAll[bucket] = (deadAtAll[bucket] ?? 0) + 1;
      if (isFemale) deadAtF[bucket] = (deadAtF[bucket] ?? 0) + 1;
      else deadAtM[bucket] = (deadAtM[bucket] ?? 0) + 1;
    }

    if (snap.aliveAtStudyYear[i] !== 1) continue;
    const age = snap.ageAtStudyYear[i] ?? -1;
    if (age < AGE_BIN_START) continue;
    const bIdx = Math.floor((age - AGE_BIN_START) / AGE_BIN_WIDTH);
    if (bIdx < 0 || bIdx >= AGE_BIN_COUNT) continue;

    binLiving[bIdx] = (binLiving[bIdx] ?? 0) + 1;
    const stage = snap.clinicalStage[i] ?? 0;
    if (stage === ClinicalStageCode.DEMENTIA) {
      binDem[bIdx] = (binDem[bIdx] ?? 0) + 1;
    } else if (stage === ClinicalStageCode.MCI) {
      binMci[bIdx] = (binMci[bIdx] ?? 0) + 1;
    } else {
      binCu[bIdx] = (binCu[bIdx] ?? 0) + 1;
    }
    if ((snap.amyloidCl[i] ?? Number.NEGATIVE_INFINITY) >= A_POS_CL) {
      binAmyPos[bIdx] = (binAmyPos[bIdx] ?? 0) + 1;
    }
    if ((snap.tauSuvr[i] ?? 0) >= T_POS_SUVR) {
      binTauPos[bIdx] = (binTauPos[bIdx] ?? 0) + 1;
    }

    const isE4 = (pop.apoeE4[i] ?? 0) > 0;
    const isDem = snap.dementiaFlag[i] === 1;

    for (let pIdx = 0; pIdx < nPhenos; pIdx++) {
      const val = phenoArrays[pIdx]?.[i];
      if (val === undefined || !Number.isFinite(val)) continue;
      const cell = bIdx * nPhenos + pIdx;

      countAll[cell] = (countAll[cell] ?? 0) + 1;
      sumAll[cell] = (sumAll[cell] ?? 0) + val;
      sumSqAll[cell] = (sumSqAll[cell] ?? 0) + val * val;

      if (isFemale) {
        countF[cell] = (countF[cell] ?? 0) + 1;
        sumF[cell] = (sumF[cell] ?? 0) + val;
      } else {
        countM[cell] = (countM[cell] ?? 0) + 1;
        sumM[cell] = (sumM[cell] ?? 0) + val;
      }

      if (isE4) {
        countE4Pos[cell] = (countE4Pos[cell] ?? 0) + 1;
        sumE4Pos[cell] = (sumE4Pos[cell] ?? 0) + val;
      } else {
        countE4Neg[cell] = (countE4Neg[cell] ?? 0) + 1;
        sumE4Neg[cell] = (sumE4Neg[cell] ?? 0) + val;
      }

      if (isDem) {
        countDem[cell] = (countDem[cell] ?? 0) + 1;
        sumDem[cell] = (sumDem[cell] ?? 0) + val;
      } else {
        countNonDem[cell] = (countNonDem[cell] ?? 0) + 1;
        sumNonDem[cell] = (sumNonDem[cell] ?? 0) + val;
      }

      const spec = phenoSpecs[pIdx];
      if (spec) {
        const mapped = spec.log ? Math.log(Math.max(1e-6, val)) : val;
        const frac = (mapped - spec.lo) / (spec.hi - spec.lo);
        const hIdx = Math.max(0, Math.min(HIST_BINS - 1, Math.floor(frac * HIST_BINS)));
        const slot = cell * HIST_BINS + hIdx;
        hist[slot] = (hist[slot] ?? 0) + 1;
      }
    }
  }

  const bins: WorldAgeBinSummary[] = [];
  for (let b = 0; b < AGE_BIN_COUNT; b++) {
    const nLiv = binLiving[b] ?? 0;
    const ageMin = AGE_BIN_START + b * AGE_BIN_WIDTH;
    const ageMax = ageMin + AGE_BIN_WIDTH - 1;
    const denom = nLiv > 0 ? nLiv : 1;
    bins.push({
      ageMin,
      ageMax,
      ageMid: ageMin + (AGE_BIN_WIDTH - 1) * 0.5,
      nLiving: nLiv,
      cuPct: nLiv > 0 ? (100 * (binCu[b] ?? 0)) / denom : 0,
      mciPct: nLiv > 0 ? (100 * (binMci[b] ?? 0)) / denom : 0,
      demPct: nLiv > 0 ? (100 * (binDem[b] ?? 0)) / denom : 0,
      amyPosPct: nLiv > 0 ? (100 * (binAmyPos[b] ?? 0)) / denom : 0,
      tauPosPct: nLiv > 0 ? (100 * (binTauPos[b] ?? 0)) / denom : 0,
    });
  }

  const byPhenotypeObj: Record<string, PhenotypeAgeBinStats[]> = {};
  for (let pIdx = 0; pIdx < nPhenos; pIdx++) {
    const pheno = PHENOTYPE_IDS[pIdx];
    const spec = phenoSpecs[pIdx];
    if (!pheno || !spec) continue;
    const series: PhenotypeAgeBinStats[] = [];
    for (let b = 0; b < AGE_BIN_COUNT; b++) {
      const cell = b * nPhenos + pIdx;
      const n = countAll[cell] ?? 0;
      const sum = sumAll[cell] ?? 0;
      const sumSq = sumSqAll[cell] ?? 0;
      const mean = n > 0 ? sum / n : Number.NaN;
      const variance = n >= 2 ? Math.max(0, (sumSq - (sum * sum) / n) / (n - 1)) : 0;
      const nF = countF[cell] ?? 0;
      const nM = countM[cell] ?? 0;
      const nE4P = countE4Pos[cell] ?? 0;
      const nE4N = countE4Neg[cell] ?? 0;
      const nND = countNonDem[cell] ?? 0;
      const nD = countDem[cell] ?? 0;
      series.push({
        ageMid: AGE_BIN_START + b * AGE_BIN_WIDTH + (AGE_BIN_WIDTH - 1) * 0.5,
        n,
        mean,
        sd: n >= 2 ? Math.sqrt(variance) : Number.NaN,
        p10: histQuantile(hist, cell * HIST_BINS, n, 0.1, spec),
        p50: histQuantile(hist, cell * HIST_BINS, n, 0.5, spec),
        p90: histQuantile(hist, cell * HIST_BINS, n, 0.9, spec),
        meanFemale: nF > 0 ? (sumF[cell] ?? 0) / nF : Number.NaN,
        meanMale: nM > 0 ? (sumM[cell] ?? 0) / nM : Number.NaN,
        meanE4Pos: nE4P > 0 ? (sumE4Pos[cell] ?? 0) / nE4P : Number.NaN,
        meanE4Neg: nE4N > 0 ? (sumE4Neg[cell] ?? 0) / nE4N : Number.NaN,
        meanNonDem: nND > 0 ? (sumNonDem[cell] ?? 0) / nND : Number.NaN,
        meanDem: nD > 0 ? (sumDem[cell] ?? 0) / nD : Number.NaN,
      });
    }
    byPhenotypeObj[pheno] = series;
  }

  const survival: SurvivalAgePoint[] = [];
  let cumDeadAll = deadAtAll[0] ?? 0;
  let cumDeadF = deadAtF[0] ?? 0;
  let cumDeadM = deadAtM[0] ?? 0;
  for (let age = 18; age <= 105; age++) {
    survival.push({
      age,
      allPct: totalAll > 0 ? (100 * (totalAll - cumDeadAll)) / totalAll : 0,
      femalePct: totalF > 0 ? (100 * (totalF - cumDeadF)) / totalF : 0,
      malePct: totalM > 0 ? (100 * (totalM - cumDeadM)) / totalM : 0,
    });
    cumDeadAll += deadAtAll[age] ?? 0;
    cumDeadF += deadAtF[age] ?? 0;
    cumDeadM += deadAtM[age] ?? 0;
  }

  return {
    bins,
    byPhenotype: byPhenotypeObj as unknown as Readonly<
      Record<PhenotypeId, readonly PhenotypeAgeBinStats[]>
    >,
    survival,
  };
}

const SPAG_AGE_MIN = 18;
const SPAG_AGE_MAX = 104;
const SPAG_N_AGES = SPAG_AGE_MAX - SPAG_AGE_MIN + 1;

function readSlotPhenotype(
  slots: SimulatedLifeSlots,
  tivMl: number,
  pheno: PhenotypeId,
  slotIdx: number,
): number {
  switch (pheno) {
    case "mem":
      return slots.episodicOut[slotIdx] ?? Number.NaN;
    case "sem":
      return slots.semanticOut[slotIdx] ?? Number.NaN;
    case "spd":
      return slots.speedOut[slotIdx] ?? Number.NaN;
    case "exe":
      return slots.executiveOut[slotIdx] ?? Number.NaN;
    case "mot":
      return slots.motivationOut[slotIdx] ?? Number.NaN;
    case "mmse":
      return slots.mmse[slotIdx] ?? Number.NaN;
    case "cdr":
      return slots.cdrSb[slotIdx] ?? Number.NaN;
    case "wba":
      return slots.wholeBrainMl[slotIdx] ?? Number.NaN;
    case "tiv":
      return tivMl;
    case "hip":
      return slots.hippocampusMl[slotIdx] ?? Number.NaN;
    case "ctx":
      return slots.cortexMm[slotIdx] ?? Number.NaN;
    case "wmh":
      return slots.wmhMl[slotIdx] ?? Number.NaN;
    case "amy":
      return slots.amyloidCl[slotIdx] ?? Number.NaN;
    case "ptau":
      return slots.ptau217[slotIdx] ?? Number.NaN;
    case "tau":
      return slots.tauSuvr[slotIdx] ?? Number.NaN;
  }
}

function computeWorldSpaghettiAndSd85(
  world: WorldState,
  requestedSampleSize = 500,
): {
  readonly spaghetti: WorldSpaghettiData;
  readonly sdAt85: Readonly<Record<PhenotypeId, number>>;
} {
  const pop = world.population;
  const snap = world.snapshot;
  const nPhenos = PHENOTYPE_IDS.length;
  const clampedSampleReq = Math.max(50, Math.min(2000, Math.round(requestedSampleSize)));

  // Collect strided non-childhood-death adult IDs for fast 1-year quantiles & spaghetti lines
  const adultIds: number[] = [];
  for (let i = 0; i < world.count; i++) {
    if (pop.diedInChildhood[i] !== 1) {
      adultIds.push(i);
    }
  }
  const poolTarget = Math.min(adultIds.length, Math.max(2000, clampedSampleReq));
  const poolIds = new Int32Array(poolTarget);
  const poolStride = poolTarget > 0 ? adultIds.length / poolTarget : 1;
  for (let k = 0; k < poolTarget; k++) {
    poolIds[k] = adultIds[Math.min(adultIds.length - 1, Math.floor(k * poolStride))] ?? 0;
  }

  const sampleCount = Math.min(clampedSampleReq, poolTarget);
  const sampleIndicesByPid = new Map<number, number>();
  const sampleStride = sampleCount > 0 ? poolTarget / sampleCount : 1;
  const samplePersonIds = new Int32Array(sampleCount);
  const sampleDeathAge = new Float32Array(sampleCount);
  const sampleDementiaAge = new Float32Array(sampleCount);
  const sampleStudyAge = new Int16Array(sampleCount);
  const sampleFlags = new Uint16Array(sampleCount);
  const sampleFinalScores = new Float64Array(sampleCount);
  sampleFinalScores.fill(Number.NaN);
  const values = new Float32Array(sampleCount * nPhenos * SPAG_N_AGES);
  values.fill(Number.NaN);

  for (let s = 0; s < sampleCount; s++) {
    const poolPos = Math.min(poolTarget - 1, Math.floor(s * sampleStride));
    const pid = poolIds[poolPos] ?? 0;
    samplePersonIds[s] = pid;
    sampleIndicesByPid.set(pid, s);
  }

  const superResult = classifySuperAgersNwRule(
    {
      count: world.count,
      alive: snap.aliveAtStudyYear,
      age: snap.ageAtStudyYear,
      dementia: snap.dementiaFlag,
      mem: snap.episodic,
      exe: snap.executive,
      sem: snap.semantic,
    },
    world.config.p.saThr,
  );

  const cells = SPAG_N_AGES * nPhenos;
  const aliveCount = new Uint32Array(SPAG_N_AGES);
  const countCell = new Uint32Array(cells);
  const sumCell = new Float64Array(cells);
  const sumSqCell = new Float64Array(cells);
  const sumLogCell = new Float64Array(nPhenos);
  const sumSqLogCell = new Float64Array(nPhenos);
  const countLogCell = new Uint32Array(nPhenos);
  const hist = new Uint32Array(cells * HIST_BINS);
  const phenoSpecs = PHENOTYPE_IDS.map((k) => PHENO_HIST_SPECS[k]);
  const maintScoresForCohort: number[] = [];

  replayCohortSlots(
    world,
    poolIds,
    (pid) => Math.min(SPAG_AGE_MAX, Math.ceil(pop.deathAge[pid] ?? SPAG_AGE_MAX)),
    (slots) => {
      const pid = slots.personId;
      const tiv = pop.tivMl[pid] ?? 1450;
      const deathAge = Number.isFinite(slots.deathAge) ? slots.deathAge : SPAG_AGE_MAX + 1;
      const demAge = Number.isFinite(slots.dementiaOnsetAge)
        ? slots.dementiaOnsetAge
        : Number.POSITIVE_INFINITY;
      const sIdx = sampleIndicesByPid.get(pid);

      if (sIdx !== undefined) {
        sampleDeathAge[sIdx] = Number.isFinite(slots.deathAge) ? slots.deathAge : 999;
        sampleDementiaAge[sIdx] = Number.isFinite(slots.dementiaOnsetAge)
          ? slots.dementiaOnsetAge
          : 999;
        sampleStudyAge[sIdx] =
          snap.aliveAtStudyYear[pid] === 1 ? (snap.ageAtStudyYear[pid] ?? -1) : -1;

        let flags = 0;
        const isSuper = superResult.isSuperAger[pid] === 1;
        if (isSuper) flags |= SPAGHETTI_FLAG_BITS.SUPER_AGER;
        if (
          isSuper &&
          (snap.amyloidCl[pid] ?? Number.POSITIVE_INFINITY) < A_POS_CL &&
          (snap.tauSuvr[pid] ?? 0) < T_POS_SUVR
        ) {
          flags |= SPAGHETTI_FLAG_BITS.SUPER_NO_AD;
        }
        if ((pop.apoeE4[pid] ?? 0) > 0) flags |= SPAGHETTI_FLAG_BITS.APOE_E4;
        if ((pop.amyloidOnsetAge[pid] ?? Number.POSITIVE_INFINITY) < 75) {
          flags |= SPAGHETTI_FLAG_BITS.AMY_EARLY_75;
        }
        if (demAge <= 80) flags |= SPAGHETTI_FLAG_BITS.DEM_BY_80;
        const cvOn = pop.cvRiskOnsetAge[pid] ?? Number.POSITIVE_INFINITY;
        if (cvOn <= 60 && cvOn < deathAge) flags |= SPAGHETTI_FLAG_BITS.VASC_BY_60;
        sampleFlags[sIdx] = flags;
      }

      // Check Josefsson 70..85 Maintainer qualification cleanly on simulated slots
      const s70 = 70 - AGE_MIN;
      const s75 = 75 - AGE_MIN;
      const s80 = 80 - AGE_MIN;
      const s85 = 85 - AGE_MIN;
      if (slots.slotValid[s85] === 1 && 85 <= deathAge && demAge > 85) {
        const m70 = slots.episodicOut[s70] ?? Number.NaN;
        const m75 = slots.episodicOut[s75] ?? Number.NaN;
        const m80 = slots.episodicOut[s80] ?? Number.NaN;
        const m85 = slots.episodicOut[s85] ?? Number.NaN;
        if (
          Number.isFinite(m70) &&
          Number.isFinite(m75) &&
          Number.isFinite(m80) &&
          Number.isFinite(m85)
        ) {
          const slope = (-7.5 * m70 - 2.5 * m75 + 2.5 * m80 + 7.5 * m85) / 125;
          const fs = m70 + 15 * slope;
          maintScoresForCohort.push(fs);
          if (sIdx !== undefined) {
            sampleFinalScores[sIdx] = fs;
          }
        }
      }

      for (let ai = 0; ai < SPAG_N_AGES; ai++) {
        const age = SPAG_AGE_MIN + ai;
        const slot = age - AGE_MIN;
        if (slots.slotValid[slot] !== 1 || age > deathAge) break;

        aliveCount[ai] = (aliveCount[ai] ?? 0) + 1;
        for (let pIdx = 0; pIdx < nPhenos; pIdx++) {
          const pheno = PHENOTYPE_IDS[pIdx];
          const spec = phenoSpecs[pIdx];
          if (!pheno || !spec) continue;
          const val = readSlotPhenotype(slots, tiv, pheno, slot);
          if (!Number.isFinite(val)) continue;

          if (sIdx !== undefined) {
            values[sIdx * (nPhenos * SPAG_N_AGES) + pIdx * SPAG_N_AGES + ai] = val;
          }

          const cell = ai * nPhenos + pIdx;
          countCell[cell] = (countCell[cell] ?? 0) + 1;
          sumCell[cell] = (sumCell[cell] ?? 0) + val;
          sumSqCell[cell] = (sumSqCell[cell] ?? 0) + val * val;

          if (spec.log && age >= 83 && age <= 87) {
            const lv = Math.log(Math.max(1e-6, val));
            sumLogCell[pIdx] = (sumLogCell[pIdx] ?? 0) + lv;
            sumSqLogCell[pIdx] = (sumSqLogCell[pIdx] ?? 0) + lv * lv;
            countLogCell[pIdx] = (countLogCell[pIdx] ?? 0) + 1;
          }

          const mapped = spec.log ? Math.log(Math.max(1e-6, val)) : val;
          const frac = (mapped - spec.lo) / (spec.hi - spec.lo);
          const hIdx = Math.max(0, Math.min(HIST_BINS - 1, Math.floor(frac * HIST_BINS)));
          const hSlot = cell * HIST_BINS + hIdx;
          hist[hSlot] = (hist[hSlot] ?? 0) + 1;
        }
      }
    },
  );

  // Set Josefsson Maintainer & SuperAger+Maintainer bits on sampled lives
  if (maintScoresForCohort.length >= 2) {
    let mSum = 0;
    for (const v of maintScoresForCohort) mSum += v;
    const mMean = mSum / maintScoresForCohort.length;
    let mSs = 0;
    for (const v of maintScoresForCohort) mSs += (v - mMean) * (v - mMean);
    const mSd = Math.sqrt(mSs / (maintScoresForCohort.length - 1));
    const cut = mMean + world.config.p.mtSD * mSd;
    for (let s = 0; s < sampleCount; s++) {
      const fs = sampleFinalScores[s] ?? Number.NaN;
      if (Number.isFinite(fs) && fs >= cut) {
        const cur = sampleFlags[s] ?? 0;
        let next = cur | SPAGHETTI_FLAG_BITS.MAINTAINER;
        if ((cur & SPAGHETTI_FLAG_BITS.SUPER_AGER) !== 0) {
          next |= SPAGHETTI_FLAG_BITS.SUPER_MAINT;
        }
        sampleFlags[s] = next;
      }
    }
  }

  const quantilesObj: Record<string, WorldSpaghettiQuantiles> = {};
  const sdAt85Obj: Record<string, number> = {};
  const target85Ai = 85 - SPAG_AGE_MIN;

  for (let pIdx = 0; pIdx < nPhenos; pIdx++) {
    const pheno = PHENOTYPE_IDS[pIdx];
    const spec = phenoSpecs[pIdx];
    if (!pheno || !spec) continue;

    const q02: number[] = [];
    const q10: number[] = [];
    const q50: number[] = [];
    const q90: number[] = [];
    const q98: number[] = [];
    const meanArr: number[] = [];

    for (let ai = 0; ai < SPAG_N_AGES; ai++) {
      const cell = ai * nPhenos + pIdx;
      const n = countCell[cell] ?? 0;
      const sum = sumCell[cell] ?? 0;
      meanArr.push(n > 0 ? sum / n : Number.NaN);
      q02.push(histQuantile(hist, cell * HIST_BINS, n, 0.02, spec));
      q10.push(histQuantile(hist, cell * HIST_BINS, n, 0.1, spec));
      q50.push(histQuantile(hist, cell * HIST_BINS, n, 0.5, spec));
      q90.push(histQuantile(hist, cell * HIST_BINS, n, 0.9, spec));
      q98.push(histQuantile(hist, cell * HIST_BINS, n, 0.98, spec));
    }

    quantilesObj[pheno] = { q02, q10, q50, q90, q98, mean: meanArr };

    if (spec.log) {
      const nLog = countLogCell[pIdx] ?? 0;
      const sLog = sumLogCell[pIdx] ?? 0;
      const ssLog = sumSqLogCell[pIdx] ?? 0;
      const vLog = nLog >= 2 ? Math.max(1e-6, (ssLog - (sLog * sLog) / nLog) / (nLog - 1)) : 0.25;
      sdAt85Obj[pheno] = Math.sqrt(vLog);
    } else {
      let nAcc = 0;
      let sAcc = 0;
      let ssAcc = 0;
      const exactCell = target85Ai * nPhenos + pIdx;
      const n85 = countCell[exactCell] ?? 0;
      if (n85 >= 20) {
        nAcc = n85;
        sAcc = sumCell[exactCell] ?? 0;
        ssAcc = sumSqCell[exactCell] ?? 0;
      } else {
        for (let da = -2; da <= 2; da++) {
          const c = (target85Ai + da) * nPhenos + pIdx;
          nAcc += countCell[c] ?? 0;
          sAcc += sumCell[c] ?? 0;
          ssAcc += sumSqCell[c] ?? 0;
        }
      }
      const v = nAcc >= 2 ? Math.max(1e-6, (ssAcc - (sAcc * sAcc) / nAcc) / (nAcc - 1)) : 1;
      sdAt85Obj[pheno] = Math.sqrt(v);
    }
  }

  return {
    spaghetti: {
      ageMin: SPAG_AGE_MIN,
      ageMax: SPAG_AGE_MAX,
      nAges: SPAG_N_AGES,
      phenotypes: PHENOTYPE_IDS,
      aliveCount: Array.from(aliveCount),
      quantiles: quantilesObj as unknown as Readonly<Record<PhenotypeId, WorldSpaghettiQuantiles>>,
      sampleCount,
      requestedSampleSize: clampedSampleReq,
      samplePersonIds,
      sampleDeathAge,
      sampleDementiaAge,
      sampleStudyAge,
      sampleFlags,
      values,
    },
    sdAt85: sdAt85Obj as unknown as Readonly<Record<PhenotypeId, number>>,
  };
}

function executeRunWorld(
  settings: SettingsDocument,
  spaghettiSampleSize: number | undefined,
  state: WorkerSessionState,
): RunWorldPayload {
  // Always run fresh when explicitly requested by user, updating cache cleanly
  const validation = validateWorldConfig(settings.world);
  if (!validation.valid) {
    const first = validation.issues.find((i) => i.severity === "error");
    throw new Error(
      `Invalid WorldConfig: ${first?.path ?? ""} ${first?.message ?? "validation failed"}`.trim(),
    );
  }

  const t0 = performance.now();
  const world = runWorld(settings.world);
  const worldMs = performance.now() - t0;
  const scorecard = evaluateRealityChecks(world);
  const equations = describeWorldEquations(settings.world);
  const populationCurves = computeWorldPopulationCurves(world);
  const { spaghetti, sdAt85 } = computeWorldSpaghettiAndSd85(world, spaghettiSampleSize);

  state.worldConfigKey = JSON.stringify(settings.world);
  state.world = world;
  state.scorecard = scorecard;
  state.equations = equations;
  state.sdAt85 = sdAt85;
  state.cachedStages = {};
  state.aggCache.clear();

  const samplePersons = selectSamplePersons(world);
  const overview = summarizeWorldOverview(world, worldMs, scorecard.elapsedMs, samplePersons);
  const firstId = samplePersons[0]?.personId ?? 0;
  const defaultLife = buildLifePayload(world, firstId, 40, AGE_MAX, sdAt85);

  return {
    overview,
    scorecard,
    equations,
    defaultLife,
    populationCurves,
    spaghetti,
    sdAt85,
  };
}

function computeEnrollmentComparisonRows(
  world: WorldState,
  enroll: EnrollmentStageOutput,
): EnrollmentComparisonRow[] {
  const snap = world.snapshot;
  const pop = world.population;
  const mask = enroll.enrolledMask;

  interface Acc {
    n: number;
    women: number;
    age: number;
    a80: number;
    dem: number;
    mci: number;
    vasc: number;
    e4: number;
    amyPos: number;
    mem: number;
    mmse: number;
    hip: number;
    wmh: number;
    ses: number;
  }

  const mkAcc = (): Acc => ({
    n: 0,
    women: 0,
    age: 0,
    a80: 0,
    dem: 0,
    mci: 0,
    vasc: 0,
    e4: 0,
    amyPos: 0,
    mem: 0,
    mmse: 0,
    hip: 0,
    wmh: 0,
    ses: 0,
  });

  const all = mkAcc();
  const seek = mkAcc();

  const accum = (a: Acc, i: number): void => {
    a.n++;
    if (pop.sex[i] === 1) a.women++;
    const age = snap.ageAtStudyYear[i] ?? 0;
    a.age += age;
    if (age >= 80) a.a80++;
    const st = snap.clinicalStage[i] ?? 0;
    if (st === ClinicalStageCode.DEMENTIA) a.dem++;
    else if (st === ClinicalStageCode.MCI) a.mci++;
    if (snap.vascularRiskFlag[i] === 1) a.vasc++;
    if ((pop.apoeE4[i] ?? 0) > 0) a.e4++;
    if ((snap.amyloidCl[i] ?? Number.NEGATIVE_INFINITY) >= A_POS_CL) a.amyPos++;
    a.mem += snap.episodic[i] ?? 0;
    a.mmse += snap.mmse[i] ?? 0;
    a.hip += snap.hippocampusMl[i] ?? 0;
    a.wmh += snap.wmhMl[i] ?? 0;
    a.ses += pop.familySes[i] ?? 0;
  };

  for (let i = 0; i < world.count; i++) {
    if (snap.aliveAtStudyYear[i] !== 1) continue;
    accum(all, i);
    if (mask[i] === 1) accum(seek, i);
  }

  const fSigned = (delta: number, digits: number, suffix = ""): string => {
    if (!Number.isFinite(delta)) return "—";
    const abs = Math.abs(delta).toFixed(digits);
    if (Number(abs) === 0) return `0${digits > 0 ? `.${"0".repeat(digits)}` : ""}${suffix}`;
    return `${delta < 0 ? "−" : "+"}${abs}${suffix}`;
  };

  const pctRow = (
    id: string,
    label: string,
    cAll: number,
    cSeek: number,
  ): EnrollmentComparisonRow => {
    const pAll = all.n > 0 ? (100 * cAll) / all.n : 0;
    const pSeek = seek.n > 0 ? (100 * cSeek) / seek.n : 0;
    const d = pSeek - pAll;
    return {
      id,
      label,
      aliveDisplay: `${pAll.toFixed(1)}%`,
      seekersDisplay: `${pSeek.toFixed(1)}%`,
      deltaDisplay: fSigned(d, 1, " pts"),
      isChanged: Math.abs(d) >= 0.05,
    };
  };

  const meanRow = (
    id: string,
    label: string,
    sAll: number,
    sSeek: number,
    digits: number,
  ): EnrollmentComparisonRow => {
    const mAll = all.n > 0 ? sAll / all.n : Number.NaN;
    const mSeek = seek.n > 0 ? sSeek / seek.n : Number.NaN;
    const d = mSeek - mAll;
    return {
      id,
      label,
      aliveDisplay: Number.isFinite(mAll) ? mAll.toFixed(digits) : "—",
      seekersDisplay: Number.isFinite(mSeek) ? mSeek.toFixed(digits) : "—",
      deltaDisplay: fSigned(d, digits),
      isChanged: Number.isFinite(d) && Math.abs(d) >= 10 ** -digits * 0.5,
    };
  };

  const nDiff = seek.n - all.n;
  return [
    {
      id: "n",
      label: `Count (Study Year ${world.studyYear})`,
      aliveDisplay: all.n.toLocaleString("en-US"),
      seekersDisplay: seek.n.toLocaleString("en-US"),
      deltaDisplay: `${nDiff < 0 ? "−" : "+"}${Math.abs(nDiff).toLocaleString("en-US")}`,
      isChanged: nDiff !== 0,
    },
    pctRow("women", "Women", all.women, seek.women),
    meanRow("age", "Mean Age (yrs)", all.age, seek.age, 1),
    pctRow("a80", "Aged 80+", all.a80, seek.a80),
    pctRow("dem", "Dementia", all.dem, seek.dem),
    pctRow("mci", "MCI", all.mci, seek.mci),
    pctRow("vasc", "Vascular Risk", all.vasc, seek.vasc),
    pctRow("e4", "APOE ε4+", all.e4, seek.e4),
    pctRow("amyPos", "Amyloid+ (≥20 CL)", all.amyPos, seek.amyPos),
    meanRow("mem", "Episodic Memory (SD)", all.mem, seek.mem, 2),
    meanRow("mmse", "MMSE (0–30)", all.mmse, seek.mmse, 1),
    meanRow("hip", "Hippocampus (mL)", all.hip, seek.hip, 2),
    meanRow("wmh", "WMH (mL)", all.wmh, seek.wmh, 2),
    meanRow("ses", "SES (z)", all.ses, seek.ses, 2),
  ];
}

function fitSimpleLinear(
  xs: readonly number[],
  ys: readonly number[],
): {
  readonly slope: number;
  readonly intercept: number;
  readonly r: number | null;
  readonly residSd: number;
} | null {
  const n = Math.min(xs.length, ys.length);
  if (n < 3) return null;
  let sx = 0;
  let sy = 0;
  let valid = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i] ?? Number.NaN;
    const y = ys[i] ?? Number.NaN;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    sx += x;
    sy += y;
    valid++;
  }
  if (valid < 3) return null;
  const mx = sx / valid;
  const my = sy / valid;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i] ?? Number.NaN;
    const y = ys[i] ?? Number.NaN;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const dx = x - mx;
    const dy = y - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  if (sxx <= 1e-12) return null;
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  const r = syy > 1e-12 ? sxy / Math.sqrt(sxx * syy) : null;
  let sse = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i] ?? Number.NaN;
    const y = ys[i] ?? Number.NaN;
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const res = y - (intercept + slope * x);
    sse += res * res;
  }
  const residSd = valid > 2 ? Math.sqrt(sse / (valid - 2)) : 0;
  return { slope, intercept, r, residSd };
}

function computeSelectionDetails(
  world: WorldState,
  scorecard: RealityCheckScorecard,
  equations: WorldEquationsSummary,
  enroll: EnrollmentStageOutput,
  select: SelectionStageOutput,
  selConfig: SelectionStageConfig,
): {
  readonly yVar: PhenotypeId;
  readonly resilienceFit: SelectionResilienceFit | null;
  readonly misclassification: SelectionMisclassification | null;
  readonly thresholds: readonly SelectionThresholdLine[];
  readonly points: readonly SelectionPlotPoint[];
} {
  const snap = world.snapshot;
  const pop = world.population;
  const resolved = resolveSelectionCriteria(selConfig);
  const yVar = (selConfig.y ?? "mem") as PhenotypeId;

  const trueEligMask = new Uint8Array(world.count);
  let trueSelMask = select.selectedMask;
  let trueEligCount = select.eligibleCount;
  if (select.criterionBasis === "measured") {
    const worldStageOut: WorldStageOutput = {
      world,
      realityChecks: scorecard,
      equations,
      summary: summarizeWorldOutput(world, scorecard),
    };
    const fakeResults = new Map([
      [
        "world",
        {
          stageId: "world",
          seed: world.seed,
          elapsedMs: 0,
          data: worldStageOut,
          summary: worldStageOut.summary,
        },
      ],
      [
        "enrollment",
        {
          stageId: "enrollment",
          seed: world.seed,
          elapsedMs: 0,
          data: enroll,
          summary: enroll.summary,
        },
      ],
    ]);
    const fakeCtx: StageContext = {
      configs: {},
      results: fakeResults,
      has: (id) => fakeResults.has(id),
      getResult: <T>(id: string) =>
        fakeResults.get(id) as never as ReturnType<StageContext["getResult"]> & { data: T },
      getData: <T>(id: string) => fakeResults.get(id)?.data as T,
    };
    const trueCfg: SelectionStageConfig = {
      ...selConfig,
      meas: false,
      criterionBasis: "true",
    };
    const trueOut = selectionStage.execute(fakeCtx, trueCfg);
    trueEligCount = trueOut.eligibleCount;
    for (let k = 0; k < trueOut.eligibleIds.length; k++) {
      const pid = trueOut.eligibleIds[k];
      if (pid !== undefined) trueEligMask[pid] = 1;
    }
    trueSelMask = trueOut.selectedMask;
  } else {
    for (let k = 0; k < select.eligibleIds.length; k++) {
      const pid = select.eligibleIds[k];
      if (pid !== undefined) trueEligMask[pid] = 1;
    }
  }

  const measEligMask = new Uint8Array(world.count);
  for (let k = 0; k < select.eligibleIds.length; k++) {
    const pid = select.eligibleIds[k];
    if (pid !== undefined) measEligMask[pid] = 1;
  }

  let misclassification: SelectionMisclassification | null = null;
  if (select.criterionBasis === "measured") {
    let fp = 0;
    let fn = 0;
    let selWrong = 0;
    let inter = 0;
    let union = 0;
    for (let pid = 0; pid < world.count; pid++) {
      const te = trueEligMask[pid] === 1;
      const me = measEligMask[pid] === 1;
      if (me && !te) fp++;
      if (te && !me) fn++;
      if (select.selectedMask[pid] === 1 && !te) selWrong++;
      const ts = trueSelMask[pid] === 1;
      const ms = select.selectedMask[pid] === 1;
      if (ts && ms) inter++;
      if (ts || ms) union++;
    }
    misclassification = {
      trueEligibleCount: trueEligCount,
      measEligibleCount: select.eligibleCount,
      fpEligibleCount: fp,
      fnEligibleCount: fn,
      selectedWrongCount: selWrong,
      jaccardOverlapPct: union > 0 ? (100 * inter) / union : 100,
    };
  }

  const thresholds: SelectionThresholdLine[] = [];
  const critNum = (key: string, fallback: number): number => {
    const v = resolved.criteria[key];
    return typeof v === "number" && Number.isFinite(v) ? v : fallback;
  };
  if (yVar === "amy") {
    const amyCut =
      resolved.canonical === "a4" || resolved.canonical === "resist"
        ? critNum("amy", A_POS_CL)
        : resolved.canonical === "nondem" && resolved.criteria.bneg === true
          ? critNum("bAmy", 12)
          : resolved.canonical === "mci" && resolved.criteria.bpos === true
            ? critNum("bAmy", A_POS_CL)
            : A_POS_CL;
    thresholds.push({
      value: amyCut,
      label:
        resolved.canonical === "resist" ||
        (resolved.canonical === "nondem" && resolved.criteria.bneg === true)
          ? `Aβ < ${amyCut} CL`
          : `Aβ ≥ ${amyCut} CL`,
    });
  } else if (yVar === "tau") {
    const tauCut =
      resolved.canonical === "taupos"
        ? critNum("tau", T_POS_SUVR)
        : resolved.canonical === "nondem" && resolved.criteria.bneg === true
          ? critNum("bTau", 1.25)
          : T_POS_SUVR;
    thresholds.push({
      value: tauCut,
      label: `Tau ${resolved.canonical === "nondem" ? "<" : "≥"} ${tauCut.toFixed(2)} SUVR`,
    });
  } else if (yVar === "mmse") {
    if (
      resolved.canonical === "nondem" &&
      resolved.criteria.by !== "cdr" &&
      resolved.criteria.by !== "stage"
    ) {
      const mmCut = critNum("mmse", 24);
      thresholds.push({ value: mmCut, label: `MMSE ≥ ${mmCut}` });
    } else if (resolved.canonical === "mci") {
      const mmLo = critNum("mmLo", 24);
      const mmHi = critNum("mmHi", 30);
      thresholds.push({ value: mmLo, label: `MMSE ≥ ${mmLo}` });
      if (mmHi < 30) thresholds.push({ value: mmHi, label: `MMSE ≤ ${mmHi}` });
    }
  } else if (yVar === "cdr") {
    if (resolved.canonical === "mci") {
      const cdrLo = critNum("cdrLo", 0.5);
      const cdrHi = critNum("cdrHi", 2.5);
      thresholds.push(
        { value: cdrLo, label: `CDR ≥ ${cdrLo}` },
        { value: cdrHi, label: `CDR ≤ ${cdrHi}` },
      );
    } else if (resolved.canonical === "nondem" && resolved.criteria.by === "cdr") {
      const cdrCut = critNum("cdr", 2.5);
      thresholds.push({ value: cdrCut, label: `CDR ≤ ${cdrCut}` });
    } else if (resolved.canonical === "a4" || resolved.canonical === "taupos") {
      const cdrCut = critNum("cdr", 0);
      thresholds.push({ value: cdrCut, label: `CDR ≤ ${cdrCut}` });
    } else if (resolved.canonical === "dementia") {
      thresholds.push({ value: 3, label: "Dementia (CDR ≥ 3)" });
    }
  } else if (resolved.canonical === "super" && yVar === "mem") {
    const thr = critNum("thr", world.config.p.saThr);
    const saRes = classifySuperAgersNwRule(
      {
        count: world.count,
        alive: snap.aliveAtStudyYear,
        age: snap.ageAtStudyYear,
        dementia: snap.dementiaFlag,
        mem: snap.episodic,
        exe: snap.executive,
        sem: snap.semantic,
      },
      thr,
    );
    if (Number.isFinite(saRes.memThreshold)) {
      thresholds.push({ value: saRes.memThreshold, label: "SuperAger cut" });
    }
  }

  const measSnap = select.screeningMeasured;
  const directPidIndex = measSnap !== null && measSnap.personIds.length === world.count;
  const measIdxByPid = directPidIndex ? null : new Map<number, number>();
  if (measSnap && measIdxByPid) {
    for (let k = 0; k < measSnap.personIds.length; k++) {
      const pid = measSnap.personIds[k];
      if (pid !== undefined) measIdxByPid.set(pid, k);
    }
  }
  const readMeasAtPid = (arr: Float32Array | null, pid: number, fallback: number): number => {
    if (!arr) return fallback;
    const idx = directPidIndex ? pid : measIdxByPid?.get(pid);
    if (idx === undefined) return fallback;
    const v = arr[idx];
    return v !== undefined && Number.isFinite(v) ? v : fallback;
  };

  const loAge = select.ageMin;
  const hiAge = select.ageMax;
  const inWindowSeekers: number[] = [];
  const fnSeekers: number[] = [];
  const prioritizedSet = new Set<number>();

  // Unbiased strided sample across ALL selectedIds (avoids women-first quota bias)
  const selStride = Math.max(1, Math.ceil(select.selectedIds.length / 450));
  for (let k = 0; k < select.selectedIds.length && prioritizedSet.size < 450; k += selStride) {
    const pid = select.selectedIds[k];
    if (pid !== undefined) prioritizedSet.add(pid);
  }
  for (let k = 0; k < enroll.enrolledIds.length; k++) {
    const pid = enroll.enrolledIds[k] ?? -1;
    if (pid < 0) continue;
    const age = snap.ageAtStudyYear[pid] ?? 0;
    if (age < loAge || age > hiAge) continue;
    if (
      select.criterionBasis === "measured" &&
      trueEligMask[pid] === 1 &&
      measEligMask[pid] !== 1
    ) {
      fnSeekers.push(pid);
    } else if (!prioritizedSet.has(pid)) {
      inWindowSeekers.push(pid);
    }
  }
  const fnStride = Math.max(1, Math.ceil(fnSeekers.length / 250));
  for (let k = 0; k < fnSeekers.length && prioritizedSet.size < 700; k += fnStride) {
    const pid = fnSeekers[k];
    if (pid !== undefined) prioritizedSet.add(pid);
  }

  const remainingSlots = Math.max(0, 1200 - prioritizedSet.size);
  const stride = Math.max(1, Math.ceil(inWindowSeekers.length / Math.max(1, remainingSlots)));
  const plotIds: number[] = Array.from(prioritizedSet);
  for (let k = 0; k < inWindowSeekers.length && plotIds.length < 1200; k += stride) {
    const pid = inWindowSeekers[k];
    if (pid !== undefined) plotIds.push(pid);
  }

  const yTrueArr = snap.byPhenotype[yVar];
  const tauTrueArr = snap.tauSuvr;
  const yMeasArr = measSnap ? measSnap.byPhenotype[yVar] : null;
  const tauMeasArr = measSnap ? measSnap.byPhenotype.tau : null;
  const memMeasArr = measSnap ? measSnap.byPhenotype.mem : null;

  // Compute unbiased Resilience OLS fit across ALL enrolled Aβ+ seekers in the age window
  let resilienceFit: SelectionResilienceFit | null = null;
  if (resolved.canonical === "resil") {
    const resilTaus: number[] = [];
    const resilMems: number[] = [];
    const apos = resolved.criteria.apos !== false;
    for (let k = 0; k < enroll.enrolledIds.length; k++) {
      const pid = enroll.enrolledIds[k] ?? -1;
      if (pid < 0 || snap.aliveAtStudyYear[pid] !== 1 || snap.dementiaFlag[pid] === 1) continue;
      const age = snap.ageAtStudyYear[pid] ?? -1;
      if (age < loAge || age > hiAge) continue;
      if (apos && (snap.amyloidCl[pid] ?? Number.NEGATIVE_INFINITY) < A_POS_CL) continue;
      const tv = readMeasAtPid(tauMeasArr, pid, tauTrueArr[pid] ?? Number.NaN);
      const mv = readMeasAtPid(memMeasArr, pid, snap.episodic[pid] ?? Number.NaN);
      if (Number.isFinite(tv) && Number.isFinite(mv)) {
        resilTaus.push(tv);
        resilMems.push(mv);
      }
    }
    const fit = fitSimpleLinear(resilTaus, resilMems);
    if (fit) {
      const cutRaw = resolved.criteria.cut;
      const cutSd = typeof cutRaw === "number" ? cutRaw : 1;
      resilienceFit = {
        slope: fit.slope,
        intercept: fit.intercept,
        cutSd,
        residSd: fit.residSd,
      };
    }
  }

  const points: SelectionPlotPoint[] = [];
  for (const pid of plotIds) {
    const age = snap.ageAtStudyYear[pid] ?? 70;
    const yTrue = yTrueArr[pid] ?? Number.NaN;
    const yMeas = readMeasAtPid(yMeasArr, pid, yTrue);
    const tauT = tauTrueArr[pid] ?? Number.NaN;
    const tauVal = readMeasAtPid(tauMeasArr, pid, tauT);
    if (!Number.isFinite(yTrue)) continue;
    const apoeCode = pop.apoeGenotype[pid] ?? 3;
    points.push({
      personId: pid,
      age,
      tauSuvr: tauVal,
      yTrue,
      yMeas: Number.isFinite(yMeas) ? yMeas : yTrue,
      trueEligible: trueEligMask[pid] === 1,
      measEligible: measEligMask[pid] === 1,
      selected: select.selectedMask[pid] === 1,
      apoeLabel: APOE_LABELS[apoeCode] ?? "e3/e3",
      sex: pop.sex[pid] === 1 ? "female" : "male",
    });
  }

  return { yVar, resilienceFit, misclassification, thresholds, points };
}

function computeMeasurementDetails(
  world: WorldState,
  measure: MeasurementStageOutput,
  followup: FollowupStageOutput,
): {
  readonly fitSlope: number | null;
  readonly fitIntercept: number | null;
  readonly fitR: number | null;
  readonly retestR: number | null;
  readonly phenoStats: readonly MeasurementPhenoRow[];
  readonly measuredVsTruePoints: readonly MeasurementScatterPoint[];
  readonly practiceCurve: RunPipelinePayload["measurement"]["practiceCurve"];
  readonly attritionCurve: readonly AttritionCurvePoint[];
  readonly attritionMeanDropDiff: number | null;
} {
  const pop = world.population;
  const snap = world.snapshot;
  const retestSnap = measureSnapshot(world, measure.personIds, measure.config.ms, {
    stageSeed: 2,
    applyError: true,
    applyBounds: true,
    moments: measure.measured.moments,
  });

  const phenoStats: MeasurementPhenoRow[] = [];
  for (const spec of MEASUREMENT_PHENOTYPE_SPECS) {
    const k = spec.key;
    const rule = measure.config.ms[k];
    const tArr = measure.trueValues[k];
    const m1Arr = measure.measured.byPhenotype[k];
    const m2Arr = retestSnap.byPhenotype[k];
    const corrTrue = computePearsonCorrelation(tArr, m1Arr);
    const corrRetest = computePearsonCorrelation(m1Arr, m2Arr);
    const diffs = new Float64Array(tArr.length);
    for (let i = 0; i < tArr.length; i++) {
      diffs[i] = (m2Arr[i] ?? Number.NaN) - (m1Arr[i] ?? Number.NaN);
    }
    const diffStats = computeDescriptiveStats(diffs);
    const mdc95 = Number.isFinite(diffStats.sd) && diffStats.n >= 2 ? 1.96 * diffStats.sd : null;

    phenoStats.push({
      phenotype: k,
      label: spec.label,
      unit: spec.unit,
      rValid: rule.val,
      errSd: rule.err,
      retestR: corrRetest,
      rWithTrue: corrTrue,
      mdc95,
      prac1: rule.p1,
      pracCap: rule.pc,
      pracHalf: rule.ph,
    });
  }

  const focusK = measure.config.msVar;
  const tFocus = measure.trueValues[focusK];
  const mFocus = measure.measured.byPhenotype[focusK];
  const scatterStride = Math.max(1, Math.ceil(measure.personIds.length / 400));
  const measuredVsTruePoints: MeasurementScatterPoint[] = [];
  const xsFit: number[] = [];
  const ysFit: number[] = [];
  for (let i = 0; i < measure.personIds.length; i++) {
    const tv = tFocus[i] ?? Number.NaN;
    const mv = mFocus[i] ?? Number.NaN;
    if (!Number.isFinite(tv) || !Number.isFinite(mv)) continue;
    xsFit.push(tv);
    ysFit.push(mv);
    if (i % scatterStride === 0 && measuredVsTruePoints.length < 400) {
      const pid = measure.personIds[i] ?? 0;
      measuredVsTruePoints.push({
        personId: pid,
        age: snap.ageAtStudyYear[pid] ?? 70,
        sex: pop.sex[pid] === 1 ? "female" : "male",
        trueVal: tv,
        measVal: mv,
      });
    }
  }
  const focusFit = fitSimpleLinear(xsFit, ysFit);
  const focusRow = phenoStats.find((r) => r.phenotype === focusK);

  const focusSpec =
    MEASUREMENT_PHENOTYPE_SPECS.find((s) => s.key === focusK) ?? MEASUREMENT_PHENOTYPE_SPECS[0];
  const focusRule = measure.config.ms[focusK];
  const tests = [1, 2, 3, 4, 5, 6, 7, 8];
  const cadencesSpec = [
    { months: 3, label: "Every 3 months" },
    { months: 6, label: "Every 6 months" },
    { months: 12, label: "Yearly" },
    { months: 24, label: "Every 2 years" },
  ];
  const cadences: PracticeCadenceCurve[] = cadencesSpec.map(({ months, label }) => {
    const dtY = months / 12;
    const priorTimes: number[] = [];
    const gains = tests.map((tNum) => {
      const visitTime = (tNum - 1) * dtY;
      const expo = computePracticeExposure(visitTime, priorTimes, focusRule.ph);
      priorTimes.push(visitTime);
      return Math.abs(computePracticeGain(focusK, focusRule, expo));
    });
    return { months, label, gains };
  });

  const attByPerson = followup.measuredVisits.attendance.byPerson;
  const nPeople = attByPerson.length;
  const nVisits = followup.visitsPerParticipant;
  const dtYears = followup.stepMonths / 12;
  const attritionCurve: AttritionCurvePoint[] = [];
  for (let v = 0; v < nVisits; v++) {
    let aliveN = 0;
    let inStudyN = 0;
    let seenN = 0;
    for (let i = 0; i < nPeople; i++) {
      const st = attByPerson[i]?.statusCodes[v] ?? VisitAttendanceCode.DEAD;
      if (st !== VisitAttendanceCode.DEAD) aliveN++;
      if (st === VisitAttendanceCode.ATTENDED || st === VisitAttendanceCode.MISSED) inStudyN++;
      if (st === VisitAttendanceCode.ATTENDED) seenN++;
    }
    const denom = Math.max(1, nPeople);
    attritionCurve.push({
      visitIndex: v,
      years: Number((v * dtYears).toFixed(2)),
      alivePct: (100 * aliveN) / denom,
      inStudyPct: (100 * inStudyN) / denom,
      seenPct: (100 * seenN) / denom,
    });
  }

  let dropSum = 0;
  let dropN = 0;
  let keepSum = 0;
  let keepN = 0;
  for (let i = 0; i < nPeople; i++) {
    const slope = followup.trueAllAliveSlopes[i] ?? Number.NaN;
    if (!Number.isFinite(slope)) continue;
    if (attByPerson[i]?.droppedOut) {
      dropSum += slope;
      dropN++;
    } else {
      keepSum += slope;
      keepN++;
    }
  }
  const attritionMeanDropDiff = dropN >= 3 && keepN >= 3 ? dropSum / dropN - keepSum / keepN : null;

  return {
    fitSlope: focusFit?.slope ?? null,
    fitIntercept: focusFit?.intercept ?? null,
    fitR: focusFit?.r ?? null,
    retestR: focusRow?.retestR ?? null,
    phenoStats,
    measuredVsTruePoints,
    practiceCurve: {
      phenotype: focusK,
      label: focusSpec?.label ?? focusK,
      unit: focusSpec?.unit ?? "",
      cap: Math.max(focusRule.pc, focusRule.p1),
      halfLife: focusRule.ph,
      test1Gain: focusRule.p1,
      tests,
      cadences,
    },
    attritionCurve,
    attritionMeanDropDiff,
  };
}

function solveSmallLinearSystem(matrix: number[][], rhs: number[]): number[] | null {
  const n = rhs.length;
  const a = matrix.map((row, rIdx) => [...row, rhs[rIdx] ?? 0]);
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let pivotAbs = Math.abs(a[col]?.[col] ?? 0);
    for (let r = col + 1; r < n; r++) {
      const cand = Math.abs(a[r]?.[col] ?? 0);
      if (cand > pivotAbs) {
        pivotAbs = cand;
        pivotRow = r;
      }
    }
    if (pivotAbs < 1e-12) return null;
    if (pivotRow !== col) {
      const tmp = a[col];
      const swp = a[pivotRow];
      if (tmp && swp) {
        a[col] = swp;
        a[pivotRow] = tmp;
      }
    }
    const pivotRowArr = a[col];
    const pivotVal = pivotRowArr?.[col] ?? 1;
    if (!pivotRowArr) continue;
    for (let c = col; c <= n; c++) {
      pivotRowArr[c] = (pivotRowArr[c] ?? 0) / pivotVal;
    }
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const row = a[r];
      if (!row) continue;
      const factor = row[col] ?? 0;
      if (factor === 0) continue;
      for (let c = col; c <= n; c++) {
        row[c] = (row[c] ?? 0) - factor * (pivotRowArr[c] ?? 0);
      }
    }
  }
  return a.map((row) => row[n] ?? 0);
}

function residualizePreservingMean(
  values: readonly number[],
  covariates: readonly (readonly number[])[],
): number[] {
  const n = values.length;
  const out = [...values];
  const pCov = covariates.length;
  if (pCov === 0 || n <= pCov + 2) return out;

  const validIdx: number[] = [];
  let sumV = 0;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (v === undefined || !Number.isFinite(v)) continue;
    let ok = true;
    for (let c = 0; c < pCov; c++) {
      const cv = covariates[c]?.[i];
      if (cv === undefined || !Number.isFinite(cv)) {
        ok = false;
        break;
      }
    }
    if (ok) {
      validIdx.push(i);
      sumV += v;
    }
  }
  const m = validIdx.length;
  const cols = pCov + 1;
  if (m <= cols + 1) return out;
  const meanV = sumV / m;

  const ztz: number[][] = Array.from({ length: cols }, () => new Array<number>(cols).fill(0));
  const ztv = new Array<number>(cols).fill(0);
  const rowBuf = new Array<number>(cols).fill(1);
  for (const idx of validIdx) {
    rowBuf[0] = 1;
    for (let c = 0; c < pCov; c++) {
      rowBuf[c + 1] = covariates[c]?.[idx] ?? 0;
    }
    const val = values[idx] ?? 0;
    for (let i = 0; i < cols; i++) {
      const ri = rowBuf[i] ?? 0;
      ztv[i] = (ztv[i] ?? 0) + ri * val;
      const matRow = ztz[i];
      if (!matRow) continue;
      for (let j = i; j < cols; j++) {
        matRow[j] = (matRow[j] ?? 0) + ri * (rowBuf[j] ?? 0);
      }
    }
  }
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < i; j++) {
      const row = ztz[i];
      if (row) row[j] = ztz[j]?.[i] ?? 0;
    }
  }
  const beta = solveSmallLinearSystem(ztz, ztv);
  if (!beta) return out;

  for (const idx of validIdx) {
    let pred = beta[0] ?? 0;
    for (let c = 0; c < pCov; c++) {
      pred += (beta[c + 1] ?? 0) * (covariates[c]?.[idx] ?? 0);
    }
    out[idx] = meanV + ((values[idx] ?? 0) - pred);
  }
  return out;
}

function medianOfNumbers(values: readonly number[]): number | null {
  const clean = values.filter((v) => Number.isFinite(v)).toSorted((a, b) => a - b);
  if (clean.length === 0) return null;
  const mid = Math.floor(clean.length / 2);
  if (clean.length % 2 === 1) return clean[mid] ?? null;
  const a = clean[mid - 1];
  const b = clean[mid];
  return a !== undefined && b !== undefined ? (a + b) / 2 : null;
}

function buildSplitCellStat(
  label: string,
  measVals: readonly number[],
  trueVals: readonly number[],
): {
  readonly stat: AnalysisSplitGroupStat;
  readonly varMeas: number;
  readonly varTrue: number;
} {
  const mStats = computeDescriptiveStats(measVals);
  const tStats = computeDescriptiveStats(trueVals);
  const ciHalfM = mStats.n >= 2 ? (1.96 * mStats.sd) / Math.sqrt(mStats.n) : null;
  const ciHalfT = tStats.n >= 2 ? (1.96 * tStats.sd) / Math.sqrt(tStats.n) : null;
  const strideM = Math.max(1, Math.ceil(measVals.length / 60));
  const jitterMeas: number[] = [];
  for (let i = 0; i < measVals.length && jitterMeas.length < 60; i += strideM) {
    const v = measVals[i];
    if (v !== undefined && Number.isFinite(v)) jitterMeas.push(v);
  }
  const strideT = Math.max(1, Math.ceil(trueVals.length / 60));
  const jitterTrue: number[] = [];
  for (let i = 0; i < trueVals.length && jitterTrue.length < 60; i += strideT) {
    const v = trueVals[i];
    if (v !== undefined && Number.isFinite(v)) jitterTrue.push(v);
  }
  return {
    stat: {
      label,
      n: Math.max(mStats.n, tStats.n),
      meanMeas: mStats.n >= 1 ? mStats.mean : null,
      ciLoMeas: ciHalfM !== null ? mStats.mean - ciHalfM : null,
      ciHiMeas: ciHalfM !== null ? mStats.mean + ciHalfM : null,
      meanTrue: tStats.n >= 1 ? tStats.mean : null,
      ciLoTrue: ciHalfT !== null ? tStats.mean - ciHalfT : null,
      ciHiTrue: ciHalfT !== null ? tStats.mean + ciHalfT : null,
      jitterMeas,
      jitterTrue,
    },
    varMeas: mStats.n >= 2 ? mStats.sd * mStats.sd : Number.NaN,
    varTrue: tStats.n >= 2 ? tStats.sd * tStats.sd : Number.NaN,
  };
}

function twoByTwoInteractionP(
  m00: number | null,
  v00: number,
  n00: number,
  m01: number | null,
  v01: number,
  n01: number,
  m10: number | null,
  v10: number,
  n10: number,
  m11: number | null,
  v11: number,
  n11: number,
): number | null {
  if (
    m00 === null ||
    m01 === null ||
    m10 === null ||
    m11 === null ||
    n00 < 2 ||
    n01 < 2 ||
    n10 < 2 ||
    n11 < 2
  ) {
    return null;
  }
  const seSq = [v00 / n00, v01 / n01, v10 / n10, v11 / n11];
  const ns = [n00, n01, n10, n11];
  let sumSe = 0;
  let denom = 0;
  for (let i = 0; i < 4; i++) {
    const s = seSq[i] ?? 0;
    const n = ns[i] ?? 2;
    if (!Number.isFinite(s) || s < 0) return null;
    sumSe += s;
    denom += (s * s) / Math.max(1, n - 1);
  }
  if (sumSe <= 1e-18 || denom <= 1e-24) return null;
  const diff = m11 - m10 - (m01 - m00);
  const tStat = diff / Math.sqrt(sumSe);
  const df = Math.max(1, (sumSe * sumSe) / denom);
  const p = studentTTwoSidedPValue(tStat, df);
  return Number.isFinite(p) ? p : null;
}

function computeAnalysisDetails(
  world: WorldState,
  measure: MeasurementStageOutput,
  analysis: AnalysisStageOutput,
  analysisCfg: AnalysisConfig,
): {
  readonly populationFit: AnalysisLinearFit | null;
  readonly sampleTrueFit: AnalysisLinearFit | null;
  readonly sampleMeasFit: AnalysisLinearFit | null;
  readonly splitSummary: AnalysisSplitSummary;
  readonly populationTrendPoints: readonly AnalysisPopulationTrendPoint[];
  readonly scatterPoints: readonly AnalysisScatterPoint[];
} {
  const snap = world.snapshot;
  const pop = world.population;
  const totalMeas = measure.personIds.length;
  const xVar = analysis.xVar;
  const yVar = analysis.yVar;

  const xTrueAll: number[] = [];
  const yTrueAll: number[] = [];
  const xMeasAll: number[] = [];
  const yMeasAll: number[] = [];
  const ageCov: number[] = [];
  const sexCov: number[] = [];
  const tivTrueCov: number[] = [];
  const tivMeasCov: number[] = [];
  const e4Cov: number[] = [];

  for (let k = 0; k < totalMeas; k++) {
    const pid = measure.personIds[k] ?? 0;
    const age = snap.ageAtStudyYear[pid] ?? Number.NaN;
    xTrueAll.push(xVar === "age" ? age : (measure.trueValues[xVar][k] ?? Number.NaN));
    xMeasAll.push(xVar === "age" ? age : (measure.measured.byPhenotype[xVar][k] ?? Number.NaN));
    yTrueAll.push(measure.trueValues[yVar][k] ?? Number.NaN);
    yMeasAll.push(measure.measured.byPhenotype[yVar][k] ?? Number.NaN);
    ageCov.push(age);
    sexCov.push(pop.sex[pid] ?? 0);
    tivTrueCov.push(measure.trueValues.tiv[k] ?? Number.NaN);
    tivMeasCov.push(measure.measured.byPhenotype.tiv[k] ?? Number.NaN);
    e4Cov.push(pop.apoeE4[pid] ?? 0);
  }

  const trueCovs: number[][] = [];
  const measCovs: number[][] = [];
  if (analysisCfg.adjAge && xVar !== "age") {
    trueCovs.push(ageCov);
    measCovs.push(ageCov);
  }
  if (analysisCfg.adjSex) {
    trueCovs.push(sexCov);
    measCovs.push(sexCov);
  }
  if (analysisCfg.adjTiv && xVar !== "tiv" && yVar !== "tiv") {
    trueCovs.push(tivTrueCov);
    measCovs.push(tivMeasCov);
  }
  if (analysisCfg.adjE4) {
    trueCovs.push(e4Cov);
    measCovs.push(e4Cov);
  }

  const xTrueAdjAll = residualizePreservingMean(xTrueAll, trueCovs);
  const yTrueAdjAll = residualizePreservingMean(yTrueAll, trueCovs);
  const xMeasAdjAll = residualizePreservingMean(xMeasAll, measCovs);
  const yMeasAdjAll = residualizePreservingMean(yMeasAll, measCovs);

  const scatterPoints: AnalysisScatterPoint[] = [];
  const stride = Math.max(1, Math.ceil(totalMeas / 600));
  for (let k = 0; k < totalMeas && scatterPoints.length < 600; k += stride) {
    const pid = measure.personIds[k] ?? 0;
    const age = snap.ageAtStudyYear[pid] ?? 70;
    const xTrue = xTrueAll[k] ?? Number.NaN;
    const yTrue = yTrueAll[k] ?? Number.NaN;
    const xMeas = xMeasAll[k] ?? Number.NaN;
    const yMeas = yMeasAll[k] ?? Number.NaN;
    if (
      !Number.isFinite(xTrue) ||
      !Number.isFinite(yTrue) ||
      !Number.isFinite(xMeas) ||
      !Number.isFinite(yMeas)
    ) {
      continue;
    }
    const stCode = snap.clinicalStage[pid] ?? 0;
    const stage: AnalysisScatterPoint["stage"] =
      stCode === ClinicalStageCode.DEMENTIA
        ? "Dementia"
        : stCode === ClinicalStageCode.MCI
          ? "MCI"
          : "CU";
    const amyPos = (snap.amyloidCl[pid] ?? Number.NEGATIVE_INFINITY) >= A_POS_CL;
    const tauPos = (snap.tauSuvr[pid] ?? 0) >= T_POS_SUVR;
    const bioGroup: AnalysisScatterPoint["bioGroup"] = amyPos
      ? tauPos
        ? "A+T+"
        : "A+T-"
      : tauPos
        ? "A-T+"
        : "A-T-";
    scatterPoints.push({
      personId: pid,
      xTrue,
      yTrue,
      xMeas,
      yMeas,
      xTrueAdj: xTrueAdjAll[k] ?? xTrue,
      yTrueAdj: yTrueAdjAll[k] ?? yTrue,
      xMeasAdj: xMeasAdjAll[k] ?? xMeas,
      yMeasAdj: yMeasAdjAll[k] ?? yMeas,
      age,
      sex: pop.sex[pid] === 1 ? "female" : "male",
      apoeE4: pop.apoeE4[pid] ?? 0,
      ses: pop.familySes[pid] ?? 0,
      tiv: measure.trueValues.tiv[k] ?? snap.tivMl[pid] ?? 1400,
      mem: measure.trueValues.mem[k] ?? snap.episodic[pid] ?? 0,
      stage,
      bioGroup,
    });
  }

  // Age-matched 1-year population truth mean curve
  const [ageLo, ageHi] = analysis.ageRangeMatched;
  const ageBinsSum = new Map<number, { sum: number; n: number }>();
  const ySnapArr = snap.byPhenotype[yVar];
  for (let i = 0; i < world.count; i++) {
    if (snap.aliveAtStudyYear[i] !== 1) continue;
    const age = snap.ageAtStudyYear[i] ?? -1;
    if (age < ageLo || age > ageHi) continue;
    const yv = ySnapArr[i] ?? Number.NaN;
    if (!Number.isFinite(yv)) continue;
    const bin = Math.round(age);
    const entry = ageBinsSum.get(bin);
    if (entry) {
      entry.sum += yv;
      entry.n++;
    } else {
      ageBinsSum.set(bin, { sum: yv, n: 1 });
    }
  }
  const populationTrendPoints: AnalysisPopulationTrendPoint[] = [...ageBinsSum.entries()]
    .toSorted((a, b) => a[0] - b[0])
    .filter(([, entry]) => entry.n >= 3)
    .map(([age, entry]) => ({ age, meanY: entry.sum / entry.n }));

  // 2x2 split bar summary
  const color = analysisCfg.color as AnalysisColorMode;
  const bandA = analysisCfg.gA;
  const bandB = analysisCfg.gB;
  const medAge = medianOfNumbers(ageCov);
  const splitAge = medAge !== null ? Math.round(medAge) : Math.round((ageLo + ageHi) * 0.5);
  const ageBounds: readonly [
    { label: string; lo: number; hi: number },
    { label: string; lo: number; hi: number },
  ] =
    bandA && bandB
      ? [
          { label: `${bandA[0]}–${bandA[1]}y`, lo: bandA[0], hi: bandA[1] },
          { label: `${bandB[0]}–${bandB[1]}y`, lo: bandB[0], hi: bandB[1] },
        ]
      : [
          { label: `< ${splitAge}y`, lo: AGE_MIN, hi: splitAge - 0.001 },
          { label: `${splitAge}+y`, lo: splitAge, hi: AGE_MAX },
        ];

  let splitByLabel = "APOE ε4";
  let thresholdLabel = "ε4− vs ε4+";
  let lowLabel = "Low";
  let highLabel = "High";
  const featureVals: number[] = [];
  if (color === "ses") {
    splitByLabel = "SES";
    lowLabel = "Low SES";
    highLabel = "High SES";
    for (let k = 0; k < totalMeas; k++)
      featureVals.push(pop.familySes[measure.personIds[k] ?? 0] ?? 0);
  } else if (color === "mem") {
    splitByLabel = "Episodic Memory";
    lowLabel = "Low Mem";
    highLabel = "High Mem";
    for (let k = 0; k < totalMeas; k++)
      featureVals.push(measure.measured.byPhenotype.mem[k] ?? Number.NaN);
  } else if (color === "none" || color === "age") {
    splitByLabel = xVar === "age" ? "Hippocampus" : xVar.toUpperCase();
    lowLabel = `Low ${splitByLabel}`;
    highLabel = `High ${splitByLabel}`;
    for (let k = 0; k < totalMeas; k++) {
      featureVals.push(
        xVar === "age"
          ? (measure.measured.byPhenotype.hip[k] ?? Number.NaN)
          : (measure.measured.byPhenotype[xVar][k] ?? Number.NaN),
      );
    }
  }
  const featureMed = medianOfNumbers(featureVals) ?? 0;
  if (color === "ses" || color === "mem" || color === "none" || color === "age") {
    thresholdLabel = `Median split (${featureMed.toFixed(2)})`;
  } else if (color === "sex") {
    splitByLabel = "Sex";
    lowLabel = "Female";
    highLabel = "Male";
    thresholdLabel = "Female vs Male";
  } else if (color === "bio") {
    splitByLabel = "Amyloid";
    lowLabel = "Aβ−";
    highLabel = "Aβ+";
    thresholdLabel = `Aβ < ${A_POS_CL} CL vs ≥ ${A_POS_CL} CL`;
  } else if (color === "dem") {
    splitByLabel = "Clinical Stage";
    lowLabel = "CU";
    highLabel = "MCI / Dem";
    thresholdLabel = "Cognitively Unimpaired vs Impaired";
  } else {
    splitByLabel = "APOE ε4";
    lowLabel = "ε4−";
    highLabel = "ε4+";
    thresholdLabel = "0 vs 1+ APOE ε4 alleles";
  }

  const isHighGroup = (k: number): boolean => {
    const pid = measure.personIds[k] ?? 0;
    if (color === "sex") return (pop.sex[pid] ?? 0) === 0;
    if (color === "bio") return (snap.amyloidCl[pid] ?? Number.NEGATIVE_INFINITY) >= A_POS_CL;
    if (color === "dem") return (snap.clinicalStage[pid] ?? 0) > 0;
    if (color === "e4") return (pop.apoeE4[pid] ?? 0) > 0;
    return (featureVals[k] ?? 0) >= featureMed;
  };

  const cellMeas: [number[], number[], number[], number[]] = [[], [], [], []];
  const cellTrue: [number[], number[], number[], number[]] = [[], [], [], []];
  for (let k = 0; k < totalMeas; k++) {
    const age = ageCov[k] ?? Number.NaN;
    const ym = yMeasAll[k] ?? Number.NaN;
    const yt = yTrueAll[k] ?? Number.NaN;
    if (!Number.isFinite(age)) continue;
    let bIdx = -1;
    if (age >= ageBounds[0].lo && age <= ageBounds[0].hi) bIdx = 0;
    else if (age >= ageBounds[1].lo && age <= ageBounds[1].hi) bIdx = 1;
    if (bIdx < 0) continue;
    const gIdx = isHighGroup(k) ? 1 : 0;
    const cIdx = bIdx * 2 + gIdx;
    if (Number.isFinite(ym)) cellMeas[cIdx]?.push(ym);
    if (Number.isFinite(yt)) cellTrue[cIdx]?.push(yt);
  }

  const bandTruthMean = (lo: number, hi: number): number | null => {
    let s = 0;
    let c = 0;
    for (let i = 0; i < world.count; i++) {
      if (snap.aliveAtStudyYear[i] !== 1) continue;
      const a = snap.ageAtStudyYear[i] ?? -1;
      if (a < lo || a > hi) continue;
      const yv = ySnapArr[i] ?? Number.NaN;
      if (!Number.isFinite(yv)) continue;
      s += yv;
      c++;
    }
    return c >= 1 ? s / c : null;
  };

  const c00 = buildSplitCellStat(lowLabel, cellMeas[0], cellTrue[0]);
  const c01 = buildSplitCellStat(highLabel, cellMeas[1], cellTrue[1]);
  const c10 = buildSplitCellStat(lowLabel, cellMeas[2], cellTrue[2]);
  const c11 = buildSplitCellStat(highLabel, cellMeas[3], cellTrue[3]);

  const g0: AnalysisSplitBarGroup = {
    ageLabel: ageBounds[0].label,
    low: c00.stat,
    high: c01.stat,
    meanAllAliveTrue: bandTruthMean(ageBounds[0].lo, ageBounds[0].hi),
  };
  const g1: AnalysisSplitBarGroup = {
    ageLabel: ageBounds[1].label,
    low: c10.stat,
    high: c11.stat,
    meanAllAliveTrue: bandTruthMean(ageBounds[1].lo, ageBounds[1].hi),
  };

  const interactionPMeas = twoByTwoInteractionP(
    c00.stat.meanMeas,
    c00.varMeas,
    cellMeas[0].length,
    c01.stat.meanMeas,
    c01.varMeas,
    cellMeas[1].length,
    c10.stat.meanMeas,
    c10.varMeas,
    cellMeas[2].length,
    c11.stat.meanMeas,
    c11.varMeas,
    cellMeas[3].length,
  );
  const interactionPTrue = twoByTwoInteractionP(
    c00.stat.meanTrue,
    c00.varTrue,
    cellTrue[0].length,
    c01.stat.meanTrue,
    c01.varTrue,
    cellTrue[1].length,
    c10.stat.meanTrue,
    c10.varTrue,
    cellTrue[2].length,
    c11.stat.meanTrue,
    c11.varTrue,
    cellTrue[3].length,
  );

  const hasSplitData = c00.stat.n > 0 || c01.stat.n > 0 || c10.stat.n > 0 || c11.stat.n > 0;

  const toFit = (s: AnalysisStageOutput["trueSample"]): AnalysisLinearFit | null =>
    s.slope !== null && s.intercept !== null
      ? { slope: s.slope, intercept: s.intercept, n: s.n, r: s.r }
      : null;

  return {
    populationFit: toFit(analysis.truePopulation),
    sampleTrueFit: toFit(analysis.trueSample),
    sampleMeasFit: toFit(analysis.measuredSample),
    splitSummary: {
      enabled: hasSplitData,
      splitByLabel,
      thresholdLabel,
      interactionPMeas,
      interactionPTrue,
      groups: hasSplitData ? [g0, g1] : null,
    },
    populationTrendPoints,
    scatterPoints,
  };
}

function computeFollowupDetails(
  world: WorldState,
  followup: FollowupStageOutput,
  analysis: AnalysisStageOutput,
  analysisCfg: AnalysisConfig,
): {
  readonly crossSectionalAgeSlope: number | null;
  readonly slopeVsPredictorFitMeas: AnalysisLinearFit | null;
  readonly slopeVsPredictorFitTrue: AnalysisLinearFit | null;
  readonly courses: readonly FollowupCourseTrace[];
  readonly ageBandCurves: readonly FollowupAgeBandCurve[];
  readonly visitAttendanceMatrix: readonly FollowupVisitAttendancePct[];
} {
  const snap = world.snapshot;
  const outcome = followup.outcome;
  const predictorVar = analysisCfg.lx;
  const nPeople = followup.trueCohort.count;
  const nVisits = followup.visitsPerParticipant;
  const dtYears = followup.stepMonths / 12;

  const courses: FollowupCourseTrace[] = [];
  const stride = Math.max(1, Math.ceil(nPeople / 300));

  const bandMap = new Map<
    number,
    {
      nPeople: number;
      ageSums: number[];
      ageCounts: number[];
      measAcc: number[][];
      trueAttAcc: number[][];
      trueAllAcc: number[][];
    }
  >();

  const visitSeen = new Int32Array(nVisits);
  const visitMissed = new Int32Array(nVisits);
  const visitDropped = new Int32Array(nVisits);
  const visitDead = new Int32Array(nVisits);
  const visitAlive = new Int32Array(nVisits);

  const predForMeas: number[] = [];
  const slopeMeasForFit: number[] = [];
  const predForTrue: number[] = [];
  const slopeTrueForFit: number[] = [];

  for (let idx = 0; idx < nPeople; idx++) {
    const pid = followup.trueCohort.personIds[idx] ?? 0;
    const traj = followup.trueCohort.trajectories[idx];
    const meas = followup.measuredVisits.byPerson[idx];
    const att = followup.measuredVisits.attendance.byPerson[idx];
    if (!traj || !meas || !att) continue;

    const entryAge = traj.ages[0] ?? 70;
    const bandStart = Math.floor(entryAge / 5) * 5;
    let band = bandMap.get(bandStart);
    if (!band) {
      band = {
        nPeople: 0,
        ageSums: new Array<number>(nVisits).fill(0),
        ageCounts: new Array<number>(nVisits).fill(0),
        measAcc: Array.from({ length: nVisits }, () => []),
        trueAttAcc: Array.from({ length: nVisits }, () => []),
        trueAllAcc: Array.from({ length: nVisits }, () => []),
      };
      bandMap.set(bandStart, band);
    }
    band.nPeople++;

    const trueArr = traj.byPhenotype[outcome];
    const measArr = meas.byPhenotype[outcome];
    for (let v = 0; v < nVisits; v++) {
      const status = att.statusCodes[v] ?? VisitAttendanceCode.DEAD;
      const alive = traj.alive[v] === 1;
      const tv = trueArr[v] ?? Number.NaN;
      const mv = measArr[v] ?? Number.NaN;
      const ageAtV = traj.ages[v] ?? entryAge + v * dtYears;
      band.ageSums[v] = (band.ageSums[v] ?? 0) + ageAtV;
      band.ageCounts[v] = (band.ageCounts[v] ?? 0) + 1;

      if (alive) {
        visitAlive[v] = (visitAlive[v] ?? 0) + 1;
        if (Number.isFinite(tv)) band.trueAllAcc[v]?.push(tv);
      }
      if (status === VisitAttendanceCode.ATTENDED) {
        visitSeen[v] = (visitSeen[v] ?? 0) + 1;
        if (Number.isFinite(mv)) band.measAcc[v]?.push(mv);
        if (Number.isFinite(tv)) band.trueAttAcc[v]?.push(tv);
      } else if (status === VisitAttendanceCode.MISSED) {
        visitMissed[v] = (visitMissed[v] ?? 0) + 1;
      } else if (status === VisitAttendanceCode.DROPPED) {
        visitDropped[v] = (visitDropped[v] ?? 0) + 1;
      } else {
        visitDead[v] = (visitDead[v] ?? 0) + 1;
      }
    }

    const entryPred =
      predictorVar === "age" ? entryAge : (snap.byPhenotype[predictorVar][pid] ?? Number.NaN);
    const sm = followup.measuredSlopes[idx] ?? Number.NaN;
    const st = followup.trueAttendedSlopes[idx] ?? Number.NaN;
    const sta = followup.trueAllAliveSlopes[idx] ?? Number.NaN;
    if (Number.isFinite(entryPred) && Number.isFinite(sm)) {
      predForMeas.push(entryPred);
      slopeMeasForFit.push(sm);
    }
    if (Number.isFinite(entryPred) && Number.isFinite(st)) {
      predForTrue.push(entryPred);
      slopeTrueForFit.push(st);
    }

    if (idx % stride === 0 && courses.length < 300) {
      const ages: number[] = [];
      const years: number[] = [];
      const measVals: (number | null)[] = [];
      const trueVals: (number | null)[] = [];
      const attended: boolean[] = [];
      for (let v = 0; v < nVisits; v++) {
        const ageV = traj.ages[v] ?? entryAge + v * dtYears;
        const stCode = att.statusCodes[v] ?? VisitAttendanceCode.DEAD;
        const isAtt = stCode === VisitAttendanceCode.ATTENDED;
        const tv = traj.alive[v] === 1 ? (trueArr[v] ?? Number.NaN) : Number.NaN;
        const mv = isAtt ? (measArr[v] ?? Number.NaN) : Number.NaN;
        ages.push(ageV);
        years.push(Number((v * dtYears).toFixed(3)));
        measVals.push(Number.isFinite(mv) ? mv : null);
        trueVals.push(Number.isFinite(tv) ? tv : null);
        attended.push(isAtt);
      }
      courses.push({
        personId: pid,
        entryAge,
        ageBandLabel: `${bandStart}-${bandStart + 4}`,
        ages,
        years,
        measVals,
        trueVals,
        attended,
        slopeMeas: Number.isFinite(sm) ? sm : null,
        slopeTrue: Number.isFinite(st) ? st : null,
        slopeTrueAll: Number.isFinite(sta) ? sta : null,
        entryPredictor: Number.isFinite(entryPred) ? entryPred : null,
        dropped: att.droppedOut,
        died: nVisits > 0 && traj.alive[nVisits - 1] === 0,
      });
    }
  }

  const ageBandCurves: FollowupAgeBandCurve[] = [...bandMap.entries()]
    .toSorted((a, b) => a[0] - b[0])
    .filter(([, b]) => b.nPeople >= 2)
    .map(([bandStart, b]) => ({
      label: `${bandStart}–${bandStart + 4}`,
      minAge: bandStart,
      maxAge: bandStart + 4,
      nPeople: b.nPeople,
      points: Array.from({ length: nVisits }, (_, v) => {
        const mS = computeDescriptiveStats(b.measAcc[v] ?? []);
        const taS = computeDescriptiveStats(b.trueAttAcc[v] ?? []);
        const allS = computeDescriptiveStats(b.trueAllAcc[v] ?? []);
        const cnt = b.ageCounts[v] ?? 1;
        return {
          visitIndex: v,
          yearsFromEntry: Number((v * dtYears).toFixed(3)),
          meanAge: (b.ageSums[v] ?? 0) / Math.max(1, cnt),
          meanMeas: mS.n >= 1 ? mS.mean : null,
          meanTrueAttended: taS.n >= 1 ? taS.mean : null,
          meanTrueAllAlive: allS.n >= 1 ? allS.mean : null,
        };
      }),
    }));

  const denom = Math.max(1, nPeople);
  const visitAttendanceMatrix: FollowupVisitAttendancePct[] = Array.from(
    { length: nVisits },
    (_, v) => {
      const seenCount = visitSeen[v] ?? 0;
      const aliveCount = visitAlive[v] ?? 0;
      const droppedCount = visitDropped[v] ?? 0;
      const missedCount = visitMissed[v] ?? 0;
      const deadCount = visitDead[v] ?? 0;
      return {
        visitIndex: v,
        yearsFromEntry: Number((v * dtYears).toFixed(3)),
        scheduledCount: nPeople,
        seenCount,
        aliveCount,
        seenPct: (100 * seenCount) / denom,
        alivePct: (100 * aliveCount) / denom,
        leftStudyPct: (100 * droppedCount) / denom,
        missedPct: (100 * missedCount) / denom,
        deadPct: (100 * deadCount) / denom,
      };
    },
  );

  // Cross-sectional population age slope across matched cohort age range for comparison
  const [ageLo, ageHi] = analysis.ageRangeMatched;
  const popAges: number[] = [];
  const popYs: number[] = [];
  const snapYArr = snap.byPhenotype[outcome];
  for (let i = 0; i < world.count; i++) {
    if (snap.aliveAtStudyYear[i] !== 1) continue;
    const a = snap.ageAtStudyYear[i] ?? -1;
    if (a < ageLo || a > ageHi) continue;
    const yv = snapYArr[i] ?? Number.NaN;
    if (!Number.isFinite(yv)) continue;
    popAges.push(a);
    popYs.push(yv);
  }
  const csFit = fitSimpleLinear(popAges, popYs);
  const measFit = fitSimpleLinear(predForMeas, slopeMeasForFit);
  const trueFit = fitSimpleLinear(predForTrue, slopeTrueForFit);

  return {
    crossSectionalAgeSlope: csFit?.slope ?? null,
    slopeVsPredictorFitMeas: measFit
      ? {
          slope: measFit.slope,
          intercept: measFit.intercept,
          n: predForMeas.length,
          r: measFit.r,
        }
      : null,
    slopeVsPredictorFitTrue: trueFit
      ? {
          slope: trueFit.slope,
          intercept: trueFit.intercept,
          n: predForTrue.length,
          r: trueFit.r,
        }
      : null,
    courses,
    ageBandCurves,
    visitAttendanceMatrix,
  };
}

function buildInterventionArmStat(
  totalN: number,
  slopes: readonly number[],
  finalDeltas: readonly number[],
  seenAtFinalCount: number,
): InterventionArmStat {
  const sStats = computeDescriptiveStats(slopes);
  const fStats = computeDescriptiveStats(finalDeltas);
  const ciHalfS = sStats.n >= 2 ? (1.96 * sStats.sd) / Math.sqrt(sStats.n) : null;
  const ciHalfF = fStats.n >= 2 ? (1.96 * fStats.sd) / Math.sqrt(fStats.n) : null;
  const stride = Math.max(1, Math.ceil(slopes.length / 80));
  const jitterSlopes: number[] = [];
  for (let i = 0; i < slopes.length && jitterSlopes.length < 80; i += stride) {
    const v = slopes[i];
    if (v !== undefined && Number.isFinite(v)) jitterSlopes.push(v);
  }
  return {
    n: totalN,
    nWithSlope: sStats.n,
    meanSlope: sStats.n >= 1 ? sStats.mean : null,
    ciLo: ciHalfS !== null ? sStats.mean - ciHalfS : null,
    ciHi: ciHalfS !== null ? sStats.mean + ciHalfS : null,
    sdSlope: sStats.n >= 2 ? sStats.sd : null,
    finalMeanDelta: fStats.n >= 1 ? fStats.mean : null,
    finalCiLo: ciHalfF !== null ? fStats.mean - ciHalfF : null,
    finalCiHi: ciHalfF !== null ? fStats.mean + ciHalfF : null,
    seenAtFinalCount,
    seenAtFinalPct: totalN > 0 ? (100 * seenAtFinalCount) / totalN : 0,
    jitterSlopes,
  };
}

function computeInterventionDetails(interv: InterventionStageOutput): {
  readonly courses: readonly InterventionCourseTrace[];
  readonly armStats: RunPipelinePayload["intervention"]["armStats"];
  readonly perVisitAttendance: readonly InterventionVisitAttendanceRow[];
  readonly treatmentEffect: InterventionTreatmentEffect;
  readonly plainEnglishSummary: string;
} {
  const outcome = interv.outcome;
  const nTotal = interv.totalParticipants;
  const nVisits = interv.visitOffsets.length;
  const lastV = Math.max(0, nVisits - 1);

  const trObsSlopes: number[] = [];
  const ctObsSlopes: number[] = [];
  const trTrueSlopes: number[] = [];
  const ctTrueSlopes: number[] = [];
  const cfTrueSlopes: number[] = [];

  const trObsFinalDeltas: number[] = [];
  const ctObsFinalDeltas: number[] = [];
  const trTrueFinalDeltas: number[] = [];
  const ctTrueFinalDeltas: number[] = [];
  const cfTrueFinalDeltas: number[] = [];

  const trSeenV = new Int32Array(nVisits);
  const trDropV = new Int32Array(nVisits);
  const ctSeenV = new Int32Array(nVisits);
  const ctDropV = new Int32Array(nVisits);

  const courses: InterventionCourseTrace[] = [];
  const trStride = Math.max(1, Math.ceil(Math.max(1, interv.treatedCount) / 150));
  const ctStride = Math.max(1, Math.ceil(Math.max(1, interv.controlCount) / 150));
  let treatedIdx = 0;
  let controlIdx = 0;

  for (let idx = 0; idx < nTotal; idx++) {
    const pRec = interv.participants[idx];
    const cfTraj = interv.untreatedCohort.trajectories[idx];
    const cfMeas = interv.untreatedMeasured.byPerson[idx];
    if (!pRec || !cfTraj || !cfMeas) continue;

    if (interv.treatedMask[idx] === 1) {
      const myTrIdx = treatedIdx++;
      const trTraj = interv.treatedCohort.trajectories[myTrIdx];
      const trMeas = interv.treatedMeasured.byPerson[myTrIdx];
      if (!trTraj || !trMeas) continue;

      if (Number.isFinite(pRec.observedSlope)) trObsSlopes.push(pRec.observedSlope);
      if (Number.isFinite(pRec.trueSlope)) trTrueSlopes.push(pRec.trueSlope);
      if (Number.isFinite(pRec.counterfactualTrueSlope)) {
        cfTrueSlopes.push(pRec.counterfactualTrueSlope);
      }

      const trMeasArr = trMeas.byPhenotype[outcome];
      const trTrueArr = trTraj.byPhenotype[outcome];
      const cfMeasArr = cfMeas.byPhenotype[outcome];
      const cfTrueArr = cfTraj.byPhenotype[outcome];
      const baseObs = trMeasArr[0] ?? Number.NaN;
      const baseTrue = trTrueArr[0] ?? Number.NaN;
      const baseCfObs = cfMeasArr[0] ?? Number.NaN;
      const baseCfTrue = cfTrueArr[0] ?? Number.NaN;

      for (let v = 0; v < nVisits; v++) {
        const st = trMeas.statusCodes[v] ?? VisitAttendanceCode.DEAD;
        if (st === VisitAttendanceCode.ATTENDED) {
          trSeenV[v] = (trSeenV[v] ?? 0) + 1;
        } else if (st === VisitAttendanceCode.DROPPED) {
          trDropV[v] = (trDropV[v] ?? 0) + 1;
        }
      }
      if (nVisits > 0) {
        const stLast = trMeas.statusCodes[lastV] ?? VisitAttendanceCode.DEAD;
        const mLast = trMeasArr[lastV] ?? Number.NaN;
        const tLast = trTrueArr[lastV] ?? Number.NaN;
        const cLast = cfTrueArr[lastV] ?? Number.NaN;
        if (
          stLast === VisitAttendanceCode.ATTENDED &&
          Number.isFinite(mLast) &&
          Number.isFinite(baseObs)
        ) {
          trObsFinalDeltas.push(mLast - baseObs);
        }
        if (trTraj.alive[lastV] === 1 && Number.isFinite(tLast) && Number.isFinite(baseTrue)) {
          trTrueFinalDeltas.push(tLast - baseTrue);
        }
        if (cfTraj.alive[lastV] === 1 && Number.isFinite(cLast) && Number.isFinite(baseCfTrue)) {
          cfTrueFinalDeltas.push(cLast - baseCfTrue);
        }
      }

      if (myTrIdx % trStride === 0 && courses.filter((c) => c.arm === "treated").length < 150) {
        const years: number[] = [];
        const obsDeltas: (number | null)[] = [];
        const trueDeltas: (number | null)[] = [];
        const cfObsDeltas: (number | null)[] = [];
        const cfTrueDeltas: (number | null)[] = [];
        const attended: boolean[] = [];
        for (let v = 0; v < nVisits; v++) {
          years.push(Number((interv.visitOffsets[v] ?? v).toFixed(3)));
          const st = trMeas.statusCodes[v] ?? VisitAttendanceCode.DEAD;
          const isAtt = st === VisitAttendanceCode.ATTENDED;
          attended.push(isAtt);
          const mv = trMeasArr[v] ?? Number.NaN;
          const tv = trTraj.alive[v] === 1 ? (trTrueArr[v] ?? Number.NaN) : Number.NaN;
          const cmv =
            cfMeas.statusCodes[v] === VisitAttendanceCode.ATTENDED
              ? (cfMeasArr[v] ?? Number.NaN)
              : Number.NaN;
          const ctv = cfTraj.alive[v] === 1 ? (cfTrueArr[v] ?? Number.NaN) : Number.NaN;
          obsDeltas.push(
            isAtt && Number.isFinite(mv) && Number.isFinite(baseObs) ? mv - baseObs : null,
          );
          trueDeltas.push(Number.isFinite(tv) && Number.isFinite(baseTrue) ? tv - baseTrue : null);
          cfObsDeltas.push(
            Number.isFinite(cmv) && Number.isFinite(baseCfObs) ? cmv - baseCfObs : null,
          );
          cfTrueDeltas.push(
            Number.isFinite(ctv) && Number.isFinite(baseCfTrue) ? ctv - baseCfTrue : null,
          );
        }
        courses.push({
          personId: pRec.personId,
          arm: "treated",
          entryAge: trTraj.ages[0] ?? 70,
          years,
          obsDeltas,
          trueDeltas,
          cfObsDeltas,
          cfTrueDeltas,
          attended,
          slopeObs: Number.isFinite(pRec.observedSlope) ? pRec.observedSlope : null,
          slopeTrue: Number.isFinite(pRec.trueSlope) ? pRec.trueSlope : null,
          cfSlopeObs: Number.isFinite(pRec.counterfactualObservedSlope)
            ? pRec.counterfactualObservedSlope
            : null,
          cfSlopeTrue: Number.isFinite(pRec.counterfactualTrueSlope)
            ? pRec.counterfactualTrueSlope
            : null,
        });
      }
    } else {
      const myCtIdx = controlIdx++;
      if (Number.isFinite(pRec.observedSlope)) ctObsSlopes.push(pRec.observedSlope);
      if (Number.isFinite(pRec.trueSlope)) ctTrueSlopes.push(pRec.trueSlope);

      const cfMeasArr = cfMeas.byPhenotype[outcome];
      const cfTrueArr = cfTraj.byPhenotype[outcome];
      const baseObs = cfMeasArr[0] ?? Number.NaN;
      const baseTrue = cfTrueArr[0] ?? Number.NaN;

      for (let v = 0; v < nVisits; v++) {
        const st = cfMeas.statusCodes[v] ?? VisitAttendanceCode.DEAD;
        if (st === VisitAttendanceCode.ATTENDED) {
          ctSeenV[v] = (ctSeenV[v] ?? 0) + 1;
        } else if (st === VisitAttendanceCode.DROPPED) {
          ctDropV[v] = (ctDropV[v] ?? 0) + 1;
        }
      }
      if (nVisits > 0) {
        const stLast = cfMeas.statusCodes[lastV] ?? VisitAttendanceCode.DEAD;
        const mLast = cfMeasArr[lastV] ?? Number.NaN;
        const tLast = cfTrueArr[lastV] ?? Number.NaN;
        if (
          stLast === VisitAttendanceCode.ATTENDED &&
          Number.isFinite(mLast) &&
          Number.isFinite(baseObs)
        ) {
          ctObsFinalDeltas.push(mLast - baseObs);
        }
        if (cfTraj.alive[lastV] === 1 && Number.isFinite(tLast) && Number.isFinite(baseTrue)) {
          ctTrueFinalDeltas.push(tLast - baseTrue);
        }
      }

      if (myCtIdx % ctStride === 0 && courses.filter((c) => c.arm === "control").length < 150) {
        const years: number[] = [];
        const obsDeltas: (number | null)[] = [];
        const trueDeltas: (number | null)[] = [];
        const attended: boolean[] = [];
        for (let v = 0; v < nVisits; v++) {
          years.push(Number((interv.visitOffsets[v] ?? v).toFixed(3)));
          const st = cfMeas.statusCodes[v] ?? VisitAttendanceCode.DEAD;
          const isAtt = st === VisitAttendanceCode.ATTENDED;
          attended.push(isAtt);
          const mv = cfMeasArr[v] ?? Number.NaN;
          const tv = cfTraj.alive[v] === 1 ? (cfTrueArr[v] ?? Number.NaN) : Number.NaN;
          obsDeltas.push(
            isAtt && Number.isFinite(mv) && Number.isFinite(baseObs) ? mv - baseObs : null,
          );
          trueDeltas.push(Number.isFinite(tv) && Number.isFinite(baseTrue) ? tv - baseTrue : null);
        }
        courses.push({
          personId: pRec.personId,
          arm: "control",
          entryAge: cfTraj.ages[0] ?? 70,
          years,
          obsDeltas,
          trueDeltas,
          cfObsDeltas: obsDeltas,
          cfTrueDeltas: trueDeltas,
          attended,
          slopeObs: Number.isFinite(pRec.observedSlope) ? pRec.observedSlope : null,
          slopeTrue: Number.isFinite(pRec.trueSlope) ? pRec.trueSlope : null,
          cfSlopeObs: Number.isFinite(pRec.observedSlope) ? pRec.observedSlope : null,
          cfSlopeTrue: Number.isFinite(pRec.trueSlope) ? pRec.trueSlope : null,
        });
      }
    }
  }

  const trSeenFinal = trSeenV[lastV] ?? 0;
  const ctSeenFinal = ctSeenV[lastV] ?? 0;
  const armStats = {
    treatedObs: buildInterventionArmStat(
      interv.treatedCount,
      trObsSlopes,
      trObsFinalDeltas,
      trSeenFinal,
    ),
    controlObs: buildInterventionArmStat(
      interv.controlCount,
      ctObsSlopes,
      ctObsFinalDeltas,
      ctSeenFinal,
    ),
    treatedTrue: buildInterventionArmStat(
      interv.treatedCount,
      trTrueSlopes,
      trTrueFinalDeltas,
      interv.treatedCount,
    ),
    controlTrue: buildInterventionArmStat(
      interv.controlCount,
      ctTrueSlopes,
      ctTrueFinalDeltas,
      interv.controlCount,
    ),
    counterfactualTrue: buildInterventionArmStat(
      interv.treatedCount,
      cfTrueSlopes,
      cfTrueFinalDeltas,
      interv.treatedCount,
    ),
  };

  const trDen = Math.max(1, interv.treatedCount);
  const ctDen = Math.max(1, interv.controlCount);
  const perVisitAttendance: InterventionVisitAttendanceRow[] = Array.from(
    { length: nVisits },
    (_, v) => ({
      visitIndex: v,
      yearsFromEntry: Number((interv.visitOffsets[v] ?? v).toFixed(3)),
      treatedSeen: trSeenV[v] ?? 0,
      treatedSeenPct: (100 * (trSeenV[v] ?? 0)) / trDen,
      treatedDroppedPct: (100 * (trDropV[v] ?? 0)) / trDen,
      controlSeen: ctSeenV[v] ?? 0,
      controlSeenPct: (100 * (ctSeenV[v] ?? 0)) / ctDen,
      controlDroppedPct: (100 * (ctDropV[v] ?? 0)) / ctDen,
    }),
  );

  const wt = interv.welchTest;
  const wCiHalf = wt.valid && Number.isFinite(wt.seDiff) ? 1.96 * wt.seDiff : null;
  const cfTrue = interv.counterfactualEffect.truePairedTest;
  const cfCiHalf = cfTrue.valid && Number.isFinite(cfTrue.seDiff) ? 1.96 * cfTrue.seDiff : null;
  const treatmentEffect: InterventionTreatmentEffect = {
    welchDiff: wt.valid ? wt.meanDiff : null,
    welchCiLo: wCiHalf !== null ? wt.meanDiff - wCiHalf : null,
    welchCiHi: wCiHalf !== null ? wt.meanDiff + wCiHalf : null,
    welchP: wt.pValue,
    trueWelchDiff: interv.trueWelchTest.valid ? interv.trueWelchTest.meanDiff : null,
    trueWelchP: interv.trueWelchTest.pValue,
    pctSlowing: wt.pctSlowingVsControl,
    cfDiffTrue: cfTrue.valid ? cfTrue.meanDiff : null,
    cfCiLo: cfCiHalf !== null ? cfTrue.meanDiff - cfCiHalf : null,
    cfCiHi: cfCiHalf !== null ? cfTrue.meanDiff + cfCiHalf : null,
    cfPTrue: cfTrue.pValue,
    cfDiffObs: interv.counterfactualEffect.observedPairedTest.valid
      ? interv.counterfactualEffect.observedPairedTest.meanDiff
      : null,
    cfPObs: interv.counterfactualEffect.observedPairedTest.pValue,
  };

  const pTxt =
    wt.pValue !== null && Number.isFinite(wt.pValue)
      ? wt.pValue < 0.001
        ? wt.pValue.toExponential(2)
        : wt.pValue.toFixed(3)
      : "N/A";
  const slowTxt =
    wt.pctSlowingVsControl !== null && Number.isFinite(wt.pctSlowingVsControl)
      ? `${wt.pctSlowingVsControl.toFixed(1)}% slowing vs control`
      : "no slowing estimate";
  const sigNote =
    wt.pValue !== null && wt.pValue < 0.05
      ? "statistically significant (p < 0.05)"
      : "not statistically significant (p >= 0.05)";
  const cfSlowPct =
    Math.abs(interv.counterfactualTrueSlopeStats.mean) > 1e-6
      ? (100 * (interv.treatedTrueSlopeStats.mean - interv.counterfactualTrueSlopeStats.mean)) /
        Math.abs(interv.counterfactualTrueSlopeStats.mean)
      : null;
  const cfTxt =
    cfTrue.valid && Number.isFinite(cfTrue.meanDiff)
      ? `Counterfactual truth within treated individuals shows Δ = ${cfTrue.meanDiff >= 0 ? "+" : ""}${cfTrue.meanDiff.toFixed(4)}/yr${cfSlowPct !== null ? ` (${cfSlowPct.toFixed(1)}% true biological change)` : ""}.`
      : "Counterfactual truth unavailable.";

  const plainEnglishSummary = `Randomized ${interv.treatedCount} treated vs ${interv.controlCount} control (${interv.config.kind} @ ${interv.config.x}${interv.config.kind === "sleep" || interv.config.kind === "eng" ? " SD" : "%"}) on ${outcome} over ${interv.config.yrs}y: Observed Welch test is ${sigNote} (Δ = ${wt.valid ? `${wt.meanDiff >= 0 ? "+" : ""}${wt.meanDiff.toFixed(4)}` : "N/A"}/yr, p = ${pTxt}, ${slowTxt}). ${cfTxt}`;

  return { courses, armStats, perVisitAttendance, treatmentEffect, plainEnglishSummary };
}

const CACHED_STAGE_ORDER: readonly PipelineCachedStageName[] = [
  "enrollment",
  "selection",
  "measurement",
  "analysis",
  "followup",
  "intervention",
];

function wrapCachedStagePlugin<TConfig, TOutput>(
  base: StagePlugin<TConfig, TOutput>,
  cachedOutput: TOutput,
): StagePlugin<TConfig, TOutput> {
  return {
    id: base.id,
    label: base.label,
    dependsOn: base.dependsOn,
    defaultConfig: base.defaultConfig,
    paramsSchema: base.paramsSchema,
    validateConfig: (cfg) => base.validateConfig(cfg),
    execute: () => cachedOutput,
  };
}

function executeRunPipeline(
  settings: SettingsDocument,
  selectionPreset: SelectionPresetId | undefined,
  fromStage: PipelineCachedStageName | undefined,
  state: WorkerSessionState,
): RunPipelinePayload {
  validateMeasurementPrecheck(settings);
  const ensured = ensureCachedWorld(settings.world, state);
  const registry = createStageRegistryWithWorld(settings.world, state);
  const stageConfigs = buildStageConfigs(settings, selectionPreset);

  const worldKey = state.worldConfigKey ?? JSON.stringify(settings.world);
  const enrollKey = JSON.stringify([worldKey, stageConfigs.enrollment]);
  const selectKey = JSON.stringify([enrollKey, stageConfigs.selection, stageConfigs.measurement]);
  const measureKey = JSON.stringify([worldKey, selectKey, stageConfigs.measurement]);
  const analysisKey = JSON.stringify([
    worldKey,
    enrollKey,
    selectKey,
    measureKey,
    stageConfigs.analysis,
  ]);
  const followupKey = JSON.stringify([worldKey, selectKey, measureKey, stageConfigs.analysis]);
  const intervKey = JSON.stringify([worldKey, selectKey, measureKey, stageConfigs.intervention]);

  const stageKeys: Readonly<Record<PipelineCachedStageName, string>> = {
    enrollment: enrollKey,
    selection: selectKey,
    measurement: measureKey,
    analysis: analysisKey,
    followup: followupKey,
    intervention: intervKey,
  };

  const forceFromIdx = fromStage !== undefined ? CACHED_STAGE_ORDER.indexOf(fromStage) : -1;
  const recomputedStages: PipelineCachedStageName[] = [];

  for (let i = 0; i < CACHED_STAGE_ORDER.length; i++) {
    const stageId = CACHED_STAGE_ORDER[i];
    if (!stageId) continue;
    const expectedKey = stageKeys[stageId];
    const cached = state.cachedStages[stageId];
    const allowCache = forceFromIdx < 0 || i < forceFromIdx;
    if (allowCache && cached && cached.key === expectedKey) {
      const basePlugin = registry.get(stageId);
      if (basePlugin) {
        registry.register(wrapCachedStagePlugin(basePlugin, cached.output), { replace: true });
      }
    } else {
      recomputedStages.push(stageId);
    }
  }

  const result = runPipeline(registry, stageConfigs, [
    "world",
    "enrollment",
    "selection",
    "measurement",
    "analysis",
    "followup",
    "intervention",
  ]);

  const enroll = result.getData<EnrollmentStageOutput>("enrollment");
  const select = result.getData<SelectionStageOutput>("selection");
  const measure = result.getData<MeasurementStageOutput>("measurement");
  const analysis = result.getData<AnalysisStageOutput>("analysis");
  const followup = result.getData<FollowupStageOutput>("followup");
  const interv = result.getData<InterventionStageOutput>("intervention");

  state.cachedStages = {
    enrollment: { key: enrollKey, output: enroll },
    selection: { key: selectKey, output: select },
    measurement: { key: measureKey, output: measure },
    analysis: { key: analysisKey, output: analysis },
    followup: { key: followupKey, output: followup },
    intervention: { key: intervKey, output: interv },
  };

  let probSum = 0;
  for (let i = 0; i < enroll.probabilities.length; i++) {
    probSum += enroll.probabilities[i] ?? 0;
  }
  const meanProb = enroll.livingCount > 0 ? probSum / enroll.livingCount : 0;

  // Summarize selected cohort demographics & clinical/biomarker mix
  const snap = ensured.world.snapshot;
  const pop = ensured.world.population;
  const selIds = select.selectedIds;
  let selFemale = 0;
  let selAgeSum = 0;
  let selCu = 0;
  let selMci = 0;
  let selDem = 0;
  let selAmyPos = 0;
  let selTauPos = 0;
  for (let k = 0; k < selIds.length; k++) {
    const pid = selIds[k] ?? 0;
    if (pop.sex[pid] === 1) selFemale++;
    selAgeSum += snap.ageAtStudyYear[pid] ?? 0;
    const st = snap.clinicalStage[pid] ?? 0;
    if (st === ClinicalStageCode.DEMENTIA) selDem++;
    else if (st === ClinicalStageCode.MCI) selMci++;
    else selCu++;
    if ((snap.amyloidCl[pid] ?? Number.NEGATIVE_INFINITY) >= A_POS_CL) selAmyPos++;
    if ((snap.tauSuvr[pid] ?? 0) >= T_POS_SUVR) selTauPos++;
  }
  const selDenom = selIds.length > 0 ? selIds.length : 1;

  const enrollRows = computeEnrollmentComparisonRows(ensured.world, enroll);
  const selCfg = stageConfigs.selection as SelectionStageConfig;
  const selectDetails = computeSelectionDetails(
    ensured.world,
    ensured.scorecard,
    ensured.equations,
    enroll,
    select,
    selCfg,
  );
  const measureDetails = computeMeasurementDetails(ensured.world, measure, followup);
  const analysisCfg = stageConfigs.analysis as AnalysisConfig;
  const analysisDetails = computeAnalysisDetails(ensured.world, measure, analysis, analysisCfg);
  const followupDetails = computeFollowupDetails(ensured.world, followup, analysis, analysisCfg);
  const intervDetails = computeInterventionDetails(interv);

  return {
    elapsedMs: result.elapsedMs + ensured.worldMs,
    recomputedStages,
    enrollment: {
      rec: enroll.config.rec,
      livingCount: enroll.livingCount,
      enrolledCount: enroll.enrolledCount,
      meanProbability: meanProb,
      comparisonRows: enrollRows,
    },
    selection: {
      preset: select.preset,
      strategy: select.strategy,
      criterionBasis: select.criterionBasis,
      yVar: selectDetails.yVar,
      targetN: select.targetN,
      targetWomenPct: select.targetWomenPct,
      eligibleCount: select.eligibleCount,
      selectedCount: select.selectedCount,
      ageMin: select.ageMin,
      ageMax: select.ageMax,
      selectedWomenPct: selIds.length > 0 ? (100 * selFemale) / selDenom : 0,
      selectedMeanAge: selIds.length > 0 ? selAgeSum / selDenom : 0,
      selectedCuPct: selIds.length > 0 ? (100 * selCu) / selDenom : 0,
      selectedMciPct: selIds.length > 0 ? (100 * selMci) / selDenom : 0,
      selectedDemPct: selIds.length > 0 ? (100 * selDem) / selDenom : 0,
      selectedAmyPosPct: selIds.length > 0 ? (100 * selAmyPos) / selDenom : 0,
      selectedTauPosPct: selIds.length > 0 ? (100 * selTauPos) / selDenom : 0,
      resilienceFit: selectDetails.resilienceFit,
      misclassification: selectDetails.misclassification,
      thresholds: selectDetails.thresholds,
      points: selectDetails.points,
    },
    measurement: {
      count: measure.count,
      focusPhenotype: measure.config.msVar,
      trueMeanFocus: Number(measure.summary.trueMeanFocus ?? Number.NaN),
      trueSdFocus: Number(measure.summary.trueSdFocus ?? Number.NaN),
      measuredMeanFocus: Number(measure.summary.measuredMeanFocus ?? Number.NaN),
      measuredSdFocus: Number(measure.summary.measuredSdFocus ?? Number.NaN),
      missRatePct: measure.config.mx.miss,
      dropRatePct: measure.config.mx.drop,
      applyErrorInAnalysis: settings.analysis.meas,
      applyErrorInFollowup: settings.analysis.lmeas,
      applyPracticeInFollowup: settings.analysis.lprac,
      applyDropoutInFollowup: settings.measure.mx.fu,
      applyErrorInIntervention: settings.interv.meas,
      applyPracticeInIntervention: settings.interv.prac,
      applyDropoutInIntervention: settings.measure.mx.iv,
      fitSlope: measureDetails.fitSlope,
      fitIntercept: measureDetails.fitIntercept,
      fitR: measureDetails.fitR,
      retestR: measureDetails.retestR,
      phenoStats: measureDetails.phenoStats,
      measuredVsTruePoints: measureDetails.measuredVsTruePoints,
      practiceCurve: measureDetails.practiceCurve,
      attritionCurve: measureDetails.attritionCurve,
      attritionMeanDropDiff: measureDetails.attritionMeanDropDiff,
    },
    analysis: {
      xVar: analysis.xVar,
      yVar: analysis.yVar,
      mode: analysisCfg.mode as AnalysisViewMode,
      color: analysisCfg.color as AnalysisColorMode,
      meas: analysisCfg.meas,
      fit: analysisCfg.fit,
      truth: analysisCfg.truth,
      adjAge: analysisCfg.adjAge,
      adjSex: analysisCfg.adjSex,
      adjTiv: analysisCfg.adjTiv,
      adjE4: analysisCfg.adjE4,
      gA: analysisCfg.gA,
      gB: analysisCfg.gB,
      ageRangeMatched: analysis.ageRangeMatched,
      truePopulationR: analysis.truePopulation.r,
      truePopulationN: analysis.truePopulation.n,
      trueSampleR: analysis.trueSample.r,
      trueSampleN: analysis.trueSample.n,
      measuredSampleR: analysis.measuredSample.r,
      measuredSampleN: analysis.measuredSample.n,
      selectionBiasR: analysis.bias.selectionBiasR,
      measurementAttenuationR: analysis.bias.measurementAttenuationR,
      totalBiasR: analysis.bias.totalBiasR,
      attenuationRatio: analysis.bias.attenuationRatio,
      selectionMeanDeltaY: analysis.bias.selectionMeanDeltaY,
      measurementMeanDeltaY: analysis.bias.measurementMeanDeltaY,
      populationFit: analysisDetails.populationFit,
      sampleTrueFit: analysisDetails.sampleTrueFit,
      sampleMeasFit: analysisDetails.sampleMeasFit,
      splitSummary: analysisDetails.splitSummary,
      populationTrendPoints: analysisDetails.populationTrendPoints,
      byAgeBand: {
        trueSample: analysis.byAgeBand.trueSample.map((sub) => ({
          label: sub.label,
          n: sub.stats.n,
          r: sub.stats.r,
          pValue: sub.stats.pValue,
        })),
        measuredSample: analysis.byAgeBand.measuredSample.map((sub) => ({
          label: sub.label,
          n: sub.stats.n,
          r: sub.stats.r,
          pValue: sub.stats.pValue,
        })),
      },
      byBiomarkerStatus: {
        trueBasis: analysis.byBiomarkerStatus.trueBasis.map((sub) => ({
          label: sub.label,
          n: sub.stats.n,
          r: sub.stats.r,
          pValue: sub.stats.pValue,
        })),
        measuredBasis: analysis.byBiomarkerStatus.measuredBasis.map((sub) => ({
          label: sub.label,
          n: sub.stats.n,
          r: sub.stats.r,
          pValue: sub.stats.pValue,
        })),
      },
      scatterPoints: analysisDetails.scatterPoints,
    },
    followup: {
      outcome: followup.outcome,
      predictorVar: analysisCfg.lx,
      years: followup.years,
      stepMonths: followup.stepMonths,
      visitsPerParticipant: followup.visitsPerParticipant,
      lview: analysisCfg.lview === "chg" ? "chg" : "traj",
      ltime: analysisCfg.ltime === "years" ? "years" : "age",
      lmeas: analysisCfg.lmeas,
      lprac: analysisCfg.lprac,
      lmean: analysisCfg.lmean,
      lfit: analysisCfg.lfit,
      ltruth: analysisCfg.ltruth,
      nWithSlope: followup.measuredSlopeStats.n,
      meanMeasuredSlope: followup.measuredSlopeStats.mean,
      measuredSlopeSd: followup.measuredSlopeStats.sd,
      meanTrueAttendedSlope: followup.trueAttendedSlopeStats.mean,
      trueAttendedSlopeSd: followup.trueAttendedSlopeStats.sd,
      meanTrueAllAliveSlope: followup.trueAllAliveSlopeStats.mean,
      trueAllAliveSlopeSd: followup.trueAllAliveSlopeStats.sd,
      practiceAndErrorBias: followup.practiceAndErrorBias,
      attritionBias: followup.attritionBias,
      totalSlopeBias: followup.totalSlopeBias,
      crossSectionalAgeSlope: followupDetails.crossSectionalAgeSlope,
      slopeVsPredictorFitMeas: followupDetails.slopeVsPredictorFitMeas,
      slopeVsPredictorFitTrue: followupDetails.slopeVsPredictorFitTrue,
      attendanceRatePct: followup.attendance.attendanceRatePct,
      dropoutParticipantPct: followup.attendance.dropoutParticipantPct,
      attendance: {
        attendedVisits: followup.attendance.attendedVisits,
        missedVisits: followup.attendance.missedVisits,
        droppedVisits: followup.attendance.droppedVisits,
        deadVisits: followup.attendance.deadVisits,
        insufficientVisitsCount: followup.attendance.insufficientVisitsCount,
      },
      meanByVisit: followup.meanByVisit,
      courses: followupDetails.courses,
      ageBandCurves: followupDetails.ageBandCurves,
      visitAttendanceMatrix: followupDetails.visitAttendanceMatrix,
    },
    intervention: {
      kind: interv.config.kind,
      efficacy: interv.config.x,
      share: interv.config.share,
      seed: interv.config.seed,
      outcome: interv.outcome,
      years: interv.config.yrs,
      stepMonths: interv.config.step,
      view: interv.config.view === "chg" ? "chg" : "traj",
      meas: interv.config.meas,
      prac: interv.config.prac,
      cf: interv.config.cf,
      treatedCount: interv.treatedCount,
      controlCount: interv.controlCount,
      meanTreatedObservedSlope: interv.treatedObservedSlopeStats.mean,
      meanControlObservedSlope: interv.controlObservedSlopeStats.mean,
      meanTreatedTrueSlope: interv.treatedTrueSlopeStats.mean,
      meanControlTrueSlope: interv.controlTrueSlopeStats.mean,
      meanCounterfactualTrueSlope: interv.counterfactualTrueSlopeStats.mean,
      welchTStat: interv.welchTest.tStat,
      welchDf: interv.welchTest.df,
      welchPValue: interv.welchTest.pValue,
      trueWelchTStat: interv.trueWelchTest.tStat,
      trueWelchPValue: interv.trueWelchTest.pValue,
      cohensD: interv.welchTest.cohensD,
      pctSlowingVsControl: interv.welchTest.pctSlowingVsControl,
      counterfactualMeanDiffTrue: interv.counterfactualEffect.meanDiffTrue,
      counterfactualMeanDiffObserved: interv.counterfactualEffect.meanDiffObserved,
      counterfactualObservedPValue: interv.counterfactualEffect.observedPairedTest.pValue,
      counterfactualTruePValue: interv.counterfactualEffect.truePairedTest.pValue,
      meanByVisit: interv.meanByVisit,
      courses: intervDetails.courses,
      armStats: intervDetails.armStats,
      perVisitAttendance: intervDetails.perVisitAttendance,
      treatmentEffect: intervDetails.treatmentEffect,
      plainEnglishSummary: intervDetails.plainEnglishSummary,
    },
  };
}

function executeExportCsv(
  settings: SettingsDocument,
  selectionPreset: SelectionPresetId | undefined,
  state: WorkerSessionState,
): ExportCsvPayload {
  validateMeasurementPrecheck(settings);
  ensureCachedWorld(settings.world, state);
  const registry = createStageRegistryWithWorld(settings.world, state);
  const stageConfigs = buildStageConfigs(settings, selectionPreset);

  const result = runPipeline(registry, stageConfigs, [
    "world",
    "enrollment",
    "selection",
    "measurement",
    "followup",
    "export",
  ]);
  const exported = result.getData<ExportStageOutput>("export");
  return {
    studyyearCsv: exported.studyyearCsv,
    visitsCsv: exported.visitsCsv,
    dictionaryCsv: exported.dictionaryCsv,
    rowCounts: exported.rowCounts,
  };
}

const AGG_PHENO_KEYS: readonly AggregatePhenoKey[] = [
  "mem",
  "sem",
  "spd",
  "exe",
  "mot",
  "mmse",
  "cdr",
  "hip",
  "wba",
  "ctx",
  "wmh",
  "amy",
  "tau",
  "ptau",
];

const AGG_CHAIN_ORDER: readonly AggregateChainId[] = [
  "aging",
  "mets",
  "ad",
  "adx",
  "late",
  "part",
  "sleep",
  "engage",
];

function evaluateReferenceWomanCurves(
  world: WorldState,
  disabledChains: ReadonlySet<AggregateChainId>,
  ages: readonly number[],
): Readonly<Record<AggregatePhenoKey, readonly number[]>> {
  const baseP = world.config.p;
  const p = {
    ...baseP,
    cogFloor: 0,
    term: false,
    memDrift: 0,
    spdDrift: 0,
    exeDrift: 0,
    semDrift: 0,
    gDrift: 0,
    nLagSD: 0,
    cLagSD: 0,
    aging: disabledChains.has("aging") ? false : baseP.aging,
    mets: disabledChains.has("mets") ? false : baseP.mets,
    ad: disabledChains.has("ad") ? false : baseP.ad,
    adx: disabledChains.has("adx") ? false : baseP.adx,
    late: disabledChains.has("late") ? false : baseP.late,
    partRate: disabledChains.has("part") ? 0 : baseP.partRate,
    sleep: disabledChains.has("sleep") ? false : baseP.sleep,
    engage: disabledChains.has("engage") ? false : baseP.engage,
  };

  const synthConfig: WorldConfig = { ...world.config, p };
  const k = prepareWorldDerivatives(
    p,
    synthConfig.cohort,
    synthConfig.mortality ?? DEFAULT_MORTALITY_TABLE,
  );
  const store = createPopulationStore(1);
  const snap = createStudyYearSnapshot(1);

  const etiv = p.etivF;
  const hs = etiv / 1409;
  const hipRate = k.agingOn * p.hipLoss;
  const hipRef40 = Math.max(0.5, k.hip20 * Math.exp((-20 * hipRate) / 100));
  const wbSlope = Math.max(0, k.agingOn * (p.wbAge * p.sexAging));
  const bpf0 = Math.max(0.4, Math.min(0.95, p.bpf20 * (1 - (20 * wbSlope) / 100)));

  store.birthYear[0] = 1955;
  store.dayOfYear[0] = 180;
  store.sex[0] = 1;
  store.apoeGenotype[0] = 3;
  store.apoeE4[0] = 0;
  store.apoeE2[0] = 0;
  store.prs[0] = 0;
  store.rareVariant[0] = 0;
  store.rareVariantOnsetAge[0] = Number.NaN;
  store.tivMl[0] = etiv;
  store.familySes[0] = 0;
  store.childhoodAbility[0] = 0;
  store.educationLevel[0] = 2;
  store.educationYears[0] = 14;
  store.educationPropensity[0] = 0;
  store.resistance[0] = 0;
  store.resilience[0] = 0;
  store.maintenance[0] = 0;
  store.reserveZ[0] = 0;
  store.sleepTrait[0] = 0;
  store.engagementTrait[0] = 0;
  store.diedInChildhood[0] = 0;

  store.maintenanceFactor[0] = 1;
  store.resilienceBrainFactor[0] = 1;
  store.resilienceCogFactor[0] = 1;
  store.mortalityFixHr[0] = 0;
  store.wmhGrowthRate[0] = p.wmhGrow / 100;
  store.wmhTopMl[0] = Math.max(2 * p.wmhSeed, p.wmhCap);
  store.terminalPace[0] = 0;

  store.hipp20Ml[0] = k.hip20 * hs;
  store.hipp40Ml[0] = hipRef40 * hs;
  store.hippRef40Ml[0] = hipRef40;
  store.hippLossRatePct[0] = hipRate;
  store.hippKneeAge[0] = p.hipKnee;
  store.wb20Ml[0] = p.bpf20 * etiv;
  store.wb40Fraction[0] = bpf0;
  store.wb40Ml[0] = bpf0 * etiv;
  store.wbLossRatePct[0] = wbSlope;
  store.cortex40Mm[0] = p.ctxMean;
  store.wmh50Ml[0] = p.wmh50;
  store.amyloidBaseCl[0] = p.amyBase;
  store.amyloidMaxCl[0] = p.amyMax;
  store.tauBaseSuvr[0] = p.tauBase;
  store.partRateSuvr[0] = p.partRate;
  store.ptauBasePgMl[0] = p.ptauBase;
  store.episodic40[0] = 0;
  store.semantic40[0] = 0;
  store.speed40[0] = 0;
  store.executive40[0] = 0;
  store.motivation40[0] = 0;
  store.globalCog40[0] = 0;

  store.cvRiskOnsetAge[0] = p.mets ? 55 : Number.NaN;
  store.wmhOnsetAge[0] = p.mets ? 55 : Number.NaN;
  store.lateOnsetAge[0] = p.late ? 80 : Number.NaN;

  if (p.ad || p.adx) {
    const aOn = 65;
    const f0 = Math.max(0.02, Math.min(0.9, (A_POS_CL - p.amyBase) / p.amyMax));
    const aMid = aOn + Math.log((f0 ** -k.aNu - 1) / k.aNuE) / p.amyK;
    const dA = Math.max(-30, Math.min(40, aOn - 70));
    const tOn = aOn + p.lag * Math.exp(-(p.lagAge / 100) * dA);
    const kT = p.tauK * p.tauFem;
    const tmax = p.tauMax;
    const tMid = tOn + Math.log(Math.max(1.0001, tmax / k.tLag) - 1) / kT;
    store.amyloidOnsetAge[0] = aOn;
    store.amyloidMidAge[0] = aMid;
    store.tauCurveOnsetAge[0] = tOn;
    store.tauRate[0] = kT;
    store.tauMaxDeltaSuvr[0] = tmax;
    store.tauMidAge[0] = tMid;
  }

  const synthWorld: WorldState = {
    ...world,
    config: synthConfig,
    count: 1,
    population: store,
    snapshot: snap,
  };
  const traj = evaluateLife(synthWorld, 0, ages, { precomputed: k });
  const out = {} as Record<AggregatePhenoKey, readonly number[]>;
  for (const key of AGG_PHENO_KEYS) {
    out[key] = Array.from(traj.byPhenotype[key]);
  }
  return out;
}

function executeEvaluateAggregateChains(
  world: WorldState,
  requestedChains: readonly AggregateChainId[],
  sdAt85Override?: Readonly<Record<PhenotypeId, number>>,
): AggregateCausalPayload {
  const p = world.config.p;
  const worldActiveChains = AGG_CHAIN_ORDER.filter((id) => {
    switch (id) {
      case "aging":
        return p.aging;
      case "mets":
        return p.mets;
      case "ad":
        return p.ad;
      case "adx":
        return p.adx && !p.ad;
      case "late":
        return p.late;
      case "part":
        return p.partRate > 0;
      case "sleep":
        return p.sleep;
      case "engage":
        return p.engage;
      default:
        return false;
    }
  });
  const activeSet = new Set(worldActiveChains);
  const selectedChains = requestedChains.filter((id) => activeSet.has(id));
  const ages: number[] = [];
  for (let a = 40; a <= 100; a++) ages.push(a);

  const withChains = evaluateReferenceWomanCurves(world, new Set(), ages);
  const withoutChains =
    selectedChains.length > 0
      ? evaluateReferenceWomanCurves(world, new Set(selectedChains), ages)
      : withChains;

  const sdAt85 = sdAt85Override ?? computeWorldSpaghettiAndSd85(world, 200).sdAt85;
  return {
    ages,
    selectedChains,
    worldActiveChains,
    cogFloor: p.cogFloor,
    sdAt85,
    withChains,
    withoutChains,
  };
}

/**
 * Pure, deterministic Web Worker message dispatcher tested directly in Node.js
 * and invoked inside the browser Web Worker (`worker.ts`).
 */
export function handleWorkerRequest(req: WorkerRequest, state: WorkerSessionState): WorkerResponse {
  try {
    switch (req.type) {
      case "runWorld": {
        const data = executeRunWorld(req.settings, req.spaghettiSampleSize, state);
        return { id: req.id, type: "result", action: "runWorld", data };
      }

      case "getWorldSpaghetti": {
        if (!state.world) {
          throw new Error("World simulation has not run yet. Run World first.");
        }
        const { spaghetti } = computeWorldSpaghettiAndSd85(state.world, req.sampleSize);
        return { id: req.id, type: "result", action: "getWorldSpaghetti", data: spaghetti };
      }

      case "evaluateLife": {
        if (!state.world) {
          throw new Error("World simulation has not run yet. Run World first.");
        }
        const data = buildLifePayload(
          state.world,
          req.personId,
          req.minAge,
          req.maxAge,
          state.sdAt85 ?? undefined,
        );
        return { id: req.id, type: "result", action: "evaluateLife", data };
      }

      case "runPipeline": {
        const data = executeRunPipeline(req.settings, req.selectionPreset, req.fromStage, state);
        return { id: req.id, type: "result", action: "runPipeline", data };
      }

      case "exportCsv": {
        const data = executeExportCsv(req.settings, req.selectionPreset, state);
        return { id: req.id, type: "result", action: "exportCsv", data };
      }

      case "getEquations": {
        const validation = validateWorldConfig(req.world);
        if (!validation.valid) {
          const first = validation.issues.find((i) => i.severity === "error");
          throw new Error(
            `Invalid WorldConfig: ${first?.path ?? ""} ${first?.message ?? "validation failed"}`.trim(),
          );
        }
        const data = describeWorldEquations(req.world);
        return { id: req.id, type: "result", action: "getEquations", data };
      }

      case "evaluateAggregateChains": {
        if (!state.world) {
          throw new Error("World simulation has not run yet. Run World first.");
        }
        const worldKey = state.worldConfigKey ?? "";
        const sortedChains = [...new Set(req.chains)].toSorted();
        const cacheKey = `${worldKey}::${sortedChains.join(",")}`;
        const cached = state.aggCache.get(cacheKey);
        if (cached) {
          return {
            id: req.id,
            type: "result",
            action: "evaluateAggregateChains",
            data: cached,
          };
        }
        const data = executeEvaluateAggregateChains(
          state.world,
          sortedChains,
          state.sdAt85 ?? undefined,
        );
        state.aggCache.set(cacheKey, data);
        return {
          id: req.id,
          type: "result",
          action: "evaluateAggregateChains",
          data,
        };
      }
    }
  } catch (err: unknown) {
    return {
      id: req.id,
      type: "error",
      action: req.type,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}
