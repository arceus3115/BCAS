/**
 * Declarative BCAS Patch & Lab-Extension System (`@bcas/core/patches`).
 *
 * Unifies two workflows under a single acyclic patch lineage model:
 *  1. Sequential core version patches (`v104` -> `v105` -> `v106` ...) with explicit
 *     `activePatchId` / `stablePatchId` pointers and safe one-step rollback.
 *  2. Scientist lab versions (`patchKind: "lab"`), which extend the exact same `BcasPatch`
 *     format with optional workspace plugin attachments (`chains/`, `stages/`, `checks/`),
 *     enabling clean attach, detach, and removal without mutating core code.
 *
 * Strictly zero runtime dependencies and zero `node:*` imports (full Web Worker parity).
 */

import { createDefaultSettings, SETTINGS_SCHEMA_VERSION, validateWorldConfig } from "./schema.ts";
import type { SettingsDocument, ValidationIssue, ValidationResult, WorldParams } from "./types.ts";

export const PATCH_FORMAT_VERSION = 1;
export const PATCH_REGISTRY_FORMAT_VERSION = 1;

export type PatchKind = "core" | "lab";
export type PatchStatus = "stable" | "experimental" | "deprecated";

export interface BcasSettingsPatch {
  readonly world?:
    | {
        readonly p?: Readonly<Record<string, unknown>> | undefined;
        readonly ext?: Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined;
        readonly cohort?: Readonly<Record<string, unknown>> | undefined;
      }
    | undefined;
  readonly enroll?: Readonly<Record<string, unknown>> | undefined;
  readonly select?: Readonly<Record<string, unknown>> | undefined;
  readonly measure?: Readonly<Record<string, unknown>> | undefined;
  readonly analysis?: Readonly<Record<string, unknown>> | undefined;
  readonly interv?: Readonly<Record<string, unknown>> | undefined;
  readonly stages?: Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined;
}

export interface PatchPluginAttachment {
  readonly workspaceDir: string;
  readonly chains: readonly string[];
  readonly stages: readonly string[];
  readonly checks: readonly string[];
  readonly pluginHashes: Readonly<Record<string, string>>;
}

export interface PatchVerificationRecord {
  readonly verified: boolean;
  readonly populationN: number;
  readonly seed: number;
  readonly passCount: number;
  readonly warnCount: number;
  readonly failCount: number;
  readonly totalCount: number;
  readonly verifiedAt: string;
  readonly runId?: string | null | undefined;
}

export interface BcasPatch {
  readonly kind: "bcas-patch";
  readonly formatVersion: number;
  readonly id: string;
  readonly patchKind: PatchKind;
  readonly status: PatchStatus;
  readonly basePatchId: string | null;
  readonly title: string;
  readonly description: string;
  readonly createdAt: string;
  readonly schemaVersion: number;
  readonly gitSha?: string | null | undefined;
  readonly protected?: boolean | undefined;
  readonly settingsPatch: BcasSettingsPatch;
  readonly plugins?: PatchPluginAttachment | undefined;
  readonly verification?: PatchVerificationRecord | undefined;
}

export interface PatchRegistryEntry {
  readonly id: string;
  readonly patchKind: PatchKind;
  readonly status: PatchStatus;
  readonly basePatchId: string | null;
  readonly title: string;
  readonly createdAt: string;
  readonly file: string;
  readonly protected?: boolean | undefined;
  readonly verified?: boolean | undefined;
  readonly workspaceDir?: string | undefined;
}

export interface PatchRegistryDocument {
  readonly kind: "bcas-patch-registry";
  readonly formatVersion: number;
  readonly activePatchId: string;
  readonly stablePatchId: string;
  readonly attachedLabs: readonly string[];
  readonly patches: readonly PatchRegistryEntry[];
}

export interface PatchCycleReport {
  readonly hasCycle: boolean;
  readonly cycles: readonly (readonly string[])[];
}

export interface PatchConflict {
  readonly keyPath: string;
  readonly previousPatchId: string;
  readonly overridingPatchId: string;
  readonly previousValue: unknown;
  readonly overridingValue: unknown;
}

export interface AttachedPluginLayer {
  readonly patchId: string;
  readonly attachment: PatchPluginAttachment;
}

