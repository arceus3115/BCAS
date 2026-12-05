import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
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

describe("@bcas/cli patch versioning, stable rollback, and lab-version attach/detach/remove", () => {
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

  it("supports sequential patch creation (v106), switching, diffing, protection guardrails, and reverting to stable", async () => {
    const patchDir = makeTmp("bcas-patch-core-");

    // 1. Default registry auto-initializes with v104 (stable) -> v105 (stable, active)
    const status0 = runPatchStatusCommand({ registryDir: patchDir });
    assert.equal(status0.exitCode, 0);
    assert.equal(status0.data.activePatchId, "v105");
    assert.equal(status0.data.stablePatchId, "v105");
    assert.deepEqual(status0.data.lineage, ["v104", "v105"]);

    const list0 = runPatchListCommand({ registryDir: patchDir });
    assert.deepEqual(
      list0.data.patches.map((p) => p.id),
      ["v104", "v105"],
    );

    const diff0 = runPatchDiffCommand("v104", "v105", { registryDir: patchDir });
    assert.equal(diff0.data.diff.totalChanges, 3);

    // 2. Rejects marking an unverified patch as stable without --allow-unverified
    await assert.rejects(
      () =>
        runPatchCreateCommand({
          sets: ["e4HR=4.1"],
          title: "Stronger APOE4",
          stable: true,
          registryDir: patchDir,
        }),
      /Cannot mark patch "v106" as stable/,
    );

    // 3. Create sequential core patch v106 and activate it
    const created = await runPatchCreateCommand({
      sets: ["e4HR=4.1"],
      title: "Stronger APOE4 test iteration",
      use: true,
      registryDir: patchDir,
    });
    assert.equal(created.exitCode, 0);
    assert.equal(created.data.patch.id, "v106");
    assert.equal(created.data.patch.status, "experimental");
    assert.equal(created.data.patch.basePatchId, "v105");

    // Global settings loader automatically resolves v106
    const loadedV106 = loadValidatedSettings(undefined, { patchRegistryDir: patchDir });
    assert.equal(loadedV106.configPath, "<patch:v106>");
    assert.equal(loadedV106.settings.world.p.e4HR, 4.1);

    // Cannot delete active patch or protected built-in v104
    assert.throws(
      () => runPatchRemoveCommand("v106", { registryDir: patchDir }),
      /Cannot remove active patch/,
    );
    assert.throws(
      () => runPatchRemoveCommand("v104", { registryDir: patchDir }),
      /protected built-in stable patch/,
    );

    // 4. Revert back to stable (v105), and also verify explicit revert to stable v104
    const revStable = runPatchRevertCommand({ registryDir: patchDir });
    assert.equal(revStable.exitCode, 0);
    assert.equal(revStable.data.activePatchId, "v105");
    const loadedV105 = loadValidatedSettings(undefined, { patchRegistryDir: patchDir });
    assert.equal(loadedV105.settings.world.p.e4HR, 3.76);
    assert.equal(loadedV105.settings.world.p.stroke, true);

    const revV104 = runPatchRevertCommand({ targetId: "v104", registryDir: patchDir });
    assert.equal(revV104.data.activePatchId, "v104");
    const loadedV104 = loadValidatedSettings(undefined, { patchRegistryDir: patchDir });
    assert.equal(loadedV104.settings.world.p.stroke, false);
    assert.equal(loadedV104.settings.world.p.lewy, false);
    assert.equal(loadedV104.settings.world.p.ftld, false);

    // Switch back to v105 and delete experimental v106 cleanly
    runPatchUseCommand("v105", { registryDir: patchDir });
    const removed = runPatchRemoveCommand("v106", { registryDir: patchDir });
    assert.equal(removed.data.removedId, "v106");
    assert.equal(existsSync(removed.data.removedPatchFile), false);
    assert.throws(() => runPatchInspectCommand("v106", { registryDir: patchDir }), /not found/);
  });

  it("attaches, composes, detaches, re-attaches, and removes/purges scientist lab versions cleanly", async () => {
    const patchDir = makeTmp("bcas-patch-labs-");
    const labADir = makeTmp("bcas-lab-a-");
    const labBDir = makeTmp("bcas-lab-b-");
    const labCollisionDir = makeTmp("bcas-lab-collision-");

    runInitWorkspace({ dir: labADir, name: "Synuclein Lab" });
    runInitWorkspace({ dir: labBDir, name: "Reserve Lab" });
    runInitWorkspace({ dir: labCollisionDir, name: "Duplicate Chain Lab" });

    const chainASource = `
      export const synucleinTestChain = {
        id: "lab_synuclein_test",
        label: "Lab Synuclein Test",
        version: 1,
        dependsOn: ["aging"],
        isCustom: true,
        paramsSchema: [
          {
            key: "enabled",
            label: "Enabled",
            type: "boolean",
            group: "lab_synuclein_test",
            default: true,
            basis: "exploratory",
            unit: "flag",
            description: "Toggle test chain"
          }
        ],
        validate() { return []; },
        describeEquations() { return ["Lab Synuclein Test chain active."]; }
      };
    `;
    writeFileSync(join(labADir, "chains", "synuclein.ts"), chainASource, "utf8");
    writeFileSync(join(labCollisionDir, "chains", "synuclein-dup.ts"), chainASource, "utf8");

    // 1. Attach Lab A (with custom chain + parameter override)
    const attachA = await runPatchAttachCommand({
      target: labADir,
      sets: ["e4HR=4.2"],
      registryDir: patchDir,
    });
    assert.equal(attachA.exitCode, 0);
    assert.equal(attachA.data.patch.id, "lab:synuclein-lab");
    assert.equal(attachA.data.patch.patchKind, "lab");
    assert.equal(attachA.data.patch.plugins?.chains.length, 1);
    assert.deepEqual(attachA.data.attachedLabs, ["lab:synuclein-lab"]);

    // Verify attached lab takes effect globally in loadWorkspace(), loadValidatedSettings(), and CLI `equations`!
    const globalWs = await loadWorkspace(undefined, { patchRegistryDir: patchDir });
    assert.ok(globalWs.customChainIds.includes("lab_synuclein_test"));
    assert.deepEqual(globalWs.attachedLabIds, ["lab:synuclein-lab"]);

    const globalSettings = loadValidatedSettings(undefined, { patchRegistryDir: patchDir });
    assert.equal(globalSettings.settings.world.p.e4HR, 4.2);

    const cliEq = runBcasWithPatchDir(["equations", "--json"], patchDir);
    assert.equal(cliEq.status, 0, cliEq.stderr);
    const eqJson = JSON.parse(cliEq.stdout) as { text: string; configPath: string };
    assert.match(eqJson.configPath, /lab:synuclein-lab/);
    assert.match(eqJson.text, /Lab Synuclein Test chain active/);

    // 2. Attaching a lab with a colliding chain ID is rejected atomically
    await assert.rejects(
      () => runPatchAttachCommand({ target: labCollisionDir, registryDir: patchDir }),
      /collides with an already-attached lab/,
    );

    // 3. Attaching Lab B with overlapping `e4HR` succeeds and surfaces explicit conflict warning
    const attachB = await runPatchAttachCommand({
      target: labBDir,
      sets: ["e4HR=4.5"],
      registryDir: patchDir,
    });
    assert.equal(attachB.data.conflicts.length, 1);
    assert.equal(attachB.data.conflicts[0]?.keyPath, "world.p.e4HR");
    assert.equal(attachB.data.conflicts[0]?.previousPatchId, "lab:synuclein-lab");
    assert.equal(attachB.data.conflicts[0]?.overridingPatchId, "lab:reserve-lab");

    // 4. Detach Lab A: preserves files & manifest, removes custom chain from active tool
    const detachA = runPatchDetachCommand("lab:synuclein-lab", { registryDir: patchDir });
    assert.equal(detachA.data.wasAttached, true);
    assert.deepEqual(detachA.data.attachedLabs, ["lab:reserve-lab"]);
    const wsAfterDetach = await loadWorkspace(undefined, { patchRegistryDir: patchDir });
    assert.equal(wsAfterDetach.customChainIds.includes("lab_synuclein_test"), false);
    assert.equal(existsSync(labADir), true);

    // Re-attach Lab A by its registered ID via CLI subprocess
    const cliReattach = runBcasWithPatchDir(
      ["patch", "attach", "lab:synuclein-lab", "--json"],
      patchDir,
    );
    assert.equal(cliReattach.status, 0, cliReattach.stderr);
    const reattachOut = JSON.parse(cliReattach.stdout) as { attachedLabs: string[] };
    assert.deepEqual(reattachOut.attachedLabs, ["lab:reserve-lab", "lab:synuclein-lab"]);

    // 5. Revert with --detach-labs cleanly returns to stable v105 with zero attached labs
    const cliRevert = runBcasWithPatchDir(["patch", "revert", "--detach-labs", "--json"], patchDir);
    assert.equal(cliRevert.status, 0, cliRevert.stderr);
    const revertOut = JSON.parse(cliRevert.stdout) as {
      activePatchId: string;
      detachedLabs: string[];
    };
    assert.equal(revertOut.activePatchId, "v105");
    assert.equal(revertOut.detachedLabs.length, 2);

    // 6. Remove Lab A without --purge-files (preserves workspace on disk) vs Lab B with --purge-files
    const rmA = runPatchRemoveCommand("lab:synuclein-lab", { registryDir: patchDir });
    assert.equal(rmA.data.purgedWorkspaceDir, null);
    assert.equal(existsSync(labADir), true);

    const rmB = runPatchRemoveCommand("lab:reserve-lab", {
      purgeFiles: true,
      registryDir: patchDir,
    });
    assert.equal(rmB.data.purgedWorkspaceDir, resolve(labBDir));
    assert.equal(existsSync(labBDir), false);
  });
});
