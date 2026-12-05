import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { formatInsightsDataModule } from "../../../scripts/sync-insights.ts";
import { RAW_V104_INSIGHTS } from "./insights-data.ts";
import {
  COHORT_CURVE_DEFS,
  COHORT_YEARS,
  createDefaultDropoutConfig,
  createDefaultMeasurementConfig,
  createDefaultSettings,
  createDefaultWorldConfig,
  createDefaultWorldParams,
  DROPOUT_PARAM_DEFS,
  MEASUREMENT_PARAM_DEFS,
  migrateSettings,
  parseSettingsJson,
  SETTINGS_SCHEMA_VERSION,
  serializeSettingsJson,
  validateMeasurementConfig,
  validateWorldConfig,
  WORLD_PARAM_DEFS,
} from "./schema.ts";
import type { InsightsDocument, SettingsDocument, WorldConfig } from "./types.ts";

const V104_BASELINE_PATH = new URL("../../../configs/v104-baseline.json", import.meta.url);
const INSIGHTS_PATH = new URL("../../../configs/insights.json", import.meta.url);
const INSIGHTS_DATA_PATH = new URL("./insights-data.ts", import.meta.url);

describe("@bcas/core parameter schemas and v104 settings", () => {
  it("keeps parameter registries complete and consistent", () => {
    assert.ok(WORLD_PARAM_DEFS.length >= 217);
    assert.equal(new Set(WORLD_PARAM_DEFS.map((d) => d.key)).size, WORLD_PARAM_DEFS.length);
    assert.equal(MEASUREMENT_PARAM_DEFS.length, 15 * 8);
    assert.equal(DROPOUT_PARAM_DEFS.length, 12);
    assert.equal(COHORT_CURVE_DEFS.length, 10);
    assert.equal(COHORT_YEARS.length, 21);

    for (const def of [...WORLD_PARAM_DEFS, ...MEASUREMENT_PARAM_DEFS]) {
      assert.ok(def.key.length > 0);
      assert.ok(def.label.length > 0);
      assert.ok(def.description.length > 0);
      if (typeof def.default === "number") {
        if (def.min !== undefined) assert.ok(def.default >= def.min, `${def.key} default < min`);
        if (def.max !== undefined) assert.ok(def.default <= def.max, `${def.key} default > max`);
      }
    }
  });

  it("migrates locked configs/v104-baseline.json (v19) with v20 early-dementia chains disabled and validates v20 defaults", () => {
    const baselineText = readFileSync(V104_BASELINE_PATH, "utf8");
    const parsed = parseSettingsJson(baselineText);

    assert.equal(parsed.sourceVersion, 19);
    assert.equal(parsed.settings.v, SETTINGS_SCHEMA_VERSION);
    assert.equal(parsed.validation.valid, true, JSON.stringify(parsed.validation.issues));
    assert.equal(parsed.validation.issues.length, 0);
    assert.equal(parsed.settings.world.p.stroke, false);
    assert.equal(parsed.settings.world.p.lewy, false);
    assert.equal(parsed.settings.world.p.ftld, false);

    const rawBaseline = JSON.parse(baselineText) as SettingsDocument;
    const defaultParams = createDefaultWorldParams();
    for (const [key, val] of Object.entries(rawBaseline.world.p)) {
      assert.deepEqual(
        (parsed.settings.world.p as unknown as Record<string, unknown>)[key],
        val,
        `v104 key "${key}" drifted during v19 -> v20 migration`,
      );
      assert.deepEqual(
        (defaultParams as unknown as Record<string, unknown>)[key],
        val,
        `v104 baseline parameter "${key}" changed in v20 defaults`,
      );
    }

    const v20World = createDefaultWorldConfig();
    assert.equal(v20World.p.stroke, true);
    assert.equal(v20World.p.lewy, true);
    assert.equal(v20World.p.ftld, true);
    const worldValidation = validateWorldConfig(v20World);
    assert.equal(worldValidation.valid, true, JSON.stringify(worldValidation.issues));
    assert.equal(worldValidation.issues.length, 0);

    // Also accepts WorldConfig without explicit mortality block (as exported from HTML)
    const { mortality: _omitMortality, ...withoutMortality } = v20World;
    const noMortVal = validateWorldConfig(withoutMortality);
    assert.equal(noMortVal.valid, true);
  });

  it("validates configs/insights.json stays byte-identical to generated insights-data.ts", () => {
    const raw = JSON.parse(readFileSync(INSIGHTS_PATH, "utf8")) as InsightsDocument;
    assert.equal(raw.sourceVersion, "v104");
    assert.ok(raw.entries.length >= 11);
    assert.deepEqual(RAW_V104_INSIGHTS, raw);
    const actualSource = readFileSync(INSIGHTS_DATA_PATH, "utf8");
    const expectedSource = formatInsightsDataModule(raw);
    assert.equal(
      actualSource,
      expectedSource,
      "packages/core/src/insights-data.ts drifted from configs/insights.json. Run 'npm run sync:insights'.",
    );
    for (const entry of raw.entries) {
      assert.ok(entry.id.length > 0);
      assert.ok(entry.title.length > 0);
      assert.ok(entry.paragraphs.length > 0);
    }
  });

  it("catches out-of-range parameters, invalid probabilities, non-integers, unknown keys, and conflicts", () => {
    const badRange: WorldConfig = createDefaultWorldConfig();
    badRange.p.mort70 = 10;
    badRange.p.wmhSeed = 0;
    const r1 = validateWorldConfig(badRange);
    assert.equal(r1.valid, false);
    assert.ok(r1.issues.some((i) => i.path === "p.mort70" && i.code === "OUT_OF_RANGE"));
    assert.ok(r1.issues.some((i) => i.path === "p.wmhSeed" && i.code === "OUT_OF_RANGE"));

    const badProb: WorldConfig = createDefaultWorldConfig();
    badProb.p.e4Freq = 1.25;
    const r2 = validateWorldConfig(badProb);
    assert.equal(r2.valid, false);
    assert.ok(r2.issues.some((i) => i.path === "p.e4Freq" && i.code === "INVALID_PROBABILITY"));

    const badSum: WorldConfig = createDefaultWorldConfig();
    badSum.p.e4Freq = 0.95;
    const rSum = validateWorldConfig(badSum);
    assert.equal(rSum.valid, false);
    assert.ok(
      rSum.issues.some((i) => i.path === "p.e4Freq" && i.code === "APOE_FREQ_SUM_EXCEEDS_ONE"),
    );

    const badInt: WorldConfig = createDefaultWorldConfig();
    badInt.p.N = 1200.5;
    badInt.p.seed = 7.25;
    badInt.p.birthMin = 1930.5;
    const r3 = validateWorldConfig(badInt);
    assert.equal(r3.valid, false);
    assert.ok(r3.issues.some((i) => i.path === "p.N" && i.code === "NOT_INTEGER"));
    assert.ok(r3.issues.some((i) => i.path === "p.seed" && i.code === "NOT_INTEGER"));
    assert.ok(r3.issues.some((i) => i.path === "p.birthMin" && i.code === "NOT_INTEGER"));

    const badCross: WorldConfig = createDefaultWorldConfig();
    badCross.p.birthMin = 2010;
    badCross.p.birthMax = 1990;
    badCross.p.ad = true;
    badCross.p.adx = true;
    badCross.cohort.ch18.w[0] = 25;
    badCross.cohort.edu.m = [50, 50];
    const r4 = validateWorldConfig(badCross);
    assert.equal(r4.valid, false);
    assert.ok(r4.issues.some((i) => i.code === "BIRTH_RANGE_INVALID"));
    assert.ok(r4.issues.some((i) => i.code === "AD_CASCADES_MUTUALLY_EXCLUSIVE"));
    assert.ok(r4.issues.some((i) => i.path === "cohort.ch18.w[0]" && i.code === "OUT_OF_RANGE"));
    assert.ok(
      r4.issues.some((i) => i.path === "cohort.edu.m" && i.code === "INVALID_COHORT_LENGTH"),
    );

    const withUnknown = createDefaultWorldConfig() as unknown as {
      extraTop: boolean;
      p: Record<string, unknown>;
    };
    withUnknown.extraTop = true;
    withUnknown.p.unexpectedParam = 123;
    const r5 = validateWorldConfig(withUnknown);
    assert.equal(r5.valid, false);
    assert.ok(r5.issues.some((i) => i.path === "world.extraTop" && i.code === "UNKNOWN_KEY"));
    assert.ok(r5.issues.some((i) => i.path === "p.unexpectedParam" && i.code === "UNKNOWN_KEY"));
  });

  it("validates measurement and dropout configurations cleanly", () => {
    const ms = createDefaultMeasurementConfig();
    const mx = createDefaultDropoutConfig();
    assert.equal(validateMeasurementConfig(ms, mx).valid, true);

    ms.mem.val = 1.2;
    ms.ptau.p1 = 0.9;
    mx.drop = -5;
    const bad = validateMeasurementConfig(ms, mx);
    assert.equal(bad.valid, false);
    assert.ok(bad.issues.some((i) => i.path === "ms.mem.val" && i.code === "INVALID_PROBABILITY"));
    assert.ok(bad.issues.some((i) => i.path === "ms.ptau.p1" && i.code === "OUT_OF_RANGE"));
    assert.ok(bad.issues.some((i) => i.path === "mx.drop" && i.code === "OUT_OF_RANGE"));
  });

  it("round-trips configs/v104-baseline.json and preserves custom small N", () => {
    const baselineText = readFileSync(V104_BASELINE_PATH, "utf8");
    const first = parseSettingsJson(baselineText);
    const serialized = serializeSettingsJson(first.settings);
    const second = parseSettingsJson(serialized);

    assert.equal(second.validation.valid, true);
    assert.deepEqual(second.settings, first.settings);

    const custom = createDefaultSettings();
    custom.world.p.N = 500;
    const customParsed = parseSettingsJson(serializeSettingsJson(custom));
    assert.equal(customParsed.validation.valid, true);
    assert.equal(customParsed.settings.world.p.N, 500);
  });

  it("migrates legacy v14 and v18 settings documents identically to v104 keepRead", () => {
    // Legacy v18 file leaving e4HR/tauHipp/hipLoss at pre-v19 defaults vs custom overrides
    const legacy = {
      app: "AgingBrain Simulator",
      kind: "settings",
      v: 17,
      world: {
        p: {
          seed: 42,
          N: 60000,
          ad: true,
          adx: true,
          e4HR: 2.8,
          tauHipp: 2.2,
          hipLoss: 0.05,
          hipShare: 0.64,
        },
        cohort: {
          smoking: [
            25, 30, 34, 38, 42, 44, 45, 43, 42, 39, 37, 33, 29, 26, 25, 23, 21, 19, 15, 12, 10,
          ],
        },
      },
      measure: {
        ms: {
          ptau: { err: 0.03 },
        },
      },
    };
    const migrated = migrateSettings(legacy);
    assert.equal(migrated.sourceVersion, 17);
    assert.equal(migrated.settings.v, SETTINGS_SCHEMA_VERSION);
    assert.equal(migrated.settings.world.p.stroke, false);
    assert.equal(migrated.settings.world.p.lewy, false);
    assert.equal(migrated.settings.world.p.ftld, false);
    assert.equal(migrated.settings.world.p.ad, true);
    assert.equal(migrated.settings.world.p.adx, false);
    assert.equal(migrated.settings.world.p.e44HR, 8.93);
    assert.equal(migrated.settings.world.p.e4HR, 3.76);
    assert.equal(migrated.settings.world.p.tauHipp, 3.1);
    assert.equal(migrated.settings.world.p.hipLoss, 0.35);
    assert.equal(migrated.settings.world.p.hipShare, 0.68);
    assert.equal(migrated.settings.measure.ms.ptau.err, 15);
    // Old single smoking curve matching COH_OLD upgrades to sex-specific default curves
    assert.notEqual(
      migrated.settings.world.cohort.smoking.w[0],
      migrated.settings.world.cohort.smoking.m[0],
    );
    assert.equal(validateWorldConfig(migrated.settings.world).valid, true);

    // Custom pTau217 pg/mL error converts proportionally relative to 0.28 pg/mL A-T- mean
    const customLegacy = {
      kind: "settings",
      v: 17,
      world: { p: { e4HR: 3.1 }, cohort: {} },
      measure: { ms: { ptau: { err: 0.056 } } },
    };
    const m2 = migrateSettings(customLegacy);
    assert.equal(m2.settings.measure.ms.ptau.err, 20);
    assert.equal(m2.settings.world.p.e4HR, 3.1);
    assert.equal(m2.settings.world.p.e44HR, 3.1 * 3.1);

    assert.throws(
      () => parseSettingsJson(JSON.stringify({ kind: "other" })),
      /Invalid BCAS settings/,
    );

    // Extensible SettingsDocument.stages bucket round-trips cleanly and omits when empty
    const extSettings = createDefaultSettings();
    assert.equal(extSettings.stages, undefined);
    extSettings.stages = {
      biomarker_timelines: { sampleSize: 30, windowYears: 20, minContributing: 5 },
    };
    const serializedExt = serializeSettingsJson(extSettings);
    const parsedExt = parseSettingsJson(serializedExt);
    assert.equal(parsedExt.validation.valid, true);
    assert.deepEqual(parsedExt.settings.stages, {
      biomarker_timelines: { sampleSize: 30, windowYears: 20, minContributing: 5 },
    });
  });
});
