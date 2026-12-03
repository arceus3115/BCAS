/**
 * Cardiovascular & WMH causal chain: vascular risk from age 25, WMH lesion onset
 * from age 40 (scaled by vascular risk & amyloid onset), logistic lesion growth,
 * structural atrophy, and log2 WMH cognitive/motivation effects.
 */

import type { WorldConfig, WorldParams } from "../types.ts";
import { type CausalChainPlugin, selectChainParamDefs, validateChainParams } from "./registry.ts";

const CV_PARAM_KEYS: readonly (keyof WorldParams)[] = [
  "mets",
  "mets60",
  "metsSES",
  "wmh85",
  "wmhDbl",
  "wmhHR",
  "wmhGrow",
  "wmhGrowSD",
  "wmhSeed",
  "wmhCap",
  "wmhCapSD",
  "metsAtrophy",
  "metsCtx",
  "cvWB",
  "wmhMem",
  "wmhSpd",
  "wmhExe",
  "wmhMot",
  "metsHR",
  "sexCV",
];

const CV_PARAMS_SCHEMA = selectChainParamDefs(CV_PARAM_KEYS);

/** Logistic white matter hyperintensity lesion volume above `wmhSeed` (`w_les >= 0`). */
export function evaluateWmhLesion(
  metsActive: boolean,
  wmhOnsetAge: number,
  age: number,
  wGrow: number,
  wTop: number,
  wRat: number,
  wmhSeed: number,
  ivCv: boolean,
  ivA0: number,
  ivS: number,
): number {
  if (!metsActive || !Number.isFinite(wmhOnsetAge) || age <= wmhOnsetAge) return 0;
  const m0 = ivCv && ivA0 > wmhOnsetAge ? ivA0 : wmhOnsetAge;
  const wd = ivCv && age > m0 ? m0 - wmhOnsetAge + (age - m0) * ivS : age - wmhOnsetAge;
  return wTop / (1 + wRat * Math.exp(-wGrow * wd)) - wmhSeed;
}

export const cardiovascularChain: CausalChainPlugin<WorldParams> = {
  id: "cardiovascular",
  label: "Cardiovascular & WMH",
  version: 1,
  dependsOn: ["aging", "falling_resilience"],
  paramsSchema: CV_PARAMS_SCHEMA,
  variableNodes: [
    { id: "cv.riskOnsetAge", phase: "baseline", description: "Vascular risk onset >= 25" },
    { id: "cv.wmhOnsetAge", phase: "baseline", description: "WMH lesion onset >= 40" },
    { id: "cv.ms", phase: "annual", description: "Active vascular risk status" },
    { id: "cv.wLes", phase: "annual", description: "Lesion WMH mL" },
    { id: "cv.wmh", phase: "annual", description: "Total WMH = wBg + wLes" },
    { id: "cv.atrophy", phase: "annual", description: "Vascular structural atrophy" },
    { id: "cv.cogToll", phase: "annual", description: "Log2 WMH cognitive/motivation toll" },
  ],
  variableEdges: [
    { from: "sleep.trait", to: "cv.riskOnsetAge" },
    { from: "engagement.trait", to: "cv.riskOnsetAge" },
    { from: "cv.riskOnsetAge", to: "cv.ms" },
    { from: "cv.ms", to: "cv.wmhOnsetAge" },
    { from: "ad.amyloidOnsetAge", to: "cv.wmhOnsetAge" },
    { from: "cv.wmhOnsetAge", to: "cv.wLes" },
    { from: "aging.wBg", to: "cv.wmh" },
    { from: "cv.wLes", to: "cv.wmh" },
    { from: "cv.wmh", to: "cv.cogToll" },
    { from: "resil.vm", to: "cv.cogToll" },
    { from: "cv.ms", to: "cv.atrophy" },
  ],
  validate(params) {
    return validateChainParams(params, CV_PARAMS_SCHEMA);
  },
  describeEquations(params: WorldParams, _activeWorld: WorldConfig): string[] {
    if (!params.mets) {
      return [
        "Cardiovascular & WMH lesions: disabled (mets = false); lesion growth, vascular atrophy, and CV mortality = 0 (Aging background w_bg remains active).",
      ];
    }
    return [
      `Vascular risk onset from age 25: ${params.mets60}% by age 60, ${params.metsSES}x per SD lower SES (also modulated by baseline sleep=${params.sleepCVin}x and engagement=${params.engCV}x).`,
      `WMH lesion onset from age 40: ${params.wmh85}% baseline by 85 (doubles every ${params.wmhDbl}y), ${params.wmhHR}x with vascular risk, ${params.amyWMH}x after amyloid onset.`,
      `Lesion logistic growth: rate=${params.wmhGrow}%/y (log SD ${params.wmhGrowSD}), seed=${params.wmhSeed} mL, plateau=${params.wmhCap} mL (log SD ${params.wmhCapSD}).`,
      `Vascular atrophy while present: hip=${params.metsAtrophy}%/y, ctx=${params.metsCtx}%/y, wb=${params.cvWB}%/y; mortality HR=${params.metsHR}x, sexCV=${params.sexCV}x.`,
      `WMH log2(> 1 mL) cognitive/motivation toll (scaled by vm): mem=-${params.wmhMem}, spd=-${params.wmhSpd}, exe=-${params.wmhExe}, mot=-${params.wmhMot} SD per doubling.`,
    ];
  },
};
