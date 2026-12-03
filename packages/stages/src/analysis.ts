/**
 * Stage 5: Analysis — Cross-sectional study-year analysis with Frisch-Waugh-Lovell
 * covariate adjustment (`age`, `sex`, `tiv`, `e4`), age-band & AT biomarker subgrouping,
 * and three-arm comparison (`measuredSample` vs. `trueSample` vs. `truePopulation` at
 * the same ages) to quantify selection bias and measurement attenuation.
 */

import {
  A_POS_CL,
  AGE_MAX,
  AGE_MIN,
  type AnalysisConfig,
  type AnalysisVarId,
  DEFAULT_ANALYSIS_CONFIG,
  LONGITUDINAL_VAR_IDS,
  type ParamDef,
  PHENOTYPE_IDS,
  type PhenotypeId,
  T_POS_SUVR,
  type ValidationIssue,
  type WorldState,
} from "@bcas/core";
import type { MeasurementStageOutput } from "./measurement.ts";
import {
  collectUnknownKeyIssues,
  isPlainRecord,
  type StageContext,
  type StagePlugin,
} from "./registry.ts";
import type { SelectionStageOutput } from "./selection.ts";
import { type AssociationStats, computeCovariateAdjustedAssociation } from "./stats.ts";
import type { WorldStageOutput } from "./world.ts";

export interface SubgroupAnalysisResult {
  readonly label: string;
  readonly stats: AssociationStats;
}

export interface BiomarkerSubgroupComparison {
  readonly trueBasis: readonly SubgroupAnalysisResult[];
  readonly measuredBasis: readonly SubgroupAnalysisResult[];
}

export interface ExtraChannelSummary {
  readonly mean: number;
  readonly sd: number;
  readonly n: number;
  readonly unit: string;
}

export interface AnalysisBiasReport {
  readonly selectionBiasR: number | null;
  readonly measurementAttenuationR: number | null;
  readonly totalBiasR: number | null;
  readonly attenuationRatio: number | null;
  readonly selectionMeanDeltaY: number;
  readonly measurementMeanDeltaY: number;
}

export interface AnalysisStageOutput {
  readonly config: AnalysisConfig;
  readonly xVar: AnalysisVarId;
  readonly yVar: PhenotypeId;
  readonly ageRangeMatched: readonly [number, number];
  readonly measuredSample: AssociationStats;
  readonly trueSample: AssociationStats;
  readonly truePopulation: AssociationStats;
  readonly trueAllLiving: AssociationStats;
  readonly byAgeBand: {
    readonly trueSample: readonly SubgroupAnalysisResult[];
    readonly measuredSample: readonly SubgroupAnalysisResult[];
  };
  readonly byBiomarkerStatus: BiomarkerSubgroupComparison;
  readonly customGroups: {
    readonly groupA: SubgroupAnalysisResult | null;
    readonly groupB: SubgroupAnalysisResult | null;
  };
  readonly bias: AnalysisBiasReport;
  readonly extraChannelSummaries?: Readonly<Record<string, ExtraChannelSummary>> | undefined;
  readonly summary: Record<string, number | string | boolean>;
}

const ANALYSIS_ALL_VARS: readonly AnalysisVarId[] = [...PHENOTYPE_IDS, "age"];
const ANALYSIS_MODES = new Set(["age", "split", "xy"]);
const ANALYSIS_COLORS = new Set(["none", "sex", "e4", "bio", "dem", "age", "ses", "mem"]);
const ANALYSIS_VIEWS = new Set(["traj", "chg"]);
const ANALYSIS_TIMES = new Set(["age", "years"]);

