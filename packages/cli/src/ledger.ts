/**
 * Append-only Lab Experiment Ledger (`ledger/runs.jsonl`, `ledger/runs/<runId>.json`,
 * `ledger/insights.json`), minimal config patch extraction, Git/plugin provenance stamping,
 * run comparison (`bcas compare`), and insight promotion (`bcas promote-insight`).
 */

import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  createDefaultInsightsDocument,
  createDefaultSettings,
  describeWorldEquations,
  diffScorecards,
  evaluateRealityChecks,
  type InsightsDocument,
  type RealityCheckScorecard,
  runWorld,
  type SettingsDocument,
  type WorldEquationsSummary,
} from "@bcas/core";
import type { CheckCommandOutput, SweepReport } from "./check.ts";
import { CliConfigError, isPlainObject } from "./config.ts";
import type { LoadedWorkspace } from "./workspace.ts";

export interface GitProvenance {
  readonly bcasVersion: string;
  readonly gitSha: string | null;
  readonly gitDirty: boolean | null;
}

export interface SettingsPatch {
  readonly world?: {
    readonly p?: Record<string, unknown>;
    readonly ext?: Record<string, Record<string, unknown>>;
  };
  readonly enroll?: Record<string, unknown>;
  readonly select?: Record<string, unknown>;
  readonly measure?: Record<string, unknown>;
  readonly analysis?: Record<string, unknown>;
  readonly interv?: Record<string, unknown>;
}

export interface LedgerChangedCheckSummary {
  readonly id: string;
  readonly status: string;
  readonly simulated: number | null;
  readonly target: string;
  readonly sampleSize: number;
}

export interface LedgerRunSummary {
  readonly runId: string;
  readonly slug: string;
  readonly timestamp: string;
  readonly bcasVersion: string;
  readonly gitSha: string | null;
  readonly gitDirty: boolean | null;
  readonly pluginHashes: Readonly<Record<string, string>>;
  readonly mode: "fast_draft" | "verified_full";
  readonly verified: boolean;
  readonly seed: number;
  readonly populationN: number;
  readonly hypothesis: string | null;
  readonly configPatch: SettingsPatch;
  readonly passCount: number;
  readonly warnCount: number;
  readonly failCount: number;
  readonly totalCount: number;
  readonly changedChecks: readonly LedgerChangedCheckSummary[];
  readonly lowDenominatorWarnings: CheckCommandOutput["lowDenominatorWarnings"];
  readonly sweepBreakPoint: {
    readonly paramPath: string;
    readonly breakValue: number | null;
    readonly failedIds: readonly string[];
  } | null;
}

export interface LedgerRunArtifact extends LedgerRunSummary {
  readonly scorecard: RealityCheckScorecard;
  readonly sweep: SweepReport | null;
  readonly equations: WorldEquationsSummary;
  readonly customPlugins: CheckCommandOutput["customPlugins"];
}

export const BCAS_TOOL_VERSION = "0.1.0";

function sanitizeSlug(raw: string): string {
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!clean) {
    throw new CliConfigError(`Invalid run slug "${raw}". Use [a-z0-9_-].`, 2);
  }
  return clean;
}

function diffRecordShallow(
  base: Record<string, unknown>,
  cand: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(cand)) {
    const bv = base[key];
    const cv = cand[key];
    if (JSON.stringify(bv) !== JSON.stringify(cv)) {
      out[key] = cv;
    }
  }
  return out;
}

/**
 * Compute minimal override patch relative to the v104 default settings (ignoring `world.p.N`
 * unless explicitly requested, since fast/full draft runs adjust N automatically).
 */
