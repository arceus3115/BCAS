/**
 * Stage 2: Enrollment — Models recruitment source (`pop`, `clinic`, `vol`) and subgroup
 * volunteerism/participation multipliers (`dem`, `q`, `ses`, `vasc`, `old`, `men`)
 * to generate per-person enrollment probabilities and the eligible study-year pool.
 */

import {
  AGE_MIN,
  ClinicalStageCode,
  clamp,
  DEFAULT_ENROLLMENT_CONFIG,
  type EnrollmentConfig,
  type ParamDef,
  replayCohortSlots,
  StreamId,
  uniform01,
  type ValidationIssue,
} from "@bcas/core";
import { type StageContext, type StagePlugin, validateObjectAgainstSchema } from "./registry.ts";
import type { WorldStageOutput } from "./world.ts";

const SES_BOTTOM_THIRD_CUTOFF = -0.4307;
const ENROLL_LOOKBACK_YEARS = 5;

export const ENROLLMENT_PARAM_DEFS: readonly ParamDef[] = [
  {
    key: "rec",
    label: "Recruitment setting",
    type: "select",
    group: "enroll",
    default: DEFAULT_ENROLLMENT_CONFIG.rec,
    options: [
      { value: "pop", label: "Population sample" },
      { value: "clinic", label: "Memory clinic referrals" },
      { value: "vol", label: "Research volunteers" },
    ],
    description:
      "Sampling mechanism governing participation prior to inclusion/exclusion criteria.",
  },
  {
    key: "dem",
    label: "People with dementia",
    type: "number",
    group: "enroll",
    default: DEFAULT_ENROLLMENT_CONFIG.dem,
    min: 0,
    max: 100,
    step: 1,
    unit: "%",
    description: "Relative participation multiplier for individuals living with dementia.",
  },
  {
    key: "q",
    label: "People with MCI (CDR-SB > 0)",
    type: "number",
    group: "enroll",
    default: DEFAULT_ENROLLMENT_CONFIG.q,
    min: 0,
    max: 100,
    step: 1,
    unit: "%",
    description: "Relative participation multiplier for questionable/MCI individuals.",
  },
  {
    key: "ses",
    label: "Lower SES (bottom third)",
    type: "number",
    group: "enroll",
    default: DEFAULT_ENROLLMENT_CONFIG.ses,
    min: 0,
    max: 100,
    step: 1,
    unit: "%",
    description: "Relative participation multiplier for individuals with SES < -0.4307 SD.",
  },
  {
    key: "vasc",
    label: "Vascular risk",
    type: "number",
    group: "enroll",
    default: DEFAULT_ENROLLMENT_CONFIG.vasc,
    min: 0,
    max: 100,
    step: 1,
    unit: "%",
    description: "Relative participation multiplier for individuals with vascular risk.",
  },
  {
    key: "old",
    label: "Oldest old (age 90+)",
    type: "number",
    group: "enroll",
    default: DEFAULT_ENROLLMENT_CONFIG.old,
    min: 0,
    max: 100,
    step: 1,
    unit: "%",
    description: "Relative participation multiplier for individuals aged 90 and older.",
  },
  {
    key: "men",
    label: "Men",
    type: "number",
    group: "enroll",
    default: DEFAULT_ENROLLMENT_CONFIG.men,
    min: 0,
    max: 100,
    step: 1,
    unit: "%",
    description: "Relative participation multiplier for male participants.",
  },
];

export interface EnrollmentStageOutput {
  readonly config: EnrollmentConfig;
  readonly probabilities: Float32Array;
  readonly memChange5yZ: Float32Array;
  readonly enrolledMask: Uint8Array;
  readonly enrolledIds: Int32Array;
  readonly livingCount: number;
  readonly enrolledCount: number;
  readonly summary: Record<string, number | string | boolean>;
}

