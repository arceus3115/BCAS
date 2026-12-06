/**
 * Zero-cycle persistent storage helpers for `configs/patches/` (`registry.json` + `*.patch.json`).
 * Imported by `patch.ts`, `config.ts`, `workspace.ts`, and `dev-server.ts`.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type BcasPatch,
  createBuiltinCorePatches,
  createDefaultSettings,
  type PatchRegistryDocument,
  type PatchResolutionResult,
  patchIdToFilename,
  resolvePatchStack,
  validatePatch,
  validatePatchRegistry,
} from "@bcas/core";

export const DEFAULT_PATCH_REGISTRY_DIR = fileURLToPath(
  new URL("../../../configs/patches", import.meta.url),
);

export const PATCH_REGISTRY_FILENAME = "registry.json";

export interface LoadedPatchStore {
  readonly registryDir: string;
  readonly registryPath: string;
  readonly registry: PatchRegistryDocument;
  readonly patchMap: ReadonlyMap<string, BcasPatch>;
}

/** Resolve active patch registry dir (`overrideDir` > `BCAS_PATCH_DIR` > `configs/patches`). */
export function resolvePatchRegistryDir(overrideDir?: string): string {
  if (overrideDir && overrideDir.trim().length > 0) {
    return resolve(overrideDir);
  }
  const envDir = process.env.BCAS_PATCH_DIR;
  if (envDir && envDir.trim().length > 0) {
    return resolve(envDir);
  }
  return DEFAULT_PATCH_REGISTRY_DIR;
}

export function writeJsonAtomic(filePath: string, data: unknown): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

/**
 * Ensure `registryDir` has `registry.json` and built-in `v104`/`v105` patch files.
 * Idempotent: never overwrites an existing registry.
 */
export function ensurePatchRegistry(registryDir?: string): string {
  const dir = resolvePatchRegistryDir(registryDir);
  const regPath = join(dir, PATCH_REGISTRY_FILENAME);
  if (existsSync(regPath)) {
    return dir;
  }
  mkdirSync(dir, { recursive: true });
  const { patches, registry } = createBuiltinCorePatches();
  for (const patch of patches) {
    const patchPath = join(dir, patchIdToFilename(patch.id));
    if (!existsSync(patchPath)) {
      writeJsonAtomic(patchPath, patch);
    }
  }
  writeJsonAtomic(regPath, registry);
  return dir;
}

/** Load and validate `registry.json` and every referenced `.patch.json` file. */
export function loadPatchStore(registryDir?: string): LoadedPatchStore {
  const dir = ensurePatchRegistry(registryDir);
  const regPath = join(dir, PATCH_REGISTRY_FILENAME);

  let rawReg: unknown;
  try {
    rawReg = JSON.parse(readFileSync(regPath, "utf8"));
  } catch (err) {
    throw new Error(
      `Failed to parse patch registry (${regPath}): ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const regVal = validatePatchRegistry(rawReg);
  if (!regVal.valid) {
    const first = regVal.issues[0];
    throw new Error(
      `Invalid patch registry (${regPath}): ${first?.path ?? ""} ${first?.message ?? "unknown error"}`,
    );
  }

  const registry = rawReg as PatchRegistryDocument;
  const patchMap = new Map<string, BcasPatch>();

  for (const entry of registry.patches) {
    const patchFile = join(dir, entry.file);
    if (!existsSync(patchFile)) {
      throw new Error(
        `Missing patch file "${entry.file}" referenced by patch "${entry.id}" in ${regPath}.`,
      );
    }
    let rawPatch: unknown;
    try {
      rawPatch = JSON.parse(readFileSync(patchFile, "utf8"));
    } catch (err) {
      throw new Error(
        `Failed to parse patch file (${patchFile}): ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const patchVal = validatePatch(rawPatch);
    if (!patchVal.valid) {
      const first = patchVal.issues[0];
      throw new Error(
        `Invalid patch file (${patchFile}): ${first?.path ?? ""} ${first?.message ?? "unknown error"}`,
      );
    }
    const patch = rawPatch as BcasPatch;
    if (patch.id !== entry.id) {
      throw new Error(
        `Patch file (${patchFile}) declares id="${patch.id}" but registry expects "${entry.id}".`,
      );
    }
    patchMap.set(patch.id, patch);
  }

  return { registryDir: dir, registryPath: regPath, registry, patchMap };
}

export function savePatchRegistry(registryPath: string, registry: PatchRegistryDocument): void {
  const val = validatePatchRegistry(registry);
  if (!val.valid) {
    const first = val.issues[0];
    throw new Error(
      `Refusing to save invalid patch registry: ${first?.path ?? ""} ${first?.message ?? "unknown error"}`,
    );
  }
  writeJsonAtomic(registryPath, registry);
}

/** Resolve active `SettingsDocument`, lineage, attached plugins, and conflicts from disk. */
export function resolveActivePatchStack(registryDir?: string): {
  readonly store: LoadedPatchStore;
  readonly resolution: PatchResolutionResult;
} {
  const store = loadPatchStore(registryDir);
  const resolution = resolvePatchStack(
    createDefaultSettings(),
    store.patchMap,
    store.registry.activePatchId,
    store.registry.attachedLabs,
  );
  return { store, resolution };
}

/** Return attached lab workspace directories in attachment order (metadata-only, safe if plugin broken). */
export function getAttachedLabWorkspaceDirs(registryDir?: string): readonly {
  readonly patchId: string;
  readonly workspaceDir: string;
}[] {
  const dir = resolvePatchRegistryDir(registryDir);
  const regPath = join(dir, PATCH_REGISTRY_FILENAME);
  if (!existsSync(regPath)) return [];
  try {
    const store = loadPatchStore(dir);
    const out: { readonly patchId: string; readonly workspaceDir: string }[] = [];
    for (const labId of store.registry.attachedLabs) {
      const patch = store.patchMap.get(labId);
      const wsDir = patch?.plugins?.workspaceDir;
      if (wsDir && wsDir.trim().length > 0) {
        out.push({ patchId: labId, workspaceDir: resolve(wsDir) });
      }
    }
    return out;
  } catch {
    return [];
  }
}