export function computeSettingsPatch(
  baseline: SettingsDocument,
  candidate: SettingsDocument,
  options?: { readonly includeN?: boolean },
): SettingsPatch {
  const pDiff = diffRecordShallow(
    baseline.world.p as unknown as Record<string, unknown>,
    candidate.world.p as unknown as Record<string, unknown>,
  );
  if (!options?.includeN && pDiff.N === candidate.world.p.N) {
    delete pDiff.N;
  }

  const extDiff: Record<string, Record<string, unknown>> = {};
  if (candidate.world.ext) {
    for (const [chainId, params] of Object.entries(candidate.world.ext)) {
      const baseChain = baseline.world.ext?.[chainId] ?? {};
      const d = diffRecordShallow(
        baseChain as Record<string, unknown>,
        params as Record<string, unknown>,
      );
      if (Object.keys(d).length > 0) {
        extDiff[chainId] = d;
      }
    }
  }

  const worldPatch: { p?: Record<string, unknown>; ext?: Record<string, Record<string, unknown>> } =
    {};
  if (Object.keys(pDiff).length > 0) worldPatch.p = pDiff;
  if (Object.keys(extDiff).length > 0) worldPatch.ext = extDiff;

  const enrollDiff = diffRecordShallow(
    baseline.enroll as unknown as Record<string, unknown>,
    candidate.enroll as unknown as Record<string, unknown>,
  );
  const selectDiff = diffRecordShallow(
    baseline.select as unknown as Record<string, unknown>,
    candidate.select as unknown as Record<string, unknown>,
  );
  const measureDiff = diffRecordShallow(
    baseline.measure as unknown as Record<string, unknown>,
    candidate.measure as unknown as Record<string, unknown>,
  );
  const analysisDiff = diffRecordShallow(
    baseline.analysis as unknown as Record<string, unknown>,
    candidate.analysis as unknown as Record<string, unknown>,
  );
  const intervDiff = diffRecordShallow(
    baseline.interv as unknown as Record<string, unknown>,
    candidate.interv as unknown as Record<string, unknown>,
  );

  return {
    ...(Object.keys(worldPatch).length > 0 ? { world: worldPatch } : {}),
    ...(Object.keys(enrollDiff).length > 0 ? { enroll: enrollDiff } : {}),
    ...(Object.keys(selectDiff).length > 0 ? { select: selectDiff } : {}),
    ...(Object.keys(measureDiff).length > 0 ? { measure: measureDiff } : {}),
    ...(Object.keys(analysisDiff).length > 0 ? { analysis: analysisDiff } : {}),
    ...(Object.keys(intervDiff).length > 0 ? { interv: intervDiff } : {}),
  };
}

/** Apply a saved `SettingsPatch` back onto a fresh `SettingsDocument`. */
export function applySettingsPatch(
  base: SettingsDocument,
  patch: SettingsPatch,
  populationN?: number,
): SettingsDocument {
  const next = structuredClone(base);
  if (patch.world?.p) {
    Object.assign(next.world.p, patch.world.p);
  }
  if (patch.world?.ext) {
    next.world.ext = structuredClone(
      patch.world.ext as Record<string, Record<string, number | boolean | string>>,
    );
  }
  if (patch.enroll) Object.assign(next.enroll, patch.enroll);
  if (patch.select) Object.assign(next.select, patch.select);
  if (patch.measure) Object.assign(next.measure, patch.measure);
  if (patch.analysis) Object.assign(next.analysis, patch.analysis);
  if (patch.interv) Object.assign(next.interv, patch.interv);
  if (populationN !== undefined) {
    next.world.p.N = populationN;
  }
  return next;
}

/** Return a clean process env for invoking `git` against an explicit `cwd` (safe inside git hooks). */
export function cleanGitEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = { ...baseEnv };
  for (const key of [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_COMMON_DIR",
    "GIT_PREFIX",
  ]) {
    delete next[key];
  }
  return next;
}

/** Capture Git commit SHA and working tree dirtiness gracefully (null outside git repos). */
export function getGitProvenance(cwd: string = process.cwd()): GitProvenance {
  const env = cleanGitEnv();
  const shaRes = spawnSync("git", ["rev-parse", "--short=12", "HEAD"], {
    cwd,
    env,
    encoding: "utf8",
    timeout: 3_000,
  });
  const gitSha = shaRes.status === 0 ? shaRes.stdout.trim() || null : null;
  let gitDirty: boolean | null = null;
  if (gitSha !== null) {
    const stRes = spawnSync("git", ["status", "--porcelain"], {
      cwd,
      env,
      encoding: "utf8",
      timeout: 3_000,
    });
    if (stRes.status === 0) {
      gitDirty = stRes.stdout.trim().length > 0;
    }
  }
  return {
    bcasVersion: BCAS_TOOL_VERSION,
    gitSha,
    gitDirty,
  };
}

export function resolveLedgerDir(workspace?: LoadedWorkspace): string {
  const root = workspace?.rootDir ?? process.cwd();
  const rel = workspace?.config.ledgerDir ?? "ledger";
  return resolve(root, rel);
}

