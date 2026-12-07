/**
 * Turnkey plugin workspace bootstrap (`bcas plugin start [dir]` and MCP `plugin_start`).
 * Initializes the lab workspace, links `@bcas/core` and `@bcas/stages` when outside the repo,
 * configures agent skills/MCP/rules, optionally scaffolds a typed plugin + science spec,
 * validates dynamic plugin loading, optionally attaches the lab patch, and optionally launches `bcas dev`.
 */

import { existsSync, lstatSync, mkdirSync, symlinkSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runSpecCommand } from "./agent-cycle.ts";
import { CliConfigError } from "./config.ts";
import {
  type RunningWorkspaceDevServer,
  resolveWebDistDir,
  startWorkspaceDevServer,
} from "./dev-server.ts";
import { openInBrowser, slugifyHypothesis } from "./onboarding.ts";
import { runPatchAttachCommand } from "./patch.ts";
import { normalizePluginId, runScaffold, type ScaffoldKind } from "./scaffold.ts";
import { runInitAgentCommand } from "./skill-gen.ts";
import { loadWorkspace, runInitWorkspace } from "./workspace.ts";

export interface PluginStartCommandOptions {
  readonly dir?: string | undefined;
  readonly name?: string | undefined;
  readonly field?: string | undefined;
  readonly namespace?: string | undefined;
  readonly author?: string | undefined;
  readonly orcid?: string | undefined;
  readonly pluginType?: ScaffoldKind | undefined;
  readonly pluginId?: string | undefined;
  readonly wrapStageId?: string | undefined;
  readonly hypothesis?: string | undefined;
  readonly citation?: string | undefined;
  readonly configureAgent?: boolean | undefined;
  readonly agentTarget?: string | undefined;
  readonly attach?: boolean | undefined;
  readonly patchRegistryDir?: string | undefined;
  readonly force?: boolean | undefined;
  readonly setupOnly?: boolean | undefined;
  readonly dryRun?: boolean | undefined;
  readonly port?: number | undefined;
  readonly webDistDir?: string | undefined;
  readonly open?: boolean | undefined;
}

export interface PluginStartScaffoldSummary {
  readonly kind: ScaffoldKind;
  readonly id: string;
  readonly filePath: string;
  readonly testPath: string;
  readonly createdNow: boolean;
}

export interface PluginStartSpecSummary {
  readonly slug: string;
  readonly type: ScaffoldKind;
  readonly specPath: string;
  readonly createdNow: boolean;
}

export interface PluginStartSummary {
  readonly ok: boolean;
  readonly workspaceDir: string;
  readonly name: string;
  readonly initializedNow: boolean;
  readonly createdFiles: readonly string[];
  readonly linkedPackages: readonly string[];
  readonly agentConfigured: boolean;
  readonly agentTarget: string | null;
  readonly agentFiles: readonly string[];
  readonly scaffolded: PluginStartScaffoldSummary | null;
  readonly spec: PluginStartSpecSummary | null;
  readonly attachedPatchId: string | null;
  readonly loadedPlugins: {
    readonly chains: readonly string[];
    readonly stages: readonly string[];
    readonly checks: readonly string[];
  };
  readonly webDistDir: string;
  readonly url: string;
  readonly serving: boolean;
  readonly wouldOpenBrowser: boolean;
  readonly nextCommands: readonly string[];
}

export type PluginStartResult =
  | { readonly serving: false; readonly summary: PluginStartSummary }
  | {
      readonly serving: true;
      readonly summary: PluginStartSummary;
      readonly running: RunningWorkspaceDevServer;
      readonly openedInBrowser: boolean;
    };

function hasResolvablePackageInAncestors(startDir: string, pkgName: string): boolean {
  const parts = pkgName.split("/");
  let cur = resolve(startDir);
  while (true) {
    const candidate = join(cur, "node_modules", ...parts);
    if (existsSync(join(candidate, "package.json"))) {
      return true;
    }
    const parent = dirname(cur);
    if (parent === cur) {
      return false;
    }
    cur = parent;
  }
}

