import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  allocateNextCorePatchId,
  allocateNextCorePatchIdentity,
  applySettingsPatch,
  compareSemver,
  createBcasPatch,
  createBuiltinCorePatches,
  detectPatchCycles,
  diffPatches,
  diffSettingsToPatch,
  isValidPatchId,
  PatchAmbiguityError,
  PatchCycleError,
  PatchResolutionError,
  parsePatchId,
  patchIdToFilename,
  patchToRegistryEntry,
  resolvePatchRef,
  resolvePatchStack,
  sha256HexUtf8,
  shortDigest,
  validatePatch,
  validatePatchRegistry,
} from "./patches.ts";
import { createDefaultSettings } from "./schema.ts";

describe("@bcas/core federated patch identity, SHA-256 digests, and lab-extension composition", () => {
  it("computes FIPS 180-4 SHA-256 and parses/validates federated <field>.<namespace>/<name>@<semver> IDs", () => {
    assert.equal(
      sha256HexUtf8("abc"),
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    assert.equal(
      sha256HexUtf8(""),
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );

    const parsed = parsePatchId("neuro.buckner/synuclein@1.2.0#a3f9c21e");
    assert.ok(parsed);
    assert.equal(parsed.field, "neuro");
    assert.equal(parsed.namespace, "buckner");
    assert.equal(parsed.name, "synuclein");
    assert.equal(parsed.version, "1.2.0");
    assert.equal(parsed.packageKey, "neuro.buckner/synuclein");
    assert.equal(parsed.canonicalId, "neuro.buckner/synuclein@1.2.0");
    assert.equal(parsed.digestPin, "a3f9c21e");

    assert.equal(isValidPatchId("epi.harvard-chan/air-pollution@0.2.0-rc.1"), true);
    assert.equal(isValidPatchId("lab:synuclein"), false); // legacy un-namespaced rejected
    assert.equal(isValidPatchId("synuclein"), false);
    assert.equal(
      patchIdToFilename("neuro.buckner/synuclein@1.0.0"),
      "neuro/buckner/synuclein@1.0.0.patch.json",
    );

    assert.equal(compareSemver("1.0.0-alpha.1", "1.0.0"), -1);
    assert.equal(compareSemver("1.2.0", "1.10.0"), -1);
    assert.equal(compareSemver("105.0.0", "104.0.0"), 1);
  });

  it("validates built-in bcas.core/world@104.0.0 -> 105.0.0 lineage, aliases, and next-version allocation", () => {
    const { patches, registry } = createBuiltinCorePatches();
    assert.equal(patches.length, 2);
    for (const patch of patches) {
      const val = validatePatch(patch);
      assert.equal(val.valid, true, JSON.stringify(val.issues));
    }
    assert.equal(validatePatchRegistry(registry).valid, true);

    const patchMap = new Map(patches.map((p) => [p.id, p]));
    const root = createDefaultSettings();

    // Alias resolution (`v104`, `v105`) maps cleanly to canonical IDs
    const r104 = resolvePatchRef("v104", registry, patchMap);
    assert.equal(r104.canonicalId, "bcas.core/world@104.0.0");
    assert.equal(r104.matchedBy, "alias");

    const r105 = resolvePatchRef("v105", registry, patchMap);
    assert.equal(r105.canonicalId, "bcas.core/world@105.0.0");

    // Digest-pinned lookup verifies integrity & rejects mismatched pins
    const pin = shortDigest(r105.patch.contentDigest);
    const rPinned = resolvePatchRef(`bcas.core/world@105.0.0#${pin}`, registry, patchMap);
    assert.equal(rPinned.matchedBy, "digest_pin");
    assert.throws(
      () => resolvePatchRef("bcas.core/world@105.0.0#deadbeef", registry, patchMap),
      /Digest mismatch/,
    );

    const v104Res = resolvePatchStack(root, patchMap, "bcas.core/world@104.0.0");
    assert.equal(v104Res.settings.world.p.stroke, false);
    const v105Res = resolvePatchStack(root, patchMap, "bcas.core/world@105.0.0");
    assert.equal(v105Res.settings.world.p.stroke, true);

    const diff = diffPatches("bcas.core/world@104.0.0", "bcas.core/world@105.0.0", patchMap, root);
    assert.equal(diff.totalChanges, 3);

    const nextCore = allocateNextCorePatchIdentity([
      "bcas.core/world@104.0.0",
      "bcas.core/world@105.0.0",
      "neuro.buckner/synuclein@1.0.0",
    ]);
    assert.equal(nextCore.id, "bcas.core/world@106.0.0");
    assert.equal(nextCore.alias, "v106");
    assert.equal(
      allocateNextCorePatchId(["bcas.core/world@104.0.0", "bcas.core/world@105.0.0"]),
      "bcas.core/world@106.0.0",
    );
  });

  it("allows multiple labs & fields to use the same mechanism name without collision, rejects ambiguity, and protects reserved bcas field", () => {
    const { patches, registry } = createBuiltinCorePatches();
    const base = createDefaultSettings();

    // Lab patch squatting on reserved `bcas` field fails validation
    const badReserved = createBcasPatch({
      identity: { field: "bcas", namespace: "rogue", name: "synuclein", version: "1.0.0" },
      patchKind: "lab",
      status: "experimental",
      basePatchId: "bcas.core/world@105.0.0",
      title: "Rogue Core Squat",
      description: "",
      createdAt: "2026-12-05T00:00:00.000Z",
      settingsPatch: {},
    });
    const badVal = validatePatch(badReserved);
    assert.equal(badVal.valid, false);
    assert.ok(badVal.issues.some((i) => i.code === "RESERVED_CORE_FIELD"));

    // Three different groups across two fields all name their patch `synuclein`!
    const buckner10 = createBcasPatch({
      identity: { field: "neuro", namespace: "buckner", name: "synuclein", version: "1.0.0" },
      patchKind: "lab",
      status: "experimental",
      basePatchId: "bcas.core/world@105.0.0",
      title: "Buckner Synuclein v1",
      description: "Harvard Buckner Lab synuclein model",
      createdAt: "2026-12-05T01:00:00.000Z",
      settingsPatch: { world: { p: { e4HR: 4.0, stroke75: 7.0 } } },
    });
    const buckner11 = createBcasPatch({
      identity: { field: "neuro", namespace: "buckner", name: "synuclein", version: "1.1.0" },
      patchKind: "lab",
      status: "experimental",
      basePatchId: "bcas.core/world@105.0.0",
      title: "Buckner Synuclein v1.1",
      description: "Updated Buckner synuclein",
      createdAt: "2026-12-05T02:00:00.000Z",
      settingsPatch: { world: { p: { e4HR: 4.1, stroke75: 7.0 } } },
    });
    const lcbc10 = createBcasPatch({
      identity: { field: "neuro", namespace: "lcbc", name: "synuclein", version: "1.0.0" },
      patchKind: "lab",
      status: "experimental",
      basePatchId: "bcas.core/world@105.0.0",
      title: "LCBC Oslo Synuclein",
      description: "Oslo LCBC synuclein model",
      createdAt: "2026-12-05T03:00:00.000Z",
      settingsPatch: { world: { p: { e4HR: 4.3 } } },
    });
    const epi10 = createBcasPatch({
      identity: { field: "epi", namespace: "hsph", name: "synuclein", version: "1.0.0" },
      patchKind: "lab",
      status: "experimental",
      basePatchId: "bcas.core/world@105.0.0",
      title: "HSPH Epi Synuclein",
      description: "Population epidemiology synuclein exposures",
      createdAt: "2026-12-05T04:00:00.000Z",
      settingsPatch: { world: { p: { lewy80: 5.0 } } },
    });

    // All three groups have distinct canonical IDs, file paths, and SHA-256 digests
    const allPatches = [...patches, buckner10, buckner11, lcbc10, epi10];
    const patchMap = new Map(allPatches.map((p) => [p.id, p]));
    const extReg = {
      ...registry,
      attachedLabs: [buckner11.id, lcbc10.id, epi10.id],
      patches: allPatches.map((p) => patchToRegistryEntry(p)),
    };
    assert.equal(validatePatchRegistry(extReg).valid, true);

    // Unversioned package shorthand resolves to latest SemVer (`1.1.0`)
    const latestBuckner = resolvePatchRef("neuro.buckner/synuclein", extReg, patchMap);
    assert.equal(latestBuckner.canonicalId, "neuro.buckner/synuclein@1.1.0");
    assert.equal(latestBuckner.matchedBy, "latest_package");

    // Ambiguous bare name `"synuclein"` throws PatchAmbiguityError listing all candidates
    assert.throws(
      () => resolvePatchRef("synuclein", extReg, patchMap),
      (err: unknown) => {
        assert.ok(err instanceof PatchAmbiguityError);
        assert.ok(err.candidates.includes("neuro.buckner/synuclein@1.1.0"));
        assert.ok(err.candidates.includes("neuro.lcbc/synuclein@1.0.0"));
        assert.ok(err.candidates.includes("epi.hsph/synuclein@1.0.0"));
        return true;
      },
    );

    // Composing all three labs simultaneously works and reports exact parameter conflict (`e4HR`)
    const resolved = resolvePatchStack(base, patchMap, "bcas.core/world@105.0.0", [
      buckner11.id,
      lcbc10.id,
      epi10.id,
    ]);
    assert.equal(resolved.settings.world.p.stroke75, 7.0);
    assert.equal(resolved.settings.world.p.e4HR, 4.3);
    assert.equal(resolved.settings.world.p.lewy80, 5.0);
    assert.equal(resolved.conflicts.length, 1);
    assert.equal(resolved.conflicts[0]?.previousPatchId, "neuro.buckner/synuclein@1.1.0");
    assert.equal(resolved.conflicts[0]?.overridingPatchId, "neuro.lcbc/synuclein@1.0.0");

    // Round-trip settings diff/apply + ad/adx exclusivity
    const mod = createDefaultSettings();
    mod.world.p.ad = false;
    mod.world.p.adx = true;
    const pDiff = diffSettingsToPatch(base, mod);
    const reapplied = applySettingsPatch(base, pDiff);
    assert.equal(reapplied.world.p.adx, true);
    assert.equal(reapplied.world.p.ad, false);
  });

  it("detects patch lineage cycles and rejects attaching duplicate versions of the same lab package", () => {
    const pA = createBcasPatch({
      identity: { field: "bcas", namespace: "core", name: "world", version: "200.0.0" },
      patchKind: "core",
      status: "experimental",
      basePatchId: "bcas.core/world@201.0.0",
      title: "Cycle A",
      description: "",
      createdAt: "2026-12-05T00:00:00.000Z",
      settingsPatch: {},
    });
    const pB = createBcasPatch({
      identity: { field: "bcas", namespace: "core", name: "world", version: "201.0.0" },
      patchKind: "core",
      status: "experimental",
      basePatchId: "bcas.core/world@200.0.0",
      title: "Cycle B",
      description: "",
      createdAt: "2026-12-05T00:00:00.000Z",
      settingsPatch: {},
    });
    const cycMap = new Map([
      [pA.id, pA],
      [pB.id, pB],
    ]);
    assert.equal(detectPatchCycles(cycMap).hasCycle, true);
    assert.throws(() => resolvePatchStack(createDefaultSettings(), cycMap, pA.id), PatchCycleError);

    // Non-lab patch cannot be attached
    const { patches } = createBuiltinCorePatches();
    const map = new Map(patches.map((p) => [p.id, p]));
    assert.throws(
      () =>
        resolvePatchStack(createDefaultSettings(), map, "bcas.core/world@105.0.0", [
          "bcas.core/world@104.0.0",
        ]),
      PatchResolutionError,
    );
  });
});
