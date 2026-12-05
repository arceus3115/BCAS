import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { createDefaultSettings } from "@bcas/core";
import {
  applySetOverrides,
  type ExperimentCommandOutput,
  type StartDryRunOutput,
  slugifyHypothesis,
} from "./onboarding.ts";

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

describe("@bcas/cli scientist-friendly onboarding (`bcas start` & `bcas experiment`)", () => {
  let tmpDir = "";
  let labDir = "";

  before(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "bcas-onboarding-test-"));
    labDir = join(tmpDir, "scientist-lab");
  });

  after(() => {
    if (tmpDir && existsSync(tmpDir)) {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("coerces --set overrides, enforces ad/adx exclusivity, and suggests close keys on typos", () => {
    assert.equal(slugifyHypothesis("What if APOE4 risk were 4x?!"), "what-if-apoe4-risk-were-4x");

    const { settings, applied } = applySetOverrides(createDefaultSettings(), [
      "adx=true",
      "e4HR=4.2",
      "ext.synuclein.slope=-0.05",
    ]);
    assert.equal(settings.world.p.adx, true);
    assert.equal(settings.world.p.ad, false, "adx=true should auto-disable ad");
    assert.equal(settings.world.p.e4HR, 4.2);
    assert.equal(settings.world.ext?.synuclein?.slope, -0.05);
    assert.ok(applied.some((a) => a.includes("ad=false")));

    assert.throws(
      () => applySetOverrides(createDefaultSettings(), ["e4H=4.0"]),
      /Did you mean:.*e4HR/,
    );
  });

  it("initializes a workspace on-demand via `bcas start --dry-run` and runs 1-command `bcas experiment` end-to-end", () => {
    // 1. `bcas start <dir> --dry-run` creates workspace + scientist README automatically
    const startRes = runBcas(["start", labDir, "--name", "Memory Lab", "--dry-run", "--json"]);
    assert.equal(startRes.status, 0, startRes.stderr || startRes.stdout);
    const startOut = JSON.parse(startRes.stdout) as StartDryRunOutput;
    assert.equal(startOut.ok, true);
    assert.equal(startOut.initializedNow, true);
    assert.equal(existsSync(join(labDir, "bcas.config.json")), true);
    const wsReadme = readFileSync(join(labDir, "README.md"), "utf8");
    assert.ok(wsReadme.includes("bcas experiment"));
    assert.ok(wsReadme.includes("bcas dev --workspace . --open"));

    // 2. Single-command `bcas experiment` runs check, saves ledger, and renders interactive HTML mockup
    const expRes = runBcas([
      "experiment",
      "Stronger APOE4 effect",
      "--set",
      "e4HR=4.0",
      "--N",
      "1500",
      "--strata",
      "apoe",
      "--falsifiable",
      "APOE e4 carriers show higher dementia prevalence by age 80",
      "--workspace",
      labDir,
      "--open",
      "--json",
    ]);
    assert.ok(expRes.status === 0 || expRes.status === 1, expRes.stderr || expRes.stdout);
    const expOut = JSON.parse(expRes.stdout) as ExperimentCommandOutput;
    assert.equal(expOut.slug, "stronger-apoe4-effect");
    assert.equal(expOut.verified, false);
    assert.equal(expOut.openedInBrowser, false, "BCAS_NO_OPEN=1 suppresses browser spawn in tests");
    assert.equal(existsSync(expOut.htmlPath), true);
    assert.ok(expOut.appliedOverrides.includes("e4HR=4"));

    const html = readFileSync(expOut.htmlPath, "utf8");
    assert.ok(html.includes("Hypothesis Hero Evidence"));
    assert.ok(html.includes("Stronger APOE4 effect"));
    assert.ok(html.includes("APOE e4 carriers show higher dementia prevalence"));
  });
});
