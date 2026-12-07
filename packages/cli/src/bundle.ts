/**
 * Detached standalone HTML bundler (`bcas bundle`, `bcas patch export-html`, MCP `bundle_html`,
 * and dev-server `/workspace/export-standalone.html`).
 *
 * Compiles/embeds `@bcas/web` + `@bcas/core` + `@bcas/stages`, resolved federated patch settings,
 * insights, and transpiled workspace/attached-lab plugins into a single self-contained `.html` file
 * that runs offline (`file://` or static link) via a classic Blob Web Worker with zero server needed.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  applySettingsPatch,
  type BcasPatch,
  createDefaultInsightsDocument,
  createDefaultSettings,
  diffSettingsToPatch,
  PatchAmbiguityError,
  PatchResolutionError,
  resolvePatchRef,
  resolvePatchStack,
  type SettingsDocument,
} from "@bcas/core";
import type { CommandOutcome } from "./commands.ts";
import { CliConfigError, isPlainObject } from "./config.ts";
import {
  listPluginSourceFiles,
  resolveWebDistDir,
  transpileWorkspacePlugin,
} from "./dev-server.ts";
import { getGitProvenance, loadLedgerArtifact } from "./ledger.ts";
import { applySetOverrides, openInBrowser, slugifyHypothesis } from "./onboarding.ts";
import { getAttachedLabWorkspaceDirs, loadPatchStore } from "./patch-store.ts";
import { findWorkspaceRoot, type LoadedWorkspace, loadWorkspace } from "./workspace.ts";

export interface BundleHtmlOptions {
  readonly workspaceDir?: string | undefined;
  readonly patchRef?: string | undefined;
  readonly runRef?: string | undefined;
  readonly sets?: readonly string[] | undefined;
  readonly title?: string | undefined;
  readonly outPath?: string | undefined;
  readonly webDistDir?: string | undefined;
  readonly patchRegistryDir?: string | undefined;
  readonly open?: boolean | undefined;
}

export interface BundleHtmlOutput {
  readonly ok: boolean;
  readonly outPath: string;
  readonly sizeBytes: number;
  readonly title: string;
  readonly activePatchId: string;
  readonly activePatchDigest: string;
  readonly bundleDigest: string;
  readonly attachedLabs: readonly string[];
  readonly workspaceDir: string | null;
  readonly runSlug: string | null;
  readonly embeddedPlugins: {
    readonly chains: readonly string[];
    readonly stages: readonly string[];
    readonly checks: readonly string[];
  };
  readonly openedInBrowser: boolean;
}

interface StandaloneWorkspaceManifest {
  readonly name: string;
  readonly workspaceDir: string;
  readonly manifestVersion: number;
  readonly standalone: true;
  readonly activePatchId: string;
  readonly patchDigest: string;
  readonly attachedLabs: readonly string[];
  readonly runSlug?: string;
  readonly hypothesis?: string;
  readonly baselinePatch?: Readonly<Record<string, unknown>>;
  readonly chains: readonly string[];
  readonly stages: readonly string[];
  readonly checks: readonly string[];
  readonly insightsUrl: null;
  readonly warnings: readonly string[];
}

interface StandaloneBundlePayload {
  readonly formatVersion: 1;
  readonly generatedAt: string;
  readonly title: string;
  readonly activePatchId: string;
  readonly activePatchDigest: string;
  readonly bundleDigest: string;
  readonly attachedLabs: readonly string[];
  readonly runSlug?: string;
  readonly hypothesis?: string;
  readonly baselineSettings: SettingsDocument;
  readonly insights: unknown;
  readonly workspaceManifest: StandaloneWorkspaceManifest;
  readonly patchSnapshot: {
    readonly activePatchId: string;
    readonly activePatchDigest: string;
    readonly attachedLabs: readonly string[];
    readonly gitSha: string | null;
    readonly settingsPatch: ReturnType<typeof diffSettingsToPatch>;
  };
}

const DEFAULT_INSIGHTS_JSON_PATH = fileURLToPath(
  new URL("../../../configs/insights.json", import.meta.url),
);

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function escapeInlineScriptEnd(scriptText: string): string {
  return scriptText.replace(/<\/script/gi, "<\\/script");
}

/**
 * Zero-dependency fallback ESM -> CJS converter for browser-transpiled workspace plugins
 * when optional `typescript` is unavailable (e.g., published standalone `npm install bcas`).
 */
