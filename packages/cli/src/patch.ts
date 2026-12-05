/**
 * Persistent Patch Version & Lab-Extension Registry (`configs/patches/`) and
 * `bcas patch <subcommand>` command suite.
 *
 * Unifies:
 *  - Sequential core patch versions (`v104` -> `v105` -> `v106` ...) with active/stable pointers
 *    and guaranteed one-command rollback (`bcas patch revert`).
 *  - Scientist lab versions (`patchKind: "lab"`), extending the exact same `BcasPatch` artifact
 *    with workspace plugin manifests so labs can be safely validated, attached, detached, or
 *    removed/deleted without mutating core BCAS code.
 */

import { existsSync, readFileSync, rmSync, statSync, unlinkSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  allocateNextCorePatchId,
  applySettingsPatch,
  type BcasPatch,
  type BcasSettingsPatch,
  createDefaultSettings,
  diffPatches,
  diffSettingsToPatch,
  evaluateRealityChecks,
  isValidPatchId,
  PATCH_FORMAT_VERSION,
  type PatchConflict,
  type PatchDiffReport,
  type PatchKind,
  type PatchPluginAttachment,
  type PatchRegistryDocument,
  type PatchRegistryEntry,
  type PatchStatus,
  type PatchVerificationRecord,
  patchIdToFilename,
  patchToRegistryEntry,
  resolvePatchStack,
  runWorld,
  SETTINGS_SCHEMA_VERSION,
  type SettingsDocument,
  validatePatch,
  validateWorldConfig,
} from "@bcas/core";
import type { CommandOutcome } from "./commands.ts";
import { CliConfigError, isPlainObject, loadValidatedSettings } from "./config.ts";
import { getGitProvenance, loadLedgerArtifact } from "./ledger.ts";
import { applySetOverrides, slugifyHypothesis } from "./onboarding.ts";
import {
  DEFAULT_PATCH_REGISTRY_DIR,
  ensurePatchRegistry,
  getAttachedLabWorkspaceDirs,
  type LoadedPatchStore,
  loadPatchStore,
  PATCH_REGISTRY_FILENAME,
  resolveActivePatchStack,
  resolvePatchRegistryDir,
  savePatchRegistry,
  writeJsonAtomic,
} from "./patch-store.ts";
import { type LoadedWorkspace, loadWorkspace } from "./workspace.ts";

export {
  DEFAULT_PATCH_REGISTRY_DIR,
  ensurePatchRegistry,
  getAttachedLabWorkspaceDirs,
  type LoadedPatchStore,
  loadPatchStore,
  PATCH_REGISTRY_FILENAME,
  resolveActivePatchStack,
  resolvePatchRegistryDir,
};

// ============================================================================
// Subcommand Implementations
// ============================================================================

export interface PatchStatusOutput {
  readonly ok: boolean;
  readonly registryDir: string;
  readonly activePatchId: string;
  readonly stablePatchId: string;
  readonly lineage: readonly string[];
  readonly attachedLabs: readonly {
    readonly id: string;
    readonly title: string;
    readonly status: PatchStatus;
    readonly workspaceDir: string | null;
    readonly chains: readonly string[];
    readonly stages: readonly string[];
    readonly checks: readonly string[];
  }[];
  readonly conflicts: readonly PatchConflict[];
  readonly totalPatches: number;
  readonly valid: boolean;
}

export function runPatchStatusCommand(options?: {
  readonly registryDir?: string | undefined;
}): CommandOutcome<PatchStatusOutput> {
  const { store, resolution } = resolveActivePatchStack(options?.registryDir);
  const attachedLabs = resolution.attachedLabs.map((id) => {
    const p = store.patchMap.get(id);
    return {
      id,
      title: p?.title ?? id,
      status: p?.status ?? ("experimental" as PatchStatus),
      workspaceDir: p?.plugins?.workspaceDir ?? null,
      chains: p?.plugins?.chains ?? [],
      stages: p?.plugins?.stages ?? [],
      checks: p?.plugins?.checks ?? [],
    };
  });

  const data: PatchStatusOutput = {
    ok: resolution.validation.valid,
    registryDir: store.registryDir,
    activePatchId: store.registry.activePatchId,
    stablePatchId: store.registry.stablePatchId,
    lineage: resolution.lineage,
    attachedLabs,
    conflicts: resolution.conflicts,
    totalPatches: store.registry.patches.length,
    valid: resolution.validation.valid,
  };

  const lines: string[] = [
    `BCAS Patch Status (${store.registryDir})`,
    `  Active patch  : ${data.activePatchId} (lineage: ${data.lineage.join(" -> ")})`,
    `  Stable target : ${data.stablePatchId}`,
    `  Attached labs : ${attachedLabs.length === 0 ? "(none)" : attachedLabs.map((l) => l.id).join(", ")}`,
  ];
  for (const lab of attachedLabs) {
    lines.push(
      `    - ${lab.id} [${lab.status}] ${lab.title} (chains=${lab.chains.length}, stages=${lab.stages.length}, checks=${lab.checks.length}${lab.workspaceDir ? `, dir=${lab.workspaceDir}` : ""})`,
    );
  }
  if (data.conflicts.length > 0) {
    lines.push(`  Parameter conflicts (${data.conflicts.length}):`);
    for (const c of data.conflicts) {
      lines.push(
        `    ! ${c.keyPath}: ${c.previousPatchId}=${JSON.stringify(c.previousValue)} overridden by ${c.overridingPatchId}=${JSON.stringify(c.overridingValue)}`,
      );
    }
  }

  return { exitCode: data.ok ? 0 : 1, text: `${lines.join("\n")}\n`, data };
}

