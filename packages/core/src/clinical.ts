/**
 * Clinical cognition composite (`g`), MMSE, CDR-SB, MCI / Dementia / CDR staging,
 * behavioral floor transform, rare-variant clinical rules, and Northwestern SuperAger
 * (`nwRule`) classification matching v104.
 * Strictly zero runtime dependencies.
 */

import {
  RARE_VARIANT_GENES,
  RARE_VARIANT_LEAD_YEARS,
  RARE_VARIANT_ONSET_MEAN,
  RARE_VARIANT_ONSET_SD,
  RARE_VARIANT_TAU_K_MULT,
  RARE_VARIANT_TAU_MAX_MULT,
  type WorldDerivatives,
} from "./baseline.ts";
import { clamp } from "./math.ts";
import { DEFAULT_RARE_VARIANT_MORTALITY } from "./mortality.ts";
import type { CdrGlobalScore, CdrStage, RareVariantCode, WorldParams } from "./types.ts";

/** Numeric clinical stage codes stored in `StudyYearSnapshot.clinicalStage`. */
export const ClinicalStageCode = {
  UNIMPAIRED: 0,
  MCI: 1,
  DEMENTIA: 2,
} as const;

export type ClinicalStageCode = (typeof ClinicalStageCode)[keyof typeof ClinicalStageCode];

/** Numeric CDR global stage codes stored in `StudyYearSnapshot.cdrStage` (`Uint8Array`). */
export const CdrStageCode = {
  UNIMPAIRED: 0,
  VERY_MILD: 1,
  MILD: 2,
  MODERATE: 3,
  SEVERE: 4,
} as const;

export type CdrStageCode = (typeof CdrStageCode)[keyof typeof CdrStageCode];

const CDR_GLOBAL_BY_CODE: readonly CdrGlobalScore[] = [0, 0.5, 1, 2, 3];
const CDR_LABEL_BY_CODE: readonly CdrStage[] = [
  "unimpaired",
  "very_mild",
  "mild",
  "moderate",
  "severe",
];

/** Global cognition composite `g` from unfloored episodic, speed, and executive SD scores. */
export function computeGlobalCognition(mem: number, spd: number, exe: number): number {
  return (mem + spd + exe) / 3;
}

/**
 * Evaluate persistent dementia criterion: triggers permanently once `g <= demThresh` (`-2.3 SD`)
 * and decline from AD-free age-40 baseline `g0 - g >= demDecline` (`1.2 SD`).
 */
export function isDementiaTriggered(
  g: number,
  g0: number,
  demThresh: number,
  demDecline: number,
  alreadyDemented = false,
): boolean {
  return alreadyDemented || (g <= demThresh && g0 - g >= demDecline);
}

/**
 * Map unfloored global cognition `g` to whole-point MMSE `[0, 30]` matching v104 (`mmseMid = 3.4`).
 */
export function computeMmse(g: number, mmseMid: number): number {
  const raw = 30 - 30 / (1 + Math.exp((mmseMid + g) / 0.75));
  return clamp(Math.round(raw), 0, 30);
}

/**
 * Allocation-free scalar CDR-SB `[0, 18]` in half-point steps from unfloored `g`, `g0`, and `dem`.
 */
export function computeCdrSbScalar(
  g: number,
  g0: number,
  dem: boolean,
  cdrW: number,
  cdrS: number,
  cdrL: number,
  cdrLin: boolean,
  demThresh: number,
  demDecline: number,
): number {
  const below = demThresh - g;
  if (!dem) {
    const sv = Math.min(below, g0 - g - demDecline);
    return 0.5 * Math.round(5 * Math.exp(Math.min(0, sv) / cdrW));
  }
  const posBelow = Math.max(0, below);
  if (cdrLin) {
    return 0.5 * Math.round(2 * Math.min(18, 3 + cdrL * posBelow));
  }
  return 0.5 * Math.round(2 * (3 + 15 * (1 - Math.exp(-posBelow / cdrS))));
}

