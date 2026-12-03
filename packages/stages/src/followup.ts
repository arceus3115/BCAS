/**
 * Stage 6: Follow-up — Evaluates longitudinal multi-visit trajectories across the
 * selected cohort (`evaluateCohort`), applies `measureVisits` (error, saturating practice,
 * and selective missed visits/dropout), fits per-person OLS slopes on attended visits (`>= 2`),
 * and compares observed slopes vs. attended-true and full-alive-true slopes.
 */

import {
  type AnalysisConfig,
  type CohortTrajectories,
  DEFAULT_ANALYSIS_CONFIG,
  evaluateCohort,
  LONGITUDINAL_VAR_IDS,
  type LongitudinalVarId,
  type MeasuredCohortVisits,
  measureVisits,
  type ParamDef,
  type ValidationIssue,
  VisitAttendanceCode,
} from "@bcas/core";
import { validateAnalysisConfig } from "./analysis.ts";
import type { MeasurementStageOutput } from "./measurement.ts";
import type { StageContext, StagePlugin } from "./registry.ts";
import type { SelectionStageOutput } from "./selection.ts";
import { computeDescriptiveStats, computeOlsSlope, type DescriptiveStats } from "./stats.ts";
import type { WorldStageOutput } from "./world.ts";

export type FollowupStageConfig = AnalysisConfig;

export interface FollowupVisitMeanPoint {
  readonly visitIndex: number;
  readonly yearsFromEntry: number;
  readonly scheduledCount: number;
  readonly aliveCount: number;
  readonly attendedCount: number;
  readonly meanMeasured: number;
  readonly meanTrueAttended: number;
  readonly meanTrueAllAlive: number;
}

export interface FollowupAttendanceSummary {
  readonly totalParticipants: number;
  readonly visitsPerParticipant: number;
  readonly totalScheduledVisits: number;
  readonly attendedVisits: number;
  readonly missedVisits: number;
  readonly droppedVisits: number;
  readonly deadVisits: number;
  readonly attendanceRatePct: number;
  readonly dropoutParticipantPct: number;
  readonly insufficientVisitsCount: number;
}

export interface FollowupStageOutput {
  readonly config: FollowupStageConfig;
  readonly outcome: LongitudinalVarId;
  readonly years: number;
  readonly stepMonths: number;
  readonly visitsPerParticipant: number;
  readonly trueCohort: CohortTrajectories;
  readonly measuredVisits: MeasuredCohortVisits;
  readonly measuredSlopes: Float64Array;
  readonly trueAttendedSlopes: Float64Array;
  readonly trueAllAliveSlopes: Float64Array;
  readonly measuredSlopeStats: DescriptiveStats;
  readonly trueAttendedSlopeStats: DescriptiveStats;
  readonly trueAllAliveSlopeStats: DescriptiveStats;
  readonly practiceAndErrorBias: number;
  readonly attritionBias: number;
  readonly totalSlopeBias: number;
  readonly meanByVisit: readonly FollowupVisitMeanPoint[];
  readonly attendance: FollowupAttendanceSummary;
  readonly summary: Record<string, number | string | boolean>;
}

export const FOLLOWUP_PARAM_DEFS: readonly ParamDef[] = [
  {
    key: "ly",
    label: "Longitudinal outcome",
    type: "select",
    group: "followup",
    default: DEFAULT_ANALYSIS_CONFIG.ly,
    options: LONGITUDINAL_VAR_IDS.map((v) => ({ value: v, label: v })),
    description: "Phenotype tracked across follow-up visits.",
  },
  {
    key: "yrs",
    label: "Follow-up duration",
    type: "number",
    group: "followup",
    default: DEFAULT_ANALYSIS_CONFIG.yrs,
    min: 1,
    max: 30,
    step: 1,
    unit: "y",
    description: "Total longitudinal follow-up window in years.",
  },
  {
    key: "step",
    label: "Visit cadence",
    type: "number",
    group: "followup",
    default: DEFAULT_ANALYSIS_CONFIG.step,
    min: 1,
    max: 60,
    step: 1,
    unit: "mo",
    description: "Months between scheduled follow-up visits.",
  },
  {
    key: "lmeas",
    label: "Apply measurement error",
    type: "boolean",
    group: "followup",
    default: DEFAULT_ANALYSIS_CONFIG.lmeas,
    description: "Applies validity and occasion measurement error to follow-up visits.",
  },
  {
    key: "lprac",
    label: "Apply practice gains",
    type: "boolean",
    group: "followup",
    default: DEFAULT_ANALYSIS_CONFIG.lprac,
    description: "Applies saturating cognitive practice gains across attended visits.",
  },
];