export interface PatchResolutionResult {
  readonly activePatchId: string;
  readonly lineage: readonly string[];
  readonly attachedLabs: readonly string[];
  readonly appliedOrder: readonly string[];
  readonly settings: SettingsDocument;
  readonly attachedPlugins: readonly AttachedPluginLayer[];
  readonly conflicts: readonly PatchConflict[];
  readonly validation: ValidationResult;
}

export interface PatchDiffChange {
  readonly path: string;
  readonly from: unknown;
  readonly to: unknown;
}

export interface PatchDiffReport {
  readonly fromId: string;
  readonly toId: string;
  readonly paramChanges: readonly PatchDiffChange[];
  readonly extChanges: readonly PatchDiffChange[];
  readonly stageChanges: readonly PatchDiffChange[];
  readonly totalChanges: number;
}

export class PatchCycleError extends Error {
  readonly report: PatchCycleReport;

  constructor(message: string, report: PatchCycleReport) {
    super(message);
    this.name = "PatchCycleError";
    this.report = report;
  }
}

export class PatchResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PatchResolutionError";
  }
}

const PATCH_ID_RE = /^[a-z0-9][a-z0-9._:@/-]{0,63}$/;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validate patch identifier syntax (lowercase alphanumerics, `.`, `_`, `:`, `@`, `/`, `-`). */
export function isValidPatchId(id: string): boolean {
  return typeof id === "string" && PATCH_ID_RE.test(id) && !id.includes("..");
}

/** Sanitize an arbitrary string into a safe filesystem filename stem for `<stem>.patch.json`. */
export function patchIdToFilename(id: string): string {
  return `${id.replace(/[^a-z0-9._-]+/gi, "__")}.patch.json`;
}

/** Validate a `BcasPatch` document strictly. */
export function validatePatch(raw: unknown): ValidationResult {
  const issues: ValidationIssue[] = [];
  const push = (path: string, code: string, message: string): void => {
    issues.push({ path, code, message, severity: "error" });
  };

  if (!isPlainRecord(raw)) {
    push("", "INVALID_TYPE", "Patch document must be a JSON object.");
    return { valid: false, issues };
  }
  if (raw.kind !== "bcas-patch") {
    push("kind", "INVALID_KIND", 'Patch document must have kind = "bcas-patch".');
  }
  if (
    typeof raw.formatVersion !== "number" ||
    !Number.isInteger(raw.formatVersion) ||
    raw.formatVersion < 1
  ) {
    push("formatVersion", "INVALID_VERSION", "Patch formatVersion must be a positive integer.");
  }
  if (typeof raw.id !== "string" || !isValidPatchId(raw.id)) {
    push("id", "INVALID_PATCH_ID", `Invalid patch id "${String(raw.id)}".`);
  }
  if (raw.patchKind !== "core" && raw.patchKind !== "lab") {
    push("patchKind", "INVALID_PATCH_KIND", 'patchKind must be "core" or "lab".');
  }
  if (raw.status !== "stable" && raw.status !== "experimental" && raw.status !== "deprecated") {
    push("status", "INVALID_STATUS", 'status must be "stable", "experimental", or "deprecated".');
  }
  if (
    raw.basePatchId !== null &&
    (typeof raw.basePatchId !== "string" || !isValidPatchId(raw.basePatchId))
  ) {
    push("basePatchId", "INVALID_BASE_ID", "basePatchId must be null or a valid patch id.");
  }
  if (typeof raw.id === "string" && raw.basePatchId === raw.id) {
    push("basePatchId", "SELF_CYCLE", `Patch "${raw.id}" cannot list itself as basePatchId.`);
  }
  if (typeof raw.title !== "string" || raw.title.trim().length === 0) {
    push("title", "MISSING_TITLE", "Patch title must be a non-empty string.");
  }
  if (typeof raw.description !== "string") {
    push("description", "INVALID_DESCRIPTION", "Patch description must be a string.");
  }
  if (typeof raw.createdAt !== "string" || raw.createdAt.trim().length === 0) {
    push("createdAt", "MISSING_CREATED_AT", "Patch createdAt must be an ISO timestamp string.");
  }
  if (
    typeof raw.schemaVersion !== "number" ||
    !Number.isInteger(raw.schemaVersion) ||
    raw.schemaVersion < 1
  ) {
    push("schemaVersion", "INVALID_SCHEMA_VERSION", "schemaVersion must be a positive integer.");
  }
  if (!isPlainRecord(raw.settingsPatch)) {
    push("settingsPatch", "INVALID_SETTINGS_PATCH", "settingsPatch must be a plain object.");
  }
  if (raw.plugins !== undefined) {
    if (!isPlainRecord(raw.plugins)) {
      push("plugins", "INVALID_PLUGINS", "plugins must be an object when present.");
    } else {
      if (typeof raw.plugins.workspaceDir !== "string" || raw.plugins.workspaceDir.length === 0) {
        push("plugins.workspaceDir", "INVALID_WORKSPACE_DIR", "plugins.workspaceDir is required.");
      }
      for (const field of ["chains", "stages", "checks"] as const) {
        const list = raw.plugins[field];
        if (!Array.isArray(list) || !list.every((item) => typeof item === "string")) {
          push(`plugins.${field}`, "INVALID_PLUGIN_LIST", `plugins.${field} must be string[].`);
        }
      }
      if (!isPlainRecord(raw.plugins.pluginHashes)) {
        push("plugins.pluginHashes", "INVALID_PLUGIN_HASHES", "plugins.pluginHashes must be map.");
      }
    }
  }
  if (raw.verification !== undefined) {
    if (!isPlainRecord(raw.verification)) {
      push("verification", "INVALID_VERIFICATION", "verification must be an object when present.");
    } else {
      if (typeof raw.verification.verified !== "boolean") {
        push("verification.verified", "INVALID_TYPE", "verification.verified must be boolean.");
      }
      for (const numKey of [
        "populationN",
        "seed",
        "passCount",
        "warnCount",
        "failCount",
        "totalCount",
      ] as const) {
        const val = raw.verification[numKey];
        if (typeof val !== "number" || !Number.isFinite(val) || val < 0) {
          push(`verification.${numKey}`, "INVALID_NUMBER", `verification.${numKey} must be >= 0.`);
        }
      }
    }
  }

  return { valid: issues.length === 0, issues };
}