/**
 * Compute CDR-SB `[0, 18]` from world parameters (and optional precomputed derivatives).
 */
export function computeCdrSb(
  g: number,
  g0: number,
  dem: boolean,
  params: Pick<WorldParams, "demThresh" | "demDecline" | "cdrMci" | "cdr9" | "cdrLin">,
  derivatives?: Pick<WorldDerivatives, "cdrW" | "cdrS" | "cdrL" | "cdrLin">,
): number {
  const cdrW = derivatives?.cdrW ?? Math.max(0.02, params.cdrMci) / Math.LN10;
  const cdrS = derivatives?.cdrS ?? Math.max(0.02, params.cdr9) / Math.log(15 / 9);
  const cdrLin = derivatives?.cdrLin ?? params.cdrLin !== false;
  const cdrL = derivatives?.cdrL ?? 6 / Math.max(0.02, params.cdr9);
  return computeCdrSbScalar(
    g,
    g0,
    dem,
    cdrW,
    cdrS,
    cdrL,
    cdrLin,
    params.demThresh,
    params.demDecline,
  );
}

/** Map CDR Sum of Boxes (`0..18`) to global CDR score (`0 | 0.5 | 1 | 2 | 3`). */
export function getCdrGlobalScore(cdrSb: number): CdrGlobalScore {
  if (cdrSb <= 0) return 0;
  if (cdrSb <= 4) return 0.5;
  if (cdrSb <= 9) return 1;
  if (cdrSb <= 15.5) return 2;
  return 3;
}

/** Map CDR Sum of Boxes (`0..18`) to compact integer code (`0..4`) for `Uint8Array` storage. */
export function getCdrStageCode(cdrSb: number): CdrStageCode {
  if (cdrSb <= 0) return CdrStageCode.UNIMPAIRED;
  if (cdrSb <= 4) return CdrStageCode.VERY_MILD;
  if (cdrSb <= 9) return CdrStageCode.MILD;
  if (cdrSb <= 15.5) return CdrStageCode.MODERATE;
  return CdrStageCode.SEVERE;
}

/** Map CDR Sum of Boxes (`0..18`) to human-readable `CdrStage` label. */
export function getCdrStage(cdrSb: number): CdrStage {
  return CDR_LABEL_BY_CODE[getCdrStageCode(cdrSb)] ?? "unimpaired";
}

/** Convert a compact `CdrStageCode` (`0..4`) back to its `CdrGlobalScore` (`0 | 0.5 | 1 | 2 | 3`). */
export function cdrStageCodeToGlobalScore(code: number): CdrGlobalScore {
  return CDR_GLOBAL_BY_CODE[code] ?? 0;
}

/** Convert a compact `CdrStageCode` (`0..4`) back to its `CdrStage` label. */
export function cdrStageCodeToLabel(code: number): CdrStage {
  return CDR_LABEL_BY_CODE[code] ?? "unimpaired";
}

/**
 * Clinical stage matching v104 `stageOf(sb, dem)`:
 * `0` = Unimpaired (`!dem && cdrSb <= 0`), `1` = MCI (`!dem && cdrSb > 0`), `2` = Dementia (`dem`).
 */
export function getClinicalStage(cdrSb: number, dem: boolean): ClinicalStageCode {
  if (dem) return ClinicalStageCode.DEMENTIA;
  return cdrSb > 0 ? ClinicalStageCode.MCI : ClinicalStageCode.UNIMPAIRED;
}

/** True when an individual has MCI (`!dem` and `CDR-SB` in `[0.5, 2.5]`). */
export function isMci(cdrSb: number, dem: boolean): boolean {
  return !dem && cdrSb >= 0.5 && cdrSb <= 2.5;
}

/**
 * Apply soft behavioral floor (`flr(s0, x)`) to expressed cognitive/motivation domain outputs
 * strictly after clinical staging (`g`, dementia, MMSE, and CDR-SB use unfloored domains).
 */
