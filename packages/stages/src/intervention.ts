/**
 * Stage 7: Intervention — Randomized controlled trial (`treated` vs. `control`) with
 * deterministic allocation (`allocationSeed`, `StreamId.INTERVENTION`), pathway-targeted
 * `InterventionModifier` hooks, exact counterfactual untreated vs. treated trajectories,
 * attended-visit (`>= 2`) OLS slopes, and two-sided Welch's *t*-test.
 */

import {
  type CohortTrajectories,
  DEFAULT_INTERVENTION_CONFIG,
  evaluateCohort,
  hashSeed,
  type InterventionConfig,
  type InterventionKind,
  type InterventionModifier,
  LONGITUDINAL_VAR_IDS,
  type LongitudinalVarId,
  type MeasuredCohortVisits,
  measureVisits,
  type ParamDef,
  StreamId,
  uniform01,
  type ValidationIssue,
  VisitAttendanceCode,
} from "@bcas/core";
import type { MeasurementStageOutput } from "./measurement.ts";
import {
  collectUnknownKeyIssues,
  isPlainRecord,
  type StageContext,
  type StagePlugin,
} from "./registry.ts";
import type { SelectionStageOutput } from "./selection.ts";
import {
  computeDescriptiveStats,
  computeOlsSlope,
  type DescriptiveStats,
  type PairedTTestResult,
  pairedTTest,
  type WelchTTestResult,
  welchTTest,
} from "./stats.ts";
import type { WorldStageOutput } from "./world.ts";

const INTERVENTION_ALLOC_DOMAIN = 0x494e5456; // "INTV"

const INTERVENTION_KINDS: readonly InterventionKind[] = [
  "aging",
  "ad",
  "amy",
  "tau",
  "cv",
  "sleep",
  "eng",
];

const INTERVENTION_X_MAX: Readonly<Record<InterventionKind, number>> = {
  aging: 100,
  ad: 100,
  amy: 100,
  tau: 100,
  cv: 100,
  sleep: 3,
  eng: 3,
};

export interface InterventionParticipantResult {
  readonly personId: number;
  readonly arm: "treated" | "control";
  readonly attendedCount: number;
  readonly observedSlope: number;
  readonly trueSlope: number;
  readonly counterfactualObservedSlope: number;
  readonly counterfactualTrueSlope: number;
}

export interface InterventionVisitMeanPoint {
  readonly visitIndex: number;
  readonly yearsFromEntry: number;
  readonly nTreatedAttended: number;
  readonly nControlAttended: number;
  readonly meanTreatedObserved: number;
  readonly meanControlObserved: number;
  readonly meanCounterfactualObserved: number;
  readonly meanTreatedTrue: number;
  readonly meanControlTrue: number;
  readonly meanCounterfactualTrue: number;
}

export interface InterventionCounterfactualSummary {
  readonly enabled: boolean;
  readonly nPairedObserved: number;
  readonly nPairedTrue: number;
  readonly meanDiffObserved: number;
  readonly sdDiffObserved: number;
  readonly meanDiffTrue: number;
  readonly sdDiffTrue: number;
  readonly observedPairedTest: PairedTTestResult;
  readonly truePairedTest: PairedTTestResult;
}

export interface InterventionStageOutput {
  readonly config: InterventionConfig;
  readonly allocationSeed: number;
  readonly outcome: LongitudinalVarId;
  readonly totalParticipants: number;
  readonly treatedCount: number;
  readonly controlCount: number;
  readonly treatedIds: Int32Array;
  readonly controlIds: Int32Array;
  readonly treatedObservedSlopeStats: DescriptiveStats;
  readonly controlObservedSlopeStats: DescriptiveStats;
  readonly treatedTrueSlopeStats: DescriptiveStats;
  readonly controlTrueSlopeStats: DescriptiveStats;
  readonly counterfactualTrueSlopeStats: DescriptiveStats;
  readonly welchTest: WelchTTestResult;
  readonly trueWelchTest: WelchTTestResult;
  readonly counterfactualEffect: InterventionCounterfactualSummary;
  readonly meanByVisit: readonly InterventionVisitMeanPoint[];
  readonly participants: readonly InterventionParticipantResult[];
  readonly treatedMask: Uint8Array;
  readonly visitOffsets: readonly number[];
  readonly treatedCohort: CohortTrajectories;
  readonly untreatedCohort: CohortTrajectories;
  readonly treatedMeasured: MeasuredCohortVisits;
  readonly untreatedMeasured: MeasuredCohortVisits;
  readonly summary: Record<string, number | string | boolean>;
}

