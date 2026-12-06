import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { PatchAmbiguityError, shortDigest } from "@bcas/core";
import { loadValidatedSettings } from "./config.ts";
import {
  runPatchAttachCommand,
  runPatchCreateCommand,
  runPatchDetachCommand,
  runPatchDiffCommand,
  runPatchInspectCommand,
  runPatchListCommand,
  runPatchRemoveCommand,
  runPatchRevertCommand,
  runPatchStatusCommand,
  runPatchUseCommand,
} from "./patch.ts";
import { loadWorkspace, runInitWorkspace } from "./workspace.ts";

const REPO_ROOT = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const CLI_ENTRY = resolve(REPO_ROOT, "packages/cli/src/cli.ts");

function runBcasWithPatchDir(args: readonly string[], patchDir: string) {
  return spawnSync(process.execPath, [CLI_ENTRY, ...args], {
    cwd: REPO_ROOT,
    encoding: "utf8",
    env: {
      ...process.env,
      BCAS_PATCH_DIR: patchDir,
      BCAS_NO_OPEN: "1",
    },
  });
}

describe("@bcas/cli federated patch versioning, stable rollback, and cross-lab/inter-field extensions", () => {
  const tempDirs: string[] = [];
  const makeTmp = (prefix: string): string => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  after(() => {
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("supports federated core patches (v104/v105/v106 aliases), #digest pins, protection guardrails, and stable rollback", async () => {
    const patchDir = makeTmp("bcas-patch-core-");

    // 1. Default registry auto-initializes with bcas.core/world@104.0.0 (v104) -> @105.0.0 (v105)
    const status0 = runPatchStatusCommand({ registryDir: patchDir });
    assert.equal(status0.exitCode, 0);
    assert.equal(status0.data.activePatchId, "bcas.core/world@105.0.0");
    assert.equal(status0.data.stablePatchId, "bcas.core/world@105.0.0");
    assert.deepEqual(status0.data.lineage, ["bcas.core/world@104.0.0", "bcas.core/world@105.0.0"]);
    assert.ok(existsSync(join(patchDir, "bcas", "core", "world@104.0.0.patch.json")));
    assert.ok(existsSync(join(patchDir, "bcas", "core", "world@105.0.0.patch.json")));

    const list0 = runPatchListCommand({ registryDir: patchDir });
    assert.deepEqual(
      list0.data.patches.map((p) => p.id),
      ["bcas.core/world@104.0.0", "bcas.core/world@105.0.0"],
    );

    // Ergonomic alias resolution for diff & inspect + SHA-256 #digest pin verification
    const diff0 = runPatchDiffCommand("v104", "v105", { registryDir: patchDir });
    assert.equal(diff0.data.diff.totalChanges, 3);

    const insp105 = runPatchInspectCommand("v105", { registryDir: patchDir });
    assert.equal(insp105.data.matchedBy, "alias");
    const pin105 = `${insp105.data.patch.id}#${shortDigest(insp105.data.patch.contentDigest)}`;
    const inspPin = runPatchInspectCommand(pin105, { registryDir: patchDir });
    assert.equal(inspPin.data.matchedBy, "digest_pin");
    assert.equal(inspPin.data.patch.id, "bcas.core/world@105.0.0");
    assert.throws(
      () => runPatchInspectCommand("bcas.core/world@105.0.0#deadbeef", { registryDir: patchDir }),
      /Digest mismatch/,
    );

    // 2. Rejects marking an unverified patch as stable without --allow-unverified
    await assert.rejects(
      () =>
        runPatchCreateCommand({
          sets: ["e4HR=4.1"],
          title: "Stronger APOE4",
          stable: true,
          registryDir: patchDir,
        }),
      /Cannot mark patch "bcas\.core\/world@106\.0\.0" as stable/,
    );

    // 3. Create sequential core patch bcas.core/world@106.0.0 (alias v106) and activate it
    const created = await runPatchCreateCommand({
      sets: ["e4HR=4.1"],
      title: "Stronger APOE4 test iteration",
      use: true,
      registryDir: patchDir,
    });
    assert.equal(created.exitCode, 0);
    assert.equal(created.data.patch.id, "bcas.core/world@106.0.0");
    assert.deepEqual(created.data.patch.aliases, ["v106"]);
    assert.equal(created.data.patch.status, "experimental");
    assert.equal(created.data.patch.basePatchId, "bcas.core/world@105.0.0");

    // Global settings loader automatically resolves bcas.core/world@106.0.0
    const loadedV106 = loadValidatedSettings(undefined, { patchRegistryDir: patchDir });
    assert.equal(loadedV106.configPath, "<patch:bcas.core/world@106.0.0>");
    assert.equal(loadedV106.settings.world.p.e4HR, 4.1);

    // Cannot delete active patch (even via alias) or protected built-in v104
    assert.throws(
      () => runPatchRemoveCommand("v106", { registryDir: patchDir }),
      /Cannot remove active patch/,
    );
    assert.throws(
      () => runPatchRemoveCommand("v104", { registryDir: patchDir }),
      /protected built-in stable patch/,
    );

    // 4. Revert back to stable (v105), and also verify explicit revert to stable v104 via alias
    const revStable = runPatchRevertCommand({ registryDir: patchDir });
    assert.equal(revStable.exitCode, 0);
    assert.equal(revStable.data.activePatchId, "bcas.core/world@105.0.0");
    const loadedV105 = loadValidatedSettings(undefined, { patchRegistryDir: patchDir });
    assert.equal(loadedV105.settings.world.p.e4HR, 3.76);
    assert.equal(loadedV105.settings.world.p.stroke, true);

    const revV104 = runPatchRevertCommand({ targetId: "v104", registryDir: patchDir });
    assert.equal(revV104.data.activePatchId, "bcas.core/world@104.0.0");
    const loadedV104 = loadValidatedSettings(undefined, { patchRegistryDir: patchDir });
    assert.equal(loadedV104.settings.world.p.stroke, false);
    assert.equal(loadedV104.settings.world.p.lewy, false);
    assert.equal(loadedV104.settings.world.p.ftld, false);

    // Switch back to v105 and delete experimental v106 cleanly via alias
    runPatchUseCommand("v105", { registryDir: patchDir });
    const removed = runPatchRemoveCommand("v106", { registryDir: patchDir });
    assert.equal(removed.data.removedId, "bcas.core/world@106.0.0");
    assert.equal(existsSync(removed.data.removedPatchFile), false);
    assert.throws(() => runPatchInspectCommand("v106", { registryDir: patchDir }), /not found/);
  });

  it("enables collision-free multi-lab & inter-field coexistence, SemVer upgrades, ambiguity rejection, and full lifecycle", async () => {
    const patchDir = makeTmp("bcas-patch-federated-");
    const bucknerDir = makeTmp("bcas-lab-buckner-");
    const lcbcDir = makeTmp("bcas-lab-lcbc-");
    const hsphDir = makeTmp("bcas-lab-hsph-");
    const unnamespacedDir = makeTmp("bcas-lab-bare-");
    const pluginCollisionDir = makeTmp("bcas-lab-plugin-collision-");

    // Same mechanism name ("synuclein") across TWO neuroscience labs AND an epidemiology lab!
    runInitWorkspace({
      dir: bucknerDir,
      name: "synuclein",
      field: "neuro",
      namespace: "buckner",
      author: "Buckner Lab",
    });
    runInitWorkspace({
      dir: lcbcDir,
      name: "synuclein",
      field: "neuro",
      namespace: "lcbc",
      author: "LCBC Oslo",
    });
    runInitWorkspace({
      dir: hsphDir,
      name: "synuclein",
      field: "epi",
      namespace: "hsph",
      author: "Harvard SPH",
    });
    runInitWorkspace({ dir: unnamespacedDir, name: "synuclein" });
    runInitWorkspace({
      dir: pluginCollisionDir,
      name: "synuclein-dup",
      field: "neuro",
      namespace: "otherlab",
    });

    const chainSource = `
      export const bucknerSynucleinChain = {
        id: "neuro_buckner_synuclein",
        label: "Buckner Lab Synuclein Extension",
        version: 1,
        dependsOn: ["aging"],
        isCustom: true,
        paramsSchema: [
          {
            key: "enabled",
            label: "Enabled",
            type: "boolean",
            group: "neuro_buckner_synuclein",
            default: true,
            basis: "exploratory",
            unit: "flag",
            description: "Toggle test chain"
          }
        ],
        validate() { return []; },
        describeEquations() { return ["Buckner Lab Synuclein Extension active."]; }
      };
    `;
    writeFileSync(join(bucknerDir, "chains", "synuclein.ts"), chainSource, "utf8");
    writeFileSync(join(pluginCollisionDir, "chains", "synuclein-dup.ts"), chainSource, "utf8");

    // 1. Rejects attaching an un-namespaced workspace without --field/--namespace or --id
    await assert.rejects(
      () => runPatchAttachCommand({ target: unnamespacedDir, registryDir: patchDir }),
      /require a federated research field and lab namespace/,
    );

    // Rejects reserved `bcas` field for lab patches
    await assert.rejects(
      () =>
        runPatchAttachCommand({
          target: unnamespacedDir,
          field: "bcas",
          namespace: "rogue",
          registryDir: patchDir,
        }),
      /reserved for core BCAS patches/,
    );

    // 2. Attach Buckner Lab v1.0.0 (identity auto-read from bcas.config.json!)
    const attachBuckner1 = await runPatchAttachCommand({
      target: bucknerDir,
      sets: ["e4HR=4.2"],
      registryDir: patchDir,
    });
    assert.equal(attachBuckner1.exitCode, 0);
    assert.equal(attachBuckner1.data.patch.id, "neuro.buckner/synuclein@1.0.0");
    assert.equal(attachBuckner1.data.patch.identity.field, "neuro");
    assert.equal(attachBuckner1.data.patch.identity.namespace, "buckner");
    assert.equal(attachBuckner1.data.patch.identity.name, "synuclein");
    assert.equal(attachBuckner1.data.patch.identity.version, "1.0.0");
    assert.ok(existsSync(join(patchDir, "neuro", "buckner", "synuclein@1.0.0.patch.json")));

    // Verify attached lab takes effect globally in loadWorkspace(), loadValidatedSettings(), and CLI `equations`
    const globalWs = await loadWorkspace(undefined, { patchRegistryDir: patchDir });
    assert.ok(globalWs.customChainIds.includes("neuro_buckner_synuclein"));
    assert.deepEqual(globalWs.attachedLabIds, ["neuro.buckner/synuclein@1.0.0"]);

    const globalSettings = loadValidatedSettings(undefined, { patchRegistryDir: patchDir });
    assert.equal(globalSettings.settings.world.p.e4HR, 4.2);

    const cliEq = runBcasWithPatchDir(["equations", "--json"], patchDir);
    assert.equal(cliEq.status, 0, cliEq.stderr);
    const eqJson = JSON.parse(cliEq.stdout) as { text: string; configPath: string };
    assert.match(eqJson.configPath, /neuro\.buckner\/synuclein@1\.0\.0/);
    assert.match(eqJson.text, /Buckner Lab Synuclein Extension active/);

    // 3. Attaching a different lab with a colliding runtime plugin ID is still rejected atomically
    await assert.rejects(
      () => runPatchAttachCommand({ target: pluginCollisionDir, registryDir: patchDir }),
      /collides with an already-attached lab/,
    );

    // 4. Attach LCBC Lab (`neuro.lcbc/synuclein@1.0.0`) and HSPH (`epi.hsph/synuclein@1.0.0`) side-by-side!
    const attachLcbc = await runPatchAttachCommand({
      target: lcbcDir,
      sets: ["e4HR=4.5"],
      registryDir: patchDir,
    });
    assert.equal(attachLcbc.data.patch.id, "neuro.lcbc/synuclein@1.0.0");
    assert.equal(attachLcbc.data.conflicts.length, 1);
    assert.equal(attachLcbc.data.conflicts[0]?.keyPath, "world.p.e4HR");
    assert.equal(attachLcbc.data.conflicts[0]?.previousPatchId, "neuro.buckner/synuclein@1.0.0");
    assert.equal(attachLcbc.data.conflicts[0]?.overridingPatchId, "neuro.lcbc/synuclein@1.0.0");

    const attachHsph = await runPatchAttachCommand({
      target: hsphDir,
      sets: ["mort70=1.15"],
      registryDir: patchDir,
    });
    assert.equal(attachHsph.data.patch.id, "epi.hsph/synuclein@1.0.0");
    assert.deepEqual(attachHsph.data.attachedLabs, [
      "neuro.buckner/synuclein@1.0.0",
      "neuro.lcbc/synuclein@1.0.0",
      "epi.hsph/synuclein@1.0.0",
    ]);

    // 5. Bare ambiguous ref "synuclein" fails loudly with PatchAmbiguityError listing all 3 labs!
    assert.throws(
      () => runPatchInspectCommand("synuclein", { registryDir: patchDir }),
      (err: unknown) =>
        err instanceof PatchAmbiguityError &&
        err.candidates.includes("neuro.buckner/synuclein@1.0.0") &&
        err.candidates.includes("neuro.lcbc/synuclein@1.0.0") &&
        err.candidates.includes("epi.hsph/synuclein@1.0.0"),
    );

    // 6. Upgrade `neuro.buckner/synuclein@1.0.0` -> `@1.1.0`: replaces the attached slot cleanly (no self-collision!)
    const upgradeBuckner = await runPatchAttachCommand({
      target: bucknerDir,
      version: "1.1.0",
      sets: ["e4HR=4.3"],
      registryDir: patchDir,
    });
    assert.equal(upgradeBuckner.data.patch.id, "neuro.buckner/synuclein@1.1.0");
    assert.equal(upgradeBuckner.data.upgradedFromId, "neuro.buckner/synuclein@1.0.0");
    assert.deepEqual(upgradeBuckner.data.attachedLabs, [
      "neuro.buckner/synuclein@1.1.0",
      "neuro.lcbc/synuclein@1.0.0",
      "epi.hsph/synuclein@1.0.0",
    ]);

    // Package shorthand `neuro.buckner/synuclein` resolves to highest SemVer (1.1.0)
    const latestBuckner = runPatchInspectCommand("neuro.buckner/synuclein", {
      registryDir: patchDir,
    });
    assert.equal(latestBuckner.data.matchedBy, "latest_package");
    assert.equal(latestBuckner.data.patch.id, "neuro.buckner/synuclein@1.1.0");

    // 7. Detach Buckner v1.1.0 and re-attach by package shorthand via CLI subprocess
    const detachBuckner = runPatchDetachCommand("neuro.buckner/synuclein@1.1.0", {
      registryDir: patchDir,
    });
    assert.equal(detachBuckner.data.wasAttached, true);
    assert.deepEqual(detachBuckner.data.attachedLabs, [
      "neuro.lcbc/synuclein@1.0.0",
      "epi.hsph/synuclein@1.0.0",
    ]);
    const wsAfterDetach = await loadWorkspace(undefined, { patchRegistryDir: patchDir });
    assert.equal(wsAfterDetach.customChainIds.includes("neuro_buckner_synuclein"), false);

    const cliReattach = runBcasWithPatchDir(
      ["patch", "attach", "neuro.buckner/synuclein", "--json"],
      patchDir,
    );
    assert.equal(cliReattach.status, 0, cliReattach.stderr);
    const reattachOut = JSON.parse(cliReattach.stdout) as { attachedLabs: string[] };
    assert.deepEqual(reattachOut.attachedLabs, [
      "neuro.lcbc/synuclein@1.0.0",
      "epi.hsph/synuclein@1.0.0",
      "neuro.buckner/synuclein@1.1.0",
    ]);

    // 8. Revert with --detach-labs cleanly returns to stable v105 with zero attached labs
    const cliRevert = runBcasWithPatchDir(["patch", "revert", "--detach-labs", "--json"], patchDir);
    assert.equal(cliRevert.status, 0, cliRevert.stderr);
    const revertOut = JSON.parse(cliRevert.stdout) as {
      activePatchId: string;
      detachedLabs: string[];
    };
    assert.equal(revertOut.activePatchId, "bcas.core/world@105.0.0");
    assert.equal(revertOut.detachedLabs.length, 3);

    // 9. Remove without --purge-files preserves dir; remove with --purge-files deletes lab dir
    const rmBuckner11 = runPatchRemoveCommand("neuro.buckner/synuclein@1.1.0", {
      registryDir: patchDir,
    });
    assert.equal(rmBuckner11.data.purgedWorkspaceDir, null);
    assert.equal(existsSync(bucknerDir), true);

    const rmHsph = runPatchRemoveCommand("epi.hsph/synuclein@1.0.0", {
      purgeFiles: true,
      registryDir: patchDir,
    });
    assert.equal(rmHsph.data.purgedWorkspaceDir, resolve(hsphDir));
    assert.equal(existsSync(hsphDir), false);
  });
});
