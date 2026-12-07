/**
 * Lab workspace configuration (`bcas.config.json`), dynamic `.ts`/`.js` plugin discovery
 * (`chains/`, `stages/`, `checks/`), grounding validation, and SHA-256 provenance hashing.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  type CausalChainPlugin,
  type ChainRegistry,
  createDefaultChainRegistry,
  createDefaultInsightsDocument,
  createDefaultRealityCheckRegistry,
  isValidSlugSegment,
  RESERVED_CORE_FIELD,
  type RealityCheckPlugin,
  type RealityCheckRegistry,
  type WorldParams,
} from "@bcas/core";
import {
  createDefaultStageRegistry,
  type StageContext,
  type StagePlugin,
  type StageRegistry,
  type StageWrapperOptions,
} from "@bcas/stages";
import { CliConfigError, isPlainObject } from "./config.ts";
import { getAttachedLabWorkspaceDirs } from "./patch-store.ts";

export type AgentInterfaceMode = "cli" | "mcp";
export type AgentVerbosityMode = "compact" | "verbose";
export type SimulationSpeedMode = "fast" | "full";
export type HarnessProvider = "claude" | "codex" | "opencode" | "agy" | "custom";

export interface BcasWorkspaceIdentity {
  readonly field?: string | undefined;
  readonly namespace?: string | undefined;
  readonly author?: string | undefined;
  readonly orcid?: string | undefined;
}

export interface BcasWorkspaceConfig {
  readonly name: string;
  readonly identity?: BcasWorkspaceIdentity | undefined;
  readonly interface: AgentInterfaceMode;
  readonly verbosity: AgentVerbosityMode;
  readonly defaultMode: SimulationSpeedMode;
  readonly pluginDirs: {
    readonly chains: string;
    readonly stages: string;
    readonly checks: string;
  };
  readonly ledgerDir: string;
  readonly harness: {
    readonly provider: HarnessProvider;
    readonly command: string | null;
  };
}

export interface StageWrapperPlugin<TConfig = unknown, TOutput = unknown>
  extends StageWrapperOptions<TConfig, TOutput> {
  readonly kind: "stage-wrapper";
  readonly stageId: string;
}

export interface LoadedWorkspace {
  readonly rootDir: string | null;
  readonly configPath: string | null;
  readonly config: BcasWorkspaceConfig;
  readonly chainRegistry: ChainRegistry<WorldParams>;
  readonly stageRegistry: StageRegistry;
  readonly realityCheckRegistry: RealityCheckRegistry;
  readonly customChainIds: readonly string[];
  readonly customStageIds: readonly string[];
  readonly wrappedStageIds: readonly string[];
  readonly customCheckIds: readonly string[];
  readonly pluginFiles: readonly string[];
  readonly pluginHashes: Readonly<Record<string, string>>;
  readonly attachedLabIds?: readonly string[] | undefined;
}

export interface LoadWorkspaceOptions {
  readonly includeAttachedLabs?: boolean | undefined;
  readonly patchRegistryDir?: string | undefined;
}

export const DEFAULT_WORKSPACE_CONFIG: BcasWorkspaceConfig = {
  name: "bcas-lab",
  interface: "cli",
  verbosity: "compact",
  defaultMode: "fast",
  pluginDirs: {
    chains: "chains",
    stages: "stages",
    checks: "checks",
  },
  ledgerDir: "ledger",
  harness: {
    provider: "claude",
    command: null,
  },
};

export function createDefaultWorkspaceConfig(name = "bcas-lab"): BcasWorkspaceConfig {
  return {
    ...DEFAULT_WORKSPACE_CONFIG,
    name,
    pluginDirs: { ...DEFAULT_WORKSPACE_CONFIG.pluginDirs },
    harness: { ...DEFAULT_WORKSPACE_CONFIG.harness },
  };
}

/**
 * Walk up from `startDir` looking for `bcas.config.json`. Returns directory path or `null`.
 */
