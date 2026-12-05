import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  allocateNextCorePatchId,
  applySettingsPatch,
  type BcasPatch,
  createBuiltinCorePatches,
  detectPatchCycles,
  diffPatches,
  diffSettingsToPatch,
  isValidPatchId,
  PATCH_FORMAT_VERSION,
  PatchCycleError,
  PatchResolutionError,
  patchToRegistryEntry,
  resolvePatchStack,
  validatePatch,
  validatePatchRegistry,
} from "./patches.ts";
import { createDefaultSettings, SETTINGS_SCHEMA_VERSION } from "./schema.ts";

describe("@bcas/core declarative patch & lab-extension system", () => {
  it("validates built-in v104 -> v105 lineage, resolution, diffing, and next version allocation", () => {
    const { patches, registry } = createBuiltinCorePatches();
    assert.equal(patches.length, 2);
    for (const patch of patches) {
      const val = validatePatch(patch);
      assert.equal(val.valid, true, JSON.stringify(val.issues));
    }
    const regVal = validatePatchRegistry(registry);
    assert.equal(regVal.valid, true, JSON.stringify(regVal.issues));

    const patchMap = new Map(patches.map((p) => [p.id, p]));
    const root = createDefaultSettings();

    const v104Res = resolvePatchStack(root, patchMap, "v104");
    assert.deepEqual(v104Res.lineage, ["v104"]);
    assert.equal(v104Res.settings.world.p.stroke, false);
    assert.equal(v104Res.settings.world.p.lewy, false);
    assert.equal(v104Res.settings.world.p.ftld, false);
    assert.equal(v104Res.validation.valid, true);

    const v105Res = resolvePatchStack(root, patchMap, "v105");
    assert.deepEqual(v105Res.lineage, ["v104", "v105"]);
    assert.equal(v105Res.settings.world.p.stroke, true);
    assert.equal(v105Res.settings.world.p.lewy, true);
    assert.equal(v105Res.settings.world.p.ftld, true);
    assert.equal(v105Res.validation.valid, true);

    const diff = diffPatches("v104", "v105", patchMap, root);
    assert.equal(diff.totalChanges, 3);
    assert.deepEqual(
      diff.paramChanges.map((c) => c.path),
      ["world.p.ftld", "world.p.lewy", "world.p.stroke"],
    );

    assert.equal(allocateNextCorePatchId(["v104", "v105"]), "v106");
    assert.equal(allocateNextCorePatchId(["v104", "v105", "lab:synuclein", "v109"]), "v110");
    assert.equal(isValidPatchId("lab:buckner-synuclein@1"), true);
    assert.equal(isValidPatchId("../evil"), false);
  });

  it("round-trips settings patches, preserves ad/adx exclusivity, and composes attached lab patches with conflict detection", () => {
    const base = createDefaultSettings();
    const modified = createDefaultSettings();
    modified.world.p.e4HR = 4.2;
    modified.world.p.ad = false;
    modified.world.p.adx = true;
    modified.world.ext = { synuclein: { enabled: true, rate: 0.25 } };
    modified.enroll.rec = "clinic";

    const extracted = diffSettingsToPatch(base, modified);
    const reapplied = applySettingsPatch(base, extracted);
    assert.equal(reapplied.world.p.e4HR, 4.2);
    assert.equal(reapplied.world.p.ad, false);
    assert.equal(reapplied.world.p.adx, true);
    assert.equal(reapplied.world.ext?.synuclein?.rate, 0.25);
    assert.equal(reapplied.enroll.rec, "clinic");

    // Automatic ad/adx mutual exclusion when patching adx=true alone
    const adxOnly = applySettingsPatch(base, { world: { p: { adx: true } } });
    assert.equal(adxOnly.world.p.adx, true);
    assert.equal(adxOnly.world.p.ad, false);

    // Attach two lab patches on top of v105 with one overlapping param (`e4HR`) and plugin layers
    const { patches, registry } = createBuiltinCorePatches();
    const labA: BcasPatch = {
      kind: "bcas-patch",
      formatVersion: PATCH_FORMAT_VERSION,
      id: "lab:vascular-a",
      patchKind: "lab",
      status: "experimental",
      basePatchId: "v105",
      title: "Lab Vascular A",
      description: "Lab vascular risk extension",
      createdAt: "2026-12-05T01:00:00.000Z",
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      settingsPatch: {
        world: { p: { e4HR: 4.0, stroke75: 7.0 } },
      },
      plugins: {
        workspaceDir: "/labs/vascular-a",
        chains: ["chains/vascular-a.ts"],
        stages: [],
        checks: [],
        pluginHashes: { "chains/vascular-a.ts": "abc123" },
      },
    };
    const labB: BcasPatch = {
      kind: "bcas-patch",
      formatVersion: PATCH_FORMAT_VERSION,
      id: "lab:apoe-b",
      patchKind: "lab",
      status: "experimental",
      basePatchId: "v105",
      title: "Lab APOE B",
      description: "Overrides e4HR to test conflict reporting",
      createdAt: "2026-12-05T02:00:00.000Z",
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      settingsPatch: {
        world: { p: { e4HR: 4.5 } },
      },
      plugins: {
        workspaceDir: "/labs/apoe-b",
        chains: [],
        stages: ["stages/biomarkers.ts"],
        checks: [],
        pluginHashes: { "stages/biomarkers.ts": "def456" },
      },
    };

    const patchMap = new Map([...patches, labA, labB].map((p) => [p.id, p]));
    const resolved = resolvePatchStack(base, patchMap, "v105", [labA.id, labB.id]);

    assert.deepEqual(resolved.appliedOrder, ["v104", "v105", "lab:vascular-a", "lab:apoe-b"]);
    assert.equal(resolved.settings.world.p.stroke75, 7.0);
    assert.equal(resolved.settings.world.p.e4HR, 4.5);
    assert.equal(resolved.attachedPlugins.length, 2);
    assert.equal(resolved.conflicts.length, 1);
    assert.equal(resolved.conflicts[0]?.keyPath, "world.p.e4HR");
    assert.equal(resolved.conflicts[0]?.previousPatchId, "lab:vascular-a");
    assert.equal(resolved.conflicts[0]?.overridingPatchId, "lab:apoe-b");

    // Registry validation accepts attached lab patches
    const extendedReg = {
      ...registry,
      attachedLabs: [labA.id, labB.id],
      patches: [...registry.patches, patchToRegistryEntry(labA), patchToRegistryEntry(labB)],
    };
    assert.equal(validatePatchRegistry(extendedReg).valid, true);
  });

  it("detects patch lineage cycles, missing bases, and invalid attach targets", () => {
    const pA: BcasPatch = {
      kind: "bcas-patch",
      formatVersion: PATCH_FORMAT_VERSION,
      id: "v200",
      patchKind: "core",
      status: "experimental",
      basePatchId: "v201",
      title: "Cycle A",
      description: "",
      createdAt: "2026-12-05T00:00:00.000Z",
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      settingsPatch: {},
    };
    const pB: BcasPatch = {
      ...pA,
      id: "v201",
      basePatchId: "v200",
      title: "Cycle B",
    };

    const cycMap = new Map([
      [pA.id, pA],
      [pB.id, pB],
    ]);
    const report = detectPatchCycles(cycMap);
    assert.equal(report.hasCycle, true);
    assert.throws(
      () => resolvePatchStack(createDefaultSettings(), cycMap, "v200"),
      PatchCycleError,
    );

    // Attaching a non-lab patch is rejected
    const { patches } = createBuiltinCorePatches();
    const map = new Map(patches.map((p) => [p.id, p]));
    assert.throws(
      () => resolvePatchStack(createDefaultSettings(), map, "v105", ["v104"]),
      PatchResolutionError,
    );
    assert.throws(
      () => resolvePatchStack(createDefaultSettings(), map, "v999"),
      PatchResolutionError,
    );
  });
});
