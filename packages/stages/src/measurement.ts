/**
 * Stage 4: Measurement — Pure downstream measurement wrapper (`measureSnapshot`) applying
 * construct validity `r`, occasion error `e70`, and instrument bounds/discretization to
 * the selected cohort while preserving read-only `true` state alongside `measured` outputs.
 */

import {
  createDefaultDropoutConfig,
  createDefaultMeasurementConfig,
  DROPOUT_PARAM_DEFS,
  MEASUREMENT_PARAM_DEFS,
  type MeasuredSnapshot,
  type MeasurementStageConfig,
  measureSnapshot,
  type ParamDef,
  PHENOTYPE_IDS,
  type PhenotypeId,
  type ValidationIssue,
  validateMeasurementConfig,
} from "@bcas/core";
import {
  collectUnknownKeyIssues,
  isPlainRecord,
  type StageContext,
  type StagePlugin,
} from "./registry.ts";
import type { SelectionStageOutput } from "./selection.ts";
import { computeDescriptiveStats } from "./stats.ts";
import type { WorldStageOutput } from "./world.ts";

export interface MeasurementStageOutput {
  readonly config: MeasurementStageConfig;
  readonly count: number;
  readonly personIds: Int32Array;
  readonly measured: MeasuredSnapshot;
  readonly trueValues: Readonly<Record<PhenotypeId, Float32Array>>;
  readonly summary: Record<string, number | string | boolean>;
}

const MEASUREMENT_STAGE_PARAM_DEFS: readonly ParamDef[] = [
  ...MEASUREMENT_PARAM_DEFS,
  ...DROPOUT_PARAM_DEFS,
];

function createDefaultMeasurementStageConfig(): MeasurementStageConfig {
  return {
    ms: createDefaultMeasurementConfig(),
    msVar: "mem",
    mx: createDefaultDropoutConfig(),
  };
}

function validateMeasurementStageConfig(raw: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isPlainRecord(raw)) {
    issues.push({
      path: "",
      code: "INVALID_TYPE",
      message: "Measurement stage config must be a plain object.",
      severity: "error",
    });
    return issues;
  }

  collectUnknownKeyIssues(raw, new Set(["ms", "msVar", "mx"]), issues);

  if (typeof raw.msVar !== "string" || !PHENOTYPE_IDS.includes(raw.msVar as PhenotypeId)) {
    issues.push({
      path: "msVar",
      code: "INVALID_OPTION",
      message: `msVar must be one of [${PHENOTYPE_IDS.join(", ")}].`,
      severity: "error",
    });
  }

  const res = validateMeasurementConfig(raw.ms, raw.mx);
  issues.push(...res.issues);
  return issues;
}

export const measurementStage: StagePlugin<MeasurementStageConfig, MeasurementStageOutput> = {
  id: "measurement",
  label: "Measurement",
  dependsOn: ["world", "selection"],
  defaultConfig: createDefaultMeasurementStageConfig(),
  paramsSchema: MEASUREMENT_STAGE_PARAM_DEFS,
  validateConfig: validateMeasurementStageConfig,
  execute(ctx: StageContext, config: MeasurementStageConfig): MeasurementStageOutput {
    const { world } = ctx.getData<WorldStageOutput>("world");
    const selection = ctx.getData<SelectionStageOutput>("selection");
    const personIds = selection.selectedIds;
    const count = personIds.length;

    const measured = measureSnapshot(world, personIds, config.ms, {
      stageSeed: 1,
      applyError: true,
      applyBounds: true,
    });

    // Extract read-only copy of latent true values aligned with `personIds`
    const trueValuesObj: Record<string, Float32Array> = {};
    for (let pIdx = 0; pIdx < PHENOTYPE_IDS.length; pIdx++) {
      const pheno = PHENOTYPE_IDS[pIdx];
      if (!pheno) continue;
      const src = world.snapshot.byPhenotype[pheno];
      const dst = new Float32Array(count);
      for (let k = 0; k < count; k++) {
        const id = personIds[k] ?? 0;
        dst[k] = src[id] ?? Number.NaN;
      }
      trueValuesObj[pheno] = dst;
    }
    const trueValues = trueValuesObj as Readonly<Record<PhenotypeId, Float32Array>>;

    const focusPheno = config.msVar;
    const trueFocus = computeDescriptiveStats(trueValues[focusPheno]);
    const measFocus = computeDescriptiveStats(measured.byPhenotype[focusPheno]);

    return {
      config: structuredClone(config),
      count,
      personIds,
      measured,
      trueValues,
      summary: {
        count,
        focusPhenotype: focusPheno,
        trueMeanFocus: trueFocus.mean,
        trueSdFocus: trueFocus.sd,
        measuredMeanFocus: measFocus.mean,
        measuredSdFocus: measFocus.sd,
        missRatePct: config.mx.miss,
        dropRatePct: config.mx.drop,
      },
    };
  },
};