export interface PatchListOutput {
  readonly ok: boolean;
  readonly registryDir: string;
  readonly activePatchId: string;
  readonly stablePatchId: string;
  readonly attachedLabs: readonly string[];
  readonly patches: readonly (PatchRegistryEntry & {
    readonly isActive: boolean;
    readonly isStableTarget: boolean;
    readonly isAttached: boolean;
    readonly scorecardSummary: string | null;
  })[];
}

export function runPatchListCommand(options?: {
  readonly registryDir?: string | undefined;
}): CommandOutcome<PatchListOutput> {
  const store = loadPatchStore(options?.registryDir);
  const attachedSet = new Set(store.registry.attachedLabs);

  const items = store.registry.patches.map((entry) => {
    const full = store.patchMap.get(entry.id);
    const v = full?.verification;
    const scorecardSummary = v
      ? `${v.passCount}/${v.totalCount} PASS (warn=${v.warnCount}, fail=${v.failCount}, N=${v.populationN})`
      : null;
    return {
      ...entry,
      isActive: entry.id === store.registry.activePatchId,
      isStableTarget: entry.id === store.registry.stablePatchId,
      isAttached: attachedSet.has(entry.id),
      scorecardSummary,
    };
  });

  const lines: string[] = [
    `BCAS Registered Patches (${items.length}) — active=${store.registry.activePatchId}, stable=${store.registry.stablePatchId}`,
    "",
    `${"ID".padEnd(24)} ${"KIND".padEnd(5)} ${"STATUS".padEnd(13)} ${"BASE".padEnd(10)} ${"FLAGS".padEnd(18)} TITLE`,
    `${"-".repeat(24)} ${"-".repeat(5)} ${"-".repeat(13)} ${"-".repeat(10)} ${"-".repeat(18)} ${"-".repeat(32)}`,
  ];
  for (const item of items) {
    const flags: string[] = [];
    if (item.isActive) flags.push("ACTIVE");
    if (item.isStableTarget) flags.push("STABLE");
    if (item.isAttached) flags.push("ATTACHED");
    if (item.protected) flags.push("LOCKED");
    lines.push(
      `${item.id.padEnd(24)} ${item.patchKind.padEnd(5)} ${item.status.padEnd(13)} ${(item.basePatchId ?? "-").padEnd(10)} ${flags.join(",").padEnd(18)} ${item.title}`,
    );
  }

  return {
    exitCode: 0,
    text: `${lines.join("\n")}\n`,
    data: {
      ok: true,
      registryDir: store.registryDir,
      activePatchId: store.registry.activePatchId,
      stablePatchId: store.registry.stablePatchId,
      attachedLabs: store.registry.attachedLabs,
      patches: items,
    },
  };
}

export function runPatchInspectCommand(
  patchId: string,
  options?: { readonly registryDir?: string | undefined },
): CommandOutcome<{
  readonly ok: boolean;
  readonly patch: BcasPatch;
  readonly isActive: boolean;
  readonly isStableTarget: boolean;
  readonly isAttached: boolean;
}> {
  const store = loadPatchStore(options?.registryDir);
  const patch = store.patchMap.get(patchId);
  if (!patch) {
    throw new CliConfigError(
      `Patch "${patchId}" not found. Run "bcas patch list" to view registered patches.`,
      1,
    );
  }
  const isActive = store.registry.activePatchId === patch.id;
  const isStableTarget = store.registry.stablePatchId === patch.id;
  const isAttached = store.registry.attachedLabs.includes(patch.id);

  const lines: string[] = [
    `BCAS Patch: ${patch.id} (${patch.patchKind}, ${patch.status})`,
    `  Title       : ${patch.title}`,
    `  Description : ${patch.description || "(none)"}`,
    `  Base Patch  : ${patch.basePatchId ?? "(root)"}`,
    `  Created     : ${patch.createdAt}`,
    `  Flags       : active=${isActive}, stableTarget=${isStableTarget}, attached=${isAttached}, protected=${Boolean(patch.protected)}`,
  ];
  if (patch.verification) {
    const v = patch.verification;
    lines.push(
      `  Verification: verified=${v.verified}, ${v.passCount}/${v.totalCount} PASS (warn=${v.warnCount}, fail=${v.failCount}, N=${v.populationN}, seed=${v.seed})`,
    );
  }
  if (patch.plugins) {
    lines.push(
      `  Lab Plugins : dir=${patch.plugins.workspaceDir} (chains=${patch.plugins.chains.length}, stages=${patch.plugins.stages.length}, checks=${patch.plugins.checks.length})`,
    );
  }
  lines.push(`  SettingsPatch: ${JSON.stringify(patch.settingsPatch)}`);

  return {
    exitCode: 0,
    text: `${lines.join("\n")}\n`,
    data: { ok: true, patch, isActive, isStableTarget, isAttached },
  };
}

