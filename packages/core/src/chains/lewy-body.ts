/**
 * Lewy Body / Alpha-Synuclein Pathology (DLB / LBD) causal chain.
 * Onset from age 50 peaking in the 60s–70s (~2:1 male predominance, Savica et al. 2013),
 * 2.0x co-pathology hazard after amyloid positivity (Schneider et al. 2007; Boyle et al. 2021),
 * 7-year progression ramp with executive/speed/apathy predominance, relative hippocampal sparing
 * (Nedelska et al. 2015), and elevated mortality (Price et al. 2017).
 */

import { clamp } from "../math.ts";
import type { WorldConfig, WorldParams } from "../types.ts";
import { type CausalChainPlugin, selectChainParamDefs, validateChainParams } from "./registry.ts";

const LEWY_PARAM_KEYS: readonly (keyof WorldParams)[] = [
  "lewy",
  "lewy80",
  "lewyAD",
  "lewyMem",
  "lewySpd",
  "lewyExe",
  "lewyMot",
  "lewyCtx",
  "lewyMortHR",
  "sexLewy",
];

const LEWY_PARAMS_SCHEMA = selectChainParamDefs(LEWY_PARAM_KEYS);

export const LEWY_ONSET_MIN_AGE = 50;
export const LEWY_HAZARD_PLATEAU_AGE = 78;
export const LEWY_HAZARD_DOUBLING_YRS = 7.5;
export const LEWY_RAMP_YRS = 7;
/** Hippocampal-sparing structural ratios relative to `lewyCtx`. */
export const LEWY_HIPP_RATIO = 0.35;
export const LEWY_WB_RATIO = 0.85;

/** 7-year linear Lewy body clinical progression ramp `lf` in `[0, 1]`. */
export function evaluateLewyFraction(
  lewyActive: boolean,
  lewyOnsetAge: number,
  age: number,
): number {
  return lewyActive && Number.isFinite(lewyOnsetAge) && age > lewyOnsetAge
    ? clamp((age - lewyOnsetAge) / LEWY_RAMP_YRS, 0, 1)
    : 0;
}

export const lewyBodyChain: CausalChainPlugin<WorldParams> = {
  id: "lewy_body",
  label: "Lewy body (α-synuclein)",
  version: 1,
  dependsOn: ["falling_resilience"],
  paramsSchema: LEWY_PARAMS_SCHEMA,
  variableNodes: [
    { id: "lewy.onsetAge", phase: "baseline", description: "Lewy body pathology onset age >= 50" },
    { id: "lewy.lf", phase: "annual", description: "7-year linear Lewy body progression fraction" },
    {
      id: "lewy.atrophy",
      phase: "annual",
      description: "Hippocampal-sparing Lewy body cortical/WB atrophy",
    },
    { id: "lewy.cogToll", phase: "annual", description: "Lewy body cognitive & apathy toll" },
    { id: "lewy.mortHR", phase: "annual", description: "Lewy body excess mortality multiplier" },
  ],
  variableEdges: [
    { from: "ad.amyloidOnsetAge", to: "lewy.onsetAge" },
    { from: "lewy.onsetAge", to: "lewy.lf" },
    { from: "lewy.lf", to: "lewy.atrophy" },
    { from: "resil.bBrain", to: "lewy.atrophy" },
    { from: "lewy.lf", to: "lewy.cogToll" },
    { from: "resil.bCog", to: "lewy.cogToll" },
    { from: "lewy.lf", to: "lewy.mortHR" },
  ],
  validate(params) {
    return validateChainParams(params, LEWY_PARAMS_SCHEMA);
  },
  describeEquations(params: WorldParams, _activeWorld: WorldConfig): string[] {
    if (!params.lewy) {
      return ["Lewy body (α-synuclein): disabled (lewy = false)."];
    }
    return [
      `Lewy body onset from age ${LEWY_ONSET_MIN_AGE} (hazard doubles every ${LEWY_HAZARD_DOUBLING_YRS}y until age ${LEWY_HAZARD_PLATEAU_AGE}, plateauing in oldest-old): ${params.lewy80}% cumulative risk by 80 in amyloid-free men, ${params.lewyAD}x after amyloid onset, ${params.sexLewy}x women vs. men.`,
      `${LEWY_RAMP_YRS}-year linear progression ramp lf = clamp((a - lewyOn)/${LEWY_RAMP_YRS}, 0, 1); hippocampal-sparing atrophy ctx=${params.lewyCtx}%/y, wb=${(params.lewyCtx * LEWY_WB_RATIO).toFixed(2)}%/y, hip=${(params.lewyCtx * LEWY_HIPP_RATIO).toFixed(2)}%/y (buffered by bBrain).`,
      `Full-stage cognitive & apathy toll (buffered by bCog * vm): mem=-${params.lewyMem} SD, spd=-${params.lewySpd} SD, exe=-${params.lewyExe} SD, mot=-${params.lewyMot} SD; clinical-stage mortality HR=${params.lewyMortHR}x.`,
    ];
  },
};