export const ANALYSIS_PARAM_DEFS: readonly ParamDef[] = [
  {
    key: "y",
    label: "Outcome Y",
    type: "select",
    group: "analysis",
    default: DEFAULT_ANALYSIS_CONFIG.y,
    options: PHENOTYPE_IDS.map((p) => ({ value: p, label: p })),
    description: "Cross-sectional outcome phenotype.",
  },
  {
    key: "x",
    label: "Predictor X",
    type: "select",
    group: "analysis",
    default: DEFAULT_ANALYSIS_CONFIG.x,
    options: ANALYSIS_ALL_VARS.map((v) => ({ value: v, label: v })),
    description: "Cross-sectional predictor phenotype or age.",
  },
  {
    key: "adjAge",
    label: "Adjust for age",
    type: "boolean",
    group: "analysis",
    default: DEFAULT_ANALYSIS_CONFIG.adjAge,
    description: "Residualize X and Y on age at study year.",
  },
  {
    key: "adjSex",
    label: "Adjust for sex",
    type: "boolean",
    group: "analysis",
    default: DEFAULT_ANALYSIS_CONFIG.adjSex,
    description: "Residualize X and Y on sex.",
  },
  {
    key: "adjTiv",
    label: "Adjust for TIV",
    type: "boolean",
    group: "analysis",
    default: DEFAULT_ANALYSIS_CONFIG.adjTiv,
    description: "Residualize X and Y on total intracranial volume.",
  },
  {
    key: "adjE4",
    label: "Adjust for APOE e4",
    type: "boolean",
    group: "analysis",
    default: DEFAULT_ANALYSIS_CONFIG.adjE4,
    description: "Residualize X and Y on APOE e4 allele count.",
  },
  {
    key: "meas",
    label: "Use measured values",
    type: "boolean",
    group: "analysis",
    default: DEFAULT_ANALYSIS_CONFIG.meas,
    description: "Display measured sample alongside true sample and population reference.",
  },
];

const ALLOWED_ANALYSIS_KEYS = new Set(Object.keys(DEFAULT_ANALYSIS_CONFIG));

