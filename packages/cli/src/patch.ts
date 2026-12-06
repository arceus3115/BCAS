/**
 * Persistent Federated Patch Version & Lab-Extension Registry (`configs/patches/`) and
 * `bcas patch <subcommand>` command suite.
 *
 * Canonical federated patch identifier format (collision-free across labs & fields):
 *   `<field>.<namespace>/<name>@<semver>[#<digest>]`
 *
 * Unifies:
 *  - Core releases (`bcas.core/world@104.0.0` [alias `v104`] -> `bcas.core/world@105.0.0` [alias `v105`] -> ...)
 *    with active/stable pointers and guaranteed one-command rollback (`bcas patch revert`).
 *  - Scientist lab extensions (`patchKind: "lab"`, e.g. `neuro.buckner/synuclein@1.0.0`,
 *    `neuro.lcbc/synuclein@1.0.0`, `epi.hsph/air-pollution@0.2.0`), extending the exact same
 *    `BcasPatch` artifact with workspace plugin manifests and immutable SHA-256 content digests.
 */

import { existsSync, readFileSync, rmSync, statSync, unlinkSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  allocateNextCorePatchIdentity,
  applySettingsPatch,
  type BcasPatch,
  type BcasSettingsPatch,
  createBcasPatch,
  createDefaultSettings,
  diffPatches,
  diffSettingsToPatch,
  evaluateRealityChecks,
  formatPackageKey,
  formatPatchId,
  isValidSemver,
  isValidSlugSegment,
  PatchAmbiguityError,
  type PatchConflict,
  type PatchDiffReport,
  type PatchIdentity,
  type PatchKind,
  type PatchPluginAttachment,
  type PatchRegistryDocument,
  type PatchRegistryEntry,
  PatchResolutionError,
  type PatchStatus,
  type PatchVerificationRecord,
  parsePatchId,
  patchIdToFilename,
  patchToRegistryEntry,
  RESERVED_CORE_FIELD,
  RESERVED_CORE_NAME,
  RESERVED_CORE_NAMESPACE,
  type ResolvedPatchRef,
  resolvePatchRef,
  resolvePatchStack,
  runWorld,
  SETTINGS_SCHEMA_VERSION,
  type SettingsDocument,
  shortDigest,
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
import { type BcasWorkspaceIdentity, type LoadedWorkspace, loadWorkspace } from "./workspace.ts";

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
// Federated Reference & Identity Helpers
// ============================================================================

function resolveRefOrThrow(ref: string, store: LoadedPatchStore): ResolvedPatchRef {
  try {
    return resolvePatchRef(ref, store.registry, store.patchMap);
  } catch (err) {
    if (err instanceof PatchAmbiguityError) {
      throw err;
    }
    if (err instanceof PatchResolutionError) {
      throw new CliConfigError(err.message, 1);
    }
    throw err;
  }
}

function formatShortRef(patch: Pick<BcasPatch, "id" | "contentDigest" | "aliases">): string {
  const aliasPart =
    patch.aliases && patch.aliases.length > 0 ? ` [${patch.aliases.join(", ")}]` : "";
  return `${patch.id}#${shortDigest(patch.contentDigest)}${aliasPart}`;
}

function normalizeSlugCandidate(raw: string, fallback: string): string {
  const slug = slugifyHypothesis(raw)
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/g, "");
  return isValidSlugSegment(slug) ? slug : fallback;
}

interface ResolveNewIdentityArgs {
  readonly patchKind: PatchKind;
  readonly existingIds: readonly string[];
  readonly explicitId?: string | undefined;
  readonly field?: string | undefined;
  readonly namespace?: string | undefined;
  readonly name?: string | undefined;
  readonly version?: string | undefined;
  readonly author?: string | undefined;
  readonly orcid?: string | undefined;
  readonly fallbackName?: string | undefined;
  readonly workspaceIdentity?: BcasWorkspaceIdentity | undefined;
}

