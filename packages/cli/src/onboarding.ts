/**
 * Scientist-friendly turnkey onboarding workflows (`bcas experiment`, `bcas start`,
 * human-friendly `--set key=value` parameter overrides, and cross-platform `--open`).
 * Strictly zero external dependencies.
 */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import {
  createDefaultSettings,
  type SettingsDocument,
  WORLD_PARAM_DEFS,
  WORLD_PARAM_MAP,
  type WorldParams,
  type WorldStratumPreset,
} from "@bcas/core";
import { type CheckCommandOutput, runCheckCommand } from "./check.ts";
import type { CommandOutcome } from "./commands.ts";
import { CliConfigError } from "./config.ts";
import {
  type RunningWorkspaceDevServer,
  resolveWebDistDir,
  startWorkspaceDevServer,
} from "./dev-server.ts";
import { type MockupCommandOutput, runMockupCommand } from "./mockup.ts";
import { type LoadedWorkspace, loadWorkspace, runInitWorkspace } from "./workspace.ts";

export interface ExperimentCommandOptions {
  readonly hypothesis: string;
  readonly sets?: readonly string[] | undefined;
  readonly slug?: string | undefined;
  readonly full?: boolean | undefined;
  readonly populationN?: number | undefined;
  readonly sweep?: string | undefined;
  readonly sensitivity?: string | boolean | undefined;
  readonly strataPreset?: WorldStratumPreset | undefined;
  readonly falsifiablePrediction?: string | undefined;
  readonly outDir?: string | undefined;
  readonly open?: boolean | undefined;
  readonly workspace?: LoadedWorkspace | undefined;
}

export interface ExperimentCommandOutput {
  readonly ok: boolean;
  readonly slug: string;
  readonly hypothesis: string;
  readonly verified: boolean;
  readonly populationN: number;
  readonly appliedOverrides: readonly string[];
  readonly passCount: number;
  readonly warnCount: number;
  readonly failCount: number;
  readonly totalCount: number;
  readonly htmlPath: string;
  readonly openedInBrowser: boolean;
  readonly check: CheckCommandOutput;
  readonly mockup: MockupCommandOutput;
}

export interface StartCommandOptions {
  readonly dir?: string | undefined;
  readonly name?: string | undefined;
  readonly port?: number | undefined;
  readonly webDistDir?: string | undefined;
  readonly open?: boolean | undefined;
  readonly dryRun?: boolean | undefined;
}

export interface StartDryRunOutput {
  readonly ok: boolean;
  readonly workspaceDir: string;
  readonly initializedNow: boolean;
  readonly createdFiles: readonly string[];
  readonly webDistDir: string;
  readonly url: string;
  readonly wouldOpenBrowser: boolean;
}

/**
 * Open a local URL or HTML file in the user's default browser using native OS launchers.
 * Automatically skips when `CI` or `BCAS_NO_OPEN` is set so tests/CI never spawn browser windows.
 */
export function openInBrowser(target: string): boolean {
  if (process.env.CI || process.env.BCAS_NO_OPEN === "1" || process.env.NODE_ENV === "test") {
    return false;
  }
  try {
    let cmd: string;
    let args: string[];
    if (process.platform === "darwin") {
      cmd = "open";
      args = [target];
    } else if (process.platform === "win32") {
      cmd = "cmd";
      args = ["/c", "start", "", target];
    } else {
      cmd = "xdg-open";
      args = [target];
    }
    const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
    child.unref();
    return true;
  } catch {
    return false;
  }
}

/** Convert a plain-English hypothesis title into a clean URL/filesystem slug. */
export function slugifyHypothesis(text: string): string {
  const cleaned = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/, "");
  return cleaned.length > 0 ? cleaned : "experiment";
}

function coerceParamScalar(
  raw: string,
  expectedType?: "number" | "boolean" | "select",
): number | boolean | string {
  const trimmed = raw.trim();
  if (expectedType === "boolean") {
    if (trimmed === "true" || trimmed === "1" || trimmed === "on" || trimmed === "yes") return true;
    if (trimmed === "false" || trimmed === "0" || trimmed === "off" || trimmed === "no")
      return false;
    throw new CliConfigError(`Expected boolean (true/false), got "${raw}".`, 2);
  }
  if (expectedType === "number") {
    const n = Number(trimmed);
    if (!Number.isFinite(n)) {
      throw new CliConfigError(`Expected finite number, got "${raw}".`, 2);
    }
    return n;
  }
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  if (trimmed !== "" && Number.isFinite(Number(trimmed))) return Number(trimmed);
  return trimmed;
}

function suggestCloseWorldKeys(rawKey: string): string[] {
  const needle = rawKey.toLowerCase();
  const scored = WORLD_PARAM_DEFS.map((d) => {
    const k = d.key.toLowerCase();
    const lbl = d.label.toLowerCase();
    let score = 0;
    if (k === needle) score = 100;
    else if (k.startsWith(needle) || needle.startsWith(k)) score = 60;
    else if (k.includes(needle) || needle.includes(k)) score = 40;
    else if (lbl.includes(needle)) score = 20;
    return { key: d.key, score };
  })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
  return scored.slice(0, 5).map((s) => s.key);
}

