/**
 * Formalized 5-stage agentic research build cycle (`bcas spec` + `bcas run-spec`):
 * 1. SPEC (`ledger/specs/<slug>.md`)
 * 2. ISOLATE (`git worktree` on `exp/<slug>`)
 * 3. BUILD (pluggable agent harness receiving compact inspect contracts)
 * 4. VERIFY (lint + check --save + parity gate)
 * 5. MOCKUP (`ledger/mockups/<slug>/index.html` + `sessions/<slug>/trace.jsonl`)
 */

import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { runCheckCommand } from "./check.ts";
import { CliConfigError } from "./config.ts";
import { runInspect } from "./inspect.ts";
import { cleanGitEnv, resolveLedgerDir } from "./ledger.ts";
import { runMockupCommand } from "./mockup.ts";
import { type HarnessProvider, loadWorkspace } from "./workspace.ts";

export type SpecExtensionKind = "chain" | "stage" | "check";

export interface BcasSpecMetadata {
  readonly slug: string;
  readonly type: SpecExtensionKind;
  readonly hypothesis: string;
  readonly citation: string | null;
  readonly target: string | null;
  readonly createdAt: string;
}

export interface CreateSpecOptions {
  readonly slug: string;
  readonly type: string;
  readonly hypothesis: string;
  readonly citation?: string | undefined;
  readonly target?: string | undefined;
  readonly workspaceDir?: string | undefined;
}

export interface CreateSpecOutput {
  readonly ok: boolean;
  readonly slug: string;
  readonly type: SpecExtensionKind;
  readonly specPath: string;
  readonly downstreamImpact: readonly string[];
}

export interface RunSpecOptions {
  readonly specPath: string;
  readonly worktree?: boolean | undefined;
  readonly harness?: string | undefined;
  readonly harnessCmd?: string | undefined;
  readonly dryRun?: boolean | undefined;
  readonly draft?: boolean | undefined;
  readonly workspaceDir?: string | undefined;
}

export type RunSpecOutcomeStatus =
  | "dry_run"
  | "verified"
  | "draft_verified"
  | "puzzle_conflict"
  | "failed";

export interface RunSpecOutput {
  readonly ok: boolean;
  readonly slug: string;
  readonly status: RunSpecOutcomeStatus;
  readonly workDir: string;
  readonly branchName: string | null;
  readonly harnessProvider: HarnessProvider;
  readonly promptPath: string;
  readonly tracePath: string;
  readonly sessionPath: string;
  readonly runId: string | null;
  readonly mockupPath: string | null;
  readonly error: string | null;
}

function sanitizeSpecSlug(raw: string): string {
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!clean) {
    throw new CliConfigError(`Invalid spec slug "${raw}". Use [a-z0-9_-].`, 2);
  }
  return clean;
}

export async function runSpecCommand(
  options: CreateSpecOptions,
): Promise<{ readonly exitCode: number; readonly text: string; readonly data: CreateSpecOutput }> {
  const kindRaw = options.type.trim().toLowerCase();
  if (kindRaw !== "chain" && kindRaw !== "stage" && kindRaw !== "check") {
    throw new CliConfigError(
      `Invalid spec --type "${options.type}". Expected "chain", "stage", or "check".`,
      2,
    );
  }
  const type = kindRaw as SpecExtensionKind;
  const slug = sanitizeSpecSlug(options.slug);
  const ws = await loadWorkspace(options.workspaceDir);
  const ledgerDir = resolveLedgerDir(ws);
  const specsDir = join(ledgerDir, "specs");
  mkdirSync(specsDir, { recursive: true });
  const specPath = join(specsDir, `${slug}.md`);

  let downstreamImpact: readonly string[] = [];
  if (options.target) {
    const impact = runInspect(ws, { topic: "impact", target: options.target }).output.data as {
      chainDownstream?: string[];
      stageDownstream?: string[];
    };
    downstreamImpact = [...(impact.chainDownstream ?? []), ...(impact.stageDownstream ?? [])];
  }

  const meta: BcasSpecMetadata = {
    slug,
    type,
    hypothesis: options.hypothesis,
    citation: options.citation ?? null,
    target: options.target ?? null,
    createdAt: new Date().toISOString(),
  };

  const md = [
    `# Science Spec: ${slug}`,
    "",
    "```json",
    JSON.stringify(meta, null, 2),
    "```",
    "",
    "## Hypothesis",
    options.hypothesis,
    "",
    "## Scientific Basis & Citations",
    options.citation
      ? `- Primary citation: ${options.citation}`
      : "- Basis: assumption / exploratory (add empirical citation if calibrated to published data)",
    "",
    "## Extension Type & Target",
    `- Extension kind: \`${type}\``,
    `- Upstream / wrapped target: ${options.target ? `\`${options.target}\`` : "(new independent plugin)"}`,
    "",
    "## Downstream Impact",
    downstreamImpact.length > 0
      ? `- Coupled nodes: ${downstreamImpact.map((d) => `\`${d}\``).join(" -> ")}`
      : "- Runs through `world` and all empirical Reality Checks together.",
    "",
    "## Expected Check Movements",
    "- List expected directional movements and acceptable bounds here before implementation.",
    "",
    "## Verification Plan",
    `1. \`bcas scaffold ${type} ${slug.replaceAll("-", "_")}\``,
    "2. Implement grounded model logic + unit tests (`node --test`).",
    `3. \`bcas check --fast\` (fast draft check + Snapshot-Replay Parity)`,
    `4. \`bcas check --save ${slug} --hypothesis "..."\` (verified N=120,000 gate unless --draft)`,
    `5. \`bcas mockup ${slug}\``,
    "",
  ].join("\n");

  writeFileSync(specPath, md, "utf8");

  const data: CreateSpecOutput = {
    ok: true,
    slug,
    type,
    specPath,
    downstreamImpact,
  };

  return {
    exitCode: 0,
    text: `Created science spec -> ${specPath}\nNext: bcas run-spec ${specPath} --worktree --dry-run\n`,
    data,
  };
}