export function runPatchDiffCommand(
  fromId: string,
  toId: string,
  options?: { readonly registryDir?: string | undefined },
): CommandOutcome<{ readonly ok: boolean; readonly diff: PatchDiffReport }> {
  const store = loadPatchStore(options?.registryDir);
  if (!store.patchMap.has(fromId)) {
    throw new CliConfigError(`Patch "${fromId}" not found in registry.`, 1);
  }
  if (!store.patchMap.has(toId)) {
    throw new CliConfigError(`Patch "${toId}" not found in registry.`, 1);
  }
  const diff = diffPatches(fromId, toId, store.patchMap, createDefaultSettings());
  const lines: string[] = [
    `BCAS Patch Diff: ${fromId} -> ${toId} (${diff.totalChanges} change(s))`,
  ];
  for (const ch of [...diff.paramChanges, ...diff.extChanges, ...diff.stageChanges]) {
    lines.push(`  ${ch.path}: ${JSON.stringify(ch.from)} -> ${JSON.stringify(ch.to)}`);
  }
  if (diff.totalChanges === 0) {
    lines.push("  (no parameter or stage configuration differences)");
  }
  return { exitCode: 0, text: `${lines.join("\n")}\n`, data: { ok: true, diff } };
}

export interface CreatePatchOptions {
  readonly id?: string | undefined;
  readonly patchKind?: PatchKind | undefined;
  readonly basePatchId?: string | undefined;
  readonly fromRun?: string | undefined;
  readonly fromConfig?: string | undefined;
  readonly fromWorkspace?: string | undefined;
  readonly sets?: readonly string[] | undefined;
  readonly title?: string | undefined;
  readonly description?: string | undefined;
  readonly stable?: boolean | undefined;
  readonly use?: boolean | undefined;
  readonly allowUnverified?: boolean | undefined;
  readonly workspaceDir?: string | undefined;
  readonly registryDir?: string | undefined;
}

function readWorkspaceBaselinePatch(workspaceDir: string): BcasSettingsPatch {
  const cfgPath = join(workspaceDir, "bcas.config.json");
  if (!existsSync(cfgPath)) return {};
  try {
    const raw = JSON.parse(readFileSync(cfgPath, "utf8")) as unknown;
    if (!isPlainObject(raw) || !isPlainObject(raw.baselinePatch)) return {};
    const bp = raw.baselinePatch;
    if (isPlainObject(bp.world) || isPlainObject(bp.enroll) || isPlainObject(bp.select)) {
      return bp as BcasSettingsPatch;
    }
    return { world: { p: bp } };
  } catch {
    return {};
  }
}

function buildPluginAttachmentFromWorkspace(
  ws: LoadedWorkspace,
): PatchPluginAttachment | undefined {
  if (!ws.rootDir) return undefined;
  const rel = (abs: string): string => {
    const rootPrefix = ws.rootDir ? `${resolve(ws.rootDir)}/` : "";
    const normalized = resolve(abs);
    return rootPrefix && normalized.startsWith(rootPrefix)
      ? normalized.slice(rootPrefix.length)
      : abs;
  };
  const chains: string[] = [];
  const stages: string[] = [];
  const checks: string[] = [];
  const pluginHashes: Record<string, string> = {};

  for (const file of ws.pluginFiles) {
    const r = rel(file);
    const hash = ws.pluginHashes[file];
    if (hash) pluginHashes[r] = hash;
    if (r.startsWith(`${ws.config.pluginDirs.chains}/`) || r.includes("/chains/")) {
      chains.push(r);
    } else if (r.startsWith(`${ws.config.pluginDirs.stages}/`) || r.includes("/stages/")) {
      stages.push(r);
    } else if (r.startsWith(`${ws.config.pluginDirs.checks}/`) || r.includes("/checks/")) {
      checks.push(r);
    }
  }

  return {
    workspaceDir: resolve(ws.rootDir),
    chains,
    stages,
    checks,
    pluginHashes,
  };
}

export async function runPatchCreateCommand(
  options: CreatePatchOptions,
): Promise<
  CommandOutcome<{ readonly ok: boolean; readonly patch: BcasPatch; readonly filePath: string }>
