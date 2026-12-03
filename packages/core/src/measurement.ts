/**
 * Downstream measurement & attrition transforms (`true` -> `measured`) for BCAS.
 * Strictly read-only with respect to `WorldState` and `LifeTrajectory`: never mutates
 * latent true values. Implements v104 validity (`r`), age/CDR/sex-scaled occasion error (`e70`),
 * saturating practice gains, instrument discretization/bounds (`msBound`), and selective
 * missed visits / dropout (`mxStatus`) using stateless keyed PRNG streams.
 */

import { clamp } from "./math.ts";
import type { PopulationStore, StudyYearSnapshot } from "./population.ts";
import { hashSeed, normal01, StreamId, uniform01 } from "./prng.ts";
import {
  createDefaultDropoutConfig,
  createDefaultMeasurementConfig,
  MEASUREMENT_SPEC_MAP,
  PHENOTYPE_IDS,
} from "./schema.ts";
import type {
  DropoutConfig,
  MeasurementConfig,
  MeasureRuleConfig,
  PhenotypeId,
  WorldState,
} from "./types.ts";
import type { CohortTrajectories } from "./world.ts";

const PHENOTYPE_COUNT = PHENOTYPE_IDS.length;
const PHENOTYPE_INDEX: Readonly<Record<PhenotypeId, number>> = {
  mem: 0,
  sem: 1,
  spd: 2,
  exe: 3,
  mot: 4,
  mmse: 5,
  cdr: 6,
  wba: 7,
  tiv: 8,
  hip: 9,
  ctx: 10,
  wmh: 11,
  amy: 12,
  ptau: 13,
  tau: 14,
};

const MEASUREMENT_SEED_DOMAIN = 0x4d454153; // "MEAS"

/** Phenotypes whose validity transform operates on the natural log scale (`MS_LOG`). */
export const MS_LOG_PHENOTYPES: ReadonlySet<PhenotypeId> = new Set(["ptau", "wmh"]);

/** Phenotypes whose `err` (`e70`) is expressed as a percentage of the latent value. */
export const MS_PCT_ERROR_PHENOTYPES: ReadonlySet<PhenotypeId> = new Set(["ptau"]);

/** Phenotypes where lower values represent better clinical/biological status (`dir = -1`). */
export const MS_NEGATIVE_BETTER_PHENOTYPES: ReadonlySet<PhenotypeId> = new Set([
  "cdr",
  "wmh",
  "amy",
  "ptau",
  "tau",
]);

/** Compact visit attendance status codes for TypedArray storage. */
export const VisitAttendanceCode = {
  ATTENDED: 0,
  MISSED: 1,
  DROPPED: 2,
  DEAD: 3,
} as const;

export type VisitAttendanceCode = (typeof VisitAttendanceCode)[keyof typeof VisitAttendanceCode];

export type VisitAttendanceStatus = "attended" | "missed" | "dropped" | "dead";

const ATTENDANCE_LABELS: readonly VisitAttendanceStatus[] = [
  "attended",
  "missed",
  "dropped",
  "dead",
];

export interface PhenotypeMoment {
  readonly mean: number;
  readonly sd: number;
  readonly count: number;
  readonly logScale: boolean;
}

export type PopulationPhenotypeMoments = Readonly<Record<PhenotypeId, PhenotypeMoment>>;

export interface ApplyMeasurementInput {
  readonly trueValue: number;
  readonly phenotype: PhenotypeId;
  readonly rule: MeasureRuleConfig;
  readonly age: number;
  readonly trueCdrSb: number;
  readonly isFemale: boolean;
  readonly moment?: PhenotypeMoment | undefined;
  readonly validityNormal?: number | undefined;
  readonly occasionNormal?: number | undefined;
  readonly practiceExposure?: number | undefined;
  readonly applyError?: boolean | undefined;
  readonly applyPractice?: boolean | undefined;
  readonly applyBounds?: boolean | undefined;
}

export interface MeasureSnapshotOptions {
  readonly stageSeed?: number;
  readonly applyError?: boolean;
  readonly applyPractice?: boolean;
  readonly applyBounds?: boolean;
  readonly phenotypes?: readonly PhenotypeId[];
  readonly moments?: PopulationPhenotypeMoments;
}

