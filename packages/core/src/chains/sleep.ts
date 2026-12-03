/**
 * Sleep causal chain: baseline poor-sleep trait (which drives amyloid & vascular onset risks)
 * plus dynamic age-, vascular-, and tau-driven sleep disruption acting on cognition & motivation.
 */

import type { WorldConfig, WorldParams } from "../types.ts";
import { type CausalChainPlugin, selectChainParamDefs, validateChainParams } from "./registry.ts";

const SLEEP_PARAM_KEYS: readonly (keyof WorldParams)[] = [
  "sleep",
  "sleepSD",
  "sleepAge",
  "sleepCV",
  "sleepCVin",
  "sleepMem",
  "sleepSpd",
  "sleepExe",
  "sleepMot",
  "sexSleep",
];

const SLEEP_PARAMS_SCHEMA = selectChainParamDefs(SLEEP_PARAM_KEYS);

/** Compute dynamic sleep disruption `S(a)` in SD units at age `a`. */
export function evaluateSleepDisruption(
  slOn: number,
  sleepTrait: number,
  sleepSD: number,
  sleepAge: number,
  age: number,
  hasVascularRisk: boolean,
  sleepCV: number,
  fxC: number,
  cvL: number,
  sleepAD: number,
  fxD: number,
  tadW: number,
  ivSlActive: boolean,
  ivX: number,
): number {
  if (slOn <= 0) return 0;
  return (
    sleepSD * sleepTrait +
    (sleepAge * (age - 40)) / 10 +
    (hasVascularRisk ? sleepCV * fxC * cvL : 0) +
    sleepAD * fxD * tadW -
    (ivSlActive ? ivX : 0)
  );
}

export const sleepChain: CausalChainPlugin<WorldParams> = {
  id: "sleep",
  label: "Sleep disruption",
  version: 1,
  dependsOn: ["aging", "cardiovascular"],
  paramsSchema: SLEEP_PARAMS_SCHEMA,
  variableNodes: [
    { id: "sleep.trait", phase: "baseline", description: "Static baseline sleep vulnerability sT" },
    {
      id: "sleep.disruption",
      phase: "annual",
      description: "Dynamic sleep disruption S(a) driven by age, CV, and AD tau",
    },
    { id: "sleep.cogToll", phase: "annual", description: "Sleep cognitive/motivation penalty" },
  ],
  variableEdges: [
    { from: "cv.ms", to: "sleep.disruption" },
    { from: "ad.tadW", to: "sleep.disruption" },
    { from: "sleep.disruption", to: "sleep.cogToll" },
  ],
  validate(params) {
    return validateChainParams(params, SLEEP_PARAMS_SCHEMA);
  },
  describeEquations(params: WorldParams, _activeWorld: WorldConfig): string[] {
    if (!params.sleep) {
      return ["Sleep disruption: disabled (sleep = false); S(a) = 0."];
    }
    return [
      `Baseline sleep trait sT ~ N(0, 1): feeds amyloid onset (${params.sleepAmy}x/SD) and vascular risk onset (${params.sleepCVin}x/SD).`,
      `Dynamic sleep disruption S(a) = ${params.sleepSD}*sT + ${params.sleepAge}*(a - 40)/10 + ${params.sleepCV}*I_cv + ${params.sleepAD}*tadW.`,
      `Sleep cognitive/motivation effects (per SD * sexSleep=${params.sexSleep}x): mem=-${params.sleepMem}, spd=-${params.sleepSpd}, exe=-${params.sleepExe}, mot=-${params.sleepMot} SD.`,
    ];
  },
};
