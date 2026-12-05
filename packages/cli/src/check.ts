/**
 * Token-lean `bcas check` command: fast/full modes, mandatory Snapshot-Replay parity
 * verification, small-N tail-noise warnings, `--sweep` break-point finder, and
 * `--sensitivity` cross-check trade-off analysis.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import {
  diffScorecards,
  evaluateLife,
  evaluateRealityChecks,
  type ParamDef,
  type RealityCheckScorecard,
  runWorld,
  type ScorecardDiff,
  type SettingsDocument,
  validateWorldConfig,
  WORLD_PARAM_MAP,
  type WorldState,
} from "@bcas/core";
import { CliConfigError, loadDiffBaseline, loadValidatedSettings } from "./config.ts";
import { assertSaveVerificationGate, saveCheckRunToLedger } from "./ledger.ts";
import type { LoadedWorkspace } from "./workspace.ts";

export interface LowDenominatorWarning {
  readonly id: string;
  readonly label: string;
  readonly sampleSize: number;
}

export interface SnapshotReplayParityReport {
  readonly ok: boolean;
  readonly checkedSamples: number;
  readonly mismatch: string | null;
}

export interface SweepStepCheckFrame {
  readonly id: string;
  readonly simulated: number | null;
  readonly status: "pass" | "warn" | "fail";
}

export interface SweepStepResult {
  readonly paramValue: number;
  readonly passCount: number;
  readonly totalCount: number;
  readonly failedIds: readonly string[];
  readonly warnIds: readonly string[];
  /** Compact per-step reality check values for zero-server interactive mockup scrubbers. */
  readonly checks?: readonly SweepStepCheckFrame[] | undefined;
  /** Compact living-population metrics at this sweep step for live KPI scrubbing. */
  readonly metrics?: {
    readonly dementiaPct: number | null;
    readonly vascularBy60Pct: number | null;
    readonly meanEpisodic: number | null;
  };
}

export interface SweepReport {
  readonly paramPath: string;
  readonly min: number;
  readonly max: number;
  readonly steps: number;
  readonly populationN: number;
  readonly firstBreakPointValue: number | null;
  readonly firstBreakCheckIds: readonly string[];
  readonly points: readonly SweepStepResult[];
}

export interface SensitivityPerturbationRow {
  readonly paramPath: string;
  readonly baseValue: number;
  readonly perturbedValue: number;
  readonly targetCheckId: string | null;
  readonly targetDelta: number | null;
  readonly maxAbsDelta: number;
  readonly maxAbsDeltaCheckId: string;
  readonly flippedChecks: readonly string[];
}

export interface CheckCommandOptions {
  readonly configPath?: string | undefined;
  readonly diffPath?: string | undefined;
  readonly writeScorecardPath?: string | undefined;
  readonly maxDelta?: number | undefined;
  readonly strict?: boolean | undefined;
  readonly fast?: boolean | undefined;
  readonly full?: boolean | undefined;
  readonly populationN?: number | undefined;
  readonly compact?: boolean | undefined;
  readonly sweep?: string | undefined;
  readonly sensitivity?: string | boolean | undefined;
  readonly workspace?: LoadedWorkspace | undefined;
  readonly saveSlug?: string | undefined;
  readonly draft?: boolean | undefined;
  readonly hypothesis?: string | undefined;
}

export interface CheckCommandOutput {
  readonly ok: boolean;
  readonly mode: "fast_draft" | "verified_full";
  readonly verified: boolean;
  readonly configPath: string;
  readonly populationN: number;
  readonly seed: number;
  readonly worldMs: number;
  readonly checksMs: number;
  readonly totalMs: number;
  readonly passCount: number;
  readonly warnCount: number;
  readonly failCount: number;
  readonly totalCount: number;
  readonly strict: boolean;
  readonly parity: SnapshotReplayParityReport;
  readonly lowDenominatorWarnings: readonly LowDenominatorWarning[];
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
  readonly sweep: SweepReport | null;
  readonly sensitivity: readonly SensitivityPerturbationRow[] | null;
  readonly customPlugins: {
    readonly chains: readonly string[];
    readonly stages: readonly string[];
    readonly wrappedStages: readonly string[];
    readonly checks: readonly string[];
  };
  readonly settings: SettingsDocument;
  readonly savedRun?:
    | {
        readonly runId: string;
        readonly runsJsonlPath: string;
        readonly runArtifactPath: string;
      }
    | undefined;
}