/** Validate the `--save` + `--fast`/`--draft` verification gate before saving a run. */
export function assertSaveVerificationGate(options: {
  readonly saveSlug?: string | undefined;
  readonly fast?: boolean | undefined;
  readonly populationN?: number | undefined;
  readonly draft?: boolean | undefined;
}): void {
  if (!options.saveSlug) return;
  const isDraftRun =
    Boolean(options.fast) || (options.populationN !== undefined && options.populationN < 100_000);
  if (isDraftRun && !options.draft) {
    throw new CliConfigError(
      `Refusing to save small-N run under "--save ${options.saveSlug}" without "--draft" (small N suffers Monte Carlo tail noise; omit --fast/--N for a verified N=120,000 save, or pass --draft explicitly).`,
      2,
    );
  }
}

export function saveCheckRunToLedger(
  checkOut: CheckCommandOutput,
  options: {
    readonly slug: string;
    readonly hypothesis?: string | undefined;
    readonly workspace?: LoadedWorkspace | undefined;
  },
): {
  readonly runId: string;
  readonly ledgerDir: string;
  readonly runsJsonlPath: string;
  readonly runArtifactPath: string;
  readonly summary: LedgerRunSummary;
  readonly artifact: LedgerRunArtifact;
} {
  const slug = sanitizeSlug(options.slug);
  const ws = options.workspace;
  const ledgerDir = resolveLedgerDir(ws);
  const runsDir = join(ledgerDir, "runs");
  mkdirSync(runsDir, { recursive: true });

  const now = new Date();
  const stamp = now
    .toISOString()
    .replace(/[-:T.Z]/g, "")
    .slice(0, 14);
  const runId = `${stamp}-${slug}`;
  const prov = getGitProvenance(ws?.rootDir ?? process.cwd());

  const configPatch = computeSettingsPatch(createDefaultSettings(), checkOut.settings);
  const equations = describeWorldEquations(checkOut.settings.world, ws?.chainRegistry);
  const changedChecks: LedgerChangedCheckSummary[] = checkOut.scorecard.checks
    .filter((c) => c.status !== "pass" || c.isCustom)
    .map((c) => ({
      id: c.id,
      status: c.status,
      simulated: c.simulated,
      target: c.target,
      sampleSize: c.sampleSize,
    }));

  const summary: LedgerRunSummary = {
    runId,
    slug,
    timestamp: now.toISOString(),
    bcasVersion: prov.bcasVersion,
    gitSha: prov.gitSha,
    gitDirty: prov.gitDirty,
    pluginHashes: ws?.pluginHashes ?? {},
    mode: checkOut.mode,
    verified: checkOut.verified,
    seed: checkOut.seed,
    populationN: checkOut.populationN,
    hypothesis: options.hypothesis ?? null,
    configPatch,
    passCount: checkOut.passCount,
    warnCount: checkOut.warnCount,
    failCount: checkOut.failCount,
    totalCount: checkOut.totalCount,
    changedChecks,
    lowDenominatorWarnings: checkOut.lowDenominatorWarnings,
    sweepBreakPoint: checkOut.sweep
      ? {
          paramPath: checkOut.sweep.paramPath,
          breakValue: checkOut.sweep.firstBreakPointValue,
          failedIds: checkOut.sweep.firstBreakCheckIds,
        }
      : null,
  };

  const artifact: LedgerRunArtifact = {
    ...summary,
    scorecard: checkOut.scorecard,
    sweep: checkOut.sweep,
    equations,
    customPlugins: checkOut.customPlugins,
  };

  const runsJsonlPath = join(ledgerDir, "runs.jsonl");
  const runArtifactPath = join(runsDir, `${runId}.json`);
  appendFileSync(runsJsonlPath, `${JSON.stringify(summary)}\n`, "utf8");
  writeFileSync(runArtifactPath, `${JSON.stringify(artifact, null, 2)}\n`, "utf8");

  return {
    runId,
    ledgerDir,
    runsJsonlPath,
    runArtifactPath,
    summary,
    artifact,
  };
}

export function listLedgerSummaries(ledgerDir: string): LedgerRunSummary[] {
  const runsJsonl = join(ledgerDir, "runs.jsonl");
  if (!existsSync(runsJsonl)) return [];
  const raw = readFileSync(runsJsonl, "utf8");
  const out: LedgerRunSummary[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      out.push(JSON.parse(trimmed) as LedgerRunSummary);
    } catch {
      // Ignore partial lines gracefully
    }
  }
  return out;
}

