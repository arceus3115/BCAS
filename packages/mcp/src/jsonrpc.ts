/**
 * Zero-dependency JSON-RPC 2.0 protocol parser, MCP stdio newline-delimited framing,
 * and request dispatcher supporting MCP 2024-11-05 / 2025-03-26 lifecycle & tools.
 */

export const MCP_SERVER_INFO = {
  name: "bcas-mcp",
  version: "0.1.0",
} as const;

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-03-26", "2024-11-05"] as const;
export const DEFAULT_PROTOCOL_VERSION = "2025-03-26";

export const JsonRpcErrorCode = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
} as const;

export type JsonRpcId = string | number | null;

export interface JsonRpcRequest {
  readonly jsonrpc: "2.0";
  readonly id?: JsonRpcId;
  readonly method: string;
  readonly params?: unknown;
}

export interface JsonRpcErrorObject {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

export interface JsonRpcSuccessResponse {
  readonly jsonrpc: "2.0";
  readonly id: JsonRpcId;
  readonly result: unknown;
}

export interface JsonRpcErrorResponse {
  readonly jsonrpc: "2.0";
  readonly id: JsonRpcId;
  readonly error: JsonRpcErrorObject;
}

export type JsonRpcResponse = JsonRpcSuccessResponse | JsonRpcErrorResponse;

export interface JsonSchemaObject {
  readonly type: "object";
  readonly properties: Readonly<Record<string, unknown>>;
  readonly required?: readonly string[];
  readonly additionalProperties?: boolean;
}

export interface McpToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonSchemaObject;
}

export interface McpTextContent {
  readonly type: "text";
  readonly text: string;
}

export interface McpCallToolResult {
  readonly content: readonly McpTextContent[];
  readonly structuredContent: Record<string, unknown>;
  readonly isError?: boolean;
}

export interface McpToolRegistration {
  readonly definition: McpToolDefinition;
  readonly execute: (args: Record<string, unknown>) => McpCallToolResult;
}

export class JsonRpcProtocolError extends Error {
  readonly code: number;
  readonly data?: unknown;

  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = "JsonRpcProtocolError";
    this.code = code;
    if (data !== undefined) {
      this.data = data;
    }
  }
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidJsonRpcId(value: unknown): value is JsonRpcId {
  if (value === null || typeof value === "string") return true;
  return typeof value === "number" && Number.isFinite(value);
}

export function makeJsonRpcResult(id: JsonRpcId, result: unknown): JsonRpcSuccessResponse {
  return {
    jsonrpc: "2.0",
    id,
    result,
  };
}

export function makeJsonRpcError(
  id: JsonRpcId,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcErrorResponse {
  return {
    jsonrpc: "2.0",
    id,
    error: {
      code,
      message,
      ...(data !== undefined ? { data } : {}),
    },
  };
}

export function makeToolSuccess(payload: Record<string, unknown>): McpCallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

export function makeToolError(payload: Record<string, unknown>): McpCallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
    isError: true,
  };
}

export interface McpServer {
  readonly tools: readonly McpToolDefinition[];
  handleMessage(rawMessage: unknown): JsonRpcResponse | null;
  handleLine(line: string): JsonRpcResponse | null;
}

/**
 * Create a testable, stateless-transport MCP server backed by a registry of tools.
 */
