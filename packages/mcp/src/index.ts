/**
 * @bcas/mcp — Zero-dependency JSON-RPC 2.0 Model Context Protocol (MCP) server
 * exposing BCAS invariants, simulations, selection bias audits, counterfactual trials,
 * causal-chain mutations, and live equation documentation over stdio.
 */

import { createMcpServer, type JsonRpcResponse, type McpServer } from "./jsonrpc.ts";
import { BCAS_MCP_TOOLS, type BcasMcpOptions, createBcasMcpTools } from "./tools.ts";

export * from "./jsonrpc.ts";
export { startMcpStdioServer, startMcpStdioServerAsync } from "./server.ts";
export * from "./tools.ts";

/** Create an `McpServer` registered with all 10 canonical BCAS research tools. */
export function createBcasMcpServer(options?: BcasMcpOptions): McpServer {
  return createMcpServer(options ? createBcasMcpTools(options) : BCAS_MCP_TOOLS);
}

const DEFAULT_SERVER = createBcasMcpServer();

/**
 * Handle a single parsed JSON-RPC 2.0 message against the BCAS MCP server.
 * Returns `null` for notifications (such as `notifications/initialized`).
 */
export function handleJsonRpcMessage(
  rawMessage: unknown,
  server: McpServer = DEFAULT_SERVER,
): JsonRpcResponse | null {
  return server.handleMessage(rawMessage);
}