/** Shared strict validator for `AnalysisConfig` (used by both `analysis` and `followup` stages). */
export function validateAnalysisConfig(raw: unknown, label = "Analysis"): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isPlainRecord(raw)) {
    issues.push({
      path: "",
      code: "INVALID_TYPE",
      message: `${label} config must be a plain object.`,
      severity: "error",
    });
    return issues;
  }

  collectUnknownKeyIssues(raw, ALLOWED_ANALYSIS_KEYS, issues);

  for (const reqKey of ALLOWED_ANALYSIS_KEYS) {
    if (!(reqKey in raw)) {
      issues.push({
        path: reqKey,
        code: "MISSING_KEY",
        message: `Missing required parameter "${reqKey}".`,
        severity: "error",
      });
    }
  }

  if (typeof raw.y === "string" && !PHENOTYPE_IDS.includes(raw.y as PhenotypeId)) {
    issues.push({
      path: "y",
      code: "INVALID_OPTION",
      message: "Invalid outcome y.",
      severity: "error",
    });
  }
  if (typeof raw.x === "string" && !ANALYSIS_ALL_VARS.includes(raw.x as AnalysisVarId)) {
    issues.push({
      path: "x",
      code: "INVALID_OPTION",
      message: "Invalid predictor x.",
      severity: "error",
    });
  }
  if (
    typeof raw.ly === "string" &&
    !LONGITUDINAL_VAR_IDS.includes(raw.ly as (typeof LONGITUDINAL_VAR_IDS)[number])
  ) {
    issues.push({
      path: "ly",
      code: "INVALID_OPTION",
      message: "Invalid longitudinal outcome ly.",
      severity: "error",
    });
  }
  if (typeof raw.lx === "string" && !ANALYSIS_ALL_VARS.includes(raw.lx as AnalysisVarId)) {
    issues.push({
      path: "lx",
      code: "INVALID_OPTION",
      message: "Invalid longitudinal x.",
      severity: "error",
    });
  }
  if (typeof raw.mode === "string" && !ANALYSIS_MODES.has(raw.mode)) {
    issues.push({
      path: "mode",
      code: "INVALID_OPTION",
      message: "Invalid analysis mode.",
      severity: "error",
    });
  }
  if (typeof raw.color === "string" && !ANALYSIS_COLORS.has(raw.color)) {
    issues.push({
      path: "color",
      code: "INVALID_OPTION",
      message: "Invalid analysis color.",
      severity: "error",
    });
  }
  if (typeof raw.lview === "string" && !ANALYSIS_VIEWS.has(raw.lview)) {
    issues.push({
      path: "lview",
      code: "INVALID_OPTION",
      message: "Invalid longitudinal view.",
      severity: "error",
    });
  }
  if (typeof raw.ltime === "string" && !ANALYSIS_TIMES.has(raw.ltime)) {
    issues.push({
      path: "ltime",
      code: "INVALID_OPTION",
      message: "Invalid longitudinal time axis.",
      severity: "error",
    });
  }

  for (const bKey of [
    "sep",
    "meas",
    "lmeas",
    "lprac",
    "fit",
    "adjAge",
    "adjSex",
    "adjTiv",
    "adjE4",
    "truth",
    "lmean",
    "lfit",
    "lAdjAge",
    "lAdjSex",
    "lAdjTiv",
    "lAdjE4",
    "ltruth",
  ] as const) {
    if (bKey in raw && typeof raw[bKey] !== "boolean") {
      issues.push({
        path: bKey,
        code: "INVALID_TYPE",
        message: `Expected boolean for "${bKey}".`,
        severity: "error",
      });
    }
  }

  if (
    "yrs" in raw &&
    (typeof raw.yrs !== "number" || !Number.isFinite(raw.yrs) || raw.yrs <= 0 || raw.yrs > 30)
  ) {
    issues.push({
      path: "yrs",
      code: "OUT_OF_RANGE",
      message: "Follow-up duration yrs must be in (0, 30].",
      severity: "error",
    });
  }
  if (
    "step" in raw &&
    (typeof raw.step !== "number" || !Number.isFinite(raw.step) || raw.step <= 0 || raw.step > 120)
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
      message: `Visit step (${raw.step} mo) cannot exceed follow-up duration (${raw.yrs * 12} mo).`,
      severity: "error",
    });
  }

  for (const bandKey of ["gA", "gB"] as const) {
    const val = raw[bandKey];
    if (val !== null && val !== undefined) {
      if (
        !Array.isArray(val) ||
        val.length !== 2 ||
        typeof val[0] !== "number" ||
        typeof val[1] !== "number" ||
        !Number.isFinite(val[0]) ||
        !Number.isFinite(val[1]) ||
        val[0] < AGE_MIN ||
        val[1] > AGE_MAX ||
        val[0] > val[1]
      ) {
        issues.push({
          path: bandKey,
          code: "OUT_OF_RANGE",
          message: `${bandKey} must be null or [minAge, maxAge] within [${AGE_MIN}, ${AGE_MAX}].`,
          severity: "error",
        });
      }
    }
  }

  return issues;
}

interface SampleVectors {
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly age: Float64Array;
  readonly sex: Float64Array;
  readonly tiv: Float64Array;
  readonly e4: Float64Array;
  readonly amy: Float64Array;
  readonly tau: Float64Array;
}

function buildCovariateList(
  vectors: SampleVectors,
  config: AnalysisConfig,
  indices?: readonly number[],
): number[][] {
  const covs: number[][] = [];
  const pick = (arr: Float64Array): number[] => {
    if (!indices) return Array.from(arr);
    const out = new Array<number>(indices.length);
    for (let i = 0; i < indices.length; i++) {
      out[i] = arr[indices[i] ?? 0] ?? Number.NaN;
    }
    return out;
  };
  if (config.adjAge && config.x !== "age") covs.push(pick(vectors.age));
  if (config.adjSex) covs.push(pick(vectors.sex));
  if (config.adjTiv && config.x !== "tiv" && config.y !== "tiv") covs.push(pick(vectors.tiv));
  if (config.adjE4) covs.push(pick(vectors.e4));
  return covs;
}