export const followupStage: StagePlugin<FollowupStageConfig, FollowupStageOutput> = {
  id: "followup",
  label: "Follow-up",
  dependsOn: ["world", "selection", "measurement"],
  defaultConfig: { ...DEFAULT_ANALYSIS_CONFIG },
  paramsSchema: FOLLOWUP_PARAM_DEFS,
  validateConfig(config: unknown): ValidationIssue[] {
    return validateAnalysisConfig(config, "Follow-up");
  },
  execute(ctx: StageContext, config: FollowupStageConfig): FollowupStageOutput {
    const { world } = ctx.getData<WorldStageOutput>("world");
    const selection = ctx.getData<SelectionStageOutput>("selection");
    const measurement = ctx.getData<MeasurementStageOutput>("measurement");

    const dtYears = config.step / 12;
    const nVisits = Math.floor((config.yrs * 12) / config.step) + 1;
    const offsets = Array.from({ length: nVisits }, (_, v) => v * dtYears);
    const snap = world.snapshot;

    const trueCohort = evaluateCohort(world, selection.selectedIds, (id) => {
      const a0 = snap.ageAtStudyYear[id] ?? 70;
      return offsets.map((dt) => a0 + dt);
    });

    const applyBounds = config.lmeas || config.lprac;
    const measuredVisits = measureVisits(
      world,
      trueCohort,
      measurement.config.ms,
      measurement.config.mx,
      {
        stageSeed: 1,
        applyError: config.lmeas,
        applyPractice: config.lprac,
        applyDropout: measurement.config.mx.fu,
        applyBounds,
        moments: measurement.measured.moments,
      },
    );

    const nPeople = trueCohort.count;
    const outcome = config.ly;
    const measuredSlopes = new Float64Array(nPeople);
    const trueAttendedSlopes = new Float64Array(nPeople);
    const trueAllAliveSlopes = new Float64Array(nPeople);
    measuredSlopes.fill(Number.NaN);
    trueAttendedSlopes.fill(Number.NaN);
    trueAllAliveSlopes.fill(Number.NaN);

    const visitMeasAcc: number[][] = Array.from({ length: nVisits }, () => []);
    const visitTrueAttAcc: number[][] = Array.from({ length: nVisits }, () => []);
    const visitTrueAllAcc: number[][] = Array.from({ length: nVisits }, () => []);
    const visitAliveCounts = new Int32Array(nVisits);

    let attendedVisits = 0;
    let missedVisits = 0;
    let droppedVisits = 0;
    let deadVisits = 0;
    let dropoutParticipants = 0;
    let insufficientVisitsCount = 0;

    const attTimes: number[] = [];
    const attMeasVals: number[] = [];
    const attTrueVals: number[] = [];
    const aliveTimes: number[] = [];
    const aliveTrueVals: number[] = [];

    for (let idx = 0; idx < nPeople; idx++) {
      const traj = trueCohort.trajectories[idx];
      const meas = measuredVisits.byPerson[idx];
      const att = measuredVisits.attendance.byPerson[idx];
      if (!traj || !meas || !att) continue;
      if (att.droppedOut) dropoutParticipants++;

      attTimes.length = 0;
      attMeasVals.length = 0;
      attTrueVals.length = 0;
      aliveTimes.length = 0;
      aliveTrueVals.length = 0;

      const trueArr = traj.byPhenotype[outcome];
      const measArr = meas.byPhenotype[outcome];

      for (let v = 0; v < nVisits; v++) {
        const status = att.statusCodes[v] ?? VisitAttendanceCode.DEAD;
        const dt = offsets[v] ?? v * dtYears;
        const trueVal = trueArr[v] ?? Number.NaN;
        const measVal = measArr[v] ?? Number.NaN;

        if (traj.alive[v] === 1 && Number.isFinite(trueVal)) {
          visitAliveCounts[v] = (visitAliveCounts[v] ?? 0) + 1;
          visitTrueAllAcc[v]?.push(trueVal);
          aliveTimes.push(dt);
          aliveTrueVals.push(trueVal);
        }

        if (status === VisitAttendanceCode.ATTENDED) {
          attendedVisits++;
          if (Number.isFinite(measVal) && Number.isFinite(trueVal)) {
            attTimes.push(dt);
            attMeasVals.push(measVal);
            attTrueVals.push(trueVal);
            visitMeasAcc[v]?.push(measVal);
            visitTrueAttAcc[v]?.push(trueVal);
          }
        } else if (status === VisitAttendanceCode.MISSED) {
          missedVisits++;
        } else if (status === VisitAttendanceCode.DROPPED) {
          droppedVisits++;
        } else {
          deadVisits++;
        }
      }

      if (attTimes.length >= 2) {
        measuredSlopes[idx] = computeOlsSlope(attTimes, attMeasVals);
        trueAttendedSlopes[idx] = computeOlsSlope(attTimes, attTrueVals);
      } else {
        insufficientVisitsCount++;
      }
      if (aliveTimes.length >= 2) {
        trueAllAliveSlopes[idx] = computeOlsSlope(aliveTimes, aliveTrueVals);
      }
    }

    const measuredSlopeStats = computeDescriptiveStats(measuredSlopes);
    const trueAttendedSlopeStats = computeDescriptiveStats(trueAttendedSlopes);
    const trueAllAliveSlopeStats = computeDescriptiveStats(trueAllAliveSlopes);

    const practiceAndErrorBias = measuredSlopeStats.mean - trueAttendedSlopeStats.mean;
    const attritionBias = trueAttendedSlopeStats.mean - trueAllAliveSlopeStats.mean;
    const totalSlopeBias = measuredSlopeStats.mean - trueAllAliveSlopeStats.mean;

    const meanByVisit: FollowupVisitMeanPoint[] = [];
    for (let v = 0; v < nVisits; v++) {
      const mStats = computeDescriptiveStats(visitMeasAcc[v] ?? []);
      const taStats = computeDescriptiveStats(visitTrueAttAcc[v] ?? []);
      const allStats = computeDescriptiveStats(visitTrueAllAcc[v] ?? []);
      meanByVisit.push({
        visitIndex: v,
        yearsFromEntry: offsets[v] ?? v * dtYears,
        scheduledCount: nPeople,
        aliveCount: visitAliveCounts[v] ?? 0,
        attendedCount: mStats.n,
        meanMeasured: mStats.mean,
        meanTrueAttended: taStats.mean,
        meanTrueAllAlive: allStats.mean,
      });
    }

    const totalScheduledVisits = nPeople * nVisits;
    const attendance: FollowupAttendanceSummary = {
      totalParticipants: nPeople,
      visitsPerParticipant: nVisits,
      totalScheduledVisits,
      attendedVisits,
      missedVisits,
      droppedVisits,
      deadVisits,
      attendanceRatePct:
        totalScheduledVisits > 0 ? (100 * attendedVisits) / totalScheduledVisits : 0,
      dropoutParticipantPct: nPeople > 0 ? (100 * dropoutParticipants) / nPeople : 0,
      insufficientVisitsCount,
    };

    return {
      config: { ...config },
      outcome,
      years: config.yrs,
      stepMonths: config.step,
      visitsPerParticipant: nVisits,
      trueCohort,
      measuredVisits,
      measuredSlopes,
      trueAttendedSlopes,
      trueAllAliveSlopes,
      measuredSlopeStats,
      trueAttendedSlopeStats,
      trueAllAliveSlopeStats,
      practiceAndErrorBias,
      attritionBias,
      totalSlopeBias,
      meanByVisit,
      attendance,
      summary: {
        outcome,
        years: config.yrs,
        stepMonths: config.step,
        nParticipants: nPeople,
        nWithSlope: measuredSlopeStats.n,
        meanMeasuredSlope: measuredSlopeStats.mean,
        meanTrueAttendedSlope: trueAttendedSlopeStats.mean,
        meanTrueAllAliveSlope: trueAllAliveSlopeStats.mean,
        practiceAndErrorBias,
        attritionBias,
        totalSlopeBias,
        attendanceRatePct: attendance.attendanceRatePct,
      },
    };
  },
};
