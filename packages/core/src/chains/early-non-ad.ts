/**
 * Frontotemporal & Other Early-Onset Non-AD Dementias (`early_non_ad`) causal chain.
 * Represents midlife-peaking non-AD dementias explicitly omitted in v104 (Buckner et al. 2026):
 * frontotemporal lobar degeneration (bvFTD, PPA) and secondary early-onset non-AD dementias
 * (alcohol-related, TBI/non-AD tauopathies; Hendriks et al. 2021 JAMA Neurol; Hogan et al. 2016;
 * Knopman & Roberts 2011; Roberson et al. 2005).
 */

import { clamp } from "../math.ts";
import type { WorldConfig, WorldParams } from "../types.ts";
import { type CausalChainPlugin, selectChainParamDefs, validateChainParams } from "./registry.ts";

const FTLD_PARAM_KEYS: readonly (keyof WorldParams)[] = [
  "ftld",
  "ftldRisk",
  "ftldPeakAge",
  "ftldPeakSD",
  "ftldMem",
  "ftldSpd",
  "ftldExe",
  "ftldSem",
  "ftldMot",
  "ftldMortHR",
];

const FTLD_PARAMS_SCHEMA = selectChainParamDefs(FTLD_PARAM_KEYS);

export const FTLD_MIN_ONSET_AGE = 45;
export const FTLD_MAX_ONSET_AGE = 76;
export const FTLD_RAMP_YRS = 4;
export const FTLD_CTX_PCT_YR = 1.5;
export const FTLD_HIPP_PCT_YR = 0.7;
export const FTLD_WB_PCT_YR = 0.9;

/** 5-year rapid progression ramp `ef` in `[0, 1]` for FTLD & early-onset non-AD dementias. */
export function evaluateEarlyNonAdFraction(
  ftldActive: boolean,
  onsetAge: number,
  age: number,
): number {
  return ftldActive && Number.isFinite(onsetAge) && age > onsetAge
    ? clamp((age - onsetAge) / FTLD_RAMP_YRS, 0, 1)
    : 0;
}

export const earlyNonAdChain: CausalChainPlugin<WorldParams> = {
  id: "early_non_ad",
  label: "FTLD & early-onset non-AD",
  version: 1,
  dependsOn: ["falling_resilience"],
  paramsSchema: FTLD_PARAMS_SCHEMA,
  variableNodes: [
    {
      id: "early_non_ad.onsetAge",
      phase: "baseline",
      description: "Midlife-peaking non-AD early-onset age (45..76)",
    },
    {
      id: "early_non_ad.ef",
      phase: "annual",
      description: "5-year linear FTLD/early-onset progression fraction",
    },
    {
      id: "early_non_ad.atrophy",
      phase: "annual",
      description: "Frontal/cortical-predominant atrophy",
    },
    {
      id: "early_non_ad.cogToll",
      phase: "annual",
      description: "Executive/semantic/apathy-predominant cognitive toll",
    },
    {
      id: "early_non_ad.mortHR",
      phase: "annual",
      description: "Elevated disease mortality (~6–8 yr median survival)",
    },
  ],
  variableEdges: [
    { from: "early_non_ad.onsetAge", to: "early_non_ad.ef" },
    { from: "early_non_ad.ef", to: "early_non_ad.atrophy" },
    { from: "resil.bBrain", to: "early_non_ad.atrophy" },
    { from: "early_non_ad.ef", to: "early_non_ad.cogToll" },
    { from: "resil.bCog", to: "early_non_ad.cogToll" },
    { from: "early_non_ad.onsetAge", to: "early_non_ad.mortHR" },
  ],
  validate(params) {
    return validateChainParams(params, FTLD_PARAMS_SCHEMA);
  },
  describeEquations(params: WorldParams, _activeWorld: WorldConfig): string[] {
    if (!params.ftld) {
      return ["FTLD & early-onset non-AD: disabled (ftld = false)."];
    }
    return [
      `Midlife-peaking FTLD / early-onset non-AD dementia: ${params.ftldRisk}% cumulative lifetime risk, onset age ~ N(${params.ftldPeakAge}, ${params.ftldPeakSD}y) clamped to [${FTLD_MIN_ONSET_AGE}, ${FTLD_MAX_ONSET_AGE}] (amyloid/APOE-independent).`,
      `${FTLD_RAMP_YRS}-year rapid progression ramp ef = clamp((a - fOn)/${FTLD_RAMP_YRS}, 0, 1); frontal/cortical-predominant atrophy ctx=${FTLD_CTX_PCT_YR}%/y, wb=${FTLD_WB_PCT_YR}%/y, hip=${FTLD_HIPP_PCT_YR}%/y (buffered by bBrain).`,
      `Full-stage cognitive & behavioral toll (buffered by bCog * vm): exe=-${params.ftldExe} SD, sem=-${params.ftldSem} SD, mot=-${params.ftldMot} SD, spd=-${params.ftldSpd} SD, mem=-${params.ftldMem} SD; post-onset mortality HR=${params.ftldMortHR}x.`,
    ];
  },
};
