/**
 * Command implementations for `aging-check` (`test`, `lint`, `evaluate-bias`,
 * `equations`, `export`, `bench`, `preview`) with zero external dependencies.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import {
  type AnalysisVarId,
  type ChainRegistry,
  type CompareWorldsResult,
  compareWorlds,
  createDefaultSettings,
  describeWorldEquations,
  evaluateRealityChecks,
  PHENOTYPE_IDS,
  type PhenotypeId,
  type RealityCheckRegistry,
  type RealityCheckScorecard,
  runWorld,
  type ScorecardDiff,
  type SettingsDocument,
  validateWorldConfig,
  type WorldEquationsSummary,
  type WorldParams,
  type WorldStratumPreset,
  type WorldSubgroupFilter,
} from "@bcas/core";
import {
  type AnalysisStageOutput,
  createDefaultStageRegistry,
  createSelectionPresetConfig,
  type ExportStageOutput,
  runPipeline,
  SELECTION_PRESET_IDS,
  type SelectionPresetId,
  type SelectionStageConfig,
  type SelectionStageOutput,
  type StageContext,
  selectionStage,
  settingsToStageConfigs,
} from "@bcas/stages";
import {
  CliConfigError,
  diffScorecards,
  type LintReport,
  lintConfigFile,
  loadDiffBaseline,
  loadValidatedSettings,
} from "./config.ts";
import { renderRealityChecksSvg, renderTrajectoriesSvg } from "./svg.ts";

export interface CommandOutcome<TData = unknown> {
  readonly exitCode: number;
  readonly text: string;
  readonly data: TData;
}

export interface TestCommandOptions {
  readonly configPath?: string | undefined;
  readonly diffPath?: string | undefined;
  readonly writeScorecardPath?: string | undefined;
  readonly maxDelta?: number | undefined;
  readonly strict?: boolean | undefined;
}

export interface TestCommandOutput {
  readonly ok: boolean;
  readonly configPath: string;
  readonly worldMs: number;
  readonly checksMs: number;
  readonly totalMs: number;
  readonly passCount: number;
  readonly warnCount: number;
  readonly failCount: number;
  readonly totalCount: number;
  readonly strict: boolean;
  readonly unexpectedFailures: readonly string[];
  readonly knownPuzzleWarnings: readonly string[];
  readonly scorecard: RealityCheckScorecard;
  readonly diff:
    | (ScorecardDiff & {
        readonly sourcePath: string;
        readonly sourceKind: "scorecard" | "cli_test_json" | "config";
        readonly maxDelta: number | null;
      })
    | null;
  readonly writtenScorecardPath: string | null;
}

export interface EvaluateBiasCommandOptions {
  readonly preset?: SelectionPresetId | undefined;
  readonly configPath?: string | undefined;
  readonly populationN?: number | undefined;
  readonly criterionBasis?: "true" | "measured" | undefined;
  readonly xVar?: AnalysisVarId | undefined;
  readonly yVar?: PhenotypeId | undefined;
}

export interface LongitudinalOverlapReport {
  readonly trueEligibleCount: number;
  readonly measuredEligibleCount: number;
  readonly eligibleIntersection: number;
  readonly eligibleUnion: number;
  readonly eligibleJaccard: number;
  readonly trueSelectedCount: number;
  readonly measuredSelectedCount: number;
  readonly selectedIntersection: number;
  readonly selectedUnion: number;
  readonly selectedJaccard: number;
}

export interface EvaluateBiasCommandOutput {
  readonly ok: boolean;
  readonly configPath: string;
  readonly populationN: number;
  readonly preset: SelectionPresetId;
  readonly strategy: string;
  readonly criterionBasis: "true" | "measured";
  readonly xVar: AnalysisVarId;
  readonly yVar: PhenotypeId;
  readonly ageRange: readonly [number, number];
  readonly qualifyingSampleSize: number;
  readonly selectedSampleSize: number;
  readonly truePopulationN: number;
  readonly truePopulationR: number | null;
  readonly trueSampleR: number | null;
  readonly measuredSampleR: number | null;
  readonly selectionBiasR: number | null;
  readonly measurementAttenuationR: number | null;
  readonly totalBiasR: number | null;
  readonly selectionAttenuationPct: number | null;
  readonly measurementAttenuationPct: number | null;
  readonly totalAttenuationPct: number | null;
  readonly longitudinalOverlap: LongitudinalOverlapReport | null;
  readonly elapsedMs: number;
}

export interface EquationsCommandOptions {
  readonly configPath?: string | undefined;
}

export interface EquationsCommandOutput extends WorldEquationsSummary {
  readonly ok: boolean;
  readonly configPath: string;
}

export interface ExportCommandOptions {
  readonly outDir: string;
  readonly configPath?: string | undefined;
  readonly preset?: SelectionPresetId | undefined;
  readonly populationN?: number | undefined;
}

export interface ExportCommandOutput {
  readonly ok: boolean;
  readonly configPath: string;
  readonly outDir: string;
  readonly preset: SelectionPresetId;
  readonly populationN: number;
  readonly files: {
    readonly studyyearCsv: string;
    readonly visitsCsv: string;
    readonly dictionaryCsv: string;
  };
  readonly rowCounts: ExportStageOutput["rowCounts"];
  readonly columnCounts: {
    readonly studyyear: number;
    readonly visits: number;
    readonly dictionary: number;
  };
  readonly elapsedMs: number;
}

export interface BenchCommandOptions {
  readonly runs?: number | undefined;
  readonly populationN?: number | undefined;
  readonly configPath?: string | undefined;
}

export interface BenchIterationMetrics {
  readonly run: number;
  readonly worldMs: number;
  readonly checksMs: number;
  readonly totalMs: number;
  readonly rssMb: number;
  readonly heapUsedMb: number;
}

export interface BenchCommandOutput {
  readonly ok: boolean;
  readonly configPath: string;
  readonly runs: number;
  readonly populationN: number;
  readonly seed: number;
  readonly meanWorldMs: number;
  readonly meanChecksMs: number;
  readonly meanTotalMs: number;
  readonly minTotalMs: number;
  readonly maxTotalMs: number;
  readonly meanLivesPerSec: number;
  readonly peakRssMb: number;
  readonly finalRssMb: number;
  readonly passCount: number;
  readonly totalCount: number;
  readonly iterations: readonly BenchIterationMetrics[];
}

export interface PreviewCommandOptions {
  readonly outDir: string;
  readonly configPath?: string | undefined;
  readonly populationN?: number | undefined;
}

export interface PreviewCommandOutput {
  readonly ok: boolean;
  readonly configPath: string;
  readonly outDir: string;
  readonly populationN: number;
  readonly passCount: number;
  readonly totalCount: number;
  readonly files: {
    readonly realityChecksSvg: string;
    readonly trajectoriesSvg: string;
  };
  readonly elapsedMs: number;
}

const ANALYSIS_ALL_VARS: readonly AnalysisVarId[] = [...PHENOTYPE_IDS, "age"];
const LONGITUDINAL_PRESET_SET: ReadonlySet<SelectionPresetId> = new Set([
  "maint",
  "maintainer",
  "slope_maintainer",
]);

function applyPopulationOverride(settings: SettingsDocument, populationN?: number): void {
  if (populationN === undefined) return;
  if (!Number.isInteger(populationN) || populationN < 1 || populationN > 1_000_000) {
    throw new CliConfigError(
      `Invalid --N value "${populationN}": must be an integer in [1, 1000000].`,
      2,
    );
  }
  settings.world.p.N = populationN;
  const check = validateWorldConfig(settings.world);
  if (!check.valid) {
    throw new CliConfigError(
      `Invalid configuration after --N override: ${check.issues[0]?.message ?? ""}`,
      1,
      check.issues,
    );
  }
}

function fmtOptNum(val: number | null, digits = 3): string {
  if (val === null || !Number.isFinite(val)) return "N/A";
  return val.toFixed(digits);
}

function computeJaccardStats(
  a: Int32Array,
  b: Int32Array,
): { readonly intersection: number; readonly union: number; readonly jaccard: number } {
  const setA = new Set<number>();
  for (let i = 0; i < a.length; i++) {
    const id = a[i];
    if (id !== undefined) setA.add(id);
  }
  const setB = new Set<number>();
  let intersection = 0;
  for (let i = 0; i < b.length; i++) {
    const id = b[i];
    if (id === undefined || setB.has(id)) continue;
    setB.add(id);
    if (setA.has(id)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  return {
    intersection,
    union,
    jaccard: union > 0 ? intersection / union : 0,
  };
}

function buildSelectionConfigWithSettings(
  settings: SettingsDocument,
  preset: SelectionPresetId,
  basisOverride?: "true" | "measured",
): SelectionStageConfig {
  const basis = basisOverride ?? (settings.select.meas ? "measured" : "true");
  const base = createSelectionPresetConfig(preset, {
    seed: settings.select.seed,
    criterionBasis: basis,
    y: settings.select.y,
  });
  const mergedQ = structuredClone(base.q);
  for (const [k, v] of Object.entries(settings.select.q)) {
    mergedQ[k] = { ...(mergedQ[k] ?? {}), ...v };
  }
  if (preset === "biomarker_negative") {
    mergedQ.nondem = { ...(mergedQ.nondem ?? {}), bneg: true };
  }
  return {
    ...base,
    q: mergedQ,
  };
}

/** Generate human-readable CLI help and exit-code documentation. */
export function formatHelpText(): string {
  return [
    "bcas / aging-check — Headless scientific verification & Science Mockup CLI for BCAS",
    "",
    "Usage:",
    "  bcas <command> [options]        (alias: aging-check <command> [options])",
    "",
    "Quick-Start Scientist Commands (Turnkey):",
    "  start [dir] [--name <lab-name>] [--port <int>] [--no-open] [--dry-run]",
    "      One-command setup: initializes a lab workspace if missing, ensures the web UI",
    "      is built, starts the live local browser server (127.0.0.1), and opens the browser.",
    "",
    "  plugin start [dir] [--chain|--stage|--check <id>] [--hypothesis <text>]",
    "               [--citation <text>] [--name <lab>] [--field <f>] [--namespace <lab>]",
    "               [--agent-target <skill|mcp|rules|all>] [--no-agent] [--attach]",
    "               [--setup-only] [--port <int>] [--no-open] [--dry-run] [--json]",
    "      One-command plugin start: initializes workspace, links @bcas/* for external",
    "      dirs, configures agent skill/MCP/rules, optionally scaffolds a starter plugin",
    "      + spec brief, validates loading, and launches the live browser server.",
    "",
    "  experiment <hypothesis> [--set <key=val> ...] [--sweep <param=min:max[:steps]>]",
    "             [--strata <cohorts|sex|apoe|age_bands>] [--falsifiable <text>]",
    "             [--slug <name>] [--full | --N <n>] [--workspace <dir>] [--open] [--json]",
    "      One-command hypothesis test: applies human-friendly --set overrides (no JSON needed),",
    "      runs verification, saves to the lab ledger, and renders (and opens) an interactive",
    "      HTML/SVG Science Mockup card.",
    "",
    "Workspace, Inspection & Verification Commands:",
    "  init [dir] [--name <lab-name>] [--field <field>] [--namespace <lab>] [--author <name>] [--orcid <id>] [--json]",
    "      Scaffold a standalone lab workspace (bcas.config.json, chains/, stages/, checks/, ledger/).",
    "",
    "  inspect <chains|stages|checks|params|store|units|impact> [target]",
    "          [--workspace <dir>] [--verbose] [--json]",
    "      Print compact, schema-derived API/contract summaries without reading source files.",
    "",
    "  scaffold <chain|stage|check> <id> [--dir <dir>] [--wrap <stageId>] [--force] [--json]",
    "      Generate a typed plugin + test stub with grounding metadata (basis, unit, citation).",
    "",
    "  check [--workspace <dir>] [--config <path>] [--fast | --full | --N <n>]",
    "        [--compact] [--diff <path>] [--sweep <param=min:max[:steps]>]",
    "        [--sensitivity [checkId]] [--save <slug>] [--draft] [--hypothesis <text>]",
    "        [--strict] [--json]",
    "      Load workspace plugins, run World + Snapshot-Replay Parity + Reality Checks.",
    "",
    "  compare <runA|baseline> <runB> [--workspace <dir>] [--json]",
    "      Compare two saved ledger runs side-by-side.",
    "",
    "  promote-insight <runId-or-slug> --title <title> [--puzzle] [--notes <text>] [--json]",
    "      Append a dated insight or conflict puzzle entry to ledger/insights.json.",
    "",
    "  mockup <runId-or-slug> [--out <dir>] [--strata <cohorts|sex|apoe|age_bands>]",
    "         [--falsifiable <text>] [--workspace <dir>] [--json]",
    "  mockup --compare <runA> <runB> [--out <dir>] [--strata <preset>] [--workspace <dir>] [--json]",
    "      Render an evidence-first interactive HTML/SVG Science Mockup card (or a side-by-side",
    "      competing-hypotheses comparison card with top subgroup divergences and equation diff).",
    "",
    "  dev --workspace <dir> [--port <int>] [--web-dist <dir>]",
    "      Start a local zero-dep Web UI server (127.0.0.1) serving @bcas/web hydrated",
    "      with live on-the-fly transpiled workspace chains, stages, checks, and insights.",
    "",
    "  spec <slug> --type <chain|stage|check> --hypothesis <text> [--citation <text>] [--target <id>] [--json]",
    "      Create a structured science brief in ledger/specs/<slug>.md before coding.",
    "",
    "  run-spec <specPath> [--worktree] [--harness <provider>] [--harness-cmd <cmd>] [--dry-run] [--draft] [--json]",
    "      Run the 5-stage build cycle (isolated git worktree, pluggable harness, verify + mockup gate).",
    "",
    "  init-agent [--target skill|mcp|rules|all] [--dir <dir>] [--workspace <dir>] [--json]",
    "      Configure portable SKILL.md, stdio MCP, or AGENTS.md pointer for your agent.",
    "",
    "Core Verification & Analysis Commands:",
    "  test [--config <path>] [--diff <baseline-or-scorecard.json>]",
    "       [--write-scorecard <path>] [--max-delta <num>] [--strict] [--json]",
    "      Validate config, run World + 12 empirical Reality Checks, and audit",
    "      against known-puzzle policy or an optional baseline/scorecard diff.",
    "",
    "  lint <config.json> [--workspace <dir>] [--json]",
    "      Validate WorldConfig / SettingsDocument schemas (bounds, integers,",
    "      probabilities, unknown keys), causal-chain DAG cycles, and stage DAG cycles.",
    "",
    "  evaluate-bias [--preset <name>] [--config <path>] [--N <n>]",
    "                [--basis <true|measured>] [--x <var>] [--y <pheno>] [--json]",
    "      Run world -> enrollment -> selection -> measurement -> analysis and report",
    "      true population vs. true sample vs. measured sample correlations, attenuation %,",
    "      qualifying N, and (for longitudinal presets) true vs. measured Jaccard overlap.",
    `      Presets: ${SELECTION_PRESET_IDS.join(", ")}`,
    "",
    "  equations [--config <path>] [--workspace <dir>] [--json]",
    "      Print live dynamically generated model equations for the active config.",
    "",
    "  export --out <dir> [--config <path>] [--preset <name>] [--N <n>] [--json]",
    "      Run full pipeline + export stage and write studyyear.csv, visits.csv,",
    "      and dictionary.csv into <dir>.",
    "",
    "  bench [--runs <k>] [--N <n>] [--config <path>] [--json]",
    "      Benchmark k iterations of runWorld() + evaluateRealityChecks() and report",
    "      wall-clock timings (ms) and peak RSS memory (MB).",
    "",
    "  preview --out <dir> [--config <path>] [--N <n>] [--json]",
    "      Generate headless pure-SVG diagnostic plots (reality-checks.svg and",
    "      trajectories.svg) into <dir> using zero external charting libraries.",
    "",
    "  compare-worlds --candidate-patch <json> [--baseline-patch <json>]",
    "                 [--config <path>] [--workspace <dir>] [--N <n>] [--seed <int>]",
    "                 [--age-min <y>] [--age-max <y>] [--birth-min <y>] [--birth-max <y>]",
    "                 [--sex <women|men>] [--all-lives] [--strata <cohorts|sex|apoe|age_bands>]",
    "                 [--no-checks] [--json]",
    "      Run a paired same-life counterfactual comparison between baseline and candidate",
    "      world patches across a target subgroup and optional strata.",
    "",
    "  patch <status|list|inspect|diff|create|use|promote|revert|attach|detach|remove|export-html> [args]",
    "      Manage federated collision-free patches (`<field>.<namespace>/<name>@<semver>[#<digest>]`),",
    "      core releases (`bcas.core/world@104.0.0` [alias `v104`], `v105`, ...), stable rollback",
    "      (`bcas patch revert [stableRef] [--detach-labs]`), cross-lab / inter-field extensions",
    "      (`bcas patch attach <dir|ref> --field <f> --namespace <lab>`, `detach`, `remove [--purge-files]`),",
    "      and standalone detached HTML export (`bcas patch export-html [patchRef] --out <file.html>`).",
    "",
    "  bundle [--workspace <dir>] [--patch <ref>] [--run <slug>] [--set <k=v> ...]",
    "         [--title <text>] [--out <file.html>] [--patch-dir <dir>] [--web-dist <dir>] [--open] [--json]",
    "      Package the full interactive browser simulator, resolved patch settings, insights,",
    "      and transpiled custom lab plugins into a single detached HTML file shareable offline.",
    "",
    "  --help, -h",
    "      Show this usage summary.",
    "",
    "Exit Codes:",
    "  0   Success:",
    "      - test / check: All expected-pass Reality Checks pass (known-puzzle Check #3",
    "        dem6569 is permitted as WARN unless --strict is set), replay parity holds,",
    "        and no --diff regressions occurred.",
    "      - lint: Zero validation errors and zero causal-chain / stage cycles.",
    "      - Other commands completed cleanly.",
    "  1   Verification, validation, or regression failure.",
    "  2   CLI usage error (unknown command, unknown flag, or invalid CLI option).",
    "",
  ].join("\n");
}

