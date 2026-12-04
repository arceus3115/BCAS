import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ChainDependencyError,
  ChainRegistry,
  createDefaultChainRegistry,
  createDefaultRealityCheckRegistry,
  createDefaultWorldConfig,
  defineCausalChain,
  defineRealityCheck,
  diffScorecards,
  evaluateCohort,
  evaluateLife,
  evaluateRealityChecks,
  interpolateCohortCurve,
  LAB_STREAM_NAMESPACE_BIT,
  normal01,
  replayCohortSlots,
  runWorld,
  streamIdFor,
  validateWorldConfig,
} from "../index.ts";

describe("@bcas/core extensible causal hooks, extraChannels, and pluggable reality checks", () => {
  it("isolates hashed lab PRNG streams from core StreamIds and across plugins", () => {
    const s1 = streamIdFor("lab:smoking:packYears");
    const s2 = streamIdFor("lab:lewy_body:alphaSyn");
    assert.ok(s1 >= LAB_STREAM_NAMESPACE_BIT);
    assert.ok(s2 >= LAB_STREAM_NAMESPACE_BIT);
    assert.notEqual(s1, s2);
    assert.equal(s1, ChainRegistry.streamIdFor("smoking", "packYears"));
    assert.throws(() => streamIdFor("   "), RangeError);
  });

  it("enforces grounding metadata in defineCausalChain and defineRealityCheck", () => {
    assert.throws(
      () =>
        defineCausalChain({
          id: "missing_basis",
          label: "Missing basis",
          dependsOn: ["aging"],
          paramsSchema: [
            {
              key: "rate",
              label: "Rate",
              type: "number",
              group: "ext",
              default: 0.1,
              description: "No basis provided",
            },
          ],
          describeEquations: () => [],
        }),
      ChainDependencyError,
    );

    assert.throws(
      () =>
        defineCausalChain({
          id: "missing_citation",
          label: "Missing citation",
          dependsOn: ["aging"],
          paramsSchema: [
            {
              key: "rate",
              label: "Rate",
              type: "number",
              group: "ext",
              default: 0.1,
              basis: "empirical",
              description: "Missing citation",
            },
          ],
          describeEquations: () => [],
        }),
      ChainDependencyError,
    );

    assert.throws(
      () =>
        defineRealityCheck({
          id: "bad_check",
          label: "Missing source",
          cohort: "All",
          target: "0 to 1",
          min: 0,
          max: 1,
          reference: 0.5,
          unit: "%",
          source: "",
          basis: "empirical",
          evaluate: () => ({ value: 0.5, sampleSize: 100 }),
        }),
      RangeError,
    );
  });

  it("executes custom chain hooks with bit-identical Snapshot-Replay Parity and extraChannels", () => {
    const smokingChain = defineCausalChain({
      id: "smoking_vascular",
      label: "Smoking -> Vascular & Cognition",
      dependsOn: ["cardiovascular"],
      paramsSchema: [
        {
          key: "enabled",
          label: "Enable smoking risk",
          type: "boolean",
          group: "smoking_vascular",
          default: true,
          basis: "assumption",
          description: "Toggle smoking exposure effects.",
        },
        {
          key: "memLossPerPackYr",
          label: "Annual memory loss per pack-year",
          type: "number",
          group: "smoking_vascular",
          default: 0.002,
          min: 0,
          max: 0.05,
          unit: "SD/yr",
          basis: "empirical",
          citation: "Livingston et al. (2024)",
          description: "Annual episodic memory delta scaled by smoking exposure.",
        },
      ],
      extraChannels: [
        {
          id: "smokingExposure",
          label: "Smoking exposure",
          unit: "pack-years/yr",
          tier: "baseline",
          basis: "empirical",
          citation: "WHO smoking cohort curve",
          description: "Baseline smoking intensity factor.",
        },
        {
          id: "smokingToll",
          label: "Cumulative smoking vascular burden",
          unit: "a.u.",
          tier: "annual",
          basis: "exploratory",
          description: "Annual cumulative vascular smoking burden.",
        },
      ],
      hooks: {
        initPerson(ctx) {
          const z = normal01(ctx.seed, ctx.streamId("exposure"), ctx.personId, 0);
          const buf = ctx.store.extraChannels.smokingExposure;
          if (buf) {
            buf[ctx.personId] = Math.max(0, 1 + 0.5 * z);
          }
        },
        stepYear(state, delta) {
          if (state.extParams.enabled === false) return;
          const exp = state.getExtraChannel("smokingExposure");
          const lossPerYr = Number(state.extParams.memLossPerPackYr ?? 0.002);
          if (state.age >= 50 && Number.isFinite(exp)) {
            delta.dMem = -lossPerYr * exp;
            delta.dWmhMl = 0.05 * exp;
            delta.dHippPct = 0.05 * exp;
            delta.mortalityHrMult = 1 + 0.05 * exp;
            const prevToll = state.getExtraChannel("smokingToll");
            delta.setExtraChannel(
              "smokingToll",
              (Number.isFinite(prevToll) ? prevToll : 0) + exp * 0.1,
            );
          }
        },
      },
      describeEquations(_params, activeWorld) {
        const rate = activeWorld.ext?.smoking_vascular?.memLossPerPackYr ?? 0.002;
        return [`dMem/yr = -${rate} * smokingExposure for age >= 50.`];
      },
    });

    const registry = createDefaultChainRegistry().register(smokingChain);
    assert.ok(registry.getDownstreamImpact("cardiovascular").includes("smoking_vascular"));

    const config = createDefaultWorldConfig();
    config.p.N = 1_500;
    config.ext = { smoking_vascular: { enabled: true, memLossPerPackYr: 0.004 } };

    const validRes = validateWorldConfig(config, registry);
    assert.equal(validRes.valid, true, JSON.stringify(validRes.issues));

    const invalidCfg = createDefaultWorldConfig();
    invalidCfg.ext = { smoking_vascular: { memLossPerPackYr: 99 } };
    assert.equal(validateWorldConfig(invalidCfg, registry).valid, false);

    // Adding an independent chain with its own stream ID must not perturb unrelated baseline draws
    const worldA = runWorld(config, config.cohort, config.mortality, { chainRegistry: registry });
    const otherChain = defineCausalChain({
      id: "other_independent",
      label: "Independent Noise",
      dependsOn: [],
      paramsSchema: [],
      extraChannels: [
        {
          id: "otherNoise",
          label: "Other Noise",
          unit: "z",
          tier: "baseline",
          basis: "exploratory",
          description: "Test isolation.",
        },
      ],
      hooks: {
        initPerson(ctx) {
          const buf = ctx.store.extraChannels.otherNoise;
          if (buf) buf[ctx.personId] = normal01(ctx.seed, ctx.streamId("noise"), ctx.personId, 0);
        },
      },
      describeEquations: () => ["otherNoise ~ N(0, 1)"],
    });
    const registryB = createDefaultChainRegistry().register(smokingChain).register(otherChain);
    const worldB = runWorld(config, config.cohort, config.mortality, { chainRegistry: registryB });
    assert.equal(
      worldA.population.extraChannels.smokingExposure?.[42],
      worldB.population.extraChannels.smokingExposure?.[42],
    );

    // Snapshot-Replay Bit-Identity across evaluateLife, evaluateCohort, and replayCohortSlots
    const aliveIds: number[] = [];
    for (let i = 0; i < worldA.count && aliveIds.length < 15; i++) {
      if (
        worldA.snapshot.aliveAtStudyYear[i] === 1 &&
        (worldA.snapshot.ageAtStudyYear[i] ?? 0) >= 50
      ) {
        aliveIds.push(i);
      }
    }
    assert.ok(aliveIds.length >= 10);

    for (const pid of aliveIds) {
      const syAge = worldA.snapshot.ageAtStudyYear[pid] ?? 50;
      const traj = evaluateLife(worldA, pid, [syAge, syAge + 0.5]);
      assert.equal(traj.episodic[0], worldA.snapshot.episodic[pid]);
      assert.equal(traj.wmhMl[0], worldA.snapshot.wmhMl[pid]);
      assert.equal(
        traj.extraChannels.smokingExposure?.[0],
        worldA.snapshot.extraChannels.smokingExposure?.[pid],
      );
      assert.equal(
        traj.extraChannels.smokingToll?.[0],
        worldA.snapshot.extraChannels.smokingToll?.[pid],
      );
      if (traj.alive[1] === 1) {
        assert.ok(Number.isFinite(traj.extraChannels.smokingToll?.[1]));
      }
    }

    const batch = evaluateCohort(worldA, aliveIds.slice(0, 5), (pid) => [
      worldA.snapshot.ageAtStudyYear[pid] ?? 50,
    ]);
    for (let k = 0; k < batch.count; k++) {
      const t = batch.trajectories[k];
      assert.ok(t);
      assert.equal(
        t.extraChannels.smokingToll?.[0],
        worldA.snapshot.extraChannels.smokingToll?.[t.personId],
      );
    }

    replayCohortSlots(
      worldA,
      aliveIds.slice(0, 5),
      (pid) => worldA.snapshot.ageAtStudyYear[pid] ?? 50,
      (slots) => {
        const syAge = worldA.snapshot.ageAtStudyYear[slots.personId] ?? 50;
        const slot = syAge - slots.ageMin;
        assert.equal(
          Math.fround(slots.extraChannels.smokingToll?.[slot] ?? Number.NaN),
          worldA.snapshot.extraChannels.smokingToll?.[slots.personId],
        );
      },
    );

    // Custom RealityCheckRegistry + diffScorecards with added checks
    const baseConfig = createDefaultWorldConfig();
    baseConfig.p.N = 1_500;
    const baseWorld = runWorld(baseConfig);
    const baseScorecard = evaluateRealityChecks(baseWorld);

    const checkReg = createDefaultRealityCheckRegistry().register(
      defineRealityCheck({
        id: "smoking_mean_check",
        label: "Mean smoking exposure check",
        cohort: "Living study-year participants",
        target: "0.5 to 1.5 pack-years/yr",
        min: 0.5,
        max: 1.5,
        reference: 1.0,
        unit: "pack-years/yr",
        source: "WHO smoking baseline",
        basis: "empirical",
        evaluate(w) {
          const buf = w.snapshot.extraChannels.smokingExposure;
          if (!buf) return { value: null, sampleSize: 0 };
          let sum = 0;
          let n = 0;
          for (let i = 0; i < w.count; i++) {
            if (w.snapshot.aliveAtStudyYear[i] === 1 && Number.isFinite(buf[i])) {
              sum += buf[i] ?? 0;
              n++;
            }
          }
          return { value: n > 0 ? sum / n : null, sampleSize: n };
        },
      }),
    );

    const candScorecard = evaluateRealityChecks(worldA, { registry: checkReg });
    assert.equal(candScorecard.totalCount, 13);
    assert.equal(candScorecard.byId.smoking_mean_check?.inRange, true);

    const diff = diffScorecards(baseScorecard, candScorecard);
    const addedItem = diff.items.find((item) => item.id === "smoking_mean_check");
    assert.ok(addedItem);
    assert.equal(addedItem.transition, "added_pass");
  });

  it("modulates built-in onset hazards via modifyOnsetHazards with exact scaling, stream isolation, and replay parity", () => {
    const smokingOnsetChain = defineCausalChain({
      id: "smoking_onset_plugin",
      label: "Cohort Smoking -> Vascular Risk Onset",
      dependsOn: ["cardiovascular"],
      paramsSchema: [
        {
          key: "enabled",
          label: "Enable smoking onset hazard multiplier",
          type: "boolean",
          group: "smoking_onset_plugin",
          default: true,
          basis: "assumption",
          description: "Toggle cohort smoking multiplier on vascular risk onset hazard.",
        },
        {
          key: "hrBase",
          label: "Hazard multiplier base per unit exposure",
          type: "number",
          group: "smoking_onset_plugin",
          default: 2,
          min: 1,
          max: 5,
          unit: "x",
          basis: "assumption",
          description: "Base for 2^(exposure) vascular hazard multiplier.",
        },
      ],
      extraChannels: [
        {
          id: "earlySmokeExp",
          label: "Early-adulthood smoking exposure (18-40)",
          unit: "proportion",
          tier: "baseline",
          basis: "empirical",
          citation: "Historical US cohort smoking curves",
          description: "Mean cohort smoking prevalence during ages 18-40 on [0, 1].",
        },
      ],
      hooks: {
        modifyOnsetHazards(ctx, mults) {
          if (ctx.extParams.enabled === false) return;
          const sex = ctx.female ? "women" : "men";
          let sum = 0;
          for (let age = 18; age <= 40; age++) {
            sum += interpolateCohortCurve(ctx.config.cohort, "smoking", ctx.birthYear + age, sex);
          }
          const exp = sum / 23 / 100;
          const buf = ctx.store.extraChannels.earlySmokeExp;
          if (buf) buf[ctx.personId] = exp;
          const base = Number(ctx.extParams.hrBase ?? 2);
          mults.cvRiskHrMult *= base ** exp;
        },
      },
      describeEquations: () => ["cvRiskHazard *= hrBase^(meanSmoking18to40)"],
    });

    const cfgBase = createDefaultWorldConfig();
    cfgBase.p.N = 10_000;
    const baseWorld = runWorld(cfgBase);

    const reg = createDefaultChainRegistry().register(smokingOnsetChain);
    const cfgSmoke = createDefaultWorldConfig();
    cfgSmoke.p.N = 10_000;
    const smokeWorld = runWorld(cfgSmoke, cfgSmoke.cohort, cfgSmoke.mortality, {
      chainRegistry: reg,
    });

    // Unrelated onset ages and core traits remain bit-identical (zero PRNG stream bleed)
    assert.deepEqual(smokeWorld.population.amyloidOnsetAge, baseWorld.population.amyloidOnsetAge);
    assert.deepEqual(smokeWorld.population.lateOnsetAge, baseWorld.population.lateOnsetAge);
    assert.deepEqual(smokeWorld.population.childhoodAbility, baseWorld.population.childhoodAbility);

    // Exact closed-form per-person cvRiskOnsetAge scaling: (msOn - 25) scales by 1 / 2^(exp)
    let checked = 0;
    let baseCv60 = 0;
    let smokeCv60 = 0;
    let alive60 = 0;
    let c20BaseCv = 0;
    let c20Cv = 0;
    let c20N = 0;
    let c00BaseCv = 0;
    let c00Cv = 0;
    let c00N = 0;
    for (let i = 0; i < baseWorld.count; i++) {
      const exp = smokeWorld.population.extraChannels.earlySmokeExp?.[i] ?? 0;
      const bOn = baseWorld.population.cvRiskOnsetAge[i] ?? Number.NaN;
      const sOn = smokeWorld.population.cvRiskOnsetAge[i] ?? Number.NaN;
      if (Number.isFinite(bOn) && Number.isFinite(sOn) && checked < 50) {
        const expected = 25 + (bOn - 25) / 2 ** exp;
        assert.ok(Math.abs(sOn - expected) < 1e-4, `Person ${i}: ${sOn} vs ${expected}`);
        checked++;
      }
      if ((baseWorld.population.deathAge[i] ?? 0) > 60) {
        alive60++;
        if (bOn <= 60) baseCv60++;
      }
      if ((smokeWorld.population.deathAge[i] ?? 0) > 60) {
        const hasCv = sOn <= 60;
        const hadBaseCv = bOn <= 60;
        if (hasCv) smokeCv60++;
        const by = smokeWorld.population.birthYear[i] ?? 0;
        if (by >= 1926 && by <= 1940) {
          c20N++;
          if (hadBaseCv) c20BaseCv++;
          if (hasCv) c20Cv++;
        } else if (by >= 1995 && by <= 2008) {
          c00N++;
          if (hadBaseCv) c00BaseCv++;
          if (hasCv) c00Cv++;
        }
      }
    }
    assert.equal(checked, 50);
    // Overall age-60 vascular risk rises ~4-6 pp and early high-smoking cohorts rise much more than recent cohorts
    const baseRate = baseCv60 / alive60;
    const smokeRate = smokeCv60 / alive60;
    const earlyShift = (c20Cv - c20BaseCv) / c20N;
    const recentShift = (c00Cv - c00BaseCv) / c00N;
    assert.ok(
      smokeRate - baseRate > 0.03,
      `Expected CV risk increase, got ${baseRate} -> ${smokeRate}`,
    );
    assert.ok(
      earlyShift > recentShift + 0.04,
      `Expected larger smoking CV shift in 1926-1940 (+${(earlyShift * 100).toFixed(2)}pp) than 1995-2008 (+${(recentShift * 100).toFixed(2)}pp)`,
    );
    assert.ok(
      c20Cv / c20N > c00Cv / c00N + 0.02,
      `Expected 1926-1940 cohort (${c20Cv}/${c20N}) > 1995-2008 cohort (${c00Cv}/${c00N}) CV risk`,
    );

    // Snapshot-Replay Parity holds bit-for-bit
    let verified = 0;
    for (let i = 0; i < smokeWorld.count && verified < 10; i++) {
      if (
        smokeWorld.snapshot.aliveAtStudyYear[i] === 1 &&
        (smokeWorld.snapshot.ageAtStudyYear[i] ?? 0) >= 55
      ) {
        const age = smokeWorld.snapshot.ageAtStudyYear[i] ?? 55;
        const life = evaluateLife(smokeWorld, i, [age]);
        assert.equal(life.wmhMl[0], smokeWorld.snapshot.wmhMl[i]);
        assert.equal(life.episodic[0], smokeWorld.snapshot.episodic[i]);
        assert.equal(
          life.extraChannels.earlySmokeExp?.[0],
          smokeWorld.snapshot.extraChannels.earlySmokeExp?.[i],
        );
        verified++;
      }
    }
    assert.equal(verified, 10);

    // Zero hazard multipliers cleanly suppress amyloid/LATE/WMH onsets
    const zeroOnsetChain = defineCausalChain({
      id: "suppress_onsets",
      label: "Suppress Amyloid, LATE, and WMH",
      dependsOn: [],
      paramsSchema: [],
      hooks: {
        modifyOnsetHazards(_ctx, mults) {
          mults.amyloidHrMult = 0;
          mults.lateHrMult = 0;
          mults.wmhHrMult = 0;
        },
      },
      describeEquations: () => ["amyloid/late/wmh onset multipliers = 0"],
    });
    const zeroReg = createDefaultChainRegistry().register(zeroOnsetChain);
    const cfgSmall = createDefaultWorldConfig();
    cfgSmall.p.N = 500;
    const zeroWorld = runWorld(cfgSmall, cfgSmall.cohort, cfgSmall.mortality, {
      chainRegistry: zeroReg,
    });
    for (let i = 0; i < zeroWorld.count; i++) {
      if (zeroWorld.population.rareVariant[i] === 0) {
        assert.equal(Number.isNaN(zeroWorld.population.amyloidOnsetAge[i]), true);
      }
      assert.equal(Number.isNaN(zeroWorld.population.lateOnsetAge[i]), true);
      assert.equal(Number.isNaN(zeroWorld.population.wmhOnsetAge[i]), true);
    }
  });
});
