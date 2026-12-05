/**
 * Configuration loading, strict validation (`WorldConfig` & `SettingsDocument`),
 * causal-chain / stage-pipeline DAG linting, and baseline scorecard loading for `@bcas/cli`.
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type ChainRegistry,
  createDefaultSettings,
  DEFAULT_CHAIN_REGISTRY,
  diffScorecards,
  evaluateRealityChecks,
  migrateSettings,
  PHENOTYPE_IDS,
  type PhenotypeId,
  type RealityCheckEntry,
  type RealityCheckScorecard,
  runWorld,
  SETTINGS_SCHEMA_VERSION,
  type SettingsDocument,
  type ValidationIssue,
  validateMeasurementConfig,
  validateWorldConfig,
  type WorldConfig,
  type WorldParams,
} from "@bcas/core";
import {
  createDefaultStageRegistry,
  StageCycleError,
  StageDependencyError,
  type StageRegistry,
} from "@bcas/stages";
import {
  PATCH_REGISTRY_FILENAME,
  resolveActivePatchStack,
  resolvePatchRegistryDir,
} from "./patch-store.ts";

export const DEFAULT_BASELINE_CONFIG_PATH = fileURLToPath(
  new URL("../../../configs/v105-default.json", import.meta.url),
);

export type ConfigFormat = "settings" | "world" | "unknown";

export interface LintReport {
  readonly ok: boolean;
  readonly valid: boolean;
  readonly file: string;
  readonly format: ConfigFormat;
  readonly errorCount: number;
  readonly warningCount: number;
  readonly issues: readonly ValidationIssue[];
  readonly chains: {
    readonly count: number;
    readonly order: readonly string[];
    readonly hasCycle: boolean;
    readonly chainCycles: readonly (readonly string[])[];
    readonly variableCycles: readonly (readonly string[])[];
  };
  readonly stages: {
    readonly count: number;
    readonly order: readonly string[];
    readonly hasCycle: boolean;
    readonly cycles: readonly (readonly string[])[];
  };
}

export interface LoadedSettingsResult {
  readonly configPath: string;
  readonly format: "settings" | "world";
  readonly settings: SettingsDocument;
  readonly notes: readonly string[];
}

export interface LoadedDiffTarget {
  readonly sourcePath: string;
  readonly sourceKind: "scorecard" | "cli_test_json" | "config";
  readonly scorecard: RealityCheckScorecard;
}

export class CliConfigError extends Error {
  readonly exitCode: number;
  readonly issues: readonly ValidationIssue[];

  constructor(message: string, exitCode = 1, issues: readonly ValidationIssue[] = []) {
    super(message);
    this.name = "CliConfigError";
    this.exitCode = exitCode;
    this.issues = issues;
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function prefixIssuePath(prefix: string, issue: ValidationIssue): ValidationIssue {
  if (!prefix) return issue;
  const nextPath =
    issue.path === ""
      ? prefix
      : issue.path === prefix || issue.path.startsWith(`${prefix}.`)
        ? issue.path
        : `${prefix}.${issue.path}`;
  return { ...issue, path: nextPath };
}

function pushLintIssue(
  issues: ValidationIssue[],
  path: string,
  code: string,
  message: string,
  severity: ValidationIssue["severity"] = "error",
): void {
  issues.push({ path, code, message, severity });
}

function validateSettingsMeasureBlock(measureRaw: unknown, issues: ValidationIssue[]): void {
  if (!isPlainObject(measureRaw)) {
    pushLintIssue(
      issues,
      "measure",
      measureRaw === undefined ? "MISSING_KEY" : "INVALID_TYPE",
      "Expected measurement configuration object `measure`.",
    );
    return;
  }

  for (const key of Object.keys(measureRaw)) {
    if (key !== "ms" && key !== "msVar" && key !== "mx") {
      pushLintIssue(issues, `measure.${key}`, "UNKNOWN_KEY", `Unknown measurement key "${key}".`);
    }
  }

  if (measureRaw.msVar !== undefined) {
    if (
      typeof measureRaw.msVar !== "string" ||
      !PHENOTYPE_IDS.includes(measureRaw.msVar as PhenotypeId)
    ) {
      pushLintIssue(
        issues,
        "measure.msVar",
        "INVALID_OPTION",
        `measure.msVar must be one of [${PHENOTYPE_IDS.join(", ")}].`,
      );
    }
  }

  const measRes = validateMeasurementConfig(measureRaw.ms, measureRaw.mx);
  for (const issue of measRes.issues) {
    issues.push(prefixIssuePath("measure", issue));
  }
}

function validateDownstreamStageBlocks(
  raw: Record<string, unknown>,
  stageRegistry: StageRegistry,
  issues: ValidationIssue[],
): void {
  const mappings: readonly { readonly docKey: string; readonly stageId: string }[] = [
    { docKey: "enroll", stageId: "enrollment" },
    { docKey: "select", stageId: "selection" },
    { docKey: "analysis", stageId: "analysis" },
    { docKey: "interv", stageId: "intervention" },
  ];

  for (const { docKey, stageId } of mappings) {
    if (!(docKey in raw)) continue;
    const plugin = stageRegistry.get(stageId);
    if (!plugin) continue;
    const stageIssues = plugin.validateConfig(raw[docKey]);
    for (const issue of stageIssues) {
      issues.push(prefixIssuePath(docKey, issue));
    }
  }

  if ("stages" in raw && raw.stages !== undefined) {
    if (!isPlainObject(raw.stages)) {
      pushLintIssue(
        issues,
        "stages",
        "INVALID_TYPE",
        "`stages` must be a plain object keyed by stage ID.",
      );
    } else {
      for (const [stageId, stageCfg] of Object.entries(raw.stages)) {
        if (!isPlainObject(stageCfg)) {
          pushLintIssue(
            issues,
            `stages.${stageId}`,
            "INVALID_TYPE",
            `Stage config "stages.${stageId}" must be a plain object.`,
          );
          continue;
        }
        const plugin = stageRegistry.get(stageId);
        if (!plugin) continue;
        const stageIssues = plugin.validateConfig(stageCfg);
        for (const issue of stageIssues) {
          issues.push(prefixIssuePath(`stages.${stageId}`, issue));
        }
      }
    }
  }
}

export interface LintOptions {
  readonly fileLabel?: string;
  readonly chainRegistry?: ChainRegistry<WorldParams>;
  readonly stageRegistry?: StageRegistry;
}

/**
 * Validate a parsed configuration object (`SettingsDocument` or `WorldConfig`) along with
 * causal chain DAG acyclicity (`detectChainCycles`) and stage dependency DAG acyclicity (`StageRegistry.detectCycles`).
 */