export function findWorkspaceRoot(startDir: string = process.cwd()): string | null {
  let current = resolve(startDir);
  while (true) {
    if (existsSync(join(current, "bcas.config.json"))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

function parseWorkspaceConfigFile(filePath: string): BcasWorkspaceConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(filePath, "utf8"));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new CliConfigError(`Invalid JSON in ${filePath}: ${msg}`, 1);
  }
  if (!isPlainObject(raw)) {
    throw new CliConfigError(`Workspace config ${filePath} must be a JSON object.`, 1);
  }
  const defaults = createDefaultWorkspaceConfig();
  const pluginDirsRaw = isPlainObject(raw.pluginDirs) ? raw.pluginDirs : {};
  const harnessRaw = isPlainObject(raw.harness) ? raw.harness : {};

  const iface = raw.interface === "mcp" ? "mcp" : "cli";
  const verbosity = raw.verbosity === "verbose" ? "verbose" : "compact";
  const defaultMode = raw.defaultMode === "full" ? "full" : "fast";
  const providerRaw = harnessRaw.provider;
  const provider: HarnessProvider =
    providerRaw === "codex" ||
    providerRaw === "opencode" ||
    providerRaw === "agy" ||
    providerRaw === "custom"
      ? providerRaw
      : "claude";

  const identityRaw = isPlainObject(raw.identity) ? raw.identity : null;
  const parsedIdentity: BcasWorkspaceIdentity | undefined = identityRaw
    ? {
        ...(typeof identityRaw.field === "string" && identityRaw.field.trim().length > 0
          ? { field: identityRaw.field.trim().toLowerCase() }
          : {}),
        ...(typeof identityRaw.namespace === "string" && identityRaw.namespace.trim().length > 0
          ? { namespace: identityRaw.namespace.trim().toLowerCase() }
          : {}),
        ...(typeof identityRaw.author === "string" && identityRaw.author.trim().length > 0
          ? { author: identityRaw.author.trim() }
          : {}),
        ...(typeof identityRaw.orcid === "string" && identityRaw.orcid.trim().length > 0
          ? { orcid: identityRaw.orcid.trim() }
          : {}),
      }
    : undefined;
  const hasIdentity = parsedIdentity !== undefined && Object.keys(parsedIdentity).length > 0;

  return {
    name: typeof raw.name === "string" && raw.name.trim().length > 0 ? raw.name : defaults.name,
    ...(hasIdentity ? { identity: parsedIdentity } : {}),
    interface: iface,
    verbosity,
    defaultMode,
    pluginDirs: {
      chains:
        typeof pluginDirsRaw.chains === "string" && pluginDirsRaw.chains.trim().length > 0
          ? pluginDirsRaw.chains
          : defaults.pluginDirs.chains,
      stages:
        typeof pluginDirsRaw.stages === "string" && pluginDirsRaw.stages.trim().length > 0
          ? pluginDirsRaw.stages
          : defaults.pluginDirs.stages,
      checks:
        typeof pluginDirsRaw.checks === "string" && pluginDirsRaw.checks.trim().length > 0
          ? pluginDirsRaw.checks
          : defaults.pluginDirs.checks,
    },
    ledgerDir:
      typeof raw.ledgerDir === "string" && raw.ledgerDir.trim().length > 0
        ? raw.ledgerDir
        : defaults.ledgerDir,
    harness: {
      provider,
      command: typeof harnessRaw.command === "string" ? harnessRaw.command : null,
    },
  };
}

function collectPluginFiles(dirPath: string): string[] {
  if (!existsSync(dirPath)) return [];
  const entries = readdirSync(dirPath, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const name = entry.name;
    if (name.startsWith(".")) continue;
    if (name.endsWith(".test.ts") || name.endsWith(".test.js") || name.endsWith(".d.ts")) continue;
    if (name.endsWith(".ts") || name.endsWith(".js") || name.endsWith(".mjs")) {
      files.push(join(dirPath, name));
    }
  }
  files.sort();
  return files;
}

function isCausalChainPlugin(val: unknown): val is CausalChainPlugin<WorldParams> {
  return (
    isPlainObject(val) &&
    typeof val.id === "string" &&
    Array.isArray(val.dependsOn) &&
    Array.isArray(val.paramsSchema) &&
    typeof val.describeEquations === "function" &&
    typeof val.validate === "function"
  );
}

function isStageWrapperPlugin(val: unknown): val is StageWrapperPlugin {
  return (
    isPlainObject(val) &&
    val.kind === "stage-wrapper" &&
    typeof val.stageId === "string" &&
    typeof val.id === "string" &&
    typeof val.execute === "function"
  );
}

function isStagePlugin(val: unknown): val is StagePlugin<unknown, unknown> {
  return (
    isPlainObject(val) &&
    val.kind !== "stage-wrapper" &&
    typeof val.id === "string" &&
    Array.isArray(val.dependsOn) &&
    typeof val.execute === "function" &&
    typeof val.validateConfig === "function"
  );
}

