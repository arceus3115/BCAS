/**
 * Alzheimer's disease cascade plugins: `ad_cascade_basic` (`ad`) and
 * `ad_cascade_expanded` (`adx`).
 * At default expanded weights `(xwL=1, xwC=0, xwA=0, xDrv=100)`, untreated and
 * basic trajectories match bit-for-bit while exposing plaque-driven tau rise
 * and pathway splits (`tauLevelWeight`, `tauRiseWeight`, `amyloidWeight`) for trials.
 */

import { clamp } from "../math.ts";
import type { ValidationIssue, WorldConfig, WorldParams } from "../types.ts";
import { type CausalChainPlugin, selectChainParamDefs, validateChainParams } from "./registry.ts";

const SHARED_AD_PARAM_KEYS: readonly (keyof WorldParams)[] = [
  "aPos70",
  "amyDbl",
  "amyFrom",
  "sleepAmy",
  "lag",
  "lagPos",
  "nLag",
  "nLagSD",
  "cLag",
  "cLagSD",
  "adOnsets",
  "amyK",
  "amyNu",
  "amyMax",
  "amyMaxSD",
  "lagSD",
  "lagAge",
  "tauK",
  "tauKSD",
  "tauMax",
  "tauMaxSD",
  "tauE4",
  "tauFem",
  "pAmyX",
  "pAmyK",
  "pTauX",
  "cogTY",
  "amyWMH",
  "tauHipp",
  "amyHipp",
  "tauCtx",
  "amyCtx",
  "tauWB",
  "amyWB",
  "tauMem",
  "amyMem",
  "tauSpd",
  "amySpd",
  "tauExe",
  "amyExe",
  "tauMot",
  "sleepAD",
  "tauSem",
  "semCdr",
  "cogCap",
  "sexAD",
];

const AD_BASIC_PARAMS_SCHEMA = selectChainParamDefs(["ad", ...SHARED_AD_PARAM_KEYS]);
const AD_EXPANDED_PARAMS_SCHEMA = selectChainParamDefs([
  "adx",
  "xwL",
  "xwC",
  "xwA",
  "xDrv",
  ...SHARED_AD_PARAM_KEYS,
]);

/** Richards generalized logistic amyloid PET trajectory (Centiloid). */
export function evaluateRichardsAmyloidCl(
  clBase: number,
  clMax: number,
  amyK: number,
  aNuE: number,
  aNuI: number,
  aMid: number,
  aAdAge: number,
): number {
  return clBase + clMax * (1 + aNuE * Math.exp(-amyK * (aAdAge - aMid))) ** -aNuI;
}

/** Normalized amyloid load `(CL - 12) / 88` clamped to `[0, 1]`. */
export function evaluateAmyloidLoad(cl: number): number {
  return clamp((cl - 12) / 88, 0, 1);
}

/** Logistic AD tau PET trajectory above individual baseline (`SUVR` delta). */
export function evaluateTauLogistic(
  tauMaxDelta: number,
  kT: number,
  tMid: number,
  aAdAge: number,
): number {
  return tauMaxDelta / (1 + Math.exp(-kT * (aAdAge - tMid)));
}

/** Saturation transform `F(D)` for cumulative tau-years `D` (supports legacy `cogTY` and v104 `cogCap`). */
export function evaluateTauTollSaturation(
  cumTauYears: number,
  cogCap: number,
  cTY3: number,
): number {
  if (cumTauYears <= 0) return 0;
  if (cTY3 > 0) {
    const d3 = cumTauYears * cumTauYears * cumTauYears;
    return d3 / (d3 + cTY3);
  }
  return cogCap > 0 ? cogCap * (1 - Math.exp(-cumTauYears / cogCap)) : cumTauYears;
}