export function loadLedgerArtifact(ref: string, workspace?: LoadedWorkspace): LedgerRunArtifact {
  const trimmed = ref.trim();
  if (trimmed === "baseline") {
    const def = createDefaultSettings();
    const world = runWorld(def.world);
    const scorecard = evaluateRealityChecks(world, def.measure.ms);
    const equations = describeWorldEquations(def.world);
    const prov = getGitProvenance(workspace?.rootDir ?? process.cwd());
    return {
      runId: "baseline",
      slug: "v104-baseline",
      timestamp: new Date().toISOString(),
      bcasVersion: prov.bcasVersion,
      gitSha: prov.gitSha,
      gitDirty: prov.gitDirty,
      pluginHashes: {},
      mode: "verified_full",
      verified: true,
      seed: scorecard.seed,
      populationN: scorecard.count,
      hypothesis: "Canonical Buckner Lab v104 baseline",
      configPatch: {},
      passCount: scorecard.passCount,
      warnCount: scorecard.checks.filter((c) => c.status === "warn").length,
      failCount: scorecard.checks.filter((c) => c.status === "fail").length,
      totalCount: scorecard.totalCount,
      changedChecks: [],
      lowDenominatorWarnings: [],
      sweepBreakPoint: null,
      scorecard,
      sweep: null,
      equations,
      customPlugins: { chains: [], stages: [], wrappedStages: [], checks: [] },
    };
  }

  const ledgerDir = resolveLedgerDir(workspace);
  const directPath = join(ledgerDir, "runs", `${trimmed}.json`);
  if (existsSync(directPath)) {
    return JSON.parse(readFileSync(directPath, "utf8")) as LedgerRunArtifact;
  }

  const summaries = listLedgerSummaries(ledgerDir);
  for (let i = summaries.length - 1; i >= 0; i--) {
    const entry = summaries[i];
    if (!entry) continue;
    if (entry.runId === trimmed || entry.slug === trimmed) {
      const path = join(ledgerDir, "runs", `${entry.runId}.json`);
      if (existsSync(path)) {
        return JSON.parse(readFileSync(path, "utf8")) as LedgerRunArtifact;
      }
    }
  }

  throw new CliConfigError(
    `Ledger run "${ref}" not found in ${join(ledgerDir, "runs")}. Save a run first with "bcas check --save <slug>".`,
    1,
  );
}

export interface CompareCommandOutput {
  readonly ok: boolean;
  readonly runA: {
    readonly runId: string;
    readonly slug: string;
    readonly mode: string;
    readonly verified: boolean;
    readonly populationN: number;
    readonly passCount: number;
    readonly totalCount: number;
  };
  readonly runB: {
    readonly runId: string;
    readonly slug: string;
    readonly mode: string;
    readonly verified: boolean;
    readonly populationN: number;
    readonly passCount: number;
    readonly totalCount: number;
  };
  readonly diff: ReturnType<typeof diffScorecards>;
}

export function runCompareCommand(options: {
  readonly runA: string;
  readonly runB: string;
  readonly workspace?: LoadedWorkspace | undefined;
}): { readonly exitCode: number; readonly text: string; readonly data: CompareCommandOutput } {
  const a = loadLedgerArtifact(options.runA, options.workspace);
  const b = loadLedgerArtifact(options.runB, options.workspace);
  const diff = diffScorecards(a.scorecard, b.scorecard);

  const lines: string[] = [
    `BCAS Run Comparison: ${a.runId} (${a.mode}, N=${a.populationN}) -> ${b.runId} (${b.mode}, N=${b.populationN})`,
    `Scorecards: ${a.passCount}/${a.totalCount} -> ${b.passCount}/${b.totalCount} | ${diff.summary}`,
    "",
    `${"Check".padEnd(14)} ${"RunA".padStart(10)} ${"RunB".padStart(10)} ${"Delta".padStart(10)}  Transition`,
    `${"-".repeat(14)} ${"-".repeat(10)} ${"-".repeat(10)} ${"-".repeat(10)}  ${"-".repeat(16)}`,
  ];

  for (const item of diff.items) {
    const aStr = item.baselineValue !== null ? item.baselineValue.toFixed(3) : "N/A";
    const bStr = item.candidateValue !== null ? item.candidateValue.toFixed(3) : "N/A";
    const dStr =
      item.delta !== null ? `${item.delta >= 0 ? "+" : ""}${item.delta.toFixed(3)}` : "N/A";
    lines.push(
      `${item.id.padEnd(14)} ${aStr.padStart(10)} ${bStr.padStart(10)} ${dStr.padStart(10)}  ${item.transition}`,
    );
  }

  return {
    exitCode: 0,
    text: `${lines.join("\n")}\n`,
    data: {
      ok: true,
      runA: {
        runId: a.runId,
        slug: a.slug,
        mode: a.mode,
        verified: a.verified,
        populationN: a.populationN,
        passCount: a.passCount,
        totalCount: a.totalCount,
      },
      runB: {
        runId: b.runId,
        slug: b.slug,
        mode: b.mode,
        verified: b.verified,
        populationN: b.populationN,
        passCount: b.passCount,
        totalCount: b.totalCount,
      },
      diff,
    },
  };
}

