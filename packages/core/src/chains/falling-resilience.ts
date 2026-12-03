/**
 * Resistance, resilience, and optional historical falling-resilience (`resFallDbl`) chain.
 */

import type { WorldConfig, WorldParams } from "../types.ts";
import { type CausalChainPlugin, selectChainParamDefs, validateChainParams } from "./registry.ts";

const RESILIENCE_PARAM_KEYS: readonly (keyof WorldParams)[] = [
  "resil",
  "resistSD",
  "resilSD",
  "traitR",
  "resFallAge",
  "resFallDbl",
];

const RESILIENCE_PARAMS_SCHEMA = selectChainParamDefs(RESILIENCE_PARAM_KEYS);

/**
 * Compute late-life falling resilience multiplier `vm` (`>= 1`).
 * Returns `1` when `resil` is false, `resFallDbl <= 0` (default), or `age <= resFallAge`.
 */
export function evaluateFallingResilienceMultiplier(
  age: number,
  resil: boolean,
  resFallAge: number,
  resFallDbl: number,
): number {
  return resil && resFallDbl > 0 && age > resFallAge ? 2 ** ((age - resFallAge) / resFallDbl) : 1;
}

export const fallingResilienceChain: CausalChainPlugin<WorldParams> = {
  id: "falling_resilience",
  label: "Resistance, resilience & falling resilience",
  version: 1,
  dependsOn: [],
  paramsSchema: RESILIENCE_PARAMS_SCHEMA,
  variableNodes: [
    { id: "resil.R", phase: "baseline", description: "Resistance to amyloid onset/tau pace" },
    {
      id: "resil.bBrain",
      phase: "baseline",
      description: "Brain resilience factor exp(-sQ*Q - 0.5*sQ^2)",
    },
    { id: "resil.bCog", phase: "baseline", description: "Cognitive resilience*reserve factor" },
    {
      id: "resil.vm",
      phase: "annual",
      description: "Falling resilience age multiplier (default 1)",
    },
  ],
  validate(params) {
    return validateChainParams(params, RESILIENCE_PARAMS_SCHEMA);
  },
  describeEquations(params: WorldParams, _activeWorld: WorldConfig): string[] {
    if (!params.resil) {
      return [
        "Resistance & resilience: disabled (resil = false); R/Q factors = 1 and falling resilience vm = 1.",
      ];
    }
    const fallLine =
      params.resFallDbl > 0
        ? `Falling resilience ACTIVE: vm = 2^((a - ${params.resFallAge}) / ${params.resFallDbl}) for a > ${params.resFallAge}, multiplying AD, LATE, and WMH cognitive tolls.`
        : `Falling resilience OFF (resFallDbl = 0, threshold age ${params.resFallAge}); vm = 1 across all ages.`;
    return [
      `Latent traits: resistance SD=${params.resistSD}, resilience SD=${params.resilSD}, shared trait correlation r=${params.traitR}.`,
      fallLine,
    ];
  },
};
