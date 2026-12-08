/**
 * Standard LaTeX structured equation generators derived strictly from active
 * `WorldConfig` parameters and core model constants (zero runtime dependencies).
 */

import { isLateRiseActive } from "./chains/aging.ts";
import {
  FTLD_CTX_PCT_YR,
  FTLD_HIPP_PCT_YR,
  FTLD_MAX_ONSET_AGE,
  FTLD_MIN_ONSET_AGE,
  FTLD_RAMP_YRS,
  FTLD_WB_PCT_YR,
} from "./chains/early-non-ad.ts";
import {
  LEWY_HAZARD_DOUBLING_YRS,
  LEWY_HAZARD_PLATEAU_AGE,
  LEWY_HIPP_RATIO,
  LEWY_ONSET_MIN_AGE,
  LEWY_RAMP_YRS,
  LEWY_WB_RATIO,
} from "./chains/lewy-body.ts";
import {
  STROKE_ACUTE_CTX_PCT,
  STROKE_ACUTE_HIPP_PCT,
  STROKE_ACUTE_WB_PCT,
} from "./chains/stroke.ts";
import { EDU_REF } from "./cohort-effects.ts";
import { clamp } from "./math.ts";
import { TERM_GAMMA, TERM_K } from "./mortality.ts";
import { DEFAULT_MORTALITY_TABLE } from "./schema.ts";
import type { WorldConfig, WorldParams } from "./types.ts";

export interface EquationParamRef {
  readonly key: keyof WorldParams;
  readonly value: string;
}

export interface StructuredEquation {
  readonly subject: string;
  readonly latex: string;
  readonly note?: string;
  readonly params: readonly EquationParamRef[];
  readonly plain: string;
}

function ref(p: WorldParams, key: keyof WorldParams, suffix = ""): EquationParamRef {
  const raw = p[key];
  const valStr = typeof raw === "number" ? `${raw}${suffix}` : String(raw);
  return { key, value: valStr };
}

function eq(
  subject: string,
  latex: string,
  plain: string,
  params: readonly EquationParamRef[],
  note?: string,
): StructuredEquation {
  return note !== undefined
    ? { subject, latex, note, params, plain }
    : { subject, latex, params, plain };
}

export function describeBaselineStructured(
  config: WorldConfig,
  plainLines: readonly string[],
): StructuredEquation[] {
  const p = config.p;
  const out: StructuredEquation[] = [];

  out.push(
    eq(
      "Population & secular trend",
      `N = ${p.N.toLocaleString("en-US")},\\quad b \\in [${p.birthMin},\\,${p.birthMax}],\\quad t_{\\mathrm{study}} = ${p.studyYear},\\quad \\Delta g_{\\mathrm{cohort}} = +${p.cohortCog}\\,\\frac{\\mathrm{SD}}{\\mathrm{decade}}`,
      plainLines[0] ?? "",
      [
        ref(p, "N"),
        ref(p, "seed"),
        ref(p, "birthMin"),
        ref(p, "birthMax"),
        ref(p, "studyYear"),
        ref(p, "pctFemale", "%"),
        ref(p, "cohortCog", " SD/dec"),
      ],
      `Seed ${p.seed}; ${p.pctFemale}% women at age 18.`,
    ),
  );

  if (p.edu) {
    out.push(
      eq(
        "Education",
        `\\Delta g_{\\mathrm{edu}} = ${p.eduCog}\\cdot(\\mathrm{Edu} - ${EDU_REF.toFixed(3)}),\\quad \\beta_{\\mathrm{SES}} = ${p.eduSES},\\quad \\beta_{\\mathrm{abil}} = ${p.eduAbil}`,
        plainLines[1] ?? "",
        [ref(p, "edu"), ref(p, "eduCog", " SD/y"), ref(p, "eduSES"), ref(p, "eduAbil")],
        `Schooling effect centered at reference EDU_REF = ${EDU_REF.toFixed(3)} years.`,
      ),
    );
  } else {
    out.push(
      eq(
        "Education",
        `\\Delta g_{\\mathrm{edu}} = 0\\quad(\\text{disabled})`,
        plainLines[1] ?? "",
        [ref(p, "edu")],
      ),
    );
  }

  if (p.gen) {
    out.push(
      eq(
        "Genetics (APOE & PRS)",
        `\\mathrm{HR}_{A\\beta,\\mathrm{gen}} = \\begin{cases} ${p.e4HR} & \\varepsilon 3/\\varepsilon 4 \\\\ ${p.e44HR} & \\varepsilon 4/\\varepsilon 4 \\\\ ${p.e2HR}^{n_{\\varepsilon 2}} & \\varepsilon 2 \\end{cases} \\times ${p.prsHR}^{\\mathrm{PRS}}`,
        plainLines[2] ?? "",
        [
          ref(p, "gen"),
          ref(p, "e4Freq"),
          ref(p, "e4HR", "x"),
          ref(p, "e44HR", "x"),
          ref(p, "e2HR", "x"),
          ref(p, "prsHR", "x/SD"),
        ],
        `Allele frequencies: ε4 = ${p.e4Freq}, ε2 = 0.08.`,
      ),
    );
  } else {
    out.push(
      eq(
        "Genetics (APOE & PRS)",
        `\\mathrm{HR}_{A\\beta,\\mathrm{gen}} = 1\\quad(\\text{disabled})`,
        plainLines[2] ?? "",
        [ref(p, "gen")],
      ),
    );
  }

  if (p.rare) {
    out.push(
      eq(
        "Autosomal dominant rare variants",
        `P_{\\mathrm{rare}} = \\frac{${p.rareRate}}{10^{5}},\\quad k_{\\tau} \\leftarrow 2.5\\,k_{\\tau},\\quad \\tau_{\\max} \\leftarrow 1.5\\,\\tau_{\\max}`,
        plainLines[3] ?? "",
        [ref(p, "rare"), ref(p, "rareRate", "/100k")],
        "PSEN1 (70%), APP (20%), PSEN2 (10%); 25y amyloid lead.",
      ),
    );
  } else {
    out.push(
      eq(
        "Autosomal dominant rare variants",
        `P_{\\mathrm{rare}} = 0\\quad(\\text{disabled})`,
        plainLines[3] ?? "",
        [ref(p, "rare")],
      ),
    );
  }

  if (p.reserve) {
    out.push(
      eq(
        "Cognitive reserve & buffering",
        `g_{40} = ${p.abilityCog}\\,A + ${p.sesCog}\\,\\mathrm{SES} + \\Delta g_{\\mathrm{edu}} + \\varepsilon,\\quad b_{\\mathrm{buf}} = \\exp\\!\\left(-\\frac{${p.buffer}}{100}\\,Z_{\\mathrm{res}}\\right)`,
        plainLines[4] ?? "",
        [
          ref(p, "reserve"),
          ref(p, "abilityCog"),
          ref(p, "sesCog"),
          ref(p, "rSesAbility"),
          ref(p, "buffer", "%/SD"),
          ref(p, "sexMem", " SD"),
          ref(p, "hipMem", " SD/mL"),
        ],
        `r(SES, ability) = ${p.rSesAbility}; women episodic bonus = +${p.sexMem} SD.`,
      ),
    );
  } else {
    out.push(
      eq(
        "Cognitive reserve & buffering",
        `b_{\\mathrm{buf}} = 1,\\quad \\Delta g_{\\mathrm{SES,abil}} = 0\\quad(\\text{disabled})`,
        plainLines[4] ?? "",
        [ref(p, "reserve"), ref(p, "sexMem", " SD"), ref(p, "hipMem", " SD/mL")],
      ),
    );
  }

  out.push(
    eq(
      "Structural & biomarker anchors",
      `\\mathrm{TIV}_{\\mathrm{F/M}} = ${p.etivF}/${p.etivM}\\pm${p.etivSD}\\,\\mathrm{mL},\\quad \\mathrm{Ctx}_{40} = ${p.ctxMean}\\pm${p.ctxSD}\\,\\mathrm{mm},\\quad \\mathrm{CL}_{0} = ${p.amyBase}\\pm${p.amyBaseSD}`,
      plainLines[5] ?? "",
      [
        ref(p, "etivF", " mL"),
        ref(p, "etivM", " mL"),
        ref(p, "etivSD", " mL"),
        ref(p, "bpf20"),
        ref(p, "hipShare", "%"),
        ref(p, "ctxMean", " mm"),
        ref(p, "amyBase", " CL"),
        ref(p, "tauBase", " SUVR"),
        ref(p, "ptauBase", " pg/mL"),
        ref(p, "wmh50", " mL"),
      ],
      `BPF20 = ${p.bpf20}, hipShare = ${p.hipShare}% of WB20, tauBase = ${p.tauBase} ± ${p.tauBaseSD} SUVR, pTau217 = ${p.ptauBase} pg/mL (log SD ${p.ptauSD}), WMH50 = ${p.wmh50} mL (log SD ${p.wmhSD}).`,
    ),
  );

  return out;
}