export function lintConfigData(raw: unknown, options: LintOptions = {}): LintReport {
  const file = options.fileLabel ?? "<inline>";
  const chainRegistry = options.chainRegistry ?? DEFAULT_CHAIN_REGISTRY;
  const stageRegistry = options.stageRegistry ?? createDefaultStageRegistry();

  const issues: ValidationIssue[] = [];
  let format: ConfigFormat = "unknown";
  let worldForChainCheck: WorldConfig | null = null;

  if (!isPlainObject(raw)) {
    pushLintIssue(issues, "", "INVALID_TYPE", "Configuration root must be a JSON object.");
  } else if (raw.kind === "settings") {
    format = "settings";
    const version = typeof raw.v === "number" && Number.isFinite(raw.v) ? raw.v : null;
    if (version !== null && version > 0 && version < SETTINGS_SCHEMA_VERSION) {
      try {
        const migrated = migrateSettings(raw);
        for (const note of migrated.notes) {
          pushLintIssue(issues, "v", "LEGACY_MIGRATION", note, "warning");
        }
        const worldVal = validateWorldConfig(migrated.settings.world, chainRegistry);
        for (const issue of worldVal.issues) {
          issues.push(prefixIssuePath("world", issue));
        }
        if (worldVal.valid) {
          worldForChainCheck = migrated.settings.world;
        }
        validateSettingsMeasureBlock(migrated.settings.measure, issues);
        validateDownstreamStageBlocks(
          migrated.settings as unknown as Record<string, unknown>,
          stageRegistry,
          issues,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        pushLintIssue(issues, "", "MIGRATION_ERROR", msg);
      }
    } else {
      const worldVal = validateWorldConfig(raw.world, chainRegistry);
      for (const issue of worldVal.issues) {
        issues.push(prefixIssuePath("world", issue));
      }
      if (worldVal.valid && isPlainObject(raw.world)) {
        worldForChainCheck = raw.world as unknown as WorldConfig;
      }
      validateSettingsMeasureBlock(raw.measure, issues);
      validateDownstreamStageBlocks(raw, stageRegistry, issues);
    }
  } else if ("p" in raw || "cohort" in raw) {
    format = "world";
    const worldVal = validateWorldConfig(raw, chainRegistry);
    issues.push(...worldVal.issues);
    if (worldVal.valid) {
      worldForChainCheck = raw as unknown as WorldConfig;
    }
  } else {
    pushLintIssue(
      issues,
      "",
      "INVALID_DOCUMENT",
      'Expected either a BCAS SettingsDocument (kind === "settings") or a WorldConfig ({ p, cohort }).',
    );
  }

  // Causal chain DAG validation
  const chainCycleReport = chainRegistry.detectCycles();
  for (const cycle of chainCycleReport.chainCycles) {
    pushLintIssue(
      issues,
      "chains",
      "CHAIN_CYCLE",
      `Circular causal chain dependency detected: ${cycle.join(" -> ")}.`,
    );
  }
  for (const cycle of chainCycleReport.variableCycles) {
    pushLintIssue(
      issues,
      "chains",
      "VARIABLE_CYCLE",
      `Circular causal variable dependency detected: ${cycle.join(" -> ")}.`,
    );
  }

  let chainOrder: string[] = [];
  if (!chainCycleReport.hasCycle) {
    try {
      chainOrder = chainRegistry.getOrdered().map((c) => c.id);
      if (worldForChainCheck) {
        const seenKeys = new Set(issues.map((i) => `${i.code}:${i.path}`));
        const chainIssues = chainRegistry.validateAll(worldForChainCheck.p, worldForChainCheck);
        for (const issue of chainIssues) {
          const prefixed = format === "settings" ? prefixIssuePath("world", issue) : issue;
          const key = `${prefixed.code}:${prefixed.path}`;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            issues.push(prefixed);
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      pushLintIssue(issues, "chains", "CHAIN_DEPENDENCY_ERROR", msg);
    }
  }

  // Stage pipeline DAG validation
  const stageCycles = stageRegistry.detectCycles();
  for (const cycle of stageCycles) {
    pushLintIssue(
      issues,
      "stages",
      "STAGE_CYCLE",
      `Circular stage dependency detected: ${cycle.join(" -> ")}.`,
    );
  }

  let stageOrder: string[] = [];
  try {
    stageOrder = stageRegistry.topologicalOrder().map((s) => s.id);
  } catch (err) {
    if (err instanceof StageCycleError) {
      if (stageCycles.length === 0) {
        pushLintIssue(issues, "stages", "STAGE_CYCLE", err.message);
      }
    } else if (err instanceof StageDependencyError) {
      pushLintIssue(issues, "stages", "STAGE_DEPENDENCY_ERROR", err.message);
    } else {
      const msg = err instanceof Error ? err.message : String(err);
      pushLintIssue(issues, "stages", "STAGE_DEPENDENCY_ERROR", msg);
    }
  }

  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warningCount = issues.filter((i) => i.severity === "warning").length;
  const hasAnyCycle = chainCycleReport.hasCycle || stageCycles.length > 0;
  const valid = errorCount === 0 && !hasAnyCycle;

  return {
    ok: valid,
    valid,
    file,
    format,
    errorCount,
    warningCount,
    issues,
    chains: {
      count: chainRegistry.list().length,
      order: chainOrder,
      hasCycle: chainCycleReport.hasCycle,
      chainCycles: chainCycleReport.chainCycles,
      variableCycles: chainCycleReport.variableCycles,
    },
    stages: {
      count: stageRegistry.list().length,
      order: stageOrder,
      hasCycle: stageCycles.length > 0,
      cycles: stageCycles,
    },
  };
}

/** Read and lint a JSON config file on disk. */
export function lintConfigFile(configPath: string, options: LintOptions = {}): LintReport {
  const resolved = resolve(configPath);
  if (!existsSync(resolved)) {
    return {
      ok: false,
      valid: false,
      file: resolved,
      format: "unknown",
      errorCount: 1,
      warningCount: 0,
      issues: [
        {
          path: "",
          code: "FILE_NOT_FOUND",
          message: `Config file not found: ${resolved}`,
          severity: "error",
        },
      ],
      chains: {
        count: DEFAULT_CHAIN_REGISTRY.list().length,
        order: [],
        hasCycle: false,
        chainCycles: [],
        variableCycles: [],
      },
      stages: {
        count: createDefaultStageRegistry().list().length,
        order: [],
        hasCycle: false,
        cycles: [],
      },
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(resolved, "utf8"));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      valid: false,
      file: resolved,
      format: "unknown",
      errorCount: 1,
      warningCount: 0,
      issues: [
        {
          path: "",
          code: "INVALID_JSON",
          message: `Invalid JSON in ${resolved}: ${msg}`,
          severity: "error",
        },
      ],
      chains: {
        count: DEFAULT_CHAIN_REGISTRY.list().length,
        order: [],
        hasCycle: false,
        chainCycles: [],
        variableCycles: [],
      },
      stages: {
        count: createDefaultStageRegistry().list().length,
        order: [],
        hasCycle: false,
        cycles: [],
      },
    };
  }

  return lintConfigData(parsed, { ...options, fileLabel: resolved });
}

/**
 * Strictly load and validate a configuration file (`SettingsDocument` or `WorldConfig`)
 * into a ready-to-run `SettingsDocument`. Throws `CliConfigError` if missing, malformed, or invalid.
 */
export function loadValidatedSettings(
  configPath?: string,
  options?: {
    readonly chainRegistry?: ChainRegistry<WorldParams>;
    readonly stageRegistry?: StageRegistry;
    readonly patchRegistryDir?: string;
  },
): LoadedSettingsResult {
  if (!configPath) {
    const patchDir = resolvePatchRegistryDir(options?.patchRegistryDir);
    const regFile = join(patchDir, PATCH_REGISTRY_FILENAME);
    if (existsSync(regFile)) {
      const { store, resolution } = resolveActivePatchStack(patchDir);
      const label =
        resolution.attachedLabs.length > 0
          ? `<patch:${store.registry.activePatchId}+${resolution.attachedLabs.join(",")}>`
          : `<patch:${store.registry.activePatchId}>`;
      return {
        configPath: label,
        format: "settings",
        settings: resolution.settings,
        notes:
          resolution.conflicts.length > 0
            ? resolution.conflicts.map(
                (c) =>
                  `lab conflict on ${c.keyPath}: ${c.previousPatchId} -> ${c.overridingPatchId}`,
              )
            : [],
      };
    }
    if (!existsSync(DEFAULT_BASELINE_CONFIG_PATH)) {
      return {
        configPath: "<embedded:v105-default>",
        format: "settings",
        settings: createDefaultSettings(),
        notes: [],
      };
    }
  }

  const resolved = configPath ? resolve(configPath) : DEFAULT_BASELINE_CONFIG_PATH;
  if (!existsSync(resolved)) {
    throw new CliConfigError(`Configuration file not found: ${resolved}`, 1);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(resolved, "utf8"));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new CliConfigError(`Failed to parse JSON in ${resolved}: ${msg}`, 1);
  }

  const report = lintConfigData(parsed, {
    fileLabel: resolved,
    ...(options?.chainRegistry ? { chainRegistry: options.chainRegistry } : {}),
    ...(options?.stageRegistry ? { stageRegistry: options.stageRegistry } : {}),
  });
  if (!report.valid) {
    const errors = report.issues.filter((i) => i.severity === "error");
    const preview = errors
      .slice(0, 5)
      .map((i) => `${i.path || "<root>"}: ${i.message} [${i.code}]`)
      .join("; ");
    throw new CliConfigError(`Invalid configuration (${resolved}): ${preview}`, 1, report.issues);
  }

  const notes = report.issues.filter((i) => i.severity === "warning").map((i) => i.message);

  if (report.format === "settings") {
    const migrated = migrateSettings(parsed);
    return {
      configPath: resolved,
      format: "settings",
      settings: migrated.settings,
      notes,
    };
  }

  const settings = createDefaultSettings();
  settings.world = structuredClone(parsed as WorldConfig);
  return {
    configPath: resolved,
    format: "world",
    settings,
    notes,
  };
}

function isRealityCheckScorecardShape(raw: unknown): raw is RealityCheckScorecard {
  if (!isPlainObject(raw)) return false;
  if (!Array.isArray(raw.checks) || !isPlainObject(raw.byId)) return false;
  if (typeof raw.passCount !== "number" || typeof raw.totalCount !== "number") return false;
  for (const item of raw.checks) {
    if (!isPlainObject(item) || typeof item.id !== "string" || typeof item.inRange !== "boolean") {
      return false;
    }
  }
  return true;
}

function normalizeScorecard(raw: RealityCheckScorecard): RealityCheckScorecard {
  const byId: Record<string, RealityCheckEntry> = {};
  for (const entry of raw.checks) {
    byId[entry.id] = entry;
  }
  return {
    ...raw,
    byId: byId as RealityCheckScorecard["byId"],
  };
}

/**
 * Load a `--diff` target from either:
 * 1) a saved `RealityCheckScorecard` JSON,
 * 2) an `aging-check test --json` payload containing `.scorecard`, or
 * 3) another `SettingsDocument` / `WorldConfig` JSON (which is validated and simulated).
 */
export function loadDiffBaseline(diffPath: string): LoadedDiffTarget {
  const resolved = resolve(diffPath);
  if (!existsSync(resolved)) {
    throw new CliConfigError(`Diff baseline file not found: ${resolved}`, 1);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(resolved, "utf8"));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new CliConfigError(`Failed to parse JSON in diff file ${resolved}: ${msg}`, 1);
  }

  if (isRealityCheckScorecardShape(parsed)) {
    return {
      sourcePath: resolved,
      sourceKind: "scorecard",
      scorecard: normalizeScorecard(parsed),
    };
  }

  if (isPlainObject(parsed) && isRealityCheckScorecardShape(parsed.scorecard)) {
    return {
      sourcePath: resolved,
      sourceKind: "cli_test_json",
      scorecard: normalizeScorecard(parsed.scorecard),
    };
  }

  const loaded = loadValidatedSettings(resolved);
  const world = runWorld(loaded.settings.world);
  const scorecard = evaluateRealityChecks(world, loaded.settings.measure.ms);
  return {
    sourcePath: resolved,
    sourceKind: "config",
    scorecard,
  };
}

export { diffScorecards };
