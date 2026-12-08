/**
 * Dynamic equation documentation (`describeWorldEquations`) derived strictly from active
 * `WorldConfig` parameters, `WorldDerivatives`, and `ChainRegistry` plugins.
 * Eliminates code/documentation drift by generating live formulas from runtime state.
 */

import {
  type ChainRegistry,
  DEFAULT_CHAIN_REGISTRY,
  resolveCustomChainParams,
} from "./chains/index.ts";
import { EDU_REF } from "./cohort-effects.ts";
import {
  buildLatexDocument,
  convertPlainLinesToStructured,
  describeBaselineStructured,
  describeBuiltinChainStructured,
  describeClinicalStructured,
  describeMortalityStructured,
  type EquationParamRef,
  type StructuredEquation,
} from "./equations-latex.ts";
import { DEFAULT_MORTALITY_TABLE } from "./schema.ts";
import type { WorldConfig, WorldParams } from "./types.ts";

export type { EquationParamRef, StructuredEquation };

export interface ChainEquationsSection {
  readonly id: string;
  readonly label: string;
  readonly active: boolean;
  readonly lines: readonly string[];
  readonly structured: readonly StructuredEquation[];
}

export interface WorldEquationsSummary {
  readonly studyYear: number;
  readonly populationSize: number;
  readonly seed: number;
  readonly baseline: readonly string[];
  readonly baselineStructured: readonly StructuredEquation[];
  readonly chains: readonly ChainEquationsSection[];
  readonly clinical: readonly string[];
  readonly clinicalStructured: readonly StructuredEquation[];
  readonly mortality: readonly string[];
  readonly mortalityStructured: readonly StructuredEquation[];
  readonly allLines: readonly string[];
  readonly text: string;
  readonly latexDocument: string;
}

function isChainEnabled(
  chainId: string,
  params: WorldParams,
  config: WorldConfig,
  registry: ChainRegistry<WorldParams>,
): boolean {
  switch (chainId) {
    case "aging":
      return params.aging;
    case "falling_resilience":
      return params.resil;
    case "ad_cascade_basic":
      return params.ad;
    case "ad_cascade_expanded":
      return params.adx && !params.ad;
    case "late":
      return params.late;
    case "cardiovascular":
      return params.mets;
    case "stroke":
      return params.stroke;
    case "lewy_body":
      return params.lewy;
    case "early_non_ad":
      return params.ftld;
    case "sleep":
      return params.sleep;
    case "engagement":
      return params.engage;
    case "terminal_decline":
      return params.term;
    default: {
      const plugin = registry.get(chainId);
      if (plugin?.isCustom) {
        const resolved = resolveCustomChainParams(plugin, config);
        if (typeof resolved.enabled === "boolean") {
          return resolved.enabled;
        }
      }
      return true;
    }
  }
}

function describeBaselineSection(config: WorldConfig): string[] {
  const p = config.p;
  const lines: string[] = [
    `Population: N=${p.N.toLocaleString("en-US")}, seed=${p.seed}, birthYears=${p.birthMin}..${p.birthMax}, studyYear=${p.studyYear}, womenAt18=${p.pctFemale}%, cohortCog=+${p.cohortCog} SD/decade.`,
  ];

  if (p.edu) {
    lines.push(
      `Education: enabled (eduCog=${p.eduCog} SD/y centered at EDU_REF=${EDU_REF.toFixed(3)}y, eduSES=${p.eduSES}, eduAbil=${p.eduAbil}).`,
    );
  } else {
    lines.push("Education: disabled (edu = false); schooling cog contribution = 0.");
  }

  if (p.gen) {
    lines.push(
      `Genetics: enabled (e4Freq=${p.e4Freq}, e2Freq=0.08; amyloid HRs e3/e4=${p.e4HR}x, e4/e4=${p.e44HR}x, e2=${p.e2HR}x, prsHR=${p.prsHR}x/SD).`,
    );
  } else {
    lines.push("Genetics: disabled (gen = false); APOE and PRS amyloid HRs = 1.");
  }

  if (p.rare) {
    lines.push(
      `Autosomal dominant rare variants: enabled (${p.rareRate} per 100k births; PSEN1 70% / APP 20% / PSEN2 10%, lead 25y, tauK*2.5, tauMax*1.5).`,
    );
  } else {
    lines.push("Autosomal dominant rare variants: disabled (rare = false).");
  }

  if (p.reserve) {
    lines.push(
      `Reserve: enabled (abilityCog=${p.abilityCog}, sesCog=${p.sesCog}, rSesAbility=${p.rSesAbility}, pathology buffer=${p.buffer}%/SD, sexMem=${p.sexMem} SD, hipMem=${p.hipMem} SD/mL).`,
    );
  } else {
    lines.push(
      `Reserve: disabled (reserve = false); direct SES/ability cognition & pathology buffering = 0 (sexMem=${p.sexMem} SD, hipMem=${p.hipMem} SD/mL).`,
    );
  }

  lines.push(
    `Structural & biomarker anchors: TIV women=${p.etivF} mL / men=${p.etivM} mL (SD ${p.etivSD} mL), BPF20=${p.bpf20}, hipShare=${p.hipShare}% of WB20, ctx40=${p.ctxMean} +/- ${p.ctxSD} mm, amyBase=${p.amyBase} +/- ${p.amyBaseSD} CL, tauBase=${p.tauBase} +/- ${p.tauBaseSD} SUVR, pTauBase=${p.ptauBase} pg/mL (log SD ${p.ptauSD}), wmh50=${p.wmh50} mL (log SD ${p.wmhSD}).`,
  );

  return lines;
}