function analyzeSubset(
  vectors: SampleVectors,
  config: AnalysisConfig,
  indices?: readonly number[],
): AssociationStats {
  if (!indices) {
    return computeCovariateAdjustedAssociation(
      vectors.x,
      vectors.y,
      buildCovariateList(vectors, config),
    );
  }
  const xs = new Float64Array(indices.length);
  const ys = new Float64Array(indices.length);
  for (let i = 0; i < indices.length; i++) {
    const idx = indices[i] ?? 0;
    xs[i] = vectors.x[idx] ?? Number.NaN;
    ys[i] = vectors.y[idx] ?? Number.NaN;
  }
  return computeCovariateAdjustedAssociation(xs, ys, buildCovariateList(vectors, config, indices));
}

function buildSelectedVectors(
  world: WorldState,
  personIds: Int32Array,
  phenoArrays: Readonly<Record<PhenotypeId, Float32Array>>,
  xVar: AnalysisVarId,
  yVar: PhenotypeId,
): SampleVectors {
  const n = personIds.length;
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const age = new Float64Array(n);
  const sex = new Float64Array(n);
  const tiv = new Float64Array(n);
  const e4 = new Float64Array(n);
  const amy = new Float64Array(n);
  const tau = new Float64Array(n);

  const snap = world.snapshot;
  const pop = world.population;
  const yArr = phenoArrays[yVar];
  const xArr = xVar === "age" ? null : phenoArrays[xVar];
  const tivArr = phenoArrays.tiv;
  const amyArr = phenoArrays.amy;
  const tauArr = phenoArrays.tau;

  for (let k = 0; k < n; k++) {
    const id = personIds[k] ?? 0;
    const ageVal = snap.ageAtStudyYear[id] ?? Number.NaN;
    age[k] = ageVal;
    sex[k] = pop.sex[id] ?? 0;
    e4[k] = pop.apoeE4[id] ?? 0;
    tiv[k] = tivArr[k] ?? Number.NaN;
    amy[k] = amyArr[k] ?? Number.NaN;
    tau[k] = tauArr[k] ?? Number.NaN;
    y[k] = yArr[k] ?? Number.NaN;
    x[k] = xArr ? (xArr[k] ?? Number.NaN) : ageVal;
  }

  return { x, y, age, sex, tiv, e4, amy, tau };
}

function buildPopulationVectors(
  world: WorldState,
  xVar: AnalysisVarId,
  yVar: PhenotypeId,
  ageLo: number,
  ageHi: number,
): SampleVectors {
  const snap = world.snapshot;
  const pop = world.population;
  const ids: number[] = [];
  for (let i = 0; i < world.count; i++) {
    if (snap.aliveAtStudyYear[i] !== 1) continue;
    const a = snap.ageAtStudyYear[i] ?? -1;
    if (a >= ageLo && a <= ageHi) ids.push(i);
  }

  const n = ids.length;
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const age = new Float64Array(n);
  const sex = new Float64Array(n);
  const tiv = new Float64Array(n);
  const e4 = new Float64Array(n);
  const amy = new Float64Array(n);
  const tau = new Float64Array(n);

  const yArr = snap.byPhenotype[yVar];
  const xArr = xVar === "age" ? null : snap.byPhenotype[xVar];

  for (let k = 0; k < n; k++) {
    const id = ids[k] ?? 0;
    const ageVal = snap.ageAtStudyYear[id] ?? Number.NaN;
    age[k] = ageVal;
    sex[k] = pop.sex[id] ?? 0;
    e4[k] = pop.apoeE4[id] ?? 0;
    tiv[k] = snap.tivMl[id] ?? Number.NaN;
    amy[k] = snap.amyloidCl[id] ?? Number.NaN;
    tau[k] = snap.tauSuvr[id] ?? Number.NaN;
    y[k] = yArr[id] ?? Number.NaN;
    x[k] = xArr ? (xArr[id] ?? Number.NaN) : ageVal;
  }

  return { x, y, age, sex, tiv, e4, amy, tau };
}

const DEFAULT_AGE_BANDS = [
  { label: "<65", min: AGE_MIN, max: 64 },
  { label: "65-74", min: 65, max: 74 },
  { label: "75-84", min: 75, max: 84 },
  { label: "85+", min: 85, max: AGE_MAX },
] as const;