export function describeClinicalStructured(
  params: WorldParams,
  plainLines: readonly string[],
): StructuredEquation[] {
  const cdrPostLatex = params.cdrLin
    ? `\\min\\!\\left(18,\\; 3 + \\frac{6}{${params.cdr9}}\\,\\max(0,\\; ${params.demThresh} - g)\\right)`
    : `3 + 15\\left(1 - \\exp\\!\\left(-\\frac{\\max(0,\\; ${params.demThresh} - g)}{\\mathrm{cdrS}}\\right)\\right)`;

  const floorLatex =
    params.cogFloor > 0
      ? `g_{\\mathrm{obs}} = -\\frac{${params.cogFloor}}{2} - \\frac{${params.cogFloor}}{2}\\left(1 - \\exp\\!\\left(\\frac{g + ${(params.cogFloor / 2).toFixed(2)}}{${(params.cogFloor / 2).toFixed(2)}}\\right)\\right)\\quad\\text{for } g < -${(params.cogFloor / 2).toFixed(2)}`
      : `g_{\\mathrm{obs}} = g\\quad(\\text{behavioral floor disabled})`;

  return [
    eq(
      "Global cognition",
      `g(a) = \\frac{\\mathrm{mem}(a) + \\mathrm{spd}(a) + \\mathrm{exe}(a)}{3}`,
      plainLines[0] ?? "",
      [],
      "Computed from unfloored domain z-scores.",
    ),
    eq(
      "Dementia criterion",
      `\\mathrm{Dem}(a) \\iff g(a) \\le ${params.demThresh}\\,\\mathrm{SD} \\;\\land\\; \\bigl(g_{40} - g(a)\\bigr) \\ge ${params.demDecline}\\,\\mathrm{SD}`,
      plainLines[1] ?? "",
      [ref(params, "demThresh", " SD"), ref(params, "demDecline", " SD")],
      "Irreversible once triggered.",
    ),
    eq(
      "MMSE",
      `\\mathrm{MMSE}(g) = \\mathrm{clamp}_{[0,30]}\\!\\left(\\mathrm{round}\\!\\left(30 - \\frac{30}{1 + \\exp\\!\\left(\\frac{${params.mmseMid} + g}{0.75}\\right)}\\right)\\right)`,
      plainLines[2] ?? "",
      [ref(params, "mmseMid")],
    ),
    eq(
      "CDR-SB & MCI staging",
      `\\mathrm{CDR\\text{-}SB}_{\\mathrm{dem}} = ${cdrPostLatex},\\qquad \\mathrm{MCI} \\iff \\neg\\mathrm{Dem} \\land \\mathrm{CDR\\text{-}SB} \\in [0.5,\\,2.5]`,
      plainLines[3] ?? "",
      [ref(params, "cdrMci", " SD"), ref(params, "cdrLin"), ref(params, "cdr9", " SD")],
      `0.5-point steps in [0, 18]; pre-dementia rise begins within cdrMci = ${params.cdrMci} SD of dementia threshold.`,
    ),
    eq(
      "Behavioral floor",
      floorLatex,
      plainLines[4] ?? "",
      [ref(params, "cogFloor", " SD")],
      params.cogFloor > 0 ? "Applied only after clinical staging." : undefined,
    ),
    eq(
      "Exceptional aging thresholds",
      `\\mathrm{SuperAger}:\\; \\mathrm{mem} \\ge \\mu_{56\\text{--}66} + ${params.saThr}\\,\\sigma,\\qquad \\mathrm{Maintainer}:\\; \\mathrm{FS} - \\mathrm{AFS} \\ge ${params.mtSD}\\,\\sigma`,
      plainLines[5] ?? "",
      [ref(params, "saThr", " SD"), ref(params, "mtSD", " SD")],
      "SuperAger follows Northwestern rule; Maintainer follows Josefsson residualized slope.",
    ),
  ];
}

