/**
 * Acute Clinical Stroke / Post-Stroke Vascular Injury causal chain.
 * Complements gradual WMH accumulation in `cardiovascular` with incident clinical
 * strokes driven by age and vascular/metabolic risk (`mets`), log-normal severity,
 * executive/speed-predominant cognitive step-drops, focal brain loss, and elevated
 * post-stroke mortality (Pendlebury & Rothwell 2009, 2019; AHA/NHANES 2015–2023).
 */

import { clamp } from "../math.ts";
import type { WorldConfig, WorldParams } from "../types.ts";
import { type CausalChainPlugin, selectChainParamDefs, validateChainParams } from "./registry.ts";

const STROKE_PARAM_KEYS: readonly (keyof WorldParams)[] = [
  "stroke",
  "stroke75",
  "strokeDbl",
  "strokeMetsHR",
  "strokeSevSD",
  "strokeMem",
  "strokeSpd",
  "strokeExe",
  "strokeMot",
  "strokeMortHR",
  "sexStroke",
];

const STROKE_PARAMS_SCHEMA = selectChainParamDefs(STROKE_PARAM_KEYS);

/** Focal atrophy rates applied in the first year after acute clinical stroke (%). */
export const STROKE_ACUTE_HIPP_PCT = 0.6;
export const STROKE_ACUTE_CTX_PCT = 0.8;
export const STROKE_ACUTE_WB_PCT = 1.2;

/**
 * Post-stroke injury fraction: immediate acute step (`>= 0.7` in onset year) reaching `1.0`
 * within 1 year, followed by mild secondary vascular decline (`+4%/y`, capped at `1.5`).
 * When a cardiovascular intervention (`ivCV`) begins at or before stroke onset, severity is
 * attenuated by `ivS` (`1 - x`), representing primary/secondary stroke prevention.
 */
export function evaluateStrokeFraction(
  strokeActive: boolean,
  strokeOnsetAge: number,
  age: number,
  ivCV: boolean,
  ivA0: number,
  ivS: number,
): number {
  if (!strokeActive || !Number.isFinite(strokeOnsetAge) || age < strokeOnsetAge) {
    return 0;
  }
  const dt = age - strokeOnsetAge;
  const acute = clamp(dt + 0.7, 0, 1);
  const secondary = Math.min(1.5, 1 + 0.04 * dt);
  const base = acute * secondary;
  if (ivCV && strokeOnsetAge >= ivA0) {
    return base * ivS;
  }
  if (ivCV && age > ivA0) {
    // Post-stroke vascular management slows further secondary progression after ivA0
    const dtPre = Math.max(0, ivA0 - strokeOnsetAge);
    const dtPost = age - ivA0;
    const effDt = dtPre + dtPost * ivS;
    return acute * Math.min(1.5, 1 + 0.04 * effDt);
  }
  return base;
}

export const strokeChain: CausalChainPlugin<WorldParams> = {
  id: "stroke",
  label: "Clinical stroke",
  version: 1,
  dependsOn: ["cardiovascular", "falling_resilience"],
  paramsSchema: STROKE_PARAMS_SCHEMA,
  variableNodes: [
    { id: "stroke.onsetAge", phase: "baseline", description: "Clinical stroke onset age >= 40" },
    { id: "stroke.severity", phase: "baseline", description: "Mean-1 log-normal stroke severity" },
    {
      id: "stroke.sf",
      phase: "annual",
      description: "Post-stroke acute + secondary injury factor",
    },
    { id: "stroke.atrophy", phase: "annual", description: "Post-stroke focal brain volume loss" },
    { id: "stroke.cogToll", phase: "annual", description: "Post-stroke cognitive step-drop" },
    { id: "stroke.mortHR", phase: "annual", description: "Post-stroke adult mortality multiplier" },
  ],
  variableEdges: [
    { from: "cv.metsOnset", to: "stroke.onsetAge" },
    { from: "stroke.onsetAge", to: "stroke.sf" },
    { from: "stroke.sf", to: "stroke.cogToll" },
    { from: "stroke.severity", to: "stroke.cogToll" },
    { from: "resil.bCog", to: "stroke.cogToll" },
    { from: "stroke.sf", to: "stroke.atrophy" },
    { from: "stroke.severity", to: "stroke.atrophy" },
    { from: "resil.bBrain", to: "stroke.atrophy" },
    { from: "stroke.onsetAge", to: "stroke.mortHR" },
  ],
  validate(params) {
    return validateChainParams(params, STROKE_PARAMS_SCHEMA);
  },
  describeEquations(params: WorldParams, _activeWorld: WorldConfig): string[] {
    if (!params.stroke) {
      return ["Clinical stroke: disabled (stroke = false)."];
    }
    return [
      `Clinical stroke onset from age 40: ${params.stroke75}% baseline cumulative risk by 75 in vascular-risk-free men (doubling every ${params.strokeDbl}y), ${params.strokeMetsHR}x hazard after vascular risk onset, ${params.sexStroke}x women vs. men.`,
      `Log-normal severity sSev (log SD ${params.strokeSevSD}, mean 1); acute step-drop + 4%/y secondary vascular progression (cap 1.5x); cardiovascular interventions attenuate post-intervention stroke severity/progression.`,
      `Unit-severity cognitive toll (buffered by bCog * vm): mem=-${params.strokeMem} SD, spd=-${params.strokeSpd} SD, exe=-${params.strokeExe} SD, mot=-${params.strokeMot} SD; acute focal loss hipp=${STROKE_ACUTE_HIPP_PCT}%, ctx=${STROKE_ACUTE_CTX_PCT}%, wb=${STROKE_ACUTE_WB_PCT}%; post-stroke mortality HR=${params.strokeMortHR}x.`,
    ];
  },
};