function findPackageRootForSpecifier(specifier: "@bcas/core" | "@bcas/stages"): string | null {
  try {
    const resolvedUrl = import.meta.resolve(specifier);
    let cur = dirname(fileURLToPath(resolvedUrl));
    while (true) {
      if (existsSync(join(cur, "package.json"))) {
        return cur;
      }
      const parent = dirname(cur);
      if (parent === cur) {
        return null;
      }
      cur = parent;
    }
  } catch {
    return null;
  }
}

/**
 * Ensure external plugin workspaces can import `@bcas/core` and `@bcas/stages`
 * cleanly by linking missing packages into `<workspaceDir>/node_modules/@bcas/`.
 */
export function ensureWorkspaceBcasPackageLinks(workspaceDir: string): string[] {
  const resolvedWs = resolve(workspaceDir);
  const linked: string[] = [];
  const packages: readonly ("@bcas/core" | "@bcas/stages")[] = ["@bcas/core", "@bcas/stages"];

  for (const pkgName of packages) {
    if (hasResolvablePackageInAncestors(resolvedWs, pkgName)) {
      continue;
    }
    const pkgRoot = findPackageRootForSpecifier(pkgName);
    if (!pkgRoot) {
      continue;
    }
    const scopeDir = join(resolvedWs, "node_modules", "@bcas");
    mkdirSync(scopeDir, { recursive: true });
    const leaf = pkgName.split("/")[1];
    if (!leaf) continue;
    const linkPath = join(scopeDir, leaf);
    let alreadyLinked = false;
    try {
      lstatSync(linkPath);
      alreadyLinked = true;
    } catch {
      alreadyLinked = false;
    }
    if (!alreadyLinked) {
      symlinkSync(pkgRoot, linkPath, process.platform === "win32" ? "junction" : "dir");
      linked.push(pkgName);
    }
  }

  return linked;
}

/**
 * Turnkey plugin start setup (`bcas plugin start` & MCP `plugin_start`).
 * Performs workspace initialization, `@bcas/*` linking, agent skill/MCP/rules config,
 * optional plugin scaffolding + spec generation, workspace validation, optional patch
 * attachment, and optional live browser server startup.
 */