/** Plasma pTau217 (`pg/mL`) combining baseline, age slope, saturating amyloid drive, and tau drive. */
export function evaluatePTau217(
  ptauBase: number,
  pAgeRate: number,
  aAgAge: number,
  cl: number,
  af: number,
  pAK: number,
  pAKn: number,
  lnPA: number,
  lnPT: number,
  tad: number,
  tauMaxDelta: number,
): number {
  const afP = pAK > 0 ? (cl > 12 ? clamp((1 - Math.exp(-(cl - 12) / pAK)) / pAKn, 0, 1) : 0) : af;
  const ageTerm = aAgAge > 60 ? pAgeRate * (aAgAge - 60) : 0;
  const tauRatio = tauMaxDelta > 0 ? tad / tauMaxDelta : 0;
  return ptauBase * Math.exp(ageTerm + lnPA * afP + lnPT * tauRatio);
}

function validateAdMutualExclusion(params: WorldParams, issues: ValidationIssue[]): void {
  if (params.ad && params.adx) {
    issues.push({
      path: "p.adx",
      code: "AD_CASCADES_MUTUALLY_EXCLUSIVE",
      message:
        "Basic AD cascade (ad) and expanded AD cascade (adx) cannot both be enabled simultaneously.",
      severity: "error",
    });
  }
}

function describeSharedAdEquations(params: WorldParams, expanded: boolean): string[] {
  const alphaA = Math.LN2 / params.amyDbl;
  const aFrom = clamp(params.amyFrom, 40, 65);
  const expA0 = Math.exp(-(70 - aFrom) * alphaA);
  const h70 =
    expA0 < 1 ? (-Math.log(1 - Math.min(99.9, params.aPos70) / 100) * alphaA) / (1 - expA0) : 0;
  const tollFn =
    params.cogTY > 0
      ? `D^3/(D^3 + ${params.cogTY}^3)`
      : params.cogCap > 0
        ? `${params.cogCap}*(1 - exp(-D/${params.cogCap}))`
        : "D (linear)";

  const lines = [
    `Amyloid onset hazard from age ${aFrom}: h70=${h70.toFixed(5)}/y (aPos70=${params.aPos70}% for e3/e3, doubles every ${params.amyDbl}y); HRs e3/e4=${params.e4HR}x, e4/e4=${params.e44HR}x, e2=${params.e2HR}x, PRS=${params.prsHR}x/SD, sleep=${params.sleepAmy}x/SD, resistSD=${params.resistSD}.`,
    `Amyloid PET Richards curve: amyK=${params.amyK}/y, nu=${params.amyNu}, plateau=${params.amyMax} CL (log SD ${params.amyMaxSD}); load af = clamp((CL - 12)/88, 0, 1).`,
    `Tau PET logistic: lag=${params.lag}y (log SD ${params.lagSD}${params.lagPos ? ", from >=20 CL" : ", from seed"}), tauK=${params.tauK}/y * ${params.tauE4}^n4 * ${params.tauFem}_women, tauMax=${params.tauMax} SUVR (log SD ${params.tauMaxSD}).`,
    `Plasma pTau217: ${params.pAmyX}x at full amyloid (pAmyK=${params.pAmyK} CL) * ${params.pTauX}x at full tau + ${params.pAge}%/y above age 60.`,
    `Tau-positive (>= 1.30 SUVR${params.nLag > 0 || params.cLag > 0 ? `, nLag=${params.nLag}y, cLag=${params.cLag}y` : ""}) atrophy: hip=${params.tauHipp}%/SUVR-y (+${params.amyHipp}% amy), ctx=${params.tauCtx}%, wb=${params.tauWB}%; cognitive toll cT = ${tollFn} with tauMem=${params.tauMem}, tauSpd=${params.tauSpd}, tauExe=${params.tauExe}, tauMot=${params.tauMot}, tauSem=${params.tauSem} (cdr >= ${params.semCdr}), sexAD=${params.sexAD}x.`,
  ];

  if (expanded) {
    lines.unshift(
      `AD cascade expanded ACTIVE: weights (tauLevel=${params.xwL}, tauRise=${params.xwC}, amyloid=${params.xwA}), plaqueDrive=${params.xDrv}% (matches basic AD bit-for-bit when weights = (1, 0, 0) and untreated).`,
    );
  } else {
    lines.unshift(
      "AD cascade basic ACTIVE: weights (tauLevel=1, tauRise=0, amyloid=0), plaqueDrive=0%.",
    );
  }
  return lines;
}