export function describeMortalityStructured(
  config: WorldConfig,
  plainLines: readonly string[],
): StructuredEquation[] {
  const p = config.p;
  const mort = config.mortality ?? DEFAULT_MORTALITY_TABLE;
  const spec = mort.adultGompertz;

  const childEq = p.child
    ? eq(
        "Childhood mortality (< 18)",
        `q_{\\mathrm{child}}(b) = q_{0}(b) \\cdot ${p.chSesHR}^{-\\mathrm{SES}} \\cdot ${p.chAbilHR}^{-A}`,
        plainLines[0] ?? "",
        [ref(p, "child"), ref(p, "chSesHR", "x"), ref(p, "chAbilHR", "x")],
        `Actuarial table: ${mort.childhoodByBirthYear.source}.`,
      )
    : eq(
        "Childhood mortality (< 18)",
        `q_{\\mathrm{child}} = 0\\quad(\\text{disabled})`,
        plainLines[0] ?? "",
        [ref(p, "child")],
      );

  const adultEq = eq(
    "Adult Gompertz mortality",
    `h_{\\mathrm{mort}}(a) = \\left(${spec.backgroundHazard} + ${(p.mort70 / 100).toFixed(4)} \\cdot 2^{\\frac{a - ${spec.anchorAge}}{${spec.doublingYears}}}\\right) \\cdot ${p.femHR}^{\\mathbb{I}_{\\mathrm{F}}} \\cdot ${p.sesHR}^{\\mathrm{SES}} \\cdot \\left(1 - \\frac{${p.mortImprove}}{100}\\right)^{\\frac{b - 1950}{10}}`,
    plainLines[1] ?? "",
    [
      ref(p, "mort70", "%/y"),
      ref(p, "femHR", "x"),
      ref(p, "sesHR", "x/SD"),
      ref(p, "mortImprove", "%/dec"),
    ],
    `Baseline ${(p.mort70 / 100).toFixed(4)}/y at age ${spec.anchorAge}, doubling every ${spec.doublingYears}y + background ${spec.backgroundHazard}/y.`,
  );

  const stageTerms = [
    `\\mathrm{CDR}\\,0.5: ${p.demHR}\\times`,
    `\\mathrm{CDR}\\,1: ${p.demHR1}\\times`,
    `\\mathrm{CDR}\\,2: ${p.demHR2}\\times`,
    `\\mathrm{CDR}\\,3: ${p.demHR3}\\times`,
  ];
  const stageParams: EquationParamRef[] = [
    ref(p, "demHR", "x"),
    ref(p, "demHR1", "x"),
    ref(p, "demHR2", "x"),
    ref(p, "demHR3", "x"),
  ];
  if (p.mets) {
    stageTerms.push(`\\mathrm{CV}: ${p.metsHR}\\times`);
    stageParams.push(ref(p, "metsHR", "x"));
  }
  const stageEq = eq(
    "Dementia & vascular hazard multipliers",
    `\\mathrm{HR}_{\\mathrm{stage}} = \\left\\{\\; ${stageTerms.join(",\\; ")} \\;\\right\\}${p.rare ? `\\;+\\;${mort.rareVariantAddedMortality}\\,\\mathrm{y}^{-1}\\,\\mathbb{I}_{\\mathrm{rare}}` : ""}`,
    plainLines[2] ?? "",
    stageParams,
  );

  return [childEq, adultEq, stageEq];
}

function describeAdStructured(
  params: WorldParams,
  expanded: boolean,
  plainLines: readonly string[],
): StructuredEquation[] {
  const alphaA = Math.LN2 / params.amyDbl;
  const aFrom = clamp(params.amyFrom, 40, 65);
  const expA0 = Math.exp(-(70 - aFrom) * alphaA);
  const h70 =
    expA0 < 1 ? (-Math.log(1 - Math.min(99.9, params.aPos70) / 100) * alphaA) / (1 - expA0) : 0;

  const tollLatex =
    params.cogTY > 0
      ? `c_{T}(D) = \\frac{D^{3}}{D^{3} + ${params.cogTY}^{3}}`
      : params.cogCap > 0
        ? `c_{T}(D) = ${params.cogCap}\\left(1 - \\exp\\!\\left(-\\frac{D}{${params.cogCap}}\\right)\\right)`
        : `c_{T}(D) = D`;

  const modeEq = expanded
    ? eq(
        "Expanded pathway weights",
        `w_{\\tau,\\mathrm{lvl}} = ${params.xwL},\\quad w_{\\tau,\\mathrm{rise}} = ${params.xwC},\\quad w_{A\\beta} = ${params.xwA},\\quad \\text{plaqueDrive} = ${params.xDrv}\\%`,
        plainLines[0] ?? "",
        [
          ref(params, "adx"),
          ref(params, "xwL"),
          ref(params, "xwC"),
          ref(params, "xwA"),
          ref(params, "xDrv", "%"),
        ],
        "Matches Basic AD bit-for-bit when untreated and weights = (1, 0, 0).",
      )
    : eq(
        "Basic pathway weights",
        `w_{\\tau,\\mathrm{lvl}} = 1,\\quad w_{\\tau,\\mathrm{rise}} = 0,\\quad w_{A\\beta} = 0,\\quad \\text{plaqueDrive} = 0\\%`,
        plainLines[0] ?? "",
        [ref(params, "ad")],
      );

  return [
    modeEq,
    eq(
      "Amyloid onset hazard",
      `h_{A\\beta}(a) = ${h70.toFixed(5)} \\cdot 2^{\\frac{a - 70}{${params.amyDbl}}} \\cdot \\mathrm{HR}_{\\mathrm{APOE,PRS}} \\cdot ${params.sleepAmy}^{s_{T}} \\cdot \\exp(-${params.resistSD}\\,R)\\quad(a \\ge ${aFrom})`,
      plainLines[1] ?? "",
      [
        ref(params, "aPos70", "%"),
        ref(params, "amyDbl", "y"),
        ref(params, "amyFrom", "y"),
        ref(params, "sleepAmy", "x/SD"),
        ref(params, "resistSD"),
      ],
      `Calibrated to ${params.aPos70}% Aβ+ by age 70 in ε3/ε3.`,
    ),
    eq(
      "Amyloid PET Richards curve",
      `\\mathrm{CL}(a) = \\mathrm{CL}_{0} + \\mathrm{CL}_{\\max}\\left(1 + \\nu\\,e^{-${params.amyK}(a - a_{\\mathrm{mid}})}\\right)^{-1/${params.amyNu}},\\quad a_{f} = \\mathrm{clamp}_{[0,1]}\\!\\left(\\frac{\\mathrm{CL} - 12}{88}\\right)`,
      plainLines[2] ?? "",
      [
        ref(params, "amyK", "/y"),
        ref(params, "amyNu"),
        ref(params, "amyMax", " CL"),
        ref(params, "amyMaxSD"),
      ],
      `Plateau mean ${params.amyMax} CL (log SD ${params.amyMaxSD}).`,
    ),
    eq(
      "Tau PET logistic trajectory",
      `\\Delta\\mathrm{SUVR}_{\\tau}(a) = \\frac{\\tau_{\\max}}{1 + \\exp\\!\\left(-k_{\\tau}(a - t_{\\mathrm{mid}})\\right)},\\quad k_{\\tau} = ${params.tauK} \\cdot ${params.tauE4}^{n_{\\varepsilon 4}} \\cdot ${params.tauFem}^{\\mathbb{I}_{\\mathrm{F}}}`,
      plainLines[3] ?? "",
      [
        ref(params, "lag", "y"),
        ref(params, "lagSD"),
        ref(params, "tauK", "/y"),
        ref(params, "tauE4", "x"),
        ref(params, "tauFem", "x"),
        ref(params, "tauMax", " SUVR"),
      ],
      `Lag = ${params.lag}y (log SD ${params.lagSD}, ${params.lagPos ? "from ≥20 CL" : "from seed"}); τ_max = ${params.tauMax} SUVR (log SD ${params.tauMaxSD}).`,
    ),
    eq(
      "Plasma pTau217",
      `\\mathrm{pTau217}(a) = \\mathrm{pTau}_{0} \\cdot ${params.pAmyX}^{a_{f,p}} \\cdot ${params.pTauX}^{\\tau / \\tau_{\\max}} \\cdot \\exp\\!\\left(\\frac{${params.pAge}}{100}\\max(0, a - 60)\\right)`,
      plainLines[4] ?? "",
      [
        ref(params, "pAmyX", "x"),
        ref(params, "pAmyK", " CL"),
        ref(params, "pTauX", "x"),
        ref(params, "pAge", "%/y"),
      ],
      `Amyloid pTau217 saturation scale pAmyK = ${params.pAmyK} CL.`,
    ),
    eq(
      "AD atrophy & saturated cognitive toll",
      `${tollLatex},\\quad \\Delta_{\\mathrm{mem,spd,exe,mot,sem}} = -(${params.tauMem},\\,${params.tauSpd},\\,${params.tauExe},\\,${params.tauMot},\\,${params.tauSem})\\cdot c_{T}(D)\\cdot b_{\\mathrm{cog}} v_{m}`,
      plainLines[5] ?? "",
      [
        ref(params, "tauHipp", "%/y"),
        ref(params, "tauCtx", "%/y"),
        ref(params, "tauWB", "%/y"),
        ref(params, "tauMem"),
        ref(params, "tauSpd"),
        ref(params, "tauExe"),
        ref(params, "tauMot"),
        ref(params, "tauSem"),
        params.cogTY > 0 ? ref(params, "cogTY") : ref(params, "cogCap"),
        ref(params, "sexAD", "x"),
      ],
      `Tau+ (≥1.30 SUVR) atrophy: hip ${params.tauHipp}%/SUVR-y (+${params.amyHipp}% amy), ctx ${params.tauCtx}%, wb ${params.tauWB}%; semantic loss activates at CDR-SB ≥ ${params.semCdr}; sexAD = ${params.sexAD}x.`,
    ),
  ];
}

