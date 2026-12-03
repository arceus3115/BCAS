/**
 * Aging causal chain: linear cognitive decline (`mem`/`exe` from 60, `spd` from 25),
 * late-life exponential cognitive rise (`cogDbl`), Tucker-Drob personal cognitive drift,
 * age-related tau (PART from age 50), pTau age slope, background WMH, and structural atrophy.
 */

import type { WorldConfig, WorldParams } from "../types.ts";
import { type CausalChainPlugin, selectChainParamDefs, validateChainParams } from "./registry.ts";

const AGING_PARAM_KEYS: readonly (keyof WorldParams)[] = [
  "aging",
  "accel",
  "cogDbl",
  "linAge",
  "spdLinAge",
  "mem70",
  "spd70",
  "exe70",
  "mot70",
  "memLin",
  "spdLin",
  "exeLin",
  "semAge",
  "driftAge",
  "memDrift",
  "spdDrift",
  "exeDrift",
  "semDrift",
  "gDrift",
  "driftDbl",
  "driftTop",
  "hipAge",
  "hipKnee",
  "hipKneeSD",
  "hipAcc",
  "ctx70",
  "wbAge",
  "partRate",
  "partSD",
  "pAge",
  "wmhAge",
  "maintOn",
  "maintSD",
  "sexAging",
];

const AGING_PARAMS_SCHEMA = selectChainParamDefs(AGING_PARAM_KEYS);

/** True when Aging is active and any late-life cognitive rise rate (`mem70/spd70/exe70`) > 0. */
export function isLateRiseActive(
  params: Pick<WorldParams, "aging" | "mem70" | "spd70" | "exe70">,
): boolean {
  return params.aging && (params.mem70 > 0 || params.spd70 > 0 || params.exe70 > 0);
}

/** Age-related medial temporal tau accumulation (PART) above age 50. */
export function evaluatePartTau(
  agingOn: number,
  partRateSuvr: number,
  agingClockAge: number,
): number {
  return agingOn > 0 && agingClockAge > 50 ? partRateSuvr * (agingClockAge - 50) : 0;
}

/** Background age-related white matter hyperintensity volume (mL) anchored at age 50. */
export function evaluateBackgroundWmh(wmh50Ml: number, gW: number, agingClockAge: number): number {
  return wmh50Ml * Math.exp(gW * (agingClockAge - 50));
}

/** Tucker-Drob personal cognitive drift age ramp factor (`<= 1`, full from `driftTop`). */
export function evaluateDriftGrowthFactor(age: number, driftDbl: number, driftTop: number): number {
  return driftDbl > 0 && age < driftTop ? 2 ** ((age - driftTop) / driftDbl) : 1;
}

/** Annual age-related hippocampal atrophy rate (`%/y`) blending pre- and post-knee slopes. */
export function evaluateHippocampalAgingRatePct(
  age: number,
  knee: number,
  hPre: number,
  hipSlope: number,
  hipAcc: number,
  hipAt40: number,
  hip: number,
  agF: number,
): number {
  const wK = 1 / (1 + Math.exp(-(age - knee) / 2));
  const pk = age > knee ? age - knee : 0;
  return ((1 - wK) * hPre + wK * hipSlope * (1 + hipAcc * pk) * (hipAt40 / hip)) * agF;
}

export const agingChain: CausalChainPlugin<WorldParams> = {
  id: "aging",
  label: "Aging & personal cognitive drift",
  version: 1,
  dependsOn: [],
  paramsSchema: AGING_PARAMS_SCHEMA,
  variableNodes: [
    { id: "aging.maintenance", phase: "baseline", description: "Maintenance factor mfac" },
    { id: "aging.tPart", phase: "annual", description: "Age-related tau (PART) after 50" },
    { id: "aging.pAge", phase: "annual", description: "Age-related pTau217 rise after 60" },
    { id: "aging.wBg", phase: "annual", description: "Background WMH volume" },
    {
      id: "aging.cogLoss",
      phase: "annual",
      description: "Linear + late-rise + drift cognitive aging",
    },
    { id: "aging.brainAtrophy", phase: "annual", description: "Age-related hip/ctx/wb atrophy" },
  ],
  variableEdges: [
    { from: "aging.maintenance", to: "aging.wBg" },
    { from: "aging.maintenance", to: "aging.cogLoss" },
    { from: "aging.maintenance", to: "aging.brainAtrophy" },
  ],
  validate(params) {
    return validateChainParams(params, AGING_PARAMS_SCHEMA);
  },
  describeEquations(params: WorldParams, _activeWorld: WorldConfig): string[] {
    if (!params.aging) {
      return ["Aging & personal drift: disabled (aging = false); all age-driven rates = 0."];
    }
    const cd = params.cogDbl > 0 ? params.cogDbl : params.accel;
    const maintStr = params.maintOn
      ? `mfac = exp(-${params.maintSD}*M - 0.5*${params.maintSD}^2)`
      : "mfac = 1 (maintOn = false)";
    const lateRiseStr = isLateRiseActive(params)
      ? `lateRise active (doubles every ${cd}y from 70: mem70=${params.mem70}, spd70=${params.spd70}, exe70=${params.exe70} SD/y)`
      : "lateRise inactive (mem70=spd70=exe70=0)";
    const driftDomains = [
      params.memDrift > 0 ? `mem=${params.memDrift}` : null,
      params.spdDrift > 0 ? `spd=${params.spdDrift}` : null,
      params.exeDrift > 0 ? `exe=${params.exeDrift}` : null,
      params.semDrift > 0 ? `sem=${params.semDrift}` : null,
      params.gDrift > 0 ? `g=${params.gDrift}` : null,
    ].filter((s): s is string => s !== null);
    const driftStr =
      driftDomains.length > 0
        ? `Personal drift from age ${params.driftAge}: [${driftDomains.join(", ")}] SD/y * grw(a) (driftDbl=${params.driftDbl}y, full from ${params.driftTop}).`
        : "Personal drift: all domain step SDs = 0.";

    return [
      `Aging multiplier: ${maintStr}, sexAging=${params.sexAging}x (women).`,
      `Cognitive linear rates: mem=${params.memLin} SD/y (age >= ${params.linAge}), exe=${params.exeLin} SD/y (age >= ${params.linAge}), spd=${params.spdLin} SD/y (age >= ${params.spdLinAge}), sem=+${params.semAge} SD/y (age >= 40); ${lateRiseStr}.`,
      `Motivation exponential rate: mot70=${params.mot70} * 2^((a - 70)/${params.accel}) SD/y.`,
      driftStr,
      `Age-related pathology/biomarkers: PART t_part=${params.partRate} SUVR/y (log SD ${params.partSD}) for a > 50; pTau217 age slope=${params.pAge}%/y for a > 60; background WMH w_bg = wmh50 * exp((${params.wmhAge}/100)*mf*(a - 50)).`,
      `Age-related structural atrophy: hip pre-knee=${params.hipLoss}%/y -> post-knee (${params.hipKnee} +/- ${params.hipKneeSD}y) ${params.hipAge}%/y (+${params.hipAcc}%/decade); cortex=${params.ctx70}%/y * 2^((a-70)/${params.accel}); whole brain=${params.wbAge}%/y linear from 20.`,
    ];
  },
};