const AD_VARIABLE_NODES = [
  { id: "ad.amyloidOnsetAge", phase: "baseline", description: "Amyloid 20 CL onset age" },
  { id: "ad.amyloidCl", phase: "annual", description: "Amyloid PET Centiloid" },
  { id: "ad.tauSuvr", phase: "annual", description: "Total temporal ROI tau PET SUVR" },
  { id: "ad.tadW", phase: "annual", description: "Weighted AD tau driver" },
  { id: "ad.cT", phase: "annual", description: "Saturated cumulative tau-years" },
  { id: "ad.ptau217", phase: "annual", description: "Plasma pTau217 pg/mL" },
  { id: "ad.atrophy", phase: "annual", description: "AD-driven structural atrophy" },
  { id: "ad.cogToll", phase: "annual", description: "AD-driven cognitive decline" },
] as const;

const AD_VARIABLE_EDGES = [
  { from: "sleep.trait", to: "ad.amyloidOnsetAge" },
  { from: "resil.R", to: "ad.amyloidOnsetAge" },
  { from: "ad.amyloidOnsetAge", to: "ad.amyloidCl" },
  { from: "ad.amyloidCl", to: "ad.tauSuvr" },
  { from: "aging.tPart", to: "ad.tauSuvr" },
  { from: "ad.tauSuvr", to: "ad.tadW" },
  { from: "ad.tadW", to: "ad.cT" },
  { from: "ad.amyloidCl", to: "ad.ptau217" },
  { from: "ad.tadW", to: "ad.ptau217" },
  { from: "aging.pAge", to: "ad.ptau217" },
  { from: "ad.cT", to: "ad.cogToll" },
  { from: "resil.bCog", to: "ad.cogToll" },
  { from: "resil.bBrain", to: "ad.atrophy" },
] as const;

export const adCascadeBasicChain: CausalChainPlugin<WorldParams> = {
  id: "ad_cascade_basic",
  label: "AD cascade (basic)",
  version: 1,
  dependsOn: ["aging", "falling_resilience"],
  paramsSchema: AD_BASIC_PARAMS_SCHEMA,
  variableNodes: AD_VARIABLE_NODES,
  variableEdges: AD_VARIABLE_EDGES,
  validate(params) {
    const issues = validateChainParams(params, AD_BASIC_PARAMS_SCHEMA);
    validateAdMutualExclusion(params, issues);
    return issues;
  },
  describeEquations(params: WorldParams, _activeWorld: WorldConfig): string[] {
    if (!params.ad) {
      return params.adx
        ? ["AD cascade (basic): inactive (superseded by ad_cascade_expanded)."]
        : ["AD cascade (basic): disabled (ad = false, adx = false)."];
    }
    return describeSharedAdEquations(params, false);
  },
};

export const adCascadeExpandedChain: CausalChainPlugin<WorldParams> = {
  id: "ad_cascade_expanded",
  label: "AD cascade (expanded)",
  version: 1,
  dependsOn: ["aging", "falling_resilience"],
  paramsSchema: AD_EXPANDED_PARAMS_SCHEMA,
  variableNodes: AD_VARIABLE_NODES,
  variableEdges: AD_VARIABLE_EDGES,
  validate(params) {
    const issues = validateChainParams(params, AD_EXPANDED_PARAMS_SCHEMA);
    validateAdMutualExclusion(params, issues);
    return issues;
  },
  describeEquations(params: WorldParams, _activeWorld: WorldConfig): string[] {
    if (!params.adx) {
      return ["AD cascade (expanded): disabled (adx = false)."];
    }
    if (params.ad) {
      return ["AD cascade (expanded): invalid state (both ad and adx are enabled)."];
    }
    return describeSharedAdEquations(params, true);
  },
};
