#!/usr/bin/env node

/**
 * Executable stdio entrypoint (`bcas-mcp`) for the BCAS JSON-RPC 2.0 MCP server.
 * Strictly writes protocol frames to `process.stdout` and diagnostics only to `process.stderr`.
 */

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createBcasMcpServer } from "./index.ts";
import { attachStdioTransport } from "./jsonrpc.ts";

export function startMcpStdioServer(
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
): { readonly stop: () => void } {
  const server = createBcasMcpServer();
  return attachStdioTransport(server, {
    input,
    output,
    onError: (err) => {
      const msg = err instanceof Error ? (err.stack ?? err.message) : String(err);
      process.stderr.write(`[bcas-mcp] internal error: ${msg}\n`);
    },
  });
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
  startMcpStdioServer();
}