> {
  const store = loadPatchStore(options.registryDir);
  const patchKind: PatchKind = options.patchKind ?? (options.fromWorkspace ? "lab" : "core");
  const basePatchId = options.basePatchId ?? store.registry.activePatchId;
  if (!store.patchMap.has(basePatchId)) {
    throw new CliConfigError(`Base patch "${basePatchId}" not found in registry.`, 1);
  }

  const baseResolution = resolvePatchStack(createDefaultSettings(), store.patchMap, basePatchId);
  let candidateSettings: SettingsDocument = structuredClone(baseResolution.settings);
  let verification: PatchVerificationRecord | undefined;
  let plugins: PatchPluginAttachment | undefined;
  let loadedWs: LoadedWorkspace | undefined;

  if (options.fromWorkspace) {
    loadedWs = await loadWorkspace(options.fromWorkspace, { includeAttachedLabs: false });
    if (!loadedWs.rootDir) {
      throw new CliConfigError(`Workspace not found at ${options.fromWorkspace}.`, 1);
    }
    plugins = buildPluginAttachmentFromWorkspace(loadedWs);
    const wsPatch = readWorkspaceBaselinePatch(loadedWs.rootDir);
    candidateSettings = applySettingsPatch(candidateSettings, wsPatch);
  } else if (options.workspaceDir) {
    loadedWs = await loadWorkspace(options.workspaceDir, { includeAttachedLabs: false });
  }

  if (options.fromConfig) {
    const loaded = loadValidatedSettings(options.fromConfig, {
      ...(loadedWs
        ? { chainRegistry: loadedWs.chainRegistry, stageRegistry: loadedWs.stageRegistry }
        : {}),
    });
    candidateSettings = loaded.settings;
  }

  if (options.fromRun) {
    const wsForLedger =
      loadedWs ?? (await loadWorkspace(options.workspaceDir, { includeAttachedLabs: false }));
    const artifact = loadLedgerArtifact(options.fromRun, wsForLedger);
    candidateSettings = applySettingsPatch(
      candidateSettings,
      artifact.configPatch as BcasSettingsPatch,
    );
    verification = {
      verified: artifact.verified && artifact.failCount === 0 && artifact.populationN >= 100_000,
      populationN: artifact.populationN,
      seed: artifact.seed,
      passCount: artifact.passCount,
      warnCount: artifact.warnCount,
      failCount: artifact.failCount,
      totalCount: artifact.totalCount,
      verifiedAt: artifact.timestamp,
      runId: artifact.runId,
    };
  }

  if (options.sets && options.sets.length > 0) {
    candidateSettings = applySetOverrides(candidateSettings, options.sets, loadedWs).settings;
  }

  const worldVal = validateWorldConfig(candidateSettings.world, loadedWs?.chainRegistry);
  if (!worldVal.valid) {
    throw new CliConfigError(
      `Candidate patch settings are invalid: ${worldVal.issues[0]?.message ?? "validation failed"}`,
      1,
      worldVal.issues,
    );
  }

  const existingIds = store.registry.patches.map((p) => p.id);
  let id: string;
  if (options.id) {
    id = options.id.trim().toLowerCase();
  } else if (patchKind === "core") {
    id = allocateNextCorePatchId(existingIds);
  } else {
    const stem = options.fromWorkspace
      ? slugifyHypothesis(basename(resolve(options.fromWorkspace)))
      : options.fromRun
        ? slugifyHypothesis(options.fromRun)
        : options.title
          ? slugifyHypothesis(options.title)
          : `lab-${existingIds.length + 1}`;
    id = stem.startsWith("lab:") ? stem : `lab:${stem}`;
  }

  if (!isValidPatchId(id)) {
    throw new CliConfigError(`Invalid patch id "${id}".`, 2);
  }
  if (store.patchMap.has(id)) {
    throw new CliConfigError(`Patch "${id}" already exists. Choose a new --id.`, 1);
  }

  const wantsStable = Boolean(options.stable);
  if (wantsStable && !verification?.verified && !options.allowUnverified) {
    throw new CliConfigError(
      `Cannot mark patch "${id}" as stable without verified full-N (>= 100,000, 0 FAIL) provenance. Pass --from-run <verifiedRun> or run "bcas patch promote ${id} --verify".`,
      1,
    );
  }
  const status: PatchStatus = wantsStable && verification?.verified ? "stable" : "experimental";

  const settingsPatch = diffSettingsToPatch(baseResolution.settings, candidateSettings);
  const prov = getGitProvenance(loadedWs?.rootDir ?? process.cwd());
  const now = new Date().toISOString();

  const patch: BcasPatch = {
    kind: "bcas-patch",
    formatVersion: PATCH_FORMAT_VERSION,
    id,
    patchKind,
    status,
    basePatchId,
    title: options.title?.trim() || `${patchKind === "lab" ? "Lab patch" : "Core patch"} ${id}`,
    description:
      options.description?.trim() ||
      (options.fromRun
        ? `Created from ledger run ${options.fromRun}`
        : options.fromWorkspace
          ? `Lab version from ${resolve(options.fromWorkspace)}`
          : `Derived from ${basePatchId}`),
    createdAt: now,
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    gitSha: prov.gitSha,
    settingsPatch,
    ...(plugins ? { plugins } : {}),
    ...(verification ? { verification } : {}),
  };

  const patchVal = validatePatch(patch);
  if (!patchVal.valid) {
    throw new CliConfigError(
      `Generated patch failed validation: ${patchVal.issues[0]?.message ?? "invalid patch"}`,
      1,
      patchVal.issues,
    );
  }

  const fileName = patchIdToFilename(id);
  const filePath = join(store.registryDir, fileName);
  writeJsonAtomic(filePath, patch);

  const nextActive = options.use && patchKind === "core" ? id : store.registry.activePatchId;
  const nextStable =
    status === "stable" && patchKind === "core" ? id : store.registry.stablePatchId;

  const nextRegistry: PatchRegistryDocument = {
    ...store.registry,
    activePatchId: nextActive,
    stablePatchId: nextStable,
    patches: [...store.registry.patches, patchToRegistryEntry(patch, fileName)],
  };
  savePatchRegistry(store.registryPath, nextRegistry);

  const lines = [
    `Created ${patchKind} patch "${id}" (${status}) from base "${basePatchId}"`,
    `  File        : ${filePath}`,
    `  Active/Stab : active=${nextActive}, stable=${nextStable}`,
  ];
  if (wantsStable && status !== "stable") {
    lines.push(
      `  Note        : Kept status="experimental" (unverified); run "bcas patch promote ${id} --verify" to promote to stable.`,
    );
  }

  return {
    exitCode: 0,
    text: `${lines.join("\n")}\n`,
    data: { ok: true, patch, filePath },
  };
}