export interface MeasuredSnapshot {
  readonly count: number;
  readonly personIds: Int32Array;
  readonly stageSeed: number;
  readonly moments: PopulationPhenotypeMoments;
  readonly byPhenotype: Readonly<Record<PhenotypeId, Float32Array>>;
}

export interface VisitAttritionStepInput {
  readonly dropoutConfig: DropoutConfig;
  readonly dtYears: number;
  readonly age: number;
  readonly ses: number;
  readonly cogDeclineSinceEntry: number;
  readonly postEntryDementia: boolean;
}

export interface VisitAttritionProbabilities {
  readonly pDrop: number;
  readonly pMiss: number;
  readonly dropFactor: number;
  readonly missFactor: number;
}

export interface SimulateVisitAttendanceOptions {
  readonly stageSeed?: number;
  readonly enabled?: boolean;
}

export interface PersonVisitAttendance {
  readonly personId: number;
  readonly statusCodes: Uint8Array;
  readonly attendedCount: number;
  readonly missedCount: number;
  readonly droppedOut: boolean;
}

export interface CohortVisitAttendance {
  readonly count: number;
  readonly stageSeed: number;
  readonly byPerson: readonly PersonVisitAttendance[];
}

export interface MeasureVisitsOptions {
  readonly stageSeed?: number;
  readonly applyError?: boolean;
  readonly applyPractice?: boolean;
  readonly applyDropout?: boolean;
  readonly applyBounds?: boolean;
  readonly phenotypes?: readonly PhenotypeId[];
  readonly moments?: PopulationPhenotypeMoments;
}

export interface MeasuredPersonVisits {
  readonly personId: number;
  readonly ages: Float64Array;
  readonly statusCodes: Uint8Array;
  readonly attendedCount: number;
  readonly byPhenotype: Readonly<Record<PhenotypeId, Float32Array>>;
}

export interface MeasuredCohortVisits {
  readonly count: number;
  readonly stageSeed: number;
  readonly moments: PopulationPhenotypeMoments;
  readonly attendance: CohortVisitAttendance;
  readonly byPerson: readonly MeasuredPersonVisits[];
}

/** Combine world seed and stage seed into an isolated deterministic measurement seed. */
export function deriveMeasurementSeed(worldSeed: number, stageSeed = 1): number {
  return hashSeed(worldSeed, stageSeed, MEASUREMENT_SEED_DOMAIN);
}

/** True when phenotype `k` applies validity transformation on the natural-log scale. */
export function isLogScaledPhenotype(phenotype: PhenotypeId): boolean {
  return MS_LOG_PHENOTYPES.has(phenotype);
}

/** True when phenotype `k` specifies `err` (`e70`) as a percentage of the latent value. */
export function isPercentErrorPhenotype(phenotype: PhenotypeId): boolean {
  return MS_PCT_ERROR_PHENOTYPES.has(phenotype);
}

/** Practice direction: `-1` when lower values are better (`cdr, wmh, amy, ptau, tau`), else `+1`. */
export function getPracticeDirection(phenotype: PhenotypeId): 1 | -1 {
  return MS_NEGATIVE_BETTER_PHENOTYPES.has(phenotype) ? -1 : 1;
}

/** Schema upper bound `MS_PRU` for practice parameters (`p1`, `pc`) on `phenotype`. */
export function getPracticeUpperBound(phenotype: PhenotypeId): number {
  const spec = MEASUREMENT_SPEC_MAP.get(phenotype);
  if (!spec) {
    throw new RangeError(`Unknown phenotype id: ${phenotype}`);
  }
  return spec.pracMax;
}

/** Map compact attendance code (`0..3`) to human-readable status label. */
export function getVisitAttendanceLabel(code: number): VisitAttendanceStatus {
  return ATTENDANCE_LABELS[code] ?? "dead";
}

/**
 * Compute living `studyYear` population means and SDs (`mu_k`, `sigma_k`) for all 15 phenotypes
 * (on natural-log scale for `ptau` and `wmh`). Does not mutate `snapshot`.
 */