function sigmoid(x: number): number {
  if (x >= 0) {
    const z = Math.exp(-x);
    return 1 / (1 + z);
  }
  const z = Math.exp(x);
  return z / (1 + z);
}

/**
 * Compute standardized 5-year episodic memory change (`z` within 5-year age bands among
 * non-demented living individuals) needed for `"clinic"` and `"vol"` recruitment models.
 */
function computeFiveYearMemChangeZ(worldOut: WorldStageOutput): Float32Array {
  const { world } = worldOut;
  const count = world.count;
  const snap = world.snapshot;
  const zOut = new Float32Array(count);

  const livingIds: number[] = [];
  const dMem5 = new Float32Array(count);
  dMem5.fill(Number.NaN);

  for (let i = 0; i < count; i++) {
    if (snap.aliveAtStudyYear[i] === 1) {
      const age = snap.ageAtStudyYear[i] ?? -1;
      if (age >= AGE_MIN + ENROLL_LOOKBACK_YEARS) {
        livingIds.push(i);
      }
    }
  }

  if (livingIds.length === 0) return zOut;

  // 5-year age band accumulators (bands 0..24 covering ages up to 120)
  const MAX_BAND = 25;
  const bandCount = new Int32Array(MAX_BAND);
  const bandSum = new Float64Array(MAX_BAND);
  const bandSumSq = new Float64Array(MAX_BAND);

  replayCohortSlots(
    world,
    livingIds,
    (id) => snap.ageAtStudyYear[id] ?? AGE_MIN,
    (slots) => {
      const i = slots.personId;
      const age = snap.ageAtStudyYear[i] ?? AGE_MIN;
      const currSlot = age - AGE_MIN;
      const prevSlot = age - ENROLL_LOOKBACK_YEARS - AGE_MIN;
      if (slots.slotValid[currSlot] !== 1 || slots.slotValid[prevSlot] !== 1) return;
      const delta = (slots.episodicOut[currSlot] ?? 0) - (slots.episodicOut[prevSlot] ?? 0);
      dMem5[i] = delta;

      if (snap.dementiaFlag[i] !== 1) {
        const band = Math.min(MAX_BAND - 1, Math.max(0, Math.floor(age / 5)));
        bandCount[band] = (bandCount[band] ?? 0) + 1;
        bandSum[band] = (bandSum[band] ?? 0) + delta;
        bandSumSq[band] = (bandSumSq[band] ?? 0) + delta * delta;
      }
    },
  );

  const bandMean = new Float64Array(MAX_BAND);
  const bandSd = new Float64Array(MAX_BAND);
  for (let b = 0; b < MAX_BAND; b++) {
    const n = bandCount[b] ?? 0;
    if (n >= 2) {
      const mean = (bandSum[b] ?? 0) / n;
      const variance = Math.max(0, ((bandSumSq[b] ?? 0) - n * mean * mean) / (n - 1));
      bandMean[b] = mean;
      bandSd[b] = Math.sqrt(variance);
    }
  }

  for (let k = 0; k < livingIds.length; k++) {
    const i = livingIds[k] ?? 0;
    const delta = dMem5[i] ?? Number.NaN;
    if (!Number.isFinite(delta)) continue;
    const age = snap.ageAtStudyYear[i] ?? AGE_MIN;
    const band = Math.min(MAX_BAND - 1, Math.max(0, Math.floor(age / 5)));
    const sd = bandSd[band] ?? 0;
    if (sd > 1e-9) {
      zOut[i] = (delta - (bandMean[band] ?? 0)) / sd;
    }
  }

  return zOut;
}