/**
 * Parse repeatable human-friendly `--set key=value` overrides into a validated `SettingsDocument`.
 * Supports core parameters (`ad=false`, `p.e4HR=4.0`), custom workspace chain parameters
 * (`ext.<chainId>.<param>=val`), and automatic `ad`/`adx` mutual exclusivity.
 */
export function applySetOverrides(
  baseSettings: SettingsDocument,
  assignments: readonly string[],
  workspace?: LoadedWorkspace,
): { readonly settings: SettingsDocument; readonly applied: readonly string[] } {
  const settings = structuredClone(baseSettings);
  const applied: string[] = [];

  for (const rawItem of assignments) {
    const eqIdx = rawItem.indexOf("=");
    if (eqIdx <= 0 || eqIdx === rawItem.length - 1) {
      throw new CliConfigError(
        `Invalid --set "${rawItem}". Expected "key=value" (e.g., --set ad=false or --set e4HR=4.0).`,
        2,
      );
    }
    const rawKey = rawItem.slice(0, eqIdx).trim();
    const rawVal = rawItem.slice(eqIdx + 1).trim();

    // Custom workspace chain override: ext.<chainId>.<paramKey>=value
    if (rawKey.startsWith("ext.")) {
      const parts = rawKey.split(".");
      if (parts.length !== 3 || !parts[1] || !parts[2]) {
        throw new CliConfigError(
          `Invalid custom chain override "${rawKey}". Expected "ext.<chainId>.<paramKey>=<value>".`,
          2,
        );
      }
      const chainId = parts[1];
      const paramKey = parts[2];
      const chain = workspace?.chainRegistry.get(chainId);
      const def = chain?.paramsSchema.find((d) => d.key === paramKey);
      const coerced = coerceParamScalar(rawVal, def?.type);
      const nextBag = { ...(settings.world.ext?.[chainId] ?? {}), [paramKey]: coerced };
      settings.world.ext = { ...(settings.world.ext ?? {}), [chainId]: nextBag };
      applied.push(`ext.${chainId}.${paramKey}=${String(coerced)}`);
      continue;
    }

    // Core world parameter override: `<key>=val` or `p.<key>=val` or `world.p.<key>=val`
    const normalizedKey = rawKey.replace(/^(?:world\.)?p\./, "");
    const def = WORLD_PARAM_MAP.get(normalizedKey);
    if (!def) {
      const suggestions = suggestCloseWorldKeys(normalizedKey);
      const hint =
        suggestions.length > 0
          ? ` Did you mean: ${suggestions.join(", ")}?`
          : ' Run "npx bcas inspect params" to list available parameters.';
      throw new CliConfigError(`Unknown parameter "${rawKey}" in --set.${hint}`, 2);
    }

    const coerced = coerceParamScalar(rawVal, def.type);
    const pRecord = settings.world.p as unknown as Record<string, number | boolean | string>;
    pRecord[normalizedKey as keyof WorldParams] = coerced;
    applied.push(`${normalizedKey}=${String(coerced)}`);

    // Preserve ad / adx mutual exclusivity automatically for scientists
    if (normalizedKey === "adx" && coerced === true && settings.world.p.ad) {
      settings.world.p.ad = false;
      applied.push("ad=false (auto-disabled for adx=true)");
    } else if (normalizedKey === "ad" && coerced === true && settings.world.p.adx) {
      settings.world.p.adx = false;
      applied.push("adx=false (auto-disabled for ad=true)");
    }
  }

  return { settings, applied };
}

/**
 * Turnkey 1-command Hypothesis-to-Evidence workflow (`bcas experiment "<hypothesis>" --set ...`).
 * Applies parameter overrides, runs verification + optional sweep, saves to the lab ledger,
 * renders the interactive HTML/SVG Science Mockup card, and optionally opens it in the browser.
 */