export function computePopulationPhenotypeMoments(
  snapshot: StudyYearSnapshot,
): PopulationPhenotypeMoments {
  const nTotal = snapshot.count;
  const alive = snapshot.aliveAtStudyYear;
  const out: Partial<Record<PhenotypeId, PhenotypeMoment>> = {};

  for (const pheno of PHENOTYPE_IDS) {
    const arr = snapshot.byPhenotype[pheno];
    const logScale = isLogScaledPhenotype(pheno);
    let count = 0;
    let mean = 0;
    let m2 = 0;

    for (let i = 0; i < nTotal; i++) {
      if (alive[i] !== 1) continue;
      const raw = arr[i] ?? Number.NaN;
      if (!Number.isFinite(raw)) continue;
      const val = logScale ? Math.log(Math.max(1e-9, raw)) : raw;
      count++;
      const delta = val - mean;
      mean += delta / count;
      const delta2 = val - mean;
      m2 += delta * delta2;
    }

    const sd = count >= 2 ? Math.sqrt(m2 / (count - 1)) : 0;
    out[pheno] = {
      mean: count > 0 ? mean : 0,
      sd,
      count,
      logScale,
    };
  }

  return out as PopulationPhenotypeMoments;
}

/**
 * Compute construct validity transform:
 * `s = mu + r * (t - mu) + sqrt(1 - r^2) * sigma * u_i`
 * (on natural-log scale for `ptau` and `wmh`, then exponentiated).
 */
export function computeValidityScore(
  trueValue: number,
  phenotype: PhenotypeId,
  rule: MeasureRuleConfig,
  moment: PhenotypeMoment | undefined,
  uValidity: number,
): number {
  if (!Number.isFinite(trueValue)) return Number.NaN;
  const r = clamp(rule.val, 0, 1);
  if (r >= 1 || !moment || moment.count < 2 || !Number.isFinite(moment.sd)) {
    return trueValue;
  }
  const logScale = isLogScaledPhenotype(phenotype);
  const v = logScale ? Math.log(Math.max(1e-9, trueValue)) : trueValue;
  const s =
    moment.mean + r * (v - moment.mean) + Math.sqrt(Math.max(0, 1 - r * r)) * moment.sd * uValidity;
  return logScale ? Math.exp(s) : s;
}

/**
 * Compute occasion-specific measurement error SD:
 * `SD_err = baseErr * ageFac^((age - 70)/10) * cdrFac^max(0, cdr) * (female ? sexFac : 1)`
 * where `baseErr` is `(err / 100) * max(0, x)` for `ptau` and `err` otherwise.
 */
export function computeOccasionErrorSd(
  valueAfterValidity: number,
  phenotype: PhenotypeId,
  rule: MeasureRuleConfig,
  age: number,
  trueCdrSb: number,
  isFemale: boolean,
): number {
  if (rule.err <= 0 || !Number.isFinite(valueAfterValidity)) return 0;
  const baseErr = isPercentErrorPhenotype(phenotype)
    ? (rule.err / 100) * Math.max(0, valueAfterValidity)
    : rule.err;
  if (baseErr <= 0) return 0;
  const ageMult = rule.age === 1 ? 1 : rule.age ** ((age - 70) / 10);
  const cdrMult = rule.cdr === 1 ? 1 : rule.cdr ** Math.max(0, trueCdrSb);
  const sexMult = isFemale ? rule.sex : 1;
  return baseErr * ageMult * cdrMult * sexMult;
}

/**
 * Compute cumulative decayed practice exposure `E = sum_{j < i} 2^(-dt / h)`
 * across prior attended visit times `j < i`.
 */
export function computePracticeExposure(
  visitTime: number,
  priorAttendedVisitTimes: readonly number[],
  halfLifeYears: number,
): number {
  if (priorAttendedVisitTimes.length === 0) return 0;
  const h = Math.max(0.1, halfLifeYears);
  let exposure = 0;
  for (let j = 0; j < priorAttendedVisitTimes.length; j++) {
    const prev = priorAttendedVisitTimes[j];
    if (prev === undefined || !Number.isFinite(prev)) continue;
    const dt = Math.max(0, visitTime - prev);
    exposure += 2 ** (-dt / h);
  }
  return exposure;
}

/**
 * Compute signed saturating practice gain:
 * `dir(k) * G * (1 - (1 - g1 / G)^E)` where `G = max(pc, g1)`.
 */
