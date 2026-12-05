import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createDefaultWorldConfig, DEFAULT_ANALYSIS_CONFIG } from "@bcas/core";
import {
  type AnalysisStageOutput,
  createDefaultStageConfigs,
  createDefaultStageRegistry,
  createSelectionPresetConfig,
  type FollowupStageOutput,
  type InterventionStageOutput,
  type MeasurementStageOutput,
  runPipeline,
  type SelectionStageOutput,
  welchTTest,
} from "./index.ts";
import { computeDescriptiveStats } from "./stats.ts";

function jaccardOverlap(a: Int32Array, b: Int32Array): number {
  const setA = new Set<number>(a);
  const setB = new Set<number>(b);
  let inter = 0;
  for (const id of setA) {
    if (setB.has(id)) inter++;
  }
  const union = setA.size + setB.size - inter;
  return union > 0 ? inter / union : 0;
}

describe("@bcas/stages emergent study phenomena (Buckner Lab empirical mechanics)", () => {
  it("1. SuperAger single-visit measured selection exhibits downward regression to the mean on immediate retest", (t) => {
    const registry = createDefaultStageRegistry();
    const baseConfigs = createDefaultStageConfigs();
    const worldCfg = createDefaultWorldConfig();
    worldCfg.p.N = 25_000;
    baseConfigs.world = worldCfg;

    const measRes = runPipeline(
      registry,
      {
        ...baseConfigs,
        selection: createSelectionPresetConfig("superager", {
          seed: 7,
          criterionBasis: "measured",
          criteria: { n: 300, lo: 80, hi: 100 },
        }),
      },
      ["measurement"],
    );

    const trueRes = runPipeline(
      registry,
      {
        ...baseConfigs,
        selection: createSelectionPresetConfig("superager", {
          seed: 7,
          criterionBasis: "true",
          criteria: { n: 300, lo: 80, hi: 100 },
        }),
      },
      ["measurement"],
    );

    const measSel = measRes.getData<SelectionStageOutput>("selection");
    const measOut = measRes.getData<MeasurementStageOutput>("measurement");
    const trueOut = trueRes.getData<MeasurementStageOutput>("measurement");

    assert.ok(measSel.selectedCount >= 100 && measSel.screeningMeasured !== null);

    // Screening episodic memory vs immediate retest (measurement baseline) vs true memory
    const screenVals: number[] = [];
    const retestVals: number[] = [];
    const trueValsForMeasSel: number[] = [];
    for (let k = 0; k < measSel.selectedIds.length; k++) {
      const id = measSel.selectedIds[k] ?? 0;
      screenVals.push(measSel.screeningMeasured?.byPhenotype.mem[id] ?? Number.NaN);
      retestVals.push(measOut.measured.byPhenotype.mem[k] ?? Number.NaN);
      trueValsForMeasSel.push(measOut.trueValues.mem[k] ?? Number.NaN);
    }

    const screenMean = computeDescriptiveStats(screenVals).mean;
    const retestMean = computeDescriptiveStats(retestVals).mean;
    const measSelTrueMean = computeDescriptiveStats(trueValsForMeasSel).mean;
    const trueSelTrueMean = computeDescriptiveStats(trueOut.trueValues.mem).mean;
    const trueSelRetestMean = computeDescriptiveStats(trueOut.measured.byPhenotype.mem).mean;

    const regressionDrop = retestMean - screenMean;
    const trueControlDiff = trueSelRetestMean - trueSelTrueMean;

    t.diagnostic(
      `SuperAger RTM: screen=${screenMean.toFixed(3)}, retest=${retestMean.toFixed(3)}, drop=${regressionDrop.toFixed(3)}, trueOfMeas=${measSelTrueMean.toFixed(3)}, trueOfTrue=${trueSelTrueMean.toFixed(3)}`,
    );

    assert.ok(
      regressionDrop < -0.1,
      `Expected downward regression to the mean on immediate retest, got ${regressionDrop}`,
    );
    assert.ok(
      measSelTrueMean < screenMean - 0.1,
      `Expected true episodic memory below inflated measured screening mean`,
    );
    assert.ok(
      trueSelTrueMean > measSelTrueMean + 0.1,
      `Expected true SuperAgers to have higher true memory (${trueSelTrueMean}) than measured-selected SuperAgers (${measSelTrueMean})`,
    );
    assert.ok(
      Math.abs(trueControlDiff) < 0.12,
      `True SuperAgers should not regress (${trueControlDiff})`,
    );
  });

  it("2. Slope-based maintainer selection on measured vs. true trajectories yields ~30-35% Jaccard overlap (< 0.60)", (t) => {
    const registry = createDefaultStageRegistry();
    const baseConfigs = createDefaultStageConfigs();
    const worldCfg = createDefaultWorldConfig();
    worldCfg.p.N = 25_000;
    baseConfigs.world = worldCfg;

    const runMaintPair = (preset: "maintainer" | "slope_maintainer"): number => {
      const trueSel = runPipeline(
        registry,
        {
          ...baseConfigs,
          selection: createSelectionPresetConfig(preset, {
            seed: 1,
            criterionBasis: "true",
            criteria: { n: 5000, lo: 75, hi: 100 },
          }),
        },
        ["selection"],
      ).getData<SelectionStageOutput>("selection");
      const measSel = runPipeline(
        registry,
        {
          ...baseConfigs,
          selection: createSelectionPresetConfig(preset, {
            seed: 1,
            criterionBasis: "measured",
            criteria: { n: 5000, lo: 75, hi: 100 },
          }),
        },
        ["selection"],
      ).getData<SelectionStageOutput>("selection");

      const j = jaccardOverlap(trueSel.selectedIds, measSel.selectedIds);
      t.diagnostic(
        `Maintainer (${preset}): nTrue=${trueSel.selectedCount}, nMeas=${measSel.selectedCount}, Jaccard=${j.toFixed(3)}`,
      );
      assert.ok(trueSel.selectedCount >= 50 && measSel.selectedCount >= 50);
      return j;
    };

    const jSlope = runMaintPair("slope_maintainer");
    const jJosefsson = runMaintPair("maintainer");

    assert.ok(
      jSlope > 0.15 && jSlope < 0.6,
      `Expected slope_maintainer true vs measured Jaccard < 0.60 (~0.35 range), got ${jSlope}`,
    );
    // Josefsson FS = y0 + 15*slope anchors heavily on final level, so it attenuates less than pure slope
    assert.ok(
      jJosefsson > jSlope && jJosefsson < 0.75,
      `Expected Josefsson maintainer Jaccard in (${jSlope}, 0.75), got ${jJosefsson}`,
    );
  });

  it("3. Hippocampus-memory correlation attenuates under SuperAger and non-demented selection", (t) => {
    const registry = createDefaultStageRegistry();
    const baseConfigs = createDefaultStageConfigs();
    const worldCfg = createDefaultWorldConfig();
    worldCfg.p.N = 25_000;
    baseConfigs.world = worldCfg;

    const analysisCfg = {
      ...DEFAULT_ANALYSIS_CONFIG,
      x: "hip" as const,
      y: "mem" as const,
      adjAge: true,
      adjSex: true,
      adjTiv: true,
    };

    const superAnalysis = runPipeline(
      registry,
      {
        ...baseConfigs,
        selection: createSelectionPresetConfig("superager", {
          criterionBasis: "true",
          criteria: { lo: 80, hi: 100, n: 400 },
        }),
        analysis: analysisCfg,
      },
      ["analysis"],
    ).getData<AnalysisStageOutput>("analysis");

    const cuAnalysis = runPipeline(
      registry,
      {
        ...baseConfigs,
        selection: createSelectionPresetConfig("nondemented", {
          criterionBasis: "true",
          criteria: { lo: 70, hi: 100, n: 600, by: "stage", stg: "cu" },
        }),
        analysis: analysisCfg,
      },
      ["analysis"],
    ).getData<AnalysisStageOutput>("analysis");

    t.diagnostic(
      `Hipp-Mem SuperAger (80-100): popR=${superAnalysis.truePopulation.r?.toFixed(3)}, trueSampleR=${superAnalysis.trueSample.r?.toFixed(3)}, measSampleR=${superAnalysis.measuredSample.r?.toFixed(3)}`,
    );
    t.diagnostic(
      `Hipp-Mem CU (70-100): popR=${cuAnalysis.truePopulation.r?.toFixed(3)}, trueSampleR=${cuAnalysis.trueSample.r?.toFixed(3)}, measSampleR=${cuAnalysis.measuredSample.r?.toFixed(3)}`,
    );

    assert.ok(
      superAnalysis.truePopulation.r !== null &&
        superAnalysis.trueSample.r !== null &&
        superAnalysis.measuredSample.r !== null,
    );
    assert.ok(
      superAnalysis.truePopulation.r > 0.15,
      `Expected substantial positive r(hip, mem) in age-matched 80-100 population, got ${superAnalysis.truePopulation.r}`,
    );
    assert.ok(
      superAnalysis.trueSample.r < superAnalysis.truePopulation.r - 0.08,
      `Expected SuperAger selection attenuation (${superAnalysis.trueSample.r} < ${superAnalysis.truePopulation.r})`,
    );
    assert.ok(
      superAnalysis.measuredSample.r < superAnalysis.truePopulation.r - 0.08,
      `Expected measured SuperAger attenuation`,
    );

    assert.ok(
      cuAnalysis.truePopulation.r !== null &&
        cuAnalysis.trueSample.r !== null &&
        cuAnalysis.measuredSample.r !== null,
    );
    assert.ok(
      cuAnalysis.trueSample.r < cuAnalysis.truePopulation.r,
      `Expected CU selection attenuation (${cuAnalysis.trueSample.r} < ${cuAnalysis.truePopulation.r})`,
    );
    assert.ok(
      cuAnalysis.measuredSample.r < cuAnalysis.trueSample.r + 0.02,
      `Expected measurement attenuation on CU sample`,
    );
  });

  it("4. Saturating cognitive practice masks longitudinal decline in follow-up slopes", (t) => {
    const registry = createDefaultStageRegistry();
    const baseConfigs = createDefaultStageConfigs();
    const worldCfg = createDefaultWorldConfig();
    worldCfg.p.N = 8_000;
    baseConfigs.world = worldCfg;
    baseConfigs.selection = createSelectionPresetConfig("nondemented", {
      criterionBasis: "true",
      criteria: { lo: 65, hi: 85, n: 400 },
    });

    const withPractice = runPipeline(
      registry,
      {
        ...baseConfigs,
        followup: {
          ...DEFAULT_ANALYSIS_CONFIG,
          ly: "mem",
          yrs: 6,
          step: 12,
          lmeas: true,
          lprac: true,
        },
      },
      ["followup"],
    ).getData<FollowupStageOutput>("followup");

    const noPractice = runPipeline(
      registry,
      {
        ...baseConfigs,
        followup: {
          ...DEFAULT_ANALYSIS_CONFIG,
          ly: "mem",
          yrs: 6,
          step: 12,
          lmeas: true,
          lprac: false,
        },
      },
      ["followup"],
    ).getData<FollowupStageOutput>("followup");

    t.diagnostic(
      `Practice masking: trueSlope=${withPractice.trueAttendedSlopeStats.mean.toFixed(4)} SD/y, measWithPrac=${withPractice.measuredSlopeStats.mean.toFixed(4)}, measNoPrac=${noPractice.measuredSlopeStats.mean.toFixed(4)}`,
    );

    assert.ok(withPractice.trueAttendedSlopeStats.mean < -0.02);
    assert.ok(
      withPractice.measuredSlopeStats.mean > withPractice.trueAttendedSlopeStats.mean + 0.03,
      `Expected practice to mask decline (${withPractice.measuredSlopeStats.mean} > ${withPractice.trueAttendedSlopeStats.mean})`,
    );
    assert.ok(
      withPractice.measuredSlopeStats.mean > noPractice.measuredSlopeStats.mean + 0.03,
      `Expected practice arm shallower than no-practice arm`,
    );
  });

  it("5. Anti-amyloid intervention on expanded AD A4-like cohort detects counterfactual & Welch effect vs. 0% null", (t) => {
    const registry = createDefaultStageRegistry();
    const baseConfigs = createDefaultStageConfigs();
    const worldCfg = createDefaultWorldConfig();
    worldCfg.p.N = 30_000;
    worldCfg.p.ad = false;
    worldCfg.p.adx = true; // plaque drives tau in expanded AD cascade
    baseConfigs.world = worldCfg;
    baseConfigs.selection = createSelectionPresetConfig("a4_like", {
      seed: 1,
      criterionBasis: "true",
      criteria: { lo: 65, hi: 85, n: 1200, women: 60 },
    });

    const activeTrial = runPipeline(
      registry,
      {
        ...baseConfigs,
        intervention: {
          kind: "amy",
          x: 100, // 100% plaque clearance
          share: 50,
          seed: 7,
          y: "mem",
          yrs: 10,
          step: 12,
          view: "traj",
          meas: true,
          prac: false,
          cf: true,
        },
      },
      ["intervention"],
    ).getData<InterventionStageOutput>("intervention");

    const nullTrial = runPipeline(
      registry,
      {
        ...baseConfigs,
        intervention: {
          kind: "amy",
          x: 0, // 0% efficacy placebo check
          share: 50,
          seed: 7,
          y: "mem",
          yrs: 10,
          step: 12,
          view: "traj",
          meas: true,
          prac: false,
          cf: true,
        },
      },
      ["intervention"],
    ).getData<InterventionStageOutput>("intervention");

    t.diagnostic(
      `A4 adx anti-amyloid (N=${activeTrial.totalParticipants}, 10y): treatedObs=${activeTrial.welchTest.meanTreated.toFixed(4)}, controlObs=${activeTrial.welchTest.meanControl.toFixed(4)}, t=${activeTrial.welchTest.tStat?.toFixed(3)}, df=${activeTrial.welchTest.df?.toFixed(1)}, p=${activeTrial.welchTest.pValue?.toExponential(3)}, cfDiffTrue=${activeTrial.counterfactualEffect.meanDiffTrue.toFixed(4)}`,
    );
    t.diagnostic(
      `Null 0% trial: diffObs=${nullTrial.welchTest.meanDiff.toFixed(5)}, p=${nullTrial.welchTest.pValue?.toFixed(4)}, cfDiffTrue=${nullTrial.counterfactualEffect.meanDiffTrue.toFixed(6)}`,
    );

    assert.ok(activeTrial.totalParticipants >= 800);
    assert.ok(activeTrial.welchTest.valid);
    assert.ok(activeTrial.welchTest.meanDiff > 0.015);
    assert.ok(
      activeTrial.welchTest.pValue !== null && activeTrial.welchTest.pValue < 0.05,
      `Expected statistically significant Welch p < 0.05, got ${activeTrial.welchTest.pValue}`,
    );
    assert.ok(activeTrial.counterfactualEffect.meanDiffTrue > 0.02);
    assert.ok(
      activeTrial.counterfactualEffect.truePairedTest.pValue !== null &&
        activeTrial.counterfactualEffect.truePairedTest.pValue < 1e-10,
    );

    // 0% efficacy produces exact zero counterfactual difference and non-significant Welch test
    assert.equal(nullTrial.counterfactualEffect.meanDiffTrue, 0);
    assert.equal(nullTrial.counterfactualEffect.meanDiffObserved, 0);
    assert.ok(
      nullTrial.welchTest.pValue !== null && nullTrial.welchTest.pValue >= 0.05,
      `Expected non-significant Welch p >= 0.05 at 0% efficacy, got ${nullTrial.welchTest.pValue}`,
    );

    // Direct sanity check of welchTTest helper consistency with stage output
    const directCheck = welchTTest(
      activeTrial.participants.filter((p) => p.arm === "treated").map((p) => p.observedSlope),
      activeTrial.participants.filter((p) => p.arm === "control").map((p) => p.observedSlope),
    );
    assert.ok(Math.abs((directCheck.tStat ?? 0) - (activeTrial.welchTest.tStat ?? 0)) < 1e-12);
  });

  it("6. Non-AD early-dementia pathways create genuine biomarker-negative impairment and respond to cv but not amy trials", (t) => {
    const registry = createDefaultStageRegistry();
    const baseConfigs = createDefaultStageConfigs();
    const worldCfg = createDefaultWorldConfig();
    worldCfg.p.N = 15_000;
    baseConfigs.world = worldCfg;
    baseConfigs.selection = createSelectionPresetConfig("biomarker_negative", {
      criterionBasis: "true",
      criteria: { lo: 60, hi: 85, n: 600 },
    });

    const cvTrial = runPipeline(
      registry,
      {
        ...baseConfigs,
        intervention: {
          kind: "cv",
          x: 60,
          share: 50,
          seed: 1,
          y: "exe",
          yrs: 8,
          step: 12,
          view: "traj",
          meas: true,
          prac: false,
          cf: true,
        },
      },
      ["intervention"],
    ).getData<InterventionStageOutput>("intervention");

    const amyTrial = runPipeline(
      registry,
      {
        ...baseConfigs,
        intervention: {
          kind: "amy",
          x: 100,
          share: 50,
          seed: 1,
          y: "exe",
          yrs: 8,
          step: 12,
          view: "traj",
          meas: true,
          prac: false,
          cf: true,
        },
      },
      ["intervention"],
    ).getData<InterventionStageOutput>("intervention");

    t.diagnostic(
      `Biomarker-negative cohort (N=${cvTrial.totalParticipants}, 8y): cv cfDiffTrue=${cvTrial.counterfactualEffect.meanDiffTrue.toFixed(5)} SD/y vs amy cfDiffTrue=${amyTrial.counterfactualEffect.meanDiffTrue.toFixed(5)} SD/y`,
    );

    assert.ok(cvTrial.totalParticipants >= 400);
    // Vascular intervention benefits biomarker-negative adults via WMH + acute stroke prevention
    assert.ok(
      cvTrial.counterfactualEffect.meanDiffTrue > 0.002,
      `Expected positive cv counterfactual benefit on executive function, got ${cvTrial.counterfactualEffect.meanDiffTrue}`,
    );
    // Anti-amyloid intervention has near-zero effect in biomarker-negative adults
    assert.ok(
      cvTrial.counterfactualEffect.meanDiffTrue > amyTrial.counterfactualEffect.meanDiffTrue * 3,
      "Expected cv intervention to outperform anti-amyloid in biomarker-negative adults",
    );
  });
});