export function describeBuiltinChainStructured(
  chainId: string,
  params: WorldParams,
  _config: WorldConfig,
  plainLines: readonly string[],
): StructuredEquation[] | null {
  switch (chainId) {
    case "aging": {
      if (!params.aging) {
        return [
          eq(
            "Aging & personal drift",
            `r_{\\mathrm{age}} = 0\\quad(\\text{disabled})`,
            plainLines[0] ?? "",
            [ref(params, "aging")],
          ),
        ];
      }
      const cd = params.cogDbl > 0 ? params.cogDbl : params.accel;
      const maintLatex = params.maintOn
        ? `m_{\\mathrm{fac}} = \\exp\\!\\left(-${params.maintSD}\\,M - \\tfrac{1}{2}${params.maintSD}^{2}\\right)\\cdot ${params.sexAging}^{\\mathbb{I}_{\\mathrm{F}}}`
        : `m_{\\mathrm{fac}} = ${params.sexAging}^{\\mathbb{I}_{\\mathrm{F}}}\\quad(\\text{maintOn} = \\mathrm{false})`;
      const lateRiseLatex = isLateRiseActive(params)
        ? `r_{\\mathrm{late}}(a) = (${params.mem70},\\,${params.spd70},\\,${params.exe70})\\cdot 2^{\\frac{a - 70}{${cd}}}`
        : `r_{\\mathrm{late}}(a) = 0`;
      const driftParts = [
        params.memDrift > 0 ? `\\sigma_{\\mathrm{mem}}=${params.memDrift}` : null,
        params.spdDrift > 0 ? `\\sigma_{\\mathrm{spd}}=${params.spdDrift}` : null,
        params.exeDrift > 0 ? `\\sigma_{\\mathrm{exe}}=${params.exeDrift}` : null,
        params.semDrift > 0 ? `\\sigma_{\\mathrm{sem}}=${params.semDrift}` : null,
        params.gDrift > 0 ? `\\sigma_{g}=${params.gDrift}` : null,
      ].filter((s): s is string => s !== null);
      const driftLatex =
        driftParts.length > 0
          ? `\\Delta_{\\mathrm{drift}}(a) \\sim \\mathcal{N}\\!\\bigl(0,\\; \\sigma^{2}\\,\\mathrm{grw}(a)^{2}\\bigr),\\quad ${driftParts.join(",\\; ")}`
          : `\\Delta_{\\mathrm{drift}}(a) = 0`;

      return [
        eq("Aging multiplier", maintLatex, plainLines[0] ?? "", [
          ref(params, "maintOn"),
          ref(params, "maintSD"),
          ref(params, "sexAging", "x"),
        ]),
        eq(
          "Cognitive linear & late-rise rates",
          `r_{\\mathrm{lin}} = (${params.memLin},\\,${params.spdLin},\\,${params.exeLin},\\,-${params.semAge})\\,\\frac{\\mathrm{SD}}{\\mathrm{y}},\\qquad ${lateRiseLatex}`,
          plainLines[1] ?? "",
          [
            ref(params, "memLin", " SD/y"),
            ref(params, "spdLin", " SD/y"),
            ref(params, "exeLin", " SD/y"),
            ref(params, "semAge", " SD/y"),
            ref(params, "mem70", " SD/y"),
            ref(params, "spd70", " SD/y"),
            ref(params, "exe70", " SD/y"),
            ref(params, "cogDbl", "y"),
          ],
          `Linear onset ages: mem/exe ≥ ${params.linAge}, spd ≥ ${params.spdLinAge}, sem ≥ 40.`,
        ),
        eq(
          "Motivation exponential rate",
          `r_{\\mathrm{mot}}(a) = ${params.mot70} \\cdot 2^{\\frac{a - 70}{${params.accel}}}\\,\\frac{\\mathrm{SD}}{\\mathrm{y}}`,
          plainLines[2] ?? "",
          [ref(params, "mot70", " SD/y"), ref(params, "accel", "y")],
        ),
        eq(
          "Personal cognitive drift",
          driftLatex,
          plainLines[3] ?? "",
          [
            ref(params, "memDrift", " SD/y"),
            ref(params, "spdDrift", " SD/y"),
            ref(params, "exeDrift", " SD/y"),
            ref(params, "semDrift", " SD/y"),
            ref(params, "driftAge", "y"),
            ref(params, "driftDbl", "y"),
            ref(params, "driftTop", "y"),
          ],
          `Active from age ${params.driftAge}, doubles every ${params.driftDbl}y, full amplitude from age ${params.driftTop}.`,
        ),
        eq(
          "Age-related pathology & biomarkers",
          `t_{\\mathrm{PART}}(a) = ${params.partRate}\\,\\max(0, a - 50),\\qquad w_{\\mathrm{bg}}(a) = \\mathrm{wmh}_{50}\\cdot \\exp\\!\\left(\\frac{${params.wmhAge}}{100}\\,m_{f}\\,(a - 50)\\right)`,
          plainLines[4] ?? "",
          [
            ref(params, "partRate", " SUVR/y"),
            ref(params, "partSD"),
            ref(params, "pAge", "%/y"),
            ref(params, "wmhAge", "%/y"),
          ],
          `PART log SD = ${params.partSD}; pTau217 age slope = ${params.pAge}%/y for a > 60.`,
        ),
        eq(
          "Age-related structural atrophy",
          `r_{\\mathrm{hip}} = \\begin{cases} ${params.hipLoss}\\%/\\mathrm{y} & a < a_{\\mathrm{knee}} \\\\ ${params.hipAge}\\%/\\mathrm{y}\\,(+${params.hipAcc}\\%/\\mathrm{dec}) & a \\ge a_{\\mathrm{knee}} \\end{cases},\\quad r_{\\mathrm{ctx}}(a) = ${params.ctx70}\\%\\cdot 2^{\\frac{a - 70}{${params.accel}}}`,
          plainLines[5] ?? "",
          [
            ref(params, "hipLoss", "%/y"),
            ref(params, "hipKnee", "y"),
            ref(params, "hipAge", "%/y"),
            ref(params, "hipAcc", "%/dec"),
            ref(params, "ctx70", "%/y"),
            ref(params, "wbAge", "%/y"),
          ],
          `Hippocampal knee = ${params.hipKnee} ± ${params.hipKneeSD}y; whole-brain linear loss = ${params.wbAge}%/y from age 20.`,
        ),
      ];
    }

    case "falling_resilience": {
      if (!params.resil) {
        return [
          eq(
            "Resistance & resilience",
            `b_{\\mathrm{brain}} = b_{\\mathrm{cog}} = v_{m}(a) = 1\\quad(\\text{disabled})`,
            plainLines[0] ?? "",
            [ref(params, "resil")],
          ),
        ];
      }
      const fallEq =
        params.resFallDbl > 0
          ? eq(
              "Falling resilience multiplier",
              `v_{m}(a) = \\begin{cases} 1 & a \\le ${params.resFallAge} \\\\ 2^{\\frac{a - ${params.resFallAge}}{${params.resFallDbl}}} & a > ${params.resFallAge} \\end{cases}`,
              plainLines[1] ?? "",
              [ref(params, "resFallAge", "y"), ref(params, "resFallDbl", "y")],
              "Multiplies AD, LATE, and WMH cognitive tolls.",
            )
          : eq(
              "Falling resilience multiplier",
              `v_{m}(a) = 1\\quad\\forall a\\quad(\\mathrm{resFallDbl} = 0)`,
              plainLines[1] ?? "",
              [ref(params, "resFallDbl", "y"), ref(params, "resFallAge", "y")],
            );
      return [
        eq(
          "Latent resistance & resilience",
          `\\sigma_{R} = ${params.resistSD},\\quad \\sigma_{Q} = ${params.resilSD},\\quad \\mathrm{Corr}(R, Q, M) = ${params.traitR}`,
          plainLines[0] ?? "",
          [ref(params, "resistSD"), ref(params, "resilSD"), ref(params, "traitR")],
        ),
        fallEq,
      ];
    }

    case "ad_cascade_basic": {
      if (!params.ad) {
        return [
          eq(
            "AD cascade (basic)",
            params.adx
              ? `\\text{Inactive — superseded by AD cascade (expanded)}`
              : `\\text{Disabled}\\quad(\\mathrm{ad} = \\mathrm{false})`,
            plainLines[0] ?? "",
            [ref(params, "ad"), ref(params, "adx")],
          ),
        ];
      }
      return describeAdStructured(params, false, plainLines);
    }

    case "ad_cascade_expanded": {
      if (!params.adx || params.ad) {
        return [
          eq(
            "AD cascade (expanded)",
            params.ad && params.adx
              ? `\\text{Invalid state: both } \\mathrm{ad} \\text{ and } \\mathrm{adx} \\text{ enabled}`
              : `\\text{Disabled}\\quad(\\mathrm{adx} = \\mathrm{false})`,
            plainLines[0] ?? "",
            [ref(params, "adx")],
          ),
        ];
      }
      return describeAdStructured(params, true, plainLines);
    }

    case "late": {
      if (!params.late) {
        return [
          eq("LATE (TDP-43)", `l_{f}(a) = 0\\quad(\\text{disabled})`, plainLines[0] ?? "", [
            ref(params, "late"),
          ]),
        ];
      }
      return [
        eq(
          "LATE onset & progression ramp",
          `l_{f}(a) = \\mathrm{clamp}_{[0,1]}\\!\\left(\\frac{a - a_{\\mathrm{LATE}}}{8}\\right),\\quad \\mathrm{HR}_{\\mathrm{LATE}|A\\beta+} = ${params.lateAD}\\times`,
          plainLines[0] ?? "",
          [ref(params, "late85", "%"), ref(params, "lateAD", "x")],
          `Baseline ${params.late85}% cumulative risk by age 85 (from age 40, doubling every 8y).`,
        ),
        eq(
          "LATE structural atrophy",
          `\\Delta_{\\mathrm{hip,ctx,wb}} = -(${params.lateHipp},\\,${params.lateCtx},\\,${params.lateWB})\\%/\\mathrm{y} \\cdot l_{f}(a) \\cdot b_{\\mathrm{brain}}`,
          plainLines[1] ?? "",
          [
            ref(params, "lateHipp", "%/y"),
            ref(params, "lateCtx", "%/y"),
            ref(params, "lateWB", "%/y"),
          ],
        ),
        eq(
          "LATE cognitive toll",
          `\\Delta_{\\mathrm{mem,spd,exe}} = -(${params.lateMem},\\,${params.lateSpd},\\,${params.lateExe})\\,\\mathrm{SD} \\cdot l_{f}(a) \\cdot b_{\\mathrm{cog}}\\,v_{m}\\cdot ${params.sexLate}^{\\mathbb{I}_{\\mathrm{F}}}`,
          plainLines[2] ?? "",
          [
            ref(params, "lateMem", " SD"),
            ref(params, "lateSpd", " SD"),
            ref(params, "lateExe", " SD"),
            ref(params, "sexLate", "x"),
          ],
        ),
      ];
    }

    case "cardiovascular": {
      if (!params.mets) {
        return [
          eq(
            "Cardiovascular & WMH lesions",
            `w_{\\mathrm{les}}(a) = 0\\quad(\\text{disabled; background } w_{\\mathrm{bg}} \\text{ remains active})`,
            plainLines[0] ?? "",
            [ref(params, "mets")],
          ),
        ];
      }
      return [
        eq(
          "Vascular risk onset",
          `P_{\\mathrm{CV}}(60) = ${params.mets60}\\%,\\quad \\mathrm{HR}_{\\mathrm{CV}} = ${params.metsSES}^{-\\mathrm{SES}} \\cdot ${params.sleepCVin}^{s_{T}} \\cdot ${params.engCV}^{e_{T}}\\quad(a \\ge 25)`,
          plainLines[0] ?? "",
          [
            ref(params, "mets60", "%"),
            ref(params, "metsSES", "x"),
            ref(params, "sleepCVin", "x"),
            ref(params, "engCV", "x"),
          ],
        ),
        eq(
          "WMH lesion onset",
          `P_{\\mathrm{WMH}}(85) = ${params.wmh85}\\%,\\quad h_{\\mathrm{WMH}}(a) \\propto 2^{\\frac{a}{${params.wmhDbl}}} \\cdot ${params.wmhHR}^{\\mathbb{I}_{\\mathrm{CV}}} \\cdot ${params.amyWMH}^{\\mathbb{I}_{A\\beta+}}\\quad(a \\ge 40)`,
          plainLines[1] ?? "",
          [
            ref(params, "wmh85", "%"),
            ref(params, "wmhDbl", "y"),
            ref(params, "wmhHR", "x"),
            ref(params, "amyWMH", "x"),
          ],
        ),
        eq(
          "WMH logistic growth",
          `w_{\\mathrm{les}}(a) = \\frac{W_{\\max}}{1 + \\left(\\frac{W_{\\max}}{${params.wmhSeed}} - 1\\right)\\exp\\!\\left(-\\frac{${params.wmhGrow}}{100}(a - a_{\\mathrm{WMH}})\\right)}`,
          plainLines[2] ?? "",
          [
            ref(params, "wmhGrow", "%/y"),
            ref(params, "wmhGrowSD"),
            ref(params, "wmhSeed", " mL"),
            ref(params, "wmhCap", " mL"),
            ref(params, "wmhCapSD"),
          ],
          `Growth rate log SD = ${params.wmhGrowSD}; plateau mean ${params.wmhCap} mL (log SD ${params.wmhCapSD}).`,
        ),
        eq(
          "Vascular atrophy & mortality",
          `\\Delta_{\\mathrm{hip,ctx,wb}} = -(${params.metsAtrophy},\\,${params.metsCtx},\\,${params.cvWB})\\%/\\mathrm{y},\\qquad \\mathrm{HR}_{\\mathrm{mort,CV}} = ${params.metsHR}\\times`,
          plainLines[3] ?? "",
          [
            ref(params, "metsAtrophy", "%/y"),
            ref(params, "metsCtx", "%/y"),
            ref(params, "cvWB", "%/y"),
            ref(params, "metsHR", "x"),
            ref(params, "sexCV", "x"),
          ],
        ),
        eq(
          "WMH cognitive & motivation toll",
          `\\Delta_{\\mathrm{mem,spd,exe,mot}} = -(${params.wmhMem},\\,${params.wmhSpd},\\,${params.wmhExe},\\,${params.wmhMot})\\cdot \\log_{2}\\!\\bigl(\\max(1,\\,\\mathrm{WMH})\\bigr)\\cdot v_{m}`,
          plainLines[4] ?? "",
          [
            ref(params, "wmhMem", " SD"),
            ref(params, "wmhSpd", " SD"),
            ref(params, "wmhExe", " SD"),
            ref(params, "wmhMot", " SD"),
          ],
        ),
      ];
    }

    case "stroke": {
      if (!params.stroke) {
        return [
          eq("Clinical stroke", `s_{f}(a) = 0\\quad(\\text{disabled})`, plainLines[0] ?? "", [
            ref(params, "stroke"),
          ]),
        ];
      }
      return [
        eq(
          "Clinical stroke onset",
          `P_{\\mathrm{str}}(75) = ${params.stroke75}\\%,\\quad h_{\\mathrm{str}}(a) \\propto 2^{\\frac{a}{${params.strokeDbl}}} \\cdot ${params.strokeMetsHR}^{\\mathbb{I}_{\\mathrm{CV}}} \\cdot ${params.sexStroke}^{\\mathbb{I}_{\\mathrm{F}}}\\quad(a \\ge 40)`,
          plainLines[0] ?? "",
          [
            ref(params, "stroke75", "%"),
            ref(params, "strokeDbl", "y"),
            ref(params, "strokeMetsHR", "x"),
            ref(params, "sexStroke", "x"),
          ],
        ),
        eq(
          "Stroke severity & progression",
          `\\ln(s_{\\mathrm{sev}}) \\sim \\mathcal{N}\\!\\left(-\\tfrac{1}{2}${params.strokeSevSD}^{2},\\; ${params.strokeSevSD}^{2}\\right),\\qquad s_{f}(a) = \\min\\!\\bigl(1.5,\\; 1 + 0.04\\,(a - a_{\\mathrm{str}})\\bigr)`,
          plainLines[1] ?? "",
          [ref(params, "strokeSevSD")],
          "Mean unit severity; acute step-drop plus 4%/y secondary vascular progression capped at 1.5x.",
        ),
        eq(
          "Stroke cognitive, focal & mortality toll",
          `\\Delta_{\\mathrm{mem,spd,exe,mot}} = -(${params.strokeMem},\\,${params.strokeSpd},\\,${params.strokeExe},\\,${params.strokeMot})\\cdot s_{\\mathrm{sev}}\\,s_{f}(a)\\,b_{\\mathrm{cog}}\\,v_{m},\\quad \\mathrm{HR}_{\\mathrm{mort}} = ${params.strokeMortHR}\\times`,
          plainLines[2] ?? "",
          [
            ref(params, "strokeMem", " SD"),
            ref(params, "strokeSpd", " SD"),
            ref(params, "strokeExe", " SD"),
            ref(params, "strokeMot", " SD"),
            ref(params, "strokeMortHR", "x"),
          ],
          `Acute focal loss: hip ${STROKE_ACUTE_HIPP_PCT}%, ctx ${STROKE_ACUTE_CTX_PCT}%, wb ${STROKE_ACUTE_WB_PCT}%.`,
        ),
      ];
    }

    case "lewy_body": {
      if (!params.lewy) {
        return [
          eq(
            "Lewy body (α-synuclein)",
            `l_{\\mathrm{LB}}(a) = 0\\quad(\\text{disabled})`,
            plainLines[0] ?? "",
            [ref(params, "lewy")],
          ),
        ];
      }
      return [
        eq(
          "Lewy body onset hazard",
          `P_{\\mathrm{LB}}(80) = ${params.lewy80}\\%,\\quad h_{\\mathrm{LB}}(a) \\propto 2^{\\frac{\\min(a,\\,${LEWY_HAZARD_PLATEAU_AGE})}{${LEWY_HAZARD_DOUBLING_YRS}}} \\cdot ${params.lewyAD}^{\\mathbb{I}_{A\\beta+}} \\cdot ${params.sexLewy}^{\\mathbb{I}_{\\mathrm{F}}}\\quad(a \\ge ${LEWY_ONSET_MIN_AGE})`,
          plainLines[0] ?? "",
          [ref(params, "lewy80", "%"), ref(params, "lewyAD", "x"), ref(params, "sexLewy", "x")],
          `Hazard doubles every ${LEWY_HAZARD_DOUBLING_YRS}y until age ${LEWY_HAZARD_PLATEAU_AGE}, then plateaus.`,
        ),
        eq(
          "Lewy body ramp & atrophy",
          `l_{\\mathrm{LB}}(a) = \\mathrm{clamp}_{[0,1]}\\!\\left(\\frac{a - a_{\\mathrm{LB}}}{${LEWY_RAMP_YRS}}\\right),\\quad \\Delta_{\\mathrm{ctx,wb,hip}} = -(${params.lewyCtx},\\,${(params.lewyCtx * LEWY_WB_RATIO).toFixed(2)},\\,${(params.lewyCtx * LEWY_HIPP_RATIO).toFixed(2)})\\%/\\mathrm{y}\\cdot l_{\\mathrm{LB}}\\cdot b_{\\mathrm{brain}}`,
          plainLines[1] ?? "",
          [ref(params, "lewyCtx", "%/y")],
          "Hippocampal-sparing cortical/whole-brain atrophy.",
        ),
        eq(
          "Lewy body cognitive toll & mortality",
          `\\Delta_{\\mathrm{mem,spd,exe,mot}} = -(${params.lewyMem},\\,${params.lewySpd},\\,${params.lewyExe},\\,${params.lewyMot})\\cdot l_{\\mathrm{LB}}(a)\\,b_{\\mathrm{cog}}\\,v_{m},\\quad \\mathrm{HR}_{\\mathrm{mort}} = ${params.lewyMortHR}\\times`,
          plainLines[2] ?? "",
          [
            ref(params, "lewyMem", " SD"),
            ref(params, "lewySpd", " SD"),
            ref(params, "lewyExe", " SD"),
            ref(params, "lewyMot", " SD"),
            ref(params, "lewyMortHR", "x"),
          ],
        ),
      ];
    }

    case "early_non_ad": {
      if (!params.ftld) {
        return [
          eq(
            "FTLD & early-onset non-AD",
            `e_{f}(a) = 0\\quad(\\text{disabled})`,
            plainLines[0] ?? "",
            [ref(params, "ftld")],
          ),
        ];
      }
      return [
        eq(
          "Midlife FTLD onset",
          `P_{\\mathrm{FTLD}} = ${params.ftldRisk}\\%,\\qquad a_{\\mathrm{FTLD}} \\sim \\mathrm{clamp}_{[${FTLD_MIN_ONSET_AGE},${FTLD_MAX_ONSET_AGE}]}\\!\\Bigl(\\mathcal{N}(${params.ftldPeakAge},\\; ${params.ftldPeakSD}^{2})\\Bigr)`,
          plainLines[0] ?? "",
          [
            ref(params, "ftldRisk", "%"),
            ref(params, "ftldPeakAge", "y"),
            ref(params, "ftldPeakSD", "y"),
          ],
          "Amyloid- and APOE-independent early-onset dementia pathway.",
        ),
        eq(
          "FTLD ramp & frontal atrophy",
          `e_{f}(a) = \\mathrm{clamp}_{[0,1]}\\!\\left(\\frac{a - a_{\\mathrm{FTLD}}}{${FTLD_RAMP_YRS}}\\right),\\quad \\Delta_{\\mathrm{ctx,wb,hip}} = -(${FTLD_CTX_PCT_YR},\\,${FTLD_WB_PCT_YR},\\,${FTLD_HIPP_PCT_YR})\\%/\\mathrm{y}\\cdot e_{f}(a)\\,b_{\\mathrm{brain}}`,
          plainLines[1] ?? "",
          [],
        ),
        eq(
          "FTLD cognitive toll & mortality",
          `\\Delta_{\\mathrm{exe,sem,mot,spd,mem}} = -(${params.ftldExe},\\,${params.ftldSem},\\,${params.ftldMot},\\,${params.ftldSpd},\\,${params.ftldMem})\\cdot e_{f}(a)\\,b_{\\mathrm{cog}}\\,v_{m},\\quad \\mathrm{HR}_{\\mathrm{mort}} = ${params.ftldMortHR}\\times`,
          plainLines[2] ?? "",
          [
            ref(params, "ftldExe", " SD"),
            ref(params, "ftldSem", " SD"),
            ref(params, "ftldMot", " SD"),
            ref(params, "ftldSpd", " SD"),
            ref(params, "ftldMem", " SD"),
            ref(params, "ftldMortHR", "x"),
          ],
        ),
      ];
    }

    case "sleep": {
      if (!params.sleep) {
        return [
          eq("Sleep disruption", `S(a) = 0\\quad(\\text{disabled})`, plainLines[0] ?? "", [
            ref(params, "sleep"),
          ]),
        ];
      }
      return [
        eq(
          "Baseline sleep trait",
          `s_{T} \\sim \\mathcal{N}(0,\\,1),\\quad \\mathrm{HR}_{A\\beta} = ${params.sleepAmy}^{s_{T}},\\quad \\mathrm{HR}_{\\mathrm{CV}} = ${params.sleepCVin}^{s_{T}}`,
          plainLines[0] ?? "",
          [ref(params, "sleepAmy", "x/SD"), ref(params, "sleepCVin", "x/SD")],
        ),
        eq(
          "Dynamic sleep disruption",
          `S(a) = ${params.sleepSD}\\,s_{T} + ${params.sleepAge}\\,\\frac{a - 40}{10} + ${params.sleepCV}\\,\\mathbb{I}_{\\mathrm{CV}} + ${params.sleepAD}\\,\\tau_{\\mathrm{AD,w}}`,
          plainLines[1] ?? "",
          [
            ref(params, "sleepSD"),
            ref(params, "sleepAge"),
            ref(params, "sleepCV"),
            ref(params, "sleepAD"),
          ],
        ),
        eq(
          "Sleep cognitive & motivation toll",
          `\\Delta_{\\mathrm{mem,spd,exe,mot}} = -(${params.sleepMem},\\,${params.sleepSpd},\\,${params.sleepExe},\\,${params.sleepMot})\\cdot S(a)\\cdot ${params.sexSleep}^{\\mathbb{I}_{\\mathrm{F}}}`,
          plainLines[2] ?? "",
          [
            ref(params, "sleepMem", " SD"),
            ref(params, "sleepSpd", " SD"),
            ref(params, "sleepExe", " SD"),
            ref(params, "sleepMot", " SD"),
            ref(params, "sexSleep", "x"),
          ],
        ),
      ];
    }

    case "engagement": {
      if (!params.engage) {
        return [
          eq(
            "Engagement",
            `E(a) = 0,\\quad f_{C} = f_{B} = 1\\quad(\\text{disabled})`,
            plainLines[0] ?? "",
            [ref(params, "engage")],
          ),
        ];
      }
      return [
        eq(
          "Baseline engagement trait",
          `e_{T} = ${params.engSES}\\,\\mathrm{SES} + ${params.engAbil}\\,A + \\varepsilon_{E},\\qquad \\mathrm{HR}_{\\mathrm{CV}} = ${params.engCV}^{e_{T}}`,
          plainLines[0] ?? "",
          [ref(params, "engSES"), ref(params, "engAbil"), ref(params, "engCV", "x/SD")],
        ),
        eq(
          "Dynamic engagement",
          `E_{0}(a) = e_{T} - ${params.engAge}\\,\\frac{\\max(0, a - 60)}{10} - ${params.engRetire}\\,\\mathbb{I}_{a \\ge 65} - ${params.engDem}\\,\\mathbb{I}_{\\mathrm{dem}} - ${params.engCVill}\\,\\mathbb{I}_{\\mathrm{CV}}`,
          plainLines[1] ?? "",
          [
            ref(params, "engAge"),
            ref(params, "engRetire"),
            ref(params, "engDem"),
            ref(params, "engCVill"),
          ],
        ),
        eq(
          "Engagement protection & motivation",
          `\\Delta_{\\mathrm{mot}} = +${params.engMot}\\,f_{xE}\\,E,\\quad f_{C} = \\exp(-\\beta_{EC} E)\\;(${params.engCog}\\%/\\mathrm{SD}),\\quad f_{B} = \\exp(-\\beta_{EB} E)\\;(${params.engBrain}\\%/\\mathrm{SD})`,
          plainLines[2] ?? "",
          [
            ref(params, "engMot", " SD"),
            ref(params, "engCog", "%/SD"),
            ref(params, "engBrain", "%/SD"),
            ref(params, "sexEng", "x"),
          ],
        ),
      ];
    }

    case "terminal_decline": {
      if (!params.term) {
        return [
          eq("Terminal decline", `t_{q}(a) = 0\\quad(\\text{disabled})`, plainLines[0] ?? "", [
            ref(params, "term"),
          ]),
        ];
      }
      const tScl = Math.max(0.05, params.termDur) / TERM_GAMMA;
      return [
        eq(
          "Terminal entry hazard",
          `h_{\\mathrm{term}}(a) = \\frac{${params.termShare}}{100}\\,h_{\\mathrm{mort}}(a)\\cdot \\exp(\\theta \\cdot ${params.termDur})`,
          plainLines[0] ?? "",
          [ref(params, "termShare", "%"), ref(params, "termDur", "y")],
          "~30% of post-40 deaths enter terminal decline.",
        ),
        eq(
          "Weibull duration",
          `D_{\\mathrm{term}} \\sim \\mathrm{Weibull}\\!\\left(k = ${TERM_K},\\; \\lambda = ${tScl.toFixed(3)}\\,\\mathrm{y}\\right)`,
          plainLines[1] ?? "",
          [ref(params, "termDur", "y")],
          `Derived from mean duration ${params.termDur}y (~2.4y realized under competing mortality).`,
        ),
        eq(
          "Terminal cognitive fall",
          `t_{q}(a) = t_{\\mathrm{pace}}\\cdot \\max(0,\\; a - a_{\\mathrm{term}}),\\qquad \\mathbb{E}[t_{\\mathrm{pace}}] = ${params.termRate}\\,\\frac{\\mathrm{SD}}{\\mathrm{y}}`,
          plainLines[2] ?? "",
          [ref(params, "termRate", " SD/y"), ref(params, "termSD")],
          `Applied equally to mem, spd, exe, sem (log SD ${params.termSD}); zero effect on pathology or brain volume.`,
        ),
      ];
    }

    default:
      return null;
  }
}

