import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildWorkspaceManifest,
  type DevWorkspaceManifest,
  handleWorkspaceDevRequest,
  transpileWorkspacePlugin,
} from "./dev-server.ts";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const CLI_ENTRY = resolve(REPO_ROOT, "packages/cli/src/cli.ts");

function invokeDevHandler(
  method: string,
  url: string,
  workspaceDir: string,
  webDistDir: string,
  version = 1,
) {
  let status = 0;
  let headers: Readonly<Record<string, string | number>> = {};
  let body = "";
  handleWorkspaceDevRequest(
    { method, url },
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
      workspaceDir,
      webDistDir,
      getManifestVersion: () => version,
    },
  );
  return { status, headers, body };
}

describe("@bcas/cli workspace live dev server (`bcas dev --workspace`)", () => {
  let tmpDir = "";
  let wsDir = "";
  let fakeWebDist = "";

  before(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "bcas-dev-server-test-"));
    wsDir = join(tmpDir, "lab-study");
    fakeWebDist = join(tmpDir, "web-dist");

    mkdirSync(join(wsDir, "chains"), { recursive: true });
    mkdirSync(join(wsDir, "stages"), { recursive: true });
    mkdirSync(join(wsDir, "checks"), { recursive: true });
    mkdirSync(join(wsDir, "ledger"), { recursive: true });
    mkdirSync(join(fakeWebDist, "web"), { recursive: true });

    writeFileSync(
      join(fakeWebDist, "web", "index.html"),
      "<!doctype html><html><body>BCAS Web</body></html>",
      "utf8",
    );
    writeFileSync(
      join(wsDir, "bcas.config.json"),
      JSON.stringify({
        name: "Synuclein Live Lab",
        baselinePatch: { world: { ext: { synuclein: { enabled: true, slope: -0.04 } } } },
      }),
      "utf8",
    );
    writeFileSync(
      join(wsDir, "ledger", "insights.json"),
      JSON.stringify({
        version: 1,
        sourceVersion: "lab",
        sourceDate: "2026-12-04",
        description: "Lab insights",
        entries: [],
      }),
      "utf8",
    );

    // Valid TS chain plugin importing @bcas/core
    writeFileSync(
      join(wsDir, "chains", "synuclein.ts"),
      [
        'import { defineCausalChain, type WorldParams } from "@bcas/core";',
        "",
        "export default defineCausalChain<WorldParams>({",
        '  id: "synuclein",',
        '  label: "Alpha-Synuclein",',
        '  dependsOn: ["aging"],',
        "  paramsSchema: [",
        "    {",
        '      key: "enabled",',
        '      label: "Enable synuclein",',
        '      type: "boolean",',
        '      group: "synuclein",',
        "      default: true,",
        '      basis: "assumption",',
        '      description: "Toggle synuclein pathway",',
        "    },",
        "  ],",
        '  describeEquations: () => ["Synuclein active"],',
        "});",
        "",
      ].join("\n"),
      "utf8",
    );

    // Valid TS stage plugin importing @bcas/stages
    writeFileSync(
      join(wsDir, "stages", "custom_summary.ts"),
      [
        'import { defineImagineStage } from "@bcas/stages";',
        "",
        "export default defineImagineStage({",
        '  id: "custom_summary",',
        '  label: "Custom Summary",',
        '  dependsOn: ["world"],',
        "  defaultConfig: {},",
        "  execute(ctx) {",
        '    const w = ctx.getData<{ world: { count: number } }>("world");',
        "    return { summary: { n: w.world.count } };",
        "  },",
        "});",
        "",
      ].join("\n"),
      "utf8",
    );

    // Node-only plugin that MUST be rejected for browser Worker execution
    writeFileSync(
      join(wsDir, "chains", "node_only.ts"),
      ['import { readFileSync } from "node:fs";', "export const x = readFileSync;"].join("\n"),
      "utf8",
    );
  });

  after(() => {
    if (tmpDir && existsSync(tmpDir)) {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("transpiles workspace TS plugins with @bcas/* rewrites and rejects node:* imports", () => {
    const okChain = transpileWorkspacePlugin(join(wsDir, "chains", "synuclein.ts"));
    assert.equal(okChain.ok, true);
    if (okChain.ok) {
      assert.ok(okChain.code.includes('"/core/index.js"'));
      assert.equal(okChain.code.includes("@bcas/core"), false);
      assert.equal(okChain.code.includes("WorldParams"), false);
    }

    const okStage = transpileWorkspacePlugin(join(wsDir, "stages", "custom_summary.ts"));
    assert.equal(okStage.ok, true);
    if (okStage.ok) {
      assert.ok(okStage.code.includes('"/stages/index.js"'));
      assert.equal(okStage.code.includes("@bcas/stages"), false);
    }

    const blocked = transpileWorkspacePlugin(join(wsDir, "chains", "node_only.ts"));
    assert.equal(blocked.ok, false);
    if (!blocked.ok) {
      assert.match(blocked.error, /node:fs/);
      assert.match(blocked.error, /browser Web Workers/);
    }
  });

  it("serves live manifest.json, transpiled ESM plugins, workspace insights, and static web routes with traversal protection", () => {
    const manifest = buildWorkspaceManifest(wsDir, 3);
    assert.equal(manifest.name, "Synuclein Live Lab");
    assert.equal(manifest.manifestVersion, 3);
    assert.deepEqual(manifest.chains, ["/workspace/plugins/chains/synuclein.js?v=3"]);
    assert.deepEqual(manifest.stages, ["/workspace/plugins/stages/custom_summary.js?v=3"]);
    assert.equal(manifest.insightsUrl, "/workspace/ledger/insights.json");
    assert.equal(manifest.warnings.length, 1);
    assert.match(manifest.warnings[0] ?? "", /node:fs/);

    // GET /workspace/manifest.json
    const mRes = invokeDevHandler("GET", "/workspace/manifest.json", wsDir, fakeWebDist, 3);
    assert.equal(mRes.status, 200);
    assert.match(String(mRes.headers["Content-Type"]), /^application\/json/);
    const mJson = JSON.parse(mRes.body) as DevWorkspaceManifest;
    assert.equal(mJson.name, "Synuclein Live Lab");
    assert.equal(mJson.chains.length, 1);

    // GET transpiled plugin JS
    const pRes = invokeDevHandler(
      "GET",
      "/workspace/plugins/chains/synuclein.js?v=3",
      wsDir,
      fakeWebDist,
    );
    assert.equal(pRes.status, 200);
    assert.match(String(pRes.headers["Content-Type"]), /^text\/javascript/);
    assert.ok(pRes.body.includes("/core/index.js"));

    // GET Node-only plugin returns 400
    const badPlugin = invokeDevHandler(
      "GET",
      "/workspace/plugins/chains/node_only.js",
      wsDir,
      fakeWebDist,
    );
    assert.equal(badPlugin.status, 400);
    assert.match(badPlugin.body, /node:fs/);

    // GET workspace insights
    const insRes = invokeDevHandler("GET", "/workspace/ledger/insights.json", wsDir, fakeWebDist);
    assert.equal(insRes.status, 200);
    assert.match(insRes.body, /Lab insights/);

    // Static redirects & assets
    const rootRes = invokeDevHandler("GET", "/", wsDir, fakeWebDist);
    assert.equal(rootRes.status, 302);
    assert.equal(rootRes.headers.Location, "/web/");

    const webRes = invokeDevHandler("GET", "/web/index.html", wsDir, fakeWebDist);
    assert.equal(webRes.status, 200);
    assert.ok(webRes.body.includes("BCAS Web"));

    // Path traversal & method guards
    assert.equal(
      invokeDevHandler("GET", "/workspace/plugins/chains/../../package.json", wsDir, fakeWebDist)
        .status,
      404,
    );
    assert.equal(invokeDevHandler("GET", "/../../package.json", wsDir, fakeWebDist).status, 404);
    assert.equal(
      invokeDevHandler("POST", "/workspace/manifest.json", wsDir, fakeWebDist).status,
      405,
    );

    // CLI `--help` documents `dev --workspace`
    const helpRes = spawnSync(process.execPath, [CLI_ENTRY, "dev", "--help"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      timeout: 30_000,
    });
    assert.equal(helpRes.status, 0, helpRes.stderr);
    assert.match(helpRes.stdout, /dev --workspace/);
  });
});