export function runExperimentCommand(
  options: ExperimentCommandOptions,
): CommandOutcome<ExperimentCommandOutput> {
  const hypothesis = options.hypothesis.trim();
  if (!hypothesis) {
    throw new CliConfigError("Experiment hypothesis text cannot be empty.", 2);
  }

  const ws = options.workspace;
  const slug = options.slug?.trim() || slugifyHypothesis(hypothesis);
  const full = Boolean(options.full);
  const populationN = options.populationN ?? (full ? 120_000 : 10_000);
  const isDraft = !full && populationN < 100_000;

  const { settings, applied } = applySetOverrides(createDefaultSettings(), options.sets ?? [], ws);
  settings.world.p.N = populationN;

  // Write temporary validated config file for runCheckCommand so ledger computes exact minimal configPatch
  const scratchDir = join(tmpdir(), "bcas-experiment-configs");
  mkdirSync(scratchDir, { recursive: true });
  const tempCfgPath = join(scratchDir, `${slug}-${Date.now()}.json`);
  writeFileSync(tempCfgPath, JSON.stringify(settings), "utf8");

  const checkOutcome = runCheckCommand({
    workspace: ws,
    configPath: tempCfgPath,
    fast: !full && options.populationN === undefined,
    full,
    populationN,
    compact: true,
    sweep: options.sweep,
    sensitivity: options.sensitivity,
    saveSlug: slug,
    draft: isDraft,
    hypothesis,
  });

  const mockupOutcome = runMockupCommand({
    runRef: slug,
    outDir: options.outDir,
    strataPreset: options.strataPreset,
    falsifiablePrediction: options.falsifiablePrediction,
    workspace: ws,
  });

  const openedInBrowser = options.open ? openInBrowser(mockupOutcome.data.htmlPath) : false;

  const chk = checkOutcome.data;
  const lines: string[] = [
    `BCAS Experiment Complete: "${hypothesis}"`,
    `Mode      : ${chk.mode === "verified_full" ? "VERIFIED FULL (N=120,000)" : `FAST DRAFT (N=${chk.populationN.toLocaleString("en-US")})`} | Slug: ${slug}`,
    `Overrides : ${applied.length > 0 ? applied.join(", ") : "(baseline defaults + workspace plugins)"}`,
    `Scorecard : ${chk.passCount}/${chk.totalCount} PASS (${chk.warnCount} WARN, ${chk.failCount} FAIL) | Parity: ${chk.parity.ok ? "OK" : "FAILED"}`,
    `Mockup    : ${mockupOutcome.data.htmlPath}${openedInBrowser ? " (opened in browser)" : ""}`,
  ];
  if (isDraft) {
    lines.push(
      `Next step : Run again with --full for publication-grade N=120,000 verification, or compare two ideas with "npx bcas mockup --compare ${slug} <other-slug>".`,
    );
  } else {
    lines.push(
      `Next step : Compare against another idea with "npx bcas mockup --compare ${slug} <other-slug>".`,
    );
  }

  return {
    exitCode: checkOutcome.exitCode,
    text: `${lines.join("\n")}\n`,
    data: {
      ok: checkOutcome.data.ok,
      slug,
      hypothesis,
      verified: !isDraft,
      populationN: chk.populationN,
      appliedOverrides: applied,
      passCount: chk.passCount,
      warnCount: chk.warnCount,
      failCount: chk.failCount,
      totalCount: chk.totalCount,
      htmlPath: mockupOutcome.data.htmlPath,
      openedInBrowser,
      check: chk,
      mockup: mockupOutcome.data,
    },
  };
}

/**
 * One-command scientist workspace launch (`bcas start [dir]`):
 * Initializes the workspace if missing, ensures `@bcas/web` is built, starts the live
 * workspace dev server on 127.0.0.1, and opens the browser automatically (unless `--no-open`).
 */
export async function runStartWorkspaceSetup(options: StartCommandOptions = {}): Promise<
  | { readonly dryRun: true; readonly summary: StartDryRunOutput }
  | {
      readonly dryRun: false;
      readonly summary: StartDryRunOutput;
      readonly running: RunningWorkspaceDevServer;
      readonly openedInBrowser: boolean;
    }
> {
  const workspaceDir = resolve(options.dir ?? "./bcas-lab");
  const labName = options.name?.trim() || basename(workspaceDir);
  const port = options.port ?? 4173;
  const shouldOpen = options.open !== false;

  let initializedNow = false;
  let createdFiles: readonly string[] = [];
  if (!existsSync(join(workspaceDir, "bcas.config.json"))) {
    const initOut = runInitWorkspace({ dir: workspaceDir, name: labName });
    initializedNow = true;
    createdFiles = initOut.createdFiles;
  }

  const webDistDir = resolveWebDistDir(options.webDistDir, !options.dryRun);
  const previewUrl = `http://127.0.0.1:${port}/web/`;

  if (options.dryRun) {
    return {
      dryRun: true,
      summary: {
        ok: true,
        workspaceDir,
        initializedNow,
        createdFiles,
        webDistDir,
        url: previewUrl,
        wouldOpenBrowser: shouldOpen,
      },
    };
  }

  // Validate workspace loads cleanly before binding server
  await loadWorkspace(workspaceDir);

  const running = await startWorkspaceDevServer({
    workspaceDir,
    webDistDir,
    port,
    ensureWebBuilt: true,
  });
  const openedInBrowser = shouldOpen ? openInBrowser(running.url) : false;

  return {
    dryRun: false,
    summary: {
      ok: true,
      workspaceDir: running.workspaceDir,
      initializedNow,
      createdFiles,
      webDistDir: running.webDistDir,
      url: running.url,
      wouldOpenBrowser: openedInBrowser,
    },
    running,
    openedInBrowser,
  };
}
