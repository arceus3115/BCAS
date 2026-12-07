import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export interface WebBuildOptions {
  readonly repoRoot?: string;
  readonly outDir?: string;
  readonly quiet?: boolean;
}

export interface WebBuildResult {
  readonly outDir: string;
  readonly emittedJsFiles: readonly string[];
  readonly copiedAssetFiles: readonly string[];
  readonly elapsedMs: number;
}

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = resolve(SCRIPT_DIR, "../../..");

function toPosix(pathValue: string): string {
  return pathValue.replaceAll("\\", "/");
}

function collectRuntimeTsFiles(dir: string, out: string[] = []): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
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

function mapSourcePathToDistRelJs(sourceFilePath: string, packagesDir: string): string {
  const relFromPackages = toPosix(relative(packagesDir, sourceFilePath));
  const strippedSrc = relFromPackages.replace(/^([^/]+)\/src\//, "$1/");
  return strippedSrc.replace(/\.ts$/, ".js");
}

function mapEmittedPathToDistRel(emittedPath: string, outDir: string): string {
  const relFromOut = toPosix(relative(outDir, emittedPath));
  return relFromOut.replace(/^([^/]+)\/src\//, "$1/");
}

function resolveWorkspaceTargetDistRel(specifier: string): string | null {
  if (specifier === "@bcas/core") return "core/index.js";
  if (specifier === "@bcas/stages") return "stages/index.js";
  if (specifier === "@bcas/web") return "web/index.js";
  return null;
}

function createWorkspaceImportTransformer(
  packagesDir: string,
): ts.TransformerFactory<ts.SourceFile> {
  return (context: ts.TransformationContext) => {
    return (sourceFile: ts.SourceFile): ts.SourceFile => {
      const fromDistRel = mapSourcePathToDistRelJs(sourceFile.fileName, packagesDir);
      const fromDistDir = posix.dirname(fromDistRel);

      const rewriteSpecifier = (specText: string): string | null => {
        const targetDistRel = resolveWorkspaceTargetDistRel(specText);
        if (!targetDistRel) return null;
        let rel = posix.relative(fromDistDir, targetDistRel);
        if (!rel.startsWith(".")) {
          rel = `./${rel}`;
        }
        return rel;
      };

      const visit = (node: ts.Node): ts.Node => {
        if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
          const nextSpec = rewriteSpecifier(node.moduleSpecifier.text);
          if (nextSpec !== null) {
            return ts.factory.updateImportDeclaration(
              node,
              node.modifiers,
              node.importClause,
              ts.factory.createStringLiteral(nextSpec),
              node.attributes,
            );
          }
        }
        if (
          ts.isExportDeclaration(node) &&
          node.moduleSpecifier &&
          ts.isStringLiteral(node.moduleSpecifier)
        ) {
          const nextSpec = rewriteSpecifier(node.moduleSpecifier.text);
          if (nextSpec !== null) {
            return ts.factory.updateExportDeclaration(
              node,
              node.modifiers,
              node.isTypeOnly,
              node.exportClause,
              ts.factory.createStringLiteral(nextSpec),
              node.attributes,
            );
          }
        }
        if (
          ts.isCallExpression(node) &&
          node.expression.kind === ts.SyntaxKind.ImportKeyword &&
          node.arguments.length === 1
        ) {
          const arg0 = node.arguments[0];
          if (arg0 && ts.isStringLiteral(arg0)) {
            const nextSpec = rewriteSpecifier(arg0.text);
            if (nextSpec !== null) {
              return ts.factory.updateCallExpression(node, node.expression, node.typeArguments, [
                ts.factory.createStringLiteral(nextSpec),
              ]);
            }
          }
        }
        return ts.visitEachChild(node, visit, context);
      };

      return ts.visitNode(sourceFile, visit) as ts.SourceFile;
    };
  };
}

function assertNoDiagnostics(
  program: ts.Program,
  extraDiagnostics: readonly ts.Diagnostic[],
  repoRoot: string,
): void {
  const diagnostics = [...ts.getPreEmitDiagnostics(program), ...extraDiagnostics];
  if (diagnostics.length === 0) return;

  const formatted = ts.formatDiagnosticsWithColorAndContext(diagnostics, {
    getCurrentDirectory: () => repoRoot,
    getCanonicalFileName: (f) => f,
    getNewLine: () => "\n",
  });
  throw new Error(`TypeScript web build failed:\n${formatted}`);
}

function collectJsFiles(dir: string, out: string[] = []): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectJsFiles(full, out);
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
      out.push(full);
    }
  }
  out.sort();
  return out;
}