function isRealityCheckPlugin(val: unknown): val is RealityCheckPlugin {
  return (
    isPlainObject(val) &&
    typeof val.id === "string" &&
    typeof val.min === "number" &&
    typeof val.max === "number" &&
    typeof val.unit === "string" &&
    typeof val.evaluate === "function"
  );
}

function hashFileSha256(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex").slice(0, 16);
}

function validateChainGrounding(chain: CausalChainPlugin<WorldParams>, filePath: string): void {
  for (const def of chain.paramsSchema) {
    if (!def.basis) {
      throw new CliConfigError(
        `Plugin ${filePath} (chain "${chain.id}") parameter "${def.key}" is missing scientific basis ("empirical" | "assumption" | "exploratory").`,
        1,
      );
    }
    if (def.basis === "empirical" && (!def.citation || def.citation.trim().length === 0)) {
      throw new CliConfigError(
        `Plugin ${filePath} (chain "${chain.id}") empirical parameter "${def.key}" must include a citation.`,
        1,
      );
    }
  }
  if (chain.extraChannels) {
    for (const ch of chain.extraChannels) {
      if (!ch.unit || ch.unit.trim().length === 0) {
        throw new CliConfigError(
          `Plugin ${filePath} (chain "${chain.id}") extraChannel "${ch.id}" must declare a unit.`,
          1,
        );
      }
    }
  }
}

/**
 * Load a lab workspace (if `bcas.config.json` exists or `workspaceDir` is passed),
 * dynamically importing custom chains, stages/wrappers, and reality checks.
 */
export async function loadWorkspace(
  workspaceDir?: string,
  options?: LoadWorkspaceOptions,
): Promise<LoadedWorkspace> {
  const explicitDir = workspaceDir ? resolve(workspaceDir) : undefined;
  if (explicitDir && !existsSync(explicitDir)) {
    throw new CliConfigError(`Workspace directory not found: ${explicitDir}`, 1);
  }
  const rootDir = explicitDir ?? findWorkspaceRoot(process.cwd());
  const configPath =
    rootDir && existsSync(join(rootDir, "bcas.config.json"))
      ? join(rootDir, "bcas.config.json")
      : null;
  const config = configPath ? parseWorkspaceConfigFile(configPath) : createDefaultWorkspaceConfig();

  const chainRegistry = createDefaultChainRegistry();
  const realityCheckRegistry = createDefaultRealityCheckRegistry();
  const customChainIds: string[] = [];
  const customStageIds: string[] = [];
  const wrappedStageIds: string[] = [];
  const customCheckIds: string[] = [];
  const pluginFiles: string[] = [];
  const pluginHashes: Record<string, string> = {};
  const attachedLabIds: string[] = [];

  const importedStages: StagePlugin<unknown, unknown>[] = [];
  const importedWrappers: StageWrapperPlugin[] = [];

  const pluginRoots: { readonly dir: string; readonly dirs: BcasWorkspaceConfig["pluginDirs"] }[] =
    [];
  const seenRoots = new Set<string>();

  if (options?.includeAttachedLabs !== false) {
    const attached = getAttachedLabWorkspaceDirs(options?.patchRegistryDir);
    for (const item of attached) {
      if (!existsSync(item.workspaceDir) || seenRoots.has(item.workspaceDir)) continue;
      seenRoots.add(item.workspaceDir);
      attachedLabIds.push(item.patchId);
      const labCfgPath = join(item.workspaceDir, "bcas.config.json");
      const labCfg = existsSync(labCfgPath)
        ? parseWorkspaceConfigFile(labCfgPath)
        : createDefaultWorkspaceConfig();
      pluginRoots.push({ dir: item.workspaceDir, dirs: labCfg.pluginDirs });
    }
  }

  if (rootDir && !seenRoots.has(rootDir)) {
    seenRoots.add(rootDir);
    pluginRoots.push({ dir: rootDir, dirs: config.pluginDirs });
  }

  for (const source of pluginRoots) {
    const chainFiles = collectPluginFiles(resolve(source.dir, source.dirs.chains));
    for (const filePath of chainFiles) {
      const mod = (await import(`${pathToFileURL(filePath).href}?t=${Date.now()}`)) as Record<
        string,
        unknown
      >;
      let loadedAny = false;
      for (const exp of Object.values(mod)) {
        if (isCausalChainPlugin(exp)) {
          validateChainGrounding(exp, filePath);
          const plugin: CausalChainPlugin<WorldParams> =
            exp.isCustom === undefined ? { ...exp, isCustom: true } : exp;
          chainRegistry.register(plugin, { replace: chainRegistry.has(plugin.id) });
          customChainIds.push(plugin.id);
          loadedAny = true;
        }
      }
      if (loadedAny) {
        pluginFiles.push(filePath);
        pluginHashes[filePath] = hashFileSha256(filePath);
      }
    }

    const stageFiles = collectPluginFiles(resolve(source.dir, source.dirs.stages));
    for (const filePath of stageFiles) {
      const mod = (await import(`${pathToFileURL(filePath).href}?t=${Date.now()}`)) as Record<
        string,
        unknown
      >;
      let loadedAny = false;
      for (const exp of Object.values(mod)) {
        if (isStageWrapperPlugin(exp)) {
          importedWrappers.push(exp);
          loadedAny = true;
        } else if (isStagePlugin(exp)) {
          importedStages.push(exp);
          loadedAny = true;
        }
      }
      if (loadedAny) {
        pluginFiles.push(filePath);
        pluginHashes[filePath] = hashFileSha256(filePath);
      }
    }

    const checkFiles = collectPluginFiles(resolve(source.dir, source.dirs.checks));
    for (const filePath of checkFiles) {
      const mod = (await import(`${pathToFileURL(filePath).href}?t=${Date.now()}`)) as Record<
        string,
        unknown
      >;
      let loadedAny = false;
      for (const exp of Object.values(mod)) {
        if (isRealityCheckPlugin(exp)) {
          const plugin: RealityCheckPlugin =
            exp.isCustom === undefined ? { ...exp, isCustom: true } : exp;
          realityCheckRegistry.register(plugin, { replace: realityCheckRegistry.has(plugin.id) });
          customCheckIds.push(plugin.id);
          loadedAny = true;
        }
      }
      if (loadedAny) {
        pluginFiles.push(filePath);
        pluginHashes[filePath] = hashFileSha256(filePath);
      }
    }
  }

  const stageRegistry = createDefaultStageRegistry({ chainRegistry, realityCheckRegistry });
  for (const st of importedStages) {
    stageRegistry.register(st, { replace: st.id === "imagine" || stageRegistry.has(st.id) });
    customStageIds.push(st.id);
  }
  for (const wr of importedWrappers) {
    stageRegistry.wrapStage(wr.stageId, wr);
    wrappedStageIds.push(wr.stageId);
  }

  // Ensure DAG acyclicity immediately
  chainRegistry.getOrdered();
  stageRegistry.topologicalOrder();

  return {
    rootDir,
    configPath,
    config,
    chainRegistry,
    stageRegistry,
    realityCheckRegistry,
    customChainIds,
    customStageIds,
    wrappedStageIds,
    customCheckIds,
    pluginFiles,
    pluginHashes,
    attachedLabIds,
  };
}

