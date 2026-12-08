import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import {
  createDefaultSettings,
  DROPOUT_PARAM_DEFS,
  defineCausalChain,
  defineRealityCheck,
  MEASUREMENT_PARAM_DEFS,
  RAW_V104_INSIGHTS,
  type RealityCheckScorecard,
  SELECTION_STRATEGY_SCHEMAS,
  SETTINGS_SCHEMA_VERSION,
  WORLD_PARAM_DEFS,
  type WorldParams,
} from "@bcas/core";
import { defineImagineStage } from "@bcas/stages";
import ts from "typescript";
import { buildWeb } from "../scripts/build.ts";
import { handleStaticHttpRequest } from "../scripts/serve.ts";
import {
  applyLoadedWorkspaceToSession,
  clearWebStagePlugins,
  computeSettingsDiff,
  createWorkerSessionState,
  deriveScenarioHypothesisLevers,
  type EvaluateLifePayload,
  exportSettingsToJsonText,
  GUIDED_SCENARIOS,
  getAdCascadeMode,
  getAllWebStageDescriptors,
  getCustomStageConfig,
  getMeasurementControlSections,
  getSelectionStrategySchema,
  getStageControlSections,
  getStageStudyCategoryMap,
  getWorldControlSections,
  handleWorkerRequest,
  isCustomParamEssential,
  isWorldParamEssential,
  loadSettingsFromJsonText,
  normalizeInsightsDocument,
  PIPELINE_STAGES,
  type RunPipelinePayload,
  type RunWorldPayload,
  registerWebStagePlugin,
  renderAggregateCausalSvg,
  renderAnalysisScatterSvg,
  renderAnalysisSplitBarsSvg,
  renderAttritionRetentionSvg,
  renderCohortCurveSvg,
  renderCompactRealityChecksStripSvg,
  renderFollowupCoursesSvg,
  renderFollowupSlopesSvg,
  renderInterventionCoursesSvg,
  renderInterventionSlopesBarSvg,
  renderLifeDetailV104Svg,
  renderLifeTrajectorySvg,
  renderMeasurementScatterSvg,
  renderPipelineStageIconSvg,
  renderPipelineSummarySvg,
  renderPracticeCurvesSvg,
  renderRealityChecksChartSvg,
  renderSelectionScatterSvg,
  renderWorldPhenotypeByAgeSvg,
  renderWorldPrevalenceByAgeSvg,
  renderWorldSurvivalSvg,
  revertSettingsDiffEntry,
  setAdCascadeMode,
  setCohortCurveKnot,
  setCustomStageParamValue,
  setSelectionCriteriaValue,
  setWorldParamValue,
  unregisterWebStagePlugin,
  WEB_STAGE_DESCRIPTORS,
} from "./index.ts";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, "../../..");

function collectJsPaths(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) collectJsPaths(full, out);
    else if (entry.isFile() && entry.name.endsWith(".js")) out.push(full);
  }
  return out;
}