function verifyEmittedSpecifiers(jsFiles: readonly string[], outDir: string): void {
  for (const filePath of jsFiles) {
    const code = readFileSync(filePath, "utf8");
    const info = ts.preProcessFile(code, true, true);
    for (const imp of info.importedFiles) {
      const spec = imp.fileName;
      if (spec.startsWith("@bcas/")) {
        throw new Error(
          `Unresolved workspace specifier "${spec}" in ${toPosix(relative(outDir, filePath))}`,
        );
      }
      if (spec.endsWith(".ts") || spec.endsWith(".mts")) {
        throw new Error(
          `Unrewritten TypeScript specifier "${spec}" in ${toPosix(relative(outDir, filePath))}`,
        );
      }
    }
  }
}

function createStandaloneRequireTransformer(modId: string): ts.TransformerFactory<ts.SourceFile> {
  const fromDir = posix.dirname(modId);
  return (context: ts.TransformationContext) => {
    return (sourceFile: ts.SourceFile): ts.SourceFile => {
      const visit = (node: ts.Node): ts.Node => {
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === "require" &&
          node.arguments.length === 1
        ) {
          const arg0 = node.arguments[0];
          if (arg0 && ts.isStringLiteral(arg0)) {
            const spec = arg0.text;
            if (spec.startsWith("./") || spec.startsWith("../")) {
              const target = posix.normalize(posix.join(fromDir, spec));
              return ts.factory.createCallExpression(
                ts.factory.createIdentifier("__bcasReq"),
                undefined,
                [ts.factory.createStringLiteral(target)],
              );
            }
          }
        }
        return ts.visitEachChild(node, visit, context);
      };
      return ts.visitNode(sourceFile, visit) as ts.SourceFile;
    };
  };
}

