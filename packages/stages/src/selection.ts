/**
 * Stage 3: Selection — Deterministic cohort selection using keyed PRNG (`StreamId.SELECTION`),
 * target `N` quota, age band `[lo, hi]`, `% women` quota, and explicit `criterionBasis: "true" | "measured"`.
 * Supports all 12 v104 presets plus `nondemented`, `biomarker_negative`, `superager`, `maintainer`,
 * `slope_maintainer`, and `a4_like`.
 */

import {
  A_POS_CL,
  AGE_MAX,
  AGE_MIN,
  applyMeasurement,
  classifySuperAgersNwRule,
  computePopulationPhenotypeMoments,
  createDefaultMeasurementConfig,
  createDefaultSelectionConfig,
  deriveMeasurementSeed,
  getCdrGlobalScore,
  hashSeed,
  LONGITUDINAL_VAR_IDS,
  type LongitudinalVarId,
  type MeasuredSnapshot,
  type MeasurementConfig,
  normal01,
  type ParamDef,
  PHENOTYPE_IDS,
  type PhenotypeId,
  type PopulationPhenotypeMoments,
  replayCohortSlots,
  type SelectionCriteriaValue,
  type SelectionStrategyId,
  StreamId,
  T_POS_SUVR,
  uniform01,
  type ValidationIssue,
  type WorldState,
} from "@bcas/core";
import type { EnrollmentStageOutput } from "./enrollment.ts";
import {
  collectUnknownKeyIssues,
  isPlainRecord,
  type StageContext,
  type StagePlugin,
} from "./registry.ts";
import { computeDescriptiveStats } from "./stats.ts";
import type { WorldStageOutput } from "./world.ts";

const SELECTION_DOMAIN = 0x53454c45; // "SELE"
const SELECTION_SCREEN_DOMAIN = 0x5343524e; // "SCRN"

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

export type SelectionPresetId =
  | SelectionStrategyId
  | "nondemented"
  | "biomarker_negative"
  | "superager"
  | "maintainer"
  | "slope_maintainer"
  | "a4_like";

export interface SelectionStageConfig {
  strat: SelectionPresetId;
  seed: number;
  y: LongitudinalVarId | null;
  q: Record<string, Record<string, SelectionCriteriaValue>>;
  meas: boolean;
  criterionBasis?: "true" | "measured";
}

export interface SelectionStageOutput {
  readonly preset: SelectionPresetId;
  readonly strategy: SelectionStrategyId | "slope_maintainer";
  readonly criterionBasis: "true" | "measured";
  readonly seed: number;
  readonly targetN: number;
  readonly targetWomenPct: number;
  readonly ageMin: number;
  readonly ageMax: number;
  readonly eligibleCount: number;
  readonly selectedCount: number;
  readonly selectedIds: Int32Array;
  readonly selectedMask: Uint8Array;
  readonly eligibleIds: Int32Array;
  readonly screeningMeasured: MeasuredSnapshot | null;
  readonly summary: Record<string, number | string | boolean>;
}

const CANONICAL_STRATEGY_SET: ReadonlySet<string> = new Set([
  "random",
  "nondem",
  "peers",
  "super",
  "maint",
  "resil",
  "resist",
  "escape",
  "a4",
  "taupos",
  "mci",
  "dementia",
]);

const ALIAS_TO_CANONICAL: Readonly<Record<string, SelectionStrategyId>> = {
  nondemented: "nondem",
  biomarker_negative: "nondem",
  superager: "super",
  maintainer: "maint",
  slope_maintainer: "maint",
  a4_like: "a4",
};

export const SELECTION_PRESET_IDS: readonly SelectionPresetId[] = [
  "random",
  "nondem",
  "nondemented",
  "biomarker_negative",
  "peers",
  "super",
  "superager",
  "maint",
  "maintainer",
  "slope_maintainer",
  "resil",
  "resist",
  "escape",
  "a4",
  "a4_like",
  "taupos",
  "mci",
  "dementia",
];

const SELECTION_Y_SET: ReadonlySet<string> = new Set(
  LONGITUDINAL_VAR_IDS.filter((v) => v !== "mot"),
);

export const SELECTION_PARAM_DEFS: readonly ParamDef[] = [
  {
    key: "strat",
    label: "Selection preset",
    type: "select",
    group: "selection",
    default: "random",
    options: SELECTION_PRESET_IDS.map((id) => ({ value: id, label: id })),
    description: "Cohort sampling strategy or clinical trial inclusion rule.",
  },
  {
    key: "seed",
    label: "Selection PRNG seed",
    type: "number",
    group: "selection",
    default: 1,
    min: 0,
    max: 1_000_000_000,
    step: 1,
    integer: true,
    description: "Deterministic PRNG seed for quota sampling and screening occasion draws.",
  },
  {
    key: "meas",
    label: "Select on measured values",
    type: "boolean",
    group: "selection",
    default: false,
    description: "When true, inclusion criteria are evaluated on error-prone measured phenotypes.",
  },
];