function describeClinicalSection(params: WorldParams): string[] {
  const cdrMode = params.cdrLin
    ? `linear post-dementia (3 + (6/${params.cdr9})*max(0, ${params.demThresh} - g), max 18)`
    : `saturating post-dementia (3 + 15*(1 - exp(-max(0, ${params.demThresh} - g)/cdrS)))`;
  const floorLine =
    params.cogFloor > 0
      ? `Behavioral floor: cogFloor=${params.cogFloor} SD (soft exponential compression beyond -${(params.cogFloor / 2).toFixed(2)} SD, applied only after clinical staging).`
      : "Behavioral floor: disabled (cogFloor = 0).";

  return [
    "Global cognition: g = (mem + spd + exe) / 3 using unfloored domain scores.",
    `Dementia criterion: triggers permanently when g <= ${params.demThresh} SD AND (g40 - g) >= ${params.demDecline} SD.`,
    `MMSE: round(30 - 30 / (1 + exp((${params.mmseMid} + g) / 0.75))) clamped to [0, 30].`,
    `CDR-SB (0.5-point steps [0, 18]): pre-dementia rises within cdrMci=${params.cdrMci} SD of dementia; ${cdrMode}; MCI = !dem && CDR-SB in [0.5, 2.5].`,
    floorLine,
    `Exceptional aging thresholds: SuperAger (nwRule) mem >= ref56_66_mean + ${params.saThr}*SD; Maintainer (Josefsson) FS - AFS >= ${params.mtSD}*SD.`,
  ];
}

function describeMortalitySection(config: WorldConfig): string[] {
  const p = config.p;
  const mort = config.mortality ?? DEFAULT_MORTALITY_TABLE;
  const spec = mort.adultGompertz;
  const childLine = p.child
    ? `Childhood mortality (< 18): enabled (${mort.childhoodByBirthYear.source}; chSesHR=${p.chSesHR}x, chAbilHR=${p.chAbilHR}x).`
    : "Childhood mortality (< 18): disabled (child = false).";

  return [
    childLine,
    `Adult Gompertz mortality: baseline ${(p.mort70 / 100).toFixed(4)}/y (${p.mort70}%/y) at age ${spec.anchorAge}, doubling every ${spec.doublingYears}y + background=${spec.backgroundHazard}/y; HRs female=${p.femHR}x, SES=${p.sesHR}x/SD, cohort improvement=-${p.mortImprove}%/decade.`,
    `Dementia CDR-stage hazard multipliers: CDR 0.5=${p.demHR}x, CDR 1=${p.demHR1}x, CDR 2=${p.demHR2}x, CDR 3=${p.demHR3}x${p.rare ? `, rare-variant added hazard=+${mort.rareVariantAddedMortality}/y` : ""}${p.mets ? `, vascular risk HR=${p.metsHR}x` : ""}.`,
  ];
}

/**
 * Dynamically generate complete live equations and active assumptions for a `WorldConfig`
 * directly from its active parameter values and topologically ordered `ChainRegistry` plugins.
 */
export function describeWorldEquations(
  config: WorldConfig,
  registry: ChainRegistry<WorldParams> = DEFAULT_CHAIN_REGISTRY,
): WorldEquationsSummary {
  const baseline = describeBaselineSection(config);
  const baselineStructured = describeBaselineStructured(config, baseline);
  const orderedChains = registry.getOrdered();
  const chains: ChainEquationsSection[] = orderedChains.map((plugin) => {
    const lines = plugin.describeEquations(config.p, config);
    const structured =
      plugin.describeLatexEquations?.(config.p, config) ??
      describeBuiltinChainStructured(plugin.id, config.p, config, lines) ??
      convertPlainLinesToStructured(lines, config.p);
    return {
      id: plugin.id,
      label: plugin.label,
      active: isChainEnabled(plugin.id, config.p, config, registry),
      lines,
      structured,
    };
  });
  const clinical = describeClinicalSection(config.p);
  const clinicalStructured = describeClinicalStructured(config.p, clinical);
  const mortality = describeMortalitySection(config);
  const mortalityStructured = describeMortalityStructured(config, mortality);

  const allLines: string[] = [
    "[Baseline Determinants]",
    ...baseline,
    ...chains.flatMap((c) => [`[${c.label} (${c.active ? "ACTIVE" : "INACTIVE"})]`, ...c.lines]),
    "[Clinical Staging]",
    ...clinical,
    "[Mortality]",
    ...mortality,
  ];

  const latexDocument = buildLatexDocument({
    baseline: baselineStructured,
    chains,
    clinical: clinicalStructured,
    mortality: mortalityStructured,
  });

  return {
    studyYear: config.p.studyYear,
    populationSize: config.p.N,
    seed: config.p.seed,
    baseline,
    baselineStructured,
    chains,
    clinical,
    clinicalStructured,
    mortality,
    mortalityStructured,
    allLines,
    text: allLines.join("\n"),
    latexDocument,
  };
}