function buildStandaloneIifeBundle(
  outDir: string,
  entryRelPath: string,
  isWorker: boolean,
): string {
  const seeds = [entryRelPath, "core/index.js", "stages/index.js", "web/index.js"];
  const queue: string[] = [];
  const seen = new Set<string>();
  const orderedIds: string[] = [];

  for (const s of seeds) {
    const norm = posix.normalize(s);
    if (!seen.has(norm) && existsSync(join(outDir, norm))) {
      seen.add(norm);
      queue.push(norm);
    }
  }

  while (queue.length > 0) {
    const modId = queue.shift();
    if (!modId) continue;
    orderedIds.push(modId);
    const fullPath = join(outDir, modId);
    if (!existsSync(fullPath)) {
      throw new Error(`Missing standalone module "${modId}" in ${outDir}`);
    }
    const code = readFileSync(fullPath, "utf8");
    const info = ts.preProcessFile(code, true, true);
    const dir = posix.dirname(modId);
    for (const imp of info.importedFiles) {
      const spec = imp.fileName;
      if (!spec.startsWith("./") && !spec.startsWith("../")) continue;
      const target = posix.normalize(posix.join(dir, spec));
      if (!seen.has(target)) {
        seen.add(target);
        queue.push(target);
      }
    }
  }

  const moduleEntries: string[] = [];
  for (const modId of orderedIds) {
    const fullPath = join(outDir, modId);
    const esmCode = readFileSync(fullPath, "utf8");
    const cjs = ts.transpileModule(esmCode, {
      fileName: modId,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        allowJs: true,
        esModuleInterop: false,
        removeComments: true,
      },
      transformers: {
        after: [createStandaloneRequireTransformer(modId)],
      },
    });
    moduleEntries.push(
      `${JSON.stringify(modId)}: function (exports, require, module) {\n${cjs.outputText}\n}`,
    );
  }

  const lines: string[] = [
    "(function () {",
    '  "use strict";',
    "  var __m = {",
    moduleEntries.map((entry) => `    ${entry}`).join(",\n"),
    "  };",
    "  var __c = {};",
    "  function __bcasReq(id) {",
    "    if (Object.prototype.hasOwnProperty.call(__c, id)) return __c[id].exports;",
    "    var fn = __m[id];",
    '    if (!fn) throw new Error("Missing standalone module: " + id);',
    "    var mod = { exports: {} };",
    "    __c[id] = mod;",
    "    fn(mod.exports, __bcasReq, mod);",
    "    return mod.exports;",
    "  }",
    "  var __bcasMap = {",
    '    "@bcas/core": "core/index.js",',
    '    "/core/index.js": "core/index.js",',
    '    "@bcas/stages": "stages/index.js",',
    '    "/stages/index.js": "stages/index.js",',
    '    "@bcas/web": "web/index.js",',
    '    "/web/index.js": "web/index.js"',
    "  };",
    "  globalThis.__bcasImport = function (spec) {",
    "    var target = __bcasMap[spec];",
    '    if (!target) throw new Error("Unsupported standalone import: " + spec);',
    "    return __bcasReq(target);",
    "  };",
  ];
  if (isWorker) {
    lines.push(
      "  globalThis.__BCAS_EMBEDDED_PLUGINS__ = globalThis.__BCAS_EMBEDDED_PLUGINS__ || [];",
    );
  }
  lines.push(`  __bcasReq(${JSON.stringify(entryRelPath)});`, "})();", "");
  return lines.join("\n");
}

/**
 * Compile `@bcas/core`, `@bcas/stages`, and `@bcas/web` to zero-bundler browser ESM JS
 * and copy static SPA HTML/CSS/config assets into `packages/web/dist/`.
 */