export interface SelectionPresetOverrides {
  readonly seed?: number;
  readonly criterionBasis?: "true" | "measured";
  readonly y?: LongitudinalVarId | null;
  readonly criteria?: Record<string, SelectionCriteriaValue>;
}

/**
 * Resolve preset aliases (`nondemented`, `biomarker_negative`, `superager`, `maintainer`,
 * `slope_maintainer`, `a4_like`) to canonical strategy + merged criteria dictionary.
 */
export function resolveSelectionCriteria(config: SelectionStageConfig): {
  readonly canonical: SelectionStrategyId;
  readonly isSlopeMaintainer: boolean;
  readonly isBiomarkerNegative: boolean;
  readonly criterionBasis: "true" | "measured";
  readonly criteria: Record<string, SelectionCriteriaValue>;
} {
  const defaults = createDefaultSelectionConfig();
  const strat = config.strat;
  const isSlopeMaintainer = strat === "slope_maintainer";
  const isBiomarkerNegative = strat === "biomarker_negative";
  const canonical: SelectionStrategyId = CANONICAL_STRATEGY_SET.has(strat)
    ? (strat as SelectionStrategyId)
    : (ALIAS_TO_CANONICAL[strat] ?? "random");

  const baseDefaults = defaults.q[canonical] ?? {};
  const fromCanonical = config.q[canonical] ?? {};
  const fromAlias = strat !== canonical ? (config.q[strat] ?? {}) : {};
  const merged: Record<string, SelectionCriteriaValue> = {
    ...baseDefaults,
    ...(isBiomarkerNegative ? { bneg: true } : {}),
    ...fromCanonical,
    ...fromAlias,
  };

  const criterionBasis: "true" | "measured" =
    config.criterionBasis ?? (config.meas ? "measured" : "true");

  return {
    canonical,
    isSlopeMaintainer,
    isBiomarkerNegative,
    criterionBasis,
    criteria: merged,
  };
}

/** Construct a ready-to-use `SelectionStageConfig` for any preset or alias. */
export function createSelectionPresetConfig(
  preset: SelectionPresetId,
  overrides?: SelectionPresetOverrides,
): SelectionStageConfig {
  const base = createDefaultSelectionConfig();
  const criterionBasis = overrides?.criterionBasis ?? (base.meas ? "measured" : "true");
  const meas = criterionBasis === "measured";
  const out: SelectionStageConfig = {
    strat: preset,
    seed: overrides?.seed ?? base.seed,
    y: overrides?.y !== undefined ? overrides.y : base.y,
    q: structuredClone(base.q),
    meas,
    criterionBasis,
  };

  const canonical = CANONICAL_STRATEGY_SET.has(preset)
    ? (preset as SelectionStrategyId)
    : (ALIAS_TO_CANONICAL[preset] ?? "random");

  if (preset === "biomarker_negative") {
    out.q.nondem = { ...(out.q.nondem ?? {}), bneg: true };
  }
  if (overrides?.criteria) {
    out.q[canonical] = { ...(out.q[canonical] ?? {}), ...overrides.criteria };
    if (preset !== canonical) {
      out.q[preset] = { ...(out.q[canonical] ?? {}), ...overrides.criteria };
    }
  }
  return out;
}