describe("@bcas/web worker core, state, SVG generators, and zero-bundler build", () => {
  it("groups all WORLD_PARAM_DEFS, MEASUREMENT_PARAM_DEFS, DROPOUT_PARAM_DEFS, and stage schemas", () => {
    const worldSections = getWorldControlSections();
    const seenWorldKeys = new Set<string>();
    for (const sec of worldSections) {
      for (const grp of sec.groups) {
        for (const def of grp.params) {
          assert.equal(
            seenWorldKeys.has(def.key),
            false,
            `Duplicate world key in UI sections: ${def.key}`,
          );
          seenWorldKeys.add(def.key);
        }
      }
    }
    assert.equal(seenWorldKeys.size, WORLD_PARAM_DEFS.length);
    for (const def of WORLD_PARAM_DEFS) {
      assert.equal(seenWorldKeys.has(def.key), true, `Missing world key: ${def.key}`);
    }

    const measSections = getMeasurementControlSections();
    let measCount = 0;
    for (const defs of measSections.byPhenotype.values()) {
      measCount += defs.length;
    }
    assert.equal(measCount, MEASUREMENT_PARAM_DEFS.length);
    assert.equal(measSections.dropout.length, DROPOUT_PARAM_DEFS.length);

    const stageSections = getStageControlSections();
    assert.deepEqual(
      stageSections.map((s) => s.stageId),
      ["enrollment", "selection", "analysis", "followup", "intervention"],
    );

    const settings = createDefaultSettings();
    assert.equal(settings.world.p.ad, true);
    assert.equal(settings.world.p.adx, false);
    assert.equal(getAdCascadeMode(settings.world.p), "basic");
    setWorldParamValue(settings, "adx", true);
    assert.equal(settings.world.p.adx, true);
    assert.equal(settings.world.p.ad, false);
    assert.equal(getAdCascadeMode(settings.world.p), "expanded");
    setAdCascadeMode(settings, "off");
    assert.equal(settings.world.p.ad, false);
    assert.equal(settings.world.p.adx, false);
    assert.equal(getAdCascadeMode(settings.world.p), "off");
    setAdCascadeMode(settings, "expanded");
    assert.equal(settings.world.p.ad, false);
    assert.equal(settings.world.p.adx, true);
    setAdCascadeMode(settings, "basic");
    assert.equal(settings.world.p.ad, true);
    assert.equal(settings.world.p.adx, false);

    // Ensure Alzheimer's Cascade is unified into a single `ad` group containing both expanded weights and kinetics
    const chainSec = worldSections.find((s) => s.id === "chains");
    const adGrp = chainSec?.groups.find((g) => g.id === "ad");
    assert.equal(
      chainSec?.groups.find((g) => g.id === "ad_kinetics"),
      undefined,
      "AD kinetics must be unified into the single `ad` group",
    );
    assert.ok(adGrp?.params.some((d) => d.key === "xwL"));
    assert.ok(adGrp?.params.some((d) => d.key === "amyK"));

    // Verify Essential tier is focused (~20-35 high-leverage controls) and Guided Scenarios produce valid configs
    const essentialWorldCount = WORLD_PARAM_DEFS.filter((d) => isWorldParamEssential(d)).length;
    assert.ok(
      essentialWorldCount >= 18 && essentialWorldCount <= 35,
      `Expected Essential world controls in [18..35], got ${essentialWorldCount}`,
    );
    assert.ok(GUIDED_SCENARIOS.length >= 6);
    const baseline = createDefaultSettings();
    for (const sc of GUIDED_SCENARIOS) {
      const next = sc.apply(baseline);
      assert.equal(
        next.world.p.ad && next.world.p.adx,
        false,
        `Scenario "${sc.id}" violated ad/adx mutual exclusivity`,
      );
      const levers = deriveScenarioHypothesisLevers(sc, baseline);
      if (sc.id === "v104_baseline") {
        assert.equal(levers.length, 0, "v104_baseline should expose zero varied hypothesis levers");
      } else {
        assert.ok(
          levers.length > 0,
          `Scenario "${sc.id}" must derive non-empty hypothesis levers for Essential panel`,
        );
      }
    }
    const fallResSc = GUIDED_SCENARIOS.find((s) => s.id === "falling_resilience");
    assert.ok(fallResSc);
    const fallResKeys = deriveScenarioHypothesisLevers(fallResSc, baseline).map((r) => r.key);
    assert.ok(fallResKeys.includes("resFallDbl"));
    assert.ok(fallResKeys.includes("mem70"));
  });

  it("round-trips versioned JSON settings, migrates legacy v14, and normalizes insights.json", () => {
    const settings = createDefaultSettings();
    settings.world.p.seed = 42;
    settings.world.p.N = 15000;
    settings.measure.ms.mem.err = 0.55;
    settings.enroll.rec = "clinic";
    settings.interv.kind = "amy";

    const json = exportSettingsToJsonText(settings);
    const parsed = loadSettingsFromJsonText(json);
    assert.equal(parsed.validation.valid, true);
    assert.equal(parsed.settings.v, SETTINGS_SCHEMA_VERSION);
    assert.equal(parsed.settings.world.p.seed, 42);
    assert.equal(parsed.settings.world.p.N, 15000);
    assert.equal(parsed.settings.measure.ms.mem.err, 0.55);
    assert.equal(parsed.settings.enroll.rec, "clinic");
    assert.equal(parsed.settings.interv.kind, "amy");

    const legacyV14 = JSON.stringify({
      kind: "settings",
      v: 14,
      world: { p: { seed: 9, N: 5000, ad: true, adx: false } },
    });
    const migrated = loadSettingsFromJsonText(legacyV14);
    assert.equal(migrated.validation.valid, true);
    assert.equal(migrated.sourceVersion, 14);
    assert.equal(migrated.settings.v, SETTINGS_SCHEMA_VERSION);
    assert.equal(migrated.settings.world.p.seed, 9);

    const insightsRaw: unknown = JSON.parse(
      readFileSync(join(REPO_ROOT, "configs", "insights.json"), "utf8"),
    );
    const insights = normalizeInsightsDocument(insightsRaw);
    assert.equal(insights.entries.length, RAW_V104_INSIGHTS.entries.length);
    assert.ok((insights.entries[0]?.paragraphs.length ?? 0) >= 1);
  });

  it("handles worker requests (getEquations, runWorld, evaluateLife, runPipeline, exportCsv) and renders pure SVGs", () => {
    const state = createWorkerSessionState();
    const settings = createDefaultSettings();
    settings.world.p.N = 2000;
    settings.select.q.random = { ...(settings.select.q.random ?? {}), n: 150 };
    settings.select.q.super = { ...(settings.select.q.super ?? {}), n: 120 };

    // 1. Live equations reflect edits before runWorld
    const eqRes = handleWorkerRequest(
      { id: 1, type: "getEquations", world: settings.world },
      state,
    );
    assert.equal(eqRes.type, "result");
    if (eqRes.type === "result" && eqRes.action === "getEquations") {
      assert.ok(eqRes.data.allLines.length > 10);
      assert.ok(eqRes.data.text.includes("N=2,000"));
    }

    // 2. evaluateLife before runWorld returns clean error
    const preLifeErr = handleWorkerRequest({ id: 2, type: "evaluateLife", personId: 0 }, state);
    assert.equal(preLifeErr.type, "error");

    // 3. runWorld
    const worldRes = handleWorkerRequest({ id: 3, type: "runWorld", settings }, state);
    assert.equal(worldRes.type, "result");
    if (worldRes.type !== "result" || worldRes.action !== "runWorld") {
      assert.fail("Expected runWorld result");
    }
    const worldData: RunWorldPayload = worldRes.data;
    assert.equal(worldData.overview.count, 2000);
    assert.equal(worldData.scorecard.totalCount, 12);
    assert.ok(worldData.defaultLife.points.length > 0);
    assert.equal(worldData.spaghetti.nAges, 87);
    assert.ok(worldData.spaghetti.sampleCount > 0);
    assert.equal(worldData.spaghetti.quantiles.mem.mean.length, 87);
    assert.equal(
      worldData.spaghetti.values.length,
      worldData.spaghetti.sampleCount * worldData.spaghetti.phenotypes.length * 87,
    );
    assert.ok(worldData.sdAt85.mem > 0 && Number.isFinite(worldData.sdAt85.mem));
    const ai70 = 70 - worldData.spaghetti.ageMin;
    const q10 = worldData.spaghetti.quantiles.mem.q10[ai70] ?? Number.NaN;
    const q50 = worldData.spaghetti.quantiles.mem.q50[ai70] ?? Number.NaN;
    const q90 = worldData.spaghetti.quantiles.mem.q90[ai70] ?? Number.NaN;
    assert.ok(q10 <= q50 && q50 <= q90);

    const spagRes = handleWorkerRequest(
      { id: 301, type: "getWorldSpaghetti", sampleSize: 120 },
      state,
    );
    assert.equal(spagRes.type, "result");
    if (spagRes.type === "result" && spagRes.action === "getWorldSpaghetti") {
      assert.equal(spagRes.data.sampleCount, 120);
    }

    // 4. evaluateLife on specific person & out-of-bounds error
    const lifeRes = handleWorkerRequest(
      { id: 4, type: "evaluateLife", personId: worldData.defaultLife.personId },
      state,
    );
    assert.equal(lifeRes.type, "result");
    if (lifeRes.type !== "result" || lifeRes.action !== "evaluateLife") {
      assert.fail("Expected evaluateLife result");
    }
    const lifeData: EvaluateLifePayload = lifeRes.data;
    assert.equal(lifeData.personId, worldData.defaultLife.personId);
    assert.ok(lifeData.points.length > 0);
    assert.ok(lifeData.sdAt85.mem > 0);
    assert.ok(lifeData.baseAge >= 18);

    const v104LifeSvg = renderLifeDetailV104Svg(lifeData, ["globalCog", "mem", "amy", "tau"], {
      lockAge: lifeData.studyYearAge ?? 75,
      followupBand: [70, 78],
      visitAges: [70, 72, 74, 76, 78],
    });
    assert.ok(v104LifeSvg.startsWith("<svg "));
    assert.ok(
      v104LifeSvg.includes('xmlns="http://www.w3.org/2000/svg"'),
      "renderLifeDetailV104Svg must declare SVG xmlns so DOMParser creates SVGElement with .dataset",
    );
    assert.ok(v104LifeSvg.includes("data-x0="));
    assert.ok(v104LifeSvg.includes("worse ↑"));
    assert.ok(v104LifeSvg.includes("ld-cur"));
    assert.ok(v104LifeSvg.includes("ld-fu"));

    const emptyLifeSvg = renderLifeDetailV104Svg(
      { ...lifeData, points: [], deathAge: 35, baseAge: 40 },
      ["globalCog"],
    );
    assert.ok(
      emptyLifeSvg.includes('xmlns="http://www.w3.org/2000/svg"'),
      "Empty-trajectory renderLifeDetailV104Svg must also declare SVG xmlns",
    );

    // 4b. Verify runWorld with expanded AD cascade (ad=false, adx=true) produces valid SVG & equations
    const adxSettings = createDefaultSettings();
    adxSettings.world.p.N = 1_500;
    adxSettings.world.p.ad = false;
    adxSettings.world.p.adx = true;
    const adxWorldRes = handleWorkerRequest(
      { id: 42, type: "runWorld", settings: adxSettings },
      createWorkerSessionState(),
    );
    assert.equal(adxWorldRes.type, "result");
    if (adxWorldRes.type === "result" && adxWorldRes.action === "runWorld") {
      const adxLifeSvg = renderLifeDetailV104Svg(adxWorldRes.data.defaultLife, [
        "globalCog",
        "mem",
        "amy",
        "tau",
      ]);
      assert.ok(adxLifeSvg.includes('xmlns="http://www.w3.org/2000/svg"'));
    }

    const badLife = handleWorkerRequest({ id: 5, type: "evaluateLife", personId: 999999 }, state);
    assert.equal(badLife.type, "error");

    // 5. runPipeline (reuses cached world in session state)
    const pipeRes = handleWorkerRequest(
      { id: 6, type: "runPipeline", settings, selectionPreset: "random" },
      state,
    );
    assert.equal(pipeRes.type, "result");
    if (pipeRes.type !== "result" || pipeRes.action !== "runPipeline") {
      assert.fail("Expected runPipeline result");
    }
    const pipeData: RunPipelinePayload = pipeRes.data;
    assert.deepEqual(pipeData.recomputedStages, [
      "enrollment",
      "selection",
      "measurement",
      "analysis",
      "followup",
      "intervention",
    ]);
    assert.ok(pipeData.enrollment.enrolledCount > 0);
    assert.equal(pipeData.enrollment.comparisonRows.length, 14);
    assert.ok(pipeData.selection.selectedCount > 0);
    assert.ok(pipeData.selection.points.length > 0);
    assert.equal(pipeData.measurement.phenoStats.length, 15);
    assert.equal(pipeData.measurement.practiceCurve.cadences.length, 4);
    assert.ok(pipeData.measurement.attritionCurve.length >= 2);
    assert.ok(pipeData.followup.meanByVisit.length >= 2);
    assert.ok(pipeData.intervention.meanByVisit.length >= 2);

    // 5b. Incremental stage cache: editing intervention recomputes only intervention
    settings.interv.x = 35;
    const pipeCachedRes = handleWorkerRequest(
      { id: 601, type: "runPipeline", settings, selectionPreset: "random" },
      state,
    );
    assert.equal(pipeCachedRes.type, "result");
    if (pipeCachedRes.type !== "result" || pipeCachedRes.action !== "runPipeline") {
      assert.fail("Expected cached runPipeline result");
    }
    assert.deepEqual(pipeCachedRes.data.recomputedStages, ["intervention"]);
    assert.equal(pipeCachedRes.data.selection.selectedCount, pipeData.selection.selectedCount);

    // 5c. Top visual pipeline rail icons
    assert.equal(PIPELINE_STAGES.length, WEB_STAGE_DESCRIPTORS.length);
    assert.ok(PIPELINE_STAGES.length >= 8);
    for (const st of PIPELINE_STAGES) {
      const iconSvg = renderPipelineStageIconSvg(st.id);
      assert.ok(iconSvg.startsWith("<svg "));
      assert.ok(iconSvg.endsWith("</svg>"));
    }

    // 5d. Branch 4 SVGs + misclassification check under noisy SuperAger screening
    for (const sSvg of [
      renderSelectionScatterSvg(pipeData),
      renderMeasurementScatterSvg(pipeData),
      renderPracticeCurvesSvg(pipeData),
      renderAttritionRetentionSvg(pipeData),
    ]) {
      assert.ok(sSvg.startsWith("<svg "));
      assert.ok(sSvg.endsWith("</svg>"));
    }
    const noisySelSettings = structuredClone(settings);
    noisySelSettings.select.meas = true;
    const noisyPipe = handleWorkerRequest(
      { id: 602, type: "runPipeline", settings: noisySelSettings, selectionPreset: "super" },
      state,
    );
    assert.equal(noisyPipe.type, "result");
    if (noisyPipe.type === "result" && noisyPipe.action === "runPipeline") {
      assert.ok(noisyPipe.data.selection.misclassification !== null);
      assert.ok(noisyPipe.data.selection.misclassification.jaccardOverlapPct >= 0);
    }

    // 6. exportCsv
    const csvRes = handleWorkerRequest(
      { id: 7, type: "exportCsv", settings, selectionPreset: "random" },
      state,
    );
    assert.equal(csvRes.type, "result");
    if (csvRes.type !== "result" || csvRes.action !== "exportCsv") {
      assert.fail("Expected exportCsv result");
    }
    assert.ok(csvRes.data.rowCounts.studyyear > 0);
    assert.ok(csvRes.data.rowCounts.visits > 0);
    assert.ok(csvRes.data.studyyearCsv.includes("person_id"));
    assert.ok(csvRes.data.visitsCsv.includes("visit_index"));
    assert.ok(csvRes.data.dictionaryCsv.includes("truth_basis"));

    // 7. SVG chart generators + XML escaping
    const checksSvg = renderRealityChecksChartSvg(worldData.scorecard);
    assert.ok(checksSvg.startsWith("<svg "));
    assert.ok(checksSvg.endsWith("</svg>"));
    assert.ok(checksSvg.includes("Empirical Reality Checks Interval Chart"));

    const escapedScorecard: RealityCheckScorecard = {
      ...worldData.scorecard,
      checks: worldData.scorecard.checks.map((c, idx) =>
        idx === 0 ? { ...c, label: "Check <1> & \"Test\" 'Quote'" } : c,
      ),
    };
    const escapedChecksSvg = renderRealityChecksChartSvg(escapedScorecard);
    assert.ok(
      escapedChecksSvg.includes("Check &lt;1&gt; &amp; &quot;Test&quot; &apos;Quote&apos;"),
    );

    const syntheticLife: EvaluateLifePayload = {
      ...lifeData,
      markers: [
        { kind: "amyloid", label: "Aβ+", age: 62 },
        { kind: "tau", label: "tau+", age: 74 },
        { kind: "mci", label: "MCI", age: 77 },
        { kind: "dementia", label: "Dementia", age: 81 },
        { kind: "terminal", label: "Terminal", age: 83 },
        { kind: "death", label: "Death", age: 85 },
      ],
    };
    const lifeSvg = renderLifeTrajectorySvg(syntheticLife);
    assert.ok(lifeSvg.startsWith("<svg "));
    assert.ok(lifeSvg.includes("<polyline "));
    assert.ok(lifeSvg.includes("Aβ+ 62.0y"));
    assert.ok(lifeSvg.includes("tau+ 74.0y"));
    assert.ok(lifeSvg.includes("Dementia 81.0y"));
    assert.ok(lifeSvg.includes("Death 85.0y"));

    for (const view of ["analysis", "followup", "intervention"] as const) {
      const pipeSvg = renderPipelineSummarySvg(pipeData, view);
      assert.ok(pipeSvg.startsWith("<svg "));
      assert.ok(pipeSvg.endsWith("</svg>"));
    }

    // 8. World population curves & new SVG generators
    assert.ok(worldData.populationCurves.bins.length >= 35);
    assert.ok(worldData.populationCurves.survival.length >= 80);
    assert.ok(worldData.populationCurves.byPhenotype.mem.length >= 35);
    assert.ok(pipeData.analysis.scatterPoints.length > 0);
    assert.ok(pipeData.analysis.byAgeBand.trueSample.length > 0);

    for (const strat of ["percentiles", "sex", "apoe", "stage"] as const) {
      const wSvg = renderWorldPhenotypeByAgeSvg(worldData.populationCurves, "mem", strat);
      assert.ok(wSvg.startsWith("<svg "));
      assert.ok(wSvg.endsWith("</svg>"));
    }
    const prevSvg = renderWorldPrevalenceByAgeSvg(worldData.populationCurves);
    assert.ok(prevSvg.startsWith("<svg "));
    const survSvg = renderWorldSurvivalSvg(worldData.populationCurves);
    assert.ok(survSvg.startsWith("<svg "));
    const hudSvg = renderCompactRealityChecksStripSvg(worldData.scorecard);
    assert.ok(hudSvg.startsWith("<svg "));
    const cohortSvg = renderCohortCurveSvg("edu", settings.world.cohort.edu);
    assert.ok(cohortSvg.startsWith("<svg "));
    const scatterSvg = renderAnalysisScatterSvg(pipeData);
    assert.ok(scatterSvg.startsWith("<svg "));
    assert.ok(scatterSvg.includes("data-person-id="));
    assert.ok(pipeData.analysis.splitSummary.enabled);
    assert.ok(pipeData.analysis.splitSummary.groups !== null);
    assert.ok(pipeData.analysis.populationFit !== null);
    assert.ok(pipeData.analysis.populationTrendPoints.length > 0);
    assert.ok(Number.isFinite(pipeData.analysis.scatterPoints[0]?.xMeasAdj ?? Number.NaN));
    assert.ok(pipeData.followup.courses.length > 0);
    assert.ok(pipeData.followup.ageBandCurves.length > 0);
    assert.equal(
      pipeData.followup.visitAttendanceMatrix.length,
      pipeData.followup.visitsPerParticipant,
    );
    assert.ok(Number.isFinite(pipeData.followup.crossSectionalAgeSlope ?? Number.NaN));

    const splitSvg = renderAnalysisSplitBarsSvg(pipeData);
    assert.ok(splitSvg.startsWith("<svg ") && splitSvg.includes("Interaction p"));
    const fuCoursesSvg = renderFollowupCoursesSvg(pipeData);
    assert.ok(fuCoursesSvg.startsWith("<svg ") && fuCoursesSvg.includes("data-person-id="));
    const fuSlopesSvg = renderFollowupSlopesSvg(pipeData);
    assert.ok(fuSlopesSvg.startsWith("<svg ") && fuSlopesSvg.includes("data-person-id="));

    // Branch 6: Intervention clinical trial enriched payload & SVGs
    assert.ok(pipeData.intervention.courses.length > 0);
    assert.ok(pipeData.intervention.armStats.treatedObs.n > 0);
    assert.ok(pipeData.intervention.armStats.controlObs.n > 0);
    assert.ok(pipeData.intervention.perVisitAttendance.length >= 2);
    assert.ok(pipeData.intervention.plainEnglishSummary.includes("Randomized"));
    const ivCoursesSvg = renderInterventionCoursesSvg(pipeData);
    assert.ok(ivCoursesSvg.startsWith("<svg ") && ivCoursesSvg.includes("Counterfactual"));
    const ivSlopesSvg = renderInterventionSlopesBarSvg(pipeData);
    assert.ok(ivSlopesSvg.startsWith("<svg ") && ivSlopesSvg.includes("Welch p"));

    // Branch 7: Aggregate Causal Chain Effects Dial (0%-200%)
    const aggRes = handleWorkerRequest(
      { id: 90, type: "evaluateAggregateChains", chains: ["ad"] },
      state,
    );
    assert.equal(aggRes.type, "result");
    assert.equal(aggRes.action, "evaluateAggregateChains");
    assert.equal(aggRes.data.ages.length, 61);
    assert.equal(aggRes.data.ages[0], 40);
    assert.equal(aggRes.data.ages[60], 100);
    assert.ok(aggRes.data.worldActiveChains.includes("ad"));
    assert.ok(aggRes.data.worldActiveChains.includes("aging"));
    const amyWith90 = aggRes.data.withChains.amy[50] ?? 0;
    const amyWithout90 = aggRes.data.withoutChains.amy[50] ?? 0;
    assert.ok(
      amyWith90 - amyWithout90 > 20,
      `Expected AD chain amyloid divergence at age 90, got ${amyWith90} vs ${amyWithout90}`,
    );
    const memWith90 = aggRes.data.withChains.mem[50] ?? 0;
    const memWithout90 = aggRes.data.withoutChains.mem[50] ?? 0;
    assert.ok(
      memWithout90 - memWith90 > 0.1,
      `Expected AD chain memory divergence at age 90, got ${memWith90} vs ${memWithout90}`,
    );
    const aggSvg = renderAggregateCausalSvg(aggRes.data, {
      activePhenos: ["amy", "tau", "hip", "mem"],
      dialPct: 150,
    });
    assert.ok(aggSvg.startsWith("<svg "));
    assert.ok(aggSvg.endsWith("</svg>"));
    assert.ok(aggSvg.includes('data-agg-pheno="amy"'));
    assert.ok(aggSvg.includes('class="agg-base"'));
    const customTracksLifeSvg = renderLifeTrajectorySvg(syntheticLife, [
      "mem",
      "ptau",
      "wmh",
      "mmse",
    ]);
    assert.ok(customTracksLifeSvg.startsWith("<svg "));
    assert.ok(customTracksLifeSvg.includes("Plasma pTau217"));
  });

  it("supports selection schemas, cohort curve edits, settings diff/revert, and DOM ID parity", () => {
    assert.equal(SELECTION_STRATEGY_SCHEMAS.length, 12);
    const a4Schema = getSelectionStrategySchema("a4_like");
    assert.equal(a4Schema.id, "a4");
    assert.ok(a4Schema.controls.length >= 3);

    const baseline = createDefaultSettings();
    const current = createDefaultSettings();
    assert.equal(computeSettingsDiff(current, baseline).totalDiffCount, 0);

    setWorldParamValue(current, "seed", 42);
    setSelectionCriteriaValue(current, "a4_like", "n", 1200);
    setCohortCurveKnot(current, "edu", "both", 0, 50);
    setCustomStageParamValue(current, "biomarker_timelines", "sampleSize", 45);
    const mergedStage = getCustomStageConfig(current, "biomarker_timelines", {
      sampleSize: 30,
      windowYears: 20,
    });
    assert.equal(mergedStage.sampleSize, 45);
    assert.equal(mergedStage.windowYears, 20);

    const diff = computeSettingsDiff(current, baseline);
    assert.equal(diff.totalDiffCount, 4);
    assert.equal(diff.worldDiffCount, 2);
    assert.equal(diff.studyDiffCount, 2);

    for (const entry of diff.entries) {
      revertSettingsDiffEntry(current, baseline, entry);
    }
    assert.equal(computeSettingsDiff(current, baseline).totalDiffCount, 0);
    assert.equal(current.stages, undefined);

    // Ensure every static byId(...) selector in app.ts and app-notes.ts exists in index.html
    const html = readFileSync(join(TEST_DIR, "index.html"), "utf8");
    for (const srcFile of ["app.ts", "app-notes.ts"]) {
      const srcText = readFileSync(join(TEST_DIR, srcFile), "utf8");
      const idMatches = srcText.matchAll(/byId(?:<[^>]+>)?\("([^"]+)"\)/g);
      for (const match of idMatches) {
        const id = match[1];
        if (!id) continue;
        assert.ok(
          html.includes(`id="${id}"`),
          `index.html is missing DOM element #${id} referenced in ${srcFile}`,
        );
      }
    }

    // Ensure every stage descriptor in WEB_STAGE_DESCRIPTORS is wired into index.html and Imagine is final
    assert.ok(WEB_STAGE_DESCRIPTORS.length >= 8);
    assert.equal(WEB_STAGE_DESCRIPTORS[0]?.id, "world");
    const lastStage = WEB_STAGE_DESCRIPTORS[WEB_STAGE_DESCRIPTORS.length - 1];
    assert.equal(lastStage?.id, "imagine");
    assert.equal(lastStage?.isExtensibilitySlot, true);
    for (const stage of WEB_STAGE_DESCRIPTORS) {
      assert.ok(html.includes(`id="${stage.tabId}"`), `Missing rail tab #${stage.tabId}`);
      assert.ok(html.includes(`id="${stage.panelId}"`), `Missing panel #${stage.panelId}`);
      assert.ok(html.includes(`id="${stage.badgeId}"`), `Missing rail badge #${stage.badgeId}`);
    }
  });

  it("builds zero-bundler browser ESM output with zero @bcas/* or .ts imports and serves statically", async () => {
    const tmpOut = mkdtempSync(join(tmpdir(), "bcas-web-dist-"));
    try {
      const result = buildWeb({ repoRoot: REPO_ROOT, outDir: tmpOut, quiet: true });
      assert.ok(result.emittedJsFiles.length >= 25);

      const requiredFiles = [
        join(tmpOut, "web", "index.html"),
        join(tmpOut, "web", "styles.css"),
        join(tmpOut, "web", "app.js"),
        join(tmpOut, "web", "worker.js"),
        join(tmpOut, "standalone", "app.bundle.js"),
        join(tmpOut, "standalone", "worker.bundle.js"),
        join(tmpOut, "core", "index.js"),
        join(tmpOut, "stages", "index.js"),
        join(tmpOut, "configs", "v104-baseline.json"),
        join(tmpOut, "configs", "v105-default.json"),
        join(tmpOut, "configs", "insights.json"),
      ];
      for (const f of requiredFiles) {
        assert.equal(existsSync(f), true, `Expected built file to exist: ${f}`);
      }

      const jsFiles = collectJsPaths(tmpOut);
      for (const jsFile of jsFiles) {
        const content = readFileSync(jsFile, "utf8");
        const info = ts.preProcessFile(content, true, true);
        for (const imp of info.importedFiles) {
          assert.equal(
            imp.fileName.startsWith("@bcas/"),
            false,
            `Unexpected bare @bcas import "${imp.fileName}" in ${jsFile}`,
          );
          assert.equal(
            imp.fileName.endsWith(".ts"),
            false,
            `Unexpected .ts import "${imp.fileName}" in ${jsFile}`,
          );
        }
      }

      const appJs = readFileSync(join(tmpOut, "web", "app.js"), "utf8");
      assert.ok(appJs.includes("../core/index.js"));
      assert.ok(appJs.includes("./state.js"));
      assert.ok(appJs.includes("./worker.js"));

      const stateJs = readFileSync(join(tmpOut, "web", "state.js"), "utf8");
      assert.ok(stateJs.includes("../core/index.js"));
      assert.ok(stateJs.includes("../stages/index.js"));

      const workerCoreJs = readFileSync(join(tmpOut, "web", "worker-core.js"), "utf8");
      assert.ok(workerCoreJs.includes("../core/index.js"));
      assert.ok(workerCoreJs.includes("../stages/index.js"));

      const workerJs = readFileSync(join(tmpOut, "web", "worker.js"), "utf8");
      assert.ok(workerJs.includes("./worker-core.js"));

      // Dynamically import emitted browser ESM module graph to verify runtime ESM resolution
      const emittedWorkerCore = (await import(
        pathToFileURL(join(tmpOut, "web", "worker-core.js")).href
      )) as {
        createWorkerSessionState: typeof createWorkerSessionState;
        handleWorkerRequest: typeof handleWorkerRequest;
      };
      const emittedCore = (await import(pathToFileURL(join(tmpOut, "core", "index.js")).href)) as {
        createDefaultSettings: typeof createDefaultSettings;
      };
      const emittedState = emittedWorkerCore.createWorkerSessionState();
      const emittedRes = emittedWorkerCore.handleWorkerRequest(
        { id: 99, type: "getEquations", world: emittedCore.createDefaultSettings().world },
        emittedState,
      );
      assert.equal(emittedRes.type, "result");

      const invokeServe = (method: string, url: string) => {
        let status = 0;
        let headers: Readonly<Record<string, string | number>> = {};
        let body = "";
        handleStaticHttpRequest(
          tmpOut,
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
        );
        return { status, headers, body };
      };

      const rootResp = invokeServe("GET", "/");
      assert.equal(rootResp.status, 302);
      assert.equal(rootResp.headers.Location, "/web/");

      const htmlResp = invokeServe("GET", "/web/index.html");
      assert.equal(htmlResp.status, 200);
      assert.match(String(htmlResp.headers["Content-Type"] ?? ""), /^text\/html/);
      assert.ok(htmlResp.body.includes('<meta name="color-scheme" content="light dark">'));
      assert.ok(htmlResp.body.includes('role="tablist"'));
      assert.ok(htmlResp.body.includes('hidden="until-found"'));

      const jsResp = invokeServe("GET", "/web/worker.js");
      assert.equal(jsResp.status, 200);
      assert.match(String(jsResp.headers["Content-Type"] ?? ""), /^text\/javascript/);

      const cssResp = invokeServe("GET", "/web/styles.css");
      assert.equal(cssResp.status, 200);
      assert.match(String(cssResp.headers["Content-Type"] ?? ""), /^text\/css/);

      const jsonResp = invokeServe("GET", "/configs/insights.json");
      assert.equal(jsonResp.status, 200);
      assert.match(String(jsonResp.headers["Content-Type"] ?? ""), /^application\/json/);

      const traversalResp = invokeServe("GET", "/../../package.json");
      assert.equal(traversalResp.status, 404);

      const methodResp = invokeServe("POST", "/web/index.html");
      assert.equal(methodResp.status, 405);

      // Verify standalone classic worker bundle executes in an isolated Worker-like VM context
      const workerBundleCode = readFileSync(join(tmpOut, "standalone", "worker.bundle.js"), "utf8");
      const posted: Record<string, unknown>[] = [];
      let messageHandler: ((ev: { data: unknown }) => void) | null = null;
      const sandbox: Record<string, unknown> = {
        console,
        Math,
        Date,
        JSON,
        Array,
        Object,
        Number,
        String,
        Boolean,
        Map,
        Set,
        Promise,
        Uint8Array,
        Int32Array,
        Float32Array,
        Float64Array,
        ArrayBuffer,
        Error,
        TypeError,
        RangeError,
        RegExp,
        URL,
        performance,
        structuredClone,
        setTimeout,
        clearTimeout,
        location: { origin: "null" },
        addEventListener: (type: string, fn: (ev: { data: unknown }) => void) => {
          if (type === "message") messageHandler = fn;
        },
        postMessage: (msg: Record<string, unknown>) => {
          posted.push(msg);
        },
      };
      sandbox.self = sandbox;
      sandbox.globalThis = sandbox;
      const ctx = vm.createContext(sandbox);
      vm.runInContext(workerBundleCode, ctx);
      assert.equal(posted[0]?.type, "ready");

      // Register an embedded chain plugin and verify loadWorkspace + getEquations + runWorld
      vm.runInContext(
        `(globalThis.__BCAS_EMBEDDED_PLUGINS__ = globalThis.__BCAS_EMBEDDED_PLUGINS__ || []).push({
          kind: "chain",
          fileName: "vm_test_chain.js",
          load: function (__bcasImport) {
            var core = __bcasImport("@bcas/core");
            return {
              vmTestChain: core.defineCausalChain({
                id: "vm_test_chain",
                label: "VM Test Chain",
                dependsOn: ["aging"],
                paramsSchema: [{
                  key: "enabled",
                  label: "Enabled",
                  type: "boolean",
                  group: "vm_test_chain",
                  default: true,
                  basis: "assumption",
                  description: "Toggle VM test chain"
                }],
                describeEquations: function () { return ["vm_test_chain active equation"]; },
                hooks: { stepYear: function () {} }
              })
            };
          }
        });`,
        ctx,
      );
      assert.ok(messageHandler !== null, "Worker bundle should register a message listener");
      const dispatch = messageHandler as (ev: { data: unknown }) => void;
      dispatch({
        data: {
          id: 1,
          type: "loadWorkspace",
          manifest: {
            name: "VM Test",
            workspaceDir: "(detached)",
            standalone: true,
            chains: [],
            stages: [],
            checks: [],
          },
        },
      });
      await new Promise((r) => setTimeout(r, 20));
      const loadMsg = posted.find((m) => m.id === 1);
      assert.equal(loadMsg?.type, "result");
      const loadData = loadMsg?.data as { customChains: { id: string }[] };
      assert.ok(loadData.customChains.some((c) => c.id === "vm_test_chain"));

      const vmSettings = createDefaultSettings();
      vmSettings.world.p.N = 500;
      dispatch({ data: { id: 2, type: "getEquations", world: vmSettings.world } });
      dispatch({ data: { id: 3, type: "runWorld", settings: vmSettings } });

      const eqMsg = posted.find((m) => m.id === 2);
      assert.ok(eqMsg);
      assert.equal(eqMsg.type, "result");
      assert.ok(
        String((eqMsg.data as { text: string }).text).includes("vm_test_chain active equation"),
      );

      const runMsg = posted.find((m) => m.id === 3);
      assert.ok(runMsg);
      assert.equal(runMsg.type, "result");
      assert.equal((runMsg.data as { scorecard: { totalCount: number } }).scorecard.totalCount, 12);
    } finally {
      rmSync(tmpOut, { recursive: true, force: true });
    }
  });

  it("supports 2-file WebStagePlugin registration before Imagine and live Worker workspace hydration with extraStageOutputs", () => {
    clearWebStagePlugins();
    try {
      const desc = registerWebStagePlugin({
        id: "timelines",
        canonicalStageId: "biomarker_timelines",
        title: "Biomarker Timelines",
        subtitle: "Amyloid-centered curves",
        paramsSchema: [
          {
            key: "sampleSize",
            label: "Sample N",
            type: "number",
            group: "timelines",
            default: 30,
            min: 5,
            max: 100,
            description: "Number of amyloid+ lives to plot",
          },
        ],
        defaultConfig: { sampleSize: 30 },
        formatRailBadge: (out) => (out ? "30 lives" : "Pending"),
        renderPanel: (host) => {
          host.textContent = "Rendered Timelines";
        },
      });
      assert.equal(desc.tabId, "tab-timelines");
      assert.equal(desc.panelId, "panel-timelines");

      const all = getAllWebStageDescriptors();
      const timelinesIdx = all.findIndex((d) => d.id === "timelines");
      const imagineIdx = all.findIndex((d) => d.id === "imagine");
      assert.ok(timelinesIdx >= 0);
      assert.equal(imagineIdx, all.length - 1, "Imagine must always remain final slot");
      assert.equal(timelinesIdx, imagineIdx - 1, "Dynamic stage inserts before Imagine");
      assert.equal(
        getStageStudyCategoryMap()["tab-timelines"],
        "biomarker_timelines",
        "Dynamic WebStagePlugin must route its tab to its Study Pipeline inspector category",
      );
      assert.equal(unregisterWebStagePlugin("timelines"), true);
      assert.equal(getAllWebStageDescriptors().length, WEB_STAGE_DESCRIPTORS.length);
    } finally {
      clearWebStagePlugins();
    }

    // Verify custom plugin tier filtering & world.ext diff/revert round-trip
    assert.equal(
      isCustomParamEssential({
        key: "enabled",
        label: "Enable",
        type: "boolean",
        group: "synuclein",
        default: true,
        description: "Toggle",
      }),
      true,
    );
    assert.equal(
      isCustomParamEssential({
        key: "kineticsAlpha",
        label: "Kinetics Alpha",
        type: "number",
        group: "synuclein",
        tier: "calibration",
        default: 0.2,
        description: "Calibration slope",
      }),
      false,
    );
    const baseSettings = createDefaultSettings();
    baseSettings.world.ext = { synuclein: { enabled: true, rate: -0.005 } };
    const modSettings = structuredClone(baseSettings);
    modSettings.world.ext = { synuclein: { enabled: false, rate: -0.012, extraKnob: 2 } };
    const extDiff = computeSettingsDiff(modSettings, baseSettings);
    assert.equal(extDiff.worldDiffCount, 3);
    assert.ok(extDiff.entries.every((e) => e.revertKind === "worldExt" && e.scope === "world"));
    for (const entry of extDiff.entries) {
      revertSettingsDiffEntry(modSettings, baseSettings, entry);
    }
    assert.equal(computeSettingsDiff(modSettings, baseSettings).totalDiffCount, 0);
    assert.equal(modSettings.world.ext?.synuclein?.enabled, true);
    assert.equal(modSettings.world.ext?.synuclein?.extraKnob, undefined);

    // Hydrate WorkerSessionState with custom chain + custom reality check + custom stage
    const state = createWorkerSessionState();
    const customChain = defineCausalChain<WorldParams>({
      id: "synuclein",
      label: "Alpha-Synuclein",
      dependsOn: ["aging"],
      paramsSchema: [
        {
          key: "enabled",
          label: "Enable synuclein",
          type: "boolean",
          group: "synuclein",
          default: true,
          basis: "assumption",
          description: "Toggle alpha-synuclein pathway",
        },
        {
          key: "memShift",
          label: "Episodic memory shift",
          type: "number",
          group: "synuclein",
          default: -0.05,
          min: -1,
          max: 0,
          step: 0.01,
          unit: "SD",
          basis: "exploratory",
          description: "Direct episodic shift",
        },
      ],
      describeEquations: (_p, activeWorld) => [
        `Alpha-synuclein shift = ${String(activeWorld.ext?.synuclein?.memShift ?? -0.05)} SD`,
      ],
      hooks: {
        stepYear(st, delta) {
          if (st.extParams.enabled === false) return;
          const shift = Number(st.extParams.memShift ?? -0.05);
          if (st.age >= 60) {
            delta.dMem += shift * 0.05;
          }
        },
      },
    });
    const customCheck = defineRealityCheck({
      id: "synuclein_alive_check",
      label: "Living population sanity check",
      cohort: "All living at study year",
      target: "100–5000",
      min: 100,
      max: 5000,
      reference: 500,
      unit: "count",
      basis: "assumption",
      source: "Unit test",
      evaluate(world) {
        let alive = 0;
        for (let i = 0; i < world.count; i++) {
          if (world.snapshot.aliveAtStudyYear[i] === 1) alive++;
        }
        return { value: alive, sampleSize: world.count };
      },
    });
    let customStageExecCount = 0;
    const customStage = defineImagineStage({
      id: "biomarker_summary",
      label: "Biomarker Summary",
      dependsOn: ["world", "selection"],
      defaultConfig: { windowYears: 20 },
      paramsSchema: [
        {
          key: "windowYears",
          label: "Window (+/- yrs)",
          type: "number",
          group: "biomarker_summary",
          default: 20,
          min: 5,
          max: 30,
          description: "Years around conversion",
        },
      ],
      execute(ctx, cfg) {
        customStageExecCount++;
        const worldOut = ctx.getData<{ world: { count: number } }>("world");
        return {
          windowYears: cfg.windowYears,
          worldCount: worldOut.world.count,
          summary: { windowYears: cfg.windowYears },
        };
      },
    });

    const loaded = applyLoadedWorkspaceToSession(state, {
      manifest: {
        name: "Test Synuclein Lab",
        workspaceDir: "/tmp/test-lab",
        manifestVersion: 2,
        chains: ["/workspace/plugins/chains/synuclein.js"],
        stages: ["/workspace/plugins/stages/biomarker_summary.js"],
        checks: ["/workspace/plugins/checks/synuclein_alive_check.js"],
      },
      chains: [customChain],
      stages: [customStage],
      checks: [customCheck],
    });
    assert.equal(loaded.customChains.length, 1);
    assert.equal(loaded.customStages.length, 1);
    assert.equal(loaded.customChecks.length, 1);

    const settings = createDefaultSettings();
    settings.world.p.N = 1200;
    settings.world.ext = { synuclein: { enabled: true, memShift: -0.1 } };
    settings.stages = { biomarker_summary: { windowYears: 15 } };

    const eqRes = handleWorkerRequest(
      { id: 1, type: "getEquations", world: settings.world },
      state,
    );
    assert.equal(eqRes.type, "result");
    if (eqRes.type === "result" && eqRes.action === "getEquations") {
      assert.ok(eqRes.data.text.includes("Alpha-synuclein shift = -0.1 SD"));
    }

    const wRes = handleWorkerRequest({ id: 2, type: "runWorld", settings }, state);
    assert.equal(wRes.type, "result");
    if (wRes.type === "result" && wRes.action === "runWorld") {
      assert.equal(wRes.data.scorecard.totalCount, 13);
      assert.ok(wRes.data.scorecard.checks.some((c) => c.id === "synuclein_alive_check"));
    }

    const pRes1 = handleWorkerRequest(
      { id: 3, type: "runPipeline", settings, selectionPreset: "random" },
      state,
    );
    assert.equal(pRes1.type, "result");
    if (pRes1.type === "result" && pRes1.action === "runPipeline") {
      assert.ok(pRes1.data.extraStageOutputs);
      const out = pRes1.data.extraStageOutputs.biomarker_summary as {
        windowYears: number;
        worldCount: number;
      };
      assert.equal(out.windowYears, 15);
      assert.equal(out.worldCount, 1200);
    }
    assert.equal(customStageExecCount, 1);

    // Second run with unchanged config reuses cached extra stage output
    const pRes2 = handleWorkerRequest(
      { id: 4, type: "runPipeline", settings, selectionPreset: "random" },
      state,
    );
    assert.equal(pRes2.type, "result");
    assert.equal(
      customStageExecCount,
      1,
      "custom stage output should be cached across identical runs",
    );
  });

  it("enforces frontend bug-prevention guardrails (SVG xmlns, centralized DOMParser, no innerHTML, accessible labels)", () => {
    const webSrcFiles = readdirSync(TEST_DIR).filter(
      (f) => f.endsWith(".ts") && !f.endsWith(".test.ts"),
    );

    // 1. Every <svg ...> template across packages/web/src must declare xmlns and role/aria
    for (const file of webSrcFiles) {
      const src = readFileSync(join(TEST_DIR, file), "utf8");

      // Prevent raw DOMParser outside ui-kit.ts
      if (file !== "ui-kit.ts") {
        assert.equal(
          /\bnew\s+DOMParser\s*\(/.test(src),
          false,
          `${file} must use parseSvgSafe()/mountSvgSafe() from ui-kit.ts instead of raw DOMParser`,
        );
      }

      // Prevent unsafe innerHTML assignments in runtime web code
      assert.equal(
        /\.innerHTML\s*=/.test(src),
        false,
        `${file} must not assign .innerHTML directly; use createEl()/parseSvgSafe()/createMathMlElement()`,
      );

      // Every emitted <svg ...> tag must declare xmlns="http://www.w3.org/2000/svg"
      if (file !== "ui-kit.ts") {
        const svgOpenTags = src.matchAll(/<svg\s+([^>]+)>/g);
        for (const m of svgOpenTags) {
          const attrs = m[1] ?? "";
          assert.ok(
            attrs.includes('xmlns="http://www.w3.org/2000/svg"'),
            `${file} contains an <svg> tag missing xmlns="http://www.w3.org/2000/svg": <svg ${attrs.slice(0, 80)}>`,
          );
          const hasA11y =
            attrs.includes('role="img"') ||
            attrs.includes('aria-hidden="true"') ||
            attrs.includes("aria-label=");
          assert.ok(
            hasA11y,
            `${file} contains an <svg> tag without role="img", aria-label, or aria-hidden="true"`,
          );
        }
      }
    }

    // 2. HTML accessibility audit: every <button> in index.html must have visible text or aria-label
    const html = readFileSync(join(TEST_DIR, "index.html"), "utf8");
    const buttonRe = /<button\b([^>]*)>([\s\S]*?)<\/button>/g;
    for (const m of html.matchAll(buttonRe)) {
      const attrs = m[1] ?? "";
      const inner = (m[2] ?? "")
        .replace(/<[^>]+>/g, " ")
        .replace(/&[a-zA-Z0-9#]+;/g, "")
        .trim();
      const hasAriaName =
        /aria-label\s*=\s*"[^"]+"/.test(attrs) || /aria-labelledby\s*=/.test(attrs);
      const hasReadableText = /[a-zA-Z0-9]/.test(inner);
      assert.ok(
        hasAriaName || hasReadableText,
        `Button in index.html lacks readable text or aria-label: <button ${attrs.slice(0, 90)}>`,
      );
    }

    // 3. Every <input> and <select> with an id must have a matching <label for="id">, enclosing <label>, or aria-label
    const labelForIds = new Set<string>();
    for (const m of html.matchAll(/<label\b[^>]*\bfor="([^"]+)"/g)) {
      if (m[1]) labelForIds.add(m[1]);
    }
    const controlRe = /<(input|select)\b([^>]*)>/g;
    for (const m of html.matchAll(controlRe)) {
      const attrs = m[2] ?? "";
      const idMatch = attrs.match(/\bid="([^"]+)"/);
      if (!idMatch?.[1]) continue;
      const id = idMatch[1];
      const hasForLabel = labelForIds.has(id);
      const hasAria = /aria-label\s*=\s*"[^"]+"/.test(attrs) || /aria-labelledby\s*=/.test(attrs);
      const idx = m.index ?? 0;
      const preceding = html.slice(Math.max(0, idx - 220), idx);
      const insideLabel = preceding.lastIndexOf("<label") > preceding.lastIndexOf("</label>");
      assert.ok(
        hasForLabel || hasAria || insideLabel,
        `Form control #${id} in index.html is missing a <label for="${id}">, wrapping <label>, or aria-label`,
      );
    }

    // 4. CSS OS text-scale guardrail: body must use rem rather than fixed px font-size
    const css = readFileSync(join(TEST_DIR, "styles.css"), "utf8");
    assert.equal(
      /body\s*\{[^}]*font-size:\s*\d+px/.test(css),
      false,
      "styles.css body font-size must use rem (not px) to respect OS text scaling",
    );
    assert.ok(
      css.includes("@media (forced-colors: active)"),
      "styles.css must define @media (forced-colors: active) high-contrast overrides",
    );
    assert.equal(
      /\.eq-math-display\s+math\s*\{[^}]*display\s*:\s*block\s*;/.test(css),
      false,
      "styles.css must not set `display: block;` on <math>, which disables native MathML Core layout",
    );

    // 5. Single-locus non-duplication guardrail: removed duplicate stage controls & plain-English banner stay absent
    for (const removedId of [
      "enroll-rec-switch",
      "select-quick-strat",
      "select-quick-meas",
      "meas-use-analysis",
      "analysis-quick-y",
      "follow-quick-ly",
      "interv-quick-kind",
      "interv-plain-english",
    ]) {
      assert.equal(
        html.includes(`id="${removedId}"`),
        false,
        `index.html must not re-introduce duplicated/removed element #${removedId}`,
      );
    }

    // 6. Zero dead/legacy CSS classes guardrail: every class selector in styles.css must be referenced by HTML or TS
    const allWebText = [
      html,
      ...webSrcFiles.map((file) => readFileSync(join(TEST_DIR, file), "utf8")),
    ].join("\n");
    const dynamicClassPrefixes = ["ad-mode-badge-", "changelog-tag-"];
    const deadClasses: string[] = [];
    for (const m of css.matchAll(/\.([a-zA-Z][a-zA-Z0-9_-]+)/g)) {
      const cls = m[1];
      if (!cls || deadClasses.includes(cls)) continue;
      if (dynamicClassPrefixes.some((p) => cls.startsWith(p))) continue;
      if (!allWebText.includes(cls)) {
        deadClasses.push(cls);
      }
    }
    assert.deepEqual(
      deadClasses,
      [],
      `Remove dead/orphaned CSS classes from styles.css: ${deadClasses.join(", ")}`,
    );
  });
});