function valuesMatch(a: number | undefined, b: number | undefined): boolean {
  if (a === undefined || b === undefined) return false;
  if (Number.isNaN(a) && Number.isNaN(b)) return true;
  return a === b;
}

/** Verify `runWorld` snapshot matches `evaluateLife` bit-for-bit across sampled living individuals. */
export function verifySnapshotReplayParity(
  world: WorldState,
  sampleLimit = 25,
): SnapshotReplayParityReport {
  const snap = world.snapshot;
  const step = Math.max(1, Math.floor(world.count / Math.max(1, sampleLimit * 4)));
  const extraIds = Object.keys(snap.extraChannels);
  let checked = 0;

  for (let i = 0; i < world.count && checked < sampleLimit; i += step) {
    if (snap.aliveAtStudyYear[i] !== 1) continue;
    const age = snap.ageAtStudyYear[i] ?? -1;
    if (age < 18) continue;
    checked++;
    const traj = evaluateLife(world, i, [age]);
    if (!valuesMatch(traj.episodic[0], snap.episodic[i])) {
      return {
        ok: false,
        checkedSamples: checked,
        mismatch: `personId=${i} age=${age} episodic replay=${traj.episodic[0]} !== snapshot=${snap.episodic[i]}`,
      };
    }
    if (!valuesMatch(traj.hippocampusMl[0], snap.hippocampusMl[i])) {
      return {
        ok: false,
        checkedSamples: checked,
        mismatch: `personId=${i} age=${age} hippocampusMl replay=${traj.hippocampusMl[0]} !== snapshot=${snap.hippocampusMl[i]}`,
      };
    }
    if (!valuesMatch(traj.amyloidCl[0], snap.amyloidCl[i])) {
      return {
        ok: false,
        checkedSamples: checked,
        mismatch: `personId=${i} age=${age} amyloidCl replay=${traj.amyloidCl[0]} !== snapshot=${snap.amyloidCl[i]}`,
      };
    }
    if (!valuesMatch(traj.tauSuvr[0], snap.tauSuvr[i])) {
      return {
        ok: false,
        checkedSamples: checked,
        mismatch: `personId=${i} age=${age} tauSuvr replay=${traj.tauSuvr[0]} !== snapshot=${snap.tauSuvr[i]}`,
      };
    }
    for (const chId of extraIds) {
      if (!valuesMatch(traj.extraChannels[chId]?.[0], snap.extraChannels[chId]?.[i])) {
        return {
          ok: false,
          checkedSamples: checked,
          mismatch: `personId=${i} age=${age} extraChannel "${chId}" replay=${traj.extraChannels[chId]?.[0]} !== snapshot=${snap.extraChannels[chId]?.[i]}`,
        };
      }
    }
  }

  return {
    ok: true,
    checkedSamples: checked,
    mismatch: null,
  };
}

interface ResolvedParamTarget {
  readonly path: string;
  readonly getValue: (settings: SettingsDocument) => number;
  readonly setValue: (settings: SettingsDocument, value: number) => void;
  readonly def?: ParamDef | undefined;
}

