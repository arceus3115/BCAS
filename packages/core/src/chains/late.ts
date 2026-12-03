/**
 * LATE (Limbic-predominant Age-related TDP-43 Encephalopathy) causal chain.
 * Onset from age 40 (~20% baseline by 85, `2.0x` risk multiplier after amyloid onset),
 * 8-year linear progression ramp driving hippocampal/brain atrophy and cognitive loss.
 */

import { clamp } from "../math.ts";
import type { WorldConfig, WorldParams } from "../types.ts";
import { type CausalChainPlugin, selectChainParamDefs, validateChainParams } from "./registry.ts";

const LATE_PARAM_KEYS: readonly (keyof WorldParams)[] = [
  "late",
  "late85",
  "lateAD",
  "lateHipp",
  "lateCtx",
  "lateWB",
  "lateMem",
  "lateSpd",
  "lateExe",
  "sexLate",
];

const LATE_PARAMS_SCHEMA = selectChainParamDefs(LATE_PARAM_KEYS);

/** 8-year linear LATE progression ramp `lf` in `[0, 1]`. */
export function evaluateLateFraction(
  lateActive: boolean,
  lateOnsetAge: number,
  age: number,
): number {
  return lateActive && Number.isFinite(lateOnsetAge) && age > lateOnsetAge
    ? clamp((age - lateOnsetAge) / 8, 0, 1)
    : 0;
}

export const lateChain: CausalChainPlugin<WorldParams> = {
  id: "late",
  label: "LATE (TDP-43)",
  version: 1,
  dependsOn: ["falling_resilience"],
  paramsSchema: LATE_PARAMS_SCHEMA,
  variableNodes: [
    { id: "late.onsetAge", phase: "baseline", description: "LATE onset age >= 40" },
    { id: "late.lf", phase: "annual", description: "8-year linear LATE stage fraction" },
    { id: "late.atrophy", phase: "annual", description: "LATE hippocampal/brain atrophy" },
    { id: "late.cogToll", phase: "annual", description: "LATE cognitive toll" },
  ],
  variableEdges: [
    { from: "ad.amyloidOnsetAge", to: "late.onsetAge" },
    { from: "late.onsetAge", to: "late.lf" },
    { from: "late.lf", to: "late.atrophy" },
    { from: "resil.bBrain", to: "late.atrophy" },
    { from: "late.lf", to: "late.cogToll" },
    { from: "resil.bCog", to: "late.cogToll" },
  ],
  validate(params) {
    return validateChainParams(params, LATE_PARAMS_SCHEMA);
  },
  describeEquations(params: WorldParams, _activeWorld: WorldConfig): string[] {
    if (!params.late) {
      return ["LATE (TDP-43): disabled (late = false)."];
    }
    return [
      `LATE onset from age 40: ${params.late85}% baseline by 85 (doubling every 8y), ${params.lateAD}x onset hazard after amyloid onset; 8-year linear ramp lf = clamp((a - lOn)/8, 0, 1).`,
      `Full-stage LATE atrophy: hip=${params.lateHipp}%/y, ctx=${params.lateCtx}%/y, wb=${params.lateWB}%/y (buffered by brain resilience).`,
      `Full-stage LATE cognitive toll: mem=-${params.lateMem} SD, spd=-${params.lateSpd} SD, exe=-${params.lateExe} SD (scaled by bCog * vm * sexLate=${params.sexLate}x).`,
    ];
  },
};