export function buildWeb(options: WebBuildOptions = {}): WebBuildResult {
  const t0 = performance.now();
  const repoRoot = resolve(options.repoRoot ?? DEFAULT_REPO_ROOT);
  const packagesDir = join(repoRoot, "packages");
  const webDir = join(packagesDir, "web");
  const webSrcDir = join(webDir, "src");
  const outDir = resolve(options.outDir ?? join(webDir, "dist"));

  const coreFiles = collectRuntimeTsFiles(join(packagesDir, "core", "src"));
  const stageFiles = collectRuntimeTsFiles(join(packagesDir, "stages", "src"));
  const webFiles = collectRuntimeTsFiles(webSrcDir);
  const workerEntry = resolve(webSrcDir, "worker.ts");
  const domFiles = [
    ...coreFiles,
    ...stageFiles,
    ...webFiles.filter((file) => resolve(file) !== workerEntry),
  ];

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  const sharedCompilerOptions: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2024,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    types: [],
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
    declaration: false,
    sourceMap: false,
    noEmit: false,
    outDir,
    rootDir: packagesDir,
  };

  const emittedJsSet = new Set<string>();
  const transformer = createWorkspaceImportTransformer(packagesDir);

  const writeMappedFile: ts.WriteFileCallback = (fileName, text) => {
    const rel = mapEmittedPathToDistRel(fileName, outDir);
    const dest = join(outDir, rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, text, "utf8");
    if (dest.endsWith(".js")) {
      emittedJsSet.add(dest);
    }
  };

  // 1. Emit @bcas/core, @bcas/stages, and DOM/shared @bcas/web modules
  const domProgram = ts.createProgram(domFiles, {
    ...sharedCompilerOptions,
    lib: ["lib.es2024.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
  });
  const domEmit = domProgram.emit(undefined, writeMappedFile, undefined, false, {
    after: [transformer],
  });
  assertNoDiagnostics(domProgram, domEmit.diagnostics, repoRoot);

  // 2. Emit dedicated Web Worker entrypoint under WebWorker lib without DOM lib collision
  const workerProgram = ts.createProgram([workerEntry], {
    ...sharedCompilerOptions,
    lib: ["lib.es2024.d.ts", "lib.webworker.d.ts"],
  });
  const workerSource = workerProgram.getSourceFile(workerEntry);
  if (!workerSource) {
    throw new Error(`Missing Web Worker entrypoint: ${workerEntry}`);
  }
  const workerEmit = workerProgram.emit(workerSource, writeMappedFile, undefined, false, {
    after: [transformer],
  });
  assertNoDiagnostics(workerProgram, workerEmit.diagnostics, repoRoot);

  // 3. Copy static SPA assets & baseline JSON configurations
  const assetCopies: readonly { readonly src: string; readonly destRel: string }[] = [
    { src: join(webSrcDir, "index.html"), destRel: join("web", "index.html") },
    { src: join(webSrcDir, "styles.css"), destRel: join("web", "styles.css") },
    {
      src: join(repoRoot, "configs", "v104-baseline.json"),
      destRel: join("configs", "v104-baseline.json"),
    },
    {
      src: join(repoRoot, "configs", "v105-default.json"),
      destRel: join("configs", "v105-default.json"),
    },
    {
      src: join(repoRoot, "configs", "insights.json"),
      destRel: join("configs", "insights.json"),
    },
  ];

  const copiedAssetFiles: string[] = [];
  for (const item of assetCopies) {
    if (!existsSync(item.src)) {
      throw new Error(`Missing required web build asset: ${item.src}`);
    }
    const dest = join(outDir, item.destRel);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(item.src, dest);
    copiedAssetFiles.push(dest);
  }

  // Fallback root redirect page for generic static hosts (e.g. GitHub Pages)
  const rootRedirectPath = join(outDir, "index.html");
  writeFileSync(
    rootRedirectPath,
    [
      "<!doctype html>",
      '<html lang="en">',
      "<head>",
      '  <meta charset="utf-8">',
      '  <meta http-equiv="refresh" content="0; url=./web/">',
      "  <title>BCAS — Brain &amp; Cognitive Aging Simulator</title>",
      "</head>",
      "<body>",
      '  <p>Redirecting to <a href="./web/">BCAS Web Simulator</a>...</p>',
      "</body>",
      "</html>",
      "",
    ].join("\n"),
    "utf8",
  );
  copiedAssetFiles.push(rootRedirectPath);

  // 4. Emit classic-script standalone IIFE bundles for zero-server detached HTML export
  const standaloneDir = join(outDir, "standalone");
  mkdirSync(standaloneDir, { recursive: true });
  writeFileSync(
    join(standaloneDir, "app.bundle.js"),
    buildStandaloneIifeBundle(outDir, "web/app.js", false),
    "utf8",
  );
  writeFileSync(
    join(standaloneDir, "worker.bundle.js"),
    buildStandaloneIifeBundle(outDir, "web/worker.js", true),
    "utf8",
  );

  const emittedJsFiles = collectJsFiles(outDir);
  verifyEmittedSpecifiers(emittedJsFiles, outDir);

  const elapsedMs = performance.now() - t0;
  if (!options.quiet) {
    process.stdout.write(
      `Built @bcas/web browser ESM bundle into ${toPosix(relative(repoRoot, outDir))}/ ` +
        `(${emittedJsFiles.length} JS modules, ${copiedAssetFiles.length} static assets, ${elapsedMs.toFixed(1)} ms)\n`,
    );
  }

  return {
    outDir,
    emittedJsFiles,
    copiedAssetFiles,
    elapsedMs,
  };
}

function isExecutedDirectly(): boolean {
  const entryArg = process.argv[1];
  if (!entryArg) return false;
  try {
    return resolve(entryArg) === resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  buildWeb();
}