export function applyBehavioralFloor(
  baselineValue: number,
  unflooredValue: number,
  cogFloor: number,
): number {
  if (cogFloor <= 0) return unflooredValue;
  const cfK = cogFloor * 0.5;
  const decline = baselineValue - unflooredValue;
  if (decline <= cfK) return unflooredValue;
  return baselineValue - cfK - cfK * (1 - Math.exp(-(decline - cfK) / cfK));
}

export interface RareVariantClinicalInfo {
  readonly code: RareVariantCode;
  readonly gene: (typeof RARE_VARIANT_GENES)[number] | null;
  readonly meanSymptomOnsetAge: number | null;
  readonly sdSymptomOnsetAge: number | null;
  readonly amyloidLeadYears: number;
  readonly tauKMultiplier: number;
  readonly tauMaxMultiplier: number;
  readonly addedDementiaMortalityHazard: number;
}

/** Describe clinical and kinetic rules for an autosomal dominant rare variant code (`0..3`). */
export function getRareVariantClinicalInfo(code: RareVariantCode): RareVariantClinicalInfo {
  if (code === 0) {
    return {
      code: 0,
      gene: null,
      meanSymptomOnsetAge: null,
      sdSymptomOnsetAge: null,
      amyloidLeadYears: 0,
      tauKMultiplier: 1,
      tauMaxMultiplier: 1,
      addedDementiaMortalityHazard: 0,
    };
  }
  const idx = code - 1;
  return {
    code,
    gene: RARE_VARIANT_GENES[idx] ?? null,
    meanSymptomOnsetAge: RARE_VARIANT_ONSET_MEAN[idx] ?? null,
    sdSymptomOnsetAge: RARE_VARIANT_ONSET_SD[idx] ?? null,
    amyloidLeadYears: RARE_VARIANT_LEAD_YEARS,
    tauKMultiplier: RARE_VARIANT_TAU_K_MULT,
    tauMaxMultiplier: RARE_VARIANT_TAU_MAX_MULT,
    addedDementiaMortalityHazard: DEFAULT_RARE_VARIANT_MORTALITY,
  };
}

export interface SuperAgerCohortInput {
  readonly count: number;
  readonly alive: Uint8Array;
  readonly age: Int16Array | Float32Array | Float64Array;
  readonly dementia: Uint8Array;
  readonly mem: Float32Array | Float64Array;
  readonly exe: Float32Array | Float64Array;
  readonly sem: Float32Array | Float64Array;
}

export interface SuperAgerBandStats {
  readonly minAge: number;
  readonly maxAge: number;
  readonly count: number;
  readonly exeMean: number;
  readonly exeSd: number;
  readonly semMean: number;
  readonly semSd: number;
}

export interface SuperAgerClassificationResult {
  readonly isSuperAger: Uint8Array;
  readonly refMeanMem: number;
  readonly refSdMem: number;
  readonly memThreshold: number;
  readonly refCount: number;
  readonly eligible80PlusCount: number;
  readonly superAgerCount: number;
  readonly bands: readonly SuperAgerBandStats[];
}

function meanAndSd(values: readonly number[]): { readonly mean: number; readonly sd: number } {
  const n = values.length;
  if (n === 0) return { mean: Number.NaN, sd: Number.NaN };
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += values[i] ?? 0;
  }
  const mean = sum / n;
  if (n < 2) return { mean, sd: 0 };
  let ss = 0;
  for (let i = 0; i < n; i++) {
    const d = (values[i] ?? 0) - mean;
    ss += d * d;
  }
  return { mean, sd: Math.sqrt(ss / n) };
}

/**
 * Harrison & Rogalski Northwestern SuperAger classification (`nwRule`) matching v104:
 * - Living in `studyYear`, aged `>= 80`, dementia-free.
 * - Episodic memory `>= mu_mem(56..66, ND) + saThr * sd_mem(56..66, ND)`.
 * - Executive & semantic memory each `>= mu_5y - 1 * sd_5y` within dementia-free 5-year bands
 *   from 80 (`80-84, 85-89, ...`), merging tail bands with `< 40` people downward.
 */
