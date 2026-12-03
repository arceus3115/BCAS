import {
  A_POS_CL,
  AGE_MAX,
  AGE_MIN,
  ClinicalStageCode,
  describeWorldEquations,
  evaluateLife,
  evaluateRealityChecks,
  type RealityCheckScorecard,
  runWorld,
  type SettingsDocument,
  T_POS_SUVR,
  validateMeasurementConfig,
  validateWorldConfig,
  WORLD_PARAM_DEFS,
  type WorldConfig,
  type WorldEquationsSummary,
  type WorldState,
} from "@bcas/core";
import {
  type AnalysisStageOutput,
  createDefaultStageRegistry,
  createSelectionPresetConfig,
  type EnrollmentStageOutput,
  type ExportStageOutput,
  type FollowupStageOutput,
  type InterventionStageOutput,
  type MeasurementStageOutput,
  runPipeline,
  type SelectionPresetId,
  type SelectionStageConfig,
  type SelectionStageOutput,
  type StagePlugin,
  settingsToStageConfigs,
  type WorldStageOutput,
} from "@bcas/stages";
import type {
  EvaluateLifePayload,
  ExportCsvPayload,
  LifeEventMarker,
  LifePoint,
  PersonQuickInfo,
  RunPipelinePayload,
  RunWorldPayload,
  WorkerRequest,
  WorkerResponse,
  WorldOverviewSummary,
} from "./protocol.ts";

const APOE_LABELS = ["e2/e2", "e2/e3", "e2/e4", "e3/e3", "e3/e4", "e4/e4"] as const;

export interface WorkerSessionState {
  worldConfigKey: string | null;
  world: WorldState | null;
  scorecard: RealityCheckScorecard | null;
  equations: WorldEquationsSummary | null;
}

/** Create an empty mutable session state for the Web Worker or Node handler tests. */
export function createWorkerSessionState(): WorkerSessionState {
  return {
    worldConfigKey: null,
    world: null,
    scorecard: null,
    equations: null,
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

function buildLifePayload(
  world: WorldState,
  personId: number,
  minAge = 40,
  maxAge = AGE_MAX,
): EvaluateLifePayload {
  if (!Number.isInteger(personId) || personId < 0 || personId >= world.count) {
    throw new RangeError(`personId ${personId} out of bounds [0, ${Math.max(0, world.count - 1)}]`);
  }

  const pop = world.population;
  const loAge = Math.max(AGE_MIN, Math.min(AGE_MAX, Math.floor(minAge)));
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

  const markers: LifeEventMarker[] = [];
  const pushMarker = (kind: LifeEventMarker["kind"], label: string, ageValue: number): void => {
    if (Number.isFinite(ageValue)) {
      markers.push({ kind, label, age: ageValue });
    }
  };
  pushMarker("amyloid", "Aβ+", traj.amyloidOnsetAge);
  pushMarker("tau", "tau+", traj.tauOnsetAge);
  pushMarker("mci", "MCI", traj.mciOnsetAge);
  pushMarker("dementia", "Dementia", traj.dementiaOnsetAge);
  pushMarker("terminal", "Terminal", traj.terminalOnsetAge);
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

function executeRunWorld(settings: SettingsDocument, state: WorkerSessionState): RunWorldPayload {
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

  state.worldConfigKey = JSON.stringify(settings.world);
  state.world = world;
  state.scorecard = scorecard;
  state.equations = equations;

  const samplePersons = selectSamplePersons(world);
  const overview = summarizeWorldOverview(world, worldMs, scorecard.elapsedMs, samplePersons);
  const firstId = samplePersons[0]?.personId ?? 0;
  const defaultLife = buildLifePayload(world, firstId, 40, AGE_MAX);

  return {
    overview,
    scorecard,
    equations,
    defaultLife,
  };
}

function executeRunPipeline(
  settings: SettingsDocument,
  selectionPreset: SelectionPresetId | undefined,
  state: WorkerSessionState,
): RunPipelinePayload {
  validateMeasurementPrecheck(settings);
  const ensured = ensureCachedWorld(settings.world, state);
  const registry = createStageRegistryWithWorld(settings.world, state);
  const stageConfigs = buildStageConfigs(settings, selectionPreset);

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

  let probSum = 0;
  for (let i = 0; i < enroll.probabilities.length; i++) {
    probSum += enroll.probabilities[i] ?? 0;
  }
  const meanProb = enroll.livingCount > 0 ? probSum / enroll.livingCount : 0;

  return {
    elapsedMs: result.elapsedMs + ensured.worldMs,
    enrollment: {
      rec: enroll.config.rec,
      livingCount: enroll.livingCount,
      enrolledCount: enroll.enrolledCount,
      meanProbability: meanProb,
    },
    selection: {
      preset: select.preset,
      strategy: select.strategy,
      criterionBasis: select.criterionBasis,
      targetN: select.targetN,
      eligibleCount: select.eligibleCount,
      selectedCount: select.selectedCount,
      ageMin: select.ageMin,
      ageMax: select.ageMax,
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
    },
    analysis: {
      xVar: analysis.xVar,
      yVar: analysis.yVar,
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
    },
    followup: {
      outcome: followup.outcome,
      years: followup.years,
      stepMonths: followup.stepMonths,
      visitsPerParticipant: followup.visitsPerParticipant,
      nWithSlope: followup.measuredSlopeStats.n,
      meanMeasuredSlope: followup.measuredSlopeStats.mean,
      meanTrueAttendedSlope: followup.trueAttendedSlopeStats.mean,
      meanTrueAllAliveSlope: followup.trueAllAliveSlopeStats.mean,
      practiceAndErrorBias: followup.practiceAndErrorBias,
      attritionBias: followup.attritionBias,
      totalSlopeBias: followup.totalSlopeBias,
      attendanceRatePct: followup.attendance.attendanceRatePct,
      dropoutParticipantPct: followup.attendance.dropoutParticipantPct,
      meanByVisit: followup.meanByVisit,
    },
    intervention: {
      kind: interv.config.kind,
      efficacy: interv.config.x,
      share: interv.config.share,
      outcome: interv.outcome,
      years: interv.config.yrs,
      stepMonths: interv.config.step,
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
      cohensD: interv.welchTest.cohensD,
      pctSlowingVsControl: interv.welchTest.pctSlowingVsControl,
      counterfactualMeanDiffTrue: interv.counterfactualEffect.meanDiffTrue,
      counterfactualMeanDiffObserved: interv.counterfactualEffect.meanDiffObserved,
      meanByVisit: interv.meanByVisit,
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

/**
 * Pure, deterministic Web Worker message dispatcher tested directly in Node.js
 * and invoked inside the browser Web Worker (`worker.ts`).
 */
export function handleWorkerRequest(req: WorkerRequest, state: WorkerSessionState): WorkerResponse {
  try {
    switch (req.type) {
      case "runWorld": {
        const data = executeRunWorld(req.settings, state);
        return { id: req.id, type: "result", action: "runWorld", data };
      }

      case "evaluateLife": {
        if (!state.world) {
          throw new Error("World simulation has not run yet. Run World first.");
        }
        const data = buildLifePayload(state.world, req.personId, req.minAge, req.maxAge);
        return { id: req.id, type: "result", action: "evaluateLife", data };
      }

      case "runPipeline": {
        const data = executeRunPipeline(req.settings, req.selectionPreset, state);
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
