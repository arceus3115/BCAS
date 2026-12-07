/**
 * Implementations & JSON Schema definitions for all 10 BCAS MCP tools:
 * `get_invariants`, `run_simulation`, `test_selection_filter`,
 * `run_intervention_trial`, `mutate_causal_chain`, `get_equations`,
 * `compare_worlds`, `manage_patches`, `plugin_start`, and `bundle_html`.
 * Zero external dependencies; never mutates baseline files on disk.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import {
  A_POS_CL,
  AGE_MAX,
  AGE_MIN,
  type AnalysisVarId,
  type BcasPatch,
  type ChainRegistry,
  ClinicalStageCode,
  compareWorlds,
  createBuiltinCorePatches,
  createDefaultInsightsDocument,
  createDefaultRealityCheckRegistry,
  createDefaultSettings,
  DEFAULT_CHAIN_REGISTRY,
  describeWorldEquations,
  diffPatches,
  diffScorecards,
  evaluateRealityChecks,
  LONGITUDINAL_VAR_IDS,
  type LongitudinalVarId,
  type PatchRegistryDocument,
  PHENOTYPE_IDS,
  type PhenotypeId,
  parseSettingsJson,
  patchIdToFilename,
  type RealityCheckRegistry,
  resolvePatchRef,
  resolvePatchStack,
  runWorld,
  type SettingsDocument,
  T_POS_SUVR,
  type ValidationIssue,
  validatePatch,
  validatePatchRegistry,
  validateWorldConfig,
  WORLD_PARAM_MAP,
  type WorldParams,
  type WorldStratumPreset,
  type WorldSubgroupFilter,
} from "@bcas/core";
import {
  type AnalysisStageOutput,
  createDefaultStageRegistry,
  createSelectionPresetConfig,
  type InterventionStageOutput,
  runPipeline,
  SELECTION_PRESET_IDS,
  type SelectionPresetId,
  type SelectionStageOutput,
  type StageContext,
  type StageRegistry,
  selectionStage,
  settingsToStageConfigs,
} from "@bcas/stages";

export interface BcasMcpOptions {
  readonly chainRegistry?: ChainRegistry<WorldParams> | undefined;
  readonly stageRegistry?: StageRegistry | undefined;
  readonly realityCheckRegistry?: RealityCheckRegistry | undefined;
}

import {
  isPlainObject,
  type McpCallToolResult,
  type McpToolRegistration,
  makeToolError,
  makeToolSuccess,
} from "./jsonrpc.ts";

const DEFAULT_BASELINE_URL = new URL("../../../configs/v105-default.json", import.meta.url);
const DEFAULT_INSIGHTS_URL = new URL("../../../configs/insights.json", import.meta.url);
const DEFAULT_PATCH_DIR_URL = new URL("../../../configs/patches", import.meta.url);

const INTERVENTION_TARGET_IDS = ["aging", "ad", "amy", "tau", "cv", "sleep", "eng"] as const;
const INTERVENTION_TARGET_ALIASES: Readonly<
  Record<string, (typeof INTERVENTION_TARGET_IDS)[number]>
> = {
  aging: "aging",
  ad: "ad",
  ad_cascade: "ad",
  amy: "amy",
  amyloid: "amy",
  tau: "tau",
  cv: "cv",
  cardiovascular: "cv",
  wmh: "cv",
  sleep: "sleep",
  eng: "eng",
  engage: "eng",
  engagement: "eng",
};

const ANALYSIS_ALL_VARS: readonly AnalysisVarId[] = [...PHENOTYPE_IDS, "age"];
const PHENOTYPE_ALIASES: Readonly<Record<string, AnalysisVarId>> = {
  age: "age",
  mem: "mem",
  memory: "mem",
  episodic: "mem",
  sem: "sem",
  semantic: "sem",
  spd: "spd",
  speed: "spd",
  exe: "exe",
  executive: "exe",
  mot: "mot",
  motivation: "mot",
  mmse: "mmse",
  cdr: "cdr",
  cdrsb: "cdr",
  cdr_sb: "cdr",
  wba: "wba",
  wb: "wba",
  wholebrain: "wba",
  whole_brain: "wba",
  tiv: "tiv",
  etiv: "tiv",
  hip: "hip",
  hipp: "hip",
  hippocampus: "hip",
  ctx: "ctx",
  cortex: "ctx",
  wmh: "wmh",
  amy: "amy",
  amyloid: "amy",
  ptau: "ptau",
  ptau217: "ptau",
  tau: "tau",
};

const LONGITUDINAL_PRESET_SET: ReadonlySet<SelectionPresetId> = new Set([
  "maint",
  "maintainer",
  "slope_maintainer",
]);

interface RawInsightParagraph {
  readonly updateDate?: string | null;
  readonly text: string;
}

interface RawInsightEntry {
  readonly id: string;
  readonly title: string;
  readonly capturedDate: string | null;
  readonly paragraphs: readonly (string | RawInsightParagraph)[];
}

interface RawInsightsDocument {
  readonly version: number;
  readonly sourceVersion: string;
  readonly sourceDate: string;
  readonly description: string;
  readonly entries: readonly RawInsightEntry[];
}

function resolveBcasCliInvocation(): {
  readonly command: string;
  readonly baseArgs: readonly string[];
} {
  const monorepoCli = fileURLToPath(new URL("../../cli/src/cli.ts", import.meta.url));
  if (existsSync(monorepoCli)) {
    return { command: process.execPath, baseArgs: [monorepoCli] };
  }
  const siblingCli = fileURLToPath(new URL("../cli/cli.js", import.meta.url));
  if (existsSync(siblingCli)) {
    return { command: process.execPath, baseArgs: [siblingCli] };
  }
  return { command: "bcas", baseArgs: [] };
}

function roundNum(value: number | null | undefined, digits = 4): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function resolveMcpPatchDir(overrideDir?: string): string {
  if (overrideDir && overrideDir.trim().length > 0) return resolve(overrideDir);
  const envDir = process.env.BCAS_PATCH_DIR;
  if (envDir && envDir.trim().length > 0) return resolve(envDir);
  return fileURLToPath(DEFAULT_PATCH_DIR_URL);
}

function loadMcpPatchStore(overrideDir?: string): {
  readonly dir: string;
  readonly regPath: string;
  readonly registry: PatchRegistryDocument;
  readonly patchMap: Map<string, BcasPatch>;
} {
  const dir = resolveMcpPatchDir(overrideDir);
  const regPath = join(dir, "registry.json");
  if (!existsSync(regPath)) {
    mkdirSync(dir, { recursive: true });
    const { patches, registry } = createBuiltinCorePatches();
    for (const p of patches) {
      const pPath = join(dir, patchIdToFilename(p.id));
      mkdirSync(dirname(pPath), { recursive: true });
      writeFileSync(pPath, `${JSON.stringify(p, null, 2)}\n`, "utf8");
    }
    writeFileSync(regPath, `${JSON.stringify(registry, null, 2)}\n`, "utf8");
  }
  const rawReg = JSON.parse(readFileSync(regPath, "utf8")) as unknown;
  const regVal = validatePatchRegistry(rawReg);
  if (!regVal.valid) {
    throw new Error(`Invalid patch registry (${regPath}): ${regVal.issues[0]?.message ?? ""}`);
  }
  const registry = rawReg as PatchRegistryDocument;
  const patchMap = new Map<string, BcasPatch>();
  for (const entry of registry.patches) {
    const rawPatch = JSON.parse(readFileSync(join(dir, entry.file), "utf8")) as unknown;
    const pv = validatePatch(rawPatch);
    if (!pv.valid) {
      throw new Error(`Invalid patch "${entry.id}": ${pv.issues[0]?.message ?? ""}`);
    }
    patchMap.set(entry.id, rawPatch as BcasPatch);
  }
  return { dir, regPath, registry, patchMap };
}

function loadBaselineSettingsClone(): SettingsDocument {
  const patchDir = resolveMcpPatchDir();
  if (existsSync(join(patchDir, "registry.json"))) {
    try {
      const store = loadMcpPatchStore(patchDir);
      const res = resolvePatchStack(
        createDefaultSettings(),
        store.patchMap,
        store.registry.activePatchId,
        store.registry.attachedLabs,
      );
      if (res.validation.valid) {
        return structuredClone(res.settings);
      }
    } catch {
      // Fall back to baseline JSON file below
    }
  }
  const baselineFile = fileURLToPath(DEFAULT_BASELINE_URL);
  if (!existsSync(baselineFile)) {
    return createDefaultSettings();
  }
  const rawJson = readFileSync(baselineFile, "utf8");
  const parsed = parseSettingsJson(rawJson);
  if (!parsed.validation.valid) {
    throw new Error(
      `Baseline config invalid: ${parsed.validation.issues[0]?.message ?? "unknown error"}`,
    );
  }
  return structuredClone(parsed.settings);
}

function summarizeInsightText(entry: RawInsightEntry, maxChars = 115): string {
  const first = entry.paragraphs[0];
  const raw =
    typeof first === "string"
      ? first
      : isPlainObject(first) && typeof first.text === "string"
        ? first.text
        : "";
  const normalized = raw.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  const sentenceEnd = normalized.indexOf(". ");
  if (sentenceEnd > 24 && sentenceEnd + 1 <= maxChars) {
    return normalized.slice(0, sentenceEnd + 1);
  }
  return `${normalized.slice(0, maxChars - 3).trimEnd()}...`;
}

function loadInsightsDocument(): RawInsightsDocument {
  const insightsFile = fileURLToPath(DEFAULT_INSIGHTS_URL);
  if (!existsSync(insightsFile)) {
    return createDefaultInsightsDocument() as unknown as RawInsightsDocument;
  }
  const raw = JSON.parse(readFileSync(insightsFile, "utf8")) as unknown;
  if (!isPlainObject(raw) || !Array.isArray(raw.entries)) {
    throw new Error("Malformed configs/insights.json");
  }
  return raw as unknown as RawInsightsDocument;
}

function validateAllowedKeys(
  args: Record<string, unknown>,
  allowed: ReadonlySet<string>,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const key of Object.keys(args)) {
    if (!allowed.has(key)) {
      issues.push({
        path: key,
        code: "UNKNOWN_ARG",
        message: `Unknown argument "${key}".`,
        severity: "error",
      });
    }
  }
  return issues;
}

function checkOptionalInteger(
  args: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
  issues: ValidationIssue[],
): number | undefined {
  const val = args[key];
  if (val === undefined) return undefined;
  if (typeof val !== "number" || !Number.isInteger(val) || val < min || val > max) {
    issues.push({
      path: key,
      code: "OUT_OF_RANGE",
      message: `Argument "${key}" must be an integer in [${min}, ${max}].`,
      severity: "error",
    });
    return undefined;
  }
  return val;
}

function checkOptionalNumber(
  args: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
  issues: ValidationIssue[],
): number | undefined {
  const val = args[key];
  if (val === undefined) return undefined;
  if (typeof val !== "number" || !Number.isFinite(val) || val < min || val > max) {
    issues.push({
      path: key,
      code: "OUT_OF_RANGE",
      message: `Argument "${key}" must be a finite number in [${min}, ${max}].`,
      severity: "error",
    });
    return undefined;
  }
  return val;
}

function checkOptionalBoolean(
  args: Record<string, unknown>,
  key: string,
  issues: ValidationIssue[],
): boolean | undefined {
  const val = args[key];
  if (val === undefined) return undefined;
  if (typeof val !== "boolean") {
    issues.push({
      path: key,
      code: "INVALID_TYPE",
      message: `Argument "${key}" must be a boolean.`,
      severity: "error",
    });
    return undefined;
  }
  return val;
}

function checkDetailMode(
  args: Record<string, unknown>,
  issues: ValidationIssue[],
): "compact" | "full" {
  const raw = args.detail;
  if (raw === undefined) return "full";
  if (raw === "compact" || raw === "full") return raw;
  issues.push({
    path: "detail",
    code: "INVALID_OPTION",
    message: 'Argument "detail" must be "compact" or "full".',
    severity: "error",
  });
  return "full";
}

function getActiveChainIds(
  settings: SettingsDocument,
  chainRegistry: ChainRegistry<WorldParams> = DEFAULT_CHAIN_REGISTRY,
): string[] {
  return describeWorldEquations(settings.world, chainRegistry)
    .chains.filter((c) => c.active)
    .map((c) => c.id);
}

function deduplicateIssues(issues: readonly ValidationIssue[]): ValidationIssue[] {
  const seen = new Set<string>();
  const out: ValidationIssue[] = [];
  for (const issue of issues) {
    const k = `${issue.severity}:${issue.code}:${issue.path}`;
    if (!seen.has(k)) {
      seen.add(k);
      out.push(issue);
    }
  }
  return out;
}

function applyWorldPatchToSettings(
  settings: SettingsDocument,
  configPatchRaw: unknown,
  seed: number | undefined,
  sampleSize: number | undefined,
  extraIssues: ValidationIssue[],
  chainRegistry: ChainRegistry<WorldParams> = DEFAULT_CHAIN_REGISTRY,
): ValidationIssue[] {
  const issues = [...extraIssues];

  if (configPatchRaw !== undefined) {
    if (!isPlainObject(configPatchRaw)) {
      issues.push({
        path: "config_patch",
        code: "INVALID_TYPE",
        message:
          "`config_patch` must be a plain object mapping WorldParams keys (and optional ext).",
        severity: "error",
      });
    } else {
      const pRecord = settings.world.p as unknown as Record<string, unknown>;
      for (const [key, value] of Object.entries(configPatchRaw)) {
        if (key === "ext") {
          if (!isPlainObject(value)) {
            issues.push({
              path: "config_patch.ext",
              code: "INVALID_TYPE",
              message:
                "`config_patch.ext` must be an object mapping custom chain IDs to parameter patches.",
              severity: "error",
            });
          } else {
            const nextExt: Record<string, Record<string, number | boolean | string>> = {
              ...(settings.world.ext as
                | Record<string, Record<string, number | boolean | string>>
                | undefined),
            };
            for (const [cId, cParams] of Object.entries(value)) {
              if (!isPlainObject(cParams)) {
                issues.push({
                  path: `config_patch.ext.${cId}`,
                  code: "INVALID_TYPE",
                  message: `ext.${cId} must be a plain object.`,
                  severity: "error",
                });
              } else {
                nextExt[cId] = {
                  ...(nextExt[cId] ?? {}),
                  ...(cParams as Record<string, number | boolean | string>),
                };
              }
            }
            settings.world.ext = nextExt;
          }
          continue;
        }
        if (!WORLD_PARAM_MAP.has(key)) {
          issues.push({
            path: `config_patch.${key}`,
            code: "UNKNOWN_KEY",
            message: `Unknown WorldParams key "${key}".`,
            severity: "error",
          });
        } else {
          pRecord[key] = value;
        }
      }
    }
  }

  if (seed !== undefined) {
    settings.world.p.seed = seed;
  }
  if (sampleSize !== undefined) {
    settings.world.p.N = sampleSize;
  }

  const worldVal = validateWorldConfig(settings.world, chainRegistry);
  const chainIssues = chainRegistry.validateAll(settings.world.p, settings.world);
  return deduplicateIssues([...issues, ...worldVal.issues, ...chainIssues]);
}

function computeMedian(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.toSorted((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const hi = sorted[mid];
  if (hi === undefined) return null;
  if (sorted.length % 2 === 1) return hi;
  const lo = sorted[mid - 1];
  return lo !== undefined ? 0.5 * (lo + hi) : hi;
}

function summarizeSimulatedWorld(world: ReturnType<typeof runWorld>): Record<string, unknown> {
  const snap = world.snapshot;
  const pop = world.population;
  const totalN = world.count;

  let livingCount = 0;
  let sumAgeLiving = 0;
  let dementiaCount = 0;
  let mciCount = 0;
  let amyPosCount = 0;
  let tauPosCount = 0;
  let sumAmy = 0;
  let nAmy = 0;
  let sumTau = 0;
  let nTau = 0;
  let sumPtau = 0;
  let nPtau = 0;
  let sumHip = 0;
  let nHip = 0;
  let sumCog = 0;
  let nCog = 0;

  let deceasedByStudyYear = 0;
  let sumDeathAgeAll = 0;
  const deathAgesAll: number[] = [];

  for (let i = 0; i < totalN; i++) {
    const dAge = pop.deathAge[i];
    if (dAge !== undefined && Number.isFinite(dAge)) {
      sumDeathAgeAll += dAge;
      deathAgesAll.push(dAge);
    }

    if (snap.aliveAtStudyYear[i] !== 1) {
      deceasedByStudyYear++;
      continue;
    }

    livingCount++;
    sumAgeLiving += snap.ageAtStudyYear[i] ?? 0;
    if (snap.dementiaFlag[i] === 1) {
      dementiaCount++;
    } else if (snap.clinicalStage[i] === ClinicalStageCode.MCI) {
      mciCount++;
    }

    const amy = snap.amyloidCl[i];
    if (amy !== undefined && Number.isFinite(amy)) {
      sumAmy += amy;
      nAmy++;
      if (amy >= A_POS_CL) amyPosCount++;
    }

    const tau = snap.tauSuvr[i];
    if (tau !== undefined && Number.isFinite(tau)) {
      sumTau += tau;
      nTau++;
      if (tau >= T_POS_SUVR) tauPosCount++;
    }

    const ptau = snap.ptau217[i];
    if (ptau !== undefined && Number.isFinite(ptau)) {
      sumPtau += ptau;
      nPtau++;
    }

    const hip = snap.hippocampusMl[i];
    if (hip !== undefined && Number.isFinite(hip)) {
      sumHip += hip;
      nHip++;
    }

    const cog = snap.globalCog[i];
    if (cog !== undefined && Number.isFinite(cog)) {
      sumCog += cog;
      nCog++;
    }
  }

  return {
    livingCount,
    livingPct: roundNum(totalN > 0 ? (100 * livingCount) / totalN : 0, 2),
    meanAgeLiving: roundNum(livingCount > 0 ? sumAgeLiving / livingCount : null, 2),
    dementiaCount,
    dementiaPct: roundNum(livingCount > 0 ? (100 * dementiaCount) / livingCount : 0, 2),
    mciCount,
    mciPct: roundNum(livingCount > 0 ? (100 * mciCount) / livingCount : 0, 2),
    biomarkers: {
      amyloidPosPct: roundNum(nAmy > 0 ? (100 * amyPosCount) / nAmy : 0, 2),
      tauPosPct: roundNum(nTau > 0 ? (100 * tauPosCount) / nTau : 0, 2),
      meanAmyloidCl: roundNum(nAmy > 0 ? sumAmy / nAmy : null, 2),
      meanTauSuvr: roundNum(nTau > 0 ? sumTau / nTau : null, 3),
      meanPtau217: roundNum(nPtau > 0 ? sumPtau / nPtau : null, 3),
      meanHippocampusMl: roundNum(nHip > 0 ? sumHip / nHip : null, 3),
      meanGlobalCog: roundNum(nCog > 0 ? sumCog / nCog : null, 3),
    },
    mortality: {
      deceasedByStudyYear,
      meanCohortDeathAge: roundNum(
        deathAgesAll.length > 0 ? sumDeathAgeAll / deathAgesAll.length : null,
        2,
      ),
      medianCohortDeathAge: roundNum(computeMedian(deathAgesAll), 2),
    },
  };
}

function formatCompactScorecard(scorecard: ReturnType<typeof evaluateRealityChecks>): {
  readonly passCount: number;
  readonly warnCount: number;
  readonly failCount: number;
  readonly totalCount: number;
  readonly checks: readonly Record<string, unknown>[];
} {
  let warnCount = 0;
  let failCount = 0;
  const checks = scorecard.checks.map((c) => {
    if (c.status === "warn") warnCount++;
    if (c.status === "fail") failCount++;
    return {
      id: c.id,
      simulated: roundNum(c.simulated, c.unit === "r" ? 3 : 2),
      min: c.min,
      max: c.max,
      unit: c.unit ?? "",
      status: c.status,
      inRange: c.inRange,
      knownPuzzle: c.knownPuzzle,
      sampleSize: c.sampleSize,
    };
  });

  return {
    passCount: scorecard.passCount,
    warnCount,
    failCount,
    totalCount: scorecard.totalCount,
    checks,
  };
}

function parseTargetCorrelation(raw: unknown): {
  readonly xVar?: AnalysisVarId;
  readonly yVar?: PhenotypeId;
  readonly error?: string;
} {
  if (raw === undefined) {
    return { xVar: "hip", yVar: "mem" };
  }
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return { error: "`target_correlation` must be a non-empty string like 'hip:mem'." };
  }

  let normalized = raw
    .trim()
    .toLowerCase()
    .replace(/\s+vs\.?\s+/g, ":")
    .replace(/\s+by\s+/g, ":")
    .replace(/->/g, ":")
    .replace(/[,~/|]/g, ":")
    .replace(/\s+/g, ":");

  if (!normalized.includes(":")) {
    if (normalized.includes("_vs_")) {
      normalized = normalized.replace("_vs_", ":");
    } else if (normalized.includes("-")) {
      normalized = normalized.replace("-", ":");
    } else if (normalized.includes("_")) {
      normalized = normalized.replace("_", ":");
    }
  }

  const parts = normalized.split(":").filter((s) => s.length > 0);
  if (parts.length !== 2) {
    return {
      error: `Invalid target_correlation "${raw}". Use format "<x>:<y>", e.g. "hip:mem" or "age:mem".`,
    };
  }

  const rawX = parts[0] ?? "";
  const rawY = parts[1] ?? "";
  const mappedX = PHENOTYPE_ALIASES[rawX] ?? (rawX as AnalysisVarId);
  const mappedY = PHENOTYPE_ALIASES[rawY] ?? (rawY as AnalysisVarId);

  if (!ANALYSIS_ALL_VARS.includes(mappedX)) {
    return {
      error: `Invalid predictor "${rawX}" in target_correlation. Valid predictors: ${ANALYSIS_ALL_VARS.join(", ")}.`,
    };
  }
  if (!PHENOTYPE_IDS.includes(mappedY as PhenotypeId)) {
    return {
      error: `Invalid outcome "${rawY}" in target_correlation. Valid phenotypes: ${PHENOTYPE_IDS.join(", ")}.`,
    };
  }

  return { xVar: mappedX, yVar: mappedY as PhenotypeId };
}

function computeJaccardInt32(a: Int32Array, b: Int32Array): number {
  const setA = new Set<number>(a);
  const setB = new Set<number>();
  let intersection = 0;
  for (let i = 0; i < b.length; i++) {
    const id = b[i];
    if (id === undefined || setB.has(id)) continue;
    setB.add(id);
    if (setA.has(id)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return union > 0 ? intersection / union : 0;
}

/** Create all 6 BCAS MCP tools bound to optional custom chain/stage/check registries. */
export function createBcasMcpTools(options: BcasMcpOptions = {}): readonly McpToolRegistration[] {
  const chainRegistry = options.chainRegistry ?? DEFAULT_CHAIN_REGISTRY;
  const realityCheckRegistry = options.realityCheckRegistry ?? createDefaultRealityCheckRegistry();
  const stageRegistry =
    options.stageRegistry ?? createDefaultStageRegistry({ chainRegistry, realityCheckRegistry });

  // ============================================================================
  // Tool 1: get_invariants
  // ============================================================================

  const getInvariantsTool: McpToolRegistration = {
    definition: {
      name: "get_invariants",
      description:
        "Return empirical reality checks, tolerances, citations, known puzzles, and baseline status.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          evaluate_baseline: {
            type: "boolean",
            description:
              "Optional. When true, runs baseline simulation and attaches live check scores (default false).",
          },
          sample_size: {
            type: "integer",
            minimum: 100,
            maximum: 1000000,
            description: "Optional sample size when evaluate_baseline is true (default 120000).",
          },
          detail: {
            type: "string",
            enum: ["compact", "full"],
            description: 'Optional response verbosity ("compact" or "full", default "full").',
          },
        },
      },
    },
    execute(args): McpCallToolResult {
      const issues = validateAllowedKeys(
        args,
        new Set(["evaluate_baseline", "sample_size", "detail"]),
      );
      const evaluateBaseline = checkOptionalBoolean(args, "evaluate_baseline", issues) ?? false;
      const sampleSize = checkOptionalInteger(args, "sample_size", 100, 1_000_000, issues);
      const detail = checkDetailMode(args, issues);
      if (issues.length > 0) {
        return makeToolError({ ok: false, error: issues[0]?.message ?? "Invalid args", issues });
      }

      const settings = loadBaselineSettingsClone();
      const worldVal = validateWorldConfig(settings.world, chainRegistry);
      const chainCycles = chainRegistry.detectCycles();
      const insightsDoc = loadInsightsDocument();
      const checkList = realityCheckRegistry.list();

      const knownPuzzleIds = checkList.filter((s) => s.knownPuzzle).map((s) => s.id);
      const baselineInfo: Record<string, unknown> = {
        configPath: "configs/v105-default.json",
        valid: worldVal.valid && !chainCycles.hasCycle,
        schemaVersion: settings.v,
        seed: settings.world.p.seed,
        N: sampleSize ?? settings.world.p.N,
        studyYear: settings.world.p.studyYear,
        activeChains: getActiveChainIds(settings, chainRegistry),
        totalChecks: checkList.length,
        expectedPassing: checkList.length - knownPuzzleIds.length,
        knownPuzzleIds,
        evaluated: evaluateBaseline,
      };

      if (evaluateBaseline) {
        if (sampleSize !== undefined) {
          settings.world.p.N = sampleSize;
        }
        const world = runWorld(settings.world, settings.world.cohort, settings.world.mortality, {
          chainRegistry,
        });
        const scorecard = evaluateRealityChecks(world, settings.measure.ms, {
          registry: realityCheckRegistry,
        });
        baselineInfo.scorecard = formatCompactScorecard(scorecard);
      }

      if (detail === "compact") {
        return makeToolSuccess({
          ok: true,
          baseline: baselineInfo,
          checks: checkList.map((s) => ({ id: s.id, target: s.target, unit: s.unit })),
          insightsTotal: insightsDoc.entries.length,
        });
      }

      const checks = checkList.map((s) => ({
        id: s.id,
        label: s.label,
        min: s.min,
        max: s.max,
        target: s.target,
        reference: s.reference,
        unit: s.unit,
        source: s.source,
        knownPuzzle: Boolean(s.knownPuzzle),
        ...(s.notes !== undefined ? { notes: s.notes } : {}),
      }));

      const insights = {
        sourceVersion: insightsDoc.sourceVersion,
        sourceDate: insightsDoc.sourceDate,
        totalEntries: insightsDoc.entries.length,
        entries: insightsDoc.entries.map((entry) => ({
          id: entry.id,
          title: entry.title,
          date: entry.capturedDate,
          summary: summarizeInsightText(entry),
        })),
      };

      return makeToolSuccess({
        ok: true,
        baseline: baselineInfo,
        checks,
        insights,
      });
    },
  };

  // ============================================================================
  // Tool 2: run_simulation
  // ============================================================================

  const runSimulationTool: McpToolRegistration = {
    definition: {
      name: "run_simulation",
      description:
        "Validate an optional WorldParams/ext patch, execute runWorld + evaluateRealityChecks, and return duration, population summary, and reality-check scorecard.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          config_patch: {
            type: "object",
            description:
              "Optional partial WorldParams overrides (plus optional `ext` map for custom chains).",
          },
          seed: {
            type: "integer",
            minimum: 1,
            maximum: 1000000000,
            description: "Optional deterministic World PRNG seed.",
          },
          sample_size: {
            type: "integer",
            minimum: 1,
            maximum: 1000000,
            description: "Optional number of simulated lives N (default 120000).",
          },
          detail: {
            type: "string",
            enum: ["compact", "full"],
            description: 'Optional response verbosity ("compact" or "full", default "full").',
          },
        },
      },
    },
    execute(args): McpCallToolResult {
      const argIssues = validateAllowedKeys(
        args,
        new Set(["config_patch", "seed", "sample_size", "detail"]),
      );
      const seed = checkOptionalInteger(args, "seed", 1, 1_000_000_000, argIssues);
      const sampleSize = checkOptionalInteger(args, "sample_size", 1, 1_000_000, argIssues);
      const detail = checkDetailMode(args, argIssues);

      const settings = loadBaselineSettingsClone();
      const allIssues = applyWorldPatchToSettings(
        settings,
        args.config_patch,
        seed,
        sampleSize,
        argIssues,
        chainRegistry,
      );
      const errors = allIssues.filter((i) => i.severity === "error");
      if (errors.length > 0) {
        return makeToolError({
          ok: false,
          error: errors[0]?.message ?? "Invalid simulation configuration.",
          issues: allIssues,
        });
      }

      const t0 = performance.now();
      const world = runWorld(settings.world, settings.world.cohort, settings.world.mortality, {
        chainRegistry,
      });
      const worldMs = performance.now() - t0;
      const scorecard = evaluateRealityChecks(world, settings.measure.ms, {
        registry: realityCheckRegistry,
      });
      const totalMs = worldMs + scorecard.elapsedMs;
      const compactCard = formatCompactScorecard(scorecard);

      if (detail === "compact") {
        return makeToolSuccess({
          ok: true,
          seed: world.seed,
          sampleSize: world.count,
          totalMs: roundNum(totalMs, 1),
          passCount: compactCard.passCount,
          warnCount: compactCard.warnCount,
          failCount: compactCard.failCount,
          totalCount: compactCard.totalCount,
          nonPassingChecks: compactCard.checks.filter((c) => c.status !== "pass"),
        });
      }

      return makeToolSuccess({
        ok: true,
        config: {
          seed: world.seed,
          sampleSize: world.count,
          studyYear: world.studyYear,
          activeChains: getActiveChainIds(settings, chainRegistry),
        },
        durationMs: {
          world: roundNum(worldMs, 1),
          checks: roundNum(scorecard.elapsedMs, 1),
          total: roundNum(totalMs, 1),
        },
        summary: summarizeSimulatedWorld(world),
        scorecard: compactCard,
      });
    },
  };

  // ============================================================================
  // Tool 3: test_selection_filter
  // ============================================================================

  const testSelectionFilterTool: McpToolRegistration = {
    definition: {
      name: "test_selection_filter",
      description:
        "Run world -> enrollment -> selection -> measurement -> analysis for a selection strategy and quantify truePopulationR, trueSampleR, measuredSampleR, attenuation %, qualifying N, and selected N.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["selection_strategy"],
        properties: {
          selection_strategy: {
            type: "string",
            enum: [...SELECTION_PRESET_IDS],
            description:
              "Selection strategy/preset (e.g. superager, nondemented, maintainer, slope_maintainer, a4_like, random).",
          },
          age_range: {
            type: "array",
            items: { type: "number" },
            minItems: 2,
            maxItems: 2,
            description: "Optional [minAge, maxAge] inclusion filter in [18, 110].",
          },
          sample_size: {
            type: "integer",
            minimum: 1,
            maximum: 50000,
            description: "Optional target selected sample size quota n in [1, 50000].",
          },
          world_size: {
            type: "integer",
            minimum: 1,
            maximum: 1000000,
            description: "Optional simulated world population size N (default 120000).",
          },
          target_correlation: {
            type: "string",
            description: "Optional correlation pair 'x:y' (default 'hip:mem').",
          },
          criterion_basis: {
            type: "string",
            enum: ["true", "measured"],
            description:
              "Whether inclusion criteria evaluate 'true' or 'measured' phenotypes (default 'true').",
          },
          seed: {
            type: "integer",
            minimum: 1,
            maximum: 1000000000,
            description: "Optional PRNG seed applied to world and selection.",
          },
        },
      },
    },
    execute(args): McpCallToolResult {
      const t0 = performance.now();
      const issues = validateAllowedKeys(
        args,
        new Set([
          "selection_strategy",
          "age_range",
          "sample_size",
          "world_size",
          "target_correlation",
          "criterion_basis",
          "seed",
        ]),
      );

      const strategyRaw = args.selection_strategy;
      if (
        typeof strategyRaw !== "string" ||
        !SELECTION_PRESET_IDS.includes(strategyRaw as SelectionPresetId)
      ) {
        issues.push({
          path: "selection_strategy",
          code: "INVALID_OPTION",
          message: `selection_strategy must be one of [${SELECTION_PRESET_IDS.join(", ")}].`,
          severity: "error",
        });
      }

      let ageRange: [number, number] | undefined;
      if (args.age_range !== undefined) {
        if (!Array.isArray(args.age_range) || args.age_range.length !== 2) {
          issues.push({
            path: "age_range",
            code: "INVALID_TYPE",
            message: "age_range must be a [minAge, maxAge] 2-element numeric array.",
            severity: "error",
          });
        } else {
          const lo = args.age_range[0];
          const hi = args.age_range[1];
          if (
            typeof lo !== "number" ||
            typeof hi !== "number" ||
            !Number.isFinite(lo) ||
            !Number.isFinite(hi) ||
            lo < AGE_MIN ||
            hi > AGE_MAX ||
            lo > hi
          ) {
            issues.push({
              path: "age_range",
              code: "OUT_OF_RANGE",
              message: `age_range [lo, hi] must satisfy ${AGE_MIN} <= lo <= hi <= ${AGE_MAX}.`,
              severity: "error",
            });
          } else {
            ageRange = [lo, hi];
          }
        }
      }

      const sampleSize = checkOptionalInteger(args, "sample_size", 1, 50_000, issues);
      const worldSize = checkOptionalInteger(args, "world_size", 1, 1_000_000, issues);
      const seed = checkOptionalInteger(args, "seed", 1, 1_000_000_000, issues);

      let criterionBasis: "true" | "measured" = "true";
      if (args.criterion_basis !== undefined) {
        if (args.criterion_basis !== "true" && args.criterion_basis !== "measured") {
          issues.push({
            path: "criterion_basis",
            code: "INVALID_OPTION",
            message: 'criterion_basis must be "true" or "measured".',
            severity: "error",
          });
        } else {
          criterionBasis = args.criterion_basis;
        }
      }

      const corrParsed = parseTargetCorrelation(args.target_correlation);
      if (corrParsed.error) {
        issues.push({
          path: "target_correlation",
          code: "INVALID_OPTION",
          message: corrParsed.error,
          severity: "error",
        });
      }

      if (issues.length > 0) {
        return makeToolError({
          ok: false,
          error: issues[0]?.message ?? "Invalid selection filter arguments.",
          issues,
        });
      }

      const settings = loadBaselineSettingsClone();
      if (worldSize !== undefined) settings.world.p.N = worldSize;
      if (seed !== undefined) {
        settings.world.p.seed = seed;
        settings.select.seed = seed;
      }

      const preset = strategyRaw as SelectionPresetId;
      const criteriaOverrides: Record<string, number> = {};
      if (ageRange) {
        criteriaOverrides.lo = ageRange[0];
        criteriaOverrides.hi = ageRange[1];
      }
      if (sampleSize !== undefined) {
        criteriaOverrides.n = sampleSize;
      }

      const selectionCfg = createSelectionPresetConfig(preset, {
        seed: settings.select.seed,
        criterionBasis,
        y: settings.select.y,
        ...(Object.keys(criteriaOverrides).length > 0 ? { criteria: criteriaOverrides } : {}),
      });

      const stageConfigs = settingsToStageConfigs(settings);
      stageConfigs.selection = selectionCfg;
      stageConfigs.analysis = {
        ...settings.analysis,
        x: corrParsed.xVar ?? settings.analysis.x,
        y: corrParsed.yVar ?? settings.analysis.y,
      };

      const pipeRes = runPipeline(stageRegistry, stageConfigs, ["analysis"]);
      const selectionOut = pipeRes.getData<SelectionStageOutput>("selection");
      const analysisOut = pipeRes.getData<AnalysisStageOutput>("analysis");

      const popR = analysisOut.truePopulation.r;
      const trueSampleR = analysisOut.trueSample.r;
      const measSampleR = analysisOut.measuredSample.r;

      const attenuationPct =
        popR !== null && measSampleR !== null && Math.abs(popR) > 1e-9
          ? ((popR - measSampleR) / popR) * 100
          : null;
      const selectionAttenuationPct =
        popR !== null && trueSampleR !== null && Math.abs(popR) > 1e-9
          ? ((popR - trueSampleR) / popR) * 100
          : null;
      const measurementAttenuationPct =
        trueSampleR !== null && measSampleR !== null && Math.abs(trueSampleR) > 1e-9
          ? ((trueSampleR - measSampleR) / trueSampleR) * 100
          : null;

      let longitudinalJaccard: Record<string, number> | undefined;
      if (LONGITUDINAL_PRESET_SET.has(preset)) {
        const oppBasis: "true" | "measured" = criterionBasis === "true" ? "measured" : "true";
        const oppCfg = createSelectionPresetConfig(preset, {
          seed: settings.select.seed,
          criterionBasis: oppBasis,
          y: settings.select.y,
          ...(Object.keys(criteriaOverrides).length > 0 ? { criteria: criteriaOverrides } : {}),
        });
        const stageCtx: StageContext = {
          configs: stageConfigs,
          results: new Map(Object.entries(pipeRes.results)),
          has: (id: string) => id in pipeRes.results,
          getResult: <T>(id: string) => pipeRes.getResult<T>(id),
          getData: <T>(id: string) => pipeRes.getData<T>(id),
        };
        const oppOut = selectionStage.execute(stageCtx, oppCfg);
        const trueSel = criterionBasis === "true" ? selectionOut : oppOut;
        const measSel = criterionBasis === "measured" ? selectionOut : oppOut;
        longitudinalJaccard = {
          eligibleJaccard: roundNum(
            computeJaccardInt32(trueSel.eligibleIds, measSel.eligibleIds),
            4,
          ) as number,
          selectedJaccard: roundNum(
            computeJaccardInt32(trueSel.selectedIds, measSel.selectedIds),
            4,
          ) as number,
        };
      }

      return makeToolSuccess({
        ok: true,
        selectionStrategy: selectionOut.preset,
        canonicalStrategy: selectionOut.strategy,
        criterionBasis: selectionOut.criterionBasis,
        worldSize: settings.world.p.N,
        ageRange: analysisOut.ageRangeMatched,
        targetCorrelation: `${analysisOut.xVar}:${analysisOut.yVar}`,
        qualifyingN: selectionOut.eligibleCount,
        selectedN: selectionOut.selectedCount,
        truePopulationN: analysisOut.truePopulation.n,
        truePopulationR: roundNum(popR, 4),
        trueSampleR: roundNum(trueSampleR, 4),
        measuredSampleR: roundNum(measSampleR, 4),
        selectionBiasR: roundNum(analysisOut.bias.selectionBiasR, 4),
        measurementAttenuationR: roundNum(analysisOut.bias.measurementAttenuationR, 4),
        totalBiasR: roundNum(analysisOut.bias.totalBiasR, 4),
        attenuationPct: roundNum(attenuationPct, 2),
        selectionAttenuationPct: roundNum(selectionAttenuationPct, 2),
        measurementAttenuationPct: roundNum(measurementAttenuationPct, 2),
        ...(longitudinalJaccard ? { longitudinalJaccard } : {}),
        elapsedMs: roundNum(performance.now() - t0, 1),
      });
    },
  };

  // ============================================================================
  // Tool 4: run_intervention_trial
  // ============================================================================

  const runInterventionTrialTool: McpToolRegistration = {
    definition: {
      name: "run_intervention_trial",
      description:
        "Run a randomized counterfactual intervention trial (@bcas/stages intervention) and return treated vs. control observed slopes, counterfactual untreated difference, Welch t, df, and two-sided p-value.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          target: {
            type: "string",
            enum: [...INTERVENTION_TARGET_IDS],
            description:
              "Intervention target pathway: aging, ad, amy, tau, cv, sleep, or eng (default 'aging').",
          },
          efficacy_pct: {
            type: "number",
            minimum: 0,
            maximum: 100,
            description:
              "Efficacy (% slowing/clearance [0..100] for aging/ad/amy/tau/cv, or SD shift [0..3] for sleep/eng).",
          },
          duration_years: {
            type: "number",
            minimum: 1,
            maximum: 30,
            description: "Trial follow-up duration in years (default 6).",
          },
          selection_strategy: {
            type: "string",
            enum: [...SELECTION_PRESET_IDS],
            description: "Participant selection strategy (default 'random').",
          },
          trial_size: {
            type: "integer",
            minimum: 2,
            maximum: 50000,
            description: "Target trial sample size n in [2, 50000] (default 400).",
          },
          world_size: {
            type: "integer",
            minimum: 1,
            maximum: 1000000,
            description: "Optional simulated world population size N (default 120000).",
          },
          adx: {
            type: "boolean",
            description:
              "When true, enables expanded AD cascade (adx=true, ad=false) where plaque drives tau.",
          },
          seed: {
            type: "integer",
            minimum: 1,
            maximum: 1000000000,
            description: "Optional PRNG seed applied to world, selection, and randomization.",
          },
          outcome: {
            type: "string",
            enum: [...LONGITUDINAL_VAR_IDS],
            description: "Optional longitudinal trial endpoint (default 'mem').",
          },
          meas: {
            type: "boolean",
            description: "Optional. Apply measurement error on trial visits (default true).",
          },
          prac: {
            type: "boolean",
            description: "Optional. Apply practice effects on trial visits (default false).",
          },
        },
      },
    },
    execute(args): McpCallToolResult {
      const t0 = performance.now();
      const issues = validateAllowedKeys(
        args,
        new Set([
          "target",
          "efficacy_pct",
          "duration_years",
          "selection_strategy",
          "trial_size",
          "world_size",
          "adx",
          "seed",
          "outcome",
          "meas",
          "prac",
        ]),
      );

      const rawTarget = args.target;
      let targetKind: (typeof INTERVENTION_TARGET_IDS)[number] = "aging";
      if (rawTarget !== undefined) {
        if (typeof rawTarget !== "string") {
          issues.push({
            path: "target",
            code: "INVALID_TYPE",
            message: "target must be a string.",
            severity: "error",
          });
        } else {
          const mapped = INTERVENTION_TARGET_ALIASES[rawTarget.trim().toLowerCase()];
          if (!mapped) {
            issues.push({
              path: "target",
              code: "INVALID_OPTION",
              message: `Invalid target "${rawTarget}". Valid targets: ${INTERVENTION_TARGET_IDS.join(", ")}.`,
              severity: "error",
            });
          } else {
            targetKind = mapped;
          }
        }
      }

      const defaultX = targetKind === "sleep" || targetKind === "eng" ? 1 : 30;
      const maxEff = targetKind === "sleep" || targetKind === "eng" ? 3 : 100;
      const efficacy = checkOptionalNumber(args, "efficacy_pct", 0, maxEff, issues) ?? defaultX;
      const durationYears = checkOptionalNumber(args, "duration_years", 1, 30, issues) ?? 6;
      const trialSize = checkOptionalInteger(args, "trial_size", 2, 50_000, issues);
      const worldSize = checkOptionalInteger(args, "world_size", 1, 1_000_000, issues);
      const adx = checkOptionalBoolean(args, "adx", issues);
      const seed = checkOptionalInteger(args, "seed", 1, 1_000_000_000, issues);
      const meas = checkOptionalBoolean(args, "meas", issues) ?? true;
      const prac = checkOptionalBoolean(args, "prac", issues) ?? false;

      const selRaw = args.selection_strategy;
      let selectionStrategy: SelectionPresetId = "random";
      if (selRaw !== undefined) {
        if (
          typeof selRaw !== "string" ||
          !SELECTION_PRESET_IDS.includes(selRaw as SelectionPresetId)
        ) {
          issues.push({
            path: "selection_strategy",
            code: "INVALID_OPTION",
            message: `selection_strategy must be one of [${SELECTION_PRESET_IDS.join(", ")}].`,
            severity: "error",
          });
        } else {
          selectionStrategy = selRaw as SelectionPresetId;
        }
      }

      let outcome: LongitudinalVarId = "mem";
      if (args.outcome !== undefined) {
        if (
          typeof args.outcome !== "string" ||
          !LONGITUDINAL_VAR_IDS.includes(args.outcome as LongitudinalVarId)
        ) {
          issues.push({
            path: "outcome",
            code: "INVALID_OPTION",
            message: `outcome must be one of [${LONGITUDINAL_VAR_IDS.join(", ")}].`,
            severity: "error",
          });
        } else {
          outcome = args.outcome as LongitudinalVarId;
        }
      }

      if (issues.length > 0) {
        return makeToolError({
          ok: false,
          error: issues[0]?.message ?? "Invalid intervention trial arguments.",
          issues,
        });
      }

      const settings = loadBaselineSettingsClone();
      if (worldSize !== undefined) settings.world.p.N = worldSize;
      if (seed !== undefined) {
        settings.world.p.seed = seed;
        settings.select.seed = seed;
        settings.interv.seed = seed;
      }
      if (adx === true) {
        settings.world.p.ad = false;
        settings.world.p.adx = true;
      } else if (adx === false) {
        settings.world.p.ad = true;
        settings.world.p.adx = false;
      }

      const stageConfigs = settingsToStageConfigs(settings);
      stageConfigs.selection = createSelectionPresetConfig(selectionStrategy, {
        seed: settings.select.seed,
        criterionBasis: "true",
        ...(trialSize !== undefined ? { criteria: { n: trialSize } } : {}),
      });
      stageConfigs.intervention = {
        ...settings.interv,
        kind: targetKind,
        x: efficacy,
        yrs: durationYears,
        y: outcome,
        meas,
        prac,
        cf: true,
      };

      const pipeRes = runPipeline(stageRegistry, stageConfigs, ["intervention"]);
      const selOut = pipeRes.getData<SelectionStageOutput>("selection");
      const trialOut = pipeRes.getData<InterventionStageOutput>("intervention");

      if (trialOut.totalParticipants < 2 || !trialOut.welchTest.valid) {
        return makeToolError({
          ok: false,
          error: `Insufficient participants with >=2 attended visits for Welch t-test (totalParticipants=${trialOut.totalParticipants}, treated=${trialOut.treatedObservedSlopeStats.n}, control=${trialOut.controlObservedSlopeStats.n}).`,
          totalParticipants: trialOut.totalParticipants,
        });
      }

      return makeToolSuccess({
        ok: true,
        target: trialOut.config.kind,
        efficacyPct: trialOut.config.x,
        durationYears: trialOut.config.yrs,
        stepMonths: trialOut.config.step,
        outcome: trialOut.outcome,
        selectionStrategy: selOut.preset,
        adx: settings.world.p.adx,
        worldSize: settings.world.p.N,
        seed: settings.world.p.seed,
        meas: trialOut.config.meas,
        prac: trialOut.config.prac,
        totalParticipants: trialOut.totalParticipants,
        treatedCount: trialOut.treatedCount,
        controlCount: trialOut.controlCount,
        treatedObservedSlope: {
          n: trialOut.treatedObservedSlopeStats.n,
          mean: roundNum(trialOut.treatedObservedSlopeStats.mean, 5),
          sd: roundNum(trialOut.treatedObservedSlopeStats.sd, 5),
        },
        controlObservedSlope: {
          n: trialOut.controlObservedSlopeStats.n,
          mean: roundNum(trialOut.controlObservedSlopeStats.mean, 5),
          sd: roundNum(trialOut.controlObservedSlopeStats.sd, 5),
        },
        treatedTrueSlope: roundNum(trialOut.treatedTrueSlopeStats.mean, 5),
        controlTrueSlope: roundNum(trialOut.controlTrueSlopeStats.mean, 5),
        counterfactualUntreatedDiffObserved: roundNum(
          trialOut.counterfactualEffect.meanDiffObserved,
          5,
        ),
        counterfactualUntreatedDiffTrue: roundNum(trialOut.counterfactualEffect.meanDiffTrue, 5),
        counterfactualTruePValue: trialOut.counterfactualEffect.truePairedTest.pValue,
        meanDiffObserved: roundNum(trialOut.welchTest.meanDiff, 5),
        welchT: roundNum(trialOut.welchTest.tStat, 4),
        welchDf: roundNum(trialOut.welchTest.df, 2),
        welchPValue: trialOut.welchTest.pValue,
        cohensD: roundNum(trialOut.welchTest.cohensD, 4),
        trueWelchPValue: trialOut.trueWelchTest.pValue,
        elapsedMs: roundNum(performance.now() - t0, 1),
      });
    },
  };

  // ============================================================================
  // Tool 5: mutate_causal_chain
  // ============================================================================

  const mutateCausalChainTool: McpToolRegistration = {
    definition: {
      name: "mutate_causal_chain",
      description:
        "Validate a parameter patch against a causal chain's schema and DAG acyclicity, run a scratch simulation (default N=20,000), and return linter diagnostics plus reality-check delta vs. baseline.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["chain_id", "param_patch"],
        properties: {
          chain_id: {
            type: "string",
            enum: chainRegistry.list().map((c) => c.id),
            description: "Registered causal chain plugin ID.",
          },
          param_patch: {
            type: "object",
            additionalProperties: { type: ["number", "boolean", "string"] },
            description: "Parameter overrides belonging to the specified causal chain.",
          },
          sample_size: {
            type: "integer",
            minimum: 1,
            maximum: 1000000,
            description: "Optional scratch simulation population size N (default 20000).",
          },
          seed: {
            type: "integer",
            minimum: 1,
            maximum: 1000000000,
            description: "Optional World PRNG seed (default 7 from baseline).",
          },
          detail: {
            type: "string",
            enum: ["compact", "full"],
            description: 'Optional response verbosity ("compact" or "full", default "full").',
          },
        },
      },
    },
    execute(args): McpCallToolResult {
      const t0 = performance.now();
      const issues = validateAllowedKeys(
        args,
        new Set(["chain_id", "param_patch", "sample_size", "seed", "detail"]),
      );
      const detail = checkDetailMode(args, issues);

      const chainId = args.chain_id;
      const availableChainIds = chainRegistry.list().map((c) => c.id);
      const chain = typeof chainId === "string" ? chainRegistry.get(chainId) : undefined;
      if (!chain) {
        issues.push({
          path: "chain_id",
          code: "INVALID_OPTION",
          message: `Unknown causal chain "${String(chainId)}". Valid chains: ${availableChainIds.join(", ")}.`,
          severity: "error",
        });
      }

      const patchRaw = args.param_patch;
      if (!isPlainObject(patchRaw)) {
        issues.push({
          path: "param_patch",
          code: "INVALID_TYPE",
          message: "param_patch must be a plain object mapping chain parameter keys.",
          severity: "error",
        });
      }

      const sampleSize = checkOptionalInteger(args, "sample_size", 1, 1_000_000, issues) ?? 20_000;
      const seed = checkOptionalInteger(args, "seed", 1, 1_000_000_000, issues);

      const cycleReport = chainRegistry.detectCycles();
      let chainOrder: string[] = [];
      if (!cycleReport.hasCycle) {
        chainOrder = chainRegistry.getOrdered().map((c) => c.id);
      } else {
        issues.push({
          path: "chains",
          code: "CHAIN_CYCLE",
          message: "Circular dependency detected in causal chain DAG.",
          severity: "error",
        });
      }

      const baselineSettings = loadBaselineSettingsClone();
      const candidateSettings = loadBaselineSettingsClone();
      baselineSettings.world.p.N = sampleSize;
      candidateSettings.world.p.N = sampleSize;
      if (seed !== undefined) {
        baselineSettings.world.p.seed = seed;
        candidateSettings.world.p.seed = seed;
      }

      const warnings: ValidationIssue[] = [];
      if (chain && isPlainObject(patchRaw)) {
        const allowedKeys = new Set(chain.paramsSchema.map((d) => d.key));
        if (chain.isCustom) {
          const extPatch: Record<string, number | boolean | string> = {};
          for (const [key, val] of Object.entries(patchRaw)) {
            if (!allowedKeys.has(key)) {
              issues.push({
                path: `param_patch.${key}`,
                code: "PARAM_NOT_IN_CHAIN",
                message: `Parameter "${key}" is not owned by custom causal chain "${chain.id}".`,
                severity: "error",
              });
              continue;
            }
            if (typeof val === "number" || typeof val === "boolean" || typeof val === "string") {
              extPatch[key] = val;
            }
          }
          candidateSettings.world.ext = {
            ...(candidateSettings.world.ext ?? {}),
            [chain.id]: extPatch,
          };
        } else {
          const candParams = candidateSettings.world.p as unknown as Record<string, unknown>;
          for (const [key, val] of Object.entries(patchRaw)) {
            const isAllowedExpandedSwitch =
              chain.id === "ad_cascade_expanded" && key === "ad" && val === false;
            if (!allowedKeys.has(key) && !isAllowedExpandedSwitch) {
              issues.push({
                path: `param_patch.${key}`,
                code: "PARAM_NOT_IN_CHAIN",
                message: `Parameter "${key}" is not owned by causal chain "${chain.id}".`,
                severity: "error",
              });
              continue;
            }
            candParams[key] = val;
          }

          if (
            chain.id === "ad_cascade_expanded" &&
            patchRaw.adx === true &&
            patchRaw.ad === undefined &&
            candidateSettings.world.p.ad
          ) {
            candidateSettings.world.p.ad = false;
            warnings.push({
              path: "p.ad",
              code: "AUTO_SWITCHED_MUTUAL_EXCLUSION",
              message:
                "Automatically set ad=false when enabling adx=true on ad_cascade_expanded (mutually exclusive).",
              severity: "warning",
            });
          }
        }

        const chainValIssues = chain.validate(candidateSettings.world.p, candidateSettings.world);
        const allChainIssues = chainRegistry.validateAll(
          candidateSettings.world.p,
          candidateSettings.world,
        );
        const worldVal = validateWorldConfig(candidateSettings.world, chainRegistry);
        issues.push(...chainValIssues, ...allChainIssues, ...worldVal.issues);
      }

      const dedupedIssues = deduplicateIssues([...issues, ...warnings]);
      const errorCount = dedupedIssues.filter((i) => i.severity === "error").length;
      const warningCount = dedupedIssues.filter((i) => i.severity === "warning").length;

      const diagnostics = {
        valid: errorCount === 0 && !cycleReport.hasCycle,
        errorCount,
        warningCount,
        issues: dedupedIssues,
        dag: {
          hasCycle: cycleReport.hasCycle,
          chainCycles: cycleReport.chainCycles,
          variableCycles: cycleReport.variableCycles,
          order: chainOrder,
        },
      };

      if (!diagnostics.valid) {
        return makeToolError({
          ok: false,
          chainId: typeof chainId === "string" ? chainId : String(chainId),
          error:
            dedupedIssues.find((i) => i.severity === "error")?.message ?? "Chain mutation invalid.",
          diagnostics,
        });
      }

      const baseWorld = runWorld(
        baselineSettings.world,
        baselineSettings.world.cohort,
        baselineSettings.world.mortality,
        { chainRegistry },
      );
      const baseScorecard = evaluateRealityChecks(baseWorld, baselineSettings.measure.ms, {
        registry: realityCheckRegistry,
      });
      const candWorld = runWorld(
        candidateSettings.world,
        candidateSettings.world.cohort,
        candidateSettings.world.mortality,
        { chainRegistry },
      );
      const candScorecard = evaluateRealityChecks(candWorld, candidateSettings.measure.ms, {
        registry: realityCheckRegistry,
      });
      const diff = diffScorecards(baseScorecard, candScorecard);

      if (detail === "compact") {
        return makeToolSuccess({
          ok: true,
          chainId: chain?.id ?? chainId,
          sampleSize,
          baselinePassCount: diff.baselinePassCount,
          candidatePassCount: diff.candidatePassCount,
          totalCount: candScorecard.totalCount,
          hasRegressions: diff.hasRegressions,
          summary: diff.summary,
          changedChecks: diff.items
            .filter(
              (it) => it.regressed || it.improved || (it.absDelta !== null && it.absDelta > 0.05),
            )
            .map((it) => ({
              id: it.id,
              base: roundNum(it.baselineValue, 3),
              cand: roundNum(it.candidateValue, 3),
              delta: roundNum(it.delta, 3),
              transition: it.transition,
            })),
          elapsedMs: roundNum(performance.now() - t0, 1),
        });
      }

      return makeToolSuccess({
        ok: true,
        chainId: chain?.id ?? chainId,
        sampleSize,
        seed: candidateSettings.world.p.seed,
        diagnostics,
        baselinePassCount: diff.baselinePassCount,
        candidatePassCount: diff.candidatePassCount,
        totalCount: candScorecard.totalCount,
        hasRegressions: diff.hasRegressions,
        summary: diff.summary,
        regressions: diff.regressions.map((r) => ({
          id: r.id,
          baseline: roundNum(r.baselineValue, 4),
          candidate: roundNum(r.candidateValue, 4),
          delta: roundNum(r.delta, 4),
          reason: r.reason,
        })),
        improvements: diff.improvements.map((im) => ({
          id: im.id,
          baseline: roundNum(im.baselineValue, 4),
          candidate: roundNum(im.candidateValue, 4),
          delta: roundNum(im.delta, 4),
        })),
        deltas: diff.items.map((item) => ({
          id: item.id,
          base: roundNum(item.baselineValue, 3),
          cand: roundNum(item.candidateValue, 3),
          delta: roundNum(item.delta, 3),
          transition: item.transition,
        })),
        elapsedMs: roundNum(performance.now() - t0, 1),
      });
    },
  };

  // ============================================================================
  // Tool 6: get_equations
  // ============================================================================

  const getEquationsTool: McpToolRegistration = {
    definition: {
      name: "get_equations",
      description:
        "Return live dynamically generated active model equations (describeWorldEquations) for the baseline or an optional validated WorldParams/ext patch.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          config_patch: {
            type: "object",
            description:
              "Optional partial WorldParams/ext overrides to inspect resulting active equations.",
          },
          include_inactive: {
            type: "boolean",
            description:
              "Optional. When true, includes disabled/inactive causal chain sections in `chains` (default false).",
          },
          chains_filter: {
            type: "array",
            items: { type: "string" },
            description:
              "Optional list of chain IDs to include in `chains` for ultra-low-token targeted inspection.",
          },
          detail: {
            type: "string",
            enum: ["compact", "full"],
            description: 'Optional response verbosity ("compact" or "full", default "full").',
          },
        },
      },
    },
    execute(args): McpCallToolResult {
      const argIssues = validateAllowedKeys(
        args,
        new Set(["config_patch", "include_inactive", "chains_filter", "detail"]),
      );
      const includeInactive = checkOptionalBoolean(args, "include_inactive", argIssues) ?? false;
      const detail = checkDetailMode(args, argIssues);
      let chainsFilterSet: Set<string> | null = null;
      if (args.chains_filter !== undefined) {
        if (
          !Array.isArray(args.chains_filter) ||
          args.chains_filter.some((x) => typeof x !== "string" || x.trim().length === 0)
        ) {
          argIssues.push({
            path: "chains_filter",
            code: "INVALID_TYPE",
            message: "`chains_filter` must be an array of non-empty chain ID strings.",
            severity: "error",
          });
        } else {
          chainsFilterSet = new Set(args.chains_filter.map((s) => s.trim()));
        }
      }

      const settings = loadBaselineSettingsClone();
      const allIssues = applyWorldPatchToSettings(
        settings,
        args.config_patch,
        undefined,
        undefined,
        argIssues,
        chainRegistry,
      );
      const errors = allIssues.filter((i) => i.severity === "error");
      if (errors.length > 0) {
        return makeToolError({
          ok: false,
          error: errors[0]?.message ?? "Invalid config_patch for get_equations.",
          issues: allIssues,
        });
      }

      const eq = describeWorldEquations(settings.world, chainRegistry);
      const activeChains = eq.chains.filter((c) => c.active).map((c) => c.id);
      const inactiveChains = eq.chains.filter((c) => !c.active).map((c) => c.id);
      const chains: Record<string, readonly string[]> = {};
      for (const c of eq.chains) {
        if (chainsFilterSet !== null) {
          if (chainsFilterSet.has(c.id)) {
            chains[c.id] = c.lines;
          }
        } else if (includeInactive || c.active) {
          chains[c.id] = c.lines;
        }
      }

      if (detail === "compact") {
        const compactChains: Record<string, readonly string[]> = {};
        for (const [id, lines] of Object.entries(chains)) {
          compactChains[id] = chainsFilterSet !== null ? lines : lines.slice(0, 1);
        }
        return makeToolSuccess({
          ok: true,
          studyYear: eq.studyYear,
          populationSize: eq.populationSize,
          seed: eq.seed,
          activeChains,
          chains: compactChains,
        });
      }

      return makeToolSuccess({
        ok: true,
        studyYear: eq.studyYear,
        populationSize: eq.populationSize,
        seed: eq.seed,
        activeChains,
        inactiveChains,
        baseline: eq.baseline,
        chains,
        clinical: eq.clinical,
        mortality: eq.mortality,
      });
    },
  };

  // ============================================================================
  // Tool 7: compare_worlds
  // ============================================================================

  const compareWorldsTool: McpToolRegistration = {
    definition: {
      name: "compare_worlds",
      description:
        "Run a paired same-life counterfactual comparison between a baseline world and candidate patch across a target subgroup and optional strata (cohorts, sex, apoe, age_bands), returning subgroup deltas, same-life transitions, and reality-check scorecard diff.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          baseline_patch: {
            type: "object",
            description: "Optional WorldParams/ext overrides for the baseline world.",
          },
          candidate_patch: {
            type: "object",
            description: "WorldParams/ext overrides for the candidate hypothesis world.",
          },
          sample_size: {
            type: "integer",
            minimum: 200,
            maximum: 120000,
            description: "Population size N for both worlds (default 10000 for fast iteration).",
          },
          seed: {
            type: "integer",
            minimum: 1,
            description: "Optional shared world PRNG seed.",
          },
          age_min: { type: "number", description: "Optional minimum study-year age filter." },
          age_max: { type: "number", description: "Optional maximum study-year age filter." },
          birth_year_min: { type: "integer", description: "Optional minimum birth year filter." },
          birth_year_max: { type: "integer", description: "Optional maximum birth year filter." },
          sex: {
            type: "string",
            enum: ["women", "men"],
            description: "Optional sex subgroup filter.",
          },
          alive_only: {
            type: "boolean",
            description: "Restrict snapshot subgroup to living study-year adults (default true).",
          },
          strata_preset: {
            type: "string",
            enum: ["cohorts", "sex", "apoe", "age_bands"],
            description: "Optional built-in stratification preset.",
          },
          include_scorecard: {
            type: "boolean",
            description: "Include full reality-check scorecard diff (default true).",
          },
          detail: {
            type: "string",
            enum: ["compact", "full"],
            description: 'Optional response verbosity ("compact" or "full", default "compact").',
          },
        },
        required: ["candidate_patch"],
      },
    },
    execute(args): McpCallToolResult {
      const t0 = performance.now();
      const argIssues = validateAllowedKeys(
        args,
        new Set([
          "baseline_patch",
          "candidate_patch",
          "sample_size",
          "seed",
          "age_min",
          "age_max",
          "birth_year_min",
          "birth_year_max",
          "sex",
          "alive_only",
          "strata_preset",
          "include_scorecard",
          "detail",
        ]),
      );

      const sampleSize =
        checkOptionalInteger(args, "sample_size", 200, 120_000, argIssues) ?? 10_000;
      const seed = checkOptionalInteger(args, "seed", 1, 2_147_483_647, argIssues);
      const ageMin = checkOptionalNumber(args, "age_min", 18, 110, argIssues);
      const ageMax = checkOptionalNumber(args, "age_max", 18, 110, argIssues);
      const birthYearMin = checkOptionalInteger(args, "birth_year_min", 1900, 2030, argIssues);
      const birthYearMax = checkOptionalInteger(args, "birth_year_max", 1900, 2030, argIssues);
      const aliveOnly = checkOptionalBoolean(args, "alive_only", argIssues);
      const includeScorecard = checkOptionalBoolean(args, "include_scorecard", argIssues) ?? true;
      const detail = args.detail === undefined ? "compact" : checkDetailMode(args, argIssues);

      let sex: "women" | "men" | undefined;
      if (args.sex !== undefined) {
        if (args.sex === "women" || args.sex === "men") {
          sex = args.sex;
        } else {
          argIssues.push({
            path: "sex",
            code: "INVALID_OPTION",
            message: '`sex` must be "women" or "men".',
            severity: "error",
          });
        }
      }

      let strataPreset: WorldStratumPreset | undefined;
      if (args.strata_preset !== undefined) {
        if (
          args.strata_preset === "cohorts" ||
          args.strata_preset === "sex" ||
          args.strata_preset === "apoe" ||
          args.strata_preset === "age_bands"
        ) {
          strataPreset = args.strata_preset;
        } else {
          argIssues.push({
            path: "strata_preset",
            code: "INVALID_OPTION",
            message: '`strata_preset` must be one of "cohorts", "sex", "apoe", "age_bands".',
            severity: "error",
          });
        }
      }

      const baseSettings = loadBaselineSettingsClone();
      const candSettings = loadBaselineSettingsClone();
      const baseIssues = applyWorldPatchToSettings(
        baseSettings,
        args.baseline_patch,
        seed,
        sampleSize,
        [...argIssues],
        chainRegistry,
      );
      const candIssues = applyWorldPatchToSettings(
        candSettings,
        args.candidate_patch,
        seed,
        sampleSize,
        [],
        chainRegistry,
      );
      const allIssues = [...baseIssues, ...candIssues];
      const errors = allIssues.filter((i) => i.severity === "error");
      if (errors.length > 0) {
        return makeToolError({
          ok: false,
          error: errors[0]?.message ?? "Invalid arguments for compare_worlds.",
          issues: allIssues,
        });
      }

      const subgroup: WorldSubgroupFilter = {
        ...(ageMin !== undefined ? { ageMin } : {}),
        ...(ageMax !== undefined ? { ageMax } : {}),
        ...(birthYearMin !== undefined ? { birthYearMin } : {}),
        ...(birthYearMax !== undefined ? { birthYearMax } : {}),
        ...(sex !== undefined ? { sex } : {}),
        ...(aliveOnly !== undefined ? { aliveOnly } : {}),
      };

      const cmp = compareWorlds(baseSettings.world, candSettings.world, {
        subgroup,
        strataPreset,
        includeScorecard,
        chainRegistry,
        realityCheckRegistry,
      });

      const compactStratum = (s: typeof cmp.overall) => ({
        id: s.id,
        label: s.label,
        baseN: s.baseline.count,
        candN: s.candidate.count,
        dementiaPct: {
          base: roundNum(s.baseline.dementiaPct, 2),
          cand: roundNum(s.candidate.dementiaPct, 2),
          delta: roundNum(s.deltas.dementiaPct, 2),
        },
        vascularBy60Pct: {
          base: roundNum(s.baseline.vascularRiskBy60Pct, 2),
          cand: roundNum(s.candidate.vascularRiskBy60Pct, 2),
          delta: roundNum(s.deltas.vascularRiskBy60Pct, 2),
        },
        meanEpisodic: {
          base: roundNum(s.baseline.meanEpisodic, 3),
          cand: roundNum(s.candidate.meanEpisodic, 3),
          delta: roundNum(s.deltas.meanEpisodic, 3),
        },
        transitions: s.sameLifeTransition,
      });

      if (detail === "compact") {
        return makeToolSuccess({
          ok: true,
          populationSize: cmp.populationSize,
          seed: cmp.seed,
          overall: compactStratum(cmp.overall),
          strata: cmp.strata.map(compactStratum),
          scorecard: cmp.scorecardDiff
            ? {
                baselinePassCount: cmp.scorecardDiff.baselinePassCount,
                candidatePassCount: cmp.scorecardDiff.candidatePassCount,
                hasRegressions: cmp.scorecardDiff.hasRegressions,
                summary: cmp.scorecardDiff.summary,
              }
            : null,
          elapsedMs: roundNum(performance.now() - t0, 1),
        });
      }

      return makeToolSuccess({
        ok: true,
        populationSize: cmp.populationSize,
        seed: cmp.seed,
        studyYear: cmp.studyYear,
        overall: cmp.overall,
        strata: cmp.strata,
        scorecardDiff: cmp.scorecardDiff,
        elapsedMs: roundNum(performance.now() - t0, 1),
      });
    },
  };

  // ============================================================================
  // Tool 8: manage_patches
  // ============================================================================

  const managePatchesTool: McpToolRegistration = {
    definition: {
      name: "manage_patches",
      description:
        "Inspect, diff, switch, revert to stable, or detach/remove BCAS patch versions and attached lab-version extensions.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["action"],
        properties: {
          action: {
            type: "string",
            enum: ["status", "list", "inspect", "diff", "use", "revert", "detach", "remove"],
            description: "Patch lifecycle action to execute.",
          },
          patch_id: {
            type: "string",
            description:
              "Target patch ID (required for inspect, diff, use, detach, remove; optional for revert).",
          },
          compare_to_id: {
            type: "string",
            description: "Second patch ID for action='diff'.",
          },
          detach_labs: {
            type: "boolean",
            description: "Optional for action='revert': also detach all attached lab patches.",
          },
          patch_dir: {
            type: "string",
            description:
              "Optional patch registry directory override (defaults to configs/patches).",
          },
        },
      },
    },
    execute(args): McpCallToolResult {
      const issues = validateAllowedKeys(
        args,
        new Set(["action", "patch_id", "compare_to_id", "detach_labs", "patch_dir"]),
      );
      const action = typeof args.action === "string" ? args.action : "";
      const patchId = typeof args.patch_id === "string" ? args.patch_id : undefined;
      const compareToId = typeof args.compare_to_id === "string" ? args.compare_to_id : undefined;
      const detachLabs = checkOptionalBoolean(args, "detach_labs", issues) ?? false;
      const patchDir = typeof args.patch_dir === "string" ? args.patch_dir : undefined;
      if (issues.length > 0) {
        return makeToolError({ ok: false, error: issues[0]?.message ?? "Invalid args", issues });
      }

      try {
        const store = loadMcpPatchStore(patchDir);
        const root = createDefaultSettings();

        switch (action) {
          case "status": {
            const res = resolvePatchStack(
              root,
              store.patchMap,
              store.registry.activePatchId,
              store.registry.attachedLabs,
            );
            return makeToolSuccess({
              ok: true,
              activePatchId: store.registry.activePatchId,
              stablePatchId: store.registry.stablePatchId,
              lineage: res.lineage,
              attachedLabs: res.attachedLabs,
              conflicts: res.conflicts,
              totalPatches: store.registry.patches.length,
            });
          }

          case "list":
            return makeToolSuccess({
              ok: true,
              activePatchId: store.registry.activePatchId,
              stablePatchId: store.registry.stablePatchId,
              attachedLabs: store.registry.attachedLabs,
              patches: store.registry.patches,
            });

          case "inspect": {
            if (!patchId) return makeToolError({ ok: false, error: "patch_id is required." });
            const resolved = resolvePatchRef(patchId, store.registry, store.patchMap);
            return makeToolSuccess({
              ok: true,
              matchedBy: resolved.matchedBy,
              patch: resolved.patch,
            });
          }

          case "diff": {
            if (!patchId || !compareToId) {
              return makeToolError({
                ok: false,
                error: "Both patch_id and compare_to_id are required for diff.",
              });
            }
            const fromRes = resolvePatchRef(patchId, store.registry, store.patchMap);
            const toRes = resolvePatchRef(compareToId, store.registry, store.patchMap);
            const diff = diffPatches(fromRes.canonicalId, toRes.canonicalId, store.patchMap, root);
            return makeToolSuccess({ ok: true, diff });
          }

          case "use": {
            if (!patchId) return makeToolError({ ok: false, error: "patch_id is required." });
            const resolved = resolvePatchRef(patchId, store.registry, store.patchMap);
            const target = resolved.patch;
            if (target.patchKind !== "core") {
              return makeToolError({
                ok: false,
                error: `Core patch "${target.id}" not found (use CLI bcas patch attach for lab patches).`,
              });
            }
            resolvePatchStack(root, store.patchMap, target.id, store.registry.attachedLabs);
            const nextReg: PatchRegistryDocument = { ...store.registry, activePatchId: target.id };
            writeFileSync(store.regPath, `${JSON.stringify(nextReg, null, 2)}\n`, "utf8");
            return makeToolSuccess({
              ok: true,
              previousActivePatchId: store.registry.activePatchId,
              activePatchId: target.id,
            });
          }

          case "revert": {
            const target = patchId
              ? resolvePatchRef(patchId, store.registry, store.patchMap).patch
              : store.patchMap.get(store.registry.stablePatchId);
            if (target?.patchKind !== "core" || target.status !== "stable") {
              return makeToolError({
                ok: false,
                error: `Target "${patchId ?? store.registry.stablePatchId}" is not a registered stable core patch.`,
              });
            }
            const targetId = target.id;
            const nextAttached = detachLabs ? [] : [...store.registry.attachedLabs];
            resolvePatchStack(root, store.patchMap, targetId, nextAttached);
            const nextReg: PatchRegistryDocument = {
              ...store.registry,
              activePatchId: targetId,
              attachedLabs: nextAttached,
            };
            writeFileSync(store.regPath, `${JSON.stringify(nextReg, null, 2)}\n`, "utf8");
            return makeToolSuccess({
              ok: true,
              previousActivePatchId: store.registry.activePatchId,
              activePatchId: targetId,
              stablePatchId: store.registry.stablePatchId,
              detachedLabs: detachLabs ? store.registry.attachedLabs : [],
            });
          }

          case "detach": {
            if (!patchId) return makeToolError({ ok: false, error: "patch_id is required." });
            const targetId = resolvePatchRef(patchId, store.registry, store.patchMap).canonicalId;
            const nextAttached = store.registry.attachedLabs.filter((id) => id !== targetId);
            const nextReg: PatchRegistryDocument = {
              ...store.registry,
              attachedLabs: nextAttached,
            };
            writeFileSync(store.regPath, `${JSON.stringify(nextReg, null, 2)}\n`, "utf8");
            return makeToolSuccess({ ok: true, detachedId: targetId, attachedLabs: nextAttached });
          }

          case "remove": {
            if (!patchId) return makeToolError({ ok: false, error: "patch_id is required." });
            const target = resolvePatchRef(patchId, store.registry, store.patchMap).patch;
            const targetId = target.id;
            if (
              target.protected ||
              targetId === store.registry.activePatchId ||
              targetId === store.registry.stablePatchId
            ) {
              return makeToolError({
                ok: false,
                error: `Patch "${targetId}" is protected, active, or current stable target.`,
              });
            }
            const entry = store.registry.patches.find((p) => p.id === targetId);
            const nextReg: PatchRegistryDocument = {
              ...store.registry,
              attachedLabs: store.registry.attachedLabs.filter((id) => id !== targetId),
              patches: store.registry.patches.filter((p) => p.id !== targetId),
            };
            writeFileSync(store.regPath, `${JSON.stringify(nextReg, null, 2)}\n`, "utf8");
            if (entry) {
              const pFile = join(store.dir, entry.file);
              if (existsSync(pFile)) unlinkSync(pFile);
            }
            return makeToolSuccess({ ok: true, removedId: targetId });
          }

          default:
            return makeToolError({ ok: false, error: `Unsupported action "${action}".` });
        }
      } catch (err) {
        return makeToolError({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },
  };

  // ============================================================================
  // Tool 9: plugin_start
  // ============================================================================

  const pluginStartTool: McpToolRegistration = {
    definition: {
      name: "plugin_start",
      description:
        "One-step turnkey plugin setup: initializes a BCAS lab workspace, links @bcas/* for external directories, configures agent skills/MCP/rules, optionally scaffolds a starter chain/stage/check + science spec, and validates plugin loading.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          dir: {
            type: "string",
            description:
              "Target workspace directory (defaults to ./<plugin_id>-plugin or ./bcas-plugin).",
          },
          name: { type: "string", description: "Display name for the lab workspace." },
          plugin_type: {
            type: "string",
            enum: ["chain", "stage", "check"],
            description: "Optional starter plugin kind to scaffold.",
          },
          plugin_id: {
            type: "string",
            description: "Optional starter plugin ID (required when plugin_type is set).",
          },
          wrap_stage_id: {
            type: "string",
            description: "Optional existing stage ID to wrap when plugin_type='stage'.",
          },
          hypothesis: {
            type: "string",
            description: "Optional scientific hypothesis to record in ledger/specs/<slug>.md.",
          },
          citation: {
            type: "string",
            description: "Optional primary empirical citation for the spec brief.",
          },
          field: {
            type: "string",
            description: 'Optional research field slug (e.g., "neuro", "epi").',
          },
          namespace: {
            type: "string",
            description: 'Optional lab/author namespace slug (e.g., "buckner", "lcbc").',
          },
          author: { type: "string", description: "Optional workspace author name." },
          orcid: { type: "string", description: "Optional author ORCID." },
          agent_target: {
            type: "string",
            enum: ["skill", "mcp", "rules", "all"],
            description: 'Agent asset target to install (defaults to "all").',
          },
          configure_agent: {
            type: "boolean",
            description: "Whether to write agent skill/MCP/rules assets (defaults to true).",
          },
          attach: {
            type: "boolean",
            description: "Attach the workspace as a federated lab patch in configs/patches/.",
          },
          force: {
            type: "boolean",
            description: "Overwrite existing scaffolded plugin or spec files.",
          },
          detail: {
            type: "string",
            enum: ["compact", "full"],
            description:
              'Response detail level: "compact" (default, summarizes created/agent file counts) or "full".',
          },
        },
      },
    },
    execute: (args) => {
      try {
        const cliArgs: string[] = ["plugin", "start"];
        if (typeof args.dir === "string" && args.dir.trim().length > 0) {
          cliArgs.push(args.dir.trim());
        }
        if (typeof args.name === "string" && args.name.trim().length > 0) {
          cliArgs.push("--name", args.name.trim());
        }
        if (typeof args.plugin_type === "string" && args.plugin_type.trim().length > 0) {
          cliArgs.push("--type", args.plugin_type.trim());
        }
        if (typeof args.plugin_id === "string" && args.plugin_id.trim().length > 0) {
          cliArgs.push("--id", args.plugin_id.trim());
        }
        if (typeof args.wrap_stage_id === "string" && args.wrap_stage_id.trim().length > 0) {
          cliArgs.push("--wrap", args.wrap_stage_id.trim());
        }
        if (typeof args.hypothesis === "string" && args.hypothesis.trim().length > 0) {
          cliArgs.push("--hypothesis", args.hypothesis.trim());
        }
        if (typeof args.citation === "string" && args.citation.trim().length > 0) {
          cliArgs.push("--citation", args.citation.trim());
        }
        if (typeof args.field === "string" && args.field.trim().length > 0) {
          cliArgs.push("--field", args.field.trim());
        }
        if (typeof args.namespace === "string" && args.namespace.trim().length > 0) {
          cliArgs.push("--namespace", args.namespace.trim());
        }
        if (typeof args.author === "string" && args.author.trim().length > 0) {
          cliArgs.push("--author", args.author.trim());
        }
        if (typeof args.orcid === "string" && args.orcid.trim().length > 0) {
          cliArgs.push("--orcid", args.orcid.trim());
        }
        if (typeof args.agent_target === "string" && args.agent_target.trim().length > 0) {
          cliArgs.push("--agent-target", args.agent_target.trim());
        }
        if (args.configure_agent === false) {
          cliArgs.push("--no-agent");
        }
        if (args.attach === true) {
          cliArgs.push("--attach");
        }
        if (args.force === true) {
          cliArgs.push("--force");
        }
        cliArgs.push("--setup-only", "--json");

        const { command, baseArgs } = resolveBcasCliInvocation();
        const res = spawnSync(command, [...baseArgs, ...cliArgs], {
          encoding: "utf8",
          timeout: 60_000,
          env: { ...process.env, BCAS_NO_OPEN: "1" },
        });

        if (res.error) {
          return makeToolError({ ok: false, error: res.error.message });
        }

        const rawOut = (res.stdout ?? "").trim();
        let parsed: Record<string, unknown> | null = null;
        if (rawOut.length > 0) {
          try {
            const obj = JSON.parse(rawOut) as unknown;
            if (isPlainObject(obj)) parsed = obj;
          } catch {
            parsed = null;
          }
        }

        if (res.status !== 0 || !parsed) {
          return makeToolError({
            ok: false,
            exitCode: res.status ?? -1,
            error:
              (parsed && typeof parsed.error === "string" ? parsed.error : null) ||
              res.stderr?.trim() ||
              rawOut ||
              "bcas plugin start failed.",
          });
        }

        const detail = args.detail === "full" ? "full" : "compact";
        if (detail === "full") {
          return makeToolSuccess(parsed);
        }

        const createdFiles = Array.isArray(parsed.createdFiles) ? parsed.createdFiles : [];
        const agentFiles = Array.isArray(parsed.agentFiles) ? parsed.agentFiles : [];
        return makeToolSuccess({
          ok: parsed.ok ?? true,
          workspaceDir: parsed.workspaceDir,
          name: parsed.name,
          initializedNow: parsed.initializedNow,
          createdFileCount: createdFiles.length,
          linkedPackages: parsed.linkedPackages,
          agentConfigured: parsed.agentConfigured,
          agentTarget: parsed.agentTarget,
          agentFileCount: agentFiles.length,
          scaffolded: parsed.scaffolded,
          spec: parsed.spec,
          attachedPatchId: parsed.attachedPatchId,
          loadedPlugins: parsed.loadedPlugins,
          nextCommands: parsed.nextCommands,
        });
      } catch (err) {
        return makeToolError({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },
  };

  // ============================================================================
  // Tool 10: bundle_html
  // ============================================================================

  const bundleHtmlTool: McpToolRegistration = {
    definition: {
      name: "bundle_html",
      description:
        "Package the full interactive browser simulator, resolved federated patch settings, insights, and transpiled workspace/attached-lab plugins into a single detached standalone HTML file shareable offline.",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          workspace_dir: {
            type: "string",
            description: "Lab workspace directory whose plugins/settings/insights to embed.",
          },
          patch_ref: {
            type: "string",
            description:
              'Optional core or lab patch reference (e.g., "v105", "neuro.buckner/synuclein@1.0.0").',
          },
          run_ref: {
            type: "string",
            description: "Optional saved ledger run slug/ID to layer onto settings.",
          },
          sets: {
            type: "array",
            items: { type: "string" },
            description: 'Optional parameter overrides (e.g., ["e4HR=4.0", "adx=true"]).',
          },
          title: {
            type: "string",
            description: "Optional HTML <title> override.",
          },
          out_path: {
            type: "string",
            description: "Destination .html file path.",
          },
          detail: {
            type: "string",
            enum: ["compact", "full"],
            description: 'Response detail level: "compact" (default) or "full".',
          },
        },
      },
    },
    execute: (args) => {
      try {
        const cliArgs: string[] = ["bundle"];
        if (typeof args.workspace_dir === "string" && args.workspace_dir.trim().length > 0) {
          cliArgs.push("--workspace", args.workspace_dir.trim());
        }
        if (typeof args.patch_ref === "string" && args.patch_ref.trim().length > 0) {
          cliArgs.push("--patch", args.patch_ref.trim());
        }
        if (typeof args.run_ref === "string" && args.run_ref.trim().length > 0) {
          cliArgs.push("--run", args.run_ref.trim());
        }
        if (Array.isArray(args.sets)) {
          for (const item of args.sets) {
            if (typeof item === "string" && item.trim().length > 0) {
              cliArgs.push("--set", item.trim());
            }
          }
        }
        if (typeof args.title === "string" && args.title.trim().length > 0) {
          cliArgs.push("--title", args.title.trim());
        }
        if (typeof args.out_path === "string" && args.out_path.trim().length > 0) {
          cliArgs.push("--out", args.out_path.trim());
        }
        cliArgs.push("--json");

        const { command, baseArgs } = resolveBcasCliInvocation();
        const res = spawnSync(command, [...baseArgs, ...cliArgs], {
          encoding: "utf8",
          timeout: 60_000,
          env: { ...process.env, BCAS_NO_OPEN: "1" },
        });
        if (res.error) {
          return makeToolError({ ok: false, error: res.error.message });
        }

        const rawOut = (res.stdout ?? "").trim();
        let parsed: Record<string, unknown> | null = null;
        if (rawOut.length > 0) {
          try {
            const obj = JSON.parse(rawOut) as unknown;
            if (isPlainObject(obj)) parsed = obj;
          } catch {
            parsed = null;
          }
        }

        if (res.status !== 0 || !parsed) {
          return makeToolError({
            ok: false,
            exitCode: res.status ?? -1,
            error:
              (parsed && typeof parsed.error === "string" ? parsed.error : null) ||
              res.stderr?.trim() ||
              rawOut ||
              "bcas bundle failed.",
          });
        }

        const detail = args.detail === "full" ? "full" : "compact";
        if (detail === "full") {
          return makeToolSuccess(parsed);
        }
        return makeToolSuccess({
          ok: parsed.ok ?? true,
          outPath: parsed.outPath,
          sizeBytes: parsed.sizeBytes,
          activePatchId: parsed.activePatchId,
          activePatchDigest: parsed.activePatchDigest,
          bundleDigest: parsed.bundleDigest,
          attachedLabs: parsed.attachedLabs,
          runSlug: parsed.runSlug,
          embeddedPlugins: parsed.embeddedPlugins,
        });
      } catch (err) {
        return makeToolError({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },
  };

  return [
    getInvariantsTool,
    runSimulationTool,
    testSelectionFilterTool,
    runInterventionTrialTool,
    mutateCausalChainTool,
    getEquationsTool,
    compareWorldsTool,
    managePatchesTool,
    pluginStartTool,
    bundleHtmlTool,
  ];
}

export const BCAS_MCP_TOOLS: readonly McpToolRegistration[] = createBcasMcpTools();