export function runPatchUseCommand(
  patchId: string,
  options?: { readonly registryDir?: string | undefined },
): CommandOutcome<{
  readonly ok: boolean;
  readonly previousPatchId: string;
  readonly activePatchId: string;
  readonly lineage: readonly string[];
}> {
  const store = loadPatchStore(options?.registryDir);
  const patch = store.patchMap.get(patchId);
  if (!patch) {
    throw new CliConfigError(`Patch "${patchId}" not found in registry.`, 1);
  }
  if (patch.patchKind !== "core") {
    throw new CliConfigError(
      `Patch "${patchId}" is a lab patch. Use "bcas patch attach ${patchId}" to activate lab extensions on top of a core patch.`,
      2,
    );
  }

  const res = resolvePatchStack(
    createDefaultSettings(),
    store.patchMap,
    patchId,
    store.registry.attachedLabs,
  );
  if (!res.validation.valid) {
    throw new CliConfigError(
      `Switching to "${patchId}" yields invalid world settings: ${res.validation.issues[0]?.message ?? "invalid"}`,
      1,
      res.validation.issues,
    );
  }

  const previousPatchId = store.registry.activePatchId;
  const nextRegistry: PatchRegistryDocument = {
    ...store.registry,
    activePatchId: patchId,
  };
  savePatchRegistry(store.registryPath, nextRegistry);

  return {
    exitCode: 0,
    text: `Active patch switched: ${previousPatchId} -> ${patchId} (lineage: ${res.lineage.join(" -> ")})\n`,
    data: { ok: true, previousPatchId, activePatchId: patchId, lineage: res.lineage },
  };
}

export async function runPatchPromoteCommand(
  patchId: string,
  options?: {
    readonly verify?: boolean | undefined;
    readonly use?: boolean | undefined;
    readonly registryDir?: string | undefined;
  },
): Promise<
  CommandOutcome<{
    readonly ok: boolean;
    readonly patch: BcasPatch;
    readonly stablePatchId: string;
  }>
> {
  const store = loadPatchStore(options?.registryDir);
  const existing = store.patchMap.get(patchId);
  if (!existing) {
    throw new CliConfigError(`Patch "${patchId}" not found in registry.`, 1);
  }

  let verification = existing.verification;
  if (options?.verify) {
    const res = resolvePatchStack(createDefaultSettings(), store.patchMap, patchId);
    const ws = existing.plugins?.workspaceDir
      ? await loadWorkspace(existing.plugins.workspaceDir, { includeAttachedLabs: false })
      : undefined;
    const world = runWorld(
      res.settings.world,
      res.settings.world.cohort,
      res.settings.world.mortality,
      {
        ...(ws ? { chainRegistry: ws.chainRegistry } : {}),
      },
    );
    const sc = evaluateRealityChecks(world, res.settings.measure.ms, {
      ...(ws ? { registry: ws.realityCheckRegistry } : {}),
    });
    const warnCount = sc.checks.filter((c) => c.status === "warn").length;
    const failCount = sc.checks.filter((c) => c.status === "fail").length;
    verification = {
      verified: failCount === 0 && res.settings.world.p.N >= 100_000,
      populationN: res.settings.world.p.N,
      seed: res.settings.world.p.seed,
      passCount: sc.passCount,
      warnCount,
      failCount,
      totalCount: sc.totalCount,
      verifiedAt: new Date().toISOString(),
    };
  }

  if (!verification?.verified || verification.failCount > 0 || verification.populationN < 100_000) {
    throw new CliConfigError(
      `Patch "${patchId}" cannot be promoted to stable without full-N (>= 100,000) verification with 0 FAIL. Re-run with --verify.`,
      1,
    );
  }

  const promoted: BcasPatch = {
    ...existing,
    status: "stable",
    verification,
  };
  const entry = store.registry.patches.find((p) => p.id === patchId);
  const fileName = entry?.file ?? patchIdToFilename(patchId);
  writeJsonAtomic(join(store.registryDir, fileName), promoted);

  const nextStable = existing.patchKind === "core" ? patchId : store.registry.stablePatchId;
  const nextActive =
    options?.use && existing.patchKind === "core" ? patchId : store.registry.activePatchId;

  const nextRegistry: PatchRegistryDocument = {
    ...store.registry,
    activePatchId: nextActive,
    stablePatchId: nextStable,
    patches: store.registry.patches.map((p) =>
      p.id === patchId ? patchToRegistryEntry(promoted, fileName) : p,
    ),
  };
  savePatchRegistry(store.registryPath, nextRegistry);

  return {
    exitCode: 0,
    text: `Promoted "${patchId}" to stable (${verification.passCount}/${verification.totalCount} PASS, N=${verification.populationN}). stablePatchId=${nextStable}, activePatchId=${nextActive}\n`,
    data: { ok: true, patch: promoted, stablePatchId: nextStable },
  };
}

