/**
 * Terminal decline causal chain: pre-death phase driven by competing mortality hazard
 * (`TERM_K = 3` Weibull duration), causing rapid multi-domain cognitive decline with
 * zero effect on neuropathology or structural brain volumes.
 */

import { TERM_GAMMA, TERM_K } from "../mortality.ts";
import type { WorldConfig, WorldParams } from "../types.ts";
import { type CausalChainPlugin, selectChainParamDefs, validateChainParams } from "./registry.ts";

const TERMINAL_PARAM_KEYS: readonly (keyof WorldParams)[] = [
  "term",
  "termShare",
  "termDur",
  "termRate",
  "termSD",
];

const TERMINAL_PARAMS_SCHEMA = selectChainParamDefs(TERMINAL_PARAM_KEYS);

/** Pre-death terminal cognitive drop `tq >= 0` (applied identically to mem, spd, exe, sem). */
export function evaluateTerminalDeclineDrop(
  termActive: boolean,
  terminalPace: number,
  terminalOnsetAge: number,
  age: number,
): number {
  return termActive &&
    terminalPace > 0 &&
    Number.isFinite(terminalOnsetAge) &&
    age > terminalOnsetAge
    ? terminalPace * (age - terminalOnsetAge)
    : 0;
}

export const terminalDeclineChain: CausalChainPlugin<WorldParams> = {
  id: "terminal_decline",
  label: "Terminal decline",
  version: 1,
  dependsOn: ["cardiovascular"],
  paramsSchema: TERMINAL_PARAMS_SCHEMA,
  variableNodes: [
    { id: "terminal.onsetAge", phase: "annual", description: "Terminal phase onset age" },
    { id: "terminal.cogToll", phase: "annual", description: "Pre-death cognitive fall tq" },
  ],
  variableEdges: [{ from: "terminal.onsetAge", to: "terminal.cogToll" }],
  validate(params) {
    return validateChainParams(params, TERMINAL_PARAMS_SCHEMA);
  },
  describeEquations(params: WorldParams, _activeWorld: WorldConfig): string[] {
    if (!params.term) {
      return ["Terminal decline: disabled (term = false); pre-death cognitive drop tq = 0."];
    }
    const tScl = Math.max(0.05, params.termDur) / TERM_GAMMA;
    return [
      `Terminal phase entry hazard: ${params.termShare}% share of mortality hazard scaled by lead exp(theta * ${params.termDur}) (~30% of post-40 deaths).`,
      `Weibull duration (shape TERM_K=${TERM_K}, scale=${tScl.toFixed(3)}y from mean param ${params.termDur}y; ~2.4y mean realized under competing mortality).`,
      `Cognitive fall tq = tPace * max(0, a - tmOn) across episodic, semantic, speed, and executive: mean rate=${params.termRate} SD/y (log SD ${params.termSD}), zero effect on pathology/brain volumes.`,
    ];
  },
};