export const INTERVENTION_PARAM_DEFS: readonly ParamDef[] = [
  {
    key: "kind",
    label: "Intervention target",
    type: "select",
    group: "intervention",
    default: DEFAULT_INTERVENTION_CONFIG.kind,
    options: INTERVENTION_KINDS.map((k) => ({ value: k, label: k })),
    description: "Biological pathway or mechanism targeted by the simulated trial.",
  },
  {
    key: "x",
    label: "Efficacy (% slowing or SD shift)",
    type: "number",
    group: "intervention",
    default: DEFAULT_INTERVENTION_CONFIG.x,
    min: 0,
    max: 100,
    step: 1,
    description: "Percentage slowing/clearance [0..100] or SD shift [0..3] for sleep/engagement.",
  },
  {
    key: "share",
    label: "Treated allocation %",
    type: "number",
    group: "intervention",
    default: DEFAULT_INTERVENTION_CONFIG.share,
    min: 1,
    max: 99,
    step: 1,
    unit: "%",
    description: "Target percentage of enrolled participants randomized to active treatment.",
  },
  {
    key: "seed",
    label: "Allocation seed",
    type: "number",
    group: "intervention",
    default: DEFAULT_INTERVENTION_CONFIG.seed,
    min: 0,
    max: 1_000_000_000,
    step: 1,
    integer: true,
    description: "Deterministic randomization seed for treatment assignment.",
  },
  {
    key: "y",
    label: "Trial outcome",
    type: "select",
    group: "intervention",
    default: DEFAULT_INTERVENTION_CONFIG.y,
    options: LONGITUDINAL_VAR_IDS.map((v) => ({ value: v, label: v })),
    description: "Primary longitudinal endpoint evaluated in the trial.",
  },
  {
    key: "yrs",
    label: "Trial duration",
    type: "number",
    group: "intervention",
    default: DEFAULT_INTERVENTION_CONFIG.yrs,
    min: 1,
    max: 30,
    step: 1,
    unit: "y",
    description: "Trial follow-up duration in years.",
  },
  {
    key: "step",
    label: "Visit cadence",
    type: "number",
    group: "intervention",
    default: DEFAULT_INTERVENTION_CONFIG.step,
    min: 1,
    max: 60,
    step: 1,
    unit: "mo",
    description: "Months between scheduled trial visits.",
  },
  {
    key: "meas",
    label: "Apply measurement error",
    type: "boolean",
    group: "intervention",
    default: DEFAULT_INTERVENTION_CONFIG.meas,
    description: "Apply validity and occasion error to trial visits.",
  },
  {
    key: "prac",
    label: "Apply practice gains",
    type: "boolean",
    group: "intervention",
    default: DEFAULT_INTERVENTION_CONFIG.prac,
    description: "Apply saturating practice effects across trial visits.",
  },
  {
    key: "cf",
    label: "Compute counterfactual",
    type: "boolean",
    group: "intervention",
    default: DEFAULT_INTERVENTION_CONFIG.cf,
    description: "Retain exact counterfactual untreated trajectories for treated participants.",
  },
];

const ALLOWED_INTERVENTION_KEYS = new Set(Object.keys(DEFAULT_INTERVENTION_CONFIG));