function resolveNumericParamTarget(
  rawSpec: string,
  workspace?: LoadedWorkspace,
): ResolvedParamTarget {
  const trimmed = rawSpec.trim();
  if (trimmed.startsWith("ext.")) {
    const parts = trimmed.split(".");
    if (parts.length !== 3 || !parts[1] || !parts[2]) {
      throw new CliConfigError(
        `Invalid custom chain parameter path "${rawSpec}". Expected "ext.<chainId>.<paramKey>".`,
        2,
      );
    }
    const chainId = parts[1];
    const key = parts[2];
    const plugin = workspace?.chainRegistry.get(chainId);
    if (!plugin) {
      throw new CliConfigError(`Unknown causal chain "${chainId}" in "${rawSpec}".`, 2);
    }
    const def = plugin.paramsSchema.find((d) => d.key === key);
    if (def?.type !== "number") {
      throw new CliConfigError(
        `Parameter "${key}" on chain "${chainId}" is not a numeric ParamDef.`,
        2,
      );
    }
    return {
      path: `ext.${chainId}.${key}`,
      def,
      getValue(settings) {
        const val = settings.world.ext?.[chainId]?.[key];
        return typeof val === "number" ? val : Number(def.default);
      },
      setValue(settings, value) {
        const prevExt = settings.world.ext ?? {};
        const prevChain = prevExt[chainId] ?? {};
        settings.world.ext = {
          ...prevExt,
          [chainId]: {
            ...prevChain,
            [key]: value,
          },
        };
      },
    };
  }

  const key = trimmed.startsWith("p.") ? trimmed.slice(2) : trimmed;
  const def = WORLD_PARAM_MAP.get(key);
  if (def?.type !== "number") {
    throw new CliConfigError(
      `Unknown or non-numeric WorldParams key "${rawSpec}". Use "p.<key>" or "ext.<chainId>.<key>".`,
      2,
    );
  }
  return {
    path: `p.${key}`,
    def,
    getValue(settings) {
      return (settings.world.p as unknown as Record<string, number>)[key] ?? Number(def.default);
    },
    setValue(settings, value) {
      (settings.world.p as unknown as Record<string, number>)[key] = value;
    },
  };
}

function parseSweepSpec(raw: string): {
  readonly paramPath: string;
  readonly min: number;
  readonly max: number;
  readonly steps: number;
} {
  const eqIdx = raw.indexOf("=");
  if (eqIdx <= 0) {
    throw new CliConfigError(
      `Invalid --sweep format "${raw}". Expected "<param>=<min>:<max>[:steps]".`,
      2,
    );
  }
  const paramPath = raw.slice(0, eqIdx).trim();
  const rangeParts = raw.slice(eqIdx + 1).split(":");
  if (rangeParts.length < 2 || rangeParts.length > 3) {
    throw new CliConfigError(
      `Invalid --sweep range "${raw.slice(eqIdx + 1)}". Expected "<min>:<max>[:steps]".`,
      2,
    );
  }
  const min = Number(rangeParts[0]);
  const max = Number(rangeParts[1]);
  const steps = rangeParts[2] !== undefined ? Number(rangeParts[2]) : 5;
  if (!Number.isFinite(min) || !Number.isFinite(max) || !Number.isInteger(steps) || steps < 2) {
    throw new CliConfigError(
      `Invalid numeric values in --sweep "${raw}" (steps must be integer >= 2).`,
      2,
    );
  }
  return { paramPath, min, max, steps };
}