function parseSpecDocument(specPath: string): {
  readonly meta: BcasSpecMetadata;
  readonly rawText: string;
} {
  const resolved = resolve(specPath);
  if (!existsSync(resolved)) {
    throw new CliConfigError(`Spec file not found: ${resolved}`, 1);
  }
  const rawText = readFileSync(resolved, "utf8");
  const jsonMatch = rawText.match(/```json\s*\n([\s\S]*?)\n```/);
  if (!jsonMatch?.[1]) {
    throw new CliConfigError(`Spec file ${resolved} is missing its \`\`\`json metadata block.`, 1);
  }
  let parsed: BcasSpecMetadata;
  try {
    parsed = JSON.parse(jsonMatch[1]) as BcasSpecMetadata;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new CliConfigError(`Invalid JSON metadata in ${resolved}: ${msg}`, 1);
  }
  if (!parsed.slug || !parsed.type || !parsed.hypothesis) {
    throw new CliConfigError(
      `Spec metadata in ${resolved} requires slug, type, and hypothesis.`,
      1,
    );
  }
  return { meta: parsed, rawText };
}

function appendTraceEvent(tracePath: string, phase: string, detail: Record<string, unknown>): void {
  const event = {
    timestamp: new Date().toISOString(),
    phase,
    ...detail,
  };
  appendFileSync(tracePath, `${JSON.stringify(event)}\n`, "utf8");
}

function resolveHarnessCommand(
  provider: HarnessProvider,
  explicitCmd?: string | undefined,
  configCmd?: string | null | undefined,
): string {
  const custom = explicitCmd?.trim() || process.env.BCAS_HARNESS_CMD?.trim() || configCmd?.trim();
  if (custom) return custom;
  switch (provider) {
    case "claude":
      return "claude -p";
    case "codex":
      return "codex exec";
    case "opencode":
      return "opencode run";
    case "agy":
      return "agy";
    case "custom":
      throw new CliConfigError(
        'Harness provider "custom" requires --harness-cmd "<command>" or BCAS_HARNESS_CMD.',
        2,
      );
  }
}

function createIsolatedWorktree(
  rootDir: string,
  ledgerDir: string,
  slug: string,
): { readonly workDir: string; readonly branchName: string } {
  const env = cleanGitEnv();
  const gitCheck = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], {
    cwd: rootDir,
    env,
    encoding: "utf8",
  });
  if (gitCheck.status !== 0) {
    throw new CliConfigError(
      `--worktree requires a Git repository (${rootDir} is not inside a git work tree).`,
      1,
    );
  }
  const worktreesDir = join(ledgerDir, "worktrees");
  mkdirSync(worktreesDir, { recursive: true });
  const suffix = Date.now().toString(36);
  const workDir = join(worktreesDir, `${slug}-${suffix}`);
  const branchName = `exp/${slug}-${suffix}`;

  const addRes = spawnSync("git", ["worktree", "add", "-b", branchName, workDir, "HEAD"], {
    cwd: rootDir,
    env,
    encoding: "utf8",
  });
  if (addRes.status !== 0) {
    throw new CliConfigError(
      `Failed to create git worktree at ${workDir}: ${addRes.stderr || addRes.stdout}`,
      1,
    );
  }

  // Symlink workspace node_modules if missing in worktree so dynamic .ts plugins resolve
  const rootNm = join(rootDir, "node_modules");
  const wtNm = join(workDir, "node_modules");
  if (existsSync(rootNm) && !existsSync(wtNm)) {
    symlinkSync(rootNm, wtNm);
  }

  return { workDir, branchName };
}

