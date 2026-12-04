import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { createDefaultSettings } from "@bcas/core";
import type { CheckCommandOutput } from "./check.ts";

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

describe("@bcas/cli (`bcas`) workspace, inspect, scaffold, check, sweep, and sensitivity", () => {
  let tmpDir = "";
  let labDir = "";

  before(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "bcas-m2-test-"));
    labDir = join(tmpDir, "my-lab");
  });

  after(() => {
    if (tmpDir && existsSync(tmpDir)) {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("initializes a lab workspace, scaffolds chain/stage/check plugins, and inspects all 7 topics", () => {
    const initRes = runBcas(["init", labDir, "--name", "aging-mockup-lab", "--json"]);
    assert.equal(initRes.status, 0, initRes.stderr);
    const initData = JSON.parse(initRes.stdout) as { ok: boolean; name: string };
    assert.equal(initData.ok, true);
    assert.equal(initData.name, "aging-mockup-lab");
    assert.equal(existsSync(join(labDir, "bcas.config.json")), true);
    assert.equal(existsSync(join(labDir, "ledger/runs.jsonl")), true);
    assert.equal(existsSync(join(labDir, "ledger/insights.json")), true);

    // Link @bcas/core & @bcas/stages into the temp workspace's node_modules so dynamic .ts imports resolve from /tmp
    const bcasScopeDir = join(labDir, "node_modules/@bcas");
    mkdirSync(bcasScopeDir, { recursive: true });
    symlinkSync(join(REPO_ROOT, "packages/core"), join(bcasScopeDir, "core"));
    symlinkSync(join(REPO_ROOT, "packages/stages"), join(bcasScopeDir, "stages"));

    const scChain = runBcas(["scaffold", "chain", "smoking_risk", "--workspace", labDir, "--json"]);
    assert.equal(scChain.status, 0, scChain.stderr);
    assert.equal(existsSync(join(labDir, "chains/smoking_risk.ts")), true);
    assert.equal(existsSync(join(labDir, "chains/smoking_risk.test.ts")), true);

    const scStage = runBcas([
      "scaffold",
      "stage",
      "biomarker_plot",
      "--workspace",
      labDir,
      "--json",
    ]);
    assert.equal(scStage.status, 0, scStage.stderr);
    assert.equal(existsSync(join(labDir, "stages/biomarker_plot.ts")), true);

    const scWrap = runBcas([
      "scaffold",
      "stage",
      "practice_adjust",
      "--wrap",
      "measurement",
      "--workspace",
      labDir,
      "--json",
    ]);
    assert.equal(scWrap.status, 0, scWrap.stderr);
    assert.equal(existsSync(join(labDir, "stages/practice_adjust.ts")), true);

    const scCheck = runBcas([
      "scaffold",
      "check",
      "older_dementia_check",
      "--workspace",
      labDir,
      "--json",
    ]);
    assert.equal(scCheck.status, 0, scCheck.stderr);
    assert.equal(existsSync(join(labDir, "checks/older_dementia_check.ts")), true);

    // Run scaffolded unit tests directly with Node
    const pluginTest = spawnSync(
      process.execPath,
      [
        "--test",
        join(labDir, "chains/smoking_risk.test.ts"),
        join(labDir, "stages/biomarker_plot.test.ts"),
        join(labDir, "stages/practice_adjust.test.ts"),
        join(labDir, "checks/older_dementia_check.test.ts"),
      ],
      { cwd: labDir, encoding: "utf8", timeout: 60_000 },
    );
    assert.equal(pluginTest.status, 0, pluginTest.stderr + pluginTest.stdout);

    // Inspect all 7 topics
    for (const topic of ["chains", "stages", "checks", "params", "store", "units"] as const) {
      const insp = runBcas(["inspect", topic, "--workspace", labDir, "--json"]);
      assert.equal(insp.status, 0, `${topic}: ${insp.stderr}`);
      const parsed = JSON.parse(insp.stdout) as { ok: boolean; topic: string };
      assert.equal(parsed.ok, true);
      assert.equal(parsed.topic, topic);
    }

    const impactChain = runBcas([
      "inspect",
      "impact",
      "cardiovascular",
      "--workspace",
      labDir,
      "--json",
    ]);
    assert.equal(impactChain.status, 0, impactChain.stderr);
    const impactStage = runBcas([
      "inspect",
      "impact",
      "measurement",
      "--workspace",
      labDir,
      "--json",
    ]);
    assert.equal(impactStage.status, 0, impactStage.stderr);
    const impactData = JSON.parse(impactStage.stdout) as {
      data: { stageDownstream: string[] };
    };
    assert.ok(impactData.data.stageDownstream.includes("analysis"));

    const impactGroup = runBcas(["inspect", "impact", "child", "--workspace", labDir, "--json"]);
    assert.equal(impactGroup.status, 0, impactGroup.stderr);
    const groupData = JSON.parse(impactGroup.stdout) as {
      data: { kind: string; phase: string; params: string[]; stageDownstream: string[] };
    };
    assert.equal(groupData.data.kind, "param_group");
    assert.equal(groupData.data.phase, "baseline");
    assert.ok(groupData.data.params.includes("chSesHR"));
    assert.ok(groupData.data.stageDownstream.includes("world"));

    // Verify inspect sees our custom plugins
    const chainsInsp = runBcas(["inspect", "chains", "--workspace", labDir]);
    assert.equal(chainsInsp.status, 0);
    assert.ok(chainsInsp.stdout.includes("smoking_risk"));
  });

  it("runs `bcas check` with dynamic plugins, parity gate, low-denominator warnings, --sweep, and --sensitivity", () => {
    // Run check --N 2000 (triggers fast_draft + low-denominator warning + custom chain & check)
    const cfg = createDefaultSettings();
    cfg.world.p.N = 2_000;
    const cfgPath = join(labDir, "fast-cfg.json");
    writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), "utf8");

    const checkRes = runBcas([
      "check",
      "--workspace",
      labDir,
      "--config",
      cfgPath,
      "--N",
      "2000",
      "--json",
    ]);
    // Exit may be 0 or 1 depending on N=2000 Monte Carlo variance, so parse JSON cleanly
    assert.ok(checkRes.status === 0 || checkRes.status === 1, checkRes.stderr);
    const out = JSON.parse(checkRes.stdout) as CheckCommandOutput;
    assert.equal(out.mode, "fast_draft");
    assert.equal(out.verified, false);
    assert.equal(out.parity.ok, true);
    assert.ok(out.parity.checkedSamples > 0);
    assert.ok(out.lowDenominatorWarnings.length > 0);
    assert.ok(out.customPlugins.chains.includes("smoking_risk"));
    assert.ok(out.customPlugins.checks.includes("older_dementia_check"));
    assert.ok(out.customPlugins.wrappedStages.includes("measurement"));

    // Verify compact text mode prints DRAFT banner and tail-noise warning
    const textRes = runBcas(["check", "--workspace", labDir, "--config", cfgPath, "--N", "2000"]);
    assert.ok(textRes.stdout.includes("DRAFT"));
    assert.ok(textRes.stdout.includes("Low-denominator tail-noise warning"));

    // Verify --sweep detects break-point on extreme amyloid hazard
    const sweepRes = runBcas([
      "check",
      "--workspace",
      labDir,
      "--N",
      "1500",
      "--sweep",
      "ext.smoking_risk.memEffectPerYr=0:-0.2:3",
      "--json",
    ]);
    assert.ok(sweepRes.status === 0 || sweepRes.status === 1, sweepRes.stderr);
    const sweepData = JSON.parse(sweepRes.stdout) as CheckCommandOutput;
    assert.ok(sweepData.sweep);
    assert.equal(sweepData.sweep.points.length, 3);
    assert.equal(sweepData.sweep.paramPath, "ext.smoking_risk.memEffectPerYr");

    // Verify --sensitivity outputs cross-check perturbation trade-off rows
    const sensRes = runBcas([
      "check",
      "--workspace",
      labDir,
      "--N",
      "1500",
      "--sensitivity",
      "--json",
    ]);
    assert.ok(sensRes.status === 0 || sensRes.status === 1, sensRes.stderr);
    const sensData = JSON.parse(sensRes.stdout) as CheckCommandOutput;
    assert.ok(sensData.sensitivity && sensData.sensitivity.length > 0);
    assert.ok(sensData.sensitivity.some((r) => r.paramPath === "ext.smoking_risk.memEffectPerYr"));

    // Verify lint & equations accept --workspace
    const lintRes = runBcas(["lint", cfgPath, "--workspace", labDir, "--json"]);
    assert.equal(lintRes.status, 0, lintRes.stderr);
    const eqRes = runBcas(["equations", "--workspace", labDir]);
    assert.equal(eqRes.status, 0, eqRes.stderr);
    assert.ok(eqRes.stdout.includes("Smoking Risk"));
    assert.ok(readFileSync(join(labDir, "bcas.config.json"), "utf8").includes("aging-mockup-lab"));
  });
});