function validateSelectionConfig(raw: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isPlainRecord(raw)) {
    issues.push({
      path: "",
      code: "INVALID_TYPE",
      message: "Selection config must be a plain object.",
      severity: "error",
    });
    return issues;
  }

  collectUnknownKeyIssues(
    raw,
    new Set(["strat", "seed", "y", "q", "meas", "criterionBasis"]),
    issues,
  );

  if (
    typeof raw.strat !== "string" ||
    !SELECTION_PRESET_IDS.includes(raw.strat as SelectionPresetId)
  ) {
    issues.push({
      path: "strat",
      code: "INVALID_OPTION",
      message: `Selection strat must be one of [${SELECTION_PRESET_IDS.join(", ")}].`,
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
      message: "Selection seed must be an integer in [0, 1000000000].",
      severity: "error",
    });
  }

  if (typeof raw.meas !== "boolean") {
    issues.push({
      path: "meas",
      code: "INVALID_TYPE",
      message: "Selection meas must be a boolean.",
      severity: "error",
    });
  }

  if (
    raw.criterionBasis !== undefined &&
    raw.criterionBasis !== "true" &&
    raw.criterionBasis !== "measured"
  ) {
    issues.push({
      path: "criterionBasis",
      code: "INVALID_OPTION",
      message: 'Selection criterionBasis must be "true" or "measured".',
      severity: "error",
    });
  }

  if (raw.y !== null && (typeof raw.y !== "string" || !SELECTION_Y_SET.has(raw.y))) {
    issues.push({
      path: "y",
      code: "INVALID_OPTION",
      message: "Selection y must be null or a valid longitudinal phenotype id.",
      severity: "error",
    });
  }

  if (!isPlainRecord(raw.q)) {
    issues.push({
      path: "q",
      code: "INVALID_TYPE",
      message: "Selection q must be a preset criteria dictionary.",
      severity: "error",
    });
    return issues;
  }

  if (
    typeof raw.strat === "string" &&
    SELECTION_PRESET_IDS.includes(raw.strat as SelectionPresetId)
  ) {
    const resolved = resolveSelectionCriteria(raw as unknown as SelectionStageConfig);
    const nVal = resolved.criteria.n;
    if (typeof nVal !== "number" || !Number.isInteger(nVal) || nVal < 1 || nVal > 50_000) {
      issues.push({
        path: `q.${raw.strat}.n`,
        code: "OUT_OF_RANGE",
        message: "Selection quota n must be an integer in [1, 50000].",
        severity: "error",
      });
    }
    const womenVal = resolved.criteria.women;
    if (
      typeof womenVal !== "number" ||
      !Number.isFinite(womenVal) ||
      womenVal < 0 ||
      womenVal > 100
    ) {
      issues.push({
        path: `q.${raw.strat}.women`,
        code: "OUT_OF_RANGE",
        message: "Selection women percentage must be in [0, 100].",
        severity: "error",
      });
    }
    const lo = resolved.criteria.lo;
    const hi = resolved.criteria.hi;
    if (
      lo !== null &&
      (typeof lo !== "number" || !Number.isFinite(lo) || lo < AGE_MIN || lo > AGE_MAX)
    ) {
      issues.push({
        path: `q.${raw.strat}.lo`,
        code: "OUT_OF_RANGE",
        message: `Selection min age lo must be null or in [${AGE_MIN}, ${AGE_MAX}].`,
        severity: "error",
      });
    }
    if (
      hi !== null &&
      (typeof hi !== "number" || !Number.isFinite(hi) || hi < AGE_MIN || hi > AGE_MAX)
    ) {
      issues.push({
        path: `q.${raw.strat}.hi`,
        code: "OUT_OF_RANGE",
        message: `Selection max age hi must be null or in [${AGE_MIN}, ${AGE_MAX}].`,
        severity: "error",
      });
    }
    if (typeof lo === "number" && typeof hi === "number" && lo > hi) {
      issues.push({
        path: `q.${raw.strat}.lo`,
        code: "AGE_RANGE_INVALID",
        message: `Selection min age lo (${lo}) cannot exceed max age hi (${hi}).`,
        severity: "error",
      });
    }
  }

  return issues;
}

