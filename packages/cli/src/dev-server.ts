/**
 * Zero-dependency local dev server (`bcas dev --workspace <dir>`) that serves the
 * `@bcas/web` zero-bundler SPA alongside live on-the-fly transpiled lab workspace
 * plugins (`chains/`, `stages/`, `checks/`), `bcas.config.json` patches, and `ledger/insights.json`.
 */

import { spawnSync } from "node:child_process";
import { existsSync, type FSWatcher, readdirSync, readFileSync, statSync, watch } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { builtinModules, stripTypeScriptTypes } from "node:module";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPatchStore, PATCH_REGISTRY_FILENAME, resolvePatchRegistryDir } from "./patch-store.ts";

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

const NODE_BUILTINS = new Set<string>(
  builtinModules.flatMap((m) => [m, m.startsWith("node:") ? m.slice(5) : `node:${m}`]),
);

const PLUGIN_KINDS = ["chains", "stages", "checks"] as const;
export type WorkspacePluginKind = (typeof PLUGIN_KINDS)[number];

export interface DevWorkspaceManifest {
  readonly name: string;
  readonly workspaceDir: string;
  readonly manifestVersion: number;
  readonly activePatchId?: string | undefined;
  readonly attachedLabs?: readonly string[] | undefined;
  readonly baselinePatch?: Readonly<Record<string, unknown>>;
  readonly chains: readonly string[];
  readonly stages: readonly string[];
  readonly checks: readonly string[];
  readonly insightsUrl: string | null;
  readonly warnings: readonly string[];
}

export type TranspilePluginResult =
  | { readonly ok: true; readonly code: string; readonly sourcePath: string }
  | { readonly ok: false; readonly error: string; readonly sourcePath: string };

export interface DevHttpRequestLike {
  readonly method?: string | undefined;
  readonly url?: string | undefined;
}

export interface DevHttpResponseLike {
  writeHead(statusCode: number, headers: Readonly<Record<string, string | number>>): unknown;
  end(chunk?: string | Buffer): unknown;
}

export interface StandaloneHtmlExportResult {
  readonly html: string;
  readonly fileName: string;
}

export interface DevServerContext {
  readonly workspaceDir: string;
  readonly webDistDir: string;
  readonly getManifestVersion: () => number;
  readonly renderStandaloneHtml?:
    | (() => StandaloneHtmlExportResult | Promise<StandaloneHtmlExportResult>)
    | undefined;
}

export interface StartWorkspaceDevServerOptions {
  readonly workspaceDir: string;
  readonly webDistDir?: string | undefined;
  readonly host?: string | undefined;
  readonly port?: number | undefined;
  readonly ensureWebBuilt?: boolean | undefined;
  readonly renderStandaloneHtml?:
    | (() => StandaloneHtmlExportResult | Promise<StandaloneHtmlExportResult>)
    | undefined;
}

export interface RunningWorkspaceDevServer {
  readonly server: Server;
  readonly url: string;
  readonly workspaceDir: string;
  readonly webDistDir: string;
  readonly close: () => Promise<void>;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isNodeOnlySpecifier(specifier: string): boolean {
  if (specifier.startsWith("node:")) return true;
  return NODE_BUILTINS.has(specifier);
}

function rewriteBrowserSpecifier(specifier: string): string {
  if (specifier === "@bcas/core") return "/core/index.js";
  if (specifier === "@bcas/stages") return "/stages/index.js";
  if (specifier === "@bcas/web") return "/web/index.js";
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && /\.m?ts$/.test(specifier)) {
    return specifier.replace(/\.m?ts$/, ".js");
  }
  return specifier;
}

/**
 * Transpile a workspace TypeScript/ESM plugin on-the-fly for browser Web Worker execution
 * using Node's built-in `stripTypeScriptTypes` (zero external dependencies).
 * Rewrites `@bcas/*` specifiers to `/core/index.js`, `/stages/index.js`, `/web/index.js`
 * and rejects Node-only imports (`node:*` / Node built-ins) to guarantee browser parity.
 */
