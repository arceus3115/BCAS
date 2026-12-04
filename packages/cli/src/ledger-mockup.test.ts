import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { type InsightsDocument, RAW_V104_INSIGHTS } from "@bcas/core";
import type { CheckCommandOutput } from "./check.ts";
import type { CompareCommandOutput, LedgerRunSummary, PromoteInsightOutput } from "./ledger.ts";
import type { MockupCommandOutput } from "./mockup.ts";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const CLI_ENTRY = resolve(REPO_ROOT, "packages/cli/src/cli.ts");

function runBcas(args: readonly string[], cwd: string = REPO_ROOT) {
  const res = spawnSync(process.execPath, [CLI_ENTRY, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 60_000,
  });
  return {
    status: res.status ?? -1,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

describe("@bcas/cli Lab Ledger, Provenance, Compare, Insights, and Science Mockups", () => {
  let tmpDir = "";
  let labDir = "";

  before(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "bcas-m3-test-"));
    labDir = join(tmpDir, "lab-ws");
    const init = runBcas(["init", labDir, "--name", "m3-test-lab"]);
    assert.equal(init.status, 0, init.stderr);

    const scopeDir = join(labDir, "node_modules/@bcas");
    mkdirSync(scopeDir, { recursive: true });
    symlinkSync(join(REPO_ROOT, "packages/core"), join(scopeDir, "core"));
    symlinkSync(join(REPO_ROOT, "packages/stages"), join(scopeDir, "stages"));

    assert.equal(runBcas(["scaffold", "chain", "air_pollution", "--workspace", labDir]).status, 0);
    assert.equal(
      runBcas(["scaffold", "check", "pollution_check", "--workspace", labDir]).status,
      0,
    );
  });

  after(() => {
    if (tmpDir && existsSync(tmpDir)) {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("enforces fast-draft guardrail, saves minimal patches, compares runs, promotes insights, and generates HTML/SVG Science Mockups", () => {
    // 1. --fast + --save without --draft MUST fail with exitCode 2
    const blocked = runBcas(["check", "--workspace", labDir, "--fast", "--save", "blocked-run"]);
    assert.equal(blocked.status, 2);
    assert.match(blocked.stderr, /--draft/);

    // 2. --fast + --save --draft --sweep saves cleanly
    const savedRes = runBcas([
      "check",
      "--workspace",
      labDir,
      "--N",
      "1500",
      "--draft",
      "--save",
      "air-exposure-v1",
      "--hypothesis",
      'Air pollution accelerates episodic memory loss < & "test"',
      "--sweep",
      "ext.air_pollution.memEffectPerYr=0:-0.05:3",
      "--json",
    ]);
    assert.ok(savedRes.status === 0 || savedRes.status === 1, savedRes.stderr);
    const checkOut = JSON.parse(savedRes.stdout) as CheckCommandOutput;
    assert.ok(checkOut.savedRun);
    assert.equal(existsSync(checkOut.savedRun.runsJsonlPath), true);
    assert.equal(existsSync(checkOut.savedRun.runArtifactPath), true);

    const jsonlLines = readFileSync(checkOut.savedRun.runsJsonlPath, "utf8").trim().split("\n");
    assert.equal(jsonlLines.length, 1);
    const summary = JSON.parse(jsonlLines[0] ?? "{}") as LedgerRunSummary;
    assert.equal(summary.slug, "air-exposure-v1");
    assert.equal(summary.verified, false);
    assert.equal(summary.mode, "fast_draft");
    assert.ok(JSON.stringify(summary.configPatch).length < 1024);

    // 3. Compare baseline vs saved slug
    const cmpRes = runBcas([
      "compare",
      "baseline",
      "air-exposure-v1",
      "--workspace",
      labDir,
      "--json",
    ]);
    assert.equal(cmpRes.status, 0, cmpRes.stderr);
    const cmpOut = JSON.parse(cmpRes.stdout) as CompareCommandOutput;
    assert.equal(cmpOut.ok, true);
    assert.ok(cmpOut.diff.items.length >= 13);

    // 4. Promote insight / puzzle into ledger/insights.json
    const promRes = runBcas([
      "promote-insight",
      "air-exposure-v1",
      "--title",
      "Pollution exposure trade-off",
      "--puzzle",
      "--notes",
      "Simulated at draft N=1500.",
      "--workspace",
      labDir,
      "--json",
    ]);
    assert.equal(promRes.status, 0, promRes.stderr);
    const promOut = JSON.parse(promRes.stdout) as PromoteInsightOutput;
    assert.equal(promOut.isPuzzle, true);
    assert.ok(promOut.title.startsWith("[PUZZLE] "));
    const insightsDoc = JSON.parse(readFileSync(promOut.insightsPath, "utf8")) as InsightsDocument;
    assert.equal(insightsDoc.entries.length, RAW_V104_INSIGHTS.entries.length + 1);

    // 5. Render static HTML/SVG Science Mockup
    const mockRes = runBcas(["mockup", "air-exposure-v1", "--workspace", labDir, "--json"]);
    assert.equal(mockRes.status, 0, mockRes.stderr);
    const mockOut = JSON.parse(mockRes.stdout) as MockupCommandOutput;
    assert.equal(mockOut.ok, true);
    assert.equal(existsSync(mockOut.htmlPath), true);

    const html = readFileSync(mockOut.htmlPath, "utf8");
    assert.ok(html.includes("DRAFT SMOKE RUN (Not Verified)"));
    assert.ok(html.includes("&lt; &amp; &quot;test&quot;"));
    assert.ok(html.includes("badge-assumption"));
    assert.ok(html.includes("badge-exploratory"));
    assert.ok(html.includes("<svg "));
    assert.ok(html.includes("Sweep Break-Point"));
  });
});