function formatYyMmDd(date: Date = new Date()): string {
  const yy = String(date.getUTCFullYear()).slice(-2);
  const mm = String(date.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(date.getUTCDate()).padStart(2, "0");
  return `${yy}${mm}${dd}`;
}

export interface PromoteInsightOutput {
  readonly ok: boolean;
  readonly insightsPath: string;
  readonly entryId: string;
  readonly title: string;
  readonly capturedDate: string;
  readonly isPuzzle: boolean;
}

export function runPromoteInsightCommand(options: {
  readonly runRef: string;
  readonly title: string;
  readonly puzzle?: boolean | undefined;
  readonly notes?: string | undefined;
  readonly workspace?: LoadedWorkspace | undefined;
}): { readonly exitCode: number; readonly text: string; readonly data: PromoteInsightOutput } {
  const artifact = loadLedgerArtifact(options.runRef, options.workspace);
  const ledgerDir = resolveLedgerDir(options.workspace);
  mkdirSync(ledgerDir, { recursive: true });
  const insightsPath = join(ledgerDir, "insights.json");

  let doc: InsightsDocument;
  if (existsSync(insightsPath)) {
    const raw = JSON.parse(readFileSync(insightsPath, "utf8")) as unknown;
    if (!isPlainObject(raw) || !Array.isArray(raw.entries)) {
      throw new CliConfigError(`Malformed insights file at ${insightsPath}`, 1);
    }
    doc = raw as unknown as InsightsDocument;
  } else {
    doc = createDefaultInsightsDocument();
  }

  const capturedDate = formatYyMmDd();
  const hasFailures = artifact.failCount > 0;
  const isPuzzle = Boolean(options.puzzle) || hasFailures;
  const cleanTitle =
    isPuzzle && !options.title.startsWith("[PUZZLE]") ? `[PUZZLE] ${options.title}` : options.title;
  const entryId = `lab-${artifact.slug}-${capturedDate}`;

  const summaryLines: string[] = [
    `${capturedDate} Run ${artifact.runId} (${artifact.verified ? "VERIFIED" : "DRAFT"}, N=${artifact.populationN}, seed=${artifact.seed}${artifact.gitSha ? `, git=${artifact.gitSha}` : ""}): ${artifact.passCount}/${artifact.totalCount} checks passing (${artifact.warnCount} warn, ${artifact.failCount} fail).`,
  ];
  if (artifact.hypothesis) {
    summaryLines.push(`Hypothesis: ${artifact.hypothesis}`);
  }
  if (artifact.changedChecks.length > 0) {
    summaryLines.push(
      `Notable checks: ${artifact.changedChecks.map((c) => `${c.id}=${c.simulated?.toFixed(3) ?? "N/A"} [${c.status}]`).join("; ")}.`,
    );
  }
  if (artifact.sweepBreakPoint) {
    summaryLines.push(
      `Sweep ${artifact.sweepBreakPoint.paramPath}: breakPoint=${artifact.sweepBreakPoint.breakValue ?? "none"}${artifact.sweepBreakPoint.failedIds.length ? ` (failed: ${artifact.sweepBreakPoint.failedIds.join(", ")})` : ""}.`,
    );
  }
  if (options.notes) {
    summaryLines.push(options.notes);
  }

  doc.entries.push({
    id: entryId,
    title: cleanTitle,
    capturedDate,
    paragraphs: summaryLines.map((text) => ({ updateDate: null, text })),
  });

  mkdirSync(dirname(insightsPath), { recursive: true });
  writeFileSync(insightsPath, `${JSON.stringify(doc, null, 2)}\n`, "utf8");

  const data: PromoteInsightOutput = {
    ok: true,
    insightsPath,
    entryId,
    title: cleanTitle,
    capturedDate,
    isPuzzle,
  };

  return {
    exitCode: 0,
    text: `Recorded ${isPuzzle ? "Puzzle" : "Insight"} "${cleanTitle}" (${entryId}) in ${insightsPath}\n`,
    data,
  };
}