function computeAgeBandSubgroups(
  vectors: SampleVectors,
  config: AnalysisConfig,
): SubgroupAnalysisResult[] {
  return DEFAULT_AGE_BANDS.map((band) => {
    const idxs: number[] = [];
    for (let i = 0; i < vectors.age.length; i++) {
      const a = vectors.age[i] ?? -1;
      if (a >= band.min && a <= band.max) idxs.push(i);
    }
    return {
      label: band.label,
      stats: analyzeSubset(vectors, config, idxs),
    };
  });
}

function computeBiomarkerSubgroups(
  vectors: SampleVectors,
  config: AnalysisConfig,
): SubgroupAnalysisResult[] {
  const groups: { label: string; pred: (amy: number, tau: number) => boolean }[] = [
    { label: "A-", pred: (a) => a < A_POS_CL },
    { label: "A+", pred: (a) => a >= A_POS_CL },
    { label: "A-T-", pred: (a, t) => a < A_POS_CL && t < T_POS_SUVR },
    { label: "A+T-", pred: (a, t) => a >= A_POS_CL && t < T_POS_SUVR },
    { label: "A-T+", pred: (a, t) => a < A_POS_CL && t >= T_POS_SUVR },
    { label: "A+T+", pred: (a, t) => a >= A_POS_CL && t >= T_POS_SUVR },
  ];

  return groups.map((g) => {
    const idxs: number[] = [];
    for (let i = 0; i < vectors.amy.length; i++) {
      const a = vectors.amy[i];
      const t = vectors.tau[i];
      if (a !== undefined && t !== undefined && Number.isFinite(a) && Number.isFinite(t)) {
        if (g.pred(a, t)) idxs.push(i);
      }
    }
    return {
      label: g.label,
      stats: analyzeSubset(vectors, config, idxs),
    };
  });
}