export function runPatchRevertCommand(options?: {
  readonly targetId?: string | undefined;
  readonly detachLabs?: boolean | undefined;
  readonly registryDir?: string | undefined;
}): CommandOutcome<{
  readonly ok: boolean;
  readonly previousActivePatchId: string;
  readonly activePatchId: string;
  readonly stablePatchId: string;
  readonly detachedLabs: readonly string[];
}> {
  const store = loadPatchStore(options?.registryDir);
  const targetId = options?.targetId ?? store.registry.stablePatchId;
  const target = store.patchMap.get(targetId);
  if (!target) {
    throw new CliConfigError(`Revert target patch "${targetId}" not found in registry.`, 1);
  }
  if (target.patchKind !== "core") {
    throw new CliConfigError(
      `Cannot revert core active patch to lab patch "${targetId}". Specify a stable core patch (e.g., "${store.registry.stablePatchId}" or "v104").`,
      2,
    );
  }
  if (target.status !== "stable") {
    throw new CliConfigError(
      `Patch "${targetId}" has status="${target.status}", not "stable". Use "bcas patch use ${targetId}" for non-stable patches.`,
      1,
    );
  }

  const previousActivePatchId = store.registry.activePatchId;
  const detachedLabs = options?.detachLabs ? [...store.registry.attachedLabs] : [];
  const nextAttachedLabs = options?.detachLabs ? [] : [...store.registry.attachedLabs];

  // Validate resolved target stack before writing (never imports broken lab plugin code!)
  const res = resolvePatchStack(
    createDefaultSettings(),
    store.patchMap,
    targetId,
    nextAttachedLabs,
  );
  if (!res.validation.valid) {
    throw new CliConfigError(
      `Reverting to "${targetId}" produced invalid settings: ${res.validation.issues[0]?.message ?? "invalid"}`,
      1,
      res.validation.issues,
    );
  }

  const nextRegistry: PatchRegistryDocument = {
    ...store.registry,
    activePatchId: targetId,
    attachedLabs: nextAttachedLabs,
  };
  savePatchRegistry(store.registryPath, nextRegistry);

  const lines = [
    `Reverted active patch to stable "${targetId}" (was "${previousActivePatchId}").`,
    detachedLabs.length > 0
      ? `Detached ${detachedLabs.length} lab version(s): ${detachedLabs.join(", ")}`
      : `Attached labs preserved (${nextAttachedLabs.length}): ${nextAttachedLabs.length > 0 ? nextAttachedLabs.join(", ") : "(none)"}`,
  ];

  return {
    exitCode: 0,
    text: `${lines.join("\n")}\n`,
    data: {
      ok: true,
      previousActivePatchId,
      activePatchId: targetId,
      stablePatchId: store.registry.stablePatchId,
      detachedLabs,
    },
  };
}

export interface AttachLabOptions {
  readonly target: string;
  readonly id?: string | undefined;
  readonly title?: string | undefined;
  readonly sets?: readonly string[] | undefined;
  readonly registryDir?: string | undefined;
}

export async function runPatchAttachCommand(options: AttachLabOptions): Promise<
  CommandOutcome<{
    readonly ok: boolean;
    readonly patch: BcasPatch;
    readonly createdNew: boolean;
    readonly attachedLabs: readonly string[];
    readonly conflicts: readonly PatchConflict[];
  }>