function resolveNewPatchIdentity(args: ResolveNewIdentityArgs): {
  readonly identity: PatchIdentity;
  readonly id: string;
  readonly aliases?: readonly string[] | undefined;
} {
  const author = args.author?.trim() || args.workspaceIdentity?.author;
  const orcid = args.orcid?.trim() || args.workspaceIdentity?.orcid;

  if (args.explicitId) {
    const rawId = args.explicitId.trim().toLowerCase();
    const parsed = parsePatchId(rawId);
    if (!parsed || parsed.digestPin !== undefined) {
      throw new CliConfigError(
        `Invalid federated patch ID "${args.explicitId}". Expected "<field>.<namespace>/<name>@<semver>" (e.g. "neuro.buckner/synuclein@1.0.0").`,
        2,
      );
    }
    if (args.patchKind === "lab" && parsed.field === RESERVED_CORE_FIELD) {
      throw new CliConfigError(
        `Field "${RESERVED_CORE_FIELD}" is reserved for core BCAS patches. Use a research field (e.g. "neuro", "epi", "cardio", "gero") for lab patches.`,
        2,
      );
    }
    const identity: PatchIdentity = {
      field: parsed.field,
      namespace: parsed.namespace,
      name: parsed.name,
      version: parsed.version,
      ...(author ? { author } : {}),
      ...(orcid ? { orcid } : {}),
    };
    return { identity, id: parsed.canonicalId };
  }

  if (args.patchKind === "core") {
    if (args.version || args.field || args.namespace || args.name) {
      const field = (args.field ?? RESERVED_CORE_FIELD).trim().toLowerCase();
      const namespace = (args.namespace ?? RESERVED_CORE_NAMESPACE).trim().toLowerCase();
      const name = (args.name ?? RESERVED_CORE_NAME).trim().toLowerCase();
      const version = (
        args.version ?? allocateNextCorePatchIdentity(args.existingIds).identity.version
      ).trim();
      if (
        !isValidSlugSegment(field) ||
        !isValidSlugSegment(namespace) ||
        !isValidSlugSegment(name)
      ) {
        throw new CliConfigError(
          `Invalid core patch coordinate "${field}.${namespace}/${name}". Segments must be lowercase alphanumeric slugs.`,
          2,
        );
      }
      if (!isValidSemver(version)) {
        throw new CliConfigError(
          `Invalid semantic version "${version}". Expected MAJOR.MINOR.PATCH (e.g. "106.0.0").`,
          2,
        );
      }
      const identity: PatchIdentity = {
        field,
        namespace,
        name,
        version,
        ...(author ? { author } : {}),
        ...(orcid ? { orcid } : {}),
      };
      return { identity, id: formatPatchId(identity) };
    }
    const nextCore = allocateNextCorePatchIdentity(args.existingIds);
    const identity: PatchIdentity = {
      ...nextCore.identity,
      ...(author ? { author } : {}),
      ...(orcid ? { orcid } : {}),
    };
    return { identity, id: nextCore.id, aliases: [nextCore.alias] };
  }

  // Lab patch: require explicit or workspace-configured `field` and `namespace`
  const field = (args.field ?? args.workspaceIdentity?.field)?.trim().toLowerCase();
  const namespace = (args.namespace ?? args.workspaceIdentity?.namespace)?.trim().toLowerCase();
  if (!field || !namespace) {
    throw new CliConfigError(
      'Lab patches require a federated research field and lab namespace to prevent cross-lab collisions. Pass --id "<field>.<namespace>/<name>@<semver>", pass --field <field> --namespace <lab>, or configure "identity": { "field", "namespace" } via "bcas init --field <field> --namespace <lab>".',
      2,
    );
  }
  if (!isValidSlugSegment(field)) {
    throw new CliConfigError(
      `Invalid --field "${field}". Expected lowercase alphanumeric slug (e.g. "neuro", "epi", "cardio").`,
      2,
    );
  }
  if (field === RESERVED_CORE_FIELD) {
    throw new CliConfigError(
      `Field "${RESERVED_CORE_FIELD}" is reserved for core BCAS patches. Use a research field (e.g. "neuro", "epi", "cardio", "gero") for lab patches.`,
      2,
    );
  }
  if (!isValidSlugSegment(namespace)) {
    throw new CliConfigError(
      `Invalid --namespace "${namespace}". Expected lowercase alphanumeric slug (e.g. "buckner", "lcbc", "hsph").`,
      2,
    );
  }
  const name = args.name
    ? args.name.trim().toLowerCase()
    : normalizeSlugCandidate(args.fallbackName ?? "extension", "extension");
  if (!isValidSlugSegment(name)) {
    throw new CliConfigError(
      `Invalid --name "${name}". Expected lowercase alphanumeric slug (e.g. "synuclein", "air-pollution").`,
      2,
    );
  }
  const version = (args.version ?? "1.0.0").trim();
  if (!isValidSemver(version)) {
    throw new CliConfigError(
      `Invalid --version "${version}". Expected semantic version MAJOR.MINOR.PATCH (e.g. "1.0.0", "0.2.0-rc.1").`,
      2,
    );
  }

  const identity: PatchIdentity = {
    field,
    namespace,
    name,
    version,
    ...(author ? { author } : {}),
    ...(orcid ? { orcid } : {}),
  };
  return { identity, id: formatPatchId(identity) };
}