export const enrollmentStage: StagePlugin<EnrollmentConfig, EnrollmentStageOutput> = {
  id: "enrollment",
  label: "Enrollment",
  dependsOn: ["world"],
  defaultConfig: { ...DEFAULT_ENROLLMENT_CONFIG },
  paramsSchema: ENROLLMENT_PARAM_DEFS,
  validateConfig(config: unknown): ValidationIssue[] {
    return validateObjectAgainstSchema(config, ENROLLMENT_PARAM_DEFS, "Enrollment");
  },
  execute(ctx: StageContext, config: EnrollmentConfig): EnrollmentStageOutput {
    const worldOut = ctx.getData<WorldStageOutput>("world");
    const { world } = worldOut;
    const count = world.count;
    const snap = world.snapshot;
    const pop = world.population;

    const probabilities = new Float32Array(count);
    const enrolledMask = new Uint8Array(count);
    const memChange5yZ =
      config.rec === "pop" ? new Float32Array(count) : computeFiveYearMemChangeZ(worldOut);

    const demMult = config.dem / 100;
    const qMult = config.q / 100;
    const sesMult = config.ses / 100;
    const vascMult = config.vasc / 100;
    const oldMult = config.old / 100;
    const menMult = config.men / 100;

    const enrolledList: number[] = [];
    let livingCount = 0;
    let sumProb = 0;
    let sumSes = 0;
    let vascCount = 0;
    let demCount = 0;
    let mciCount = 0;
    let femaleCount = 0;

    for (let i = 0; i < count; i++) {
      if (snap.aliveAtStudyYear[i] !== 1) continue;
      livingCount++;

      const ses = pop.familySes[i] ?? 0;
      const hasVasc = snap.vascularRiskFlag[i] === 1;
      const isDem = snap.dementiaFlag[i] === 1;
      const isMci = snap.clinicalStage[i] === ClinicalStageCode.MCI;
      const age = snap.ageAtStudyYear[i] ?? 0;
      const isMale = pop.sex[i] === 0;
      const z = memChange5yZ[i] ?? 0;

      let p = 1;
      if (config.rec === "clinic") {
        p = sigmoid(-1.5 * z - 1);
      } else if (config.rec === "vol") {
        p = Math.min(
          1,
          0.1 * Math.exp(0.6 * ses) * (hasVasc ? 0.5 : 1) * (1 + 9 * sigmoid(-1.5 * z - 1.5)),
        );
      }

      if (isDem) p *= demMult;
      if (isMci) p *= qMult;
      if (ses < SES_BOTTOM_THIRD_CUTOFF) p *= sesMult;
      if (hasVasc) p *= vascMult;
      if (age >= 90) p *= oldMult;
      if (isMale) p *= menMult;

      p = clamp(p, 0, 1);
      probabilities[i] = p;
      sumProb += p;

      if (p >= 1 || (p > 0 && uniform01(world.seed, StreamId.ENROLLMENT, i, 0) < p)) {
        enrolledMask[i] = 1;
        enrolledList.push(i);
        sumSes += ses;
        if (hasVasc) vascCount++;
        if (isDem) demCount++;
        if (isMci) mciCount++;
        if (!isMale) femaleCount++;
      }
    }

    const enrolledCount = enrolledList.length;
    const enrolledIds = Int32Array.from(enrolledList);

    return {
      config: { ...config },
      probabilities,
      memChange5yZ,
      enrolledMask,
      enrolledIds,
      livingCount,
      enrolledCount,
      summary: {
        recruitment: config.rec,
        livingCount,
        enrolledCount,
        enrollmentRatePct: livingCount > 0 ? (100 * enrolledCount) / livingCount : 0,
        meanProbability: livingCount > 0 ? sumProb / livingCount : 0,
        meanSesEnrolled: enrolledCount > 0 ? sumSes / enrolledCount : 0,
        vascularPctEnrolled: enrolledCount > 0 ? (100 * vascCount) / enrolledCount : 0,
        dementiaPctEnrolled: enrolledCount > 0 ? (100 * demCount) / enrolledCount : 0,
        mciPctEnrolled: enrolledCount > 0 ? (100 * mciCount) / enrolledCount : 0,
        femalePctEnrolled: enrolledCount > 0 ? (100 * femaleCount) / enrolledCount : 0,
      },
    };
  },
};