function validateInterventionConfig(raw: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isPlainRecord(raw)) {
    issues.push({
      path: "",
      code: "INVALID_TYPE",
      message: "Intervention config must be a plain object.",
      severity: "error",
    });
    return issues;
  }

  collectUnknownKeyIssues(raw, ALLOWED_INTERVENTION_KEYS, issues);
  for (const key of ALLOWED_INTERVENTION_KEYS) {
    if (!(key in raw)) {
      issues.push({
        path: key,
        code: "MISSING_KEY",
        message: `Missing required parameter "${key}".`,
        severity: "error",
      });
    }
  }

  const kind = raw.kind;
  if (typeof kind !== "string" || !INTERVENTION_KINDS.includes(kind as InterventionKind)) {
    issues.push({
      path: "kind",
      code: "INVALID_OPTION",
      message: `Intervention kind must be one of [${INTERVENTION_KINDS.join(", ")}].`,
      severity: "error",
    });
  } else {
    const maxX = INTERVENTION_X_MAX[kind as InterventionKind];
    if (typeof raw.x !== "number" || !Number.isFinite(raw.x) || raw.x < 0 || raw.x > maxX) {
      issues.push({
        path: "x",
        code: "OUT_OF_RANGE",
        message: `Intervention x for "${kind}" must be in [0, ${maxX}].`,
        severity: "error",
      });
    }
  }

  if (
    typeof raw.share !== "number" ||
    !Number.isFinite(raw.share) ||
    raw.share <= 0 ||
    raw.share >= 100
  ) {
    issues.push({
      path: "share",
      code: "OUT_OF_RANGE",
      message: "Intervention share (%) must be strictly within (0, 100).",
      severity: "error",
    });
  }

  if (
    typeof raw.seed !== "number" ||
    !Number.isInteger(raw.seed) ||
    raw.seed < 0 ||
    raw.seed > 1_000_000_000
  ) {
    issues.push({
      path: "seed",
      code: "OUT_OF_RANGE",
      message: "Intervention seed must be an integer in [0, 1000000000].",
      severity: "error",
    });
  }

  if (
    typeof raw.y !== "string" ||
    !LONGITUDINAL_VAR_IDS.includes(raw.y as (typeof LONGITUDINAL_VAR_IDS)[number])
  ) {
    issues.push({
      path: "y",
      code: "INVALID_OPTION",
      message: "Invalid intervention outcome y.",
      severity: "error",
    });
  }

  if (typeof raw.yrs !== "number" || !Number.isFinite(raw.yrs) || raw.yrs <= 0 || raw.yrs > 30) {
    issues.push({
      path: "yrs",
      code: "OUT_OF_RANGE",
      message: "Trial duration yrs must be in (0, 30].",
      severity: "error",
    });
  }

  if (
    typeof raw.step !== "number" ||
    !Number.isFinite(raw.step) ||
    raw.step <= 0 ||
    raw.step > 120
  ) {
    issues.push({
      path: "step",
      code: "OUT_OF_RANGE",
      message: "Visit step (months) must be in (0, 120].",
      severity: "error",
    });
  }

  if (
    typeof raw.yrs === "number" &&
    typeof raw.step === "number" &&
    Number.isFinite(raw.yrs) &&
    Number.isFinite(raw.step) &&
    raw.step > raw.yrs * 12
  ) {
    issues.push({
      path: "step",
      code: "OUT_OF_RANGE",
      message: `Visit step (${raw.step} mo) cannot exceed trial duration (${raw.yrs * 12} mo).`,
      severity: "error",
    });
  }

  if (raw.view !== "traj" && raw.view !== "chg") {
    issues.push({
      path: "view",
      code: "INVALID_OPTION",
      message: 'Intervention view must be "traj" or "chg".',
      severity: "error",
    });
  }

  for (const bKey of ["meas", "prac", "cf"] as const) {
    if (bKey in raw && typeof raw[bKey] !== "boolean") {
      issues.push({
        path: bKey,
        code: "INVALID_TYPE",
        message: `Expected boolean for "${bKey}".`,
        severity: "error",
      });
    }
  }

  return issues;
}