function runParameterSweep(
  baseSettings: SettingsDocument,
  sweepExpr: string,
  workspace?: LoadedWorkspace,
): SweepReport {
  const spec = parseSweepSpec(sweepExpr);
  const target = resolveNumericParamTarget(spec.paramPath, workspace);
  const points: SweepStepResult[] = [];
  let firstBreakPointValue: number | null = null;
  let firstBreakCheckIds: string[] = [];

  for (let s = 0; s < spec.steps; s++) {
    const frac = s / (spec.steps - 1);
    const val = spec.min + (spec.max - spec.min) * frac;
    const clone = structuredClone(baseSettings);
    target.setValue(clone, val);

    const validation = validateWorldConfig(clone.world, workspace?.chainRegistry);
    if (!validation.valid) {
      throw new CliConfigError(
        `Sweep value ${target.path}=${val} failed validation: ${validation.issues[0]?.message ?? ""}`,
        1,
        validation.issues,
      );
    }

    const world = runWorld(clone.world, clone.world.cohort, clone.world.mortality, {
      ...(workspace ? { chainRegistry: workspace.chainRegistry } : {}),
    });
    const sc = evaluateRealityChecks(world, clone.measure.ms, {
      ...(workspace ? { registry: workspace.realityCheckRegistry } : {}),
    });
    const failedIds = sc.checks.filter((c) => c.status === "fail").map((c) => c.id);
    const warnIds = sc.checks.filter((c) => c.status === "warn").map((c) => c.id);

    if (firstBreakPointValue === null && failedIds.length > 0) {
      firstBreakPointValue = val;
      firstBreakCheckIds = failedIds;
    }

    let alive = 0;
    let dem = 0;
    let memSum = 0;
    let memCnt = 0;
    let alive60 = 0;
    let cv60 = 0;
    for (let i = 0; i < world.count; i++) {
      const dAge = world.population.deathAge[i] ?? Number.NaN;
      if (Number.isFinite(dAge) && dAge > 60) {
        alive60++;
        const cvOn = world.population.cvRiskOnsetAge[i] ?? Number.NaN;
        if (Number.isFinite(cvOn) && cvOn <= 60) cv60++;
      }
      if (world.snapshot.aliveAtStudyYear[i] === 1) {
        alive++;
        if (world.snapshot.dementiaFlag[i] === 1) dem++;
        const m = world.snapshot.episodic[i] ?? Number.NaN;
        if (Number.isFinite(m)) {
          memSum += m;
          memCnt++;
        }
      }
    }

    points.push({
      paramValue: Number(val.toFixed(6)),
      passCount: sc.passCount,
      totalCount: sc.totalCount,
      failedIds,
      warnIds,
      checks: sc.checks.map((c) => ({
        id: c.id,
        simulated:
          c.simulated !== null && Number.isFinite(c.simulated)
            ? Number(c.simulated.toFixed(c.unit === "r" ? 3 : 2))
            : null,
        status: c.status,
      })),
      metrics: {
        dementiaPct: alive > 0 ? Number(((100 * dem) / alive).toFixed(2)) : null,
        vascularBy60Pct: alive60 > 0 ? Number(((100 * cv60) / alive60).toFixed(2)) : null,
        meanEpisodic: memCnt > 0 ? Number((memSum / memCnt).toFixed(3)) : null,
      },
    });
  }

  return {
    paramPath: target.path,
    min: spec.min,
    max: spec.max,
    steps: spec.steps,
    populationN: baseSettings.world.p.N,
    firstBreakPointValue,
    firstBreakCheckIds,
    points,
  };
}

