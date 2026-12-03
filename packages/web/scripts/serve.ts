import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildWeb } from "./build.ts";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_DIST_DIR = resolve(SCRIPT_DIR, "../dist");

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

export interface StaticServerOptions {
  readonly distDir?: string;
  readonly host?: string;
  readonly port?: number;
  readonly ensureBuilt?: boolean;
}

export interface StaticResponseLike {
  writeHead(statusCode: number, headers: Readonly<Record<string, string | number>>): unknown;
  end(chunk?: string | Buffer): unknown;
}

export interface StaticRequestLike {
  readonly method?: string | undefined;
  readonly url?: string | undefined;
}

function sendResponse(
  res: StaticResponseLike,
  status: number,
  contentType: string,
  body: string | Buffer,
): void {
  res.writeHead(status, {
    "Content-Type": contentType,
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function resolveRequestFile(distDir: string, urlPathname: string): string | null {
  const cleaned = urlPathname.replace(/^\/+/, "");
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
    const indexFile = join(candidate, "index.html");
    return existsSync(indexFile) ? indexFile : null;
  }
  return stats.isFile() ? candidate : null;
}

/**
 * Handle a single static HTTP request against `distDir` (used by `createStaticServer` and unit tests).
 */
export function handleStaticHttpRequest(
  distDir: string,
  req: StaticRequestLike,
  res: StaticResponseLike,
): void {
  const method = req.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") {
    sendResponse(res, 405, "text/plain; charset=utf-8", "Method Not Allowed");
    return;
  }

  let pathname = "/";
  try {
    const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    sendResponse(res, 400, "text/plain; charset=utf-8", "Bad Request");
    return;
  }

  if (pathname === "/" || pathname === "/index.html") {
    res.writeHead(302, { Location: "/web/" });
    res.end();
    return;
  }
  if (pathname === "/web") {
    res.writeHead(302, { Location: "/web/" });
    res.end();
    return;
  }

  const filePath = resolveRequestFile(distDir, pathname);
  if (!filePath) {
    sendResponse(res, 404, "text/plain; charset=utf-8", "Not Found");
    return;
  }

  const ext = extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] ?? "application/octet-stream";
  const data = readFileSync(filePath);
  res.writeHead(200, {
    "Content-Type": mime,
    "Content-Length": data.byteLength,
    "Cache-Control": "no-store",
  });
  if (method === "HEAD") {
    res.end();
    return;
  }
  res.end(data);
}

/**
 * Create a zero-dependency Node static HTTP server serving `packages/web/dist/`
 * with proper MIME types and `/ -> /web/` redirect for clean relative ESM/Worker loading.
 */
export function createStaticServer(options: StaticServerOptions = {}): Server {
  const distDir = resolve(options.distDir ?? DEFAULT_DIST_DIR);
  if (options.ensureBuilt !== false && !existsSync(join(distDir, "web", "index.html"))) {
    buildWeb({ outDir: distDir });
  }

  return createServer((req: IncomingMessage, res: ServerResponse) => {
    handleStaticHttpRequest(distDir, req, res);
  });
}

/** Start the local BCAS web static server and return the listening `http.Server` and URL. */
export function startStaticServer(
  options: StaticServerOptions = {},
): Promise<{ readonly server: Server; readonly url: string }> {
  const host = options.host ?? process.env.HOST ?? "127.0.0.1";
  const port = options.port ?? Number(process.env.PORT ?? 4173);
  const server = createStaticServer(options);

  return new Promise((resolvePromise, rejectPromise) => {
    server.once("error", rejectPromise);
    server.listen(port, host, () => {
      const address = server.address();
      const boundPort = typeof address === "object" && address !== null ? address.port : port;
      resolvePromise({
        server,
        url: `http://${host}:${boundPort}/web/`,
      });
    });
  });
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
  const portFlagIdx = process.argv.indexOf("--port");
  const portArg = portFlagIdx >= 0 ? Number(process.argv[portFlagIdx + 1]) : undefined;
  const serverOpts: StaticServerOptions = {
    ...(portArg !== undefined && Number.isFinite(portArg) ? { port: portArg } : {}),
  };
  startStaticServer(serverOpts).then(
    ({ url }) => {
      process.stdout.write(`BCAS Web UI serving at ${url}\n`);
    },
    (err: unknown) => {
      process.stderr.write(
        `Failed to start BCAS web server: ${err instanceof Error ? err.message : String(err)}\n`,
      );
      process.exitCode = 1;
    },
  );
}