/** Detect cycles across patch `basePatchId` lineage edges. */
export function detectPatchCycles(patches: ReadonlyMap<string, BcasPatch>): PatchCycleReport {
  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const seen = new Set<string>();

  const dfs = (id: string): void => {
    color.set(id, 1);
    stack.push(id);
    const patch = patches.get(id);
    const parentId = patch?.basePatchId ?? null;
    if (parentId !== null && patches.has(parentId)) {
      const state = color.get(parentId) ?? 0;
      if (state === 1) {
        const idx = stack.indexOf(parentId);
        if (idx >= 0) {
          const cycle = [...stack.slice(idx), parentId];
          const key = cycle.join("->");
          if (!seen.has(key)) {
            seen.add(key);
            cycles.push(cycle);
          }
        }
      } else if (state === 0) {
        dfs(parentId);
      }
    }
    stack.pop();
    color.set(id, 2);
  };

  for (const id of patches.keys()) {
    if ((color.get(id) ?? 0) === 0) {
      dfs(id);
    }
  }
  return { hasCycle: cycles.length > 0, cycles };
}

function diffShallow(
  base: Readonly<Record<string, unknown>>,
  cand: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(cand)) {
    if (JSON.stringify(base[key]) !== JSON.stringify(cand[key])) {
      out[key] = structuredClone(cand[key]);
    }
  }
  return out;
}

/**
 * Compute a minimal declarative `BcasSettingsPatch` transforming `base` into `candidate`.
 */