export async function runExecuteSpecCommand(
  options: RunSpecOptions,
): Promise<{ readonly exitCode: number; readonly text: string; readonly data: RunSpecOutput }> {
  const { meta, rawText } = parseSpecDocument(options.specPath);
  const ws = await loadWorkspace(options.workspaceDir);
  const rootDir = ws.rootDir ?? process.cwd();
  const ledgerDir = resolveLedgerDir(ws);
  const sessionDir = join(ledgerDir, "sessions", meta.slug);
  mkdirSync(sessionDir, { recursive: true });

  const tracePath = join(sessionDir, "trace.jsonl");
  const promptPath = join(sessionDir, "prompt.md");
  const sessionPath = join(sessionDir, "session.json");
  writeFileSync(tracePath, "", "utf8");

  appendTraceEvent(tracePath, "spec_loaded", {
    specPath: resolve(options.specPath),
    slug: meta.slug,
    type: meta.type,
  });

  const providerRaw = (options.harness ?? ws.config.harness.provider).toLowerCase();
  const harnessProvider: HarnessProvider =
    providerRaw === "claude" ||
    providerRaw === "codex" ||
    providerRaw === "opencode" ||
    providerRaw === "agy" ||
    providerRaw === "custom"
      ? providerRaw
      : "custom";

  let workDir = rootDir;
  let branchName: string | null = null;
  if (options.worktree) {
    const wt = createIsolatedWorktree(rootDir, ledgerDir, meta.slug);
    workDir = wt.workDir;
    branchName = wt.branchName;
    appendTraceEvent(tracePath, "worktree_created", { workDir, branchName });
  }

  // Compile compact (<1,500 token) build prompt using schema-derived inspect outputs
  const inspectChains = runInspect(ws, { topic: "chains" }).text.trim();
  const inspectStages = runInspect(ws, { topic: "stages" }).text.trim();
  const inspectUnits = runInspect(ws, { topic: "units" }).text.trim();
  const inspectImpact = meta.target
    ? runInspect(ws, { topic: "impact", target: meta.target }).text.trim()
    : "";

  const promptText = [
    `# BCAS Build Assignment: ${meta.slug}`,
    "",
    "Follow the BCAS Science Mockup contract:",
    `1. Scaffold if needed: \`bcas scaffold ${meta.type} ${meta.slug.replaceAll("-", "_")}\``,
    "2. Keep all custom parameters grounded (`basis` + `citation` if empirical) and preserve `true` vs `measured` separation.",
    "3. Do not read core internals unnecessarily; rely on these live schema contracts:",
    "",
    "## Spec",
    rawText.trim(),
    "",
    "## Live Contracts",
    "```text",
    inspectChains,
    "",
    inspectStages,
    "",
    inspectUnits,
    ...(inspectImpact ? ["", inspectImpact] : []),
    "```",
    "",
    "## Required Verification Before Exiting",
    "- Run `bcas check --fast` and ensure Snapshot-Replay Parity passes.",
    "- If checks conflict, leave parameters un-fudged so the verification gate records a Puzzle cleanly.",
    "",
  ].join("\n");

  mkdirSync(dirname(promptPath), { recursive: true });
  writeFileSync(promptPath, promptText, "utf8");
  appendTraceEvent(tracePath, "prompt_compiled", {
    promptPath,
    promptChars: promptText.length,
  });

  if (options.dryRun) {
    const out: RunSpecOutput = {
      ok: true,
      slug: meta.slug,
      status: "dry_run",
      workDir,
      branchName,
      harnessProvider,
      promptPath,
      tracePath,
      sessionPath,
      runId: null,
      mockupPath: null,
      error: null,
    };
    writeFileSync(sessionPath, `${JSON.stringify(out, null, 2)}\n`, "utf8");
    return {
      exitCode: 0,
      text: `Dry run complete for "${meta.slug}" (workDir=${workDir}${branchName ? `, branch=${branchName}` : ""})\nPrompt: ${promptPath}\nTrace:  ${tracePath}\n`,
      data: out,
    };
  }

  const rawCmd = resolveHarnessCommand(
    harnessProvider,
    options.harnessCmd,
    ws.config.harness.command,
  );
  const resolvedCmd = rawCmd
    .replaceAll("{promptFile}", promptPath)
    .replaceAll("{specPath}", resolve(options.specPath))
    .replaceAll("{worktree}", workDir);

  appendTraceEvent(tracePath, "harness_invoked", {
    provider: harnessProvider,
    command: resolvedCmd,
    workDir,
  });

  const harnessRes = spawnSync("sh", ["-c", resolvedCmd], {
    cwd: workDir,
    input: promptText,
    encoding: "utf8",
    timeout: 600_000,
    env: {
      ...process.env,
      BCAS_PROMPT_FILE: promptPath,
      BCAS_SPEC_PATH: resolve(options.specPath),
      BCAS_WORKTREE_DIR: workDir,
      BCAS_SLUG: meta.slug,
    },
  });

  if (harnessRes.status !== 0) {
    const errMsg =
      `Harness exited with status ${harnessRes.status}: ${harnessRes.stderr || harnessRes.stdout}`.trim();
    appendTraceEvent(tracePath, "harness_failed", { status: harnessRes.status, error: errMsg });
    const failedOut: RunSpecOutput = {
      ok: false,
      slug: meta.slug,
      status: "failed",
      workDir,
      branchName,
      harnessProvider,
      promptPath,
      tracePath,
      sessionPath,
      runId: null,
      mockupPath: null,
      error: errMsg,
    };
    writeFileSync(sessionPath, `${JSON.stringify(failedOut, null, 2)}\n`, "utf8");
    return { exitCode: 1, text: `Error: ${errMsg}\n`, data: failedOut };
  }

  appendTraceEvent(tracePath, "harness_completed", { status: 0 });

  // Reload workspace from workDir and run deterministic verification + mockup gate
  const wsAfter = await loadWorkspace(workDir);
  appendTraceEvent(tracePath, "lint_verified", {
    chains: wsAfter.customChainIds,
    stages: wsAfter.customStageIds,
    checks: wsAfter.customCheckIds,
  });

  const checkOut = runCheckCommand({
    workspace: wsAfter,
    fast: Boolean(options.draft),
    full: !options.draft,
    draft: Boolean(options.draft),
    saveSlug: meta.slug,
    hypothesis: meta.hypothesis,
  });
  const runId = checkOut.data.savedRun?.runId ?? null;
  appendTraceEvent(tracePath, "simulation_verified", {
    ok: checkOut.exitCode === 0,
    runId,
    passCount: checkOut.data.passCount,
    totalCount: checkOut.data.totalCount,
    failCount: checkOut.data.failCount,
    parityOk: checkOut.data.parity.ok,
  });

  const mockupRes = runId ? runMockupCommand({ runRef: runId, workspace: wsAfter }) : null;
  const mockupPath = mockupRes?.data.htmlPath ?? null;
  if (mockupPath) {
    appendTraceEvent(tracePath, "mockup_rendered", { mockupPath });
  }

  let status: RunSpecOutcomeStatus = "verified";
  if (!checkOut.data.parity.ok) {
    status = "failed";
  } else if (checkOut.data.failCount > 0) {
    status = "puzzle_conflict";
  } else if (options.draft) {
    status = "draft_verified";
  }

  const out: RunSpecOutput = {
    ok: status === "verified" || status === "draft_verified",
    slug: meta.slug,
    status,
    workDir,
    branchName,
    harnessProvider,
    promptPath,
    tracePath,
    sessionPath,
    runId,
    mockupPath,
    error:
      status === "puzzle_conflict" ? "Reality check conflict detected (see mockup/ledger)." : null,
  };
  writeFileSync(sessionPath, `${JSON.stringify(out, null, 2)}\n`, "utf8");

  return {
    exitCode: out.ok ? 0 : 1,
    text: `Run-spec "${meta.slug}" finished [${status.toUpperCase()}]\n  WorkDir: ${workDir}\n  Run ID : ${runId ?? "(none)"}\n  Mockup : ${mockupPath ?? "(none)"}\n  Trace  : ${tracePath}\n`,
    data: out,
  };
}