/** Run `aging-check test`. */
export function runTestCommand(
  options: TestCommandOptions = {},
): CommandOutcome<TestCommandOutput> {
  const loaded = loadValidatedSettings(options.configPath);
  const t0 = performance.now();
  const world = runWorld(loaded.settings.world);
  const worldMs = performance.now() - t0;
  const scorecard = evaluateRealityChecks(world, loaded.settings.measure.ms);
  const totalMs = worldMs + scorecard.elapsedMs;

  if (options.writeScorecardPath) {
    const outPath = resolve(options.writeScorecardPath);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(scorecard, null, 2)}\n`, "utf8");
  }

  let diffResult: TestCommandOutput["diff"] = null;
  if (options.diffPath) {
    const base = loadDiffBaseline(options.diffPath);
    const diffOpts = options.maxDelta !== undefined ? { maxDelta: options.maxDelta } : undefined;
    const rawDiff = diffScorecards(base.scorecard, scorecard, diffOpts);

    // Ensure finite -> null transitions on previously failing checks are also treated as regressions
    const extraRegressions = rawDiff.items.filter(
      (item) => !item.regressed && item.baselineValue !== null && item.candidateValue === null,
    );
    const hasNullRegression = extraRegressions.length > 0;
    const finalItems = hasNullRegression
      ? rawDiff.items.map((item) =>
          !item.regressed && item.baselineValue !== null && item.candidateValue === null
            ? {
                ...item,
                regressed: true,
                reason: `check became null/uncomputable (baseline=${item.baselineValue})`,
              }
            : item,
        )
      : rawDiff.items;
    const finalRegressions = finalItems.filter((item) => item.regressed);
    const hasRegressions = finalRegressions.length > 0;
    const summary = hasRegressions
      ? `REGRESSION: ${finalRegressions.length} check(s) regressed (${finalRegressions.map((r) => r.id).join(", ")}); pass=${scorecard.passCount}/${scorecard.totalCount}`
      : rawDiff.summary;

    diffResult = {
      ...rawDiff,
      items: finalItems,
      regressions: finalRegressions,
      hasRegressions,
      summary,
      sourcePath: base.sourcePath,
      sourceKind: base.sourceKind,
      maxDelta: options.maxDelta ?? null,
    };
  }

  const unexpectedFailures = scorecard.checks.filter((c) => c.status === "fail");
  const knownPuzzleWarnings = scorecard.checks.filter((c) => c.status === "warn");
  const strictMode = Boolean(options.strict);
  const strictWarnFail = strictMode && knownPuzzleWarnings.length > 0;
  const hasDiffRegression = Boolean(diffResult?.hasRegressions);
  const ok = unexpectedFailures.length === 0 && !strictWarnFail && !hasDiffRegression;

  const lines: string[] = [
    `BCAS Reality Checks (${loaded.configPath})`,
    `N=${scorecard.count.toLocaleString("en-US")}, seed=${scorecard.seed}, studyYear=${scorecard.studyYear}, elapsed=${totalMs.toFixed(1)} ms (world=${worldMs.toFixed(1)} ms, checks=${scorecard.elapsedMs.toFixed(1)} ms)`,
    "",
    `${"ID".padEnd(10)} ${"Simulated".padStart(10)} ${"Ref".padStart(8)} ${"Target".padEnd(18)} ${"Status".padEnd(6)} ${"N".padStart(8)}  Label`,
    `${"-".repeat(10)} ${"-".repeat(10)} ${"-".repeat(8)} ${"-".repeat(18)} ${"-".repeat(6)} ${"-".repeat(8)}  ${"-".repeat(32)}`,
  ];

  for (const c of scorecard.checks) {
    const simStr = fmtOptNum(c.simulated, c.unit === "r" ? 3 : 2);
    const refStr = c.reference.toFixed(c.unit === "r" ? 3 : 2);
    const statusLabel = c.status.toUpperCase() + (c.knownPuzzle && !c.inRange ? "*" : "");
    lines.push(
      `${c.id.padEnd(10)} ${simStr.padStart(10)} ${refStr.padStart(8)} ${c.target.padEnd(18)} ${statusLabel.padEnd(6)} ${String(c.sampleSize).padStart(8)}  ${c.label}`,
    );
  }

  lines.push("");
  lines.push(
    `Scorecard: ${scorecard.passCount}/${scorecard.totalCount} PASS, ${knownPuzzleWarnings.length} WARN (known puzzle), ${unexpectedFailures.length} FAIL`,
  );

  if (options.writeScorecardPath) {
    lines.push(`Wrote scorecard JSON: ${resolve(options.writeScorecardPath)}`);
  }

  if (diffResult) {
    lines.push("");
    lines.push(
      `Diff vs ${diffResult.sourceKind} (${diffResult.sourcePath})${diffResult.maxDelta !== null ? ` [maxDelta=${diffResult.maxDelta}]` : ""}:`,
    );
    lines.push(`  ${diffResult.summary}`);
    for (const item of diffResult.items) {
      if (item.regressed || item.improved) {
        const deltaStr =
          item.delta !== null
            ? item.delta >= 0
              ? `+${item.delta.toFixed(4)}`
              : item.delta.toFixed(4)
            : "N/A";
        lines.push(
          `  - ${item.id}: ${item.transition} (base=${fmtOptNum(item.baselineValue, 3)}, cand=${fmtOptNum(item.candidateValue, 3)}, delta=${deltaStr})${item.reason ? ` — ${item.reason}` : ""}`,
        );
      }
    }
  }

  lines.push("");
  lines.push(`Result: ${ok ? "PASS" : "FAIL"}`);

  const data: TestCommandOutput = {
    ok,
    configPath: loaded.configPath,
    worldMs,
    checksMs: scorecard.elapsedMs,
    totalMs,
    passCount: scorecard.passCount,
    warnCount: knownPuzzleWarnings.length,
    failCount: unexpectedFailures.length,
    totalCount: scorecard.totalCount,
    strict: strictMode,
    unexpectedFailures: unexpectedFailures.map((c) => c.id),
    knownPuzzleWarnings: knownPuzzleWarnings.map((c) => c.id),
    scorecard,
    diff: diffResult,
    writtenScorecardPath: options.writeScorecardPath ? resolve(options.writeScorecardPath) : null,
  };

  return {
    exitCode: ok ? 0 : 1,
    text: `${lines.join("\n")}\n`,
    data,
  };
}

/** Run `aging-check lint`. */
export function runLintCommand(configPath: string): CommandOutcome<LintReport> {
  const report = lintConfigFile(configPath);
  const lines: string[] = [
    `BCAS Config Lint (${report.file})`,
    `Format: ${report.format} | Errors: ${report.errorCount} | Warnings: ${report.warningCount}`,
    `Causal chains: ${report.chains.count} plugins, cycle=${report.chains.hasCycle ? "YES" : "no"} (${report.chains.order.join(" -> ") || "n/a"})`,
    `Stage pipeline: ${report.stages.count} plugins, cycle=${report.stages.hasCycle ? "YES" : "no"} (${report.stages.order.join(" -> ") || "n/a"})`,
  ];

  if (report.issues.length > 0) {
    lines.push("");
    lines.push("Issues:");
    for (const issue of report.issues) {
      const pathPart = issue.path ? ` ${issue.path}` : "";
      lines.push(`  [${issue.severity.toUpperCase()}][${issue.code}]${pathPart}: ${issue.message}`);
    }
  }

  lines.push("");
  lines.push(`Result: ${report.valid ? "VALID" : "INVALID"}`);

  return {
    exitCode: report.valid ? 0 : 1,
    text: `${lines.join("\n")}\n`,
    data: report,
  };
}

/** Run `aging-check evaluate-bias`. */
export function runEvaluateBiasCommand(
  options: EvaluateBiasCommandOptions = {},
): CommandOutcome<EvaluateBiasCommandOutput> {
  const t0 = performance.now();
  const loaded = loadValidatedSettings(options.configPath);
  const settings = loaded.settings;
  applyPopulationOverride(settings, options.populationN);

  const preset: SelectionPresetId = options.preset ?? "superager";
  if (!SELECTION_PRESET_IDS.includes(preset)) {
    throw new CliConfigError(
      `Invalid --preset "${preset}". Valid presets: ${SELECTION_PRESET_IDS.join(", ")}`,
      2,
    );
  }

  const xVar: AnalysisVarId = options.xVar ?? settings.analysis.x;
  if (!ANALYSIS_ALL_VARS.includes(xVar)) {
    throw new CliConfigError(
      `Invalid --x "${xVar}". Valid predictors: ${ANALYSIS_ALL_VARS.join(", ")}`,
      2,
    );
  }

  const yVar: PhenotypeId = options.yVar ?? settings.analysis.y;
  if (!PHENOTYPE_IDS.includes(yVar)) {
    throw new CliConfigError(
      `Invalid --y "${yVar}". Valid phenotypes: ${PHENOTYPE_IDS.join(", ")}`,
      2,
    );
  }

  if (
    options.criterionBasis !== undefined &&
    options.criterionBasis !== "true" &&
    options.criterionBasis !== "measured"
  ) {
    throw new CliConfigError(
      `Invalid --basis "${options.criterionBasis}". Must be "true" or "measured".`,
      2,
    );
  }

  const selectionCfg = buildSelectionConfigWithSettings(settings, preset, options.criterionBasis);
  const basis: "true" | "measured" =
    selectionCfg.criterionBasis ?? (selectionCfg.meas ? "measured" : "true");

  const stageConfigs = settingsToStageConfigs(settings);
  stageConfigs.selection = selectionCfg;
  stageConfigs.analysis = {
    ...settings.analysis,
    x: xVar,
    y: yVar,
  };

  const registry = createDefaultStageRegistry();
  const pipeRes = runPipeline(registry, stageConfigs, ["analysis"]);
  const selectionOut = pipeRes.getData<SelectionStageOutput>("selection");
  const analysisOut = pipeRes.getData<AnalysisStageOutput>("analysis");

  const popR = analysisOut.truePopulation.r;
  const trueSampleR = analysisOut.trueSample.r;
  const measSampleR = analysisOut.measuredSample.r;

  const totalAttenuationPct =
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

  let longitudinalOverlap: LongitudinalOverlapReport | null = null;
  if (LONGITUDINAL_PRESET_SET.has(preset)) {
    const oppositeBasis: "true" | "measured" = basis === "true" ? "measured" : "true";
    const oppositeSelCfg = buildSelectionConfigWithSettings(settings, preset, oppositeBasis);
    const stageCtx: StageContext = {
      configs: stageConfigs,
      results: new Map(Object.entries(pipeRes.results)),
      has: (id: string) => id in pipeRes.results,
      getResult: <T>(id: string) => pipeRes.getResult<T>(id),
      getData: <T>(id: string) => pipeRes.getData<T>(id),
    };
    const oppositeOut = selectionStage.execute(stageCtx, oppositeSelCfg);
    const trueSel = basis === "true" ? selectionOut : oppositeOut;
    const measSel = basis === "measured" ? selectionOut : oppositeOut;

    const eligStats = computeJaccardStats(trueSel.eligibleIds, measSel.eligibleIds);
    const selStats = computeJaccardStats(trueSel.selectedIds, measSel.selectedIds);
    longitudinalOverlap = {
      trueEligibleCount: trueSel.eligibleCount,
      measuredEligibleCount: measSel.eligibleCount,
      eligibleIntersection: eligStats.intersection,
      eligibleUnion: eligStats.union,
      eligibleJaccard: eligStats.jaccard,
      trueSelectedCount: trueSel.selectedCount,
      measuredSelectedCount: measSel.selectedCount,
      selectedIntersection: selStats.intersection,
      selectedUnion: selStats.union,
      selectedJaccard: selStats.jaccard,
    };
  }

  const elapsedMs = performance.now() - t0;

  const data: EvaluateBiasCommandOutput = {
    ok: true,
    configPath: loaded.configPath,
    populationN: settings.world.p.N,
    preset,
    strategy: selectionOut.strategy,
    criterionBasis: basis,
    xVar,
    yVar,
    ageRange: analysisOut.ageRangeMatched,
    qualifyingSampleSize: selectionOut.eligibleCount,
    selectedSampleSize: selectionOut.selectedCount,
    truePopulationN: analysisOut.truePopulation.n,
    truePopulationR: popR,
    trueSampleR,
    measuredSampleR: measSampleR,
    selectionBiasR: analysisOut.bias.selectionBiasR,
    measurementAttenuationR: analysisOut.bias.measurementAttenuationR,
    totalBiasR: analysisOut.bias.totalBiasR,
    selectionAttenuationPct,
    measurementAttenuationPct,
    totalAttenuationPct,
    longitudinalOverlap,
    elapsedMs,
  };

  const lines: string[] = [
    `BCAS Selection & Measurement Bias Evaluation (${preset})`,
    `Config: ${loaded.configPath} | N=${settings.world.p.N.toLocaleString("en-US")} | criterionBasis=${basis} | elapsed=${elapsedMs.toFixed(1)} ms`,
    `Association: r(${xVar}, ${yVar}) adjusted | age band=[${analysisOut.ageRangeMatched[0]}, ${analysisOut.ageRangeMatched[1]}]`,
    `Qualifying pool N=${selectionOut.eligibleCount.toLocaleString("en-US")} | Selected N=${selectionOut.selectedCount.toLocaleString("en-US")} | Age-matched population N=${analysisOut.truePopulation.n.toLocaleString("en-US")}`,
    "",
    `  True Population r     : ${fmtOptNum(popR, 4)}`,
    `  True Sample r         : ${fmtOptNum(trueSampleR, 4)} (selection bias: ${fmtOptNum(analysisOut.bias.selectionBiasR, 4)}, attenuation: ${selectionAttenuationPct !== null ? `${selectionAttenuationPct.toFixed(1)}%` : "N/A"})`,
    `  Measured Sample r     : ${fmtOptNum(measSampleR, 4)} (measurement attenuation: ${fmtOptNum(analysisOut.bias.measurementAttenuationR, 4)}, attenuation: ${measurementAttenuationPct !== null ? `${measurementAttenuationPct.toFixed(1)}%` : "N/A"})`,
    `  Total Bias / Atten.   : ${fmtOptNum(analysisOut.bias.totalBiasR, 4)} (${totalAttenuationPct !== null ? `${totalAttenuationPct.toFixed(1)}%` : "N/A"})`,
  ];

  if (longitudinalOverlap) {
    lines.push("");
    lines.push("Longitudinal True vs. Measured Selection Overlap:");
    lines.push(
      `  Eligible Jaccard      : ${(longitudinalOverlap.eligibleJaccard * 100).toFixed(1)}% (${longitudinalOverlap.eligibleIntersection}/${longitudinalOverlap.eligibleUnion}; true=${longitudinalOverlap.trueEligibleCount}, meas=${longitudinalOverlap.measuredEligibleCount})`,
    );
    lines.push(
      `  Selected Quota Jaccard: ${(longitudinalOverlap.selectedJaccard * 100).toFixed(1)}% (${longitudinalOverlap.selectedIntersection}/${longitudinalOverlap.selectedUnion}; true=${longitudinalOverlap.trueSelectedCount}, meas=${longitudinalOverlap.measuredSelectedCount})`,
    );
  }

  return {
    exitCode: 0,
    text: `${lines.join("\n")}\n`,
    data,
  };
}

/** Run `aging-check equations`. */
export function runEquationsCommand(
  options: EquationsCommandOptions = {},
): CommandOutcome<EquationsCommandOutput> {
  const loaded = loadValidatedSettings(options.configPath);
  const eq = describeWorldEquations(loaded.settings.world);
  return {
    exitCode: 0,
    text: `${eq.text}\n`,
    data: {
      ok: true,
      configPath: loaded.configPath,
      ...eq,
    },
  };
}

/** Run `aging-check export`. */
export function runExportCommand(
  options: ExportCommandOptions,
): CommandOutcome<ExportCommandOutput> {
  const t0 = performance.now();
  const loaded = loadValidatedSettings(options.configPath);
  const settings = loaded.settings;
  applyPopulationOverride(settings, options.populationN);

  const preset: SelectionPresetId = options.preset ?? (settings.select.strat as SelectionPresetId);
  if (!SELECTION_PRESET_IDS.includes(preset)) {
    throw new CliConfigError(
      `Invalid --preset "${preset}". Valid presets: ${SELECTION_PRESET_IDS.join(", ")}`,
      2,
    );
  }

  const stageConfigs = settingsToStageConfigs(settings);
  if (options.preset !== undefined) {
    stageConfigs.selection = buildSelectionConfigWithSettings(settings, preset);
  }

  const registry = createDefaultStageRegistry();
  const pipeRes = runPipeline(registry, stageConfigs, ["export"]);
  const exportOut = pipeRes.getData<ExportStageOutput>("export");

  const outDir = resolve(options.outDir);
  mkdirSync(outDir, { recursive: true });
  const studyyearPath = join(outDir, "studyyear.csv");
  const visitsPath = join(outDir, "visits.csv");
  const dictionaryPath = join(outDir, "dictionary.csv");

  writeFileSync(studyyearPath, exportOut.studyyearCsv, "utf8");
  writeFileSync(visitsPath, exportOut.visitsCsv, "utf8");
  writeFileSync(dictionaryPath, exportOut.dictionaryCsv, "utf8");

  const elapsedMs = performance.now() - t0;
  const data: ExportCommandOutput = {
    ok: true,
    configPath: loaded.configPath,
    outDir,
    preset,
    populationN: settings.world.p.N,
    files: {
      studyyearCsv: studyyearPath,
      visitsCsv: visitsPath,
      dictionaryCsv: dictionaryPath,
    },
    rowCounts: exportOut.rowCounts,
    columnCounts: {
      studyyear: exportOut.columns.studyyear.length,
      visits: exportOut.columns.visits.length,
      dictionary: exportOut.columns.dictionary.length,
    },
    elapsedMs,
  };

  const lines = [
    `BCAS CSV Export (${outDir})`,
    `Config: ${loaded.configPath} | N=${settings.world.p.N.toLocaleString("en-US")} | preset=${preset} | elapsed=${elapsedMs.toFixed(1)} ms`,
    `  studyyear.csv  : ${exportOut.rowCounts.studyyear} rows, ${exportOut.columns.studyyear.length} columns -> ${studyyearPath}`,
    `  visits.csv     : ${exportOut.rowCounts.visits} rows, ${exportOut.columns.visits.length} columns -> ${visitsPath}`,
    `  dictionary.csv : ${exportOut.rowCounts.dictionary} rows, ${exportOut.columns.dictionary.length} columns -> ${dictionaryPath}`,
  ];

  return {
    exitCode: 0,
    text: `${lines.join("\n")}\n`,
    data,
  };
}

/** Run `aging-check bench`. */
export function runBenchCommand(
  options: BenchCommandOptions = {},
): CommandOutcome<BenchCommandOutput> {
  const runs = options.runs ?? 3;
  if (!Number.isInteger(runs) || runs < 1 || runs > 100) {
    throw new CliConfigError(`Invalid --runs "${runs}": must be an integer in [1, 100].`, 2);
  }

  const loaded = loadValidatedSettings(options.configPath);
  const settings = loaded.settings;
  applyPopulationOverride(settings, options.populationN);

  const iterations: BenchIterationMetrics[] = [];
  let peakRssMb = process.memoryUsage().rss / (1024 * 1024);
  let lastScorecard: RealityCheckScorecard | null = null;

  for (let r = 1; r <= runs; r++) {
    const t0 = performance.now();
    const world = runWorld(settings.world);
    const worldMs = performance.now() - t0;

    const scorecard = evaluateRealityChecks(world, settings.measure.ms);
    lastScorecard = scorecard;
    const checksMs = scorecard.elapsedMs;
    const totalMs = worldMs + checksMs;

    const mem = process.memoryUsage();
    const rssMb = mem.rss / (1024 * 1024);
    const heapUsedMb = mem.heapUsed / (1024 * 1024);
    const maxRssMb = process.resourceUsage().maxRSS / 1024;
    peakRssMb = Math.max(peakRssMb, rssMb, maxRssMb);

    iterations.push({
      run: r,
      worldMs,
      checksMs,
      totalMs,
      rssMb,
      heapUsedMb,
    });
  }

  const finalRssMb = process.memoryUsage().rss / (1024 * 1024);
  const meanWorldMs = iterations.reduce((acc, it) => acc + it.worldMs, 0) / runs;
  const meanChecksMs = iterations.reduce((acc, it) => acc + it.checksMs, 0) / runs;
  const meanTotalMs = iterations.reduce((acc, it) => acc + it.totalMs, 0) / runs;
  const minTotalMs = Math.min(...iterations.map((it) => it.totalMs));
  const maxTotalMs = Math.max(...iterations.map((it) => it.totalMs));
  const meanLivesPerSec = meanTotalMs > 0 ? (settings.world.p.N * 1000) / meanTotalMs : 0;

  const passCount = lastScorecard?.passCount ?? 0;
  const totalCount = lastScorecard?.totalCount ?? 12;

  const data: BenchCommandOutput = {
    ok: true,
    configPath: loaded.configPath,
    runs,
    populationN: settings.world.p.N,
    seed: settings.world.p.seed,
    meanWorldMs,
    meanChecksMs,
    meanTotalMs,
    minTotalMs,
    maxTotalMs,
    meanLivesPerSec,
    peakRssMb,
    finalRssMb,
    passCount,
    totalCount,
    iterations,
  };

  const lines: string[] = [
    `BCAS Benchmark (${runs} run(s), N=${settings.world.p.N.toLocaleString("en-US")}, seed=${settings.world.p.seed})`,
    `Config: ${loaded.configPath}`,
    "",
  ];
  for (const it of iterations) {
    lines.push(
      `  Run ${it.run}/${runs}: world=${it.worldMs.toFixed(1)} ms | checks=${it.checksMs.toFixed(1)} ms | total=${it.totalMs.toFixed(1)} ms | rss=${it.rssMb.toFixed(1)} MB | heap=${it.heapUsedMb.toFixed(1)} MB`,
    );
  }
  lines.push("");
  lines.push(
    `Summary: meanTotal=${meanTotalMs.toFixed(1)} ms (world=${meanWorldMs.toFixed(1)} ms, checks=${meanChecksMs.toFixed(1)} ms, min=${minTotalMs.toFixed(1)} ms, max=${maxTotalMs.toFixed(1)} ms)`,
  );
  lines.push(
    `Throughput: ${Math.round(meanLivesPerSec).toLocaleString("en-US")} lives/s | Peak RSS: ${peakRssMb.toFixed(1)} MB | Reality Checks: ${passCount}/${totalCount} PASS`,
  );

  return {
    exitCode: 0,
    text: `${lines.join("\n")}\n`,
    data,
  };
}

/** Run `aging-check preview`. */
export function runPreviewCommand(
  options: PreviewCommandOptions,
): CommandOutcome<PreviewCommandOutput> {
  const t0 = performance.now();
  const loaded = loadValidatedSettings(options.configPath);
  const settings = loaded.settings;
  applyPopulationOverride(settings, options.populationN);

  const world = runWorld(settings.world);
  const scorecard = evaluateRealityChecks(world, settings.measure.ms);

  const rcSvg = renderRealityChecksSvg(scorecard);
  const trajSvg = renderTrajectoriesSvg(world);

  const outDir = resolve(options.outDir);
  mkdirSync(outDir, { recursive: true });
  const realityChecksPath = join(outDir, "reality-checks.svg");
  const trajectoriesPath = join(outDir, "trajectories.svg");

  writeFileSync(realityChecksPath, rcSvg, "utf8");
  writeFileSync(trajectoriesPath, trajSvg, "utf8");

  const elapsedMs = performance.now() - t0;
  const data: PreviewCommandOutput = {
    ok: true,
    configPath: loaded.configPath,
    outDir,
    populationN: settings.world.p.N,
    passCount: scorecard.passCount,
    totalCount: scorecard.totalCount,
    files: {
      realityChecksSvg: realityChecksPath,
      trajectoriesSvg: trajectoriesPath,
    },
    elapsedMs,
  };

  const lines = [
    `BCAS Diagnostic SVG Preview (${outDir})`,
    `Config: ${loaded.configPath} | N=${settings.world.p.N.toLocaleString("en-US")} | Reality Checks=${scorecard.passCount}/${scorecard.totalCount} | elapsed=${elapsedMs.toFixed(1)} ms`,
    `  reality-checks.svg : ${realityChecksPath}`,
    `  trajectories.svg   : ${trajectoriesPath}`,
  ];

  return {
    exitCode: 0,
    text: `${lines.join("\n")}\n`,
    data,
  };
}

export interface CompareWorldsCommandOptions {
  readonly configPath?: string | undefined;
  readonly baselinePatch?: Record<string, unknown> | undefined;
  readonly candidatePatch: Record<string, unknown>;
  readonly populationN?: number | undefined;
  readonly seed?: number | undefined;
  readonly subgroup?: WorldSubgroupFilter | undefined;
  readonly strataPreset?: WorldStratumPreset | undefined;
  readonly includeScorecard?: boolean | undefined;
  readonly chainRegistry?: ChainRegistry<WorldParams> | undefined;
  readonly realityCheckRegistry?: RealityCheckRegistry | undefined;
}

export interface CompareWorldsCommandOutput {
  readonly ok: boolean;
  readonly configPath: string;
  readonly comparison: CompareWorldsResult;
  readonly elapsedMs: number;
}

function applyJsonWorldPatch(
  settings: SettingsDocument,
  patch: Record<string, unknown> | undefined,
  label: string,
  chainRegistry?: ChainRegistry<WorldParams>,
): void {
  if (!patch) return;
  const targetP = settings.world.p as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    if (k === "ext") {
      if (typeof v !== "object" || v === null || Array.isArray(v)) {
        throw new CliConfigError(`${label}.ext must be a plain object.`, 2);
      }
      const nextExt = { ...(settings.world.ext ?? {}) };
      for (const [cid, cvals] of Object.entries(v as Record<string, unknown>)) {
        if (typeof cvals !== "object" || cvals === null || Array.isArray(cvals)) {
          throw new CliConfigError(`${label}.ext.${cid} must be a plain object.`, 2);
        }
        nextExt[cid] = {
          ...(nextExt[cid] ?? {}),
          ...(cvals as Record<string, number | boolean | string>),
        };
      }
      settings.world.ext = nextExt;
      continue;
    }
    if (!Object.hasOwn(targetP, k)) {
      throw new CliConfigError(`Unknown WorldParams key "${k}" in ${label}.`, 2);
    }
    targetP[k] = v;
  }
  const val = validateWorldConfig(settings.world, chainRegistry);
  if (!val.valid) {
    const first = val.issues.find((i) => i.severity === "error");
    throw new CliConfigError(
      `Invalid ${label}: ${first?.path ?? ""} ${first?.message ?? "validation failed"}`.trim(),
      2,
      val.issues,
    );
  }
}

/** Run `bcas compare-worlds` paired counterfactual comparison. */
export function runCompareWorldsCommand(
  options: CompareWorldsCommandOptions,
): CommandOutcome<CompareWorldsCommandOutput> {
  const t0 = performance.now();
  const baseLoaded = loadValidatedSettings(
    options.configPath,
    options.chainRegistry ? { chainRegistry: options.chainRegistry } : undefined,
  );
  const baseSettings = structuredClone(baseLoaded.settings);
  const candSettings = structuredClone(baseLoaded.settings);

  applyPopulationOverride(baseSettings, options.populationN);
  applyPopulationOverride(candSettings, options.populationN);
  if (options.seed !== undefined) {
    baseSettings.world.p.seed = options.seed;
    candSettings.world.p.seed = options.seed;
  }

  applyJsonWorldPatch(baseSettings, options.baselinePatch, "baseline-patch", options.chainRegistry);
  applyJsonWorldPatch(
    candSettings,
    options.candidatePatch,
    "candidate-patch",
    options.chainRegistry,
  );

  const comparison = compareWorlds(baseSettings.world, candSettings.world, {
    subgroup: options.subgroup,
    strataPreset: options.strataPreset,
    includeScorecard: options.includeScorecard,
    chainRegistry: options.chainRegistry,
    realityCheckRegistry: options.realityCheckRegistry,
  });

  const elapsedMs = performance.now() - t0;
  const fmt = (v: number | null, digits = 2, suffix = ""): string =>
    v === null || !Number.isFinite(v) ? "n/a" : `${v.toFixed(digits)}${suffix}`;
  const fmtDelta = (v: number | null, digits = 2, suffix = ""): string =>
    v === null || !Number.isFinite(v) ? "n/a" : `${v >= 0 ? "+" : ""}${v.toFixed(digits)}${suffix}`;

  const lines: string[] = [
    `BCAS Paired-World Counterfactual Comparison (${baseLoaded.configPath})`,
    `N=${comparison.populationSize.toLocaleString("en-US")}, seed=${comparison.seed}, studyYear=${comparison.studyYear}, elapsed=${elapsedMs.toFixed(1)} ms`,
    "",
  ];
  const rows = [comparison.overall, ...comparison.strata];
  for (const row of rows) {
    lines.push(
      `  ${row.label.padEnd(28)} baseN=${String(row.baseline.count).padStart(6)} candN=${String(row.candidate.count).padStart(6)} | Dem=${fmt(row.baseline.dementiaPct, 2, "%")} -> ${fmt(row.candidate.dementiaPct, 2, "%")} (${fmtDelta(row.deltas.dementiaPct, 2, "pp")}) | CV60=${fmt(row.baseline.vascularRiskBy60Pct, 2, "%")} -> ${fmt(row.candidate.vascularRiskBy60Pct, 2, "%")} (${fmtDelta(row.deltas.vascularRiskBy60Pct, 2, "pp")}) | Mem=${fmtDelta(row.deltas.meanEpisodic, 3)}`,
    );
  }
  if (comparison.scorecardDiff) {
    lines.push("");
    lines.push(`Reality Checks: ${comparison.scorecardDiff.summary}`);
  }

  return {
    exitCode: 0,
    text: `${lines.join("\n")}\n`,
    data: {
      ok: true,
      configPath: baseLoaded.configPath,
      comparison,
      elapsedMs,
    },
  };
}

/** Convenience factory returning default settings for programmatic CLI callers. */
export function createCliDefaultSettings(): SettingsDocument {
  return createDefaultSettings();
}
