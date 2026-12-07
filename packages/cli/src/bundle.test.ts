import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { createDefaultSettings } from "@bcas/core";
import { type BundleHtmlOutput, convertPluginEsmToCjsFallback } from "./bundle.ts";
import { handleWorkspaceDevRequest } from "./dev-server.ts";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const CLI_ENTRY = resolve(REPO_ROOT, "packages/cli/src/cli.ts");

function runBcas(args: readonly string[], cwd: string = REPO_ROOT) {
  const res = spawnSync(process.execPath, [CLI_ENTRY, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 60_000,
    env: { ...process.env, BCAS_NO_OPEN: "1" },
  });
  return {
    status: res.status ?? -1,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

function extractTagBody(html: string, startTag: string): string {
  const startIdx = html.indexOf(startTag);
  assert.ok(startIdx >= 0, `Missing tag ${startTag}`);
  const contentStart = startIdx + startTag.length;
  const endIdx = html.indexOf("</script>", contentStart);
  assert.ok(endIdx >= 0, `Unclosed tag after ${startTag}`);
  return html.slice(contentStart, endIdx);
}

describe("@bcas/cli detached standalone HTML bundling (`bcas bundle` & `bcas patch export-html`)", () => {
  let tmpDir = "";

  before(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "bcas-bundle-test-"));
  });

  after(() => {
    if (tmpDir && existsSync(tmpDir)) {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("converts ESM plugin syntax via zero-dependency fallback converter", () => {
    const sampleEsm = [
      'import {\n  defineCausalChain,\n  normal01,\n  type UnusedType,\n} from "/core/index.js";',
      'import * as stagesMod from "/stages/index.js";',
      'import DefaultVal from "/web/index.js";',
      "export const myChain = defineCausalChain({ id: 'test' });",
      "export function helperFn(x) { return x + 1; }",
      "const aliasTarget = 7;",
      "export { aliasTarget as exportedAlias };",
      "export default myChain;",
    ].join("\n");

    const cjs = convertPluginEsmToCjsFallback(sampleEsm);
    assert.ok(!cjs.includes("import "));
    assert.ok(!cjs.includes("export "));
    assert.ok(
      cjs.includes('const { defineCausalChain, normal01 } = __bcasImport("/core/index.js");'),
    );
    assert.ok(cjs.includes('const stagesMod = __bcasImport("/stages/index.js");'));
    assert.ok(cjs.includes("const DefaultVal ="));
    assert.ok(cjs.includes("exports.myChain = myChain;"));
    assert.ok(cjs.includes("exports.helperFn = helperFn;"));
    assert.ok(cjs.includes("exports.exportedAlias = aliasTarget;"));
    assert.ok(cjs.includes("exports.default = myChain;"));
  });

  it("bundles external plugin workspace and patch release into self-contained detached HTML runnable offline", async () => {
    const pluginWs = join(tmpDir, "synuclein-lab");
    const setupRes = runBcas([
      "plugin",
      "start",
      pluginWs,
      "--chain",
      "synuclein",
      "--hypothesis",
      "Alpha-synuclein accelerates cognitive decline",
      "--setup-only",
      "--json",
    ]);
    assert.equal(setupRes.status, 0, setupRes.stderr || setupRes.stdout);

    const outHtmlPath = join(tmpDir, "synuclein-detached.html");
    const bundleRes = runBcas(["bundle", "--workspace", pluginWs, "--out", outHtmlPath, "--json"]);
    assert.equal(bundleRes.status, 0, bundleRes.stderr || bundleRes.stdout);
    const bundleOut = JSON.parse(bundleRes.stdout) as BundleHtmlOutput;
    assert.equal(bundleOut.ok, true);
    assert.equal(existsSync(outHtmlPath), true);
    assert.ok(bundleOut.sizeBytes > 100_000);
    assert.ok(bundleOut.embeddedPlugins.chains.includes("synuclein.ts"));
    assert.ok(bundleOut.activePatchId.startsWith("bcas.core/world@"));
    assert.ok(bundleOut.bundleDigest.length === 64);

    const html = readFileSync(outHtmlPath, "utf8");
    assert.equal(
      /<script[^>]*\bsrc=/i.test(html),
      false,
      "Detached HTML must have no external <script src>",
    );
    assert.equal(
      /<link[^>]*rel="stylesheet"[^>]*href=/i.test(html),
      false,
      "Detached HTML must inline CSS",
    );

    const standaloneJsonRaw = extractTagBody(
      html,
      '<script type="application/json" id="bcas-standalone-data">',
    );
    const standaloneData = JSON.parse(standaloneJsonRaw) as {
      formatVersion: number;
      activePatchId: string;
      bundleDigest: string;
      patchSnapshot: { activePatchId: string };
      workspaceManifest: { standalone: boolean; name: string };
    };
    assert.equal(standaloneData.formatVersion, 1);
    assert.equal(standaloneData.activePatchId, bundleOut.activePatchId);
    assert.equal(standaloneData.bundleDigest, bundleOut.bundleDigest);
    assert.equal(standaloneData.patchSnapshot.activePatchId, bundleOut.activePatchId);
    assert.equal(standaloneData.workspaceManifest.standalone, true);

    // Execute extracted #bcas-worker-source in VM sandbox and verify embedded synuclein chain loads & runs
    const rawWorkerSource = extractTagBody(
      html,
      '<script type="text/plain" id="bcas-worker-source">',
    ).replaceAll("<\\/script", "</script");

    const posted: Record<string, unknown>[] = [];
    let messageHandler: ((ev: { data: unknown }) => void) | null = null;
    const sandbox: Record<string, unknown> = {
      console,
      Math,
      Date,
      JSON,
      Array,
      Object,
      Number,
      String,
      Boolean,
      Map,
      Set,
      Promise,
      Uint8Array,
      Int32Array,
      Float32Array,
      Float64Array,
      ArrayBuffer,
      Error,
      TypeError,
      RangeError,
      RegExp,
      URL,
      performance,
      structuredClone,
      setTimeout,
      clearTimeout,
      location: { origin: "null" },
      addEventListener: (type: string, fn: (ev: { data: unknown }) => void) => {
        if (type === "message") messageHandler = fn;
      },
      postMessage: (msg: Record<string, unknown>) => {
        posted.push(msg);
      },
    };
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    vm.runInContext(rawWorkerSource, vm.createContext(sandbox));
    assert.equal(posted[0]?.type, "ready");
    assert.ok(messageHandler !== null);
    const dispatch = messageHandler as (ev: { data: unknown }) => void;

    dispatch({
      data: { id: 1, type: "loadWorkspace", manifest: standaloneData.workspaceManifest },
    });
    await new Promise((r) => setTimeout(r, 25));
    const loadMsg = posted.find((m) => m.id === 1);
    assert.ok(loadMsg);
    assert.equal(loadMsg.type, "result");
    const loadedChains = (loadMsg.data as { customChains: { id: string }[] }).customChains;
    assert.ok(
      loadedChains.some((c) => c.id === "synuclein"),
      "Embedded synuclein chain must load in standalone worker",
    );

    const settings = createDefaultSettings();
    settings.world.p.N = 500;
    dispatch({ data: { id: 2, type: "runWorld", settings } });
    const runMsg = posted.find((m) => m.id === 2);
    assert.ok(runMsg);
    assert.equal(runMsg.type, "result");
    assert.equal((runMsg.data as { scorecard: { totalCount: number } }).scorecard.totalCount, 12);

    // Also verify `bcas patch export-html v105`
    const v105HtmlPath = join(tmpDir, "v105-detached.html");
    const exportRes = runBcas(["patch", "export-html", "v105", "--out", v105HtmlPath, "--json"]);
    assert.equal(exportRes.status, 0, exportRes.stderr || exportRes.stdout);
    const exportOut = JSON.parse(exportRes.stdout) as BundleHtmlOutput;
    assert.equal(exportOut.activePatchId, "bcas.core/world@105.0.0");
    assert.equal(existsSync(v105HtmlPath), true);

    // Verify dev-server /workspace/export-standalone.html endpoint
    let status = 0;
    let headers: Readonly<Record<string, string | number>> = {};
    let body = "";
    handleWorkspaceDevRequest(
      { method: "GET", url: "/workspace/export-standalone.html" },
      {
        writeHead(code, hdrs) {
          status = code;
          headers = hdrs;
        },
        end(chunk) {
          if (chunk !== undefined) {
            body = typeof chunk === "string" ? chunk : chunk.toString("utf8");
          }
        },
      },
      {
        workspaceDir: pluginWs,
        webDistDir: resolve(REPO_ROOT, "packages/web/dist"),
        getManifestVersion: () => 1,
        renderStandaloneHtml: () => ({ html, fileName: "synuclein-detached.html" }),
      },
    );
    assert.equal(status, 200);
    assert.match(String(headers["Content-Type"] ?? ""), /^text\/html/);
    assert.match(String(headers["Content-Disposition"] ?? ""), /attachment; filename=/);
    assert.ok(body.includes("bcas-standalone-data"));
  });
});