function runSensitivity(
  baseSettings: SettingsDocument,
  baseScorecard: RealityCheckScorecard,
  targetCheckId: string | null,
  workspace?: LoadedWorkspace,
): SensitivityPerturbationRow[] {
  const candidateTargets: ResolvedParamTarget[] = [];
  if (workspace) {
    for (const chain of workspace.chainRegistry.list()) {
      if (!chain.isCustom) continue;
      for (const def of chain.paramsSchema) {
        if (def.type === "number") {
          candidateTargets.push(resolveNumericParamTarget(`ext.${chain.id}.${def.key}`, workspace));
        }
      }
    }
  }
  const coreKeys = ["mort70", "amyK", "tauK", "lateHipp", "mem70", "resFallDbl"];
  for (const k of coreKeys) {
    candidateTargets.push(resolveNumericParamTarget(`p.${k}`, workspace));
  }

  const sensSettings = structuredClone(baseSettings);
  sensSettings.world.p.N = Math.min(baseSettings.world.p.N, 5_000);
  const refWorld = runWorld(
    sensSettings.world,
    sensSettings.world.cohort,
    sensSettings.world.mortality,
    workspace ? { chainRegistry: workspace.chainRegistry } : undefined,
  );
  const refScorecard =
    sensSettings.world.p.N === baseSettings.world.p.N
      ? baseScorecard
      : evaluateRealityChecks(
          refWorld,
          sensSettings.measure.ms,
          workspace ? { registry: workspace.realityCheckRegistry } : undefined,
        );

  const rows: SensitivityPerturbationRow[] = [];
  for (const target of candidateTargets.slice(0, 8)) {
    const baseVal = target.getValue(sensSettings);
    const step = baseVal !== 0 ? baseVal * 1.1 : (target.def?.step ?? 0.05);
    const minB = target.def?.min ?? Number.NEGATIVE_INFINITY;
    const maxB = target.def?.max ?? Number.POSITIVE_INFINITY;
    const perturbedVal = Math.min(
      maxB,
      Math.max(minB, target.def?.integer ? Math.round(step) : step),
    );
    if (Math.abs(perturbedVal - baseVal) < 1e-12) continue;

    const clone = structuredClone(sensSettings);
    target.setValue(clone, perturbedVal);
    if (!validateWorldConfig(clone.world, workspace?.chainRegistry).valid) continue;

    const w = runWorld(
      clone.world,
      clone.world.cohort,
      clone.world.mortality,
      workspace ? { chainRegistry: workspace.chainRegistry } : undefined,
    );
    const sc = evaluateRealityChecks(
      w,
      clone.measure.ms,
      workspace ? { registry: workspace.realityCheckRegistry } : undefined,
    );

    let maxAbsDelta = 0;
    let maxAbsDeltaCheckId = sc.checks[0]?.id ?? "";
    const flipped: string[] = [];
    for (const c of sc.checks) {
      const refC = refScorecard.byId[c.id];
      if (!refC) continue;
      if (refC.inRange !== c.inRange) {
        flipped.push(`${c.id}(${refC.inRange ? "PASS->FAIL" : "FAIL->PASS"})`);
      }
      if (refC.simulated !== null && c.simulated !== null) {
        const d = Math.abs(c.simulated - refC.simulated);
        if (d > maxAbsDelta) {
          maxAbsDelta = d;
          maxAbsDeltaCheckId = c.id;
        }
      }
    }

    const targetRef = targetCheckId ? refScorecard.byId[targetCheckId] : undefined;
    const targetCand = targetCheckId ? sc.byId[targetCheckId] : undefined;
    const targetDelta =
      targetRef?.simulated !== null &&
      targetRef?.simulated !== undefined &&
      targetCand?.simulated !== null &&
      targetCand?.simulated !== undefined
        ? targetCand.simulated - targetRef.simulated
        : null;

    rows.push({
      paramPath: target.path,
      baseValue: baseVal,
      perturbedValue: perturbedVal,
      targetCheckId,
      targetDelta,
      maxAbsDelta,
      maxAbsDeltaCheckId,
      flippedChecks: flipped,
    });
  }

  return rows;
}

/**
 * Execute `bcas check` against optional config, workspace plugins, fast/full mode,
 * replay parity gate, `--sweep`, and `--sensitivity`.
 */
