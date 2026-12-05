/**
 * @bcas/stages — Zero-external-dependency declarative 8-stage plugin pipeline
 * (`world`, `enrollment`, `selection`, `measurement`, `analysis`, `followup`,
 * `intervention`, `imagine`, and `export`) built strictly on `@bcas/core`.
 */

import { createDefaultSettings, type SettingsDocument } from "@bcas/core";
import { analysisStage } from "./analysis.ts";
import { enrollmentStage } from "./enrollment.ts";
import { exportStage } from "./export.ts";
import { followupStage } from "./followup.ts";
import { imagineStage } from "./imagine.ts";
import { interventionStage } from "./intervention.ts";
import { measurementStage } from "./measurement.ts";
import { type PipelineResult, runPipeline, StageRegistry } from "./registry.ts";
import { selectionStage } from "./selection.ts";
import { createWorldStage, type WorldStageOptions, worldStage } from "./world.ts";

export * from "./analysis.ts";
export * from "./enrollment.ts";
export * from "./export.ts";
export * from "./followup.ts";
export * from "./imagine.ts";
export * from "./intervention.ts";
export * from "./measurement.ts";
export * from "./registry.ts";
export * from "./selection.ts";
export * from "./stats.ts";
export * from "./world.ts";

/** Create a `StageRegistry` pre-populated with all canonical BCAS research stages. */
export function createDefaultStageRegistry(options?: WorldStageOptions): StageRegistry {
  return new StageRegistry()
    .register(options ? createWorldStage(options) : worldStage)
    .register(enrollmentStage)
    .register(selectionStage)
    .register(measurementStage)
    .register(analysisStage)
    .register(followupStage)
    .register(interventionStage)
    .register(exportStage)
    .register(imagineStage);
}

/** Convert a v104-compatible `SettingsDocument` into a `stageConfigs` map for `runPipeline`. */
export function settingsToStageConfigs(settings: SettingsDocument): Record<string, unknown> {
  const configs: Record<string, unknown> = {
    world: structuredClone(settings.world),
    enrollment: { ...settings.enroll },
    selection: structuredClone(settings.select),
    measurement: structuredClone(settings.measure),
    analysis: { ...settings.analysis },
    followup: { ...settings.analysis },
    intervention: { ...settings.interv },
    export: { ...exportStage.defaultConfig },
    imagine: { ...imagineStage.defaultConfig },
  };
  if (settings.stages) {
    for (const [stageId, stageCfg] of Object.entries(settings.stages)) {
      const base = configs[stageId];
      if (typeof base === "object" && base !== null && !Array.isArray(base)) {
        configs[stageId] = { ...(base as Record<string, unknown>), ...structuredClone(stageCfg) };
      } else {
        configs[stageId] = structuredClone(stageCfg);
      }
    }
  }
  return configs;
}

/** Create default stage configurations across all canonical BCAS stages. */
export function createDefaultStageConfigs(): Record<string, unknown> {
  return settingsToStageConfigs(createDefaultSettings());
}

/** Convenience runner executing the canonical stage pipeline directly from a `SettingsDocument`. */
export function runSettingsPipeline(
  settings: SettingsDocument,
  targetStageIds?: readonly string[],
  registry: StageRegistry = createDefaultStageRegistry(),
): PipelineResult {
  return runPipeline(registry, settingsToStageConfigs(settings), targetStageIds);
}