export const analysisStage: StagePlugin<AnalysisConfig, AnalysisStageOutput> = {
  id: "analysis",
  label: "Analysis",
  dependsOn: ["world", "selection", "measurement"],
  defaultConfig: { ...DEFAULT_ANALYSIS_CONFIG },
  paramsSchema: ANALYSIS_PARAM_DEFS,
  validateConfig(config: unknown): ValidationIssue[] {
    return validateAnalysisConfig(config, "Analysis");
  },
  execute(ctx: StageContext, config: AnalysisConfig): AnalysisStageOutput {
    const { world } = ctx.getData<WorldStageOutput>("world");
    const selection = ctx.getData<SelectionStageOutput>("selection");
    const measurement = ctx.getData<MeasurementStageOutput>("measurement");

    const measuredVecs = buildSelectedVectors(
      world,
      measurement.personIds,
      measurement.measured.byPhenotype,
      config.x,
      config.y,
    );
    const trueSampleVecs = buildSelectedVectors(
      world,
      measurement.personIds,
      measurement.trueValues,
      config.x,
      config.y,
    );

    const matchedPopVecs = buildPopulationVectors(
      world,
      config.x,
      config.y,
      selection.ageMin,
      selection.ageMax,
    );
    const allLivingVecs =
      selection.ageMin === AGE_MIN && selection.ageMax === AGE_MAX
        ? matchedPopVecs
        : buildPopulationVectors(world, config.x, config.y, AGE_MIN, AGE_MAX);

    const measuredSample = analyzeSubset(measuredVecs, config);
    const trueSample = analyzeSubset(trueSampleVecs, config);
    const truePopulation = analyzeSubset(matchedPopVecs, config);
    const trueAllLiving = analyzeSubset(allLivingVecs, config);

    const ageBandTrue = computeAgeBandSubgroups(trueSampleVecs, config);
    const ageBandMeasured = computeAgeBandSubgroups(measuredVecs, config);
    const bioTrue = computeBiomarkerSubgroups(trueSampleVecs, config);
    const bioMeasured = computeBiomarkerSubgroups(measuredVecs, config);

    const activeCustomVecs = config.meas ? measuredVecs : trueSampleVecs;
    const evalBand = (band: [number, number] | null): SubgroupAnalysisResult | null => {
      if (!band) return null;
      const [lo, hi] = band;
      const idxs: number[] = [];
      for (let i = 0; i < activeCustomVecs.age.length; i++) {
        const a = activeCustomVecs.age[i] ?? -1;
        if (a >= lo && a <= hi) idxs.push(i);
      }
      return {
        label: `${lo}-${hi}`,
        stats: analyzeSubset(activeCustomVecs, config, idxs),
      };
    };

    const selectionBiasR =
      trueSample.r !== null && truePopulation.r !== null ? trueSample.r - truePopulation.r : null;
    const measurementAttenuationR =
      measuredSample.r !== null && trueSample.r !== null ? measuredSample.r - trueSample.r : null;
    const totalBiasR =
      measuredSample.r !== null && truePopulation.r !== null
        ? measuredSample.r - truePopulation.r
        : null;
    const attenuationRatio =
      measuredSample.r !== null && truePopulation.r !== null && Math.abs(truePopulation.r) > 1e-9
        ? measuredSample.r / truePopulation.r
        : null;

    const bias: AnalysisBiasReport = {
      selectionBiasR,
      measurementAttenuationR,
      totalBiasR,
      attenuationRatio,
      selectionMeanDeltaY: trueSample.meanY - truePopulation.meanY,
      measurementMeanDeltaY: measuredSample.meanY - trueSample.meanY,
    };

    const extraChannelEntries = Object.entries(world.snapshot.extraChannels);
    let extraChannelSummaries: Record<string, ExtraChannelSummary> | undefined;
    if (extraChannelEntries.length > 0) {
      extraChannelSummaries = {};
      for (const [channelId, buf] of extraChannelEntries) {
        let count = 0;
        let sum = 0;
        for (let idx = 0; idx < measurement.personIds.length; idx++) {
          const pid = measurement.personIds[idx] ?? 0;
          const v = buf[pid] ?? Number.NaN;
          if (!Number.isFinite(v)) continue;
          sum += v;
          count++;
        }
        const mean = count > 0 ? sum / count : Number.NaN;
        let ss = 0;
        if (count > 1) {
          for (let idx = 0; idx < measurement.personIds.length; idx++) {
            const pid = measurement.personIds[idx] ?? 0;
            const v = buf[pid] ?? Number.NaN;
            if (!Number.isFinite(v)) continue;
            const d = v - mean;
            ss += d * d;
          }
        }
        const sd = count > 1 ? Math.sqrt(ss / (count - 1)) : 0;
        extraChannelSummaries[channelId] = {
          mean,
          sd,
          n: count,
          unit: world.extraChannelSpecs?.[channelId]?.unit ?? "",
        };
      }
    }

    return {
      config: { ...config },
      xVar: config.x,
      yVar: config.y,
      ageRangeMatched: [selection.ageMin, selection.ageMax],
      measuredSample,
      trueSample,
      truePopulation,
      trueAllLiving,
      byAgeBand: {
        trueSample: ageBandTrue,
        measuredSample: ageBandMeasured,
      },
      byBiomarkerStatus: {
        trueBasis: bioTrue,
        measuredBasis: bioMeasured,
      },
      customGroups: {
        groupA: evalBand(config.gA),
        groupB: evalBand(config.gB),
      },
      bias,
      ...(extraChannelSummaries !== undefined ? { extraChannelSummaries } : {}),
      summary: {
        xVar: config.x,
        yVar: config.y,
        sampleN: measuredSample.n,
        populationN: truePopulation.n,
        measuredSampleR: measuredSample.r ?? Number.NaN,
        trueSampleR: trueSample.r ?? Number.NaN,
        truePopulationR: truePopulation.r ?? Number.NaN,
        selectionBiasR: selectionBiasR ?? Number.NaN,
        measurementAttenuationR: measurementAttenuationR ?? Number.NaN,
        totalBiasR: totalBiasR ?? Number.NaN,
      },
    };
  },
};