export function convertPluginEsmToCjsFallback(esmCode: string): string {
  let code = esmCode;
  let impCounter = 0;

  // Strip lingering type-only imports if any
  code = code.replace(/^\s*import\s+type\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\s*$/gm, "");

  // import * as ns from "spec";
  code = code.replace(
    /^\s*import\s+\*\s+as\s+([A-Za-z_$][\w$]*)\s+from\s+(["'])([^"']+)\2\s*;?\s*$/gm,
    (_m, ns: string, _q: string, spec: string) =>
      `const ${ns} = __bcasImport(${JSON.stringify(spec)});`,
  );

  // import def, { a, b as c } from "spec";
  code = code.replace(
    /^\s*import\s+([A-Za-z_$][\w$]*)\s*,\s*\{([\s\S]*?)\}\s+from\s+(["'])([^"']+)\3\s*;?\s*$/gm,
    (_m, defName: string, namedRaw: string, _q: string, spec: string) => {
      const tmp = `__imp_${++impCounter}`;
      const bindings = namedRaw
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && !s.startsWith("type "))
        .map((s) => s.replace(/^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/, "$1: $2"));
      const parts = [
        `const ${tmp} = __bcasImport(${JSON.stringify(spec)});`,
        `const ${defName} = ${tmp}.default ?? ${tmp};`,
      ];
      if (bindings.length > 0) {
        parts.push(`const { ${bindings.join(", ")} } = ${tmp};`);
      }
      return parts.join(" ");
    },
  );

  // import { a, b as c } from "spec";
  code = code.replace(
    /^\s*import\s+\{([\s\S]*?)\}\s+from\s+(["'])([^"']+)\2\s*;?\s*$/gm,
    (_m, namedRaw: string, _q: string, spec: string) => {
      const bindings = namedRaw
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && !s.startsWith("type "))
        .map((s) => s.replace(/^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/, "$1: $2"));
      if (bindings.length === 0) {
        return `__bcasImport(${JSON.stringify(spec)});`;
      }
      return `const { ${bindings.join(", ")} } = __bcasImport(${JSON.stringify(spec)});`;
    },
  );

  // import def from "spec";
  code = code.replace(
    /^\s*import\s+([A-Za-z_$][\w$]*)\s+from\s+(["'])([^"']+)\2\s*;?\s*$/gm,
    (_m, defName: string, _q: string, spec: string) => {
      const tmp = `__imp_${++impCounter}`;
      return `const ${tmp} = __bcasImport(${JSON.stringify(spec)}); const ${defName} = ${tmp}.default ?? ${tmp};`;
    },
  );

  // Side-effect import "spec";
  code = code.replace(
    /^\s*import\s+(["'])([^"']+)\1\s*;?\s*$/gm,
    (_m, _q: string, spec: string) => `__bcasImport(${JSON.stringify(spec)});`,
  );

  const tailExports: string[] = [];

  code = code.replace(/^\s*export\s+default\s+/gm, "exports.default = ");

  code = code.replace(
    /^\s*export\s+async\s+function\s+([A-Za-z_$][\w$]*)\b/gm,
    (_m, name: string) => {
      tailExports.push(`exports.${name} = ${name};`);
      return `async function ${name}`;
    },
  );

  code = code.replace(/^\s*export\s+function\s+([A-Za-z_$][\w$]*)\b/gm, (_m, name: string) => {
    tailExports.push(`exports.${name} = ${name};`);
    return `function ${name}`;
  });

  code = code.replace(/^\s*export\s+class\s+([A-Za-z_$][\w$]*)\b/gm, (_m, name: string) => {
    tailExports.push(`exports.${name} = ${name};`);
    return `class ${name}`;
  });

  code = code.replace(
    /^\s*export\s+(const|let|var)\s+([A-Za-z_$][\w$]*)\b/gm,
    (_m, decl: string, name: string) => {
      tailExports.push(`exports.${name} = ${name};`);
      return `${decl} ${name}`;
    },
  );

  code = code.replace(/^\s*export\s+\{([\s\S]*?)\}\s*;?\s*$/gm, (_m, listRaw: string) => {
    const assigns = listRaw
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && !s.startsWith("type "))
      .map((s) => {
        const aliasMatch = s.match(/^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/);
        if (aliasMatch?.[1] && aliasMatch[2]) {
          return `exports.${aliasMatch[2]} = ${aliasMatch[1]};`;
        }
        return `exports.${s} = ${s};`;
      });
    return assigns.join(" ");
  });

  if (tailExports.length > 0) {
    code = `${code.trimEnd()}\n${tailExports.join("\n")}\n`;
  }
  return code;
}

/**
 * Convert transpiled browser ESM plugin source into a synchronous classic factory function:
 * `(function (__bcasImport) { const exports = {}; ...; return exports; })`.
 */
export function convertPluginEsmToFactory(jsCode: string, label = "plugin.js"): string {
  let cjsBody: string | null = null;
  try {
    const req = createRequire(import.meta.url);
    const tsMod = req("typescript") as {
      ModuleKind: { CommonJS: number };
      ScriptTarget: { ES2022: number };
      transpileModule: (
        input: string,
        opts: Record<string, unknown>,
      ) => { readonly outputText: string };
    };
    const out = tsMod.transpileModule(jsCode, {
      fileName: label,
      compilerOptions: {
        target: tsMod.ScriptTarget.ES2022,
        module: tsMod.ModuleKind.CommonJS,
        allowJs: true,
        esModuleInterop: false,
      },
    });
    // Rewrite CommonJS require("<spec>") emitted by TypeScript to __bcasImport("<spec>")
    cjsBody = out.outputText.replace(
      /\brequire\s*\(\s*(["'])([^"']+)\1\s*\)/g,
      (_m, _q: string, spec: string) => `__bcasImport(${JSON.stringify(spec)})`,
    );
  } catch {
    cjsBody = null;
  }

  if (cjsBody === null) {
    cjsBody = convertPluginEsmToCjsFallback(jsCode);
  }

  return `(function (__bcasImport) {\nconst exports = {};\n${cjsBody}\nreturn exports;\n})`;
}

function ensureStandaloneWebDist(explicitDir?: string): string {
  const distDir = resolveWebDistDir(explicitDir, true);
  const appBundle = join(distDir, "standalone", "app.bundle.js");
  const workerBundle = join(distDir, "standalone", "worker.bundle.js");

  if (!existsSync(appBundle) || !existsSync(workerBundle)) {
    const moduleDir = dirname(fileURLToPath(import.meta.url));
    const buildCandidates = [
      resolve(moduleDir, "../../web/scripts/build.ts"),
      resolve(process.cwd(), "packages/web/scripts/build.ts"),
    ];
    for (const scriptPath of buildCandidates) {
      if (existsSync(scriptPath)) {
        const res = spawnSync(process.execPath, [scriptPath], {
          encoding: "utf8",
          timeout: 60_000,
        });
        if (res.status !== 0) {
          throw new CliConfigError(
            `Failed to build standalone @bcas/web bundles: ${res.stderr || res.stdout}`,
            1,
          );
        }
        break;
      }
    }
  }

  const required = [
    join(distDir, "web", "index.html"),
    join(distDir, "web", "styles.css"),
    appBundle,
    workerBundle,
  ];
  for (const filePath of required) {
    if (!existsSync(filePath)) {
      throw new CliConfigError(
        `Missing required standalone web build asset: ${filePath}. Run "npm run build:web" first.`,
        1,
      );
    }
  }
  return distDir;
}

function readWorkspaceMeta(dir: string): {
  readonly name: string;
  readonly pluginDirs: {
    readonly chains: string;
    readonly stages: string;
    readonly checks: string;
  };
  readonly baselinePatch?: Readonly<Record<string, unknown>> | undefined;
} {
  const defaults = { chains: "chains", stages: "stages", checks: "checks" };
  let name = basename(dir);
  let pluginDirs = defaults;
  let baselinePatch: Readonly<Record<string, unknown>> | undefined;
  const cfgPath = join(dir, "bcas.config.json");
  if (existsSync(cfgPath)) {
    const raw = JSON.parse(readFileSync(cfgPath, "utf8")) as unknown;
    if (isPlainObject(raw)) {
      if (typeof raw.name === "string" && raw.name.trim()) {
        name = raw.name.trim();
      }
      if (isPlainObject(raw.pluginDirs)) {
        pluginDirs = {
          chains:
            typeof raw.pluginDirs.chains === "string" && raw.pluginDirs.chains.trim()
              ? raw.pluginDirs.chains
              : defaults.chains,
          stages:
            typeof raw.pluginDirs.stages === "string" && raw.pluginDirs.stages.trim()
              ? raw.pluginDirs.stages
              : defaults.stages,
          checks:
            typeof raw.pluginDirs.checks === "string" && raw.pluginDirs.checks.trim()
              ? raw.pluginDirs.checks
              : defaults.checks,
        };
      }
      if (isPlainObject(raw.baselinePatch)) {
        baselinePatch = raw.baselinePatch;
      }
    }
  }
  return { name, pluginDirs, baselinePatch };
}

function applyBaselinePatchToSettings(
  settings: SettingsDocument,
  baselinePatch: Readonly<Record<string, unknown>>,
): void {
  if (!isPlainObject(baselinePatch.world)) return;
  const wPatch = baselinePatch.world;
  if (isPlainObject(wPatch.p)) {
    Object.assign(settings.world.p as unknown as Record<string, unknown>, wPatch.p);
  }
  if (isPlainObject(wPatch.ext)) {
    const nextExt: Record<string, Record<string, number | boolean | string>> = {
      ...(settings.world.ext ?? {}),
    };
    for (const [cid, vals] of Object.entries(wPatch.ext)) {
      if (isPlainObject(vals)) {
        nextExt[cid] = {
          ...(nextExt[cid] ?? {}),
          ...(vals as Record<string, number | boolean | string>),
        };
      }
    }
    settings.world.ext = nextExt;
  }
}

function loadInsightsForBundle(workspaceDir: string | null): unknown {
  if (workspaceDir) {
    const wsInsights = join(workspaceDir, "ledger", "insights.json");
    if (existsSync(wsInsights)) {
      try {
        return JSON.parse(readFileSync(wsInsights, "utf8"));
      } catch {
        // Fallback below
      }
    }
  }
  if (existsSync(DEFAULT_INSIGHTS_JSON_PATH)) {
    try {
      return JSON.parse(readFileSync(DEFAULT_INSIGHTS_JSON_PATH, "utf8"));
    } catch {
      // Fallback below
    }
  }
  return createDefaultInsightsDocument();
}

/**
 * Render a detached, single-file interactive BCAS HTML simulator containing `@bcas/web`,
 * resolved federated patch settings, insights, and transpiled workspace/attached-lab plugins.
 */
export async function renderStandaloneHtml(options: BundleHtmlOptions = {}): Promise<{
  readonly html: string;
  readonly meta: Omit<BundleHtmlOutput, "ok" | "outPath" | "sizeBytes" | "openedInBrowser">;
}> {
  const store = loadPatchStore(options.patchRegistryDir);
  let workspaceDir = options.workspaceDir
    ? resolve(options.workspaceDir)
    : options.patchRef
      ? null
      : findWorkspaceRoot(process.cwd());

  let corePatchId = store.registry.activePatchId;
  let attachedLabIds: readonly string[] = [...store.registry.attachedLabs];
  let resolvedPatch: BcasPatch | undefined;

  if (options.patchRef) {
    try {
      const resolved = resolvePatchRef(options.patchRef, store.registry, store.patchMap);
      resolvedPatch = resolved.patch;
    } catch (err) {
      if (err instanceof PatchAmbiguityError) throw err;
      if (err instanceof PatchResolutionError) throw new CliConfigError(err.message, 1);
      throw err;
    }
    if (resolvedPatch.patchKind === "lab") {
      corePatchId = resolvedPatch.basePatchId ?? store.registry.activePatchId;
      attachedLabIds = [resolvedPatch.id];
      if (
        !options.workspaceDir &&
        resolvedPatch.plugins?.workspaceDir &&
        existsSync(resolvedPatch.plugins.workspaceDir)
      ) {
        workspaceDir = resolve(resolvedPatch.plugins.workspaceDir);
      }
    } else {
      corePatchId = resolvedPatch.id;
    }
  }

  const corePatch = store.patchMap.get(corePatchId);
  if (!corePatch) {
    throw new CliConfigError(`Patch "${corePatchId}" not found in patch store.`, 1);
  }

  const stackRes = resolvePatchStack(
    createDefaultSettings(),
    store.patchMap,
    corePatchId,
    attachedLabIds,
  );
  if (!stackRes.validation.valid) {
    throw new CliConfigError(
      `Resolved patch stack is invalid: ${stackRes.validation.issues[0]?.message ?? "invalid settings"}`,
      1,
    );
  }

  let settings = structuredClone(stackRes.settings);
  let loadedWs: LoadedWorkspace | undefined;
  let wsName = resolvedPatch?.title ?? corePatch.title;
  let wsBaselinePatch: Readonly<Record<string, unknown>> | undefined;

  if (workspaceDir) {
    loadedWs = await loadWorkspace(workspaceDir, {
      includeAttachedLabs: !options.patchRef,
      patchRegistryDir: options.patchRegistryDir,
    });
    const meta = readWorkspaceMeta(workspaceDir);
    wsName = meta.name;
    wsBaselinePatch = meta.baselinePatch;
    if (wsBaselinePatch) {
      applyBaselinePatchToSettings(settings, wsBaselinePatch);
    }
  }

  let runSlug: string | null = null;
  let hypothesis: string | undefined;
  if (options.runRef) {
    const artifact = loadLedgerArtifact(options.runRef, loadedWs);
    settings = applySettingsPatch(settings, artifact.configPatch);
    runSlug = artifact.slug;
    hypothesis = artifact.hypothesis ?? undefined;
  }

  if (options.sets && options.sets.length > 0) {
    settings = applySetOverrides(settings, options.sets, loadedWs).settings;
  }

  // Collect plugin directories (attached labs + active workspace, deduplicated)
  const pluginDirsToEmbed: string[] = [];
  const seenDirs = new Set<string>();
  const addPluginDir = (dir: string | undefined): void => {
    if (!dir) return;
    const abs = resolve(dir);
    if (!existsSync(abs) || seenDirs.has(abs)) return;
    seenDirs.add(abs);
    pluginDirsToEmbed.push(abs);
  };

  if (options.patchRef) {
    for (const labId of attachedLabIds) {
      addPluginDir(store.patchMap.get(labId)?.plugins?.workspaceDir);
    }
  } else {
    for (const item of getAttachedLabWorkspaceDirs(options.patchRegistryDir)) {
      addPluginDir(item.workspaceDir);
    }
  }
  if (workspaceDir) {
    addPluginDir(workspaceDir);
  }

  const embeddedSnippets: string[] = [];
  const embeddedIds = { chains: [] as string[], stages: [] as string[], checks: [] as string[] };
  const pluginSourceDigests: string[] = [];
  const seenFiles = new Set<string>();
  const kindMap = [
    { dirKey: "chains" as const, singular: "chain" as const },
    { dirKey: "stages" as const, singular: "stage" as const },
    { dirKey: "checks" as const, singular: "check" as const },
  ];

  for (const dir of pluginDirsToEmbed) {
    const wsMeta = readWorkspaceMeta(dir);
    for (const entry of kindMap) {
      const files = listPluginSourceFiles(resolve(dir, wsMeta.pluginDirs[entry.dirKey]));
      for (const filePath of files) {
        const absFile = resolve(filePath);
        if (seenFiles.has(absFile)) continue;
        seenFiles.add(absFile);
        const transpiled = transpileWorkspacePlugin(absFile);
        if (!transpiled.ok) {
          throw new CliConfigError(`Cannot bundle plugin ${absFile}: ${transpiled.error}`, 1);
        }
        const factory = convertPluginEsmToFactory(transpiled.code, basename(absFile));
        const fileName = basename(absFile);
        embeddedSnippets.push(
          `(globalThis.__BCAS_EMBEDDED_PLUGINS__ = globalThis.__BCAS_EMBEDDED_PLUGINS__ || []).push(${JSON.stringify(
            { kind: entry.singular, fileName },
          ).slice(0, -1)}, load: ${factory} });`,
        );
        embeddedIds[entry.dirKey].push(fileName);
        pluginSourceDigests.push(`${entry.dirKey}:${fileName}:${transpiled.code}`);
      }
    }
  }

  const title =
    options.title?.trim() ||
    (runSlug ? `${wsName} — ${runSlug}` : `${wsName} — BCAS Detached Simulator`);

  const bundleDigest = createHash("sha256")
    .update(
      JSON.stringify({
        activePatchId: corePatch.id,
        activePatchDigest: corePatch.contentDigest,
        attachedLabs: attachedLabIds,
        settings,
        pluginSourceDigests,
      }),
    )
    .digest("hex");

  const insights = loadInsightsForBundle(workspaceDir);
  const prov = getGitProvenance(workspaceDir ?? process.cwd());

  const payload: StandaloneBundlePayload = {
    formatVersion: 1,
    generatedAt: new Date().toISOString(),
    title,
    activePatchId: corePatch.id,
    activePatchDigest: corePatch.contentDigest,
    bundleDigest,
    attachedLabs: [...attachedLabIds],
    ...(runSlug ? { runSlug } : {}),
    ...(hypothesis ? { hypothesis } : {}),
    baselineSettings: settings,
    insights,
    workspaceManifest: {
      name: wsName,
      workspaceDir: workspaceDir ?? "(detached)",
      manifestVersion: 1,
      standalone: true,
      activePatchId: corePatch.id,
      patchDigest: corePatch.contentDigest,
      attachedLabs: [...attachedLabIds],
      ...(runSlug ? { runSlug } : {}),
      ...(hypothesis ? { hypothesis } : {}),
      ...(wsBaselinePatch ? { baselinePatch: wsBaselinePatch } : {}),
      chains: [],
      stages: [],
      checks: [],
      insightsUrl: null,
      warnings: [],
    },
    patchSnapshot: {
      activePatchId: corePatch.id,
      activePatchDigest: corePatch.contentDigest,
      attachedLabs: [...attachedLabIds],
      gitSha: prov.gitSha,
      settingsPatch: diffSettingsToPatch(createDefaultSettings(), settings),
    },
  };

  const webDistDir = ensureStandaloneWebDist(options.webDistDir);
  const indexHtml = readFileSync(join(webDistDir, "web", "index.html"), "utf8");
  const stylesCss = readFileSync(join(webDistDir, "web", "styles.css"), "utf8");
  const appBundleJs = readFileSync(join(webDistDir, "standalone", "app.bundle.js"), "utf8");
  const workerBundleJs = readFileSync(join(webDistDir, "standalone", "worker.bundle.js"), "utf8");

  const combinedWorkerJs =
    embeddedSnippets.length > 0
      ? `${workerBundleJs}\n${embeddedSnippets.join("\n")}\n`
      : workerBundleJs;

  const safeDataJson = JSON.stringify(payload).replaceAll("<", "\\u003c");
  const injectedScripts = [
    `<script type="application/json" id="bcas-standalone-data">${safeDataJson}</script>`,
    `<script type="text/plain" id="bcas-worker-source">${escapeInlineScriptEnd(combinedWorkerJs)}</script>`,
    `<script>${escapeInlineScriptEnd(appBundleJs)}</script>`,
  ].join("\n  ");

  let html = indexHtml;
  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(title)}</title>`);
  html = html.replace(
    /<link\s+rel="stylesheet"\s+href="\.\/styles\.css"\s*\/?>/i,
    () => `<style>\n${stylesCss}\n  </style>`,
  );
  html = html.replace(
    /<script\s+type="module"\s+src="\.\/app\.js"\s*><\/script>/i,
    () => injectedScripts,
  );

  return {
    html,
    meta: {
      title,
      activePatchId: corePatch.id,
      activePatchDigest: corePatch.contentDigest,
      bundleDigest,
      attachedLabs: [...attachedLabIds],
      workspaceDir,
      runSlug,
      embeddedPlugins: embeddedIds,
    },
  };
}

/**
 * CLI command handler for `bcas bundle` and `bcas patch export-html`.
 * Writes a self-contained detached HTML file and optionally opens it in the browser.
 */
export async function runBundleHtmlCommand(
  options: BundleHtmlOptions = {},
): Promise<CommandOutcome<BundleHtmlOutput>> {
  const { html, meta } = await renderStandaloneHtml(options);

  const defaultBaseSlug = slugifyHypothesis(
    meta.runSlug ?? (meta.workspaceDir ? basename(meta.workspaceDir) : meta.activePatchId),
  );
  const outPath = resolve(
    options.outPath ??
      (meta.workspaceDir
        ? join(meta.workspaceDir, "ledger", "bundles", `${defaultBaseSlug}.html`)
        : `./${defaultBaseSlug}-detached.html`),
  );

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, html, "utf8");
  const sizeBytes = Buffer.byteLength(html, "utf8");
  const openedInBrowser = options.open ? openInBrowser(outPath) : false;

  const pluginTotal =
    meta.embeddedPlugins.chains.length +
    meta.embeddedPlugins.stages.length +
    meta.embeddedPlugins.checks.length;

  const lines: string[] = [
    `BCAS Detached Standalone HTML Written: ${outPath} (${(sizeBytes / (1024 * 1024)).toFixed(2)} MB)${openedInBrowser ? " (opened in browser)" : ""}`,
    `Patch     : ${meta.activePatchId}#${meta.activePatchDigest.slice(0, 8)}`,
    `Digest    : ${meta.bundleDigest.slice(0, 12)}`,
    `Labs      : ${meta.attachedLabs.length > 0 ? meta.attachedLabs.join(", ") : "(none)"}`,
    `Plugins   : ${pluginTotal} embedded (chains=${meta.embeddedPlugins.chains.length}, stages=${meta.embeddedPlugins.stages.length}, checks=${meta.embeddedPlugins.checks.length})`,
  ];
  if (meta.runSlug) {
    lines.push(`Run       : ${meta.runSlug}`);
  }

  return {
    exitCode: 0,
    text: `${lines.join("\n")}\n`,
    data: {
      ok: true,
      outPath,
      sizeBytes,
      ...meta,
      openedInBrowser,
    },
  };
}