function readCriteriaNum(
  criteria: Record<string, SelectionCriteriaValue>,
  key: string,
  fallback: number,
): number {
  const v = criteria[key];
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function readCriteriaBool(
  criteria: Record<string, SelectionCriteriaValue>,
  key: string,
  fallback: boolean,
): boolean {
  const v = criteria[key];
  return typeof v === "boolean" ? v : fallback;
}

function readCriteriaStr(
  criteria: Record<string, SelectionCriteriaValue>,
  key: string,
  fallback: string,
): string {
  const v = criteria[key];
  return typeof v === "string" ? v : fallback;
}

function resolveMeasurementConfigFromContext(ctx: StageContext): MeasurementConfig {
  const rawMeas = ctx.configs.measurement;
  if (isPlainRecord(rawMeas) && isPlainRecord(rawMeas.ms)) {
    const defaults = createDefaultMeasurementConfig();
    const out: Record<string, (typeof defaults)["mem"]> = {};
    let valid = true;
    for (const pheno of PHENOTYPE_IDS) {
      const rule = rawMeas.ms[pheno];
      if (!isPlainRecord(rule)) {
        valid = false;
        break;
      }
      out[pheno] = {
        err: typeof rule.err === "number" ? rule.err : defaults[pheno].err,
        age: typeof rule.age === "number" ? rule.age : defaults[pheno].age,
        cdr: typeof rule.cdr === "number" ? rule.cdr : defaults[pheno].cdr,
        sex: typeof rule.sex === "number" ? rule.sex : defaults[pheno].sex,
        val: typeof rule.val === "number" ? rule.val : defaults[pheno].val,
        p1: typeof rule.p1 === "number" ? rule.p1 : defaults[pheno].p1,
        pc: typeof rule.pc === "number" ? rule.pc : defaults[pheno].pc,
        ph: typeof rule.ph === "number" ? rule.ph : defaults[pheno].ph,
      };
    }
    if (valid) return out as unknown as MeasurementConfig;
  }
  return createDefaultMeasurementConfig();
}

/**
 * Perform cross-sectional screening measurement across all living study-year individuals
 * using fixed `(personId, varId)` validity `u_i` from `validityStageSeed = 1` and
 * screening occasion noise from `screeningSeed` (independent of study follow-up occasions).
 */
function measureScreeningPopulation(
  world: WorldState,
  measureConfig: MeasurementConfig,
  selectionSeed: number,
  moments: PopulationPhenotypeMoments,
): MeasuredSnapshot {
  const validitySeed = deriveMeasurementSeed(world.seed, 1);
  const screeningSeed = deriveMeasurementSeed(
    world.seed,
    hashSeed(selectionSeed, StreamId.SELECTION, SELECTION_SCREEN_DOMAIN),
  );
  const count = world.count;
  const idsOut = new Int32Array(count);
  const buffers: Record<string, Float32Array> = {};
  for (const pheno of PHENOTYPE_IDS) {
    const arr = new Float32Array(count);
    arr.fill(Number.NaN);
    buffers[pheno] = arr;
  }

  const snap = world.snapshot;
  const pop = world.population;

  for (let i = 0; i < count; i++) {
    idsOut[i] = i;
    if (snap.aliveAtStudyYear[i] !== 1) continue;
    const age = snap.ageAtStudyYear[i] ?? 70;
    const cdrSb = snap.cdrSb[i] ?? 0;
    const isFemale = pop.sex[i] === 1;

    for (let pIdx = 0; pIdx < PHENOTYPE_IDS.length; pIdx++) {
      const pheno = PHENOTYPE_IDS[pIdx];
      if (!pheno) continue;
      const trueVal = snap.byPhenotype[pheno][i] ?? Number.NaN;
      if (!Number.isFinite(trueVal)) continue;

      const rule = measureConfig[pheno];
      const varIdx = PHENOTYPE_INDEX[pheno];
      const uVal = rule.val < 1 ? normal01(validitySeed, StreamId.MEASUREMENT_ERROR, i, varIdx) : 0;
      const zOcc =
        rule.err > 0 ? normal01(screeningSeed, StreamId.MEASUREMENT_OCCASION, i, varIdx) : 0;

      const outArr = buffers[pheno];
      if (outArr) {
        outArr[i] = applyMeasurement({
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
          applyError: true,
          applyPractice: false,
          applyBounds: true,
        });
      }
    }
  }

  return {
    count,
    personIds: idsOut,
    stageSeed: selectionSeed,
    moments,
    byPhenotype: buffers as unknown as Readonly<Record<PhenotypeId, Float32Array>>,
  };
}

function matchesE4Filter(apoeE4: number, filter: string): boolean {
  if (filter === "yes") return apoeE4 > 0;
  if (filter === "no") return apoeE4 === 0;
  return true;
}

function matchesCdrGlobalFilter(cdrSb: number, cdrg: string): boolean {
  if (cdrg === "any") return true;
  const g = getCdrGlobalScore(cdrSb);
  if (cdrg === "0.5-1") return g === 0.5 || g === 1;
  if (cdrg === "2-3") return g === 2 || g === 3;
  return String(g) === cdrg;
}

function buildFiveYearAgeBands(
  personIds: readonly number[],
  ages: Int16Array,
  ageLo: number,
): number[][] {
  const rawBands: number[][] = [];
  for (let i = 0; i < personIds.length; i++) {
    const id = personIds[i];
    if (id === undefined) continue;
    const age = ages[id] ?? ageLo;
    const b = Math.max(0, Math.floor((age - ageLo) / 5));
    while (rawBands.length <= b) rawBands.push([]);
    rawBands[b]?.push(id);
  }
  for (let b = rawBands.length - 1; b >= 1; b--) {
    const members = rawBands[b];
    if (members && members.length > 0 && members.length < 40) {
      const prev = rawBands[b - 1];
      if (prev) {
        for (let k = 0; k < members.length; k++) {
          const id = members[k];
          if (id !== undefined) prev.push(id);
        }
        members.length = 0;
      }
    }
  }
  return rawBands.filter((band) => band.length > 0);
}

function quantileDescendingTop(values: readonly number[], topPct: number): number {
  if (values.length === 0) return Number.POSITIVE_INFINITY;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.max(
    0,
    Math.min(sorted.length - 1, Math.floor(sorted.length * (1 - topPct / 100))),
  );
  return sorted[idx] ?? Number.POSITIVE_INFINITY;
}

function selectEligibleMaintainers(
  world: WorldState,
  enrolledNonDemIds: readonly number[],
  ageLo: number,
  sdCut: number,
  useMeasured: boolean,
  slopeOnly: boolean,
  measureConfig: MeasurementConfig,
  moments: PopulationPhenotypeMoments,
  selectionSeed: number,
): number[] {
  const candidates = enrolledNonDemIds.filter(
    (id) => (world.snapshot.ageAtStudyYear[id] ?? 0) - 15 >= AGE_MIN,
  );
  if (candidates.length === 0) return [];

  const snap = world.snapshot;
  const pop = world.population;
  const validitySeed = deriveMeasurementSeed(world.seed, 1);
  const screeningSeed = deriveMeasurementSeed(
    world.seed,
    hashSeed(selectionSeed, StreamId.SELECTION, SELECTION_SCREEN_DOMAIN),
  );
  const memRule = measureConfig.mem;
  const memMoment = moments.mem;

  const y0ById = new Float64Array(world.count);
  const slopeById = new Float64Array(world.count);
  const fsById = new Float64Array(world.count);
  const validMask = new Uint8Array(world.count);

  replayCohortSlots(
    world,
    candidates,
    (id) => snap.ageAtStudyYear[id] ?? AGE_MIN,
    (slots) => {
      const i = slots.personId;
      const age = snap.ageAtStudyYear[i] ?? AGE_MIN;
      const isFemale = pop.sex[i] === 1;
      const uVal =
        useMeasured && memRule.val < 1
          ? normal01(validitySeed, StreamId.MEASUREMENT_ERROR, i, 0)
          : 0;

      const ys = [0, 0, 0, 0];
      for (let w = 0; w < 4; w++) {
        const aw = age - 15 + w * 5;
        const slot = aw - AGE_MIN;
        if (slots.slotValid[slot] !== 1 || aw > slots.deathAge) return;
        const trueVal = slots.episodicOut[slot] ?? Number.NaN;
        if (!Number.isFinite(trueVal)) return;

        if (!useMeasured) {
          ys[w] = trueVal;
        } else {
          const zOcc =
            memRule.err > 0 ? normal01(screeningSeed, StreamId.MEASUREMENT_OCCASION, i, w * 15) : 0;
          ys[w] = applyMeasurement({
            trueValue: trueVal,
            phenotype: "mem",
            rule: memRule,
            age: aw,
            trueCdrSb: slots.cdrSb[slot] ?? 0,
            isFemale,
            moment: memMoment,
            validityNormal: uVal,
            occasionNormal: zOcc,
            practiceExposure: 0,
            applyError: true,
            applyPractice: false,
            applyBounds: true,
          });
        }
      }

      const y0 = ys[0] ?? 0;
      const slope =
        (-7.5 * y0 - 2.5 * (ys[1] ?? 0) + 2.5 * (ys[2] ?? 0) + 7.5 * (ys[3] ?? 0)) / 125;
      y0ById[i] = y0;
      slopeById[i] = slope;
      fsById[i] = y0 + 15 * slope;
      validMask[i] = 1;
    },
  );

  const validCandidates = candidates.filter((id) => validMask[id] === 1);
  const bands = buildFiveYearAgeBands(validCandidates, snap.ageAtStudyYear, ageLo);
  const qualified: number[] = [];

  for (let b = 0; b < bands.length; b++) {
    const members = bands[b];
    if (!members || members.length < 2) continue;

    if (slopeOnly) {
      const slopes = members.map((id) => slopeById[id] ?? 0);
      const stats = computeDescriptiveStats(slopes);
      if (!Number.isFinite(stats.sd) || stats.sd <= 0) continue;
      const cut = stats.mean + sdCut * stats.sd;
      for (let k = 0; k < members.length; k++) {
        const id = members[k];
        if (id !== undefined && (slopeById[id] ?? Number.NEGATIVE_INFINITY) >= cut) {
          qualified.push(id);
        }
      }
    } else {
      let sumY0 = 0;
      let sumSlope = 0;
      const fsVals: number[] = [];
      for (let k = 0; k < members.length; k++) {
        const id = members[k] ?? 0;
        sumY0 += y0ById[id] ?? 0;
        sumSlope += slopeById[id] ?? 0;
        fsVals.push(fsById[id] ?? 0);
      }
      const afs = sumY0 / members.length + 15 * (sumSlope / members.length);
      const fsStats = computeDescriptiveStats(fsVals);
      if (!Number.isFinite(fsStats.sd) || fsStats.sd <= 0) continue;
      const cut = sdCut * fsStats.sd;
      for (let k = 0; k < members.length; k++) {
        const id = members[k];
        if (id !== undefined && (fsById[id] ?? Number.NEGATIVE_INFINITY) - afs >= cut) {
          qualified.push(id);
        }
      }
    }
  }

  return qualified;
}

export const selectionStage: StagePlugin<SelectionStageConfig, SelectionStageOutput> = {
  id: "selection",
  label: "Selection",
  dependsOn: ["world", "enrollment"],
  defaultConfig: createDefaultSelectionConfig(),
  paramsSchema: SELECTION_PARAM_DEFS,
  validateConfig(config: unknown): ValidationIssue[] {
    return validateSelectionConfig(config);
  },
  execute(ctx: StageContext, config: SelectionStageConfig): SelectionStageOutput {
    const { world } = ctx.getData<WorldStageOutput>("world");
    const enrollment = ctx.getData<EnrollmentStageOutput>("enrollment");
    const snap = world.snapshot;
    const pop = world.population;

    const resolved = resolveSelectionCriteria(config);
    const { canonical, isSlopeMaintainer, criterionBasis, criteria } = resolved;
    const useMeasured = criterionBasis === "measured";

    const targetN = readCriteriaNum(criteria, "n", 400);
    const targetWomenPct = readCriteriaNum(criteria, "women", 55);
    const ageLo = criteria.lo === null ? AGE_MIN : readCriteriaNum(criteria, "lo", AGE_MIN);
    const ageHi = criteria.hi === null ? AGE_MAX : readCriteriaNum(criteria, "hi", AGE_MAX);

    const measureConfig = resolveMeasurementConfigFromContext(ctx);
    const moments = computePopulationPhenotypeMoments(snap);
    const screeningMeasured = useMeasured
      ? measureScreeningPopulation(world, measureConfig, config.seed, moments)
      : null;

    const phenoArrays = screeningMeasured ? screeningMeasured.byPhenotype : snap.byPhenotype;
    const memArr = phenoArrays.mem;
    const exeArr = phenoArrays.exe;
    const semArr = phenoArrays.sem;
    const mmseArr = phenoArrays.mmse;
    const cdrArr = phenoArrays.cdr;
    const amyArr = phenoArrays.amy;
    const tauArr = phenoArrays.tau;
    const reqYArr = config.y !== null ? phenoArrays[config.y] : null;

    // Filter enrolled living individuals within age band (and finite `select.y` if specified)
    const enrolledInBand: number[] = [];
    for (let k = 0; k < enrollment.enrolledIds.length; k++) {
      const id = enrollment.enrolledIds[k];
      if (id === undefined) continue;
      if (snap.aliveAtStudyYear[id] !== 1) continue;
      const age = snap.ageAtStudyYear[id] ?? -1;
      if (age < ageLo || age > ageHi) continue;
      if (reqYArr && !Number.isFinite(reqYArr[id] ?? Number.NaN)) continue;
      enrolledInBand.push(id);
    }

    let eligibleList: number[] = [];

    switch (canonical) {
      case "random": {
        eligibleList = enrolledInBand;
        break;
      }
      case "nondem": {
        const by = readCriteriaStr(criteria, "by", "mmse");
        const mmseCut = readCriteriaNum(criteria, "mmse", 24);
        const cdrCut = readCriteriaNum(criteria, "cdr", 2.5);
        const stg = readCriteriaStr(criteria, "stg", "cumci");
        const bneg = readCriteriaBool(criteria, "bneg", false);
        const bAmy = readCriteriaNum(criteria, "bAmy", 12);
        const bTau = readCriteriaNum(criteria, "bTau", 1.25);

        for (let k = 0; k < enrolledInBand.length; k++) {
          const id = enrolledInBand[k] ?? 0;
          let cogOk = false;
          if (by === "mmse") {
            cogOk = (mmseArr[id] ?? -1) >= mmseCut;
          } else if (by === "cdr") {
            cogOk = (cdrArr[id] ?? 99) <= cdrCut;
          } else {
            // "stage"
            if (useMeasured) {
              cogOk = stg === "cu" ? (cdrArr[id] ?? 99) === 0 : (cdrArr[id] ?? 99) <= 2.5;
            } else {
              const notDem = snap.dementiaFlag[id] !== 1;
              cogOk = stg === "cu" ? notDem && (snap.cdrSb[id] ?? 99) === 0 : notDem;
            }
          }
          if (!cogOk) continue;
          if (bneg) {
            if ((amyArr[id] ?? 999) >= bAmy || (tauArr[id] ?? 999) >= bTau) continue;
          }
          eligibleList.push(id);
        }
        break;
      }
      case "peers": {
        const topPct = readCriteriaNum(criteria, "top", 10);
        const nonDemInBand = enrolledInBand.filter((id) => snap.dementiaFlag[id] !== 1);
        const bands = buildFiveYearAgeBands(nonDemInBand, snap.ageAtStudyYear, ageLo);
        for (let b = 0; b < bands.length; b++) {
          const members = bands[b];
          if (!members || members.length === 0) continue;
          const memVals = members.map((id) => memArr[id] ?? Number.NEGATIVE_INFINITY);
          const cut = quantileDescendingTop(memVals, topPct);
          for (let k = 0; k < members.length; k++) {
            const id = members[k];
            if (id !== undefined && (memArr[id] ?? Number.NEGATIVE_INFINITY) >= cut) {
              eligibleList.push(id);
            }
          }
        }
        break;
      }
      case "super": {
        const thr = readCriteriaNum(criteria, "thr", 0);
        // Must pass full living population so 56..66 non-demented reference band is populated
        const nw = classifySuperAgersNwRule(
          {
            count: world.count,
            alive: snap.aliveAtStudyYear,
            age: snap.ageAtStudyYear,
            dementia: snap.dementiaFlag,
            mem: memArr,
            exe: exeArr,
            sem: semArr,
          },
          thr,
        );
        for (let k = 0; k < enrolledInBand.length; k++) {
          const id = enrolledInBand[k] ?? 0;
          if (nw.isSuperAger[id] === 1) {
            eligibleList.push(id);
          }
        }
        break;
      }
      case "maint": {
        const sdCut = readCriteriaNum(criteria, "sd", 1);
        const nonDemInBand = enrolledInBand.filter((id) => snap.dementiaFlag[id] !== 1);
        eligibleList = selectEligibleMaintainers(
          world,
          nonDemInBand,
          ageLo,
          sdCut,
          useMeasured,
          isSlopeMaintainer,
          measureConfig,
          moments,
          config.seed,
        );
        break;
      }
      case "resil": {
        const cut = readCriteriaNum(criteria, "cut", 1);
        const apos = readCriteriaBool(criteria, "apos", true);
        const pool: number[] = [];
        const vals: number[] = [];
        for (let k = 0; k < enrolledInBand.length; k++) {
          const id = enrolledInBand[k] ?? 0;
          if (snap.dementiaFlag[id] === 1) continue;
          if (apos && (amyArr[id] ?? Number.NEGATIVE_INFINITY) < A_POS_CL) continue;
          const m = memArr[id] ?? Number.NaN;
          if (!Number.isFinite(m)) continue;
          pool.push(id);
          vals.push(m);
        }
        const stats = computeDescriptiveStats(vals);
        if (stats.n >= 2 && stats.sd > 0) {
          const threshold = stats.mean + cut * stats.sd;
          for (let k = 0; k < pool.length; k++) {
            const id = pool[k];
            if (id !== undefined && (vals[k] ?? Number.NEGATIVE_INFINITY) >= threshold) {
              eligibleList.push(id);
            }
          }
        }
        break;
      }
      case "resist": {
        const amyCut = readCriteriaNum(criteria, "amy", 20);
        const tauNeg = readCriteriaBool(criteria, "tauneg", false);
        for (let k = 0; k < enrolledInBand.length; k++) {
          const id = enrolledInBand[k] ?? 0;
          if (snap.dementiaFlag[id] === 1) continue;
          if ((amyArr[id] ?? Number.POSITIVE_INFINITY) >= amyCut) continue;
          if (tauNeg && (tauArr[id] ?? Number.POSITIVE_INFINITY) >= T_POS_SUVR) continue;
          eligibleList.push(id);
        }
        break;
      }
      case "escape": {
        const geno = readCriteriaStr(criteria, "geno", "e4e4");
        for (let k = 0; k < enrolledInBand.length; k++) {
          const id = enrolledInBand[k] ?? 0;
          if (snap.dementiaFlag[id] === 1) continue;
          const e4 = pop.apoeE4[id] ?? 0;
          if (geno === "e4e4" ? e4 === 2 : e4 >= 1) {
            eligibleList.push(id);
          }
        }
        break;
      }
      case "a4": {
        const amyCut = readCriteriaNum(criteria, "amy", 20);
        const cdrCut = readCriteriaNum(criteria, "cdr", 0);
        const e4Filter = readCriteriaStr(criteria, "e4", "any");
        for (let k = 0; k < enrolledInBand.length; k++) {
          const id = enrolledInBand[k] ?? 0;
          if (cdrCut <= 2.5 && snap.dementiaFlag[id] === 1) continue;
          if ((amyArr[id] ?? Number.NEGATIVE_INFINITY) < amyCut) continue;
          if ((cdrArr[id] ?? 99) > cdrCut) continue;
          if (!matchesE4Filter(pop.apoeE4[id] ?? 0, e4Filter)) continue;
          eligibleList.push(id);
        }
        break;
      }
      case "taupos": {
        const tauCut = readCriteriaNum(criteria, "tau", 1.3);
        const cdrCut = readCriteriaNum(criteria, "cdr", 0);
        const e4Filter = readCriteriaStr(criteria, "e4", "any");
        for (let k = 0; k < enrolledInBand.length; k++) {
          const id = enrolledInBand[k] ?? 0;
          if (cdrCut <= 2.5 && snap.dementiaFlag[id] === 1) continue;
          if ((tauArr[id] ?? Number.NEGATIVE_INFINITY) < tauCut) continue;
          if ((cdrArr[id] ?? 99) > cdrCut) continue;
          if (!matchesE4Filter(pop.apoeE4[id] ?? 0, e4Filter)) continue;
          eligibleList.push(id);
        }
        break;
      }
      case "mci": {
        const def = readCriteriaStr(criteria, "def", "bands");
        const cdrLo = readCriteriaNum(criteria, "cdrLo", 0.5);
        const cdrHi = readCriteriaNum(criteria, "cdrHi", 2.5);
        const mmLo = readCriteriaNum(criteria, "mmLo", 24);
        const mmHi = readCriteriaNum(criteria, "mmHi", 30);
        const bpos = readCriteriaBool(criteria, "bpos", false);
        const bAmy = readCriteriaNum(criteria, "bAmy", 20);
        const e4Filter = readCriteriaStr(criteria, "e4", "any");
        for (let k = 0; k < enrolledInBand.length; k++) {
          const id = enrolledInBand[k] ?? 0;
          if (snap.dementiaFlag[id] === 1) continue;
          if (def === "stage") {
            if ((cdrArr[id] ?? 0) <= 0) continue;
          } else {
            const cdrVal = cdrArr[id] ?? -1;
            const mmVal = mmseArr[id] ?? -1;
            if (cdrVal < cdrLo || cdrVal > cdrHi || mmVal < mmLo || mmVal > mmHi) continue;
          }
          if (bpos && (amyArr[id] ?? Number.NEGATIVE_INFINITY) < bAmy) continue;
          if (!matchesE4Filter(pop.apoeE4[id] ?? 0, e4Filter)) continue;
          eligibleList.push(id);
        }
        break;
      }
      case "dementia": {
        const cdrg = readCriteriaStr(criteria, "cdrg", "any");
        for (let k = 0; k < enrolledInBand.length; k++) {
          const id = enrolledInBand[k] ?? 0;
          if (snap.dementiaFlag[id] !== 1) continue;
          if (!matchesCdrGlobalFilter(cdrArr[id] ?? 0, cdrg)) continue;
          eligibleList.push(id);
        }
        break;
      }
    }

    // Deterministic quota sampling by sex using StreamId.SELECTION
    const selSeed = hashSeed(world.seed, config.seed, SELECTION_DOMAIN);
    const drawKeys = new Float64Array(world.count);
    const womenEligible: number[] = [];
    const menEligible: number[] = [];

    for (let k = 0; k < eligibleList.length; k++) {
      const id = eligibleList[k] ?? 0;
      drawKeys[id] = uniform01(selSeed, StreamId.SELECTION, id, 0);
      if (pop.sex[id] === 1) {
        womenEligible.push(id);
      } else {
        menEligible.push(id);
      }
    }

    const byKeyAsc = (a: number, b: number): number => {
      const ka = drawKeys[a] ?? 0;
      const kb = drawKeys[b] ?? 0;
      return ka !== kb ? ka - kb : a - b;
    };
    womenEligible.sort(byKeyAsc);
    menEligible.sort(byKeyAsc);

    const nWomenTarget = Math.round(targetN * (targetWomenPct / 100));
    const nMenTarget = targetN - nWomenTarget;

    const pickedWomen = womenEligible.slice(0, Math.min(nWomenTarget, womenEligible.length));
    const pickedMen = menEligible.slice(0, Math.min(nMenTarget, menEligible.length));
    const chosen: number[] = [...pickedWomen, ...pickedMen];

    // If one sex is short and quota wasn't 0% or 100%, backfill remaining up to targetN
    if (chosen.length < targetN && targetWomenPct > 0 && targetWomenPct < 100) {
      const remaining = [
        ...womenEligible.slice(pickedWomen.length),
        ...menEligible.slice(pickedMen.length),
      ];
      remaining.sort(byKeyAsc);
      const needed = targetN - chosen.length;
      for (let k = 0; k < Math.min(needed, remaining.length); k++) {
        const id = remaining[k];
        if (id !== undefined) chosen.push(id);
      }
    }

    chosen.sort((a, b) => a - b);
    eligibleList.sort((a, b) => a - b);

    const selectedMask = new Uint8Array(world.count);
    let femaleSelected = 0;
    let sumAge = 0;
    let amyPosCount = 0;
    let tauPosCount = 0;
    let demCount = 0;

    for (let k = 0; k < chosen.length; k++) {
      const id = chosen[k] ?? 0;
      selectedMask[id] = 1;
      if (pop.sex[id] === 1) femaleSelected++;
      sumAge += snap.ageAtStudyYear[id] ?? 0;
      if ((snap.amyloidCl[id] ?? Number.NEGATIVE_INFINITY) >= A_POS_CL) amyPosCount++;
      if ((snap.tauSuvr[id] ?? 0) >= T_POS_SUVR) tauPosCount++;
      if (snap.dementiaFlag[id] === 1) demCount++;
    }

    const selectedCount = chosen.length;
    const strategyOut: SelectionStrategyId | "slope_maintainer" = isSlopeMaintainer
      ? "slope_maintainer"
      : canonical;

    return {
      preset: config.strat,
      strategy: strategyOut,
      criterionBasis,
      seed: config.seed,
      targetN,
      targetWomenPct,
      ageMin: ageLo,
      ageMax: ageHi,
      eligibleCount: eligibleList.length,
      selectedCount,
      selectedIds: Int32Array.from(chosen),
      selectedMask,
      eligibleIds: Int32Array.from(eligibleList),
      screeningMeasured,
      summary: {
        preset: config.strat,
        strategy: strategyOut,
        criterionBasis,
        eligibleCount: eligibleList.length,
        selectedCount,
        femalePct: selectedCount > 0 ? (100 * femaleSelected) / selectedCount : 0,
        meanAge: selectedCount > 0 ? sumAge / selectedCount : Number.NaN,
        trueAmyloidPosPct: selectedCount > 0 ? (100 * amyPosCount) / selectedCount : 0,
        trueTauPosPct: selectedCount > 0 ? (100 * tauPosCount) / selectedCount : 0,
        trueDementiaPct: selectedCount > 0 ? (100 * demCount) / selectedCount : 0,
      },
    };
  },
};