export function runCheckCommand(options: CheckCommandOptions = {}): {
  readonly exitCode: number;
  readonly text: string;
  readonly data: CheckCommandOutput;
} {
  assertSaveVerificationGate({
    saveSlug: options.saveSlug,
    fast: options.fast,
    populationN: options.populationN,
    draft: options.draft,
  });

  const ws = options.workspace;
  const loaded = loadValidatedSettings(options.configPath, {
    ...(ws ? { chainRegistry: ws.chainRegistry, stageRegistry: ws.stageRegistry } : {}),
  });
  const settings = structuredClone(loaded.settings);

  // Determine N & verification mode
  let resolvedN = settings.world.p.N;
  let mode: "fast_draft" | "verified_full" = resolvedN >= 100_000 ? "verified_full" : "fast_draft";
  if (options.populationN !== undefined) {
    if (
      !Number.isInteger(options.populationN) ||
      options.populationN < 1 ||
      options.populationN > 1_000_000
    ) {
      throw new CliConfigError(
        `Invalid --N value "${options.populationN}": must be an integer in [1, 1000000].`,
        2,
      );
    }
    resolvedN = options.populationN;
    mode = resolvedN >= 100_000 ? "verified_full" : "fast_draft";
  } else if (options.full || (options.saveSlug && !options.fast)) {
    resolvedN = 120_000;
    mode = "verified_full";
  } else if (options.fast || ws?.config.defaultMode === "fast") {
    resolvedN = 10_000;
    mode = "fast_draft";
  }
  settings.world.p.N = resolvedN;
  const verified = mode === "verified_full";

  const t0 = performance.now();
  const world = runWorld(
    settings.world,
    settings.world.cohort,
    settings.world.mortality,
    ws ? { chainRegistry: ws.chainRegistry } : undefined,
  );
  const worldMs = performance.now() - t0;

  const scorecard = evaluateRealityChecks(
    world,
    settings.measure.ms,
    ws ? { registry: ws.realityCheckRegistry } : undefined,
  );
  const totalMs = worldMs + scorecard.elapsedMs;

  const parity = verifySnapshotReplayParity(world, 25);
  const lowDenominatorWarnings: LowDenominatorWarning[] = scorecard.checks
    .filter((c) => c.sampleSize < 200)
    .map((c) => ({ id: c.id, label: c.label, sampleSize: c.sampleSize }));

  if (options.writeScorecardPath) {
    const outPath = resolve(options.writeScorecardPath);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(scorecard, null, 2)}\n`, "utf8");
  }

  let diffResult: CheckCommandOutput["diff"] = null;
  if (options.diffPath) {
    const base = loadDiffBaseline(options.diffPath);
    const diffOpts = options.maxDelta !== undefined ? { maxDelta: options.maxDelta } : undefined;
    const rawDiff = diffScorecards(base.scorecard, scorecard, diffOpts);
    diffResult = {
      ...rawDiff,
      sourcePath: base.sourcePath,
      sourceKind: base.sourceKind,
      maxDelta: options.maxDelta ?? null,
    };
  }

  const sweep = options.sweep ? runParameterSweep(settings, options.sweep, ws) : null;
  const sensitivity =
    options.sensitivity !== undefined && options.sensitivity !== false
      ? runSensitivity(
          settings,
          scorecard,
          typeof options.sensitivity === "string" ? options.sensitivity : null,
          ws,
        )
      : null;

  const unexpectedFailures = scorecard.checks.filter((c) => c.status === "fail");
  const knownPuzzleWarnings = scorecard.checks.filter((c) => c.status === "warn");
  const strictMode = Boolean(options.strict);
  const strictWarnFail = strictMode && knownPuzzleWarnings.length > 0;
  const hasDiffRegression = Boolean(diffResult?.hasRegressions);
  const ok = parity.ok && unexpectedFailures.length === 0 && !strictWarnFail && !hasDiffRegression;

  const compact = options.compact ?? true;
  const lines: string[] = [];
  const modeBanner = verified
    ? `VERIFIED (N=${resolvedN.toLocaleString("en-US")})`
    : `DRAFT (N=${resolvedN.toLocaleString("en-US")} — directionality only; run --full to verify)`;

  lines.push(`BCAS Check [${modeBanner}] (${loaded.configPath})`);
  lines.push(
    `Scorecard: ${scorecard.passCount}/${scorecard.totalCount} PASS, ${knownPuzzleWarnings.length} WARN, ${unexpectedFailures.length} FAIL | Parity: ${parity.ok ? `PASS (${parity.checkedSamples}/${parity.checkedSamples} bit-identical)` : `FAIL (${parity.mismatch})`} | elapsed=${totalMs.toFixed(1)} ms`,
  );

  if (
    ws &&
    (ws.customChainIds.length ||
      ws.customStageIds.length ||
      ws.wrappedStageIds.length ||
      ws.customCheckIds.length)
  ) {
    lines.push(
      `Plugins: chains=[${ws.customChainIds.join(",") || "none"}] stages=[${ws.customStageIds.join(",") || "none"}] wrapped=[${ws.wrappedStageIds.join(",") || "none"}] checks=[${ws.customCheckIds.join(",") || "none"}]`,
    );
  }

  if (lowDenominatorWarnings.length > 0) {
    lines.push(
      `Low-denominator tail-noise warning (N<200): ${lowDenominatorWarnings.map((w) => `${w.id}(N=${w.sampleSize})`).join(", ")}`,
    );
  }

  if (!compact || unexpectedFailures.length > 0 || knownPuzzleWarnings.length > 0) {
    const shownChecks = compact
      ? scorecard.checks.filter((c) => c.status !== "pass" || c.isCustom)
      : scorecard.checks;
    for (const c of shownChecks) {
      const simStr =
        c.simulated !== null && Number.isFinite(c.simulated)
          ? c.simulated.toFixed(c.unit === "r" ? 3 : 2)
          : "N/A";
      lines.push(
        `  ${c.id.padEnd(12)} ${simStr.padStart(8)} ${c.status.toUpperCase().padEnd(5)} target=[${c.target}] N=${c.sampleSize}`,
      );
    }
  }

  if (diffResult) {
    lines.push(`Diff (${diffResult.sourcePath}): ${diffResult.summary}`);
  }

  if (sweep) {
    lines.push(
      `Sweep ${sweep.paramPath} [${sweep.min}..${sweep.max}] (${sweep.steps} steps): breakPoint=${sweep.firstBreakPointValue !== null ? `${sweep.firstBreakPointValue} (${sweep.firstBreakCheckIds.join(",")})` : "none (all steps pass)"}`,
    );
    for (const pt of sweep.points) {
      lines.push(
        `  val=${pt.paramValue} -> ${pt.passCount}/${pt.totalCount} PASS${pt.failedIds.length ? ` FAIL=[${pt.failedIds.join(",")}]` : ""}`,
      );
    }
  }

  if (sensitivity) {
    lines.push("Sensitivity (+10% perturbation cross-check trade-offs):");
    for (const row of sensitivity) {
      const tPart =
        row.targetCheckId && row.targetDelta !== null
          ? ` ${row.targetCheckId}_delta=${row.targetDelta >= 0 ? "+" : ""}${row.targetDelta.toFixed(4)}`
          : "";
      lines.push(
        `  ${row.paramPath}: ${row.baseValue} -> ${row.perturbedValue} | maxShift=${row.maxAbsDelta.toFixed(4)} (${row.maxAbsDeltaCheckId})${tPart}${row.flippedChecks.length ? ` FLIPS=[${row.flippedChecks.join(", ")}]` : ""}`,
      );
    }
  }

  const data: CheckCommandOutput = {
    ok,
    mode,
    verified,
    configPath: loaded.configPath,
    populationN: resolvedN,
    seed: scorecard.seed,
    worldMs,
    checksMs: scorecard.elapsedMs,
    totalMs,
    passCount: scorecard.passCount,
    warnCount: knownPuzzleWarnings.length,
    failCount: unexpectedFailures.length,
    totalCount: scorecard.totalCount,
    strict: strictMode,
    parity,
    lowDenominatorWarnings,
    unexpectedFailures: unexpectedFailures.map((c) => c.id),
    knownPuzzleWarnings: knownPuzzleWarnings.map((c) => c.id),
    scorecard,
    diff: diffResult,
    sweep,
    sensitivity,
    customPlugins: {
      chains: ws?.customChainIds ?? [],
      stages: ws?.customStageIds ?? [],
      wrappedStages: ws?.wrappedStageIds ?? [],
      checks: ws?.customCheckIds ?? [],
    },
    settings,
  };

  let finalData = data;
  if (options.saveSlug) {
    const saved = saveCheckRunToLedger(data, {
      slug: options.saveSlug,
      hypothesis: options.hypothesis,
      workspace: ws,
    });
    finalData = {
      ...data,
      savedRun: {
        runId: saved.runId,
        runsJsonlPath: saved.runsJsonlPath,
        runArtifactPath: saved.runArtifactPath,
      },
    };
    lines.push(`Saved ledger run: ${saved.runId} -> ${saved.runArtifactPath}`);
  }

  return {
    exitCode: ok ? 0 : 1,
    text: `${lines.join("\n")}\n`,
    data: finalData,
  };
}
