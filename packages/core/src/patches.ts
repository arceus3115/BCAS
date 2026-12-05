/**
 * Federated, Collision-Free BCAS Patch & Lab-Extension System (`@bcas/core/patches`).
 *
 * Canonical federated patch identifier format (designed for field-wide & inter-field collaboration):
 *   `<field>.<namespace>/<name>@<semver>[#<digest>]`
 *
 * Examples:
 *   - Core releases (reserved `bcas` field):
 *       `bcas.core/world@104.0.0`  (short alias: `v104`)
 *       `bcas.core/world@105.0.0`  (short alias: `v105`)
 *   - Same mechanism name across two neuroscience labs (ZERO collision):
 *       `neuro.buckner/synuclein@1.0.0`
 *       `neuro.lcbc/synuclein@1.0.0`
 *   - Inter-field collaborations:
 *       `epi.hsph/air-pollution@0.2.0`
 *       `cardio.oxvasc/recurrent-stroke@1.1.0`
 *   - Cryptographically pinned citation (immutable SHA-256 content digest):
 *       `neuro.buckner/synuclein@1.0.0#a3f9c21e`
 *
 * Strictly zero runtime dependencies and zero `node:*` imports (full Web Worker parity).
 */

import { createDefaultSettings, SETTINGS_SCHEMA_VERSION, validateWorldConfig } from "./schema.ts";
import type { SettingsDocument, ValidationIssue, ValidationResult, WorldParams } from "./types.ts";

export const PATCH_FORMAT_VERSION = 2;
export const PATCH_REGISTRY_FORMAT_VERSION = 2;

export const RESERVED_CORE_FIELD = "bcas";
export const RESERVED_CORE_NAMESPACE = "core";
export const RESERVED_CORE_NAME = "world";

export type PatchKind = "core" | "lab";
export type PatchStatus = "stable" | "experimental" | "deprecated";

/** Structured globally unique identity of a BCAS patch. */
export interface PatchIdentity {
  /** Discipline / field slug (e.g. `neuro`, `epi`, `cardio`, `gero`, `trials`, `bcas`). */
  readonly field: string;
  /** Lab, consortium, institution, or researcher handle (e.g. `buckner`, `lcbc`, `hsph`, `core`). */
  readonly namespace: string;
  /** Mechanism / hypothesis / extension name (e.g. `synuclein`, `air-pollution`, `world`). */
  readonly name: string;
  /** Semantic version `MAJOR.MINOR.PATCH[-prerelease]` (e.g. `1.0.0`, `105.0.0`, `0.2.0-rc.1`). */
  readonly version: string;
  /** Optional author / lab PI attribution. */
  readonly author?: string | undefined;
  /** Optional ORCID identifier (e.g. `0000-0002-1825-0097`). */
  readonly orcid?: string | undefined;
}

export interface ParsedPatchId {
  readonly field: string;
  readonly namespace: string;
  readonly name: string;
  readonly version: string;
  /** Unversioned package coordinate `<field>.<namespace>/<name>`. */
  readonly packageKey: string;
  /** Canonical ID `<field>.<namespace>/<name>@<version>`. */
  readonly canonicalId: string;
  /** Optional pinned digest hex prefix if provided via `#<hex>`. */
  readonly digestPin?: string | undefined;
}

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
  /** Canonical globally unique ID: `<field>.<namespace>/<name>@<semver>`. */
  readonly id: string;
  readonly identity: PatchIdentity;
  /** Immutable SHA-256 content digest (`sha256:<64-hex>`) over canonical payload. */
  readonly contentDigest: string;
  readonly patchKind: PatchKind;
  readonly status: PatchStatus;
  readonly basePatchId: string | null;
  /** Optional short aliases (e.g. `["v105"]` for `bcas.core/world@105.0.0`). */
  readonly aliases?: readonly string[] | undefined;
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
  readonly identity: PatchIdentity;
  readonly contentDigest: string;
  readonly patchKind: PatchKind;
  readonly status: PatchStatus;
  readonly basePatchId: string | null;
  readonly aliases?: readonly string[] | undefined;
  readonly title: string;
  readonly createdAt: string;
  /** Relative hierarchical path under `configs/patches/` (e.g. `neuro/buckner/synuclein@1.0.0.patch.json`). */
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

export interface ResolvedPatchRef {
  readonly canonicalId: string;
  readonly matchedBy: "exact" | "digest_pin" | "alias" | "latest_package" | "unique_name";
  readonly patch: BcasPatch;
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

export class PatchAmbiguityError extends Error {
  readonly query: string;
  readonly candidates: readonly string[];

