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
});
