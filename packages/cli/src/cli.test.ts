import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ChainRegistry,
  createDefaultSettings,
  createDefaultWorldConfig,
  type WorldParams,
} from "@bcas/core";
import { type StagePlugin, StageRegistry } from "@bcas/stages";
import {
  type BenchCommandOutput,
  type CompareWorldsCommandOutput,
  type EquationsCommandOutput,
  type EvaluateBiasCommandOutput,
  type ExportCommandOutput,
  type LintReport,
  lintConfigData,
  type PreviewCommandOutput,
  type TestCommandOutput,
} from "./index.ts";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const CLI_ENTRY = resolve(REPO_ROOT, "packages/cli/src/cli.ts");
const CLI_BIN = resolve(REPO_ROOT, "node_modules/.bin/aging-check");
const BCAS_BIN = resolve(REPO_ROOT, "node_modules/.bin/bcas");
const V104_BASELINE = resolve(REPO_ROOT, "configs/v104-baseline.json");

function runCliSubprocess(
  args: readonly string[],
  executable: string = process.execPath,
  prependCliEntry = true,
): { readonly status: number; readonly stdout: string; readonly stderr: string } {
  const fullArgs = prependCliEntry ? [CLI_ENTRY, ...args] : [...args];
  const res = spawnSync(executable, fullArgs, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    timeout: 60_000,
  });
  return {
    status: res.status ?? -1,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

describe("@bcas/cli (`aging-check`) unit & end-to-end suite", () => {
  let tmpDir = "";
  let smallSettingsPath = "";
  let smallNoAdPath = "";
  let smallSeed99Path = "";
  let smallExpandedAdPath = "";
  let standaloneWorldPath = "";
  let invalidWorldPath = "";
  let invalidSettingsPath = "";
  let malformedJsonPath = "";

  before(() => {
    tmpDir = mkdtempSync(join(tmpdir(), "bcas-cli-test-"));

    const smallSettings = createDefaultSettings();
    smallSettings.world.p.N = 4_000;
    smallSettingsPath = join(tmpDir, "small-settings.json");
    writeFileSync(smallSettingsPath, JSON.stringify(smallSettings, null, 2), "utf8");

    const smallNoAd = createDefaultSettings();
    smallNoAd.world.p.N = 4_000;
    smallNoAd.world.p.ad = false;
    smallNoAdPath = join(tmpDir, "small-noad.json");
    writeFileSync(smallNoAdPath, JSON.stringify(smallNoAd, null, 2), "utf8");

    const smallSeed99 = createDefaultSettings();
    smallSeed99.world.p.N = 4_000;
    smallSeed99.world.p.seed = 99;
    smallSeed99Path = join(tmpDir, "small-seed99.json");
    writeFileSync(smallSeed99Path, JSON.stringify(smallSeed99, null, 2), "utf8");

    const smallExpanded = createDefaultSettings();
    smallExpanded.world.p.N = 2_000;
    smallExpanded.world.p.ad = false;
    smallExpanded.world.p.adx = true;
    smallExpandedAdPath = join(tmpDir, "small-adx.json");
    writeFileSync(smallExpandedAdPath, JSON.stringify(smallExpanded, null, 2), "utf8");

    const standaloneWorld = createDefaultWorldConfig();
    standaloneWorld.p.N = 1_500;
    standaloneWorldPath = join(tmpDir, "standalone-world.json");
    writeFileSync(standaloneWorldPath, JSON.stringify(standaloneWorld, null, 2), "utf8");

    const badWorld = createDefaultWorldConfig() as unknown as {
      p: Record<string, unknown>;
      cohort: unknown;
    };
    badWorld.p.mort70 = 15;
    badWorld.p.ad = true;
    badWorld.p.adx = true;
    badWorld.p.bogusKey = 42;
    invalidWorldPath = join(tmpDir, "invalid-world.json");
    writeFileSync(invalidWorldPath, JSON.stringify(badWorld, null, 2), "utf8");

    const badSettings = createDefaultSettings() as unknown as {
      kind: string;
      v: number;
      world: { p: Record<string, unknown>; cohort: unknown };
      measure: { ms: { mem: { val: number } }; msVar: string; mx: Record<string, unknown> };
    };
    badSettings.world.p.e4Freq = 1.4;
    badSettings.measure.ms.mem.val = 1.5;
    invalidSettingsPath = join(tmpDir, "invalid-settings.json");
    writeFileSync(invalidSettingsPath, JSON.stringify(badSettings, null, 2), "utf8");

    malformedJsonPath = join(tmpDir, "malformed.json");
    writeFileSync(malformedJsonPath, "{ invalid json", "utf8");
  });

  after(() => {
    if (tmpDir) {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("prints help with exit-code documentation via --help, -h, and node_modules/.bin/aging-check", () => {
    const helpRes = runCliSubprocess(["--help"]);
    assert.equal(helpRes.status, 0);
    assert.match(helpRes.stdout, /Exit Codes:/);
    for (const cmd of [
      "test",
      "lint",
      "evaluate-bias",
      "equations",
      "export",
      "bench",
      "preview",
    ]) {
      assert.ok(helpRes.stdout.includes(cmd), `Missing command ${cmd} in help output`);
    }

    const shortHelp = runCliSubprocess(["test", "-h"]);
    assert.equal(shortHelp.status, 0);
    assert.match(shortHelp.stdout, /aging-check/);

    assert.equal(existsSync(CLI_BIN), true, "Expected node_modules/.bin/aging-check symlink");
    const binHelp = runCliSubprocess(["--help"], CLI_BIN, false);
    assert.equal(binHelp.status, 0);
    assert.match(binHelp.stdout, /aging-check/);

    assert.equal(existsSync(BCAS_BIN), true, "Expected node_modules/.bin/bcas symlink");
    const bcasBinHelp = runCliSubprocess(["--help"], BCAS_BIN, false);
    assert.equal(bcasBinHelp.status, 0);
    assert.match(bcasBinHelp.stdout, /bcas/);

    const npxHelp = runCliSubprocess(["--no-install", "bcas", "--help"], "npx", false);
    assert.equal(npxHelp.status, 0, `npx bcas failed: ${npxHelp.stderr}`);
    assert.match(npxHelp.stdout, /bcas/);

    const unknownCmd = runCliSubprocess(["does-not-exist"]);
    assert.equal(unknownCmd.status, 2);
    assert.match(unknownCmd.stderr, /Unknown command/);

    const badFlag = runCliSubprocess(["bench", "--runs", "abc"]);
    assert.equal(badFlag.status, 2);
    assert.match(badFlag.stderr, /Invalid integer/);
  });

  it("lints valid SettingsDocument & WorldConfig cleanly and exits non-zero on invalid configs & DAG cycles", () => {
    // Valid v104 baseline
    const baseLint = runCliSubprocess(["lint", V104_BASELINE, "--json"]);
    assert.equal(baseLint.status, 0, baseLint.stderr);
    const baseReport = JSON.parse(baseLint.stdout) as LintReport;
    assert.equal(baseReport.valid, true);
    assert.equal(baseReport.format, "settings");
    assert.equal(baseReport.errorCount, 0);
    assert.equal(baseReport.chains.hasCycle, false);
    assert.equal(baseReport.stages.hasCycle, false);

    // Valid standalone WorldConfig
    const worldLint = runCliSubprocess(["lint", standaloneWorldPath, "--json"]);
    assert.equal(worldLint.status, 0);
    const worldReport = JSON.parse(worldLint.stdout) as LintReport;
    assert.equal(worldReport.valid, true);
    assert.equal(worldReport.format, "world");

    // Invalid standalone WorldConfig (range + ad/adx conflict + unknown key)
    const badWorldLint = runCliSubprocess(["lint", invalidWorldPath, "--json"]);
    assert.equal(badWorldLint.status, 1);
    const badWorldReport = JSON.parse(badWorldLint.stdout) as LintReport;
    assert.equal(badWorldReport.valid, false);
    assert.ok(badWorldReport.issues.some((i) => i.code === "OUT_OF_RANGE"));
    assert.ok(badWorldReport.issues.some((i) => i.code === "AD_CASCADES_MUTUALLY_EXCLUSIVE"));
    assert.ok(badWorldReport.issues.some((i) => i.code === "UNKNOWN_KEY"));

    // Invalid SettingsDocument (probability > 1 in world and measurement)
    const badSetLint = runCliSubprocess(["lint", invalidSettingsPath, "--json"]);
    assert.equal(badSetLint.status, 1);
    const badSetReport = JSON.parse(badSetLint.stdout) as LintReport;
    assert.equal(badSetReport.valid, false);
    assert.ok(badSetReport.issues.some((i) => i.path === "world.p.e4Freq"));
    assert.ok(badSetReport.issues.some((i) => i.path === "measure.ms.mem.val"));

    // Malformed JSON and missing file
    assert.equal(runCliSubprocess(["lint", malformedJsonPath]).status, 1);
    assert.equal(runCliSubprocess(["lint", join(tmpDir, "missing.json")]).status, 1);

    // Programmatic DAG cycle detection via lintConfigData
    const cyclicChains = new ChainRegistry<WorldParams>()
      .register({
        id: "c1",
        label: "C1",
        version: 1,
        dependsOn: ["c2"],
        paramsSchema: [],
        variableEdges: [{ from: "v1", to: "v2" }],
        validate: () => [],
        describeEquations: () => [],
      })
      .register({
        id: "c2",
        label: "C2",
        version: 1,
        dependsOn: ["c1"],
        paramsSchema: [],
        variableEdges: [{ from: "v2", to: "v1" }],
        validate: () => [],
        describeEquations: () => [],
      });
    const cyclicStages = new StageRegistry()
      .register({
        id: "s1",
        label: "S1",
        dependsOn: ["s2"],
        defaultConfig: {},
        paramsSchema: [],
        validateConfig: () => [],
        execute: () => ({}),
      } satisfies StagePlugin)
      .register({
        id: "s2",
        label: "S2",
        dependsOn: ["s1"],
        defaultConfig: {},
        paramsSchema: [],
        validateConfig: () => [],
        execute: () => ({}),
      } satisfies StagePlugin);

    const cycleReport = lintConfigData(createDefaultWorldConfig(), {
      chainRegistry: cyclicChains,
      stageRegistry: cyclicStages,
    });
    assert.equal(cycleReport.valid, false);
    assert.equal(cycleReport.chains.hasCycle, true);
    assert.equal(cycleReport.stages.hasCycle, true);
    assert.ok(cycleReport.issues.some((i) => i.code === "CHAIN_CYCLE"));
    assert.ok(cycleReport.issues.some((i) => i.code === "VARIABLE_CYCLE"));
    assert.ok(cycleReport.issues.some((i) => i.code === "STAGE_CYCLE"));
  });

  it("runs `test` with known-puzzle policy on v104 baseline, passes 12/12 strict on v105 default, and catches `--diff` & drift regressions", () => {
    // Default v105 config passes ALL 12/12 checks even under --strict
    const v105Test = runCliSubprocess(["test", "--strict", "--json"]);
    assert.equal(v105Test.status, 0, v105Test.stderr || v105Test.stdout);
    const v105Out = JSON.parse(v105Test.stdout) as TestCommandOutput;
    assert.equal(v105Out.ok, true);
    assert.equal(v105Out.passCount, 12);
    assert.equal(v105Out.warnCount, 0);
    assert.equal(v105Out.failCount, 0);
    assert.deepEqual(v105Out.knownPuzzleWarnings, []);

    const scorecardPath = join(tmpDir, "v104-scorecard.json");
    const baseTest = runCliSubprocess([
      "test",
      "--config",
      V104_BASELINE,
      "--write-scorecard",
      scorecardPath,
      "--json",
    ]);
    assert.equal(baseTest.status, 0, baseTest.stderr || baseTest.stdout);
    const baseOut = JSON.parse(baseTest.stdout) as TestCommandOutput;
    assert.equal(baseOut.ok, true);
    assert.equal(baseOut.passCount, 11);
    assert.equal(baseOut.warnCount, 1);
    assert.equal(baseOut.failCount, 0);
    assert.deepEqual(baseOut.knownPuzzleWarnings, ["dem6569"]);
    assert.equal(existsSync(scorecardPath), true);

    // Strict mode treats known-puzzle WARN as failure
    const smallBaseScorecardPath = join(tmpDir, "small-scorecard.json");
    const smallSeed7Res = runCliSubprocess([
      "test",
      "--config",
      smallSettingsPath,
      "--write-scorecard",
      smallBaseScorecardPath,
      "--json",
    ]);
    // Even if small N shifts noisy checks, scorecard JSON is written cleanly
    assert.equal(existsSync(smallBaseScorecardPath), true);
    const smallSeed7Out = JSON.parse(smallSeed7Res.stdout) as TestCommandOutput;
    assert.equal(smallSeed7Out.scorecard.totalCount, 12);

    // Regression diff: disabling AD breaks ab8089 and exits non-zero (1)
    const noAdDiff = runCliSubprocess([
      "test",
      "--config",
      smallNoAdPath,
      "--diff",
      scorecardPath,
      "--json",
    ]);
    assert.equal(noAdDiff.status, 1);
    const noAdOut = JSON.parse(noAdDiff.stdout) as TestCommandOutput;
    assert.equal(noAdOut.ok, false);
    assert.ok(noAdOut.diff?.hasRegressions);
    assert.ok(noAdOut.diff?.regressions.some((r) => r.id === "ab8089"));

    // Numeric drift diff: different seed with tight --max-delta triggers regression exit 1
    const driftDiff = runCliSubprocess([
      "test",
      "--config",
      smallSeed99Path,
      "--diff",
      smallBaseScorecardPath,
      "--max-delta",
      "0.0001",
      "--json",
    ]);
    assert.equal(driftDiff.status, 1);
    const driftOut = JSON.parse(driftDiff.stdout) as TestCommandOutput;
    assert.equal(driftOut.ok, false);
    assert.ok(driftOut.diff?.hasRegressions);

    // Diffing directly against another config JSON works cleanly too
    const configDiff = runCliSubprocess([
      "test",
      "--config",
      smallNoAdPath,
      "--diff",
      smallSettingsPath,
      "--json",
    ]);
    assert.equal(configDiff.status, 1);
    const configDiffOut = JSON.parse(configDiff.stdout) as TestCommandOutput;
    assert.equal(configDiffOut.diff?.sourceKind, "config");
    assert.equal(configDiffOut.diff?.hasRegressions, true);
  });

  it("evaluates selection & measurement bias across presets including longitudinal Jaccard overlap", () => {
    const superRes = runCliSubprocess([
      "evaluate-bias",
      "--preset",
      "superager",
      "--N",
      "12000",
      "--json",
    ]);
    assert.equal(superRes.status, 0, superRes.stderr);
    const superOut = JSON.parse(superRes.stdout) as EvaluateBiasCommandOutput;
    assert.equal(superOut.preset, "superager");
    assert.equal(superOut.longitudinalOverlap, null);
    assert.ok(superOut.qualifyingSampleSize > 20);
    assert.ok(superOut.truePopulationR !== null && superOut.measuredSampleR !== null);
    assert.ok((superOut.totalAttenuationPct ?? 0) > 10);

    const maintRes = runCliSubprocess([
      "evaluate-bias",
      "--preset",
      "slope_maintainer",
      "--N",
      "12000",
      "--json",
    ]);
    assert.equal(maintRes.status, 0, maintRes.stderr);
    const maintOut = JSON.parse(maintRes.stdout) as EvaluateBiasCommandOutput;
    assert.equal(maintOut.preset, "slope_maintainer");
    assert.ok(maintOut.longitudinalOverlap !== null);
    assert.ok(
      maintOut.longitudinalOverlap.eligibleJaccard > 0.1 &&
        maintOut.longitudinalOverlap.eligibleJaccard < 0.7,
      `Expected noisy slope maintainer Jaccard in (0.1, 0.7), got ${maintOut.longitudinalOverlap.eligibleJaccard}`,
    );

    const a4Res = runCliSubprocess([
      "evaluate-bias",
      "--preset",
      "a4_like",
      "--N",
      "8000",
      "--json",
    ]);
    assert.equal(a4Res.status, 0, a4Res.stderr);
    const a4Out = JSON.parse(a4Res.stdout) as EvaluateBiasCommandOutput;
    assert.equal(a4Out.preset, "a4_like");
    assert.ok(a4Out.selectedSampleSize > 20);
  });

  it("prints live dynamically generated equations for default and modified configs", () => {
    const defEq = runCliSubprocess(["equations", "--json"]);
    assert.equal(defEq.status, 0, defEq.stderr);
    const defOut = JSON.parse(defEq.stdout) as EquationsCommandOutput;
    assert.equal(defOut.ok, true);
    assert.equal(defOut.chains.length, 12);
    assert.match(defOut.text, /AD cascade \(basic\) \(ACTIVE\)/);
    assert.match(defOut.text, /AD cascade \(expanded\) \(INACTIVE\)/);

    const adxEq = runCliSubprocess(["equations", "--config", smallExpandedAdPath, "--json"]);
    assert.equal(adxEq.status, 0, adxEq.stderr);
    const adxOut = JSON.parse(adxEq.stdout) as EquationsCommandOutput;
    assert.match(adxOut.text, /AD cascade \(basic\) \(INACTIVE\)/);
    assert.match(adxOut.text, /AD cascade \(expanded\) \(ACTIVE\)/);
  });

  it("exports studyyear.csv, visits.csv, and dictionary.csv via `export`", () => {
    const outDir = join(tmpDir, "export-out");
    const res = runCliSubprocess([
      "export",
      "--out",
      outDir,
      "--config",
      smallSettingsPath,
      "--preset",
      "nondemented",
      "--json",
    ]);
    assert.equal(res.status, 0, res.stderr);
    const out = JSON.parse(res.stdout) as ExportCommandOutput;
    assert.equal(out.ok, true);
    assert.equal(existsSync(out.files.studyyearCsv), true);
    assert.equal(existsSync(out.files.visitsCsv), true);
    assert.equal(existsSync(out.files.dictionaryCsv), true);

    const studyLines = readFileSync(out.files.studyyearCsv, "utf8").split("\n");
    const visitLines = readFileSync(out.files.visitsCsv, "utf8").split("\n");
    const dictLines = readFileSync(out.files.dictionaryCsv, "utf8").split("\n");
    assert.equal(studyLines.length, out.rowCounts.studyyear + 1);
    assert.equal(visitLines.length, out.rowCounts.visits + 1);
    assert.equal(dictLines.length, out.rowCounts.dictionary + 1);
    assert.ok(out.rowCounts.studyyear > 100);
  });

  it("benchmarks simulation iterations and memory RSS via `bench`", () => {
    const res = runCliSubprocess(["bench", "--runs", "2", "--N", "2000", "--json"]);
    assert.equal(res.status, 0, res.stderr);
    const out = JSON.parse(res.stdout) as BenchCommandOutput;
    assert.equal(out.ok, true);
    assert.equal(out.runs, 2);
    assert.equal(out.populationN, 2_000);
    assert.equal(out.iterations.length, 2);
    assert.ok(out.meanWorldMs > 0);
    assert.ok(out.meanChecksMs > 0);
    assert.ok(out.peakRssMb > 0);
  });

  it("generates pure-SVG reality-checks.svg and trajectories.svg via `preview`", () => {
    const outDir = join(tmpDir, "preview-out");
    const res = runCliSubprocess([
      "preview",
      "--out",
      outDir,
      "--config",
      smallSettingsPath,
      "--N",
      "6000",
      "--json",
    ]);
    assert.equal(res.status, 0, res.stderr);
    const out = JSON.parse(res.stdout) as PreviewCommandOutput;
    assert.equal(out.ok, true);
    assert.equal(existsSync(out.files.realityChecksSvg), true);
    assert.equal(existsSync(out.files.trajectoriesSvg), true);

    const rcSvg = readFileSync(out.files.realityChecksSvg, "utf8");
    const trajSvg = readFileSync(out.files.trajectoriesSvg, "utf8");

    for (const svg of [rcSvg, trajSvg]) {
      assert.ok(svg.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
      assert.ok(svg.includes('<svg xmlns="http://www.w3.org/2000/svg"'));
      assert.ok(svg.trimEnd().endsWith("</svg>"));
      assert.equal(svg.includes("NaN"), false, "SVG must not contain NaN coordinates");
      assert.equal(svg.includes("Infinity"), false, "SVG must not contain Infinity coordinates");
    }

    assert.match(rcSvg, /BCAS Empirical Reality Checks Scorecard/);
    assert.match(rcSvg, /Amyloid\+ &amp; CU \(Ages 50–59\)/);
    assert.match(trajSvg, /Amyloid PET \(CL\) by APOE e4 Dosage/);
    assert.match(trajSvg, /Hippocampal Volume \(mL\) by Clinical Fate/);
  });

  it("runs paired same-life counterfactual comparisons via `compare-worlds`", () => {
    const res = runCliSubprocess([
      "compare-worlds",
      "--candidate-patch",
      '{"child":true}',
      "--age-min",
      "80",
      "--age-max",
      "90",
      "--strata",
      "sex",
      "--N",
      "6000",
      "--json",
    ]);
    assert.equal(res.status, 0, res.stderr);
    const out = JSON.parse(res.stdout) as CompareWorldsCommandOutput;
    assert.equal(out.ok, true);
    assert.equal(out.comparison.populationSize, 6000);
    assert.equal(out.comparison.strata.length, 2);
    assert.ok(out.comparison.overall.sameLifeTransition.diedInChildhoodInCandidateCount > 0);
    assert.ok(out.comparison.scorecardDiff !== null);
  });
});