export const interventionStage: StagePlugin<InterventionConfig, InterventionStageOutput> = {
  id: "intervention",
  label: "Intervention",
  dependsOn: ["world", "selection", "measurement"],
  defaultConfig: { ...DEFAULT_INTERVENTION_CONFIG },
  paramsSchema: INTERVENTION_PARAM_DEFS,
  validateConfig: validateInterventionConfig,
  execute(ctx: StageContext, config: InterventionConfig): InterventionStageOutput {
    const { world } = ctx.getData<WorldStageOutput>("world");
    const selection = ctx.getData<SelectionStageOutput>("selection");
    const measurement = ctx.getData<MeasurementStageOutput>("measurement");

    const selectedIds = selection.selectedIds;
    const totalParticipants = selectedIds.length;
    const snap = world.snapshot;

    const allocSeed = hashSeed(world.seed, config.seed, INTERVENTION_ALLOC_DOMAIN);
    const shareProb = config.share / 100;
    const isTreated = new Uint8Array(totalParticipants);
    const treatedList: number[] = [];
    const controlList: number[] = [];

    for (let idx = 0; idx < totalParticipants; idx++) {
      const id = selectedIds[idx] ?? 0;
      if (uniform01(allocSeed, StreamId.INTERVENTION, id, 0) < shareProb) {
        isTreated[idx] = 1;
        treatedList.push(id);
      } else {
        controlList.push(id);
      }
    }

    const dtYears = config.step / 12;
    const nVisits = Math.floor((config.yrs * 12) / config.step) + 1;
    const offsets = Array.from({ length: nVisits }, (_, v) => v * dtYears);
    const ageSchedule = (id: number): number[] => {
      const a0 = snap.ageAtStudyYear[id] ?? 70;
      return offsets.map((dt) => a0 + dt);
    };

    // Counterfactual untreated trajectories for all trial participants
    const untreatedCohort = evaluateCohort(world, selectedIds, ageSchedule);

    // Treated trajectories under active InterventionModifier (converting % kinds to [0, 1])
    const modifierX = config.kind === "sleep" || config.kind === "eng" ? config.x : config.x / 100;
    const treatedCohort: CohortTrajectories = evaluateCohort(world, treatedList, ageSchedule, {
      intervention: (id: number): InterventionModifier => ({
        a0: snap.ageAtStudyYear[id] ?? 70,
        kind: config.kind,
        x: modifierX,
      }),
    });

    const applyBounds = config.meas || config.prac;
    const measOptions = {
      stageSeed: config.seed,
      applyError: config.meas,
      applyPractice: config.prac,
      applyDropout: measurement.config.mx.iv,
      applyBounds,
      moments: measurement.measured.moments,
    };

    const untreatedMeasured = measureVisits(
      world,
      untreatedCohort,
      measurement.config.ms,
      measurement.config.mx,
      measOptions,
    );
    const treatedMeasured = measureVisits(
      world,
      treatedCohort,
      measurement.config.ms,
      measurement.config.mx,
      measOptions,
    );

    const outcome = config.y;
    const treatedObsSlopes: number[] = [];
    const controlObsSlopes: number[] = [];
    const treatedTrueSlopes: number[] = [];
    const controlTrueSlopes: number[] = [];
    const cfObsSlopesAll: number[] = [];
    const cfTrueSlopesAll: number[] = [];
    const pairedTreatedObs: number[] = [];
    const pairedCfObs: number[] = [];
    const pairedTreatedTrue: number[] = [];
    const pairedCfTrue: number[] = [];

    const visitTreatedObsAcc: number[][] = Array.from({ length: nVisits }, () => []);
    const visitControlObsAcc: number[][] = Array.from({ length: nVisits }, () => []);
    const visitCfObsAcc: number[][] = Array.from({ length: nVisits }, () => []);
    const visitTreatedTrueAcc: number[][] = Array.from({ length: nVisits }, () => []);
    const visitControlTrueAcc: number[][] = Array.from({ length: nVisits }, () => []);
    const visitCfTrueAcc: number[][] = Array.from({ length: nVisits }, () => []);

    const participants: InterventionParticipantResult[] = [];
    let treatedCursor = 0;

    const obsTimes: number[] = [];
    const obsVals: number[] = [];
    const trueAttVals: number[] = [];
    const cfObsTimes: number[] = [];
    const cfObsVals: number[] = [];
    const cfTrueAttVals: number[] = [];

    for (let idx = 0; idx < totalParticipants; idx++) {
      const personId = selectedIds[idx] ?? 0;
      const cfTraj = untreatedCohort.trajectories[idx];
      const cfMeas = untreatedMeasured.byPerson[idx];
      if (!cfTraj || !cfMeas) continue;

      if (isTreated[idx] === 1) {
        const trIdx = treatedCursor++;
        const trTraj = treatedCohort.trajectories[trIdx];
        const trMeas = treatedMeasured.byPerson[trIdx];
        if (!trTraj || !trMeas) continue;

        obsTimes.length = 0;
        obsVals.length = 0;
        trueAttVals.length = 0;
        cfObsTimes.length = 0;
        cfObsVals.length = 0;
        cfTrueAttVals.length = 0;

        const trTrueArr = trTraj.byPhenotype[outcome];
        const trMeasArr = trMeas.byPhenotype[outcome];
        const cfTrueArr = cfTraj.byPhenotype[outcome];
        const cfMeasArr = cfMeas.byPhenotype[outcome];

        for (let v = 0; v < nVisits; v++) {
          const dt = offsets[v] ?? v * dtYears;
          if (trMeas.statusCodes[v] === VisitAttendanceCode.ATTENDED) {
            const mv = trMeasArr[v] ?? Number.NaN;
            const tv = trTrueArr[v] ?? Number.NaN;
            if (Number.isFinite(mv) && Number.isFinite(tv)) {
              obsTimes.push(dt);
              obsVals.push(mv);
              trueAttVals.push(tv);
              visitTreatedObsAcc[v]?.push(mv);
              visitTreatedTrueAcc[v]?.push(tv);
            }
          }
          if (cfMeas.statusCodes[v] === VisitAttendanceCode.ATTENDED) {
            const mv = cfMeasArr[v] ?? Number.NaN;
            const tv = cfTrueArr[v] ?? Number.NaN;
            if (Number.isFinite(mv) && Number.isFinite(tv)) {
              cfObsTimes.push(dt);
              cfObsVals.push(mv);
              cfTrueAttVals.push(tv);
              visitCfObsAcc[v]?.push(mv);
              visitCfTrueAcc[v]?.push(tv);
            }
          }
        }

        const observedSlope =
          obsTimes.length >= 2 ? computeOlsSlope(obsTimes, obsVals) : Number.NaN;
        const trueSlope =
          obsTimes.length >= 2 ? computeOlsSlope(obsTimes, trueAttVals) : Number.NaN;
        const counterfactualObservedSlope =
          cfObsTimes.length >= 2 ? computeOlsSlope(cfObsTimes, cfObsVals) : Number.NaN;
        const counterfactualTrueSlope =
          cfObsTimes.length >= 2 ? computeOlsSlope(cfObsTimes, cfTrueAttVals) : Number.NaN;

        if (Number.isFinite(observedSlope)) treatedObsSlopes.push(observedSlope);
        if (Number.isFinite(trueSlope)) treatedTrueSlopes.push(trueSlope);
        if (Number.isFinite(counterfactualObservedSlope)) {
          cfObsSlopesAll.push(counterfactualObservedSlope);
        }
        if (Number.isFinite(counterfactualTrueSlope)) {
          cfTrueSlopesAll.push(counterfactualTrueSlope);
        }
        if (Number.isFinite(observedSlope) && Number.isFinite(counterfactualObservedSlope)) {
          pairedTreatedObs.push(observedSlope);
          pairedCfObs.push(counterfactualObservedSlope);
        }
        if (Number.isFinite(trueSlope) && Number.isFinite(counterfactualTrueSlope)) {
          pairedTreatedTrue.push(trueSlope);
          pairedCfTrue.push(counterfactualTrueSlope);
        }

        participants.push({
          personId,
          arm: "treated",
          attendedCount: trMeas.attendedCount,
          observedSlope,
          trueSlope,
          counterfactualObservedSlope,
          counterfactualTrueSlope,
        });
      } else {
        obsTimes.length = 0;
        obsVals.length = 0;
        trueAttVals.length = 0;
        const cfTrueArr = cfTraj.byPhenotype[outcome];
        const cfMeasArr = cfMeas.byPhenotype[outcome];

        for (let v = 0; v < nVisits; v++) {
          const dt = offsets[v] ?? v * dtYears;
          if (cfMeas.statusCodes[v] === VisitAttendanceCode.ATTENDED) {
            const mv = cfMeasArr[v] ?? Number.NaN;
            const tv = cfTrueArr[v] ?? Number.NaN;
            if (Number.isFinite(mv) && Number.isFinite(tv)) {
              obsTimes.push(dt);
              obsVals.push(mv);
              trueAttVals.push(tv);
              visitControlObsAcc[v]?.push(mv);
              visitControlTrueAcc[v]?.push(tv);
            }
          }
        }

        const observedSlope =
          obsTimes.length >= 2 ? computeOlsSlope(obsTimes, obsVals) : Number.NaN;
        const trueSlope =
          obsTimes.length >= 2 ? computeOlsSlope(obsTimes, trueAttVals) : Number.NaN;
        if (Number.isFinite(observedSlope)) controlObsSlopes.push(observedSlope);
        if (Number.isFinite(trueSlope)) controlTrueSlopes.push(trueSlope);

        participants.push({
          personId,
          arm: "control",
          attendedCount: cfMeas.attendedCount,
          observedSlope,
          trueSlope,
          counterfactualObservedSlope: observedSlope,
          counterfactualTrueSlope: trueSlope,
        });
      }
    }

    const treatedObservedSlopeStats = computeDescriptiveStats(treatedObsSlopes);
    const controlObservedSlopeStats = computeDescriptiveStats(controlObsSlopes);
    const treatedTrueSlopeStats = computeDescriptiveStats(treatedTrueSlopes);
    const controlTrueSlopeStats = computeDescriptiveStats(controlTrueSlopes);
    const counterfactualTrueSlopeStats = computeDescriptiveStats(cfTrueSlopesAll);

    const welchTest = welchTTest(treatedObsSlopes, controlObsSlopes);
    const trueWelchTest = welchTTest(treatedTrueSlopes, controlTrueSlopes);
    const observedPairedTest = pairedTTest(pairedTreatedObs, pairedCfObs);
    const truePairedTest = pairedTTest(pairedTreatedTrue, pairedCfTrue);

    const counterfactualEffect: InterventionCounterfactualSummary = {
      enabled: config.cf,
      nPairedObserved: observedPairedTest.n,
      nPairedTrue: truePairedTest.n,
      meanDiffObserved: observedPairedTest.meanDiff,
      sdDiffObserved: observedPairedTest.sdDiff,
      meanDiffTrue: truePairedTest.meanDiff,
      sdDiffTrue: truePairedTest.sdDiff,
      observedPairedTest,
      truePairedTest,
    };

    const meanByVisit: InterventionVisitMeanPoint[] = [];
    for (let v = 0; v < nVisits; v++) {
      const trObs = computeDescriptiveStats(visitTreatedObsAcc[v] ?? []);
      const ctObs = computeDescriptiveStats(visitControlObsAcc[v] ?? []);
      const cfObs = computeDescriptiveStats(visitCfObsAcc[v] ?? []);
      const trTrue = computeDescriptiveStats(visitTreatedTrueAcc[v] ?? []);
      const ctTrue = computeDescriptiveStats(visitControlTrueAcc[v] ?? []);
      const cfTrue = computeDescriptiveStats(visitCfTrueAcc[v] ?? []);
      meanByVisit.push({
        visitIndex: v,
        yearsFromEntry: offsets[v] ?? v * dtYears,
        nTreatedAttended: trObs.n,
        nControlAttended: ctObs.n,
        meanTreatedObserved: trObs.mean,
        meanControlObserved: ctObs.mean,
        meanCounterfactualObserved: cfObs.mean,
        meanTreatedTrue: trTrue.mean,
        meanControlTrue: ctTrue.mean,
        meanCounterfactualTrue: cfTrue.mean,
      });
    }

    return {
      config: { ...config },
      allocationSeed: config.seed,
      outcome,
      totalParticipants,
      treatedCount: treatedList.length,
      controlCount: controlList.length,
      treatedIds: Int32Array.from(treatedList),
      controlIds: Int32Array.from(controlList),
      treatedObservedSlopeStats,
      controlObservedSlopeStats,
      treatedTrueSlopeStats,
      controlTrueSlopeStats,
      counterfactualTrueSlopeStats,
      welchTest,
      trueWelchTest,
      counterfactualEffect,
      meanByVisit,
      participants,
      treatedMask: isTreated,
      visitOffsets: offsets,
      treatedCohort,
      untreatedCohort,
      treatedMeasured,
      untreatedMeasured,
      summary: {
        kind: config.kind,
        efficacy: config.x,
        outcome,
        treatedCount: treatedList.length,
        controlCount: controlList.length,
        meanTreatedObservedSlope: treatedObservedSlopeStats.mean,
        meanControlObservedSlope: controlObservedSlopeStats.mean,
        meanCounterfactualTrueSlope: counterfactualTrueSlopeStats.mean,
        welchTStat: welchTest.tStat ?? Number.NaN,
        welchDf: welchTest.df ?? Number.NaN,
        welchPValue: welchTest.pValue ?? Number.NaN,
        cohensD: welchTest.cohensD ?? Number.NaN,
        counterfactualMeanDiffTrue: counterfactualEffect.meanDiffTrue,
        counterfactualMeanDiffObserved: counterfactualEffect.meanDiffObserved,
      },
    };
  },
};
