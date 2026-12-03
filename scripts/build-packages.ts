/**
 * Build publishable, zero-TS-in-node_modules npm packages into `dist-packages/{core,stages,cli,mcp,bcas}`
 * using the TypeScript compiler API with zero external bundler dependencies.
 * Keeps `packages/asterisk/src/*.ts` untouched for zero-build local development.
 */

import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export interface BuildPackagesOptions {
  readonly repoRoot?: string | undefined;
  readonly outDir?: string | undefined;
  readonly quiet?: boolean | undefined;
}

export interface BuildPackagesResult {
  readonly outDir: string;
  readonly packages: readonly string[];
  readonly emittedFilesCount: number;
  readonly elapsedMs: number;
}

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = resolve(SCRIPT_DIR, "..");
const PUBLISH_VERSION = "0.1.0";
const PACKAGE_NAMES = ["core", "stages", "cli", "mcp"] as const;

function toPosix(p: string): string {
  return p.replaceAll("\\", "/");
}

function collectRuntimeTsFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectRuntimeTsFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
      out.push(full);
    }
  }
  out.sort();
  return out;
}

function mapEmittedPath(emittedPath: string, packagesDir: string, outDir: string): string | null {
  const rel = toPosix(relative(packagesDir, emittedPath));
  const match = rel.match(/^(core|stages|cli|mcp)\/src\/(.+)$/);
  if (!match?.[1] || !match[2]) return null;
  return join(outDir, match[1], match[2]);
}