// ============================================================================
// Subcommand Implementations
// ============================================================================

export interface PatchStatusOutput {
  readonly ok: boolean;
  readonly registryDir: string;
  readonly activePatchId: string;
  readonly activeDigest: string | null;
  readonly stablePatchId: string;
  readonly lineage: readonly string[];
  readonly attachedLabs: readonly {
    readonly id: string;
    readonly packageKey: string;
    readonly contentDigest: string;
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
  const activePatch = store.patchMap.get(store.registry.activePatchId);
  const stablePatch = store.patchMap.get(store.registry.stablePatchId);
  const attachedLabs = resolution.attachedLabs.map((id) => {
    const p = store.patchMap.get(id);
    return {
      id,
      packageKey: p ? formatPackageKey(p.identity) : id,
      contentDigest: p?.contentDigest ?? "",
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
    activeDigest: activePatch?.contentDigest ?? null,
    stablePatchId: store.registry.stablePatchId,
    lineage: resolution.lineage,
    attachedLabs,
    conflicts: resolution.conflicts,
    totalPatches: store.registry.patches.length,
    valid: resolution.validation.valid,
  };

  const lines: string[] = [
    `BCAS Patch Status (${store.registryDir})`,
    `  Active patch  : ${activePatch ? formatShortRef(activePatch) : data.activePatchId} (lineage: ${data.lineage.join(" -> ")})`,
    `  Stable target : ${stablePatch ? formatShortRef(stablePatch) : data.stablePatchId}`,
    `  Attached labs : ${attachedLabs.length === 0 ? "(none)" : attachedLabs.map((l) => l.id).join(", ")}`,
  ];
  for (const lab of attachedLabs) {
    lines.push(
      `    - ${lab.id}#${shortDigest(lab.contentDigest)} [${lab.status}] ${lab.title} (chains=${lab.chains.length}, stages=${lab.stages.length}, checks=${lab.checks.length}${lab.workspaceDir ? `, dir=${lab.workspaceDir}` : ""})`,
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
    `${"FEDERATED ID".padEnd(34)} ${"DIGEST".padEnd(10)} ${"ALIAS".padEnd(8)} ${"KIND".padEnd(5)} ${"STATUS".padEnd(12)} ${"FLAGS".padEnd(18)} TITLE`,
    `${"-".repeat(34)} ${"-".repeat(10)} ${"-".repeat(8)} ${"-".repeat(5)} ${"-".repeat(12)} ${"-".repeat(18)} ${"-".repeat(28)}`,
  ];
  for (const item of items) {
    const flags: string[] = [];
    if (item.isActive) flags.push("ACTIVE");
    if (item.isStableTarget) flags.push("STABLE");
    if (item.isAttached) flags.push("ATTACHED");
    if (item.protected) flags.push("LOCKED");
    const aliasText = item.aliases?.join(",") ?? "-";
    const digestText = `#${shortDigest(item.contentDigest)}`;
    lines.push(
      `${item.id.padEnd(34)} ${digestText.padEnd(10)} ${aliasText.padEnd(8)} ${item.patchKind.padEnd(5)} ${item.status.padEnd(12)} ${flags.join(",").padEnd(18)} ${item.title}`,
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
  patchRef: string,
  options?: { readonly registryDir?: string | undefined },
): CommandOutcome<{
  readonly ok: boolean;
  readonly patch: BcasPatch;
  readonly matchedBy: ResolvedPatchRef["matchedBy"];
  readonly isActive: boolean;
  readonly isStableTarget: boolean;
  readonly isAttached: boolean;
}> {
  const store = loadPatchStore(options?.registryDir);
  const resolved = resolveRefOrThrow(patchRef, store);
  const patch = resolved.patch;
  const isActive = store.registry.activePatchId === patch.id;
  const isStableTarget = store.registry.stablePatchId === patch.id;
  const isAttached = store.registry.attachedLabs.includes(patch.id);

  const lines: string[] = [
    `BCAS Patch: ${formatShortRef(patch)} (${patch.patchKind}, ${patch.status})`,
    `  Coordinate  : field=${patch.identity.field}, namespace=${patch.identity.namespace}, name=${patch.identity.name}, version=${patch.identity.version}`,
    `  Digest      : ${patch.contentDigest}`,
    `  Title       : ${patch.title}`,
    `  Description : ${patch.description || "(none)"}`,
    `  Base Patch  : ${patch.basePatchId ?? "(root)"}`,
    `  Created     : ${patch.createdAt}`,
    `  Flags       : active=${isActive}, stableTarget=${isStableTarget}, attached=${isAttached}, protected=${Boolean(patch.protected)}`,
  ];
  if (patch.identity.author || patch.identity.orcid) {
    lines.push(
      `  Attribution : ${patch.identity.author ?? "(unspecified)"}${patch.identity.orcid ? ` (ORCID: ${patch.identity.orcid})` : ""}`,
    );
  }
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
    data: {
      ok: true,
      patch,
      matchedBy: resolved.matchedBy,
      isActive,
      isStableTarget,
      isAttached,
    },
  };
}

export function runPatchDiffCommand(
  fromRef: string,
  toRef: string,
  options?: { readonly registryDir?: string | undefined },
): CommandOutcome<{ readonly ok: boolean; readonly diff: PatchDiffReport }> {
  const store = loadPatchStore(options?.registryDir);
  const fromResolved = resolveRefOrThrow(fromRef, store);
  const toResolved = resolveRefOrThrow(toRef, store);
  const diff = diffPatches(
    fromResolved.canonicalId,
    toResolved.canonicalId,
    store.patchMap,
    createDefaultSettings(),
  );
  const lines: string[] = [
    `BCAS Patch Diff: ${fromResolved.canonicalId} -> ${toResolved.canonicalId} (${diff.totalChanges} change(s))`,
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
  readonly field?: string | undefined;
  readonly namespace?: string | undefined;
  readonly name?: string | undefined;
  readonly version?: string | undefined;
  readonly author?: string | undefined;
  readonly orcid?: string | undefined;
  readonly alias?: string | undefined;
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
  const basePatchId = options.basePatchId
    ? resolveRefOrThrow(options.basePatchId, store).canonicalId
    : store.registry.activePatchId;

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
  const fallbackName = options.fromWorkspace
    ? loadedWs?.config.name || basename(resolve(options.fromWorkspace))
    : options.fromRun
      ? options.fromRun
      : options.title
        ? options.title
        : `patch-${existingIds.length + 1}`;

  const resolvedId = resolveNewPatchIdentity({
    patchKind,
    existingIds,
    explicitId: options.id,
    field: options.field,
    namespace: options.namespace,
    name: options.name,
    version: options.version,
    author: options.author,
    orcid: options.orcid,
    fallbackName,
    workspaceIdentity: loadedWs?.config.identity,
  });

  const id = resolvedId.id;
  if (store.patchMap.has(id)) {
    throw new CliConfigError(
      `Patch "${id}" already exists. Bump --version (e.g. "1.0.1" or "1.1.0") or choose a distinct --id.`,
      1,
    );
  }

  const aliasSet = new Set<string>(resolvedId.aliases ?? []);
  if (options.alias && options.alias.trim().length > 0) {
    aliasSet.add(options.alias.trim());
  }
  const aliases = [...aliasSet];
  for (const alias of aliases) {
    const clash = store.registry.patches.find((e) => e.aliases?.includes(alias));
    if (clash) {
      throw new CliConfigError(
        `Alias "${alias}" is already registered to "${clash.id}". Choose a unique alias.`,
        1,
      );
    }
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

  const patch = createBcasPatch({
    identity: resolvedId.identity,
    patchKind,
    status,
    basePatchId,
    ...(aliases.length > 0 ? { aliases } : {}),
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
  });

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
    `Created ${patchKind} patch "${formatShortRef(patch)}" (${status}) from base "${basePatchId}"`,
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
  patchRef: string,
  options?: { readonly registryDir?: string | undefined },
): CommandOutcome<{
  readonly ok: boolean;
  readonly previousPatchId: string;
  readonly activePatchId: string;
  readonly lineage: readonly string[];
}> {
  const store = loadPatchStore(options?.registryDir);
  const resolved = resolveRefOrThrow(patchRef, store);
  const patch = resolved.patch;
  if (patch.patchKind !== "core") {
    throw new CliConfigError(
      `Patch "${patch.id}" is a lab patch. Use "bcas patch attach ${patch.id}" to activate lab extensions on top of a core patch.`,
      2,
    );
  }

  const res = resolvePatchStack(
    createDefaultSettings(),
    store.patchMap,
    patch.id,
    store.registry.attachedLabs,
  );
  if (!res.validation.valid) {
    throw new CliConfigError(
      `Switching to "${patch.id}" yields invalid world settings: ${res.validation.issues[0]?.message ?? "invalid"}`,
      1,
      res.validation.issues,
    );
  }

  const previousPatchId = store.registry.activePatchId;
  const nextRegistry: PatchRegistryDocument = {
    ...store.registry,
    activePatchId: patch.id,
  };
  savePatchRegistry(store.registryPath, nextRegistry);

  return {
    exitCode: 0,
    text: `Active patch switched: ${previousPatchId} -> ${formatShortRef(patch)} (lineage: ${res.lineage.join(" -> ")})\n`,
    data: { ok: true, previousPatchId, activePatchId: patch.id, lineage: res.lineage },
  };
}

export async function runPatchPromoteCommand(
  patchRef: string,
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
  const existing = resolveRefOrThrow(patchRef, store).patch;
  const patchId = existing.id;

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
    text: `Promoted "${formatShortRef(promoted)}" to stable (${verification.passCount}/${verification.totalCount} PASS, N=${verification.populationN}). stablePatchId=${nextStable}, activePatchId=${nextActive}\n`,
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
  const target = options?.targetId
    ? resolveRefOrThrow(options.targetId, store).patch
    : store.patchMap.get(store.registry.stablePatchId);
  if (!target) {
    throw new CliConfigError(
      `Revert target patch "${options?.targetId ?? store.registry.stablePatchId}" not found in registry.`,
      1,
    );
  }
  const targetId = target.id;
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
    `Reverted active patch to stable "${formatShortRef(target)}" (was "${previousActivePatchId}").`,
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
  readonly field?: string | undefined;
  readonly namespace?: string | undefined;
  readonly name?: string | undefined;
  readonly version?: string | undefined;
  readonly author?: string | undefined;
  readonly orcid?: string | undefined;
  readonly title?: string | undefined;
  readonly sets?: readonly string[] | undefined;
  readonly registryDir?: string | undefined;
}

async function assertNoPluginIdCollisions(
  candidateWs: LoadedWorkspace,
  candidatePkgKey: string,
  store: LoadedPatchStore,
): Promise<void> {
  const existingAttachedPluginIds = new Set<string>();
  const resolvedCandidateDir = candidateWs.rootDir ? resolve(candidateWs.rootDir) : null;

  for (const attachedId of store.registry.attachedLabs) {
    const attachedPatch = store.patchMap.get(attachedId);
    if (!attachedPatch) continue;
    // Same <field>.<namespace>/<name> package is replaced/upgraded in place, so skip self-collision
    if (formatPackageKey(attachedPatch.identity) === candidatePkgKey) continue;
    if (
      attachedPatch.plugins?.workspaceDir &&
      resolve(attachedPatch.plugins.workspaceDir) !== resolvedCandidateDir
    ) {
      const otherWs = await loadWorkspace(attachedPatch.plugins.workspaceDir, {
        includeAttachedLabs: false,
      });
      for (const cid of otherWs.customChainIds) existingAttachedPluginIds.add(`chain:${cid}`);
      for (const sid of otherWs.customStageIds) existingAttachedPluginIds.add(`stage:${sid}`);
      for (const kid of otherWs.customCheckIds) existingAttachedPluginIds.add(`check:${kid}`);
    }
  }

  for (const cid of candidateWs.customChainIds) {
    if (existingAttachedPluginIds.has(`chain:${cid}`)) {
      throw new CliConfigError(
        `Cannot attach "${candidatePkgKey}": custom chain "${cid}" collides with an already-attached lab.`,
        1,
      );
    }
  }
  for (const sid of candidateWs.customStageIds) {
    if (existingAttachedPluginIds.has(`stage:${sid}`)) {
      throw new CliConfigError(
        `Cannot attach "${candidatePkgKey}": custom stage "${sid}" collides with an already-attached lab.`,
        1,
      );
    }
  }
  for (const kid of candidateWs.customCheckIds) {
    if (existingAttachedPluginIds.has(`check:${kid}`)) {
      throw new CliConfigError(
        `Cannot attach "${candidatePkgKey}": custom reality check "${kid}" collides with an already-attached lab.`,
        1,
      );
    }
  }
}

export async function runPatchAttachCommand(options: AttachLabOptions): Promise<
  CommandOutcome<{
    readonly ok: boolean;
    readonly patch: BcasPatch;
    readonly createdNew: boolean;
    readonly upgradedFromId: string | null;
    readonly attachedLabs: readonly string[];
    readonly conflicts: readonly PatchConflict[];
  }>
> {
  const store = loadPatchStore(options.registryDir);
  let targetPatch: BcasPatch;
  let createdNew = false;

  const resolvedTargetDir = resolve(options.target);
  const isDirectoryTarget =
    existsSync(resolvedTargetDir) && statSync(resolvedTargetDir).isDirectory();

  if (isDirectoryTarget) {
    // Case 1: target is a scientist's lab workspace directory path
    const ws = await loadWorkspace(resolvedTargetDir, { includeAttachedLabs: false });
    const resolvedId = resolveNewPatchIdentity({
      patchKind: "lab",
      existingIds: store.registry.patches.map((p) => p.id),
      explicitId: options.id,
      field: options.field,
      namespace: options.namespace,
      name: options.name,
      version: options.version,
      author: options.author,
      orcid: options.orcid,
      fallbackName: ws.config.name || basename(resolvedTargetDir),
      workspaceIdentity: ws.config.identity,
    });

    const targetPkgKey = formatPackageKey(resolvedId.identity);
    await assertNoPluginIdCollisions(ws, targetPkgKey, store);

    const baseRes = resolvePatchStack(
      createDefaultSettings(),
      store.patchMap,
      store.registry.activePatchId,
    );
    let cand = applySettingsPatch(baseRes.settings, readWorkspaceBaselinePatch(resolvedTargetDir));
    if (options.sets && options.sets.length > 0) {
      cand = applySetOverrides(cand, options.sets, ws).settings;
    }
    const settingsPatch = diffSettingsToPatch(baseRes.settings, cand);
    const plugins = buildPluginAttachmentFromWorkspace(ws);
    const prov = getGitProvenance(resolvedTargetDir);

    targetPatch = createBcasPatch({
      identity: resolvedId.identity,
      patchKind: "lab",
      status: "experimental",
      basePatchId: store.registry.activePatchId,
      title: options.title?.trim() || `${ws.config.name} (Lab Extension)`,
      description: `Attached lab workspace at ${resolvedTargetDir}`,
      createdAt: new Date().toISOString(),
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      gitSha: prov.gitSha,
      settingsPatch,
      ...(plugins ? { plugins } : {}),
    });

    const fileName = patchIdToFilename(targetPatch.id);
    writeJsonAtomic(join(store.registryDir, fileName), targetPatch);
    createdNew = !store.patchMap.has(targetPatch.id);
  } else {
    // Case 2: target is an existing registered lab patch reference (canonical ID, #digest pin, package shorthand, or unambiguous name)
    const resolved = resolveRefOrThrow(options.target, store);
    const existing = resolved.patch;
    if (existing.patchKind !== "lab") {
      throw new CliConfigError(
        `Patch "${existing.id}" is a core patch, not a lab patch. Use "bcas patch use ${existing.id}" instead.`,
        2,
      );
    }
    if (existing.plugins?.workspaceDir) {
      const ws = await loadWorkspace(existing.plugins.workspaceDir, { includeAttachedLabs: false });
      await assertNoPluginIdCollisions(ws, formatPackageKey(existing.identity), store);
    }
    targetPatch = existing;
  }

  const nextPatchMap = new Map(store.patchMap);
  nextPatchMap.set(targetPatch.id, targetPatch);

  // Same-package SemVer upgrade: replace any other attached version of `<field>.<namespace>/<name>` cleanly
  const targetPkgKey = formatPackageKey(targetPatch.identity);
  let upgradedFromId: string | null = null;
  let nextAttachedLabs: string[];
  if (store.registry.attachedLabs.includes(targetPatch.id)) {
    nextAttachedLabs = [...store.registry.attachedLabs];
  } else {
    let replaced = false;
    nextAttachedLabs = store.registry.attachedLabs.map((attachedId) => {
      const attachedPatch = store.patchMap.get(attachedId);
      if (attachedPatch && formatPackageKey(attachedPatch.identity) === targetPkgKey) {
        upgradedFromId = attachedId;
        replaced = true;
        return targetPatch.id;
      }
      return attachedId;
    });
    if (!replaced) {
      nextAttachedLabs.push(targetPatch.id);
    }
  }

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
    upgradedFromId
      ? `Upgraded attached lab "${upgradedFromId}" -> "${formatShortRef(targetPatch)}" onto active patch "${store.registry.activePatchId}".`
      : `Attached lab patch "${formatShortRef(targetPatch)}" onto active patch "${store.registry.activePatchId}".`,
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
      upgradedFromId,
      attachedLabs: nextAttachedLabs,
      conflicts: resolved.conflicts,
    },
  };
}

export function runPatchDetachCommand(
  labRef: string,
  options?: { readonly registryDir?: string | undefined },
): CommandOutcome<{
  readonly ok: boolean;
  readonly detachedId: string;
  readonly wasAttached: boolean;
  readonly attachedLabs: readonly string[];
}> {
  const store = loadPatchStore(options?.registryDir);
  const resolved = resolveRefOrThrow(labRef, store);
  const labId = resolved.canonicalId;
  const wasAttached = store.registry.attachedLabs.includes(labId);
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
  patchRef: string,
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
  const patch = resolveRefOrThrow(patchRef, store).patch;
  const patchId = patch.id;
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
