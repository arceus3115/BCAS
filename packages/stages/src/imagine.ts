/**
 * Stage 8 (`imagine`): Open extensibility slot & single-file plugin builder (`defineImagineStage`
 * and `registerImagineStage`) so researchers or coding agents can add custom stages without
 * modifying core simulation math or unrelated stages.
 */

import type { ParamDef, ValidationIssue } from "@bcas/core";
import {
  type MockupEvidenceBlock,
  type StageContext,
  type StagePlugin,
  type StageRegistry,
  validateObjectAgainstSchema,
} from "./registry.ts";

export interface ImagineSlotConfig {
  readonly enabled: boolean;
  readonly label: string;
}

export interface ImagineSlotOutput {
  readonly enabled: boolean;
  readonly label: string;
  readonly summary: Record<string, number | string | boolean>;
}

export const IMAGINE_SLOT_PARAM_DEFS: readonly ParamDef[] = [
  {
    key: "enabled",
    label: "Enable custom Imagine slot",
    type: "boolean",
    group: "imagine",
    default: true,
    description: "Controls execution of the custom Imagine extensibility stage slot.",
  },
  {
    key: "label",
    label: "Hypothesis label",
    type: "select",
    group: "imagine",
    default: "default",
    options: [{ value: "default", label: "Default extensibility slot" }],
    description: "Identifier for an Imagine extension configuration.",
  },
];

export interface DefineImagineStageOptions<TConfig, TOutput> {
  readonly id: string;
  readonly label: string;
  readonly dependsOn: readonly string[];
  readonly defaultConfig: TConfig;
  readonly paramsSchema?: readonly ParamDef[];
  readonly validateConfig?: (config: unknown) => ValidationIssue[];
  readonly execute: (ctx: StageContext, config: TConfig) => TOutput;
  readonly renderMockupEvidence?: (
    output: TOutput,
  ) => MockupEvidenceBlock | readonly MockupEvidenceBlock[] | null;
}

/**
 * Single-file declarative helper for authoring a custom `Imagine` stage plugin.
 * Automatically derives strict schema validation from `paramsSchema` unless custom
 * `validateConfig` is supplied.
 */
export function defineImagineStage<TConfig, TOutput>(
  spec: DefineImagineStageOptions<TConfig, TOutput>,
): StagePlugin<TConfig, TOutput> {
  const paramsSchema = spec.paramsSchema ?? [];
  return {
    id: spec.id,
    label: spec.label,
    dependsOn: spec.dependsOn,
    defaultConfig: spec.defaultConfig,
    paramsSchema,
    validateConfig:
      spec.validateConfig ??
      ((config: unknown): ValidationIssue[] =>
        validateObjectAgainstSchema(config, paramsSchema, spec.label)),
    execute: spec.execute,
    ...(spec.renderMockupEvidence ? { renderMockupEvidence: spec.renderMockupEvidence } : {}),
  };
}

/**
 * Register a custom `Imagine` stage into an existing `StageRegistry`.
 * When `plugin.id === "imagine"`, cleanly replaces the placeholder extensibility slot;
 * otherwise registers as a new stage ID and verifies topological acyclicity immediately.
 */
export function registerImagineStage<TConfig, TOutput>(
  registry: StageRegistry,
  plugin: StagePlugin<TConfig, TOutput>,
): StageRegistry {
  registry.register(plugin, { replace: plugin.id === "imagine" });
  registry.topologicalOrder();
  return registry;
}

/** Default lightweight placeholder stage occupying the canonical `"imagine"` extensibility slot. */
export const imagineStage: StagePlugin<ImagineSlotConfig, ImagineSlotOutput> = defineImagineStage<
  ImagineSlotConfig,
  ImagineSlotOutput
>({
  id: "imagine",
  label: "Imagine",
  dependsOn: ["world"],
  defaultConfig: {
    enabled: true,
    label: "default",
  },
  paramsSchema: IMAGINE_SLOT_PARAM_DEFS,
  validateConfig(config: unknown): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    if (typeof config !== "object" || config === null || Array.isArray(config)) {
      issues.push({
        path: "",
        code: "INVALID_TYPE",
        message: "Imagine slot config must be a plain object.",
        severity: "error",
      });
      return issues;
    }
    const rec = config as Record<string, unknown>;
    for (const k of Object.keys(rec)) {
      if (k !== "enabled" && k !== "label") {
        issues.push({
          path: k,
          code: "UNKNOWN_KEY",
          message: `Unknown configuration key "${k}".`,
          severity: "error",
        });
      }
    }
    if (typeof rec.enabled !== "boolean") {
      issues.push({
        path: "enabled",
        code: "INVALID_TYPE",
        message: "Imagine enabled must be a boolean.",
        severity: "error",
      });
    }
    if (typeof rec.label !== "string" || rec.label.length === 0) {
      issues.push({
        path: "label",
        code: "INVALID_TYPE",
        message: "Imagine label must be a non-empty string.",
        severity: "error",
      });
    }
    return issues;
  },
  execute(_ctx: StageContext, config: ImagineSlotConfig): ImagineSlotOutput {
    return {
      enabled: config.enabled,
      label: config.label,
      summary: {
        enabled: config.enabled,
        label: config.label,
      },
    };
  },
});
