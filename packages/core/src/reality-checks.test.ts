import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import {
  diffScorecards,
  evaluateRealityChecks,
  REALITY_CHECK_SPECS,
  type RealityCheckScorecard,
} from "./reality-checks.ts";
import { createDefaultSettings, createDefaultWorldConfig, parseSettingsJson } from "./schema.ts";
import { runWorld } from "./world.ts";

describe("@bcas/core Milestone Gate: 12 Empirical Reality Checks (N = 120,000, v104 & v105)", () => {
  it("passes ALL 12/12 empirical Reality Checks in v105 default world (stroke + lewy + ftld) in < 10s", (t) => {
    const settings = createDefaultSettings();
    assert.equal(settings.world.p.N, 120_000);
    assert.equal(settings.world.p.seed, 7);
    assert.equal(settings.world.p.stroke, true);
    assert.equal(settings.world.p.lewy, true);
    assert.equal(settings.world.p.ftld, true);

    const t0 = performance.now();
    const world = runWorld(settings.world);
    const tWorldMs = performance.now() - t0;

    const scorecard = evaluateRealityChecks(world, settings.measure.ms);
    const totalMs = tWorldMs + scorecard.elapsedMs;

    t.diagnostic(
      `v105 N=120,000 benchmark: runWorld=${tWorldMs.toFixed(1)} ms, checks=${scorecard.elapsedMs.toFixed(1)} ms, total=${totalMs.toFixed(1)} ms, pass=${scorecard.passCount}/${scorecard.totalCount}`,
    );
    assert.equal(scorecard.totalCount, 12);
    assert.equal(scorecard.passCount, 12);
    assert.ok(
      totalMs < 10_000,
      `Expected v105 runWorld + evaluateRealityChecks < 10,000 ms, took ${totalMs.toFixed(1)} ms`,
    );

    for (const check of scorecard.checks) {
      assert.ok(check.simulated !== null && Number.isFinite(check.simulated), `${check.id} null`);
      assert.equal(
        check.inRange,
        true,
        `v105 check ${check.id} failed: sim=${check.simulated}, target=${check.target}`,
      );
      assert.equal(check.status, "pass");
    }
    const dem6569 = scorecard.byId.dem6569;
    assert.ok(
      dem6569.simulated !== null && dem6569.simulated >= 1.0 && dem6569.simulated <= 4.0,
      `Expected v105 dem6569 inside [1.0%, 4.0%], got ${dem6569.simulated}`,
    );
  });

  it("passes 11/12 v104 Reality Checks in < 10s, reproduces dem6569 puzzle, and audits regressions", (t) => {
    const rawJson = readFileSync(
      new URL("../../../configs/v104-baseline.json", import.meta.url),
      "utf8",
    );
    const parsed = parseSettingsJson(rawJson);
    assert.equal(parsed.validation.valid, true);
    assert.equal(parsed.settings.world.p.N, 120_000);
    assert.equal(parsed.settings.world.p.seed, 7);

    const t0 = performance.now();
    const world = runWorld(parsed.settings.world);
    const tWorldMs = performance.now() - t0;

    const scorecard = evaluateRealityChecks(world, parsed.settings.measure.ms);
    const totalMs = tWorldMs + scorecard.elapsedMs;

    t.diagnostic(
      `v104 N=120,000 benchmark: runWorld=${tWorldMs.toFixed(1)} ms, checks=${scorecard.elapsedMs.toFixed(1)} ms, total=${totalMs.toFixed(1)} ms, pass=${scorecard.passCount}/${scorecard.totalCount}`,
    );
    for (const check of scorecard.checks) {
      const valStr = check.simulated !== null ? check.simulated.toFixed(3) : "null";
      t.diagnostic(
        `  ${check.id.padEnd(9)} | sim=${valStr.padStart(7)} ${check.unit?.padEnd(5) ?? ""} | target=${check.target.padEnd(18)} | ${check.status.toUpperCase()} (N=${check.sampleSize})`,
      );
    }

    assert.equal(scorecard.totalCount, REALITY_CHECK_SPECS.length);
    assert.equal(scorecard.totalCount, 12);
    assert.ok(
      totalMs < 10_000,
      `Expected runWorld + evaluateRealityChecks < 10,000 ms, took ${totalMs.toFixed(1)} ms`,
    );

    // Checks 1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12 MUST ALL PASS
    const expectedPassingIds = [
      "ab5059",
      "ab8089",
      "dem90p",
      "inc9094",
      "childCog",
      "hip3545",
      "hip7079",
      "med23",
      "maint15",
      "hmE4p",
      "hmE4n",
    ] as const;

    for (const id of expectedPassingIds) {
      const entry = scorecard.byId[id];
      assert.ok(entry.simulated !== null && Number.isFinite(entry.simulated), `${id} null`);
      assert.equal(
        entry.inRange,
        true,
        `Reality check ${id} (${entry.label}) failed: sim=${entry.simulated}, target=${entry.target}`,
      );
      assert.equal(entry.status, "pass");
    }

    // Check 3 (dem6569): reproduces expected v104 underprediction (~0.6-0.7%, below 1%-4% target)
    const dem6569 = scorecard.byId.dem6569;
    assert.equal(dem6569.knownPuzzle, true);
    assert.equal(dem6569.inRange, false);
    assert.equal(dem6569.status, "warn");
    assert.ok(
      dem6569.simulated !== null && dem6569.simulated > 0.3 && dem6569.simulated < 1.0,
      `Expected v104 dem6569 underprediction ~0.6-0.7%, got ${dem6569.simulated}`,
    );
    assert.equal(scorecard.passCount, 11);

    // Self-diff detects zero regressions
    const selfDiff = diffScorecards(scorecard, scorecard);
    assert.equal(selfDiff.hasRegressions, false);
    assert.equal(selfDiff.regressions.length, 0);

    // Synthetic candidate scorecard regression detection
    const brokenAb5059 = {
      ...scorecard.byId.ab5059,
      simulated: 0.0,
      inRange: false,
      status: "fail" as const,
    };
    const driftedMed23 = { ...scorecard.byId.med23, simulated: 84.5 };
    const candidate: RealityCheckScorecard = {
      ...scorecard,
      passCount: scorecard.passCount - 1,
      checks: scorecard.checks.map((c) =>
        c.id === "ab5059" ? brokenAb5059 : c.id === "med23" ? driftedMed23 : c,
      ),
      byId: {
        ...scorecard.byId,
        ab5059: brokenAb5059,
        med23: driftedMed23,
      },
    };

    const rangeDiff = diffScorecards(scorecard, candidate);
    assert.equal(rangeDiff.hasRegressions, true);
    assert.equal(rangeDiff.regressions.length, 1);
    assert.equal(rangeDiff.regressions[0]?.id, "ab5059");

    const tightDiff = diffScorecards(scorecard, candidate, { maxDelta: 1.0 });
    assert.equal(tightDiff.hasRegressions, true);
    assert.deepEqual(
      tightDiff.regressions.map((r) => r.id),
      ["ab5059", "med23"],
    );

    // Verify disabling AD chain drops ab8089 out of range and diffScorecards catches it on a real world
    const noAdCfg = createDefaultWorldConfig();
    noAdCfg.p.N = 10_000;
    noAdCfg.p.ad = false;
    const noAdWorld = runWorld(noAdCfg);
    const noAdScorecard = evaluateRealityChecks(noAdWorld);
    assert.equal(noAdScorecard.byId.ab8089.simulated, 0);
    assert.equal(noAdScorecard.byId.ab8089.inRange, false);
    const noAdDiff = diffScorecards(scorecard, noAdScorecard);
    assert.equal(noAdDiff.hasRegressions, true);
    assert.ok(noAdDiff.regressions.some((r) => r.id === "ab8089"));
  });
});
