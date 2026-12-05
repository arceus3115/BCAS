import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  compareWorlds,
  createDefaultChainRegistry,
  createDefaultWorldConfig,
  defineCausalChain,
  interpolateCohortCurve,
  runWorld,
} from "./index.ts";

describe("@bcas/core paired-world counterfactual comparator (compareWorlds)", () => {
  it("quantifies stratified cohort divergence for an out-of-tree smoking onset plugin", () => {
    const smokingChain = defineCausalChain({
      id: "cf_smoking_test",
      label: "Smoking -> CV Risk",
      dependsOn: ["cardiovascular"],
      paramsSchema: [
        {
          key: "enabled",
          label: "Enabled",
          type: "boolean",
          group: "cf_smoking_test",
          default: true,
          basis: "assumption",
          description: "Toggle smoking vascular multiplier.",
        },
      ],
      extraChannels: [
        {
          id: "smokeExp",
          label: "Early-adulthood smoking exposure",
          unit: "proportion",
          tier: "baseline",
          basis: "empirical",
          citation: "Historical US smoking cohort curves",
          description: "Mean smoking prevalence ages 18-40.",
        },
      ],
      hooks: {
        modifyOnsetHazards(ctx, mults) {
          if (ctx.extParams.enabled === false) return;
          const sex = ctx.female ? "women" : "men";
          let sum = 0;
          for (let a = 18; a <= 40; a++) {
            sum += interpolateCohortCurve(ctx.config.cohort, "smoking", ctx.birthYear + a, sex);
          }
          const exp = sum / 23 / 100;
          const buf = ctx.store.extraChannels.smokeExp;
          if (buf) buf[ctx.personId] = exp;
          mults.cvRiskHrMult *= 2 ** exp;
        },
      },
      describeEquations: () => ["cvRiskHazard *= 2^(smokeExp)"],
    });

    const reg = createDefaultChainRegistry().register(smokingChain);
    const baseCfg = createDefaultWorldConfig();
    baseCfg.p.N = 10_000;
    baseCfg.ext = { cf_smoking_test: { enabled: false } };

    const candCfg = createDefaultWorldConfig();
    candCfg.p.N = 10_000;
    candCfg.ext = { cf_smoking_test: { enabled: true } };

    const res = compareWorlds(baseCfg, candCfg, {
      subgroup: { aliveOnly: false },
      strataPreset: "cohorts",
      chainRegistry: reg,
    });

    assert.equal(res.populationSize, 10_000);
    assert.ok(res.scorecardDiff !== null);
    assert.ok((res.overall.deltas.vascularRiskBy60Pct ?? 0) > 3.0);

    const c20 = res.strata.find((s) => s.id === "cohort_1920s");
    const c00 = res.strata.find((s) => s.id === "cohort_2000s");
    assert.ok(c20 && c00);
    assert.ok(
      (c20.deltas.vascularRiskBy60Pct ?? 0) > (c00.deltas.vascularRiskBy60Pct ?? 0) + 3.0,
      "Expected stronger age-60 CV shift in 1920s than 2000s cohorts",
    );
    assert.ok((c20.candidate.extraChannelMeans.smokeExp ?? 0) > 0.35);
    assert.ok((c00.candidate.extraChannelMeans.smokeExp ?? 1) < 0.15);
  });

  it("captures same-life childhood mortality filtering transitions in ages 80-90", () => {
    const baseCfg = createDefaultWorldConfig();
    baseCfg.p.N = 10_000;
    baseCfg.p.child = false;

    const candCfg = createDefaultWorldConfig();
    candCfg.p.N = 10_000;
    candCfg.p.child = true;

    const baseWorld = runWorld(baseCfg);
    const candWorld = runWorld(candCfg);
    const cmp = compareWorlds(baseWorld, candWorld, {
      subgroup: { ageMin: 80, ageMax: 90, aliveOnly: true },
      strataPreset: "sex",
      includeScorecard: false,
    });

    assert.equal(cmp.scorecardDiff, null);
    assert.ok(cmp.overall.sameLifeTransition.baselineMatchedCount > 300);
    assert.ok(cmp.overall.sameLifeTransition.diedInChildhoodInCandidateCount > 10);
    assert.equal(cmp.strata.length, 2);
  });

  it("rejects comparing worlds of different population sizes", () => {
    const a = createDefaultWorldConfig();
    a.p.N = 500;
    const b = createDefaultWorldConfig();
    b.p.N = 600;
    assert.throws(() => compareWorlds(a, b, { includeScorecard: false }), RangeError);
  });
});