export async function runPluginStartSetup(
  options: PluginStartCommandOptions = {},
): Promise<PluginStartResult> {
  const hasType = options.pluginType !== undefined;
  const hasId = options.pluginId !== undefined && options.pluginId.trim().length > 0;
  if (hasType !== hasId) {
    throw new CliConfigError(
      "Both plugin type (--chain|--stage|--check or --type) and plugin id (--id) are required when scaffolding a starter plugin.",
      2,
    );
  }
  if (options.hypothesis !== undefined && options.hypothesis.trim().length > 0 && !hasType) {
    throw new CliConfigError(
      "--hypothesis requires a starter plugin (--chain <id>, --stage <id>, or --check <id>).",
      2,
    );
  }

  const defaultDir =
    hasId && options.pluginId ? `./${slugifyHypothesis(options.pluginId)}-plugin` : "./bcas-plugin";
  const workspaceDir = resolve(options.dir ?? defaultDir);
  const labName = options.name?.trim() || basename(workspaceDir);
  const port = options.port ?? 4173;
  const shouldServe = !options.setupOnly && !options.dryRun;
  const shouldOpen = options.open !== false;

  // 1. Initialize workspace if missing
  let initializedNow = false;
  let createdFiles: readonly string[] = [];
  if (!existsSync(join(workspaceDir, "bcas.config.json"))) {
    const initOut = runInitWorkspace({
      dir: workspaceDir,
      name: labName,
      ...(options.field !== undefined ? { field: options.field } : {}),
      ...(options.namespace !== undefined ? { namespace: options.namespace } : {}),
      ...(options.author !== undefined ? { author: options.author } : {}),
      ...(options.orcid !== undefined ? { orcid: options.orcid } : {}),
    });
    initializedNow = true;
    createdFiles = initOut.createdFiles;
  }

  // 2. Link @bcas/core and @bcas/stages for external workspaces
  const linkedPackages = ensureWorkspaceBcasPackageLinks(workspaceDir);

  // 3. Configure agent assets (skill + MCP + rules) unless disabled
  const configureAgent = options.configureAgent !== false;
  let agentTarget: string | null = null;
  let agentFiles: readonly string[] = [];
  if (configureAgent) {
    agentTarget = options.agentTarget ?? "all";
    const agentOut = runInitAgentCommand({
      target: agentTarget,
      dir: workspaceDir,
      workspaceDir,
    });
    agentFiles = agentOut.data.updatedFiles;
  }

  // 4. Scaffold starter plugin if requested (idempotent unless --force)
  let scaffolded: PluginStartScaffoldSummary | null = null;
  if (options.pluginType && options.pluginId) {
    const normalizedId = normalizePluginId(options.pluginId);
    const wsPre = await loadWorkspace(workspaceDir, { includeAttachedLabs: false });
    const relDir =
      options.pluginType === "chain"
        ? wsPre.config.pluginDirs.chains
        : options.pluginType === "stage"
          ? wsPre.config.pluginDirs.stages
          : wsPre.config.pluginDirs.checks;
    const outDir = resolve(workspaceDir, relDir);
    const targetFile = join(outDir, `${normalizedId}.ts`);
    const targetTest = join(outDir, `${normalizedId}.test.ts`);

    if (!options.force && (existsSync(targetFile) || existsSync(targetTest))) {
      scaffolded = {
        kind: options.pluginType,
        id: normalizedId,
        filePath: targetFile,
        testPath: targetTest,
        createdNow: false,
      };
    } else {
      const scaf = runScaffold(wsPre, {
        kind: options.pluginType,
        id: normalizedId,
        dir: workspaceDir,
        ...(options.wrapStageId !== undefined ? { wrapStageId: options.wrapStageId } : {}),
        ...(options.force !== undefined ? { force: options.force } : {}),
      });
      scaffolded = {
        kind: scaf.kind,
        id: scaf.id,
        filePath: scaf.filePath,
        testPath: scaf.testPath,
        createdNow: true,
      };
    }
  }

  // 5. Create science spec brief if hypothesis is provided (idempotent unless --force)
  let spec: PluginStartSpecSummary | null = null;
  if (options.pluginType && options.pluginId && options.hypothesis?.trim()) {
    const slug = slugifyHypothesis(options.pluginId);
    const specPath = join(workspaceDir, "ledger", "specs", `${slug}.md`);
    if (!options.force && existsSync(specPath)) {
      spec = {
        slug,
        type: options.pluginType,
        specPath,
        createdNow: false,
      };
    } else {
      const specOut = await runSpecCommand({
        slug,
        type: options.pluginType,
        hypothesis: options.hypothesis.trim(),
        ...(options.citation !== undefined ? { citation: options.citation } : {}),
        ...(options.wrapStageId !== undefined ? { target: options.wrapStageId } : {}),
        workspaceDir,
      });
      spec = {
        slug: specOut.data.slug,
        type: specOut.data.type,
        specPath: specOut.data.specPath,
        createdNow: true,
      };
    }
  }

  // 6. Validate workspace loads cleanly with all plugins
  const loadedWs = await loadWorkspace(workspaceDir, { includeAttachedLabs: false });
  const loadedPlugins = {
    chains: loadedWs.customChainIds,
    stages: loadedWs.customStageIds,
    checks: loadedWs.customCheckIds,
  };

  // 7. Optionally attach workspace as a federated lab patch
  let attachedPatchId: string | null = null;
  if (options.attach) {
    const attachOut = await runPatchAttachCommand({
      target: workspaceDir,
      ...(options.field !== undefined ? { field: options.field } : {}),
      ...(options.namespace !== undefined ? { namespace: options.namespace } : {}),
      name: labName,
      ...(options.author !== undefined ? { author: options.author } : {}),
      ...(options.orcid !== undefined ? { orcid: options.orcid } : {}),
      ...(options.patchRegistryDir !== undefined ? { registryDir: options.patchRegistryDir } : {}),
    });
    attachedPatchId = attachOut.data.patch.id;
  }

  const nextCommands: string[] = [
    `npx bcas check --workspace "${workspaceDir}" --fast --compact`,
    `npx bcas dev --workspace "${workspaceDir}" --open`,
  ];
  if (scaffolded) {
    nextCommands.unshift(`node --test "${scaffolded.testPath}"`);
  }

  const previewUrl = `http://127.0.0.1:${port}/web/`;

  if (!shouldServe) {
    const webDistDir = resolveWebDistDir(options.webDistDir, false);
    return {
      serving: false,
      summary: {
        ok: true,
        workspaceDir,
        name: labName,
        initializedNow,
        createdFiles,
        linkedPackages,
        agentConfigured: configureAgent,
        agentTarget,
        agentFiles,
        scaffolded,
        spec,
        attachedPatchId,
        loadedPlugins,
        webDistDir,
        url: previewUrl,
        serving: false,
        wouldOpenBrowser: false,
        nextCommands,
      },
    };
  }

  const webDistDir = resolveWebDistDir(options.webDistDir, true);
  const running = await startWorkspaceDevServer({
    workspaceDir,
    webDistDir,
    port,
    ensureWebBuilt: true,
  });
  const openedInBrowser = shouldOpen ? openInBrowser(running.url) : false;

  return {
    serving: true,
    summary: {
      ok: true,
      workspaceDir: running.workspaceDir,
      name: labName,
      initializedNow,
      createdFiles,
      linkedPackages,
      agentConfigured: configureAgent,
      agentTarget,
      agentFiles,
      scaffolded,
      spec,
      attachedPatchId,
      loadedPlugins,
      webDistDir: running.webDistDir,
      url: running.url,
      serving: true,
      wouldOpenBrowser: openedInBrowser,
      nextCommands,
    },
    running,
    openedInBrowser,
  };
}