export function computePracticeGain(
  phenotype: PhenotypeId,
  rule: MeasureRuleConfig,
  exposure: number,
): number {
  if (exposure <= 0 || rule.p1 <= 0) return 0;
  const g1 = rule.p1;
  const ceiling = Math.max(rule.pc, g1);
  if (ceiling <= 0) return 0;
  const ratio = clamp(g1 / ceiling, 0, 1);
  const magnitude = ceiling * (1 - (1 - ratio) ** exposure);
  return getPracticeDirection(phenotype) * magnitude;
}

/**
 * Discretize and clamp measured phenotype values matching v104 `msBound`:
 * - `mmse`: whole integers `[0, 30]`
 * - `cdr`: half-point steps `[0, 18]`
 * - `ptau`, `wmh`: `>= 0.01`
 * - `wba`, `tiv`, `hip`, `ctx`, `tau`: `>= 0.001`
 * - cognitive domains and `amy`: unbounded (signed)
 */
export function applyMeasurementBounds(value: number, phenotype: PhenotypeId): number {
  if (!Number.isFinite(value)) return Number.NaN;
  switch (phenotype) {
    case "mmse":
      return clamp(Math.round(value), 0, 30);
    case "cdr":
      return clamp(Math.round(2 * value) / 2, 0, 18);
    case "ptau":
    case "wmh":
      return Math.max(0.01, value);
    case "wba":
    case "tiv":
    case "hip":
    case "ctx":
    case "tau":
      return Math.max(0.001, value);
    default:
      return value;
  }
}

/**
 * Pure single-observation downstream measurement transform:
 * 1. Validity (`r`)
 * 2. Occasion-specific error (`e70` scaled by age, true CDR-SB, and sex)
 * 3. Saturating practice gain
 * 4. Instrument discretization & bounds (`msBound`)
 */
export function applyMeasurement(input: ApplyMeasurementInput): number {
  const { trueValue, phenotype, rule } = input;
  if (!Number.isFinite(trueValue)) return Number.NaN;

  const doError = input.applyError !== false;
  const doPractice = input.applyPractice !== false;
  const doBounds = input.applyBounds !== false;

  let x = trueValue;
  if (doError) {
    x = computeValidityScore(trueValue, phenotype, rule, input.moment, input.validityNormal ?? 0);
    const sdErr = computeOccasionErrorSd(
      x,
      phenotype,
      rule,
      input.age,
      input.trueCdrSb,
      input.isFemale,
    );
    if (sdErr > 0) {
      x += sdErr * (input.occasionNormal ?? 0);
    }
  }

  if (doPractice && (input.practiceExposure ?? 0) > 0) {
    x += computePracticeGain(phenotype, rule, input.practiceExposure ?? 0);
  }

  return doBounds ? applyMeasurementBounds(x, phenotype) : x;
}

/**
 * Measure a cross-sectional snapshot at `world.studyYear` for `personIds` (or the entire
 * population when `personIds` is omitted). Never mutates `world.snapshot` or `world.population`.
 */