export function defineStageWrapper<TConfig = unknown, TOutput = unknown>(
  spec: Omit<StageWrapperPlugin<TConfig, TOutput>, "kind">,
): StageWrapperPlugin<TConfig, TOutput> {
  return {
    ...spec,
    kind: "stage-wrapper",
  };
}

export interface InitWorkspaceOptions {
  readonly dir?: string | undefined;
  readonly name?: string | undefined;
  readonly field?: string | undefined;
  readonly namespace?: string | undefined;
  readonly author?: string | undefined;
  readonly orcid?: string | undefined;
}

export interface InitWorkspaceOutput {
  readonly ok: boolean;
  readonly dir: string;
  readonly name: string;
  readonly identity?: BcasWorkspaceIdentity | undefined;
  readonly createdFiles: readonly string[];
}

/** Initialize a clean, standalone BCAS lab workspace ("Science Mockup Kit"). */
export function runInitWorkspace(options: InitWorkspaceOptions = {}): InitWorkspaceOutput {
  const dir = resolve(options.dir ?? ".");
  const name = options.name?.trim() || "bcas-lab";
  const field = options.field?.trim().toLowerCase();
  const namespace = options.namespace?.trim().toLowerCase();
  const author = options.author?.trim();
  const orcid = options.orcid?.trim();

  if (field !== undefined) {
    if (!isValidSlugSegment(field)) {
      throw new CliConfigError(
        `Invalid --field "${options.field}". Use lowercase alphanumeric slug (e.g. "neuro", "epi", "cardio").`,
        2,
      );
    }
    if (field === RESERVED_CORE_FIELD) {
      throw new CliConfigError(
        `Field "${RESERVED_CORE_FIELD}" is reserved for core BCAS releases. Choose a research field such as "neuro", "epi", "cardio", or "gero".`,
        2,
      );
    }
  }
  if (namespace !== undefined && !isValidSlugSegment(namespace)) {
    throw new CliConfigError(
      `Invalid --namespace "${options.namespace}". Use lowercase alphanumeric slug (e.g. "buckner", "lcbc", "hsph").`,
      2,
    );
  }

  const identity: BcasWorkspaceIdentity | undefined =
    field || namespace || author || orcid
      ? {
          ...(field ? { field } : {}),
          ...(namespace ? { namespace } : {}),
          ...(author ? { author } : {}),
          ...(orcid ? { orcid } : {}),
        }
      : undefined;

  const createdFiles: string[] = [];

  const ensureDir = (rel: string): void => {
    mkdirSync(join(dir, rel), { recursive: true });
  };
  const writeIfMissing = (rel: string, content: string): void => {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    if (!existsSync(abs)) {
      writeFileSync(abs, content, "utf8");
      createdFiles.push(rel);
    }
  };

  ensureDir("chains");
  ensureDir("stages");
  ensureDir("checks");
  ensureDir("ledger/runs");
  ensureDir("ledger/specs");
  ensureDir("ledger/sessions");
  ensureDir("ledger/mockups");

  const baseConfig = createDefaultWorkspaceConfig(name);
  const workspaceConfig: BcasWorkspaceConfig = identity ? { ...baseConfig, identity } : baseConfig;
  writeIfMissing("bcas.config.json", `${JSON.stringify(workspaceConfig, null, 2)}\n`);
  writeIfMissing(
    "package.json",
    `${JSON.stringify(
      {
        name,
        version: "0.1.0",
        private: true,
        type: "module",
        scripts: {
          start: "bcas dev --workspace . --open",
          "plugin:start": "bcas plugin start .",
          bundle: "bcas bundle --workspace .",
          check: "bcas check --fast",
          "check:full": "bcas check --full",
        },
      },
      null,
      2,
    )}\n`,
  );
  writeIfMissing("ledger/runs.jsonl", "");
  writeIfMissing(
    "ledger/insights.json",
    `${JSON.stringify(createDefaultInsightsDocument(), null, 2)}\n`,
  );
  writeIfMissing(".gitignore", "node_modules/\nledger/worktrees/\nledger/sessions/*/tmp/\n*.log\n");
  writeIfMissing(
    "README.md",
    [
      `# ${name} — BCAS Science Mockup Workspace`,
      "",
      "## Quick-Start Commands",
      "",
      "```bash",
      "# 1. Open this lab live in the interactive browser simulator",
      "npx bcas dev --workspace . --open",
      "",
      "# 2. Test a quick hypothesis and open a shareable Evidence Mockup card",
      'npx bcas experiment "What if APOE4 risk were stronger?" --set e4HR=4.0 --strata apoe --open',
      "",
      "# 3. Compare two saved hypotheses side-by-side",
      "npx bcas mockup --compare <runA> <runB> --workspace . --open",
      "",
      "# 4. Export a detached single-file HTML simulator to share offline (no Node.js needed)",
      "npx bcas bundle --workspace . --out ./ledger/bundles/share.html",
      "```",
      "",
      "## Workspace Folders",
      "- `chains/` — Custom biological causal chain hooks (`npx bcas scaffold chain <id>`)",
      "- `stages/` — Custom research/plotting stages or stage wrappers (`npx bcas scaffold stage <id>`)",
      "- `checks/` — Empirical reality/sanity checks (`npx bcas scaffold check <id>`)",
      "- `ledger/` — Saved runs (`runs.jsonl`), `insights.json`, `specs/`, HTML/SVG `mockups/`, and detached HTML `bundles/`",
      "",
    ].join("\n"),
  );

  return {
    ok: true,
    dir,
    name,
    ...(identity ? { identity } : {}),
    createdFiles,
  };
}

export function formatInitWorkspaceText(out: InitWorkspaceOutput): string {
  const lines = [
    `Initialized BCAS lab workspace "${out.name}" at ${out.dir}`,
    `Files created (${out.createdFiles.length}): ${out.createdFiles.join(", ") || "(existing files preserved)"}`,
    "Next: bcas inspect chains | bcas scaffold chain <id> | bcas check --fast",
  ];
  return `${lines.join("\n")}\n`;
}

// Re-export StageContext type for type safety
export type { StageContext };