export function createMcpServer(registrations: readonly McpToolRegistration[]): McpServer {
  const toolMap = new Map<string, McpToolRegistration>();
  const toolDefinitions: McpToolDefinition[] = [];

  for (const reg of registrations) {
    if (toolMap.has(reg.definition.name)) {
      throw new Error(`Duplicate MCP tool name "${reg.definition.name}".`);
    }
    toolMap.set(reg.definition.name, reg);
    toolDefinitions.push(reg.definition);
  }

  const dispatchRequest = (req: JsonRpcRequest, hasId: boolean): JsonRpcResponse | null => {
    const id: JsonRpcId = hasId ? (req.id ?? null) : null;

    // Notifications have no `id` and MUST NOT produce a JSON-RPC response.
    if (!hasId) {
      return null;
    }

    switch (req.method) {
      case "initialize": {
        if (req.params !== undefined && !isPlainObject(req.params)) {
          return makeJsonRpcError(
            id,
            JsonRpcErrorCode.INVALID_PARAMS,
            "Invalid params: initialize params must be an object.",
          );
        }
        const requested =
          isPlainObject(req.params) && typeof req.params.protocolVersion === "string"
            ? req.params.protocolVersion
            : undefined;
        const protocolVersion =
          requested !== undefined &&
          (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
            ? requested
            : DEFAULT_PROTOCOL_VERSION;

        return makeJsonRpcResult(id, {
          protocolVersion,
          capabilities: {
            tools: {},
          },
          serverInfo: MCP_SERVER_INFO,
        });
      }

      case "ping": {
        return makeJsonRpcResult(id, {});
      }

      case "tools/list": {
        if (req.params !== undefined && !isPlainObject(req.params)) {
          return makeJsonRpcError(
            id,
            JsonRpcErrorCode.INVALID_PARAMS,
            "Invalid params: tools/list params must be an object.",
          );
        }
        return makeJsonRpcResult(id, {
          tools: toolDefinitions,
        });
      }

      case "tools/call": {
        if (!isPlainObject(req.params)) {
          return makeJsonRpcError(
            id,
            JsonRpcErrorCode.INVALID_PARAMS,
            "Invalid params: tools/call requires a params object.",
          );
        }
        const toolName = req.params.name;
        if (typeof toolName !== "string" || toolName.length === 0) {
          return makeJsonRpcError(
            id,
            JsonRpcErrorCode.INVALID_PARAMS,
            "Invalid params: tools/call requires string `name`.",
          );
        }
        const rawArgs = req.params.arguments;
        if (rawArgs !== undefined && !isPlainObject(rawArgs)) {
          return makeJsonRpcError(
            id,
            JsonRpcErrorCode.INVALID_PARAMS,
            "Invalid params: `arguments` must be a plain object when provided.",
          );
        }

        const tool = toolMap.get(toolName);
        if (!tool) {
          return makeJsonRpcError(
            id,
            JsonRpcErrorCode.INVALID_PARAMS,
            `Unknown tool "${toolName}". Available tools: ${toolDefinitions.map((t) => t.name).join(", ")}.`,
          );
        }

        try {
          const result = tool.execute(rawArgs ?? {});
          return makeJsonRpcResult(id, result);
        } catch (err) {
          if (err instanceof JsonRpcProtocolError) {
            return makeJsonRpcError(id, err.code, err.message, err.data);
          }
          const msg = err instanceof Error ? err.message : String(err);
          return makeJsonRpcResult(
            id,
            makeToolError({
              ok: false,
              tool: toolName,
              error: msg,
            }),
          );
        }
      }

      default: {
        return makeJsonRpcError(
          id,
          JsonRpcErrorCode.METHOD_NOT_FOUND,
          `Method not found: "${req.method}".`,
        );
      }
    }
  };

  const handleMessage = (rawMessage: unknown): JsonRpcResponse | null => {
    if (!isPlainObject(rawMessage)) {
      return makeJsonRpcError(
        null,
        JsonRpcErrorCode.INVALID_REQUEST,
        "Invalid Request: JSON-RPC message must be a JSON object.",
      );
    }

    const hasId = Object.hasOwn(rawMessage, "id") && rawMessage.id !== undefined;
    const rawId = rawMessage.id;
    const safeId: JsonRpcId = hasId && isValidJsonRpcId(rawId) ? rawId : null;

    if (hasId && !isValidJsonRpcId(rawId)) {
      return makeJsonRpcError(
        null,
        JsonRpcErrorCode.INVALID_REQUEST,
        "Invalid Request: `id` must be a string, finite number, or null.",
      );
    }

    if (rawMessage.jsonrpc !== "2.0") {
      return makeJsonRpcError(
        safeId,
        JsonRpcErrorCode.INVALID_REQUEST,
        'Invalid Request: `jsonrpc` must be "2.0".',
      );
    }

    if (typeof rawMessage.method !== "string" || rawMessage.method.length === 0) {
      return makeJsonRpcError(
        safeId,
        JsonRpcErrorCode.INVALID_REQUEST,
        "Invalid Request: `method` must be a non-empty string.",
      );
    }

    const req: JsonRpcRequest = {
      jsonrpc: "2.0",
      method: rawMessage.method,
      ...(hasId ? { id: safeId } : {}),
      ...(Object.hasOwn(rawMessage, "params") ? { params: rawMessage.params } : {}),
    };

    return dispatchRequest(req, hasId);
  };

  const handleLine = (line: string): JsonRpcResponse | null => {
    const trimmed = line.trim();
    if (trimmed.length === 0) return null;

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return makeJsonRpcError(null, JsonRpcErrorCode.PARSE_ERROR, `Parse error: ${msg}`);
    }

    return handleMessage(parsed);
  };

  return {
    tools: toolDefinitions,
    handleMessage,
    handleLine,
  };
}

export interface StdioTransportOptions {
  readonly input?: NodeJS.ReadableStream;
  readonly output?: NodeJS.WritableStream;
  readonly onError?: (err: unknown) => void;
}

/**
 * Connect an `McpServer` to newline-delimited JSON-RPC 2.0 stdio streams.
 * Handles partial chunks, multiple lines per chunk, CRLF normalization, and trailing EOF lines.
 */
export function attachStdioTransport(
  server: McpServer,
  options: StdioTransportOptions = {},
): { readonly stop: () => void } {
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  let buffer = "";
  let stopped = false;

  const emitResponse = (response: JsonRpcResponse | null): void => {
    if (!response) return;
    output.write(`${JSON.stringify(response)}\n`);
  };

  const processLineSafely = (line: string): void => {
    try {
      emitResponse(server.handleLine(line));
    } catch (err) {
      if (options.onError) {
        options.onError(err);
      }
      const msg = err instanceof Error ? err.message : String(err);
      emitResponse(makeJsonRpcError(null, JsonRpcErrorCode.INTERNAL_ERROR, msg));
    }
  };

  const onData = (chunk: string | Buffer): void => {
    if (stopped) return;
    buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
    let newlineIdx = buffer.indexOf("\n");
    while (newlineIdx !== -1) {
      const rawLine = buffer.slice(0, newlineIdx).replace(/\r$/, "");
      buffer = buffer.slice(newlineIdx + 1);
      processLineSafely(rawLine);
      newlineIdx = buffer.indexOf("\n");
    }
  };

  const onEnd = (): void => {
    if (stopped) return;
    const remaining = buffer.replace(/\r$/, "");
    buffer = "";
    if (remaining.trim().length > 0) {
      processLineSafely(remaining);
    }
  };

  input.on("data", onData);
  input.on("end", onEnd);
  if ("resume" in input && typeof input.resume === "function") {
    input.resume();
  }

  return {
    stop: (): void => {
      if (stopped) return;
      stopped = true;
      input.off("data", onData);
      input.off("end", onEnd);
    },
  };
}