export function diffSettingsToPatch(
  base: SettingsDocument,
  candidate: SettingsDocument,
  options?: { readonly includeN?: boolean | undefined },
): BcasSettingsPatch {
  const pDiff = diffShallow(
    base.world.p as unknown as Record<string, unknown>,
    candidate.world.p as unknown as Record<string, unknown>,
  );
  if (!options?.includeN && pDiff.N === candidate.world.p.N) {
    delete pDiff.N;
  }

  const extDiff: Record<string, Record<string, unknown>> = {};
  if (candidate.world.ext) {
    for (const [chainId, params] of Object.entries(candidate.world.ext)) {
      const baseChain = base.world.ext?.[chainId] ?? {};
      const d = diffShallow(baseChain, params);
      if (Object.keys(d).length > 0) {
        extDiff[chainId] = d;
      }
    }
  }

  const cohortDiff = diffShallow(
    base.world.cohort as unknown as Record<string, unknown>,
    candidate.world.cohort as unknown as Record<string, unknown>,
  );

  const worldOut: {
    p?: Record<string, unknown>;
    ext?: Record<string, Record<string, unknown>>;
    cohort?: Record<string, unknown>;
  } = {};
  if (Object.keys(pDiff).length > 0) worldOut.p = pDiff;
  if (Object.keys(extDiff).length > 0) worldOut.ext = extDiff;
  if (Object.keys(cohortDiff).length > 0) worldOut.cohort = cohortDiff;

  const enrollDiff = diffShallow(
    base.enroll as unknown as Record<string, unknown>,
    candidate.enroll as unknown as Record<string, unknown>,
  );
  const selectDiff = diffShallow(
    base.select as unknown as Record<string, unknown>,
    candidate.select as unknown as Record<string, unknown>,
  );
  const measureDiff = diffShallow(
    base.measure as unknown as Record<string, unknown>,
    candidate.measure as unknown as Record<string, unknown>,
  );
  const analysisDiff = diffShallow(
    base.analysis as unknown as Record<string, unknown>,
    candidate.analysis as unknown as Record<string, unknown>,
  );
  const intervDiff = diffShallow(
    base.interv as unknown as Record<string, unknown>,
    candidate.interv as unknown as Record<string, unknown>,
  );

  const stagesDiff: Record<string, Record<string, unknown>> = {};
  if (candidate.stages) {
    for (const [stageId, stageCfg] of Object.entries(candidate.stages)) {
      const baseStage = base.stages?.[stageId] ?? {};
      const d = diffShallow(baseStage, stageCfg);
      if (Object.keys(d).length > 0) {
        stagesDiff[stageId] = d;
      }
    }
  }

  return {
    ...(Object.keys(worldOut).length > 0 ? { world: worldOut } : {}),
    ...(Object.keys(enrollDiff).length > 0 ? { enroll: enrollDiff } : {}),
    ...(Object.keys(selectDiff).length > 0 ? { select: selectDiff } : {}),
    ...(Object.keys(measureDiff).length > 0 ? { measure: measureDiff } : {}),
    ...(Object.keys(analysisDiff).length > 0 ? { analysis: analysisDiff } : {}),
    ...(Object.keys(intervDiff).length > 0 ? { interv: intervDiff } : {}),
    ...(Object.keys(stagesDiff).length > 0 ? { stages: stagesDiff } : {}),
  };
}

function mergeRecordMut(
  target: Record<string, unknown>,
  patch: Readonly<Record<string, unknown>>,
): void {
  for (const [key, val] of Object.entries(patch)) {
    if (isPlainRecord(val) && isPlainRecord(target[key])) {
      mergeRecordMut(target[key] as Record<string, unknown>, val);
    } else {
      target[key] = structuredClone(val);
    }
  }
}

/**
 * Purely apply a `BcasSettingsPatch` onto a `SettingsDocument` clone without mutating inputs.
 * Automatically preserves `ad`/`adx` mutual exclusion if a patch toggles only one of them to `true`.
 */
export function applySettingsPatch(
  base: SettingsDocument,
  patch: BcasSettingsPatch,
): SettingsDocument {
  const next = structuredClone(base);

  if (patch.world?.p) {
    const pTarget = next.world.p as unknown as Record<string, unknown>;
    const pPatch = patch.world.p;
    for (const [key, val] of Object.entries(pPatch)) {
      pTarget[key] = structuredClone(val);
    }
    if (pPatch.adx === true && !("ad" in pPatch)) {
      next.world.p.ad = false;
    } else if (pPatch.ad === true && !("adx" in pPatch)) {
      next.world.p.adx = false;
    }
  }

  if (patch.world?.ext) {
    const nextExt: Record<string, Record<string, number | boolean | string>> = {};
    if (next.world.ext) {
      for (const [chainId, vals] of Object.entries(next.world.ext)) {
        nextExt[chainId] = { ...vals };
      }
    }
    for (const [chainId, vals] of Object.entries(patch.world.ext)) {
      const existing = nextExt[chainId] ?? {};
      for (const [k, v] of Object.entries(vals)) {
        if (typeof v === "number" || typeof v === "boolean" || typeof v === "string") {
          existing[k] = v;
        }
      }
      nextExt[chainId] = existing;
    }
    next.world.ext = nextExt;
  }

  if (patch.world?.cohort) {
    mergeRecordMut(next.world.cohort as unknown as Record<string, unknown>, patch.world.cohort);
  }
  if (patch.enroll) {
    mergeRecordMut(next.enroll as unknown as Record<string, unknown>, patch.enroll);
  }
  if (patch.select) {
    mergeRecordMut(next.select as unknown as Record<string, unknown>, patch.select);
  }
  if (patch.measure) {
    mergeRecordMut(next.measure as unknown as Record<string, unknown>, patch.measure);
  }
  if (patch.analysis) {
    mergeRecordMut(next.analysis as unknown as Record<string, unknown>, patch.analysis);
  }
  if (patch.interv) {
    mergeRecordMut(next.interv as unknown as Record<string, unknown>, patch.interv);
  }
  if (patch.stages) {
    const nextStages: Record<string, Record<string, unknown>> = {};
    if (next.stages) {
      for (const [stageId, cfg] of Object.entries(next.stages)) {
        nextStages[stageId] = structuredClone(cfg);
      }
    }
    for (const [stageId, cfg] of Object.entries(patch.stages)) {
      const existing = nextStages[stageId] ?? {};
      mergeRecordMut(existing, cfg);
      nextStages[stageId] = existing;
    }
    next.stages = nextStages;
  }

  return next;
}