export function transpileWorkspacePlugin(filePath: string): TranspilePluginResult {
  const absPath = resolve(filePath);
  if (!existsSync(absPath)) {
    return { ok: false, error: `Plugin file not found: ${absPath}`, sourcePath: absPath };
  }

  let source: string;
  try {
    source = readFileSync(absPath, "utf8");
  } catch (err: unknown) {
    return {
      ok: false,
      error: `Failed to read plugin: ${err instanceof Error ? err.message : String(err)}`,
      sourcePath: absPath,
    };
  }

  let jsCode = source;
  const ext = extname(absPath).toLowerCase();
  if (ext === ".ts" || ext === ".mts") {
    try {
      jsCode = stripTypeScriptTypes(source, { mode: "strip" });
    } catch (err: unknown) {
      return {
        ok: false,
        error: `TypeScript strip failed in ${basename(absPath)}: ${err instanceof Error ? err.message : String(err)}`,
        sourcePath: absPath,
      };
    }
  }

  let blockedError: string | null = null;
  const handleSpec = (spec: string): string => {
    if (isNodeOnlySpecifier(spec)) {
      blockedError ??= `Plugin "${basename(absPath)}" imports Node-only module "${spec}", which is not supported in browser Web Workers.`;
      return spec;
    }
    return rewriteBrowserSpecifier(spec);
  };

  // Rewrite static `import ... from "..."`, `export ... from "..."`, bare `import "..."`, and dynamic `import("...")`
  jsCode = jsCode.replace(
    /(\b(?:import|export)\b[^;'"`\n]*?\bfrom\s*)(["'])([^"']+)\2/g,
    (_m, prefix: string, quote: string, spec: string) =>
      `${prefix}${quote}${handleSpec(spec)}${quote}`,
  );
  jsCode = jsCode.replace(
    /(\bimport\s*)(["'])([^"']+)\2/g,
    (_m, prefix: string, quote: string, spec: string) =>
      `${prefix}${quote}${handleSpec(spec)}${quote}`,
  );
  jsCode = jsCode.replace(
    /(\bimport\s*\(\s*)(["'])([^"']+)\2(\s*\))/g,
    (_m, prefix: string, quote: string, spec: string, suffix: string) =>
      `${prefix}${quote}${handleSpec(spec)}${quote}${suffix}`,
  );

  if (blockedError !== null) {
    return { ok: false, error: blockedError, sourcePath: absPath };
  }

  return { ok: true, code: jsCode, sourcePath: absPath };
}

export function listPluginSourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const name = entry.name;
    if (name.endsWith(".test.ts") || name.endsWith(".test.js") || name.endsWith(".d.ts")) continue;
    if (
      name.endsWith(".ts") ||
      name.endsWith(".mts") ||
      name.endsWith(".js") ||
      name.endsWith(".mjs")
    ) {
      files.push(join(dir, name));
    }
  }
  files.sort();
  return files;
}

function resolvePluginSourceForUrl(
  workspaceDir: string,
  kind: WorkspacePluginKind,
  requestedFile: string,
): string | null {
  if (!requestedFile || requestedFile.includes("/") || requestedFile.includes("\\")) {
    return null;
  }
  if (!requestedFile.endsWith(".js") || requestedFile.includes("..")) {
    return null;
  }
  const stem = requestedFile.slice(0, -3);
  if (!/^[A-Za-z0-9._-]+$/.test(stem)) return null;

  const kindDir = resolve(workspaceDir, kind);
  for (const ext of [".ts", ".mts", ".js", ".mjs"]) {
    const cand = resolve(kindDir, `${stem}${ext}`);
    if (cand.startsWith(`${kindDir}/`) || cand.startsWith(`${kindDir}\\`)) {
      if (existsSync(cand) && statSync(cand).isFile()) {
        return cand;
      }
    }
  }
  return null;
}

/** Build the live `/workspace/manifest.json` payload for a lab workspace directory. */
export function buildWorkspaceManifest(
  workspaceDir: string,
  manifestVersion = 1,
): DevWorkspaceManifest {
  const absWs = resolve(workspaceDir);
  let name = basename(absWs);
  let baselinePatch: Readonly<Record<string, unknown>> | undefined;
  const warnings: string[] = [];

  const cfgPath = join(absWs, "bcas.config.json");
  if (existsSync(cfgPath)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(cfgPath, "utf8"));
      if (isPlainRecord(parsed)) {
        if (typeof parsed.name === "string" && parsed.name.trim()) {
          name = parsed.name.trim();
        }
        if (isPlainRecord(parsed.baselinePatch)) {
          baselinePatch = parsed.baselinePatch;
        }
      }
    } catch (err: unknown) {
      warnings.push(
        `Could not parse bcas.config.json: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const urlsByKind: Record<WorkspacePluginKind, string[]> = {
    chains: [],
    stages: [],
    checks: [],
  };

  for (const kind of PLUGIN_KINDS) {
    const files = listPluginSourceFiles(join(absWs, kind));
    for (const filePath of files) {
      const checked = transpileWorkspacePlugin(filePath);
      if (!checked.ok) {
        warnings.push(checked.error);
        continue;
      }
      const jsName = `${basename(filePath).replace(/\.(?:m?ts|m?js)$/, "")}.js`;
      urlsByKind[kind].push(`/workspace/plugins/${kind}/${jsName}?v=${manifestVersion}`);
    }
  }

  const insightsFile = join(absWs, "ledger", "insights.json");
  const insightsUrl = existsSync(insightsFile) ? "/workspace/ledger/insights.json" : null;

  let activePatchId: string | undefined;
  let attachedLabs: readonly string[] | undefined;
  const patchDir = resolvePatchRegistryDir();
  if (existsSync(join(patchDir, PATCH_REGISTRY_FILENAME))) {
    try {
      const store = loadPatchStore(patchDir);
      activePatchId = store.registry.activePatchId;
      attachedLabs = store.registry.attachedLabs;
    } catch {
      // Non-fatal in dev-server manifest
    }
  }

  return {
    name,
    workspaceDir: absWs,
    manifestVersion,
    ...(activePatchId !== undefined ? { activePatchId } : {}),
    ...(attachedLabs !== undefined ? { attachedLabs } : {}),
    ...(baselinePatch !== undefined ? { baselinePatch } : {}),
    chains: urlsByKind.chains,
    stages: urlsByKind.stages,
    checks: urlsByKind.checks,
    insightsUrl,
    warnings,
  };
}

function sendText(
  res: DevHttpResponseLike,
  status: number,
  contentType: string,
  body: string | Buffer,
  isHead = false,
): void {
  const buf = typeof body === "string" ? Buffer.from(body, "utf8") : body;
  res.writeHead(status, {
    "Content-Type": contentType,
    "Content-Length": buf.byteLength,
    "Cache-Control": "no-store",
  });
  res.end(isHead ? undefined : buf);
}

function resolveStaticDistFile(distDir: string, pathname: string): string | null {
  const cleaned = pathname.replace(/^\/+/, "");
  const candidate = resolve(distDir, cleaned);
  if (
    candidate !== distDir &&
    !candidate.startsWith(`${distDir}/`) &&
    !candidate.startsWith(`${distDir}\\`)
  ) {
    return null;
  }
  if (!existsSync(candidate)) return null;
  const stats = statSync(candidate);
  if (stats.isDirectory()) {
    const idx = join(candidate, "index.html");
    return existsSync(idx) ? idx : null;
  }
  return stats.isFile() ? candidate : null;
}

/**
 * Handle a single HTTP request for `bcas dev --workspace` (pure & directly unit-testable).
 */
export function handleWorkspaceDevRequest(
  req: DevHttpRequestLike,
  res: DevHttpResponseLike,
  ctx: DevServerContext,
): void {
  const method = req.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") {
    sendText(res, 405, "text/plain; charset=utf-8", "Method Not Allowed");
    return;
  }
  const isHead = method === "HEAD";

  let pathname = "/";
  try {
    const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    sendText(res, 400, "text/plain; charset=utf-8", "Bad Request");
    return;
  }

  // 1. Live workspace manifest
  if (pathname === "/workspace/manifest.json") {
    const manifest = buildWorkspaceManifest(ctx.workspaceDir, ctx.getManifestVersion());
    sendText(
      res,
      200,
      "application/json; charset=utf-8",
      JSON.stringify(manifest, null, 2),
      isHead,
    );
    return;
  }

  // 2. Workspace ledger insights
  if (pathname === "/workspace/ledger/insights.json") {
    const insPath = resolve(ctx.workspaceDir, "ledger", "insights.json");
    if (!existsSync(insPath)) {
      sendText(res, 404, "text/plain; charset=utf-8", "Workspace insights not found", isHead);
      return;
    }
    sendText(res, 200, "application/json; charset=utf-8", readFileSync(insPath), isHead);
    return;
  }

  // 2b. Detached standalone HTML export
  if (pathname === "/workspace/export-standalone.html") {
    if (!ctx.renderStandaloneHtml) {
      sendText(
        res,
        501,
        "text/plain; charset=utf-8",
        "Standalone HTML export is not configured on this server.",
        isHead,
      );
      return;
    }
    const writeHtml = (out: StandaloneHtmlExportResult): void => {
      const buf = Buffer.from(out.html, "utf8");
      const safeName = out.fileName.replace(/[^A-Za-z0-9._-]/g, "_");
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Length": buf.byteLength,
        "Content-Disposition": `attachment; filename="${safeName}"`,
        "Cache-Control": "no-store",
      });
      res.end(isHead ? undefined : buf);
    };
    try {
      const result = ctx.renderStandaloneHtml();
      if (typeof (result as Promise<StandaloneHtmlExportResult>).then === "function") {
        void (result as Promise<StandaloneHtmlExportResult>).then(writeHtml, (err: unknown) => {
          sendText(
            res,
            500,
            "text/plain; charset=utf-8",
            `Standalone HTML export failed: ${err instanceof Error ? err.message : String(err)}`,
            isHead,
          );
        });
      } else {
        writeHtml(result as StandaloneHtmlExportResult);
      }
    } catch (err: unknown) {
      sendText(
        res,
        500,
        "text/plain; charset=utf-8",
        `Standalone HTML export failed: ${err instanceof Error ? err.message : String(err)}`,
        isHead,
      );
    }
    return;
  }

  // 3. On-the-fly transpiled workspace plugin ESM
  if (pathname.startsWith("/workspace/plugins/")) {
    const rel = pathname.slice("/workspace/plugins/".length);
    const parts = rel.split("/");
    if (parts.length !== 2) {
      sendText(res, 404, "text/plain; charset=utf-8", "Not Found", isHead);
      return;
    }
    const [kindRaw, fileName] = parts;
    if (kindRaw !== "chains" && kindRaw !== "stages" && kindRaw !== "checks") {
      sendText(res, 404, "text/plain; charset=utf-8", "Not Found", isHead);
      return;
    }
    const sourcePath = resolvePluginSourceForUrl(ctx.workspaceDir, kindRaw, fileName ?? "");
    if (!sourcePath) {
      sendText(res, 404, "text/plain; charset=utf-8", "Plugin Not Found", isHead);
      return;
    }
    const compiled = transpileWorkspacePlugin(sourcePath);
    if (!compiled.ok) {
      sendText(res, 400, "text/plain; charset=utf-8", compiled.error, isHead);
      return;
    }
    sendText(res, 200, "text/javascript; charset=utf-8", compiled.code, isHead);
    return;
  }

  // 4. Static `@bcas/web` bundle routes
  if (pathname === "/" || pathname === "/index.html" || pathname === "/web") {
    res.writeHead(302, { Location: "/web/" });
    res.end();
    return;
  }

  const staticPath = resolveStaticDistFile(resolve(ctx.webDistDir), pathname);
  if (!staticPath) {
    sendText(res, 404, "text/plain; charset=utf-8", "Not Found", isHead);
    return;
  }

  const ext = extname(staticPath).toLowerCase();
  const mime = MIME_TYPES[ext] ?? "application/octet-stream";
  sendText(res, 200, mime, readFileSync(staticPath), isHead);
}

/** Locate (and optionally build) the `@bcas/web` static ESM distribution directory. */
export function resolveWebDistDir(explicitDir?: string, ensureBuilt = true): string {
  if (explicitDir) {
    return resolve(explicitDir);
  }
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(moduleDir, "../../web/dist"),
    resolve(process.cwd(), "packages/web/dist"),
  ];
  for (const cand of candidates) {
    if (existsSync(join(cand, "web", "index.html"))) {
      return cand;
    }
  }

  if (ensureBuilt) {
    const buildScripts = [
      resolve(moduleDir, "../../web/scripts/build.ts"),
      resolve(process.cwd(), "packages/web/scripts/build.ts"),
    ];
    for (const scriptPath of buildScripts) {
      if (existsSync(scriptPath)) {
        const res = spawnSync(process.execPath, [scriptPath], {
          encoding: "utf8",
          timeout: 60_000,
        });
        if (res.status !== 0) {
          throw new Error(`Failed to build @bcas/web bundle: ${res.stderr || res.stdout}`);
        }
        const builtDist = resolve(dirname(scriptPath), "../dist");
        if (existsSync(join(builtDist, "web", "index.html"))) {
          return builtDist;
        }
      }
    }
  }

  return candidates[0] ?? resolve(process.cwd(), "packages/web/dist");
}

/**
 * Start the local `127.0.0.1` workspace dev server for interactive browser preview.
 */
export function startWorkspaceDevServer(
  options: StartWorkspaceDevServerOptions,
): Promise<RunningWorkspaceDevServer> {
  const workspaceDir = resolve(options.workspaceDir);
  if (!existsSync(workspaceDir)) {
    return Promise.reject(new Error(`Workspace directory does not exist: ${workspaceDir}`));
  }
  const webDistDir = resolveWebDistDir(options.webDistDir, options.ensureWebBuilt ?? true);
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 4173;

  let manifestVersion = 1;
  const watchers: FSWatcher[] = [];
  const watchTargets = [
    join(workspaceDir, "chains"),
    join(workspaceDir, "stages"),
    join(workspaceDir, "checks"),
    join(workspaceDir, "bcas.config.json"),
  ];
  for (const target of watchTargets) {
    if (!existsSync(target)) continue;
    try {
      const w = watch(target, () => {
        manifestVersion++;
      });
      watchers.push(w);
    } catch {
      // Ignore watch errors on platforms/filesystems without watch support
    }
  }

  const ctx: DevServerContext = {
    workspaceDir,
    webDistDir,
    getManifestVersion: () => manifestVersion,
    renderStandaloneHtml:
      options.renderStandaloneHtml ??
      (async () => {
        const mod = await import("./bundle.ts");
        const rendered = await mod.renderStandaloneHtml({ workspaceDir, webDistDir });
        const slug =
          basename(workspaceDir)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "") || "bcas";
        return { html: rendered.html, fileName: `${slug}-detached.html` };
      }),
  };

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    handleWorkspaceDevRequest(req, res, ctx);
  });

  return new Promise((resolvePromise, rejectPromise) => {
    server.once("error", (err) => {
      for (const w of watchers) w.close();
      rejectPromise(err);
    });
    server.listen(port, host, () => {
      const addr = server.address();
      const boundPort = typeof addr === "object" && addr !== null ? addr.port : port;
      resolvePromise({
        server,
        url: `http://${host}:${boundPort}/web/`,
        workspaceDir,
        webDistDir,
        close: () =>
          new Promise<void>((done) => {
            for (const w of watchers) w.close();
            server.close(() => done());
          }),
      });
    });
  });
}