export function formatPluginStartText(summary: PluginStartSummary): string {
  const lines: string[] = [
    `BCAS Plugin Workspace Ready: ${summary.workspaceDir}${summary.initializedNow ? " (newly initialized)" : " (existing)"}`,
    `Name      : ${summary.name}`,
  ];
  if (summary.linkedPackages.length > 0) {
    lines.push(`Linked    : ${summary.linkedPackages.join(", ")}`);
  }
  if (summary.agentConfigured) {
    lines.push(
      `Agent     : configured (${summary.agentTarget ?? "all"}) -> ${summary.agentFiles.length} file(s)`,
    );
  }
  if (summary.scaffolded) {
    lines.push(
      `Plugin    : ${summary.scaffolded.kind}:${summary.scaffolded.id} (${summary.scaffolded.createdNow ? "created" : "existing"}) -> ${summary.scaffolded.filePath}`,
    );
  }
  if (summary.spec) {
    lines.push(
      `Spec      : ${summary.spec.slug} (${summary.spec.createdNow ? "created" : "existing"}) -> ${summary.spec.specPath}`,
    );
  }
  if (summary.attachedPatchId) {
    lines.push(`Attached  : ${summary.attachedPatchId}`);
  }
  lines.push(
    `Plugins   : chains=[${summary.loadedPlugins.chains.join(", ") || "none"}], stages=[${summary.loadedPlugins.stages.join(", ") || "none"}], checks=[${summary.loadedPlugins.checks.join(", ") || "none"}]`,
  );
  if (summary.serving) {
    lines.push(
      `Live UI   : ${summary.url}${summary.wouldOpenBrowser ? " (opened in browser)" : ""}`,
    );
  } else {
    lines.push(`Next      : ${summary.nextCommands.join("  |  ")}`);
  }
  return `${lines.join("\n")}\n`;
}