export function measureSnapshot(
  world: WorldState,
  personIds?: readonly number[] | Int32Array | Uint32Array,
  measureConfig: MeasurementConfig = createDefaultMeasurementConfig(),
  options?: MeasureSnapshotOptions,
): MeasuredSnapshot {
  const stageSeed = options?.stageSeed ?? 1;
  const measSeed = deriveMeasurementSeed(world.seed, stageSeed);
  const moments = options?.moments ?? computePopulationPhenotypeMoments(world.snapshot);
  const phenotypes = options?.phenotypes ?? PHENOTYPE_IDS;
  const applyError = options?.applyError !== false;
  const applyBounds = options?.applyBounds !== false;

  const useAll = personIds === undefined;
  const count = useAll ? world.count : personIds.length;
  const idsOut = new Int32Array(count);
  const buffers: Record<string, Float32Array> = {};
  for (const pheno of PHENOTYPE_IDS) {
    const arr = new Float32Array(count);
    arr.fill(Number.NaN);
    buffers[pheno] = arr;
  }

  const snap = world.snapshot;
  const pop = world.population;

  for (let idx = 0; idx < count; idx++) {
    const personId = useAll ? idx : (personIds[idx] ?? -1);
    idsOut[idx] = personId;
    if (personId < 0 || personId >= world.count) continue;
    if (snap.aliveAtStudyYear[personId] !== 1) continue;

    const age = snap.ageAtStudyYear[personId] ?? 70;
    const cdrSb = snap.cdrSb[personId] ?? 0;
    const isFemale = pop.sex[personId] === 1;

    for (let pIdx = 0; pIdx < phenotypes.length; pIdx++) {
      const pheno = phenotypes[pIdx];
      if (pheno === undefined) continue;
      const trueVal = snap.byPhenotype[pheno][personId] ?? Number.NaN;
      if (!Number.isFinite(trueVal)) continue;

      const rule = measureConfig[pheno];
      const varIdx = PHENOTYPE_INDEX[pheno];
      const uVal =
        applyError && rule.val < 1
          ? normal01(measSeed, StreamId.MEASUREMENT_ERROR, personId, varIdx)
          : 0;
      const zOcc =
        applyError && rule.err > 0
          ? normal01(measSeed, StreamId.MEASUREMENT_OCCASION, personId, varIdx)
          : 0;

      const measured = applyMeasurement({
        trueValue: trueVal,
        phenotype: pheno,
        rule,
        age,
        trueCdrSb: cdrSb,
        isFemale,
        moment: moments[pheno],
        validityNormal: uVal,
        occasionNormal: zOcc,
        practiceExposure: 0,
        applyError,
        applyPractice: false,
        applyBounds,
      });

      const outArr = buffers[pheno];
      if (outArr) outArr[idx] = measured;
    }
  }

  return {
    count,
    personIds: idsOut,
    stageSeed,
    moments,
    byPhenotype: buffers as unknown as Readonly<Record<PhenotypeId, Float32Array>>,
  };
}

/**
 * Selective missed-visit / dropout hazard multiplier:
 * `kAge^((age - 70)/10) * kSes^(-ses) * kDec^max(0, dec) * (nd ? kDem : 1)`.
 */
export function computeAttritionFactor(
  kAge: number,
  kSes: number,
  kDec: number,
  kDem: number,
  age: number,
  ses: number,
  cogDeclineSinceEntry: number,
  postEntryDementia: boolean,
): number {
  const ageTerm = kAge ** ((age - 70) / 10);
  const sesTerm = kSes ** -ses;
  const decTerm = kDec ** Math.max(0, cogDeclineSinceEntry);
  const demTerm = postEntryDementia ? kDem : 1;
  return ageTerm * sesTerm * decTerm * demTerm;
}

/**
 * Evaluate interval dropout probability `pDrop` and per-visit miss probability `pMiss`
 * for a post-entry scheduled visit (`i > 0`) while alive.
 */
export function evaluateVisitAttritionStep(
  input: VisitAttritionStepInput,
): VisitAttritionProbabilities {
  const { dropoutConfig: mx, dtYears, age, ses, cogDeclineSinceEntry, postEntryDementia } = input;
  const dropFactor = computeAttritionFactor(
    mx.dropAge,
    mx.dropSes,
    mx.dropDec,
    mx.dropDem,
    age,
    ses,
    cogDeclineSinceEntry,
    postEntryDementia,
  );
  const missFactor = computeAttritionFactor(
    mx.missAge,
    mx.missSes,
    mx.missDec,
    mx.missDem,
    age,
    ses,
    cogDeclineSinceEntry,
    postEntryDementia,
  );

  let pDrop = 0;
  if (mx.drop > 0 && dtYears > 0) {
    if (mx.drop >= 100) {
      pDrop = 1;
    } else {
      const lamDrop = -Math.log(1 - mx.drop / 100);
      pDrop = clamp(1 - Math.exp(-lamDrop * dropFactor * dtYears), 0, 1);
    }
  }

  let pMiss = 0;
  if (mx.miss > 0) {
    if (mx.miss >= 100) {
      pMiss = 1;
    } else {
      const om = (mx.miss / (100 - mx.miss)) * missFactor;
      pMiss = clamp(om / (1 + om), 0, 1);
    }
  }

  return { pDrop, pMiss, dropFactor, missFactor };
}