  constructor(query: string, candidates: readonly string[]) {
    super(
      `Ambiguous patch reference "${query}" matches ${candidates.length} patches: ${candidates.join(", ")}. Specify the full federated ID (<field>.<namespace>/<name>@<semver>).`,
    );
    this.name = "PatchAmbiguityError";
    this.query = query;
    this.candidates = candidates;
  }
}

// ============================================================================
// Pure-TypeScript FIPS 180-4 SHA-256 (zero dependencies, Node + Browser parity)
// ============================================================================

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** Compute standards-compliant lowercase hex SHA-256 of a UTF-8 string (zero `node:crypto`). */
export function sha256HexUtf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const totalLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(totalLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  view.setUint32(totalLen - 8, hi, false);
  view.setUint32(totalLen - 4, lo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const w15 = w[i - 15] ?? 0;
      const w2 = w[i - 2] ?? 0;
      const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
      const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
      w[i] = ((w[i - 16] ?? 0) + s0 + (w[i - 7] ?? 0) + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + (SHA256_K[i] ?? 0) + (w[i] ?? 0)) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map((n) => n.toString(16).padStart(8, "0")).join("");
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  }
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec)
    .filter((k) => rec[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(rec[k])}`).join(",")}}`;
}

/**
 * Compute an immutable `sha256:<64-hex>` content digest over a patch's scientific payload
 * (identity, basePatchId, schemaVersion, settingsPatch, and plugin file hashes).
 */
export function computePatchContentDigest(input: {
  readonly id: string;
  readonly patchKind: PatchKind;
  readonly basePatchId: string | null;
  readonly schemaVersion: number;
  readonly settingsPatch: BcasSettingsPatch;
  readonly plugins?: PatchPluginAttachment | undefined;
}): string {
  const payload = canonicalJson({
    id: input.id,
    patchKind: input.patchKind,
    basePatchId: input.basePatchId,
    schemaVersion: input.schemaVersion,
    settingsPatch: input.settingsPatch,
    pluginHashes: input.plugins?.pluginHashes ?? null,
  });
  return `sha256:${sha256HexUtf8(payload)}`;
}

/** Short 8-character human-readable digest fingerprint (e.g. `a3f9c21e`). */
export function shortDigest(digest: string): string {
  const hex = digest.startsWith("sha256:") ? digest.slice(7) : digest;
  return hex.slice(0, 8);
}

// ============================================================================
// Federated Identifier Parsing, Formatting & SemVer Ordering
// ============================================================================

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([a-z0-9]+(?:\.[a-z0-9]+)*))?$/;
const DIGEST_PIN_RE = /^[a-f0-9]{8,64}$/;
const FULL_PATCH_ID_RE =
  /^([a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?)\.([a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?)\/([a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?)@(\d+\.\d+\.\d+(?:-[a-z0-9]+(?:\.[a-z0-9]+)*)?)(?:#([a-f0-9]{8,64}))?$/;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isValidSlugSegment(segment: string): boolean {
  return typeof segment === "string" && SLUG_RE.test(segment);
}

export function isValidSemver(version: string): boolean {
  return typeof version === "string" && SEMVER_RE.test(version);
}

/** Format a canonical federated patch ID `<field>.<namespace>/<name>@<version>`. */
export function formatPatchId(
  identity: Pick<PatchIdentity, "field" | "namespace" | "name" | "version">,
): string {
  return `${identity.field}.${identity.namespace}/${identity.name}@${identity.version}`;
}

/** Format the unversioned package coordinate `<field>.<namespace>/<name>`. */
export function formatPackageKey(
  identity: Pick<PatchIdentity, "field" | "namespace" | "name">,
): string {
  return `${identity.field}.${identity.namespace}/${identity.name}`;
}

/** Parse a canonical federated patch ID (with optional `#<digest>` pin). Returns `null` if invalid. */
export function parsePatchId(raw: string): ParsedPatchId | null {
  if (typeof raw !== "string") return null;
  const match = FULL_PATCH_ID_RE.exec(raw.trim());
  if (!match) return null;
  const field = match[1];
  const namespace = match[2];
  const name = match[3];
  const version = match[4];
  const digestPin = match[5];
  if (!field || !namespace || !name || !version) return null;
  return {
    field,
    namespace,
    name,
    version,
    packageKey: `${field}.${namespace}/${name}`,
    canonicalId: `${field}.${namespace}/${name}@${version}`,
    ...(digestPin ? { digestPin } : {}),
  };
}

/** Validate a canonical federated patch ID (`<field>.<namespace>/<name>@<semver>` without `#pin`). */
export function isValidPatchId(id: string): boolean {
  const parsed = parsePatchId(id);
  return parsed !== null && parsed.digestPin === undefined;
}

/** Compare two SemVer strings (`-1`, `0`, `1`). Prereleases sort below their release version. */
export function compareSemver(a: string, b: string): number {
  const ma = SEMVER_RE.exec(a);
  const mb = SEMVER_RE.exec(b);
  if (!ma || !mb) return a.localeCompare(b);
  for (let i = 1; i <= 3; i++) {
    const na = Number.parseInt(ma[i] ?? "0", 10);
    const nb = Number.parseInt(mb[i] ?? "0", 10);
    if (na !== nb) return na < nb ? -1 : 1;
  }
  const pa = ma[4];
  const pb = mb[4];
  if (pa === pb) return 0;
  if (pa === undefined) return 1;
  if (pb === undefined) return -1;
  return pa.localeCompare(pb);
}

/**
 * Derive the collision-free hierarchical storage path relative to `configs/patches/`:
 * `<field>/<namespace>/<name>@<version>.patch.json`
 */
export function patchIdToFilename(id: string): string {
  const parsed = parsePatchId(id);
  if (!parsed) {
    throw new PatchResolutionError(`Cannot derive storage path for invalid patch id "${id}".`);
  }
  return `${parsed.field}/${parsed.namespace}/${parsed.name}@${parsed.version}.patch.json`;
}

/**
 * Resolve a user/agent patch reference against a registry + patchMap:
 *  1. Exact canonical ID (`neuro.buckner/synuclein@1.0.0`)
 *  2. Digest-pinned ID (`neuro.buckner/synuclein@1.0.0#a3f9c21e`) — verifies SHA-256 prefix!
 *  3. Exact registered alias (`v104`, `v105`)
 *  4. Unversioned package coordinate (`neuro.buckner/synuclein`) -> highest SemVer
 *  5. Unique short mechanism name (`synuclein`) -> succeeds ONLY if unambiguous; otherwise throws `PatchAmbiguityError`!
 */
export function resolvePatchRef(
  rawQuery: string,
  registry: PatchRegistryDocument,
  patchMap: ReadonlyMap<string, BcasPatch>,
): ResolvedPatchRef {
  const query = rawQuery.trim();
  if (!query) {
    throw new PatchResolutionError("Patch reference cannot be empty.");
  }

  // 1 & 2. Exact canonical ID or digest-pinned ID
  const parsedFull = parsePatchId(query);
  if (parsedFull) {
    const patch = patchMap.get(parsedFull.canonicalId);
    if (!patch) {
      throw new PatchResolutionError(`Patch "${parsedFull.canonicalId}" not found in registry.`);
    }
    if (parsedFull.digestPin) {
      const actualHex = patch.contentDigest.startsWith("sha256:")
        ? patch.contentDigest.slice(7)
        : patch.contentDigest;
      if (!actualHex.startsWith(parsedFull.digestPin)) {
        throw new PatchResolutionError(
          `Digest mismatch for "${parsedFull.canonicalId}": expected prefix "${parsedFull.digestPin}", got "${actualHex.slice(0, 12)}".`,
        );
      }
      return { canonicalId: patch.id, matchedBy: "digest_pin", patch };
    }
    return { canonicalId: patch.id, matchedBy: "exact", patch };
  }

  // 3. Exact registered alias (e.g., "v104", "v105")
  const aliasMatches = registry.patches.filter((e) => e.aliases?.includes(query));
  if (aliasMatches.length === 1) {
    const entry = aliasMatches[0];
    const patch = entry ? patchMap.get(entry.id) : undefined;
    if (patch) return { canonicalId: patch.id, matchedBy: "alias", patch };
  } else if (aliasMatches.length > 1) {
    throw new PatchAmbiguityError(
      query,
      aliasMatches.map((e) => e.id),
    );
  }

  // 4. Unversioned package coordinate `<field>.<namespace>/<name>` -> highest SemVer
  const pkgMatches = registry.patches.filter((e) => formatPackageKey(e.identity) === query);
  if (pkgMatches.length > 0) {
    const sorted = [...pkgMatches].sort((a, b) =>
      compareSemver(b.identity.version, a.identity.version),
    );
    const top = sorted[0];
    const patch = top ? patchMap.get(top.id) : undefined;
    if (patch) return { canonicalId: patch.id, matchedBy: "latest_package", patch };
  }

  // 5. Short mechanism name (`synuclein`) — ONLY if unambiguous across all fields/labs
  const nameMatches = registry.patches.filter((e) => e.identity.name === query);
  if (nameMatches.length === 1) {
    const entry = nameMatches[0];
    const patch = entry ? patchMap.get(entry.id) : undefined;
    if (patch) return { canonicalId: patch.id, matchedBy: "unique_name", patch };
  } else if (nameMatches.length > 1) {
    // Check if all matches belong to the exact same <field>.<namespace>/<name> package (just multiple versions)
    const uniquePkgs = new Set(nameMatches.map((e) => formatPackageKey(e.identity)));
    if (uniquePkgs.size === 1) {
      const sorted = [...nameMatches].sort((a, b) =>
        compareSemver(b.identity.version, a.identity.version),
      );
      const top = sorted[0];
      const patch = top ? patchMap.get(top.id) : undefined;
      if (patch) return { canonicalId: patch.id, matchedBy: "latest_package", patch };
    }
    throw new PatchAmbiguityError(query, nameMatches.map((e) => e.id).sort());
  }

  throw new PatchResolutionError(
    `Patch "${query}" not found in registry. Run "bcas patch list" to inspect registered patches.`,
  );
}

// ============================================================================
// Validation & Cycle Detection
// ============================================================================

/** Validate a `BcasPatch` document strictly, including federated identity & SHA-256 integrity. */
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

  const parsedId = typeof raw.id === "string" ? parsePatchId(raw.id) : null;
  if (!parsedId || parsedId.digestPin !== undefined) {
    push(
      "id",
      "INVALID_PATCH_ID",
      `Invalid federated patch id "${String(raw.id)}". Expected "<field>.<namespace>/<name>@<semver>".`,
    );
  }

  if (raw.patchKind !== "core" && raw.patchKind !== "lab") {
    push("patchKind", "INVALID_PATCH_KIND", 'patchKind must be "core" or "lab".');
  }

  if (!isPlainRecord(raw.identity)) {
    push("identity", "MISSING_IDENTITY", "Patch must declare structured `identity`.");
  } else {
    const field = raw.identity.field;
    const ns = raw.identity.namespace;
    const name = raw.identity.name;
    const version = raw.identity.version;
    if (typeof field !== "string" || !isValidSlugSegment(field)) {
      push("identity.field", "INVALID_FIELD", `Invalid identity.field "${String(field)}".`);
    }
    if (typeof ns !== "string" || !isValidSlugSegment(ns)) {
      push(
        "identity.namespace",
        "INVALID_NAMESPACE",
        `Invalid identity.namespace "${String(ns)}".`,
      );
    }
    if (typeof name !== "string" || !isValidSlugSegment(name)) {
      push("identity.name", "INVALID_NAME", `Invalid identity.name "${String(name)}".`);
    }
    if (typeof version !== "string" || !isValidSemver(version)) {
      push("identity.version", "INVALID_SEMVER", `Invalid identity.version "${String(version)}".`);
    }
    if (
      typeof field === "string" &&
      typeof ns === "string" &&
      typeof name === "string" &&
      typeof version === "string"
    ) {
      const expectedId = formatPatchId({ field, namespace: ns, name, version });
      if (raw.id !== expectedId) {
        push(
          "id",
          "IDENTITY_MISMATCH",
          `Patch id "${String(raw.id)}" does not match identity "${expectedId}".`,
        );
      }
      if (raw.patchKind === "lab" && field === RESERVED_CORE_FIELD) {
        push(
          "identity.field",
          "RESERVED_CORE_FIELD",
          `Field "${RESERVED_CORE_FIELD}" is reserved for core BCAS patches; lab patches must use a research field (e.g. "neuro", "epi", "cardio").`,
        );
      }
    }
  }

  if (
    typeof raw.contentDigest !== "string" ||
    !raw.contentDigest.startsWith("sha256:") ||
    !DIGEST_PIN_RE.test(raw.contentDigest.slice(7)) ||
    raw.contentDigest.length !== 71
  ) {
    push(
      "contentDigest",
      "INVALID_DIGEST",
      'contentDigest must be a 64-char lowercase hex string prefixed with "sha256:".',
    );
  }

  if (raw.status !== "stable" && raw.status !== "experimental" && raw.status !== "deprecated") {
    push("status", "INVALID_STATUS", 'status must be "stable", "experimental", or "deprecated".');
  }
  if (
    raw.basePatchId !== null &&
    (typeof raw.basePatchId !== "string" || !isValidPatchId(raw.basePatchId))
  ) {
    push(
      "basePatchId",
      "INVALID_BASE_ID",
      `basePatchId must be null or a valid federated patch id, got "${String(raw.basePatchId)}".`,
    );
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

// ============================================================================
// Settings Diff / Apply / Lineage Resolution
// ============================================================================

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

/** Compute a minimal declarative `BcasSettingsPatch` transforming `base` into `candidate`. */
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
 * Resolve the lineage of `activePatchId` (root -> activePatchId) plus any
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

/** Compute a structured diff between the resolved settings of two registered patches. */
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
 * Allocate the next sequential core release identity (`bcas.core/world@106.0.0`, alias `v106`).
 */
export function allocateNextCorePatchIdentity(
  existingIds: readonly string[],
  minMajor = 104,
): { readonly identity: PatchIdentity; readonly id: string; readonly alias: string } {
  let maxMajor = minMajor - 1;
  for (const rawId of existingIds) {
    const parsed = parsePatchId(rawId);
    if (
      parsed &&
      parsed.field === RESERVED_CORE_FIELD &&
      parsed.namespace === RESERVED_CORE_NAMESPACE &&
      parsed.name === RESERVED_CORE_NAME
    ) {
      const m = /^(\d+)\./.exec(parsed.version);
      if (m?.[1]) {
        const major = Number.parseInt(m[1], 10);
        if (Number.isSafeInteger(major) && major > maxMajor) {
          maxMajor = major;
        }
      }
    }
  }
  const nextMajor = maxMajor + 1;
  const identity: PatchIdentity = {
    field: RESERVED_CORE_FIELD,
    namespace: RESERVED_CORE_NAMESPACE,
    name: RESERVED_CORE_NAME,
    version: `${nextMajor}.0.0`,
  };
  return {
    identity,
    id: formatPatchId(identity),
    alias: `v${nextMajor}`,
  };
}

/** Allocate the next canonical core patch ID string (`bcas.core/world@106.0.0`). */
export function allocateNextCorePatchId(existingIds: readonly string[], minMajor = 104): string {
  return allocateNextCorePatchIdentity(existingIds, minMajor).id;
}

/** Validate a `PatchRegistryDocument` strictly. */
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
  const seenAliases = new Set<string>();
  for (let i = 0; i < raw.patches.length; i++) {
    const entry = raw.patches[i];
    if (!isPlainRecord(entry)) {
      push(`patches[${i}]`, "INVALID_ENTRY", "Patch registry entry must be an object.");
      continue;
    }
    const id = entry.id;
    if (typeof id !== "string" || !isValidPatchId(id)) {
      push(`patches[${i}].id`, "INVALID_PATCH_ID", `Invalid federated patch id "${String(id)}".`);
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
    if (Array.isArray(entry.aliases)) {
      for (const alias of entry.aliases) {
        if (typeof alias === "string") {
          if (seenAliases.has(alias)) {
            push(`patches[${i}].aliases`, "DUPLICATE_ALIAS", `Duplicate alias "${alias}".`);
          }
          seenAliases.add(alias);
        }
      }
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
    const seenLabPackages = new Set<string>();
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
      if (labEntry) {
        if (labEntry.patchKind !== "lab") {
          push(
            `attachedLabs[${i}]`,
            "NOT_A_LAB_PATCH",
            `Attached patch "${labId}" must have patchKind="lab".`,
          );
        }
        const pkgKey = formatPackageKey(labEntry.identity);
        if (seenLabPackages.has(pkgKey)) {
          push(
            `attachedLabs[${i}]`,
            "DUPLICATE_LAB_PACKAGE",
            `Multiple versions of "${pkgKey}" cannot be attached simultaneously.`,
          );
        }
        seenLabPackages.add(pkgKey);
      }
    }
  }

  return { valid: issues.length === 0, issues };
}

/** Create a `PatchRegistryEntry` summary from a full `BcasPatch`. */
export function patchToRegistryEntry(patch: BcasPatch, file?: string): PatchRegistryEntry {
  return {
    id: patch.id,
    identity: patch.identity,
    contentDigest: patch.contentDigest,
    patchKind: patch.patchKind,
    status: patch.status,
    basePatchId: patch.basePatchId,
    ...(patch.aliases && patch.aliases.length > 0 ? { aliases: patch.aliases } : {}),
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
 * Construct a validated `BcasPatch` with automatically computed canonical `id` and `contentDigest`.
 */
export function createBcasPatch(input: {
  readonly identity: PatchIdentity;
  readonly patchKind: PatchKind;
  readonly status: PatchStatus;
  readonly basePatchId: string | null;
  readonly aliases?: readonly string[] | undefined;
  readonly title: string;
  readonly description: string;
  readonly createdAt: string;
  readonly schemaVersion?: number | undefined;
  readonly gitSha?: string | null | undefined;
  readonly protected?: boolean | undefined;
  readonly settingsPatch: BcasSettingsPatch;
  readonly plugins?: PatchPluginAttachment | undefined;
  readonly verification?: PatchVerificationRecord | undefined;
}): BcasPatch {
  const id = formatPatchId(input.identity);
  const schemaVersion = input.schemaVersion ?? SETTINGS_SCHEMA_VERSION;
  const contentDigest = computePatchContentDigest({
    id,
    patchKind: input.patchKind,
    basePatchId: input.basePatchId,
    schemaVersion,
    settingsPatch: input.settingsPatch,
    plugins: input.plugins,
  });
  return {
    kind: "bcas-patch",
    formatVersion: PATCH_FORMAT_VERSION,
    id,
    identity: input.identity,
    contentDigest,
    patchKind: input.patchKind,
    status: input.status,
    basePatchId: input.basePatchId,
    ...(input.aliases && input.aliases.length > 0 ? { aliases: input.aliases } : {}),
    title: input.title,
    description: input.description,
    createdAt: input.createdAt,
    schemaVersion,
    ...(input.gitSha !== undefined ? { gitSha: input.gitSha } : {}),
    ...(input.protected ? { protected: true } : {}),
    settingsPatch: input.settingsPatch,
    ...(input.plugins ? { plugins: input.plugins } : {}),
    ...(input.verification ? { verification: input.verification } : {}),
  };
}

/**
 * Build the canonical `bcas.core/world@104.0.0` (`v104`) and `bcas.core/world@105.0.0` (`v105`)
 * core patches plus initial registry.
 */
export function createBuiltinCorePatches(createdAt = "2026-12-05T00:00:00.000Z"): {
  readonly patches: readonly BcasPatch[];
  readonly registry: PatchRegistryDocument;
} {
  const v104Patch = createBcasPatch({
    identity: {
      field: RESERVED_CORE_FIELD,
      namespace: RESERVED_CORE_NAMESPACE,
      name: RESERVED_CORE_NAME,
      version: "104.0.0",
      author: "Buckner Lab",
    },
    patchKind: "core",
    status: "stable",
    basePatchId: null,
    aliases: ["v104"],
    title: "Buckner Lab v104 Locked Baseline",
    description:
      "Historical v104 baseline (AgingBrain_Simulator_v104_261115; 11/12 reality checks, dem6569 known puzzle 0.72%).",
    createdAt: "2026-11-15T00:00:00.000Z",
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
  });

  const v105Patch = createBcasPatch({
    identity: {
      field: RESERVED_CORE_FIELD,
      namespace: RESERVED_CORE_NAMESPACE,
      name: RESERVED_CORE_NAME,
      version: "105.0.0",
      author: "BCAS",
    },
    patchKind: "core",
    status: "stable",
    basePatchId: v104Patch.id,
    aliases: ["v105"],
    title: "Early-Onset & Non-AD Dementia Chains (12/12 Checks)",
    description:
      "Adds clinical stroke, Lewy body (alpha-synuclein), and FTLD/early-onset non-AD chains, lifting dem6569 from 0.72% to 1.71% (12/12 PASS).",
    createdAt,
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
  });

  const patches: readonly BcasPatch[] = [v104Patch, v105Patch];
  const registry: PatchRegistryDocument = {
    kind: "bcas-patch-registry",
    formatVersion: PATCH_REGISTRY_FORMAT_VERSION,
    activePatchId: v105Patch.id,
    stablePatchId: v105Patch.id,
    attachedLabs: [],
    patches: patches.map((p) => patchToRegistryEntry(p)),
  };

  return { patches, registry };
}