function collectPatchKeyPaths(patch: BcasSettingsPatch): Map<string, unknown> {
  const out = new Map<string, unknown>();
  if (patch.world?.p) {
    for (const [k, v] of Object.entries(patch.world.p)) {
      out.set(`world.p.${k}`, v);
    }
  }
  if (patch.world?.ext) {
    for (const [chainId, vals] of Object.entries(patch.world.ext)) {
      for (const [k, v] of Object.entries(vals)) {
        out.set(`world.ext.${chainId}.${k}`, v);
      }
    }
  }
  if (patch.world?.cohort) {
    for (const [k, v] of Object.entries(patch.world.cohort)) {
      out.set(`world.cohort.${k}`, v);
    }
  }
  for (const section of ["enroll", "select", "measure", "analysis", "interv"] as const) {
    const block = patch[section];
    if (!block) continue;
    for (const [k, v] of Object.entries(block)) {
      out.set(`${section}.${k}`, v);
    }
  }
  if (patch.stages) {
    for (const [stageId, cfg] of Object.entries(patch.stages)) {
      for (const [k, v] of Object.entries(cfg)) {
        out.set(`stages.${stageId}.${k}`, v);
      }
    }
  }
  return out;
}

/**
 * Resolve the lineage of `activePatchId` (from root -> activePatchId) plus any
 * `attachedLabIds` in deterministic order onto `rootSettings`, detecting cycles and
 * cross-lab parameter conflicts.
 */
export function resolvePatchStack(
  rootSettings: SettingsDocument,
  patchMap: ReadonlyMap<string, BcasPatch>,
  activePatchId: string,
  attachedLabIds: readonly string[] = [],
): PatchResolutionResult {
  const cycleReport = detectPatchCycles(patchMap);
  if (cycleReport.hasCycle) {
    throw new PatchCycleError(
      `Circular patch lineage detected: ${cycleReport.cycles.map((c) => c.join(" -> ")).join("; ")}`,
      cycleReport,
    );
  }

  if (!patchMap.has(activePatchId)) {
    throw new PatchResolutionError(`Active patch "${activePatchId}" does not exist in registry.`);
  }

  // Build lineage chain from root -> activePatchId
  const revLineage: string[] = [];
  let cursor: string | null = activePatchId;
  const visited = new Set<string>();
  while (cursor !== null) {
    if (visited.has(cursor)) {
      throw new PatchCycleError(`Cycle encountered while resolving "${activePatchId}".`, {
        hasCycle: true,
        cycles: [[...revLineage, cursor]],
      });
    }
    visited.add(cursor);
    const patch = patchMap.get(cursor);
    if (!patch) {
      throw new PatchResolutionError(
        `Missing base patch "${cursor}" required by lineage of "${activePatchId}".`,
      );
    }
    revLineage.push(cursor);
    cursor = patch.basePatchId;
  }
  const lineage = revLineage.reverse();

  let resolved = structuredClone(rootSettings);
  const appliedOrder: string[] = [];
  const attachedPlugins: AttachedPluginLayer[] = [];

  for (const id of lineage) {
    const patch = patchMap.get(id);
    if (!patch) continue;
    resolved = applySettingsPatch(resolved, patch.settingsPatch);
    appliedOrder.push(id);
    if (patch.plugins) {
      attachedPlugins.push({ patchId: id, attachment: patch.plugins });
    }
  }

  // Compose attached lab patches on top of activePatchId, tracking cross-lab conflicts
  const labKeyOwners = new Map<string, { readonly patchId: string; readonly value: unknown }>();
  const conflicts: PatchConflict[] = [];
  const appliedLabs: string[] = [];

  for (const labId of attachedLabIds) {
    const labPatch = patchMap.get(labId);
    if (!labPatch) {
      throw new PatchResolutionError(`Attached lab patch "${labId}" does not exist in registry.`);
    }
    if (labPatch.patchKind !== "lab") {
      throw new PatchResolutionError(
        `Patch "${labId}" has patchKind="${labPatch.patchKind}"; only "lab" patches may be attached.`,
      );
    }
    const keys = collectPatchKeyPaths(labPatch.settingsPatch);
    for (const [keyPath, value] of keys.entries()) {
      const prev = labKeyOwners.get(keyPath);
      if (prev && JSON.stringify(prev.value) !== JSON.stringify(value)) {
        conflicts.push({
          keyPath,
          previousPatchId: prev.patchId,
          overridingPatchId: labId,
          previousValue: prev.value,
          overridingValue: value,
        });
      }
      labKeyOwners.set(keyPath, { patchId: labId, value });
    }

    resolved = applySettingsPatch(resolved, labPatch.settingsPatch);
    appliedLabs.push(labId);
    appliedOrder.push(labId);
    if (labPatch.plugins) {
      attachedPlugins.push({ patchId: labId, attachment: labPatch.plugins });
    }
  }

  const validation = validateWorldConfig(resolved.world);

  return {
    activePatchId,
    lineage,
    attachedLabs: appliedLabs,
    appliedOrder,
    settings: resolved,
    attachedPlugins,
    conflicts,
    validation,
  };
}