function simulateSinglePersonAttendance(
  personId: number,
  ages: Float64Array,
  alive: Uint8Array,
  dementiaFlag: Uint8Array,
  globalCog: Float32Array,
  pop: Pick<PopulationStore, "familySes" | "dementiaOnsetAge">,
  dropoutConfig: DropoutConfig,
  measSeed: number,
  enabled: boolean,
): PersonVisitAttendance {
  const len = ages.length;
  const statusCodes = new Uint8Array(len);
  if (len === 0) {
    return {
      personId,
      statusCodes,
      attendedCount: 0,
      missedCount: 0,
      droppedOut: false,
    };
  }

  if (alive[0] !== 1) {
    statusCodes.fill(VisitAttendanceCode.DEAD);
    return {
      personId,
      statusCodes,
      attendedCount: 0,
      missedCount: 0,
      droppedOut: false,
    };
  }

  statusCodes[0] = VisitAttendanceCode.ATTENDED;
  let attendedCount = 1;
  let missedCount = 0;
  let droppedOut = false;

  const ses = pop.familySes[personId] ?? 0;
  const demEntry = dementiaFlag[0] === 1;
  const demAge = pop.dementiaOnsetAge[personId] ?? Number.NaN;
  const gEntry = globalCog[0] ?? 0;

  for (let v = 1; v < len; v++) {
    if (alive[v] !== 1) {
      statusCodes[v] = VisitAttendanceCode.DEAD;
      continue;
    }
    if (droppedOut) {
      statusCodes[v] = VisitAttendanceCode.DROPPED;
      continue;
    }

    if (!enabled || (dropoutConfig.miss <= 0 && dropoutConfig.drop <= 0)) {
      statusCodes[v] = VisitAttendanceCode.ATTENDED;
      attendedCount++;
      continue;
    }

    const age = ages[v] ?? 70;
    const prevAge = ages[v - 1] ?? age;
    const dtYears = Math.max(0, age - prevAge);
    const gCurr = globalCog[v] ?? gEntry;
    const dec = Math.max(0, gEntry - gCurr);
    const postEntryDementia =
      !demEntry && Number.isFinite(demAge) && Math.floor(age + 1e-9) >= demAge;

    const { pDrop, pMiss } = evaluateVisitAttritionStep({
      dropoutConfig,
      dtYears,
      age,
      ses,
      cogDeclineSinceEntry: dec,
      postEntryDementia,
    });

    if (pDrop > 0 && uniform01(measSeed, StreamId.DROPOUT, personId, v * 2) < pDrop) {
      droppedOut = true;
      statusCodes[v] = VisitAttendanceCode.DROPPED;
      continue;
    }

    if (pMiss > 0 && uniform01(measSeed, StreamId.DROPOUT, personId, v * 2 + 1) < pMiss) {
      statusCodes[v] = VisitAttendanceCode.MISSED;
      missedCount++;
      continue;
    }

    statusCodes[v] = VisitAttendanceCode.ATTENDED;
    attendedCount++;
  }

  return {
    personId,
    statusCodes,
    attendedCount,
    missedCount,
    droppedOut,
  };
}

/**
 * Simulate deterministic per-visit attendance (`attended`, `missed`, `dropped`, `dead`) across
 * a cohort trajectory without mutating `world` or `cohort`.
 */
export function simulateCohortVisitAttendance(
  world: WorldState,
  cohort: CohortTrajectories,
  dropoutConfig: DropoutConfig = createDefaultDropoutConfig(),
  options?: SimulateVisitAttendanceOptions,
): CohortVisitAttendance {
  const stageSeed = options?.stageSeed ?? 1;
  const enabled = options?.enabled !== false;
  const measSeed = deriveMeasurementSeed(world.seed, stageSeed);
  const byPerson: PersonVisitAttendance[] = new Array<PersonVisitAttendance>(cohort.count);

  for (let idx = 0; idx < cohort.count; idx++) {
    const traj = cohort.trajectories[idx];
    if (!traj) continue;
    byPerson[idx] = simulateSinglePersonAttendance(
      traj.personId,
      traj.ages,
      traj.alive,
      traj.dementiaFlag,
      traj.globalCog,
      world.population,
      dropoutConfig,
      measSeed,
      enabled,
    );
  }

  return {
    count: cohort.count,
    stageSeed,
    byPerson,
  };
}