function writePublishablePackageJson(
  pkg: (typeof PACKAGE_NAMES)[number],
  srcPkgDir: string,
  destPkgDir: string,
): void {
  const raw = JSON.parse(readFileSync(join(srcPkgDir, "package.json"), "utf8")) as {
    name: string;
    version: string;
    type?: string;
    description?: string;
    bin?: Record<string, string>;
    dependencies?: Record<string, string>;
  };

  const deps: Record<string, string> = {};
  if (raw.dependencies) {
    for (const [k, v] of Object.entries(raw.dependencies)) {
      deps[k] = v === "*" ? `^${PUBLISH_VERSION}` : v;
    }
  }

  const bin: Record<string, string> = {};
  if (raw.bin) {
    for (const [cmd, target] of Object.entries(raw.bin)) {
      bin[cmd] = target.replace(/^\.\/src\//, "./").replace(/\.ts$/, ".js");
    }
  }

  const nextPkg: Record<string, unknown> = {
    name: raw.name,
    version: raw.version || PUBLISH_VERSION,
    private: false,
    type: "module",
    license: "MIT",
    description: raw.description ?? `BCAS (${raw.name}) Brain and Cognitive Aging Simulator module`,
    engines: { node: ">=22.0.0" },
    exports: {
      ".": {
        types: "./index.d.ts",
        default: "./index.js",
      },
    },
    ...(Object.keys(bin).length > 0 ? { bin } : {}),
    ...(Object.keys(deps).length > 0 ? { dependencies: deps } : {}),
  };

  writeFileSync(join(destPkgDir, "package.json"), `${JSON.stringify(nextPkg, null, 2)}\n`, "utf8");
  if (pkg === "cli" && existsSync(join(destPkgDir, "cli.js"))) {
    chmodSync(join(destPkgDir, "cli.js"), 0o755);
  }
  if (pkg === "mcp" && existsSync(join(destPkgDir, "server.js"))) {
    chmodSync(join(destPkgDir, "server.js"), 0o755);
  }
}

function buildUmbrellaPackage(outDir: string, skillsSrcDir: string): number {
  const bcasDir = join(outDir, "bcas");
  const binDir = join(bcasDir, "bin");
  mkdirSync(binDir, { recursive: true });

  const pkgJson = {
    name: "bcas",
    version: PUBLISH_VERSION,
    private: false,
    type: "module",
    license: "MIT",
    description:
      "Brain and Cognitive Aging Simulator — Science Mockup CLI, extensible chains/stages/checks, MCP server, and portable agent skill",
    engines: { node: ">=22.0.0" },
    exports: {
      ".": {
        types: "./index.d.ts",
        default: "./index.js",
      },
    },
    bin: {
      bcas: "./bin/bcas.js",
      "aging-check": "./bin/aging-check.js",
      "bcas-mcp": "./bin/bcas-mcp.js",
    },
    dependencies: {
      "@bcas/cli": `^${PUBLISH_VERSION}`,
      "@bcas/core": `^${PUBLISH_VERSION}`,
      "@bcas/mcp": `^${PUBLISH_VERSION}`,
      "@bcas/stages": `^${PUBLISH_VERSION}`,
    },
  };
  writeFileSync(join(bcasDir, "package.json"), `${JSON.stringify(pkgJson, null, 2)}\n`, "utf8");

  const indexJs = [
    'export * from "@bcas/core";',
    'export * as stages from "@bcas/stages";',
    'export * as cli from "@bcas/cli";',
    'export * as mcp from "@bcas/mcp";',
    "",
  ].join("\n");
  writeFileSync(join(bcasDir, "index.js"), indexJs, "utf8");
  writeFileSync(join(bcasDir, "index.d.ts"), indexJs, "utf8");

  const cliBin = [
    "#!/usr/bin/env node",
    'import { runCliAsync } from "@bcas/cli";',
    "process.exitCode = await runCliAsync(process.argv.slice(2));",
    "",
  ].join("\n");
  writeFileSync(join(binDir, "bcas.js"), cliBin, "utf8");
  writeFileSync(join(binDir, "aging-check.js"), cliBin, "utf8");
  chmodSync(join(binDir, "bcas.js"), 0o755);
  chmodSync(join(binDir, "aging-check.js"), 0o755);

  const mcpBin = [
    "#!/usr/bin/env node",
    'import { startMcpStdioServerAsync } from "@bcas/mcp";',
    "await startMcpStdioServerAsync(process.argv.slice(2));",
    "",
  ].join("\n");
  writeFileSync(join(binDir, "bcas-mcp.js"), mcpBin, "utf8");
  chmodSync(join(binDir, "bcas-mcp.js"), 0o755);

  if (existsSync(skillsSrcDir)) {
    cpSync(skillsSrcDir, join(bcasDir, "skills", "bcas"), { recursive: true });
  }

  return 7;
}

export function buildPackages(options: BuildPackagesOptions = {}): BuildPackagesResult {
  const t0 = performance.now();
  const repoRoot = resolve(options.repoRoot ?? DEFAULT_REPO_ROOT);
  const packagesDir = join(repoRoot, "packages");
  const outDir = resolve(options.outDir ?? join(repoRoot, "dist-packages"));

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  const inputFiles: string[] = [];
  for (const pkg of PACKAGE_NAMES) {
    inputFiles.push(...collectRuntimeTsFiles(join(packagesDir, pkg, "src")));
  }

  const compilerOptions: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2024,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true,
    noUncheckedIndexedAccess: true,
    exactOptionalPropertyTypes: true,
    noImplicitOverride: true,
    noFallthroughCasesInSwitch: true,
    noUnusedLocals: true,
    noUnusedParameters: true,
    isolatedModules: true,
    verbatimModuleSyntax: true,
    erasableSyntaxOnly: true,
    allowImportingTsExtensions: true,
    rewriteRelativeImportExtensions: true,
    skipLibCheck: true,
    declaration: true,
    declarationMap: false,
    sourceMap: false,
    rootDir: packagesDir,
    outDir: packagesDir,
  };

  const host = ts.createCompilerHost(compilerOptions);
  let emittedFilesCount = 0;
  host.writeFile = (fileName, data) => {
    const dest = mapEmittedPath(fileName, packagesDir, outDir);
    if (!dest) return;
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, data, "utf8");
    emittedFilesCount++;
  };

  const program = ts.createProgram(inputFiles, compilerOptions, host);
  const emitRes = program.emit();
  const diagnostics = [...ts.getPreEmitDiagnostics(program), ...emitRes.diagnostics];
  if (diagnostics.length > 0) {
    const formatted = ts.formatDiagnosticsWithColorAndContext(diagnostics, {
      getCurrentDirectory: () => repoRoot,
      getCanonicalFileName: (f) => f,
      getNewLine: () => "\n",
    });
    throw new Error(`Package build failed:\n${formatted}`);
  }

  const skillsSrcDir = join(repoRoot, "skills", "bcas");
  for (const pkg of PACKAGE_NAMES) {
    const srcPkgDir = join(packagesDir, pkg);
    const destPkgDir = join(outDir, pkg);
    mkdirSync(destPkgDir, { recursive: true });
    writePublishablePackageJson(pkg, srcPkgDir, destPkgDir);
    if (pkg === "cli" && existsSync(skillsSrcDir)) {
      cpSync(skillsSrcDir, join(destPkgDir, "skills", "bcas"), { recursive: true });
    }
  }

  emittedFilesCount += buildUmbrellaPackage(outDir, skillsSrcDir);

  const elapsedMs = performance.now() - t0;
  if (!options.quiet) {
    process.stdout.write(
      `Built ${PACKAGE_NAMES.length + 1} publishable packages (${emittedFilesCount} files) into ${outDir} in ${elapsedMs.toFixed(1)} ms\n`,
    );
  }

  return {
    outDir,
    packages: [...PACKAGE_NAMES, "bcas"],
    emittedFilesCount,
    elapsedMs,
  };
}

function isExecutedDirectly(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return resolve(entry) === resolve(fileURLToPath(import.meta.url));
}

if (isExecutedDirectly()) {
  buildPackages();
}