/**
 * Compute a structured diff between the resolved settings of two registered patches.
 */
export function diffPatches(
  fromId: string,
  toId: string,
  patchMap: ReadonlyMap<string, BcasPatch>,
  rootSettings: SettingsDocument = createDefaultSettings(),
): PatchDiffReport {
  const fromRes = resolvePatchStack(rootSettings, patchMap, fromId);
  const toRes = resolvePatchStack(rootSettings, patchMap, toId);

  const paramChanges: PatchDiffChange[] = [];
  const fromP = fromRes.settings.world.p as unknown as Record<string, unknown>;
  const toP = toRes.settings.world.p as unknown as Record<string, unknown>;
  const allPKeys = new Set([...Object.keys(fromP), ...Object.keys(toP)]);
  for (const key of [...allPKeys].sort()) {
    if (JSON.stringify(fromP[key]) !== JSON.stringify(toP[key])) {
      paramChanges.push({ path: `world.p.${key}`, from: fromP[key], to: toP[key] });
    }
  }

  const extChanges: PatchDiffChange[] = [];
  const fromExt = fromRes.settings.world.ext ?? {};
  const toExt = toRes.settings.world.ext ?? {};
  const allChainIds = new Set([...Object.keys(fromExt), ...Object.keys(toExt)]);
  for (const chainId of [...allChainIds].sort()) {
    const aChain = fromExt[chainId] ?? {};
    const bChain = toExt[chainId] ?? {};
    const keys = new Set([...Object.keys(aChain), ...Object.keys(bChain)]);
    for (const k of [...keys].sort()) {
      if (JSON.stringify(aChain[k]) !== JSON.stringify(bChain[k])) {
        extChanges.push({ path: `world.ext.${chainId}.${k}`, from: aChain[k], to: bChain[k] });
      }
    }
  }

  const stageChanges: PatchDiffChange[] = [];
  for (const section of ["enroll", "select", "measure", "analysis", "interv"] as const) {
    const aSec = fromRes.settings[section] as unknown as Record<string, unknown>;
    const bSec = toRes.settings[section] as unknown as Record<string, unknown>;
    const keys = new Set([...Object.keys(aSec), ...Object.keys(bSec)]);
    for (const k of [...keys].sort()) {
      if (JSON.stringify(aSec[k]) !== JSON.stringify(bSec[k])) {
        stageChanges.push({ path: `${section}.${k}`, from: aSec[k], to: bSec[k] });
      }
    }
  }

  return {
    fromId,
    toId,
    paramChanges,
    extChanges,
    stageChanges,
    totalChanges: paramChanges.length + extChanges.length + stageChanges.length,
  };
}