> {
  const store = loadPatchStore(options.registryDir);
  let targetPatch: BcasPatch | undefined;
  let createdNew = false;

  // Case 1: target is an existing registered lab patch ID
  if (store.patchMap.has(options.target)) {
    const existing = store.patchMap.get(options.target);
    if (existing?.patchKind !== "lab") {
      throw new CliConfigError(
        `Patch "${options.target}" is a core patch, not a lab patch. Use "bcas patch use ${options.target}" instead.`,
        2,
      );
    }
    // Re-validate its workspace plugins if present before attaching
    if (existing.plugins?.workspaceDir) {
      await loadWorkspace(existing.plugins.workspaceDir, { includeAttachedLabs: false });
    }
    targetPatch = existing;
  } else {
    // Case 2: target is a scientist's lab workspace directory path
    const resolvedDir = resolve(options.target);
    if (!existsSync(resolvedDir) || !statSync(resolvedDir).isDirectory()) {
      throw new CliConfigError(
        `Lab patch or workspace directory not found: "${options.target}".`,
        1,
      );
    }
    const ws = await loadWorkspace(resolvedDir, { includeAttachedLabs: false });

    // Check for plugin ID collisions against already-attached lab workspaces
    const existingAttachedPluginIds = new Set<string>();
    for (const attachedId of store.registry.attachedLabs) {
      const attachedPatch = store.patchMap.get(attachedId);
      if (
        attachedPatch?.plugins?.workspaceDir &&
        resolve(attachedPatch.plugins.workspaceDir) !== resolvedDir
      ) {
        const otherWs = await loadWorkspace(attachedPatch.plugins.workspaceDir, {
          includeAttachedLabs: false,
        });
        for (const cid of otherWs.customChainIds) existingAttachedPluginIds.add(`chain:${cid}`);
        for (const sid of otherWs.customStageIds) existingAttachedPluginIds.add(`stage:${sid}`);
        for (const kid of otherWs.customCheckIds) existingAttachedPluginIds.add(`check:${kid}`);
      }
    }
    for (const cid of ws.customChainIds) {
      if (existingAttachedPluginIds.has(`chain:${cid}`)) {
        throw new CliConfigError(
          `Cannot attach "${resolvedDir}": custom chain "${cid}" collides with an already-attached lab.`,
          1,
        );
      }
    }
    for (const sid of ws.customStageIds) {
      if (existingAttachedPluginIds.has(`stage:${sid}`)) {
        throw new CliConfigError(
          `Cannot attach "${resolvedDir}": custom stage "${sid}" collides with an already-attached lab.`,
          1,
        );
      }
    }
    for (const kid of ws.customCheckIds) {
      if (existingAttachedPluginIds.has(`check:${kid}`)) {
        throw new CliConfigError(
          `Cannot attach "${resolvedDir}": custom reality check "${kid}" collides with an already-attached lab.`,
          1,
        );
      }
    }

    const stem = options.id
      ? options.id.trim().toLowerCase()
      : `lab:${slugifyHypothesis(ws.config.name || basename(resolvedDir))}`;
    const labId = stem.startsWith("lab:") ? stem : `lab:${stem}`;
    if (!isValidPatchId(labId)) {
      throw new CliConfigError(`Invalid lab patch id "${labId}".`, 2);
    }

    // If this workspace was already registered under `labId`, refresh its snapshot cleanly
    const baseRes = resolvePatchStack(
      createDefaultSettings(),
      store.patchMap,
      store.registry.activePatchId,
    );
    let cand = applySettingsPatch(baseRes.settings, readWorkspaceBaselinePatch(resolvedDir));
    if (options.sets && options.sets.length > 0) {
      cand = applySetOverrides(cand, options.sets, ws).settings;
    }
    const settingsPatch = diffSettingsToPatch(baseRes.settings, cand);
    const plugins = buildPluginAttachmentFromWorkspace(ws);
    const prov = getGitProvenance(resolvedDir);

    targetPatch = {
      kind: "bcas-patch",
      formatVersion: PATCH_FORMAT_VERSION,
      id: labId,
      patchKind: "lab",
      status: "experimental",
      basePatchId: store.registry.activePatchId,
      title: options.title?.trim() || `${ws.config.name} (Lab Extension)`,
      description: `Attached lab workspace at ${resolvedDir}`,
      createdAt: new Date().toISOString(),
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      gitSha: prov.gitSha,
      settingsPatch,
      ...(plugins ? { plugins } : {}),
    };

    const fileName = patchIdToFilename(labId);
    writeJsonAtomic(join(store.registryDir, fileName), targetPatch);
    createdNew = !store.patchMap.has(labId);
  }

  const nextPatchMap = new Map(store.patchMap);
  nextPatchMap.set(targetPatch.id, targetPatch);

  const nextAttachedLabs = store.registry.attachedLabs.includes(targetPatch.id)
    ? [...store.registry.attachedLabs]
    : [...store.registry.attachedLabs, targetPatch.id];

  const resolved = resolvePatchStack(
    createDefaultSettings(),
    nextPatchMap,
    store.registry.activePatchId,
    nextAttachedLabs,
  );
  if (!resolved.validation.valid) {
    throw new CliConfigError(
      `Attaching "${targetPatch.id}" produced invalid world settings: ${resolved.validation.issues[0]?.message ?? "invalid"}`,
      1,
      resolved.validation.issues,
    );
  }

  const fileName = patchIdToFilename(targetPatch.id);
  const existingIdx = store.registry.patches.findIndex((e) => e.id === targetPatch.id);
  const nextEntries =
    existingIdx >= 0
      ? store.registry.patches.map((e, idx) =>
          idx === existingIdx ? patchToRegistryEntry(targetPatch, fileName) : e,
        )
      : [...store.registry.patches, patchToRegistryEntry(targetPatch, fileName)];

  const nextRegistry: PatchRegistryDocument = {
    ...store.registry,
    attachedLabs: nextAttachedLabs,
    patches: nextEntries,
  };
  savePatchRegistry(store.registryPath, nextRegistry);

  const lines: string[] = [
    `Attached lab patch "${targetPatch.id}" onto active patch "${store.registry.activePatchId}".`,
  ];
  if (targetPatch.plugins) {
    lines.push(
      `  Workspace : ${targetPatch.plugins.workspaceDir} (chains=${targetPatch.plugins.chains.length}, stages=${targetPatch.plugins.stages.length}, checks=${targetPatch.plugins.checks.length})`,
    );
  }
  if (resolved.conflicts.length > 0) {
    lines.push(
      `  Warning   : ${resolved.conflicts.length} parameter conflict(s) detected across attached labs:`,
    );
    for (const c of resolved.conflicts) {
      lines.push(
        `    ! ${c.keyPath}: ${c.previousPatchId}=${JSON.stringify(c.previousValue)} -> ${c.overridingPatchId}=${JSON.stringify(c.overridingValue)}`,
      );
    }
  }

  return {
    exitCode: 0,
    text: `${lines.join("\n")}\n`,
    data: {
      ok: true,
      patch: targetPatch,
      createdNew,
      attachedLabs: nextAttachedLabs,
      conflicts: resolved.conflicts,
    },
  };
}