/**
 * Fallback converter for third-party/custom causal chains that only implement plain `describeEquations()`.
 */
export function convertPlainLinesToStructured(
  lines: readonly string[],
  worldParams: WorldParams,
): StructuredEquation[] {
  const keySet = new Set<string>(Object.keys(worldParams));
  const tokenRe = /\b([a-zA-Z][a-zA-Z0-9_]*)\s*=/g;

  return lines.map((line) => {
    const colonIdx = line.indexOf(":");
    const hasSubject = colonIdx > 0 && colonIdx < 48;
    const subject = hasSubject ? line.slice(0, colonIdx).trim() : "Formula";
    const expr = hasSubject ? line.slice(colonIdx + 1).trim() : line;

    const seen = new Set<string>();
    const params: EquationParamRef[] = [];
    for (const m of expr.matchAll(tokenRe)) {
      const k = m[1] ?? "";
      if (keySet.has(k) && !seen.has(k)) {
        seen.add(k);
        params.push(ref(worldParams, k as keyof WorldParams));
      }
    }

    const latex = expr
      .replaceAll("<=", "\\le ")
      .replaceAll(">=", "\\ge ")
      .replaceAll("+/-", "\\pm ")
      .replaceAll("!=", "\\ne ")
      .replaceAll("~", "\\sim ")
      .replaceAll("*", "\\cdot ");

    return eq(subject, latex, line, params);
  });
}

export function buildLatexDocument(sections: {
  readonly baseline: readonly StructuredEquation[];
  readonly chains: readonly {
    readonly label: string;
    readonly active: boolean;
    readonly structured: readonly StructuredEquation[];
  }[];
  readonly clinical: readonly StructuredEquation[];
  readonly mortality: readonly StructuredEquation[];
}): string {
  const out: string[] = [];
  const pushSec = (title: string, items: readonly StructuredEquation[]): void => {
    out.push(`\\section*{${title}}`);
    for (const item of items) {
      out.push(`% ${item.subject}`);
      out.push(`\\[\n  ${item.latex}\n\\]`);
      if (item.note) {
        out.push(`% Note: ${item.note}`);
      }
    }
    out.push("");
  };

  pushSec("Baseline Determinants", sections.baseline);
  for (const ch of sections.chains) {
    pushSec(`${ch.label} (${ch.active ? "ACTIVE" : "INACTIVE"})`, ch.structured);
  }
  pushSec("Clinical Staging \\& Diagnostic Rules", sections.clinical);
  pushSec("Mortality \\& Hazard Multipliers", sections.mortality);
  return out.join("\n").trim();
}