/**
 * Allocate the next sequential core patch version ID (`v104`, `v105` -> `v106`).
 */
export function allocateNextCorePatchId(existingIds: readonly string[], minVersion = 104): string {
  let maxVer = minVersion - 1;
  for (const id of existingIds) {
    const match = /^v(\d+)$/.exec(id);
    if (match?.[1]) {
      const num = Number.parseInt(match[1], 10);
      if (Number.isSafeInteger(num) && num > maxVer) {
        maxVer = num;
      }
    }
  }
  return `v${maxVer + 1}`;
}

/**
 * Validate a `PatchRegistryDocument` and confirm its pointers (`activePatchId`, `stablePatchId`,
 * `attachedLabs`) reference valid entries.
 */
export function validatePatchRegistry(raw: unknown): ValidationResult {
  const issues: ValidationIssue[] = [];
  const push = (path: string, code: string, message: string): void => {
    issues.push({ path, code, message, severity: "error" });
  };

  if (!isPlainRecord(raw)) {
    push("", "INVALID_TYPE", "Patch registry must be a JSON object.");
    return { valid: false, issues };
  }
  if (raw.kind !== "bcas-patch-registry") {
    push("kind", "INVALID_KIND", 'Registry must have kind = "bcas-patch-registry".');
  }
  if (
    typeof raw.formatVersion !== "number" ||
    !Number.isInteger(raw.formatVersion) ||
    raw.formatVersion < 1
  ) {
    push("formatVersion", "INVALID_VERSION", "formatVersion must be a positive integer.");
  }
  if (!Array.isArray(raw.patches)) {
    push("patches", "INVALID_PATCHES", "patches must be an array.");
    return { valid: false, issues };
  }

  const byId = new Map<string, PatchRegistryEntry>();
  for (let i = 0; i < raw.patches.length; i++) {
    const entry = raw.patches[i];
    if (!isPlainRecord(entry)) {
      push(`patches[${i}]`, "INVALID_ENTRY", "Patch registry entry must be an object.");
      continue;
    }
    const id = entry.id;
    if (typeof id !== "string" || !isValidPatchId(id)) {
      push(`patches[${i}].id`, "INVALID_PATCH_ID", `Invalid patch id "${String(id)}".`);
      continue;
    }
    if (byId.has(id)) {
      push(`patches[${i}].id`, "DUPLICATE_PATCH_ID", `Duplicate patch id "${id}".`);
    }
    if (entry.patchKind !== "core" && entry.patchKind !== "lab") {
      push(`patches[${i}].patchKind`, "INVALID_PATCH_KIND", 'patchKind must be "core" or "lab".');
    }
    if (
      entry.status !== "stable" &&
      entry.status !== "experimental" &&
      entry.status !== "deprecated"
    ) {
      push(`patches[${i}].status`, "INVALID_STATUS", "Invalid patch status.");
    }
    if (typeof entry.file !== "string" || entry.file.length === 0) {
      push(`patches[${i}].file`, "MISSING_FILE", "Patch registry entry must specify file.");
    }
    byId.set(id, entry as unknown as PatchRegistryEntry);
  }

  if (typeof raw.activePatchId !== "string" || !byId.has(raw.activePatchId)) {
    push(
      "activePatchId",
      "UNKNOWN_ACTIVE_PATCH",
      `activePatchId "${String(raw.activePatchId)}" not found in registry.`,
    );
  }
  if (typeof raw.stablePatchId !== "string" || !byId.has(raw.stablePatchId)) {
    push(
      "stablePatchId",
      "UNKNOWN_STABLE_PATCH",
      `stablePatchId "${String(raw.stablePatchId)}" not found in registry.`,
    );
  } else {
    const stableEntry = byId.get(raw.stablePatchId);
    if (stableEntry && stableEntry.status !== "stable") {
      push(
        "stablePatchId",
        "STABLE_NOT_MARKED_STABLE",
        `stablePatchId "${raw.stablePatchId}" must have status="stable".`,
      );
    }
  }

  if (!Array.isArray(raw.attachedLabs)) {
    push("attachedLabs", "INVALID_ATTACHED_LABS", "attachedLabs must be a string[].");
  } else {
    const seenLabs = new Set<string>();
    for (let i = 0; i < raw.attachedLabs.length; i++) {
      const labId = raw.attachedLabs[i];
      if (typeof labId !== "string" || !byId.has(labId)) {
        push(
          `attachedLabs[${i}]`,
          "UNKNOWN_LAB_PATCH",
          `Attached lab "${String(labId)}" not found in registry.`,
        );
        continue;
      }
      if (seenLabs.has(labId)) {
        push(`attachedLabs[${i}]`, "DUPLICATE_ATTACHED_LAB", `Lab "${labId}" attached twice.`);
      }
      seenLabs.add(labId);
      const labEntry = byId.get(labId);
      if (labEntry && labEntry.patchKind !== "lab") {
        push(
          `attachedLabs[${i}]`,
          "NOT_A_LAB_PATCH",
          `Attached patch "${labId}" must have patchKind="lab".`,
        );
      }
    }
  }

  return { valid: issues.length === 0, issues };
}

