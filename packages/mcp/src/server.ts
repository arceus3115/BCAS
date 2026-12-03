#!/usr/bin/env node

/**
 * Executable stdio entrypoint (`bcas-mcp`) for the BCAS JSON-RPC 2.0 MCP server.
 * Strictly writes protocol frames to `process.stdout` and diagnostics only to `process.stderr`.
 */

import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  type CausalChainPlugin,
  createDefaultChainRegistry,
  createDefaultRealityCheckRegistry,
  type RealityCheckPlugin,
  type WorldParams,
} from "@bcas/core";
import {
  createDefaultStageRegistry,
  type StagePlugin,
  type StageWrapperOptions,
} from "@bcas/stages";
import { createBcasMcpServer } from "./index.ts";
import { attachStdioTransport } from "./jsonrpc.ts";
import type { BcasMcpOptions } from "./tools.ts";

function collectJsTsFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (d) =>
        d.isFile() &&
        !d.name.startsWith(".") &&
        !d.name.endsWith(".test.ts") &&
        !d.name.endsWith(".test.js") &&
        (d.name.endsWith(".ts") || d.name.endsWith(".js")),
    )
    .map((d) => join(dir, d.name))
    .sort();
}

/** Load custom lab chains/stages/checks for MCP without importing `@bcas/cli`. */
export async function loadMcpWorkspaceOptions(workspaceDir: string): Promise<BcasMcpOptions> {
  const root = resolve(workspaceDir);
  let pluginDirs = { chains: "chains", stages: "stages", checks: "checks" };
  const cfgPath = join(root, "bcas.config.json");
  if (existsSync(cfgPath)) {
    const raw = JSON.parse(readFileSync(cfgPath, "utf8")) as {
      pluginDirs?: Partial<typeof pluginDirs>;
    };
    if (raw.pluginDirs) {
      pluginDirs = { ...pluginDirs, ...raw.pluginDirs };
    }
  }

  const chainRegistry = createDefaultChainRegistry();
  for (const file of collectJsTsFiles(resolve(root, pluginDirs.chains))) {
    const mod = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
    for (const exp of Object.values(mod)) {
      if (
        typeof exp === "object" &&
        exp !== null &&
        "describeEquations" in exp &&
        "paramsSchema" in exp
      ) {
        const plugin = exp as CausalChainPlugin<WorldParams>;
        chainRegistry.register(
          plugin.isCustom === undefined ? { ...plugin, isCustom: true } : plugin,
          {
            replace: chainRegistry.has(plugin.id),
          },
        );
      }
    }
  }

  const realityCheckRegistry = createDefaultRealityCheckRegistry();
  for (const file of collectJsTsFiles(resolve(root, pluginDirs.checks))) {
    const mod = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
    for (const exp of Object.values(mod)) {
      if (typeof exp === "object" && exp !== null && "evaluate" in exp && "min" in exp) {
        const chk = exp as RealityCheckPlugin;
        realityCheckRegistry.register(
          chk.isCustom === undefined ? { ...chk, isCustom: true } : chk,
          {
            replace: realityCheckRegistry.has(chk.id),
          },
        );
      }
    }
  }

  const stageRegistry = createDefaultStageRegistry({ chainRegistry, realityCheckRegistry });
  for (const file of collectJsTsFiles(resolve(root, pluginDirs.stages))) {
    const mod = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
    for (const exp of Object.values(mod)) {
      if (typeof exp !== "object" || exp === null) continue;
      if (
        "kind" in exp &&
        (exp as { kind?: unknown }).kind === "stage-wrapper" &&
        "stageId" in exp &&
        "id" in exp &&
        "execute" in exp
      ) {
        const w = exp as unknown as StageWrapperOptions & { stageId: string };
        stageRegistry.wrapStage(w.stageId, w);
      } else if ("execute" in exp && "dependsOn" in exp) {
        const st = exp as StagePlugin<unknown, unknown>;
        stageRegistry.register(st, { replace: st.id === "imagine" || stageRegistry.has(st.id) });
      }
    }
  }

  return { chainRegistry, stageRegistry, realityCheckRegistry };
}

export function startMcpStdioServer(
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
  options?: BcasMcpOptions,
): { readonly stop: () => void } {
  const server = createBcasMcpServer(options);
  return attachStdioTransport(server, {
    input,
    output,
    onError: (err) => {
      const msg = err instanceof Error ? (err.stack ?? err.message) : String(err);
      process.stderr.write(`[bcas-mcp] internal error: ${msg}\n`);
    },
  });
}

export async function startMcpStdioServerAsync(
  argv: readonly string[] = [],
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
): Promise<{ readonly stop: () => void }> {
  const parsed = parseArgs({
    args: [...argv],
    strict: false,
    options: {
      workspace: { type: "string", short: "w" },
    },
  });
  const wsDir = typeof parsed.values.workspace === "string" ? parsed.values.workspace : undefined;
  const options = wsDir ? await loadMcpWorkspaceOptions(wsDir) : undefined;
  return startMcpStdioServer(input, output, options);
}

function isExecutedDirectly(): boolean {
  const entryArg = process.argv[1];
  if (!entryArg) return false;
  try {
    return realpathSync(entryArg) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isExecutedDirectly()) {
  await startMcpStdioServerAsync(process.argv.slice(2));
}