export function classifySuperAgersNwRule(
  input: SuperAgerCohortInput,
  saThr = 0,
): SuperAgerClassificationResult {
  const { count, alive, age, dementia, mem, exe, sem } = input;
  const refMem: number[] = [];
  const rawBands: number[][] = [];
  let maxBandIdx = -1;

  for (let i = 0; i < count; i++) {
    if (alive[i] !== 1 || dementia[i] === 1) continue;
    const a = age[i] ?? -1;
    if (a >= 56 && a <= 66) {
      const m = mem[i] ?? Number.NaN;
      if (Number.isFinite(m)) refMem.push(m);
    }
    if (a >= 80) {
      const b = Math.floor((a - 80) / 5);
      while (rawBands.length <= b) rawBands.push([]);
      rawBands[b]?.push(i);
      if (b > maxBandIdx) maxBandIdx = b;
    }
  }

  const refStats = meanAndSd(refMem);
  const memThreshold = refStats.mean + saThr * refStats.sd;
  const isSuperAger = new Uint8Array(count);

  // Merge tail bands with < 40 dementia-free individuals downward into the previous band
  const bandRangeLo: number[] = [];
  const bandRangeHi: number[] = [];
  for (let b = 0; b < rawBands.length; b++) {
    bandRangeLo[b] = 80 + b * 5;
    bandRangeHi[b] = 84 + b * 5;
  }
  for (let b = rawBands.length - 1; b >= 1; b--) {
    const members = rawBands[b];
    if (members && members.length > 0 && members.length < 40) {
      const prev = rawBands[b - 1];
      if (prev) {
        for (let k = 0; k < members.length; k++) {
          const idx = members[k];
          if (idx !== undefined) prev.push(idx);
        }
        bandRangeHi[b - 1] = bandRangeHi[b] ?? 84 + b * 5;
        members.length = 0;
      }
    }
  }

  const bands: SuperAgerBandStats[] = [];
  let eligible80PlusCount = 0;
  let superAgerCount = 0;

  for (let b = 0; b <= maxBandIdx; b++) {
    const members = rawBands[b];
    if (!members || members.length === 0) continue;
    const exeVals: number[] = [];
    const semVals: number[] = [];
    for (let k = 0; k < members.length; k++) {
      const idx = members[k];
      if (idx === undefined) continue;
      const ev = exe[idx] ?? Number.NaN;
      const sv = sem[idx] ?? Number.NaN;
      if (Number.isFinite(ev)) exeVals.push(ev);
      if (Number.isFinite(sv)) semVals.push(sv);
    }
    const exeStats = meanAndSd(exeVals);
    const semStats = meanAndSd(semVals);
    const exeCut = exeStats.mean - exeStats.sd;
    const semCut = semStats.mean - semStats.sd;

    bands.push({
      minAge: bandRangeLo[b] ?? 80 + b * 5,
      maxAge: bandRangeHi[b] ?? 84 + b * 5,
      count: members.length,
      exeMean: exeStats.mean,
      exeSd: exeStats.sd,
      semMean: semStats.mean,
      semSd: semStats.sd,
    });

    eligible80PlusCount += members.length;
    if (!Number.isFinite(memThreshold)) continue;

    for (let k = 0; k < members.length; k++) {
      const idx = members[k];
      if (idx === undefined) continue;
      const mv = mem[idx] ?? Number.NaN;
      const ev = exe[idx] ?? Number.NaN;
      const sv = sem[idx] ?? Number.NaN;
      if (mv >= memThreshold && ev >= exeCut && sv >= semCut) {
        isSuperAger[idx] = 1;
        superAgerCount++;
      }
    }
  }

  return {
    isSuperAger,
    refMeanMem: refStats.mean,
    refSdMem: refStats.sd,
    memThreshold,
    refCount: refMem.length,
    eligible80PlusCount,
    superAgerCount,
    bands,
  };
}