export function runPatchDetachCommand(
  labId: string,
  options?: { readonly registryDir?: string | undefined },
): CommandOutcome<{
  readonly ok: boolean;
  readonly detachedId: string;
  readonly wasAttached: boolean;
  readonly attachedLabs: readonly string[];
}> {
  const store = loadPatchStore(options?.registryDir);
  const wasAttached = store.registry.attachedLabs.includes(labId);
  if (!wasAttached && !store.patchMap.has(labId)) {
    throw new CliConfigError(`Lab patch "${labId}" not found in registry.`, 1);
  }
  const nextAttachedLabs = store.registry.attachedLabs.filter((id) => id !== labId);
  const nextRegistry: PatchRegistryDocument = {
    ...store.registry,
    attachedLabs: nextAttachedLabs,
  };
  savePatchRegistry(store.registryPath, nextRegistry);

  const text = wasAttached
    ? `Detached lab patch "${labId}". Remaining attached labs: ${nextAttachedLabs.length > 0 ? nextAttachedLabs.join(", ") : "(none)"}.\n`
    : `Lab patch "${labId}" was already detached.\n`;

  return {
    exitCode: 0,
    text,
    data: { ok: true, detachedId: labId, wasAttached, attachedLabs: nextAttachedLabs },
  };
}

export function runPatchRemoveCommand(
  patchId: string,
  options?: {
    readonly purgeFiles?: boolean | undefined;
    readonly registryDir?: string | undefined;
  },
): CommandOutcome<{
  readonly ok: boolean;
  readonly removedId: string;
  readonly detachedFirst: boolean;
  readonly removedPatchFile: string;
  readonly purgedWorkspaceDir: string | null;
}> {
  const store = loadPatchStore(options?.registryDir);
  const patch = store.patchMap.get(patchId);
  if (!patch) {
    throw new CliConfigError(`Patch "${patchId}" not found in registry.`, 1);
  }
  if (patch.protected) {
    throw new CliConfigError(
      `Patch "${patchId}" is a protected built-in stable patch and cannot be deleted.`,
      1,
    );
  }
  if (store.registry.activePatchId === patchId) {
    throw new CliConfigError(
      `Cannot remove active patch "${patchId}". Run "bcas patch revert" or "bcas patch use <other>" first.`,
      1,
    );
  }
  if (store.registry.stablePatchId === patchId) {
    throw new CliConfigError(
      `Cannot remove current stable target "${patchId}". Promote another patch to stable first.`,
      1,
    );
  }

  // Prevent breaking lineage of dependent patches
  const dependents = [...store.patchMap.values()]
    .filter((p) => p.basePatchId === patchId && p.id !== patchId)
    .map((p) => p.id);
  if (dependents.length > 0) {
    throw new CliConfigError(
      `Cannot remove patch "${patchId}" because dependent patch(es) derive from it: ${dependents.join(", ")}.`,
      1,
    );
  }

  const detachedFirst = store.registry.attachedLabs.includes(patchId);
  const entry = store.registry.patches.find((e) => e.id === patchId);
  const patchFilePath = join(store.registryDir, entry?.file ?? patchIdToFilename(patchId));

  const nextRegistry: PatchRegistryDocument = {
    ...store.registry,
    attachedLabs: store.registry.attachedLabs.filter((id) => id !== patchId),
    patches: store.registry.patches.filter((e) => e.id !== patchId),
  };
  savePatchRegistry(store.registryPath, nextRegistry);

  if (existsSync(patchFilePath)) {
    unlinkSync(patchFilePath);
  }

  let purgedWorkspaceDir: string | null = null;
  if (options?.purgeFiles && patch.patchKind === "lab" && patch.plugins?.workspaceDir) {
    const wsDir = resolve(patch.plugins.workspaceDir);
    const repoRoot = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
    if (
      wsDir !== "/" &&
      wsDir !== repoRoot &&
      existsSync(wsDir) &&
      existsSync(join(wsDir, "bcas.config.json"))
    ) {
      rmSync(wsDir, { recursive: true, force: true });
      purgedWorkspaceDir = wsDir;
    }
  }

  const lines = [
    `Removed ${patch.patchKind} patch "${patchId}"${detachedFirst ? " (detached automatically)" : ""}.`,
    `  Deleted manifest : ${patchFilePath}`,
    purgedWorkspaceDir
      ? `  Purged lab dir   : ${purgedWorkspaceDir}`
      : patch.plugins?.workspaceDir
        ? `  Preserved files  : ${patch.plugins.workspaceDir} (pass --purge-files to also delete workspace files)`
        : "",
  ].filter(Boolean);

  return {
    exitCode: 0,
    text: `${lines.join("\n")}\n`,
    data: {
      ok: true,
      removedId: patchId,
      detachedFirst,
      removedPatchFile: patchFilePath,
      purgedWorkspaceDir,
    },
  };
}