/**
 * Measure longitudinal visit trajectories across a cohort (`evaluateCohort` output), applying
 * selective attrition, fixed person-variable validity `r`, occasion error `e70`, saturating
 * practice gains across attended visits, and `msBound` discretization/clamping.
 * Strictly read-only on `world` and `cohort`.
 */
export function measureVisits(
  world: WorldState,
  cohort: CohortTrajectories,
  measureConfig: MeasurementConfig = createDefaultMeasurementConfig(),
  dropoutConfig: DropoutConfig = createDefaultDropoutConfig(),
  options?: MeasureVisitsOptions,
): MeasuredCohortVisits {
  const stageSeed = options?.stageSeed ?? 1;
  const measSeed = deriveMeasurementSeed(world.seed, stageSeed);
  const applyError = options?.applyError !== false;
  const applyPractice = options?.applyPractice !== false;
  const applyDropout = options?.applyDropout !== false;
  const applyBounds = options?.applyBounds !== false;
  const phenotypes = options?.phenotypes ?? PHENOTYPE_IDS;
  const moments = options?.moments ?? computePopulationPhenotypeMoments(world.snapshot);

  const attendance = simulateCohortVisitAttendance(world, cohort, dropoutConfig, {
    stageSeed,
    enabled: applyDropout,
  });

  const pop = world.population;
  const byPerson: MeasuredPersonVisits[] = new Array<MeasuredPersonVisits>(cohort.count);
  const attendedTimes: number[] = [];

  for (let idx = 0; idx < cohort.count; idx++) {
    const traj = cohort.trajectories[idx];
    const att = attendance.byPerson[idx];
    if (!traj || !att) continue;

    const personId = traj.personId;
    const nVisits = traj.ages.length;
    const isFemale = pop.sex[personId] === 1;

    const buffers: Record<string, Float32Array> = {};
    for (const pheno of PHENOTYPE_IDS) {
      const arr = new Float32Array(nVisits);
      arr.fill(Number.NaN);
      buffers[pheno] = arr;
    }

    for (let pIdx = 0; pIdx < phenotypes.length; pIdx++) {
      const pheno = phenotypes[pIdx];
      if (pheno === undefined) continue;
      const rule = measureConfig[pheno];
      const varIdx = PHENOTYPE_INDEX[pheno];
      const trueSeries = traj.byPhenotype[pheno];
      const outSeries = buffers[pheno];
      if (!outSeries) continue;

      const uVal =
        applyError && rule.val < 1
          ? normal01(measSeed, StreamId.MEASUREMENT_ERROR, personId, varIdx)
          : 0;
      const hasPractice = applyPractice && rule.p1 > 0;
      attendedTimes.length = 0;

      for (let v = 0; v < nVisits; v++) {
        if (att.statusCodes[v] !== VisitAttendanceCode.ATTENDED) {
          continue;
        }
        const age = traj.ages[v] ?? 70;
        const trueVal = trueSeries[v] ?? Number.NaN;
        if (!Number.isFinite(trueVal)) continue;

        const exposure = hasPractice ? computePracticeExposure(age, attendedTimes, rule.ph) : 0;
        const zOcc =
          applyError && rule.err > 0
            ? normal01(
                measSeed,
                StreamId.MEASUREMENT_OCCASION,
                personId,
                v * PHENOTYPE_COUNT + varIdx,
              )
            : 0;

        outSeries[v] = applyMeasurement({
          trueValue: trueVal,
          phenotype: pheno,
          rule,
          age,
          trueCdrSb: traj.cdrSb[v] ?? 0,
          isFemale,
          moment: moments[pheno],
          validityNormal: uVal,
          occasionNormal: zOcc,
          practiceExposure: exposure,
          applyError,
          applyPractice,
          applyBounds,
        });

        if (hasPractice) {
          attendedTimes.push(age);
        }
      }
    }

    byPerson[idx] = {
      personId,
      ages: Float64Array.from(traj.ages),
      statusCodes: att.statusCodes,
      attendedCount: att.attendedCount,
      byPhenotype: buffers as unknown as Readonly<Record<PhenotypeId, Float32Array>>,
    };
  }

  return {
    count: cohort.count,
    stageSeed,
    moments,
    attendance,
    byPerson,
  };
}