/**
 * Helper to create a `PatchRegistryEntry` summary from a full `BcasPatch`.
 */
export function patchToRegistryEntry(patch: BcasPatch, file?: string): PatchRegistryEntry {
  return {
    id: patch.id,
    patchKind: patch.patchKind,
    status: patch.status,
    basePatchId: patch.basePatchId,
    title: patch.title,
    createdAt: patch.createdAt,
    file: file ?? patchIdToFilename(patch.id),
    ...(patch.protected ? { protected: true } : {}),
    ...(patch.verification?.verified !== undefined
      ? { verified: patch.verification.verified }
      : {}),
    ...(patch.plugins?.workspaceDir ? { workspaceDir: patch.plugins.workspaceDir } : {}),
  };
}

/**
 * Build the canonical `v104` and `v105` core patches plus initial registry from live defaults.
 * `v104` disables the three v20 early-dementia chains (`stroke`, `lewy`, `ftld`);
 * `v105` builds on `v104` and re-enables them (`stroke`, `lewy`, `ftld` = true -> 12/12 PASS).
 */
export function createBuiltinCorePatches(createdAt = "2026-12-05T00:00:00.000Z"): {
  readonly patches: readonly BcasPatch[];
  readonly registry: PatchRegistryDocument;
} {
  const v104Patch: BcasPatch = {
    kind: "bcas-patch",
    formatVersion: PATCH_FORMAT_VERSION,
    id: "v104",
    patchKind: "core",
    status: "stable",
    basePatchId: null,
    title: "Buckner Lab v104 Locked Baseline",
    description:
      "Historical v104 baseline (AgingBrain_Simulator_v104_261115; 11/12 reality checks, dem6569 known puzzle 0.72%).",
    createdAt: "2026-11-15T00:00:00.000Z",
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    protected: true,
    settingsPatch: {
      world: {
        p: {
          stroke: false,
          lewy: false,
          ftld: false,
        } satisfies Partial<WorldParams>,
      },
    },
    verification: {
      verified: true,
      populationN: 120_000,
      seed: 7,
      passCount: 11,
      warnCount: 1,
      failCount: 0,
      totalCount: 12,
      verifiedAt: "2026-11-15T00:00:00.000Z",
    },
  };

  const v105Patch: BcasPatch = {
    kind: "bcas-patch",
    formatVersion: PATCH_FORMAT_VERSION,
    id: "v105",
    patchKind: "core",
    status: "stable",
    basePatchId: "v104",
    title: "Early-Onset & Non-AD Dementia Chains (12/12 Checks)",
    description:
      "Adds clinical stroke, Lewy body (alpha-synuclein), and FTLD/early-onset non-AD chains, lifting dem6569 from 0.72% to 1.71% (12/12 PASS).",
    createdAt,
    schemaVersion: SETTINGS_SCHEMA_VERSION,
    protected: true,
    settingsPatch: {
      world: {
        p: {
          stroke: true,
          lewy: true,
          ftld: true,
        } satisfies Partial<WorldParams>,
      },
    },
    verification: {
      verified: true,
      populationN: 120_000,
      seed: 7,
      passCount: 12,
      warnCount: 0,
      failCount: 0,
      totalCount: 12,
      verifiedAt: createdAt,
    },
  };

  const patches: readonly BcasPatch[] = [v104Patch, v105Patch];
  const registry: PatchRegistryDocument = {
    kind: "bcas-patch-registry",
    formatVersion: PATCH_REGISTRY_FORMAT_VERSION,
    activePatchId: "v105",
    stablePatchId: "v105",
    attachedLabs: [],
    patches: patches.map((p) => patchToRegistryEntry(p)),
  };

  return { patches, registry };
}
