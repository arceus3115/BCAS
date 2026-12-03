/**
 * Engagement causal chain: SES/ability-loaded baseline engagement trait plus
 * age-, retirement-, dementia-, and CV-driven engagement changes buffering
 * cognitive/brain aging and strongly elevating motivation.
 */

import type { WorldConfig, WorldParams } from "../types.ts";
import { type CausalChainPlugin, selectChainParamDefs, validateChainParams } from "./registry.ts";

const ENGAGEMENT_PARAM_KEYS: readonly (keyof WorldParams)[] = [
  "engage",
  "engSES",
  "engAbil",
  "engAge",
  "engRetire",
  "engDem",
  "engCog",
  "engBrain",
  "engMot",
  "engCV",
  "engCVill",
  "sexEng",
];

const ENGAGEMENT_PARAMS_SCHEMA = selectChainParamDefs(ENGAGEMENT_PARAM_KEYS);

/** Compute baseline dynamic engagement `E0(a)` before intervention SD shift. */
export function evaluateEngagementBase(
  enOn: number,
  engagementTrait: number,
  age: number,
  engAge: number,
  engRetire: number,
  hasDementia: boolean,
  engDem: number,
  hasVascularRisk: boolean,
  engCVill: number,
  fxC: number,
  cvL: number,
): number {
  if (enOn <= 0) return 0;
  return (
    engagementTrait -
    (age > 60 ? (engAge * (age - 60)) / 10 : 0) -
    (age >= 65 ? engRetire : 0) -
    (hasDementia ? engDem : 0) -
    (hasVascularRisk ? engCVill * fxC * cvL : 0)
  );
}

export const engagementChain: CausalChainPlugin<WorldParams> = {
  id: "engagement",
  label: "Cognitive & social engagement",
  version: 1,
  dependsOn: ["aging", "cardiovascular"],
  paramsSchema: ENGAGEMENT_PARAMS_SCHEMA,
  variableNodes: [
    {
      id: "engagement.trait",
      phase: "baseline",
      description: "Static baseline engagement eT from SES + ability",
    },
    {
      id: "engagement.level",
      phase: "annual",
      description: "Dynamic engagement E(a) after aging/retirement/dementia/CV",
    },
    {
      id: "engagement.protection",
      phase: "annual",
      description: "Aging slowing factors fC and fB",
    },
    { id: "engagement.motBoost", phase: "annual", description: "Direct motivation boost" },
  ],
  variableEdges: [
    { from: "cv.ms", to: "engagement.level" },
    { from: "engagement.level", to: "engagement.protection" },
    { from: "engagement.level", to: "engagement.motBoost" },
  ],
  validate(params) {
    return validateChainParams(params, ENGAGEMENT_PARAMS_SCHEMA);
  },
  describeEquations(params: WorldParams, _activeWorld: WorldConfig): string[] {
    if (!params.engage) {
      return ["Engagement: disabled (engage = false); E(a) = 0, aging protection = 0%."];
    }
    return [
      `Baseline engagement eT = ${params.engSES}*SES + ${params.engAbil}*ability + residual (vascular risk HR=${params.engCV}x/SD).`,
      `Dynamic engagement E0(a) = eT - ${params.engAge}*(max(0, a-60)/10) - ${params.engRetire}_(a>=65) - ${params.engDem}_dem - ${params.engCVill}_cv.`,
      `Engagement effects (sexEng=${params.sexEng}x): motivation +${params.engMot}*fxE*E SD; slows cognitive aging by ${params.engCog}%/SD (fC=exp(-bEC*E)) and brain aging by ${params.engBrain}%/SD (fB=exp(-bEB*E)).`,
    ];
  },
};
