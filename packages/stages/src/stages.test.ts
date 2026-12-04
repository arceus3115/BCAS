import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { A_POS_CL, createDefaultWorldConfig, parseSettingsJson, T_POS_SUVR } from "@bcas/core";
import {
  type AnalysisStageOutput,
  computeCovariateAdjustedAssociation,
  computeOlsSlope,
  createDefaultStageConfigs,
  createDefaultStageRegistry,
  createSelectionPresetConfig,
  type EnrollmentStageOutput,
  type ExportStageOutput,
  type FollowupStageOutput,
  type InterventionStageOutput,
  type MeasurementStageOutput,
  runPipeline,
  runSettingsPipeline,
  type SelectionPresetId,
  type SelectionStageOutput,
  selectionStage,
  studentTTwoSidedPValue,
  type WorldStageOutput,
  welchTTest,
} from "./index.ts";

describe("@bcas/stages stats & individual stage execution", () => {
  it("computes accurate Welch t-tests, p-values, OLS slopes, and covariate-adjusted correlations", () => {
    // Student t p-value reference checks
    assert.equal(studentTTwoSidedPValue(0, 10), 1);
    assert.ok(Math.abs(studentTTwoSidedPValue(2.22813885, 10) - 0.05) < 1e-6);
    assert.ok(Math.abs(studentTTwoSidedPValue(-1.95996398, 1_000_000) - 0.05) < 1e-4);

    // Welch's t-test with unequal variances
    const w = welchTTest([2.1, 2.4, 2.0, 2.5, 2.2, 2.3], [1.0, 1.3, 1.1, 1.4, 0.9, 1.2]);
    assert.equal(w.valid, true);
    assert.ok(w.tStat !== null && w.tStat > 8);
    assert.ok(w.pValue !== null && w.pValue < 1e-4);
    assert.ok(w.df !== null && w.df > 8 && w.df <= 10);
    assert.ok(w.cohensD !== null && w.cohensD > 4);

    // OLS slope ignores NaN and requires >= 2 points
    assert.ok(Number.isNaN(computeOlsSlope([0], [1])));
    assert.ok(Math.abs(computeOlsSlope([0, 1, 2, 3], [10, Number.NaN, 14, 16]) - 2) < 1e-12);

    // Frisch-Waugh-Lovell covariate adjustment removes pure confounding
    const z = Array.from({ length: 100 }, (_, i) => (i - 50) / 10);
    const x = z.map((zi, i) => 2 * zi + Math.sin(i * 1.7) * 0.1);
    const y = z.map((zi, i) => 3 * zi + Math.cos(i * 2.3) * 0.1);
    const unadjusted = computeCovariateAdjustedAssociation(x, y);
    const adjusted = computeCovariateAdjustedAssociation(x, y, [z]);
    assert.ok((unadjusted.r ?? 0) > 0.99);
    assert.ok(Math.abs(adjusted.r ?? 1) < 0.15, `Expected near-zero adjusted r, got ${adjusted.r}`);
  });

  it("models enrollment volunteerism and memory-clinic biases accurately", () => {
    const registry = createDefaultStageRegistry();
    const baseConfigs = createDefaultStageConfigs();
    const worldCfg = createDefaultWorldConfig();
    worldCfg.p.N = 10_000;
    baseConfigs.world = worldCfg;

    const popRes = runPipeline(registry, baseConfigs, ["enrollment"]);
    const popEnr = popRes.getData<EnrollmentStageOutput>("enrollment");
    const popWorld = popRes.getData<WorldStageOutput>("world");
    assert.equal(popEnr.enrolledCount, popEnr.livingCount);

    // Volunteer enrollment enriches SES and reduces vascular risk prevalence
    const volConfigs = {
      ...baseConfigs,
      enrollment: { rec: "vol", dem: 100, q: 100, ses: 100, vasc: 100, old: 100, men: 100 },
    };
    const volRes = runPipeline(registry, volConfigs, ["enrollment"]);
    const volEnr = volRes.getData<EnrollmentStageOutput>("enrollment");
    assert.ok(volEnr.enrolledCount < popEnr.enrolledCount);
    assert.ok(
      Number(volEnr.summary.meanSesEnrolled) > Number(popEnr.summary.meanSesEnrolled) + 0.25,
      `Expected volunteer SES elevation: ${volEnr.summary.meanSesEnrolled} vs ${popEnr.summary.meanSesEnrolled}`,
    );
    assert.ok(
      Number(volEnr.summary.vascularPctEnrolled) < Number(popEnr.summary.vascularPctEnrolled),
    );

    // Clinic enrollment enriches individuals with worse 5-year memory decline & higher MCI share
    const clinicConfigs = {
      ...baseConfigs,
      enrollment: { rec: "clinic", dem: 100, q: 100, ses: 100, vasc: 100, old: 100, men: 100 },
    };
    const clinicRes = runPipeline(registry, clinicConfigs, ["enrollment"]);
    const clinicEnr = clinicRes.getData<EnrollmentStageOutput>("enrollment");
    let sumZClinic = 0;
    for (let k = 0; k < clinicEnr.enrolledIds.length; k++) {
      const id = clinicEnr.enrolledIds[k] ?? 0;
      sumZClinic += clinicEnr.memChange5yZ[id] ?? 0;
    }
    const meanZClinic = sumZClinic / clinicEnr.enrolledCount;
    assert.ok(meanZClinic < -0.2, `Expected negative 5y memory change z in clinic: ${meanZClinic}`);
    assert.ok(Number(clinicEnr.summary.mciPctEnrolled) > Number(popEnr.summary.mciPctEnrolled));

    // Subgroup multipliers (e.g., men = 0, old = 0) exclude target populations
    const filteredConfigs = {
      ...baseConfigs,
      enrollment: { rec: "pop", dem: 100, q: 100, ses: 100, vasc: 100, old: 0, men: 0 },
    };
    const filtEnr = runPipeline(registry, filteredConfigs, [
      "enrollment",
    ]).getData<EnrollmentStageOutput>("enrollment");
    for (let k = 0; k < filtEnr.enrolledIds.length; k++) {
      const id = filtEnr.enrolledIds[k] ?? 0;
      assert.equal(popWorld.world.population.sex[id], 1);
      assert.ok((popWorld.world.snapshot.ageAtStudyYear[id] ?? 0) < 90);
    }
  });

  it("supports all v104 selection presets and aliases with deterministic quotas", () => {
    const registry = createDefaultStageRegistry();
    const baseConfigs = createDefaultStageConfigs();
    const worldCfg = createDefaultWorldConfig();
    worldCfg.p.N = 15_000;
    baseConfigs.world = worldCfg;

    // Run World + Enrollment once via pipeline, then exercise every preset on selection
    const presets: readonly SelectionPresetId[] = [
      "random",
      "nondem",
      "nondemented",
      "biomarker_negative",
      "peers",
      "super",
      "superager",
      "maint",
      "maintainer",
      "slope_maintainer",
      "resil",
      "resist",
      "escape",
      "a4",
      "a4_like",
      "taupos",
      "mci",
      "dementia",
    ];

    const worldRes = runPipeline(registry, baseConfigs, ["enrollment"]);
    const worldOut = worldRes.getData<WorldStageOutput>("world");
    const snap = worldOut.world.snapshot;
    const pop = worldOut.world.population;
    const ctx = {
      configs: baseConfigs,
      results: new Map(Object.entries(worldRes.results)),
      has: (id: string) => id in worldRes.results,
      getResult: <T>(id: string) => worldRes.getResult<T>(id),
      getData: <T>(id: string) => worldRes.getData<T>(id),
    };

    for (const preset of presets) {
      const selCfg = createSelectionPresetConfig(preset, {
        criterionBasis: "true",
        criteria: { n: 100 },
      });
      const sel = selectionStage.execute(ctx, selCfg);
      assert.ok(sel.selectedCount > 0, `Preset ${preset} produced 0 selected participants`);
      assert.ok(sel.selectedCount <= 100);

      for (let k = 0; k < sel.selectedIds.length; k++) {
        const id = sel.selectedIds[k] ?? 0;
        const age = snap.ageAtStudyYear[id] ?? -1;
        assert.equal(snap.aliveAtStudyYear[id], 1);
        assert.ok(age >= sel.ageMin && age <= sel.ageMax, `${preset} age ${age}`);

        if (preset === "biomarker_negative") {
          assert.ok((snap.amyloidCl[id] ?? 999) < 12);
          assert.ok((snap.tauSuvr[id] ?? 999) < 1.25);
        } else if (preset === "a4_like" || preset === "a4") {
          assert.ok((snap.amyloidCl[id] ?? -999) >= A_POS_CL);
          assert.equal(snap.cdrSb[id], 0);
        } else if (preset === "taupos") {
          assert.ok((snap.tauSuvr[id] ?? 0) >= T_POS_SUVR);
        } else if (preset === "resist") {
          assert.ok((snap.amyloidCl[id] ?? 999) < 20);
        } else if (preset === "escape") {
          assert.equal(pop.apoeE4[id], 2);
          assert.equal(snap.dementiaFlag[id], 0);
        } else if (preset === "dementia") {
          assert.equal(snap.dementiaFlag[id], 1);
        }
      }
    }

    // Reproducibility check: identical seeds yield bit-identical selectedIds
    const s1 = runPipeline(
      registry,
      { ...baseConfigs, selection: createSelectionPresetConfig("a4_like", { seed: 42 }) },
      ["selection"],
    ).getData<SelectionStageOutput>("selection");
    const s2 = runPipeline(
      registry,
      { ...baseConfigs, selection: createSelectionPresetConfig("a4_like", { seed: 42 }) },
      ["selection"],
    ).getData<SelectionStageOutput>("selection");
    const s3 = runPipeline(
      registry,
      { ...baseConfigs, selection: createSelectionPresetConfig("a4_like", { seed: 99 }) },
      ["selection"],
    ).getData<SelectionStageOutput>("selection");
    assert.deepEqual(s1.selectedIds, s2.selectedIds);
    assert.notDeepEqual(s1.selectedIds, s3.selectedIds);
  });

  it("executes full 8-stage pipeline including analysis, followup attrition, intervention, and CSV export", () => {
    const rawJson = readFileSync(
      new URL("../../../configs/v104-baseline.json", import.meta.url),
      "utf8",
    );
    const parsed = parseSettingsJson(rawJson);
    assert.equal(parsed.validation.valid, true);

    const settings = parsed.settings;
    settings.world.p.N = 6_000;
    settings.select = createSelectionPresetConfig("nondem", {
      criterionBasis: "true",
      criteria: { lo: 65, hi: 95, n: 200 },
    }) as typeof settings.select;
    settings.measure.mx.miss = 10;
    settings.measure.mx.drop = 12;

    const full = runSettingsPipeline(settings);
    const expectedOrder = createDefaultStageRegistry()
      .topologicalOrder()
      .map((s) => s.id);
    assert.deepEqual(full.order, expectedOrder);
    assert.equal(full.order[0], "world");
    assert.equal(full.order[full.order.length - 1], "imagine");

    const measOut = full.getData<MeasurementStageOutput>("measurement");
    const analysisOut = full.getData<AnalysisStageOutput>("analysis");
    const followupOut = full.getData<FollowupStageOutput>("followup");
    const intervOut = full.getData<InterventionStageOutput>("intervention");
    const exportOut = full.getData<ExportStageOutput>("export");

    assert.equal(measOut.count, 200);
    assert.ok(analysisOut.byBiomarkerStatus.trueBasis.length === 6);
    assert.ok(analysisOut.byAgeBand.trueSample.length === 4);

    // Followup with selective dropout shows positive attrition bias (survivors look less declining)
    assert.ok(followupOut.attendance.missedVisits > 0 || followupOut.attendance.droppedVisits > 0);
    assert.ok(followupOut.visitsPerParticipant === 4); // 6 yrs at 24-month cadence -> 0, 2, 4, 6
    assert.ok(Number.isFinite(followupOut.attritionBias));

    // Intervention output populates Welch t-test and counterfactual trajectories
    assert.equal(intervOut.totalParticipants, 200);
    assert.ok(intervOut.treatedCount > 50 && intervOut.controlCount > 50);
    assert.equal(intervOut.welchTest.valid, true);
    assert.equal(intervOut.meanByVisit.length, 7); // 6 yrs at 12-month cadence

    // CSV export schema validation
    const studyLines = exportOut.studyyearCsv.split("\n");
    const visitLines = exportOut.visitsCsv.split("\n");
    const dictLines = exportOut.dictionaryCsv.split("\n");

    assert.equal(studyLines.length, 201); // header + 200 rows
    assert.equal(visitLines.length, 200 * 4 + 1); // header + 200*4 rows
    assert.equal(exportOut.rowCounts.studyyear, 200);
    assert.equal(exportOut.rowCounts.visits, 800);

    const studyHeaders = studyLines[0]?.split(",") ?? [];
    const visitHeaders = visitLines[0]?.split(",") ?? [];
    const dictCols = new Set(
      dictLines.slice(1).map((line) => {
        const parts = line.split(",");
        return `${parts[0]}:${parts[1]}`;
      }),
    );

    for (const col of studyHeaders) {
      assert.ok(
        dictCols.has(`studyyear.csv:${col}`),
        `Missing dictionary row for studyyear.${col}`,
      );
    }
    for (const col of visitHeaders) {
      assert.ok(dictCols.has(`visits.csv:${col}`), `Missing dictionary row for visits.${col}`);
    }
  });
});
