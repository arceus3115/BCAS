/**
 * Single-source-of-truth parameter schemas, default tables, validation checks,
 * and v104-compatible versioned JSON settings migration for @bcas/core.
 */

import type { ChainRegistry } from "./chains/registry.ts";
import type {
  AnalysisConfig,
  CohortCurveKey,
  CohortCurves,
  DropoutConfig,
  EnrollmentConfig,
  InterventionConfig,
  LongitudinalVarId,
  MeasurementConfig,
  MeasurementStageConfig,
  MeasureRuleConfig,
  MortalityTable,
  ParamDef,
  PhenotypeId,
  RecruitmentSetting,
  SelectionConfig,
  SelectionCriteriaValue,
  SelectionStrategyId,
  SettingsDocument,
  ValidationIssue,
  ValidationResult,
  WorldConfig,
  WorldParams,
} from "./types.ts";

export const SETTINGS_APP_NAME = "AgingBrain Simulator";
export const SETTINGS_SCHEMA_VERSION = 20;
export const AGE_MIN = 18;
export const AGE_MAX = 110;
export const WORLD_REF_TIV_ML = 1500;
export const APOE_E2_FREQ = 0.08;

/** Birth and exposure curve knots shared across all 10 cohort trajectories (1926–2026). */
export const COHORT_YEARS: readonly number[] = [
  1926, 1931, 1936, 1941, 1946, 1951, 1956, 1961, 1966, 1971, 1976, 1981, 1986, 1991, 1996, 2001,
  2006, 2011, 2016, 2021, 2026,
];

export const PHENOTYPE_IDS: readonly PhenotypeId[] = [
  "mem",
  "sem",
  "spd",
  "exe",
  "mot",
  "mmse",
  "cdr",
  "wba",
  "tiv",
  "hip",
  "ctx",
  "wmh",
  "amy",
  "ptau",
  "tau",
];

export const LONGITUDINAL_VAR_IDS: readonly LongitudinalVarId[] = [
  "mem",
  "sem",
  "spd",
  "exe",
  "mot",
  "mmse",
  "cdr",
  "wba",
  "hip",
  "ctx",
  "amy",
  "ptau",
  "tau",
  "wmh",
];

export interface CohortCurveDef {
  readonly key: CohortCurveKey;
  readonly label: string;
  readonly note: string;
  readonly unit: string;
  readonly max: number;
  readonly step: number;
  readonly byBirthYear: boolean;
  readonly defaultW: readonly number[];
  readonly defaultM: readonly number[];
}

export const COHORT_CURVE_DEFS: readonly CohortCurveDef[] = [
  {
    key: "edu",
    label: "Education",
    note: "share born that year who go to college",
    unit: "%",
    max: 100,
    step: 1,
    byBirthYear: true,
    defaultW: [19, 22, 24, 29, 38, 44, 48, 49, 56, 61, 62, 67, 70, 71, 72, 70, 68, 68, 68, 68, 68],
    defaultM: [26, 30, 33, 38, 49, 53, 50, 48, 52, 55, 54, 56, 61, 62, 62, 61, 54, 54, 54, 54, 54],
  },
  {
    key: "ch18",
    label: "Mortality by age 18",
    note: "% of those born that year who die before 18",
    unit: "%",
    max: 15,
    step: 0.01,
    byBirthYear: true,
    defaultW: [
      9.44, 7.91, 6.73, 5.56, 4.44, 3.5, 3.27, 3.01, 2.67, 2.32, 1.94, 1.59, 1.39, 1.2, 1.06, 0.93,
      0.85, 0.76, 0.7, 0.65, 0.6,
    ],
    defaultM: [
      11.59, 9.83, 8.51, 7.18, 5.82, 4.68, 4.41, 4.11, 3.63, 3.14, 2.63, 2.16, 1.88, 1.61, 1.41,
      1.23, 1.11, 1, 0.93, 0.86, 0.8,
    ],
  },
  {
    key: "vacc",
    label: "Vaccinations",
    note: "average number given in childhood to those born that year",
    unit: "",
    max: 60,
    step: 1,
    byBirthYear: true,
    defaultW: [2, 3, 4, 6, 8, 9, 10, 11, 10, 10, 11, 11, 14, 19, 24, 32, 41, 39, 38, 36, 34],
    defaultM: [2, 3, 4, 6, 8, 9, 10, 11, 10, 10, 11, 11, 14, 19, 24, 32, 41, 39, 38, 36, 34],
  },
  {
    key: "depression",
    label: "Economic depression",
    note: "100% = 1933, a quarter unemployed",
    unit: "%",
    max: 100,
    step: 1,
    byBirthYear: false,
    defaultW: [0, 59, 63, 31, 4, 1, 5, 17, 4, 13, 21, 21, 18, 17, 11, 8, 7, 27, 9, 11, 6],
    defaultM: [0, 59, 63, 31, 4, 1, 5, 17, 4, 13, 21, 21, 18, 17, 11, 8, 7, 27, 9, 11, 6],
  },
  {
    key: "war",
    label: "War",
    note: "100% = World War II at its height",
    unit: "%",
    max: 100,
    step: 1,
    byBirthYear: false,
    defaultW: [2, 2, 3, 80, 20, 30, 5, 5, 25, 20, 3, 3, 3, 8, 3, 6, 10, 9, 4, 3, 3],
    defaultM: [2, 2, 3, 80, 20, 30, 5, 5, 25, 20, 3, 3, 3, 8, 3, 6, 10, 9, 4, 3, 3],
  },
  {
    key: "smoking",
    label: "Smoking",
    note: "share of adults who smoke",
    unit: "%",
    max: 100,
    step: 1,
    byBirthYear: false,
    defaultW: [7, 13, 19, 23, 26, 27, 29, 32, 34, 32, 31, 29, 27, 23, 22, 21, 18, 17, 14, 10, 8],
    defaultM: [43, 48, 53, 55, 57, 57, 56, 54, 51, 44, 41, 37, 32, 28, 27, 25, 24, 22, 18, 13, 11],
  },
  {
    key: "pandemic",
    label: "Pandemic",
    note: "100% = COVID-19",
    unit: "%",
    max: 100,
    step: 1,
    byBirthYear: false,
    defaultW: [0, 0, 0, 0, 0, 3, 8, 0, 3, 6, 0, 1, 4, 6, 5, 2, 1, 2, 1, 100, 5],
    defaultM: [0, 0, 0, 0, 0, 3, 8, 0, 3, 6, 0, 1, 4, 6, 5, 2, 1, 2, 1, 100, 5],
  },
  {
    key: "folic",
    label: "Folic acid",
    note: "share of pregnancies with fortified food",
    unit: "%",
    max: 100,
    step: 1,
    byBirthYear: false,
    defaultW: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 30, 100, 100, 100, 100, 100, 100],
    defaultM: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 30, 100, 100, 100, 100, 100, 100],
  },
  {
    key: "screen",
    label: "Sedentary screen time",
    note: "100% = today's daily screen time",
    unit: "%",
    max: 100,
    step: 1,
    byBirthYear: false,
    defaultW: [0, 0, 0, 0, 1, 10, 25, 32, 35, 38, 40, 43, 46, 50, 54, 60, 66, 75, 85, 97, 100],
    defaultM: [0, 0, 0, 0, 1, 10, 25, 32, 35, 38, 40, 43, 46, 50, 54, 60, 66, 75, 85, 97, 100],
  },
  {
    key: "ai",
    label: "Era of AI",
    note: "100% = today's everyday use of AI",
    unit: "%",
    max: 100,
    step: 1,
    byBirthYear: false,
    defaultW: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 5, 10, 100],
    defaultM: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 5, 10, 100],
  },
];

export const COHORT_CURVE_MAP: ReadonlyMap<string, CohortCurveDef> = new Map(
  COHORT_CURVE_DEFS.map((def) => [def.key, def]),
);

/**
 * Published US Census CPS educational distribution constants anchored by Bell & CPS tables.
 */
export const EDUCATION_LEVELS = {
  y0: 1926,
  dy: 5,
  labels: ["Less than high school", "High school", "Some college", "Bachelor's or more"] as const,
  years: [8.5, 12, 14, 16.5] as const,
};

/**
 * Default SSA 2023 + Bell & Miller (2005) + Andersen et al. (2010, Odense Study) mortality parameters.
 */
export const DEFAULT_MORTALITY_TABLE: MortalityTable = {
  childhoodByBirthYear: {
    y0: 1926,
    dy: 5,
    source: "Bell and Miller 2005, SSA Actuarial Study 120, Table 7",
    w: [
      9.44, 7.91, 6.73, 5.56, 4.44, 3.5, 3.27, 3.01, 2.67, 2.32, 1.94, 1.59, 1.39, 1.2, 1.06, 0.93,
      0.85, 0.76, 0.7, 0.65, 0.6,
    ],
    m: [
      11.59, 9.83, 8.51, 7.18, 5.82, 4.68, 4.41, 4.11, 3.63, 3.14, 2.63, 2.16, 1.88, 1.61, 1.41,
      1.23, 1.11, 1, 0.93, 0.86, 0.8,
    ],
  },
  adultGompertz: {
    anchorAge: 70,
    doublingYears: 7.5,
    backgroundHazard: 0.0005,
    minAdultAge: 18,
    maxAge: 110,
  },
  cdrStageHazardMultipliers: {
    cdr0_5: 1.82,
    cdr1: 2.92,
    cdr2: 3.85,
    cdr3: 9.52,
    source: "Andersen et al. 2010, Odense Study",
  },
  rareVariantAddedMortality: 0.12,
  ssa2023PeriodBenchmark: {
    referenceYear: 2023,
    anchorAge: 40,
    source: "SSA period life table, 2023 (2026 Trustees Report)",
    medianAgeAtDeathAll: 83,
    medianAgeAtDeathFemale: 85,
    medianAgeAtDeathMale: 81,
    acceptedRange: [80, 86],
  },
};

/**
 * Complete v104 World parameter registry (217 descriptors).
 * Every default value, validation bound, unit, and documentation string derives from this table.
 */
export const WORLD_PARAM_DEFS: readonly ParamDef[] = [
  {
    key: "seed",
    label: "World PRNG seed",
    type: "number",
    group: "pop",
    default: 7,
    min: 1,
    max: 1000000000,
    step: 1,
    integer: true,
    description:
      "Deterministic root seed for generating population demographics and latent life trajectories.",
  },
  {
    key: "N",
    label: "Lives simulated",
    type: "number",
    group: "pop",
    default: 120000,
    min: 1,
    max: 1000000,
    step: 1,
    integer: true,
    options: [
      {
        value: 30000,
        label: "30,000",
      },
      {
        value: 60000,
        label: "60,000",
      },
      {
        value: 120000,
        label: "120,000",
      },
      {
        value: 240000,
        label: "240,000",
      },
    ],
    citation: "v104 Population Simulator",
    description: "Lives simulated",
  },
  {
    key: "birthMin",
    label: "Earliest birth year",
    type: "number",
    group: "pop",
    default: 1926,
    min: 1880,
    max: 2042,
    step: 1,
    integer: true,
    citation: "US Census / SSA 1926–2026 cohorts",
    description: "Earliest birth year",
  },
  {
    key: "birthMax",
    label: "Latest birth year",
    type: "number",
    group: "pop",
    default: 2008,
    min: 1880,
    max: 2042,
    step: 1,
    integer: true,
    citation: "US Census / SSA 1926–2026 cohorts",
    description: "Latest birth year",
  },
  {
    key: "pctFemale",
    label: "Women at age 18",
    type: "number",
    group: "pop",
    default: 50,
    min: 40,
    max: 60,
    step: 1,
    unit: "%",
    citation: "SSA Birth Cohort Sex Ratio",
    description: "Women at age 18",
  },
  {
    key: "cohortCog",
    label: "Cognitive gain per decade of birth, beyond schooling",
    type: "number",
    group: "pop",
    default: 0.13,
    min: 0,
    max: 0.3,
    step: 0.01,
    unit: "SD/decade",
    description: "Cognitive gain per decade of birth, beyond schooling",
  },
  {
    key: "studyYear",
    label: "Study year",
    type: "number",
    group: "pop",
    default: 2026,
    min: 1990,
    max: 2060,
    step: 1,
    integer: true,
    description: "Study year",
  },
  {
    key: "edu",
    label: "Enable education",
    type: "boolean",
    group: "edu",
    default: true,
    description:
      "Whether birth-cohort schooling attainment is modeled and influences adult cognition.",
  },
  {
    key: "eduCog",
    label: "Each year of schooling → cognition",
    type: "number",
    group: "edu",
    default: 0.07,
    min: 0,
    max: 0.2,
    step: 0.01,
    unit: "SD/y",
    citation: "US Census CPS Education Series",
    description: "Each year of schooling → cognition",
  },
  {
    key: "eduSES",
    label: "Schooling's tie to family SES",
    type: "number",
    group: "edu",
    default: 0.35,
    min: 0,
    max: 0.6,
    step: 0.05,
    unit: "SD",
    description: "Schooling's tie to family SES",
  },
  {
    key: "eduAbil",
    label: "Schooling's tie to childhood ability",
    type: "number",
    group: "edu",
    default: 0.45,
    min: 0,
    max: 0.6,
    step: 0.05,
    unit: "SD",
    description: "Schooling's tie to childhood ability",
  },
  {
    key: "gen",
    label: "Enable APOE and polygenic risk",
    type: "boolean",
    group: "gen",
    default: true,
    description: "Whether APOE genotype and polygenic hazard score modify AD risk.",
  },
  {
    key: "e4Freq",
    label: "ε4 allele frequency",
    type: "number",
    group: "gen",
    default: 0.14,
    min: 0.05,
    max: 0.3,
    step: 0.01,
    unit: "proportion",
    probability: true,
    description: "ε4 allele frequency",
  },
  {
    key: "e4HR",
    label: "ε4 amyloid risk, one allele (ε3/ε4)",
    type: "number",
    group: "gen",
    default: 3.76,
    min: 1,
    max: 6,
    step: 0.01,
    unit: "×",
    citation: "Genetics of AD / APOE meta-analyses",
    description: "AD cascade expanded (Driven by): ε4, one allele",
  },
  {
    key: "e44HR",
    label: "ε4 amyloid risk, two alleles (ε4/ε4)",
    type: "number",
    group: "gen",
    default: 8.93,
    min: 1,
    max: 25,
    step: 0.01,
    unit: "×",
    citation: "Genetics of AD / APOE meta-analyses",
    description: "AD cascade expanded (Driven by): ε4, two alleles",
  },
  {
    key: "e2HR",
    label: "ε2 amyloid risk, per allele",
    type: "number",
    group: "gen",
    default: 0.6,
    min: 0.2,
    max: 1,
    step: 0.05,
    unit: "×",
    citation: "Genetics of AD / APOE meta-analyses",
    description: "AD cascade expanded (Driven by): ε2, per allele",
  },
  {
    key: "prsHR",
    label: "Polygenic risk, per SD",
    type: "number",
    group: "gen",
    default: 1.25,
    min: 1,
    max: 2,
    step: 0.05,
    unit: "×",
    citation: "Bellenguez et al. / AD PRS",
    description: "AD cascade expanded (Driven by): Polygenic, per SD",
  },
  {
    key: "rare",
    label: "Rare variants: autosomal dominant AD (PSEN1, APP, PSEN2)",
    type: "boolean",
    group: "gen",
    default: false,
    citation: "DIAN / PSEN1, APP, PSEN2 cohorts",
    description: "Rare variants: autosomal dominant AD (PSEN1, APP, PSEN2)",
  },
  {
    key: "rareRate",
    label: "Carriers",
    type: "select",
    group: "gen",
    default: 10,
    unit: "per 100,000 births",
    integer: true,
    options: [
      {
        value: 1,
        label: "1 per 100,000 births",
      },
      {
        value: 2,
        label: "2 per 100,000 births",
      },
      {
        value: 5,
        label: "5 per 100,000 births",
      },
      {
        value: 10,
        label: "10 per 100,000 births",
      },
      {
        value: 20,
        label: "20 per 100,000 births",
      },
      {
        value: 50,
        label: "50 per 100,000 births",
      },
      {
        value: 100,
        label: "100 per 100,000 births",
      },
      {
        value: 200,
        label: "200 per 100,000 births",
      },
      {
        value: 500,
        label: "500 per 100,000 births",
      },
      {
        value: 1000,
        label: "1000 per 100,000 births",
      },
    ],
    description: "Carriers",
    min: 1,
    max: 1000,
    step: 1,
  },
  {
    key: "aging",
    label: "Enable Aging",
    type: "boolean",
    group: "aging",
    default: true,
    description:
      "As a baseline, how age itself, scaled by each person's maintenance, affects the phenotypes",
  },
  {
    key: "accel",
    label: "Cortex and motivation double every",
    type: "number",
    group: "aging",
    default: 10,
    min: 8,
    max: 40,
    step: 1,
    unit: "y",
    description: "Aging (Driven by): Cortex and motivation double every",
  },
  {
    key: "cogDbl",
    label: "Late rise in cognition doubles every",
    type: "number",
    group: "aging",
    default: 6,
    min: 3,
    max: 20,
    step: 0.5,
    unit: "y",
    description: "Aging (Acts on (rate at 70)): Late rise in cognition doubles every",
  },
  {
    key: "linAge",
    label: "Memory and executive: linear loss from",
    type: "number",
    group: "aging",
    default: 60,
    min: 18,
    max: 80,
    step: 1,
    unit: "age",
    description: "Aging (Acts on (rate at 70)): Memory and executive: linear loss from",
  },
  {
    key: "spdLinAge",
    label: "Speed: linear loss from",
    type: "number",
    group: "aging",
    default: 25,
    min: 18,
    max: 80,
    step: 1,
    unit: "age",
    description: "Aging (Acts on (rate at 70)): Speed: linear loss from",
  },
  {
    key: "mem70",
    label: "Episodic memory, late rise at 70",
    type: "number",
    group: "aging",
    default: 0.0042,
    min: 0,
    max: 0.06,
    step: 0.00005,
    unit: "SD/y",
    description: "Aging (Acts on (rate at 70)): Episodic memory, late rise at 70",
  },
  {
    key: "spd70",
    label: "Speed, late rise at 70",
    type: "number",
    group: "aging",
    default: 0.005,
    min: 0,
    max: 0.08,
    step: 0.00005,
    unit: "SD/y",
    description: "Aging (Acts on (rate at 70)): Speed, late rise at 70",
  },
  {
    key: "exe70",
    label: "Executive, late rise at 70",
    type: "number",
    group: "aging",
    default: 0.0036,
    min: 0,
    max: 0.06,
    step: 0.00005,
    unit: "SD/y",
    description: "Aging (Acts on (rate at 70)): Executive, late rise at 70",
  },
  {
    key: "mot70",
    label: "Motivation, at 70",
    type: "number",
    group: "aging",
    default: 0.005,
    min: 0,
    max: 0.03,
    step: 0.001,
    unit: "SD/y",
    description: "Aging (Acts on (rate at 70)): Motivation, at 70",
  },
  {
    key: "memLin",
    label: "Episodic memory, per year",
    type: "number",
    group: "aging",
    default: 0.03,
    min: 0,
    max: 0.05,
    step: 0.001,
    unit: "SD/y",
    description: "Aging (Acts on (rate at 70)): Episodic memory, per year",
  },
  {
    key: "spdLin",
    label: "Speed, per year",
    type: "number",
    group: "aging",
    default: 0.018,
    min: 0,
    max: 0.05,
    step: 0.001,
    unit: "SD/y",
    description: "Aging (Acts on (rate at 70)): Speed, per year",
  },
  {
    key: "exeLin",
    label: "Executive, per year",
    type: "number",
    group: "aging",
    default: 0.03,
    min: 0,
    max: 0.05,
    step: 0.001,
    unit: "SD/y",
    description: "Aging (Acts on (rate at 70)): Executive, per year",
  },
  {
    key: "semAge",
    label: "Semantic memory, gain per year",
    type: "number",
    group: "aging",
    default: 0.005,
    min: -0.02,
    max: 0.03,
    step: 0.001,
    unit: "SD/y",
    description: "Aging (Acts on (rate at 70)): Semantic memory, gain per year",
  },
  {
    key: "driftAge",
    label: "Own drift in each domain from",
    type: "number",
    group: "aging",
    default: 40,
    min: 40,
    max: 80,
    step: 1,
    unit: "age",
    description: "Aging (Acts on (rate at 70)): Own drift in each domain from",
  },
  {
    key: "memDrift",
    label: "Episodic memory, own drift: full yearly step",
    type: "number",
    group: "aging",
    default: 0.105,
    min: 0,
    max: 0.3,
    step: 0.005,
    unit: "SD",
    description: "Aging (Acts on (rate at 70)): Episodic memory, own drift: full yearly step",
  },
  {
    key: "spdDrift",
    label: "Speed, own drift: full yearly step",
    type: "number",
    group: "aging",
    default: 0.04,
    min: 0,
    max: 0.3,
    step: 0.005,
    unit: "SD",
    description: "Aging (Acts on (rate at 70)): Speed, own drift: full yearly step",
  },
  {
    key: "exeDrift",
    label: "Executive, own drift: full yearly step",
    type: "number",
    group: "aging",
    default: 0.065,
    min: 0,
    max: 0.3,
    step: 0.005,
    unit: "SD",
    description: "Aging (Acts on (rate at 70)): Executive, own drift: full yearly step",
  },
  {
    key: "semDrift",
    label: "Semantic memory, own drift: full yearly step",
    type: "number",
    group: "aging",
    default: 0.02,
    min: 0,
    max: 0.3,
    step: 0.005,
    unit: "SD",
    description: "Aging (Acts on (rate at 70)): Semantic memory, own drift: full yearly step",
  },
  {
    key: "gDrift",
    label: "Drift shared by memory, speed and executive: full yearly step",
    type: "number",
    group: "aging",
    default: 0,
    min: 0,
    max: 0.3,
    step: 0.005,
    unit: "SD",
    description:
      "Aging (Acts on (rate at 70)): Drift shared by memory, speed and executive: full yearly step",
  },
  {
    key: "driftDbl",
    label: "Own drift's yearly step doubles every",
    type: "number",
    group: "aging",
    default: 7,
    min: 0,
    max: 30,
    step: 0.5,
    unit: "y",
    description: "Aging (Acts on (rate at 70)): Own drift's yearly step doubles every",
  },
  {
    key: "driftTop",
    label: "Own drift's yearly step full from",
    type: "number",
    group: "aging",
    default: 60,
    min: 40,
    max: 90,
    step: 1,
    unit: "age",
    description: "Aging (Acts on (rate at 70)): Own drift's yearly step full from",
  },
  {
    key: "cogFloor",
    label: "Behavioral measures level off at a fall of",
    type: "number",
    group: "dem",
    default: 6,
    min: 0,
    max: 12,
    step: 0.5,
    unit: "SD",
    description: "Behavioral measures level off at a fall of",
  },
  {
    key: "hipAge",
    label: "Hippocampus, after the knee",
    type: "number",
    group: "aging",
    default: 0.5,
    min: 0,
    max: 2.5,
    step: 0.01,
    unit: "%/y",
    description: "Aging (Acts on (rate at 70)): Hippocampus, after the knee",
  },
  {
    key: "hipKnee",
    label: "Hippocampal knee",
    type: "number",
    group: "aging",
    default: 53,
    min: 45,
    max: 85,
    step: 1,
    unit: "age",
    description: "Aging (Acts on (rate at 70)): Hippocampal knee",
  },
  {
    key: "hipKneeSD",
    label: "Knee spread",
    type: "number",
    group: "aging",
    default: 7,
    min: 0,
    max: 12,
    step: 0.5,
    unit: "SD y",
    description: "Aging (Acts on (rate at 70)): Knee spread",
  },
  {
    key: "hipAcc",
    label: "Rise per decade past the knee",
    type: "number",
    group: "aging",
    default: 10,
    min: 0,
    max: 60,
    step: 1,
    unit: "%",
    description: "Aging (Acts on (rate at 70)): Rise per decade past the knee",
  },
  {
    key: "ctx70",
    label: "Cortex, at 70",
    type: "number",
    group: "aging",
    default: 0.3,
    min: 0,
    max: 1,
    step: 0.01,
    unit: "%/y",
    description: "Aging (Acts on (rate at 70)): Cortex, at 70",
  },
  {
    key: "wbAge",
    label: "Whole brain, linear from 20",
    type: "number",
    group: "aging",
    default: 0.22,
    min: 0,
    max: 0.8,
    step: 0.01,
    unit: "%/y",
    description: "Aging (Acts on (rate at 70)): Whole brain, linear from 20",
  },
  {
    key: "partRate",
    label: "Tau PET, after 50",
    type: "number",
    group: "aging",
    default: 0.0022,
    min: 0,
    max: 0.01,
    step: 0.0001,
    unit: "SUVR/y",
    description: "Aging (Acts on (rate at 70)): Tau PET, after 50",
  },
  {
    key: "partSD",
    label: "Tau rate spread",
    type: "number",
    group: "aging",
    default: 0.6,
    min: 0,
    max: 1.5,
    step: 0.05,
    unit: "log SD",
    description: "Aging (Spread): Tau rate spread",
  },
  {
    key: "pAge",
    label: "pTau217, after 60",
    type: "number",
    group: "aging",
    default: 0.8,
    min: 0,
    max: 3,
    step: 0.1,
    unit: "%/y",
    description: "Aging (Acts on (rate at 70)): pTau217, after 60",
  },
  {
    key: "mets",
    label: "Enable Cardiovascular",
    type: "boolean",
    group: "cv",
    default: true,
    description: "Vascular risk and white matter lesions",
  },
  {
    key: "mets60",
    label: "Vascular risk by 60",
    type: "number",
    group: "cv",
    default: 45,
    min: 0,
    max: 80,
    step: 1,
    unit: "%",
    description: "Cardiovascular (Driven by): Vascular risk by 60",
  },
  {
    key: "metsSES",
    label: "Per SD lower SES",
    type: "number",
    group: "cv",
    default: 1.4,
    min: 1,
    max: 2.5,
    step: 0.05,
    unit: "×",
    description: "Cardiovascular (Driven by): Per SD lower SES",
  },
  {
    key: "wmhAge",
    label: "White matter, background growth",
    type: "number",
    group: "aging",
    default: 2,
    min: 0,
    max: 6,
    step: 0.25,
    unit: "%/y",
    description: "Aging (Acts on (rate at 70)): White matter, background growth",
  },
  {
    key: "wmh85",
    label: "Lesions begin by 85, no vascular risk",
    type: "number",
    group: "cv",
    default: 45,
    min: 1,
    max: 80,
    step: 1,
    unit: "%",
    description: "Cardiovascular (Lesion course): Lesions begin by 85, no vascular risk",
  },
  {
    key: "wmhDbl",
    label: "Risk doubles every",
    type: "number",
    group: "cv",
    default: 6,
    min: 3,
    max: 20,
    step: 0.5,
    unit: "y",
    description: "Cardiovascular (Lesion course): Risk doubles every",
  },
  {
    key: "wmhHR",
    label: "Lesion onset risk while present",
    type: "number",
    group: "cv",
    default: 4,
    min: 1,
    max: 30,
    step: 0.5,
    unit: "×",
    description: "Cardiovascular (Acts on): Lesion onset risk while present",
  },
  {
    key: "wmhGrow",
    label: "Growth once begun",
    type: "number",
    group: "cv",
    default: 18,
    min: 2,
    max: 50,
    step: 1,
    unit: "%/y",
    description: "Cardiovascular (Lesion course): Growth once begun",
  },
  {
    key: "wmhGrowSD",
    label: "Growth spread",
    type: "number",
    group: "cv",
    default: 0.3,
    min: 0,
    max: 1,
    step: 0.05,
    unit: "log SD",
    description: "Cardiovascular (Lesion course): Growth spread",
  },
  {
    key: "wmhSeed",
    label: "WMH lesion growth seed",
    type: "number",
    group: "cv",
    default: 2.5,
    min: 0.1,
    max: 10,
    step: 0.1,
    unit: "mL",
    description: "Initial seed volume governing the logistic white matter lesion growth curve.",
  },
  {
    key: "wmhCap",
    label: "Lesions level off near",
    type: "number",
    group: "cv",
    default: 70,
    min: 10,
    max: 150,
    step: 5,
    unit: "mL",
    description: "Cardiovascular (Lesion course): Lesions level off near",
  },
  {
    key: "wmhCapSD",
    label: "Level-off spread",
    type: "number",
    group: "cv",
    default: 0.25,
    min: 0,
    max: 0.8,
    step: 0.05,
    unit: "log SD",
    description: "Cardiovascular (Lesion course): Level-off spread",
  },
  {
    key: "metsAtrophy",
    label: "Hippocampus while present",
    type: "number",
    group: "cv",
    default: 0.15,
    min: 0,
    max: 0.6,
    step: 0.01,
    unit: "%/y",
    description: "Cardiovascular (Acts on): Hippocampus while present",
  },
  {
    key: "metsCtx",
    label: "Cortex while present",
    type: "number",
    group: "cv",
    default: 0.1,
    min: 0,
    max: 0.5,
    step: 0.01,
    unit: "%/y",
    description: "Cardiovascular (Acts on): Cortex while present",
  },
  {
    key: "cvWB",
    label: "Whole brain while present",
    type: "number",
    group: "cv",
    default: 0.03,
    min: 0,
    max: 0.5,
    step: 0.01,
    unit: "%/y",
    description: "Cardiovascular (Acts on): Whole brain while present",
  },
  {
    key: "wmhMem",
    label: "Episodic memory, per doubling",
    type: "number",
    group: "cv",
    default: 0.01,
    min: 0,
    max: 0.3,
    step: 0.005,
    unit: "SD",
    description: "Cardiovascular (Acts on): Episodic memory, per doubling",
  },
  {
    key: "wmhSpd",
    label: "Speed, per WMH doubling",
    type: "number",
    group: "cv",
    default: 0.08,
    min: 0,
    max: 0.4,
    step: 0.005,
    unit: "SD",
    description: "Cardiovascular (Acts on): Speed, per WMH doubling",
  },
  {
    key: "wmhExe",
    label: "Executive, per doubling",
    type: "number",
    group: "cv",
    default: 0.06,
    min: 0,
    max: 0.4,
    step: 0.005,
    unit: "SD",
    description: "Cardiovascular (Acts on): Executive, per doubling",
  },
  {
    key: "wmhMot",
    label: "Motivation, per doubling",
    type: "number",
    group: "cv",
    default: 0.015,
    min: 0,
    max: 0.3,
    step: 0.005,
    unit: "SD",
    description: "Cardiovascular (Acts on): Motivation, per doubling",
  },
  {
    key: "sleepCV",
    label: "With vascular risk",
    type: "number",
    group: "sleep",
    default: 0.4,
    min: 0,
    max: 1.5,
    step: 0.05,
    unit: "+SD",
    description: "Sleep (Driven by): With vascular risk",
  },
  {
    key: "engCVill",
    label: "With vascular risk",
    type: "number",
    group: "engage",
    default: 0.2,
    min: 0,
    max: 1,
    step: 0.05,
    unit: "−SD",
    description: "Engagement (Driven by): With vascular risk",
  },
  {
    key: "metsHR",
    label: "Mortality while present",
    type: "number",
    group: "cv",
    default: 1.4,
    min: 1,
    max: 2.5,
    step: 0.05,
    unit: "×",
    description: "Cardiovascular (Acts on): Mortality while present",
  },
  {
    key: "ad",
    label: "Enable AD cascade",
    type: "boolean",
    group: "ad",
    default: true,
    description: "Amyloid → tau → neurodegeneration",
  },
  {
    key: "aPos70",
    label: "Amyloid+ by 70, ε3/ε3",
    type: "number",
    group: "adx",
    default: 24,
    min: 0,
    max: 40,
    step: 1,
    unit: "%",
    citation: "Jack et al. / MCSA PET Prevalence",
    description: "AD cascade expanded (Driven by): Amyloid+ by 70, ε3/ε3",
  },
  {
    key: "amyDbl",
    label: "Risk doubles every",
    type: "number",
    group: "adx",
    default: 8,
    min: 4,
    max: 20,
    step: 0.5,
    unit: "y",
    description: "AD cascade expanded (Kinetics): Risk doubles every",
  },
  {
    key: "amyFrom",
    label: "Risk begins at age",
    type: "number",
    group: "adx",
    default: 50,
    min: 40,
    max: 65,
    step: 1,
    unit: "y",
    description: "AD cascade expanded (Kinetics): Risk begins at age",
  },
  {
    key: "sleepAmy",
    label: "Per SD poor sleep",
    type: "number",
    group: "adx",
    default: 1.25,
    min: 1,
    max: 2,
    step: 0.01,
    unit: "×",
    description: "AD cascade expanded (Driven by): Per SD poor sleep",
  },
  {
    key: "lag",
    label: "Amyloid+ → tau+ lag, onset at 70",
    type: "number",
    group: "adx",
    default: 16,
    min: 2,
    max: 24,
    step: 0.5,
    unit: "y",
    citation: "MCSA / ADNI Amyloid-to-Tau Cascade",
    description: "AD cascade expanded (Driven by): Amyloid+ → tau+ lag, onset at 70",
  },
  {
    key: "lagPos",
    label: "Tau lag starts from amyloid positivity",
    type: "boolean",
    group: "ad",
    default: true,
    description:
      "When enabled, AD tau onset lag is measured from amyloid positivity (>= 20 CL) rather than threshold seed.",
  },
  {
    key: "nLag",
    label: "Tau+ → atrophy onset",
    type: "number",
    group: "adx",
    default: 0,
    min: 0,
    max: 10,
    step: 0.5,
    unit: "y",
    description: "AD cascade expanded (Driven by): Tau+ → atrophy onset",
  },
  {
    key: "nLagSD",
    label: "Atrophy onset spread",
    type: "number",
    group: "adx",
    default: 0.25,
    min: 0,
    max: 1,
    step: 0.05,
    unit: "log SD",
    description: "AD cascade expanded (Kinetics): Atrophy onset spread",
  },
  {
    key: "cLag",
    label: "Atrophy → cognitive onset",
    type: "number",
    group: "adx",
    default: 0,
    min: 0,
    max: 10,
    step: 0.5,
    unit: "y",
    description: "AD cascade expanded (Driven by): Atrophy → cognitive onset",
  },
  {
    key: "cLagSD",
    label: "Cognitive onset spread",
    type: "number",
    group: "adx",
    default: 0.15,
    min: 0,
    max: 1,
    step: 0.05,
    unit: "log SD",
    description: "AD cascade expanded (Kinetics): Cognitive onset spread",
  },
  {
    key: "adOnsets",
    label: "Record AD biomarker onset ages",
    type: "boolean",
    group: "ad",
    default: true,
    description:
      "Whether exact continuous amyloid/tau/clinical cascade onset ages are computed per person.",
  },
  {
    key: "amyK",
    label: "Amyloid rise rate",
    type: "number",
    group: "adx",
    default: 0.13,
    min: 0.05,
    max: 0.5,
    step: 0.01,
    unit: "/y",
    description: "AD cascade expanded (Kinetics): Amyloid rise rate",
  },
  {
    key: "amyNu",
    label: "Amyloid curve shape",
    type: "number",
    group: "adx",
    default: 0.2,
    min: 0.05,
    max: 1,
    step: 0.05,
    unit: "ν",
    description: "AD cascade expanded (Kinetics): Amyloid curve shape",
  },
  {
    key: "amyMax",
    label: "Amyloid plateau",
    type: "number",
    group: "adx",
    default: 150,
    min: 40,
    max: 200,
    step: 5,
    unit: "CL",
    description: "AD cascade expanded (Kinetics): Amyloid plateau",
  },
  {
    key: "amyMaxSD",
    label: "Plateau spread",
    type: "number",
    group: "adx",
    default: 0.18,
    min: 0,
    max: 0.6,
    step: 0.01,
    unit: "log SD",
    description: "AD cascade expanded (Kinetics): Plateau spread",
  },
  {
    key: "lagSD",
    label: "Lag spread",
    type: "number",
    group: "adx",
    default: 0.5,
    min: 0,
    max: 1,
    step: 0.05,
    unit: "log SD",
    description: "AD cascade expanded (Kinetics): Lag spread",
  },
  {
    key: "lagAge",
    label: "Lag shorter per later year",
    type: "number",
    group: "adx",
    default: 0,
    min: 0,
    max: 10,
    step: 0.5,
    unit: "%",
    description: "AD cascade expanded (Kinetics): Lag shorter per later year",
  },
  {
    key: "tauK",
    label: "Tau rise rate",
    type: "number",
    group: "adx",
    default: 0.25,
    min: 0.1,
    max: 1,
    step: 0.01,
    unit: "/y",
    description: "AD cascade expanded (Kinetics): Tau rise rate",
  },
  {
    key: "tauKSD",
    label: "Tau rate spread",
    type: "number",
    group: "adx",
    default: 0.3,
    min: 0,
    max: 0.6,
    step: 0.01,
    unit: "log SD",
    description: "AD cascade expanded (Kinetics): Tau rate spread",
  },
  {
    key: "tauMax",
    label: "Tau plateau",
    type: "number",
    group: "adx",
    default: 1.4,
    min: 0.2,
    max: 3,
    step: 0.05,
    unit: "SUVR",
    description: "AD cascade expanded (Kinetics): Tau plateau",
  },
  {
    key: "tauMaxSD",
    label: "Tau plateau spread",
    type: "number",
    group: "adx",
    default: 0.15,
    min: 0,
    max: 0.6,
    step: 0.01,
    unit: "log SD",
    description: "AD cascade expanded (Kinetics): Tau plateau spread",
  },
  {
    key: "tauE4",
    label: "Tau rate, per ε4",
    type: "number",
    group: "adx",
    default: 1.3,
    min: 1,
    max: 2,
    step: 0.01,
    unit: "×",
    description: "AD cascade expanded (Kinetics): Tau rate, per ε4",
  },
  {
    key: "tauFem",
    label: "Tau rate, women",
    type: "number",
    group: "adx",
    default: 1.08,
    min: 0.8,
    max: 1.5,
    step: 0.01,
    unit: "×",
    description: "AD cascade expanded (Kinetics): Tau rate, women",
  },
  {
    key: "pAmyX",
    label: "pTau217, full amyloid",
    type: "number",
    group: "adx",
    default: 3.3,
    min: 1,
    max: 12,
    step: 0.1,
    unit: "×",
    description: "AD cascade expanded (Acts on (per unit of load)): pTau217, full amyloid",
  },
  {
    key: "pAmyK",
    label: "pTau217's amyloid rise levels off over",
    type: "number",
    group: "adx",
    default: 30,
    min: 0,
    max: 100,
    step: 1,
    unit: "CL",
    description:
      "AD cascade expanded (Acts on (per unit of load)): pTau217's amyloid rise levels off over",
  },
  {
    key: "pTauX",
    label: "pTau217, full tau",
    type: "number",
    group: "adx",
    default: 2.6,
    min: 1,
    max: 6,
    step: 0.1,
    unit: "×",
    description: "AD cascade expanded (Acts on (per unit of load)): pTau217, full tau",
  },
  {
    key: "cogTY",
    label: "Tau-years for half AD cognitive effect (legacy)",
    type: "number",
    group: "ad",
    default: 0,
    min: 0,
    max: 40,
    step: 1,
    unit: "SUVR·y",
    description:
      "Legacy Hill half-saturation parameter in tau-years; 0 selects the direct v104 AD cascade.",
  },
  {
    key: "amyWMH",
    label: "WMH lesion risk, once amyloid starts",
    type: "number",
    group: "adx",
    default: 1.3,
    min: 1,
    max: 3,
    step: 0.05,
    unit: "×",
    description:
      "AD cascade expanded (Acts on (per unit of load)): WMH lesion risk, once amyloid starts",
  },
  {
    key: "tauHipp",
    label: "Hippocampus, per tau unit",
    type: "number",
    group: "adx",
    default: 3.1,
    min: 0,
    max: 6,
    step: 0.1,
    unit: "%/y",
    description: "AD cascade expanded (Acts on (per unit of load)): Hippocampus, per tau unit",
  },
  {
    key: "amyHipp",
    label: "Hippocampus, full amyloid",
    type: "number",
    group: "adx",
    default: 0.5,
    min: 0,
    max: 2,
    step: 0.05,
    unit: "%/y",
    description: "AD cascade expanded (Acts on (per unit of load)): Hippocampus, full amyloid",
  },
  {
    key: "tauCtx",
    label: "Cortex, per tau unit",
    type: "number",
    group: "adx",
    default: 1.8,
    min: 0,
    max: 5,
    step: 0.05,
    unit: "%/y",
    description: "AD cascade expanded (Acts on (per unit of load)): Cortex, per tau unit",
  },
  {
    key: "amyCtx",
    label: "Cortex, full amyloid",
    type: "number",
    group: "adx",
    default: 0.1,
    min: 0,
    max: 1,
    step: 0.01,
    unit: "%/y",
    description: "AD cascade expanded (Acts on (per unit of load)): Cortex, full amyloid",
  },
  {
    key: "tauWB",
    label: "Whole brain, per tau unit",
    type: "number",
    group: "adx",
    default: 1,
    min: 0,
    max: 3,
    step: 0.05,
    unit: "%/y",
    description: "AD cascade expanded (Acts on (per unit of load)): Whole brain, per tau unit",
  },
  {
    key: "amyWB",
    label: "Whole brain, full amyloid",
    type: "number",
    group: "adx",
    default: 0.05,
    min: 0,
    max: 0.5,
    step: 0.01,
    unit: "%/y",
    description: "AD cascade expanded (Acts on (per unit of load)): Whole brain, full amyloid",
  },
  {
    key: "tauMem",
    label: "Episodic memory, per tau unit",
    type: "number",
    group: "adx",
    default: 0.3,
    min: 0,
    max: 8,
    step: 0.01,
    unit: "SD/y",
    description: "AD cascade expanded (Acts on (per unit of load)): Episodic memory, per tau unit",
  },
  {
    key: "amyMem",
    label: "Episodic memory, full amyloid",
    type: "number",
    group: "adx",
    default: 0.08,
    min: 0,
    max: 2,
    step: 0.05,
    unit: "SD",
    description: "AD cascade expanded (Acts on (per unit of load)): Episodic memory, full amyloid",
  },
  {
    key: "tauSpd",
    label: "Speed, per tau unit",
    type: "number",
    group: "adx",
    default: 0.12,
    min: 0,
    max: 4,
    step: 0.01,
    unit: "SD/y",
    description: "AD cascade expanded (Acts on (per unit of load)): Speed, per tau unit",
  },
  {
    key: "amySpd",
    label: "Speed, full amyloid",
    type: "number",
    group: "adx",
    default: 0.03,
    min: 0,
    max: 1,
    step: 0.01,
    unit: "SD",
    description: "AD cascade expanded (Acts on (per unit of load)): Speed, full amyloid",
  },
  {
    key: "tauExe",
    label: "Executive, per tau unit",
    type: "number",
    group: "adx",
    default: 0.15,
    min: 0,
    max: 5,
    step: 0.01,
    unit: "SD/y",
    description: "AD cascade expanded (Acts on (per unit of load)): Executive, per tau unit",
  },
  {
    key: "amyExe",
    label: "Executive, full amyloid",
    type: "number",
    group: "adx",
    default: 0.04,
    min: 0,
    max: 2,
    step: 0.05,
    unit: "SD",
    description: "AD cascade expanded (Acts on (per unit of load)): Executive, full amyloid",
  },
  {
    key: "tauMot",
    label: "Motivation, per tau unit",
    type: "number",
    group: "adx",
    default: 0.05,
    min: 0,
    max: 3,
    step: 0.01,
    unit: "SD/y",
    description: "AD cascade expanded (Acts on (per unit of load)): Motivation, per tau unit",
  },
  {
    key: "sleepAD",
    label: "Sleep disruption, per tau unit",
    type: "number",
    group: "adx",
    default: 0.5,
    min: 0,
    max: 1.5,
    step: 0.05,
    unit: "+SD",
    description: "AD cascade expanded (Acts on (per unit of load)): Sleep disruption, per tau unit",
  },
  {
    key: "tauSem",
    label: "Semantic memory, per tau unit",
    type: "number",
    group: "adx",
    default: 0.08,
    min: 0,
    max: 2,
    step: 0.01,
    unit: "SD/y",
    description: "AD cascade expanded (Acts on (per unit of load)): Semantic memory, per tau unit",
  },
  {
    key: "semCdr",
    label: "Semantic decline from CDR-SB",
    type: "number",
    group: "adx",
    default: 9.5,
    min: 0.5,
    max: 18,
    step: 0.5,
    unit: "pts",
    description: "AD cascade expanded (Driven by): Semantic decline from CDR-SB",
  },
  {
    key: "cogCap",
    label: "Cognitive toll levels off over",
    type: "number",
    group: "adx",
    default: 40,
    min: 0,
    max: 200,
    step: 1,
    unit: "SUVR·y",
    description: "AD cascade expanded (Kinetics): Cognitive toll levels off over",
  },
  {
    key: "adx",
    label: "Enable AD cascade expanded",
    type: "boolean",
    group: "adx",
    default: false,
    description: "Amyloid → tau, with AD's toll from tau's level, tau's rise or amyloid itself",
  },
  {
    key: "xwL",
    label: "Tau's level, weight",
    type: "number",
    group: "adx",
    default: 1,
    min: 0,
    max: 2,
    step: 0.05,
    unit: "×",
    description: "AD cascade expanded (Paths): Tau's level, weight",
  },
  {
    key: "xwC",
    label: "Tau's rise, weight",
    type: "number",
    group: "adx",
    default: 0,
    min: 0,
    max: 2,
    step: 0.05,
    unit: "×",
    description: "AD cascade expanded (Paths): Tau's rise, weight",
  },
  {
    key: "xwA",
    label: "Amyloid itself, weight",
    type: "number",
    group: "adx",
    default: 0,
    min: 0,
    max: 2,
    step: 0.05,
    unit: "×",
    description: "AD cascade expanded (Paths): Amyloid itself, weight",
  },
  {
    key: "xDrv",
    label: "Tau's rise driven by plaque",
    type: "number",
    group: "adx",
    default: 100,
    min: 0,
    max: 100,
    step: 5,
    unit: "%",
    description: "AD cascade expanded (Paths): Tau's rise driven by plaque",
  },
  {
    key: "sleep",
    label: "Enable Sleep",
    type: "boolean",
    group: "sleep",
    default: true,
    description: "Disruption rises with age, vascular risk and tau",
  },
  {
    key: "sleepSD",
    label: "Person spread",
    type: "number",
    group: "sleep",
    default: 1,
    min: 0,
    max: 2,
    step: 0.05,
    unit: "SD",
    description: "Sleep (Driven by): Person spread",
  },
  {
    key: "sleepAge",
    label: "Per decade of age",
    type: "number",
    group: "sleep",
    default: 0.25,
    min: 0,
    max: 0.6,
    step: 0.01,
    unit: "+SD",
    description: "Sleep (Driven by): Per decade of age",
  },
  {
    key: "sleepCVin",
    label: "Vascular risk",
    type: "number",
    group: "sleep",
    default: 1.15,
    min: 1,
    max: 2,
    step: 0.01,
    unit: "×",
    description: "Sleep (Acts on (per SD)): Vascular risk",
  },
  {
    key: "sleepMem",
    label: "Episodic memory",
    type: "number",
    group: "sleep",
    default: 0.08,
    min: 0,
    max: 0.3,
    step: 0.01,
    unit: "SD",
    description: "Sleep (Acts on (per SD)): Episodic memory",
  },
  {
    key: "sleepSpd",
    label: "Speed",
    type: "number",
    group: "sleep",
    default: 0.06,
    min: 0,
    max: 0.3,
    step: 0.01,
    unit: "SD",
    description: "Sleep (Acts on (per SD)): Speed",
  },
  {
    key: "sleepExe",
    label: "Executive",
    type: "number",
    group: "sleep",
    default: 0.05,
    min: 0,
    max: 0.3,
    step: 0.01,
    unit: "SD",
    description: "Sleep (Acts on (per SD)): Executive",
  },
  {
    key: "sleepMot",
    label: "Motivation",
    type: "number",
    group: "sleep",
    default: 0.1,
    min: 0,
    max: 0.3,
    step: 0.01,
    unit: "SD",
    description: "Sleep (Acts on (per SD)): Motivation",
  },
  {
    key: "engage",
    label: "Enable Engagement",
    type: "boolean",
    group: "engage",
    default: true,
    description: "Cognitive and social activity",
  },
  {
    key: "engSES",
    label: "SES loading",
    type: "number",
    group: "engage",
    default: 0.3,
    min: 0,
    max: 0.7,
    step: 0.05,
    description: "Engagement (Driven by): SES loading",
  },
  {
    key: "engAbil",
    label: "Ability loading",
    type: "number",
    group: "engage",
    default: 0.3,
    min: 0,
    max: 0.7,
    step: 0.05,
    description: "Engagement (Driven by): Ability loading",
  },
  {
    key: "engAge",
    label: "Per decade after 60",
    type: "number",
    group: "engage",
    default: 0.2,
    min: 0,
    max: 0.6,
    step: 0.01,
    unit: "−SD",
    description: "Engagement (Driven by): Per decade after 60",
  },
  {
    key: "engRetire",
    label: "At retirement, 65",
    type: "number",
    group: "engage",
    default: 0.3,
    min: 0,
    max: 1,
    step: 0.05,
    unit: "−SD",
    description: "Engagement (Driven by): At retirement, 65",
  },
  {
    key: "engDem",
    label: "After dementia",
    type: "number",
    group: "engage",
    default: 1,
    min: 0,
    max: 2,
    step: 0.05,
    unit: "−SD",
    description: "Engagement (Driven by): After dementia",
  },
  {
    key: "engCog",
    label: "Cognitive aging slowed",
    type: "number",
    group: "engage",
    default: 12,
    min: 0,
    max: 40,
    step: 1,
    unit: "%",
    description: "Engagement (Acts on (per SD)): Cognitive aging slowed",
  },
  {
    key: "engBrain",
    label: "Brain aging slowed",
    type: "number",
    group: "engage",
    default: 5,
    min: 0,
    max: 30,
    step: 1,
    unit: "%",
    description: "Engagement (Acts on (per SD)): Brain aging slowed",
  },
  {
    key: "engMot",
    label: "Motivation",
    type: "number",
    group: "engage",
    default: 0.25,
    min: 0,
    max: 0.6,
    step: 0.01,
    unit: "SD",
    description: "Engagement (Acts on (per SD)): Motivation",
  },
  {
    key: "engCV",
    label: "Vascular risk",
    type: "number",
    group: "engage",
    default: 0.8,
    min: 0.5,
    max: 1,
    step: 0.01,
    unit: "×",
    description: "Engagement (Acts on (per SD)): Vascular risk",
  },
  {
    key: "term",
    label: "Enable Terminal decline",
    type: "boolean",
    group: "term",
    default: true,
    description: "A phase of failing health before death, in which every domain falls fast",
  },
  {
    key: "termShare",
    label: "Share of the risk of death that leads into it",
    type: "number",
    group: "term",
    default: 25,
    min: 0,
    max: 100,
    step: 1,
    unit: "%",
    description: "Terminal decline (Driven by): Share of the risk of death that leads into it",
  },
  {
    key: "termDur",
    label: "Mean length, ending in death",
    type: "number",
    group: "term",
    default: 3,
    min: 0.5,
    max: 10,
    step: 0.5,
    unit: "y",
    description: "Terminal decline (Driven by): Mean length, ending in death",
  },
  {
    key: "termRate",
    label: "Episodic and semantic memory, speed, executive",
    type: "number",
    group: "term",
    default: 0.45,
    min: 0,
    max: 2,
    step: 0.01,
    unit: "SD/y",
    description:
      "Terminal decline (Acts on (per year in the phase)): Episodic and semantic memory, speed, executive",
  },
  {
    key: "termSD",
    label: "Pace spread between people",
    type: "number",
    group: "term",
    default: 1.25,
    min: 0,
    max: 2,
    step: 0.05,
    unit: "log SD",
    description: "Terminal decline (Acts on (per year in the phase)): Pace spread between people",
  },
  {
    key: "late",
    label: "Enable LATE",
    type: "boolean",
    group: "late",
    default: true,
    description: "Limbic TDP-43 co-pathology of the oldest old",
  },
  {
    key: "late85",
    label: "Present by 85",
    type: "number",
    group: "late",
    default: 20,
    min: 0,
    max: 40,
    step: 1,
    unit: "%",
    citation: "Nelson et al. / ROSMAP LATE-NC",
    description: "LATE (Driven by): Present by 85",
  },
  {
    key: "lateAD",
    label: "Once amyloid positive",
    type: "number",
    group: "late",
    default: 2,
    min: 1,
    max: 5,
    step: 0.1,
    unit: "×",
    description: "LATE (Driven by): Once amyloid positive",
  },
  {
    key: "lateHipp",
    label: "Hippocampus",
    type: "number",
    group: "late",
    default: 2,
    min: 0,
    max: 5,
    step: 0.1,
    unit: "%/y",
    description: "LATE (Acts on (at full stage)): Hippocampus",
  },
  {
    key: "lateCtx",
    label: "Cortex",
    type: "number",
    group: "late",
    default: 0.3,
    min: 0,
    max: 2,
    step: 0.05,
    unit: "%/y",
    description: "LATE (Acts on (at full stage)): Cortex",
  },
  {
    key: "lateWB",
    label: "Whole brain",
    type: "number",
    group: "late",
    default: 0.3,
    min: 0,
    max: 1,
    step: 0.01,
    unit: "%/y",
    description: "LATE (Acts on (at full stage)): Whole brain",
  },
  {
    key: "lateMem",
    label: "Episodic memory",
    type: "number",
    group: "late",
    default: 1.2,
    min: 0,
    max: 3,
    step: 0.1,
    unit: "SD",
    description: "LATE (Acts on (at full stage)): Episodic memory",
  },
  {
    key: "lateSpd",
    label: "Speed",
    type: "number",
    group: "late",
    default: 0.3,
    min: 0,
    max: 1.5,
    step: 0.05,
    unit: "SD",
    description: "LATE (Acts on (at full stage)): Speed",
  },
  {
    key: "lateExe",
    label: "Executive",
    type: "number",
    group: "late",
    default: 0.48,
    min: 0,
    max: 3,
    step: 0.05,
    unit: "SD",
    description: "LATE (Acts on (at full stage)): Executive",
  },
  {
    key: "reserve",
    label: "Enable brain and cognitive reserve",
    type: "boolean",
    group: "res",
    default: true,
    description:
      "Whether childhood ability, SES, and education buffer pathology's toll on cognition.",
  },
  {
    key: "abilityCog",
    label: "Childhood ability → cognition",
    type: "number",
    group: "res",
    default: 0.65,
    min: 0,
    max: 0.8,
    step: 0.05,
    unit: "SD",
    description: "Childhood ability → cognition",
  },
  {
    key: "sesCog",
    label: "SES → cognition",
    type: "number",
    group: "res",
    default: 0.2,
    min: 0,
    max: 0.5,
    step: 0.05,
    unit: "SD",
    description: "SES → cognition",
  },
  {
    key: "rSesAbility",
    label: "SES–ability correlation",
    type: "number",
    group: "res",
    default: 0.5,
    min: 0,
    max: 0.8,
    step: 0.05,
    unit: "r",
    description: "SES–ability correlation",
  },
  {
    key: "buffer",
    label: "Pathology impact buffered, per SD",
    type: "number",
    group: "res",
    default: 15,
    min: 0,
    max: 50,
    step: 1,
    unit: "%",
    description: "Pathology impact buffered, per SD",
  },
  {
    key: "hipMem",
    label: "Hippocampus → episodic memory, per mL",
    type: "number",
    group: "res",
    default: 0,
    min: 0,
    max: 1,
    step: 0.01,
    unit: "SD/mL",
    description: "Hippocampus → episodic memory, per mL",
  },
  {
    key: "sexMem",
    label: "Women's episodic memory advantage",
    type: "number",
    group: "start",
    default: 0.24,
    min: -0.5,
    max: 0.8,
    step: 0.01,
    unit: "SD",
    description: "Baseline episodic memory difference at age 40 for women versus men.",
  },
  {
    key: "etivF",
    label: "TIV, women",
    type: "number",
    group: "start",
    default: 1413,
    min: 1200,
    max: 1600,
    step: 10,
    unit: "mL",
    citation: "Buckner Lab / FreeSurfer reference",
    description: "Mean total intracranial volume in women.",
  },
  {
    key: "etivM",
    label: "TIV, men",
    type: "number",
    group: "start",
    default: 1579,
    min: 1350,
    max: 1800,
    step: 10,
    unit: "mL",
    citation: "Buckner Lab / FreeSurfer reference",
    description: "Mean total intracranial volume in men.",
  },
  {
    key: "etivSD",
    label: "TIV spread",
    type: "number",
    group: "start",
    default: 132,
    min: 0,
    max: 200,
    step: 5,
    unit: "mL",
    description: "Standard deviation of total intracranial volume within each sex.",
  },
  {
    key: "tivAbil",
    label: "Head size–ability tie",
    type: "number",
    group: "start",
    default: 0,
    min: 0,
    max: 0.6,
    step: 0.05,
    unit: "r",
    description: "Correlation between childhood cognitive ability and total intracranial volume.",
  },
  {
    key: "bpf20",
    label: "Brain share of TIV at 20",
    type: "number",
    group: "start",
    default: 0.84,
    min: 0.75,
    max: 0.92,
    step: 0.005,
    unit: "ratio",
    description: "Whole-brain parenchymal fraction of total intracranial volume at age 20.",
  },
  {
    key: "wbSD",
    label: "Brain loss spread",
    type: "number",
    group: "start",
    default: 0.04,
    min: 0,
    max: 0.2,
    step: 0.005,
    unit: "%/y",
    description: "Between-person SD in background whole-brain atrophy rate.",
  },
  {
    key: "hipShare",
    label: "Hippocampus share of brain at 20",
    type: "number",
    group: "start",
    default: 0.68,
    min: 0.4,
    max: 0.9,
    step: 0.01,
    unit: "%",
    description:
      "Bilateral hippocampal percentage of whole brain volume at age 20 (reference TIV 1500 mL).",
  },
  {
    key: "hipLoss",
    label: "Hippocampal drift before knee",
    type: "number",
    group: "start",
    default: 0.35,
    min: -0.3,
    max: 1,
    step: 0.01,
    unit: "%/y",
    description:
      "Annual hippocampal atrophy rate from age 20 until the individual inflection knee.",
  },
  {
    key: "hipLossSD",
    label: "Hippocampal loss spread",
    type: "number",
    group: "start",
    default: 0.2,
    min: 0,
    max: 0.8,
    step: 0.01,
    unit: "%/y",
    description: "Between-person SD of pre-knee hippocampal drift.",
  },
  {
    key: "bpfHipR",
    label: "Brain–hippocampus loss tie",
    type: "number",
    group: "start",
    default: 0.4,
    min: 0,
    max: 0.9,
    step: 0.01,
    unit: "r",
    description: "Correlation between personal whole-brain and hippocampal background loss slopes.",
  },
  {
    key: "hipAbil",
    label: "Ability–hippocampal loss tie",
    type: "number",
    group: "start",
    default: 0.15,
    min: 0,
    max: 0.8,
    step: 0.01,
    unit: "r",
    description: "Correlation between childhood ability and baseline hippocampal volume.",
  },
  {
    key: "ctxMean",
    label: "Cortical thickness",
    type: "number",
    group: "start",
    default: 2.9,
    min: 2.2,
    max: 3.4,
    step: 0.01,
    unit: "mm",
    description: "Mean cortical thickness at age 40 prior to age-related thinning.",
  },
  {
    key: "ctxSD",
    label: "Cortical spread",
    type: "number",
    group: "start",
    default: 0.12,
    min: 0,
    max: 0.4,
    step: 0.005,
    unit: "mm",
    description: "Between-person SD of baseline cortical thickness at age 40.",
  },
  {
    key: "ctxHipR",
    label: "Cortex tie to hippocampus",
    type: "number",
    group: "start",
    default: 0.4,
    min: 0,
    max: 0.9,
    step: 0.01,
    unit: "r",
    description: "Correlation between baseline cortical thickness and baseline hippocampal volume.",
  },
  {
    key: "amyBase",
    label: "Amyloid PET",
    type: "number",
    group: "start",
    default: 2,
    min: -10,
    max: 15,
    step: 0.5,
    unit: "CL",
    description: "Mean non-pathological baseline amyloid PET signal in Centiloids.",
  },
  {
    key: "amyBaseSD",
    label: "Amyloid spread",
    type: "number",
    group: "start",
    default: 4,
    min: 0,
    max: 15,
    step: 0.5,
    unit: "CL",
    description: "Between-person SD of baseline amyloid PET signal in Centiloids.",
  },
  {
    key: "tauBase",
    label: "Tau PET",
    type: "number",
    group: "start",
    default: 1.12,
    min: 0.9,
    max: 1.4,
    step: 0.01,
    unit: "SUVR",
    description: "Mean baseline temporal ROI tau PET SUVR prior to PART or AD tangle growth.",
  },
  {
    key: "tauBaseSD",
    label: "Tau spread",
    type: "number",
    group: "start",
    default: 0.03,
    min: 0,
    max: 0.15,
    step: 0.005,
    unit: "SUVR",
    description: "Between-person SD of baseline tau PET SUVR.",
  },
  {
    key: "ptauBase",
    label: "Plasma pTau217",
    type: "number",
    group: "start",
    default: 0.25,
    min: 0.05,
    max: 1,
    step: 0.01,
    unit: "pg/mL",
    description: "Geometric mean baseline plasma pTau217 concentration (ALZpath pg/mL).",
  },
  {
    key: "ptauSD",
    label: "pTau217 spread",
    type: "number",
    group: "start",
    default: 0.25,
    min: 0,
    max: 0.6,
    step: 0.01,
    unit: "log SD",
    description: "Log-normal SD of baseline plasma pTau217 concentration.",
  },
  {
    key: "wmh50",
    label: "WMH at 50",
    type: "number",
    group: "start",
    default: 1.6,
    min: 0.1,
    max: 5,
    step: 0.05,
    unit: "mL",
    description: "Geometric mean background white matter hyperintensity volume at age 50.",
  },
  {
    key: "wmhSD",
    label: "WMH spread",
    type: "number",
    group: "start",
    default: 0.6,
    min: 0,
    max: 1.5,
    step: 0.05,
    unit: "log SD",
    description: "Log-normal SD of background WMH volume at age 50.",
  },
  {
    key: "resil",
    label: "Enable resistance and resilience traits",
    type: "boolean",
    group: "resil",
    default: true,
    description:
      "Whether latent person-level resistance to amyloid and cognitive resilience to pathology vary.",
  },
  {
    key: "resistSD",
    label: "Resistance: spread in amyloid risk",
    type: "number",
    group: "resil",
    default: 0.4,
    min: 0,
    max: 1,
    step: 0.05,
    unit: "SD",
    description: "AD cascade expanded (Driven by): Resistance spread",
  },
  {
    key: "resilSD",
    label: "Resilience: spread in pathology impact",
    type: "number",
    group: "resil",
    default: 0.6,
    min: 0,
    max: 1,
    step: 0.05,
    unit: "SD",
    description: "Resilience: spread in pathology impact",
  },
  {
    key: "maintOn",
    label: "Maintenance differs between people",
    type: "boolean",
    group: "aging",
    default: true,
    description: "Aging (Driven by): Maintenance differs between people",
  },
  {
    key: "maintSD",
    label: "Maintenance spread",
    type: "number",
    group: "aging",
    default: 0.3,
    min: 0,
    max: 0.8,
    step: 0.05,
    unit: "SD",
    description: "Aging (Driven by): Maintenance spread",
  },
  {
    key: "traitR",
    label: "Shared by resistance and resilience",
    type: "number",
    group: "resil",
    default: 0.3,
    min: 0,
    max: 0.9,
    step: 0.05,
    unit: "r",
    description: "Shared by resistance and resilience",
  },
  {
    key: "resFallAge",
    label: "Resilience falls from age",
    type: "number",
    group: "resil",
    default: 78,
    min: 60,
    max: 100,
    step: 1,
    unit: "age",
    description: "Resilience falls from age",
  },
  {
    key: "resFallDbl",
    label: "Pathology's toll on cognition doubles every",
    type: "number",
    group: "resil",
    default: 0,
    min: 0,
    max: 20,
    step: 0.5,
    unit: "y",
    description: "Pathology's toll on cognition doubles every",
  },
  {
    key: "demThresh",
    label: "Dementia: global cognition below",
    type: "number",
    group: "dem",
    default: -2.3,
    min: -3.5,
    max: -1,
    step: 0.05,
    unit: "SD",
    description: "Dementia: global cognition below",
  },
  {
    key: "demDecline",
    label: "after a decline of at least",
    type: "number",
    group: "dem",
    default: 1.2,
    min: 0.5,
    max: 3,
    step: 0.05,
    unit: "SD",
    description: "after a decline of at least",
  },
  {
    key: "demHR",
    label: "Mortality with dementia: very mild (CDR 0.5)",
    type: "number",
    group: "dem",
    default: 1.82,
    min: 1,
    max: 5,
    step: 0.01,
    unit: "×",
    citation: "Andersen et al. 2010, Odense Study",
    description: "Mortality with dementia: very mild (CDR 0.5)",
  },
  {
    key: "demHR1",
    label: "mild (CDR 1)",
    type: "number",
    group: "dem",
    default: 2.92,
    min: 1,
    max: 8,
    step: 0.01,
    unit: "×",
    citation: "Andersen et al. 2010, Odense Study",
    description: "mild (CDR 1)",
  },
  {
    key: "demHR2",
    label: "moderate (CDR 2)",
    type: "number",
    group: "dem",
    default: 3.85,
    min: 1,
    max: 12,
    step: 0.01,
    unit: "×",
    citation: "Andersen et al. 2010, Odense Study",
    description: "moderate (CDR 2)",
  },
  {
    key: "demHR3",
    label: "severe (CDR 3)",
    type: "number",
    group: "dem",
    default: 9.52,
    min: 1,
    max: 20,
    step: 0.01,
    unit: "×",
    citation: "Andersen et al. 2010, Odense Study",
    description: "severe (CDR 3)",
  },
  {
    key: "mmseMid",
    label: "MMSE is 15 when global cognition reaches",
    type: "number",
    group: "dem",
    default: 3.4,
    min: 2,
    max: 6,
    step: 0.1,
    unit: "SD",
    description: "MMSE is 15 when global cognition reaches",
  },
  {
    key: "cdrMci",
    label: "CDR-SB rises from 0 within this much of dementia",
    type: "number",
    group: "dem",
    default: 0.8,
    min: 0.1,
    max: 1.5,
    step: 0.05,
    unit: "SD",
    description: "CDR-SB rises from 0 within this much of dementia",
  },
  {
    key: "cdr9",
    label: "CDR-SB is 9 this far below the threshold",
    type: "number",
    group: "dem",
    default: 0.9,
    min: 0.1,
    max: 2,
    step: 0.05,
    unit: "SD",
    description: "CDR-SB is 9 this far below the threshold",
  },
  {
    key: "cdrLin",
    label: "Linear CDR-SB progression beyond mild dementia",
    type: "boolean",
    group: "dem",
    default: true,
    description:
      "Uses piecewise-linear CDR-SB progression from 4.5 to 18 beyond the dementia inflection.",
  },
  {
    key: "mort70",
    label: "Mortality at 70, men",
    type: "number",
    group: "surv",
    default: 1.8,
    min: 0.5,
    max: 4,
    step: 0.1,
    unit: "%/y",
    citation: "SSA 2023 Period Life Table Benchmark",
    description: "Mortality at 70, men",
  },
  {
    key: "femHR",
    label: "Women",
    type: "number",
    group: "surv",
    default: 0.7,
    min: 0.5,
    max: 1,
    step: 0.01,
    unit: "×",
    citation: "SSA 2023 Period Life Table Benchmark",
    description: "Women",
  },
  {
    key: "sesHR",
    label: "Per SD higher SES",
    type: "number",
    group: "surv",
    default: 0.85,
    min: 0.6,
    max: 1,
    step: 0.01,
    unit: "×",
    description: "Per SD higher SES",
  },
  {
    key: "mortImprove",
    label: "Fall per decade of birth",
    type: "number",
    group: "surv",
    default: 10,
    min: 0,
    max: 25,
    step: 1,
    unit: "%/decade",
    citation: "SSA Cohort Mortality Improvement",
    description: "Fall per decade of birth",
  },
  {
    key: "child",
    label: "Enable childhood mortality before age 18",
    type: "boolean",
    group: "child",
    default: false,
    citation: "Bell & Miller 2005, SSA Actuarial Study 120",
    description:
      "Simulates birth-cohort under-18 mortality from SSA tables scaled by SES and childhood ability.",
  },
  {
    key: "chSesHR",
    label: "Per SD higher SES",
    type: "number",
    group: "child",
    default: 0.87,
    min: 0.4,
    max: 1.5,
    step: 0.01,
    unit: "×",
    citation: "Bell & Miller 2005, SSA Study 120",
    description: "Per SD higher SES",
  },
  {
    key: "chAbilHR",
    label: "Per SD higher childhood ability",
    type: "number",
    group: "child",
    default: 0.81,
    min: 0.4,
    max: 1.5,
    step: 0.01,
    unit: "×",
    citation: "Bell & Miller 2005, SSA Study 120",
    description: "Per SD higher childhood ability",
  },
  {
    key: "saThr",
    label: "SuperAger: memory above the ages 56–66 mean by",
    type: "number",
    group: "exc",
    default: 0,
    min: -1,
    max: 1,
    step: 0.05,
    unit: "SD",
    description: "SuperAger: memory above the ages 56–66 mean by",
  },
  {
    key: "mtSD",
    label: "Maintainer: final score above age peers' average by at least",
    type: "number",
    group: "exc",
    default: 1,
    min: 0,
    max: 3,
    step: 0.1,
    unit: "SD",
    description: "Maintainer: final score above age peers' average by at least",
  },
  {
    key: "sexAging",
    label: "Women vs. men",
    type: "number",
    group: "aging",
    default: 1,
    min: 0.5,
    max: 2,
    step: 0.05,
    unit: "×",
    description: "Aging (Acts on (rate at 70)): Women vs. men",
  },
  {
    key: "sexCV",
    label: "Women vs. men",
    type: "number",
    group: "cv",
    default: 1,
    min: 0.5,
    max: 2,
    step: 0.05,
    unit: "×",
    description: "Cardiovascular (Acts on): Women vs. men",
  },
  {
    key: "sexAD",
    label: "Women vs. men",
    type: "number",
    group: "adx",
    default: 1,
    min: 0.5,
    max: 2,
    step: 0.05,
    unit: "×",
    description: "AD cascade expanded (Acts on (per unit of load)): Women vs. men",
  },
  {
    key: "sexSleep",
    label: "Women vs. men",
    type: "number",
    group: "sleep",
    default: 1,
    min: 0.5,
    max: 2,
    step: 0.05,
    unit: "×",
    description: "Sleep (Acts on (per SD)): Women vs. men",
  },
  {
    key: "sexEng",
    label: "Women vs. men",
    type: "number",
    group: "engage",
    default: 1,
    min: 0.5,
    max: 2,
    step: 0.05,
    unit: "×",
    description: "Engagement (Acts on (per SD)): Women vs. men",
  },
  {
    key: "sexLate",
    label: "Women vs. men",
    type: "number",
    group: "late",
    default: 1,
    min: 0.5,
    max: 2,
    step: 0.05,
    unit: "×",
    description: "LATE (Acts on (at full stage)): Women vs. men",
  },
  // --- Acute Clinical Stroke / Post-Stroke Vascular Injury (`stroke`) ---
  {
    key: "stroke",
    label: "Clinical stroke",
    type: "boolean",
    group: "stroke",
    default: true,
    basis: "empirical",
    citation: "Pendlebury & Rothwell (2009, 2019), Lancet Neurol; AHA/NHANES (2015–2023)",
    description: "Enable acute clinical stroke events and post-stroke vascular cognitive injury.",
  },
  {
    key: "stroke75",
    label: "Baseline stroke by 75",
    type: "number",
    group: "stroke",
    default: 6.0,
    min: 0,
    max: 40,
    step: 0.5,
    unit: "%",
    basis: "empirical",
    citation: "AHA Heart Disease & Stroke Statistics (NHANES 2015–2023)",
    description:
      "Cumulative probability of clinical stroke by age 75 in vascular-risk-free men (onset from age 40).",
  },
  {
    key: "strokeDbl",
    label: "Stroke hazard doubling",
    type: "number",
    group: "stroke",
    default: 8.5,
    min: 3,
    max: 20,
    step: 0.5,
    unit: "yr",
    basis: "empirical",
    citation: "AHA/NHANES; Rothwell et al. (2005), Oxford Vascular Study",
    description: "Age-doubling period of incident clinical stroke hazard from age 40.",
  },
  {
    key: "strokeMetsHR",
    label: "Vascular risk -> stroke HR",
    type: "number",
    group: "stroke",
    default: 2.4,
    min: 1,
    max: 8,
    step: 0.1,
    unit: "HR",
    basis: "empirical",
    citation: "O'Donnell et al. (2016), INTERSTROKE; AHA Statistics",
    description: "Hazard ratio multiplier for clinical stroke once vascular/metabolic risk begins.",
  },
  {
    key: "strokeSevSD",
    label: "Stroke severity spread",
    type: "number",
    group: "stroke",
    default: 0.85,
    min: 0,
    max: 2,
    step: 0.05,
    unit: "log SD",
    basis: "assumption",
    citation: "Pendlebury & Rothwell (2009, 2019), Lancet Neurol",
    description:
      "Log-normal severity dispersion across incident strokes (mild focal vs. severe/multi-infarct).",
  },
  {
    key: "strokeMem",
    label: "Stroke -> episodic memory",
    type: "number",
    group: "stroke",
    default: 0.45,
    min: 0,
    max: 3,
    step: 0.05,
    unit: "SD",
    basis: "empirical",
    citation: "Pendlebury & Rothwell (2009, 2019), Lancet Neurol",
    description: "Mean post-stroke episodic memory loss at unit stroke severity.",
  },
  {
    key: "strokeSpd",
    label: "Stroke -> processing speed",
    type: "number",
    group: "stroke",
    default: 0.95,
    min: 0,
    max: 3,
    step: 0.05,
    unit: "SD",
    basis: "empirical",
    citation: "Pendlebury & Rothwell (2009, 2019), Lancet Neurol",
    description: "Mean post-stroke processing speed loss at unit stroke severity.",
  },
  {
    key: "strokeExe",
    label: "Stroke -> executive function",
    type: "number",
    group: "stroke",
    default: 0.9,
    min: 0,
    max: 3,
    step: 0.05,
    unit: "SD",
    basis: "empirical",
    citation: "Pendlebury & Rothwell (2009, 2019), Lancet Neurol",
    description: "Mean post-stroke executive function loss at unit stroke severity.",
  },
  {
    key: "strokeMot",
    label: "Stroke -> motivation",
    type: "number",
    group: "stroke",
    default: 0.35,
    min: 0,
    max: 3,
    step: 0.05,
    unit: "SD",
    basis: "empirical",
    citation: "Caeiro et al. (2013), Stroke (post-stroke apathy)",
    description: "Mean post-stroke motivation drop (apathy) at unit stroke severity.",
  },
  {
    key: "strokeMortHR",
    label: "Post-stroke mortality HR",
    type: "number",
    group: "stroke",
    default: 1.45,
    min: 1,
    max: 6,
    step: 0.05,
    unit: "HR",
    basis: "empirical",
    citation: "Bronnum-Hansen et al. (2001); Pendlebury & Rothwell (2019)",
    description:
      "Incremental adult mortality hazard multiplier following clinical stroke (acts alongside metsHR ~1.4x -> ~2.0x combined).",
  },
  {
    key: "sexStroke",
    label: "Women vs. men",
    type: "number",
    group: "stroke",
    default: 0.8,
    min: 0.4,
    max: 2,
    step: 0.05,
    unit: "×",
    basis: "empirical",
    citation: "AHA/NHANES (2015–2023)",
    description: "Clinical stroke onset hazard multiplier for women relative to men.",
  },
  // --- Lewy Body / Alpha-Synuclein Pathology (`lewy`) ---
  {
    key: "lewy",
    label: "Lewy body pathology (LBD)",
    type: "boolean",
    group: "lewy",
    default: true,
    basis: "empirical",
    citation: "Savica et al. (2013), JAMA Neurol; McKeith et al. (2017)",
    description:
      "Enable cortical/limbic Lewy body (alpha-synuclein) pathology with hippocampal sparing.",
  },
  {
    key: "lewy80",
    label: "Baseline LBD by 80 (men)",
    type: "number",
    group: "lewy",
    default: 4.5,
    min: 0,
    max: 30,
    step: 0.25,
    unit: "%",
    basis: "empirical",
    citation: "Savica et al. (2013), JAMA Neurol; Vann Jones & O'Brien (2014)",
    description:
      "Cumulative probability of clinical Lewy body pathology onset by age 80 in amyloid-free men (from age 50).",
  },
  {
    key: "lewyAD",
    label: "Amyloid -> LBD co-pathology HR",
    type: "number",
    group: "lewy",
    default: 2.0,
    min: 1,
    max: 6,
    step: 0.1,
    unit: "HR",
    basis: "empirical",
    citation: "Schneider et al. (2007), Neurology; Boyle et al. (2021), Brain",
    description: "Hazard multiplier for Lewy body pathology after amyloid positivity.",
  },
  {
    key: "lewyMem",
    label: "LBD -> episodic memory",
    type: "number",
    group: "lewy",
    default: 0.7,
    min: 0,
    max: 3,
    step: 0.05,
    unit: "SD",
    basis: "empirical",
    citation: "McKeith et al. (2017), Neurology (4th DLB Consensus)",
    description: "Full-stage Lewy body episodic memory toll (buffered by resilience).",
  },
  {
    key: "lewySpd",
    label: "LBD -> processing speed",
    type: "number",
    group: "lewy",
    default: 1.45,
    min: 0,
    max: 4,
    step: 0.05,
    unit: "SD",
    basis: "empirical",
    citation: "McKeith et al. (2017), Neurology (4th DLB Consensus)",
    description: "Full-stage Lewy body attention/visuospatial processing speed toll.",
  },
  {
    key: "lewyExe",
    label: "LBD -> executive function",
    type: "number",
    group: "lewy",
    default: 1.5,
    min: 0,
    max: 4,
    step: 0.05,
    unit: "SD",
    basis: "empirical",
    citation: "McKeith et al. (2017), Neurology (4th DLB Consensus)",
    description: "Full-stage Lewy body executive function toll.",
  },
  {
    key: "lewyMot",
    label: "LBD -> motivation",
    type: "number",
    group: "lewy",
    default: 0.9,
    min: 0,
    max: 3,
    step: 0.05,
    unit: "SD",
    basis: "empirical",
    citation: "McKeith et al. (2017), Neurology",
    description: "Full-stage Lewy body motivation drop (apathy / neuropsychiatric burden).",
  },
  {
    key: "lewyCtx",
    label: "LBD -> cortical atrophy",
    type: "number",
    group: "lewy",
    default: 0.45,
    min: 0,
    max: 3,
    step: 0.05,
    unit: "%/y",
    basis: "empirical",
    citation: "Nedelska et al. (2015), Neurology (hippocampal-sparing DLB atrophy)",
    description: "Full-stage Lewy body annual cortical thinning rate (minimal hippocampal loss).",
  },
  {
    key: "lewyMortHR",
    label: "LBD mortality HR",
    type: "number",
    group: "lewy",
    default: 1.35,
    min: 1,
    max: 6,
    step: 0.05,
    unit: "HR",
    basis: "empirical",
    citation: "Price et al. (2017), Neurology (DLB survival vs. AD)",
    description:
      "Incremental mortality hazard multiplier once Lewy body pathology reaches clinical stage (acts alongside CDR dementia HRs).",
  },
  {
    key: "sexLewy",
    label: "Women vs. men",
    type: "number",
    group: "lewy",
    default: 0.55,
    min: 0.2,
    max: 2,
    step: 0.05,
    unit: "×",
    basis: "empirical",
    citation: "Savica et al. (2013), JAMA Neurol (~2:1 male predominance)",
    description: "Lewy body onset hazard multiplier for women relative to men.",
  },
  // --- Frontotemporal & Other Early-Onset Non-AD Dementias (`ftld`) ---
  {
    key: "ftld",
    label: "FTLD & early-onset non-AD",
    type: "boolean",
    group: "ftld",
    default: true,
    basis: "empirical",
    citation: "Hendriks et al. (2021), JAMA Neurol; Hogan et al. (2016); Knopman & Roberts (2011)",
    description:
      "Enable midlife-peaking non-AD early-onset dementias (FTLD/bvFTD/PPA and secondary non-AD causes).",
  },
  {
    key: "ftldRisk",
    label: "Midlife cumulative risk",
    type: "number",
    group: "ftld",
    default: 0.95,
    min: 0,
    max: 10,
    step: 0.05,
    unit: "%",
    basis: "empirical",
    citation: "Hendriks et al. (2021), JAMA Neurol; Manly et al. (2022), HRS/HCAP",
    description:
      "Cumulative lifetime probability of midlife-peaking non-AD early-onset dementia (ages 45–76).",
  },
  {
    key: "ftldPeakAge",
    label: "Peak onset age",
    type: "number",
    group: "ftld",
    default: 61,
    min: 48,
    max: 72,
    step: 1,
    unit: "yr",
    basis: "empirical",
    citation: "Knopman & Roberts (2011); Hogan et al. (2016)",
    description:
      "Mean onset age of midlife-peaking frontotemporal and early-onset non-AD dementias.",
  },
  {
    key: "ftldPeakSD",
    label: "Onset age spread",
    type: "number",
    group: "ftld",
    default: 6.5,
    min: 2,
    max: 15,
    step: 0.5,
    unit: "yr",
    basis: "empirical",
    citation: "Hogan et al. (2016); Coyle-Gilchrist et al. (2016)",
    description: "Standard deviation of onset age around the midlife peak (clamped to ages 45–76).",
  },
  {
    key: "ftldMem",
    label: "FTLD/EO -> episodic memory",
    type: "number",
    group: "ftld",
    default: 1.2,
    min: 0,
    max: 4,
    step: 0.05,
    unit: "SD",
    basis: "empirical",
    citation: "Rascovsky et al. (2011), Brain; Hendriks et al. (2021)",
    description: "Full-stage episodic memory toll over 5-year progression ramp.",
  },
  {
    key: "ftldSpd",
    label: "FTLD/EO -> processing speed",
    type: "number",
    group: "ftld",
    default: 1.5,
    min: 0,
    max: 4,
    step: 0.05,
    unit: "SD",
    basis: "empirical",
    citation: "Rascovsky et al. (2011), Brain",
    description: "Full-stage processing speed toll over 5-year progression ramp.",
  },
  {
    key: "ftldExe",
    label: "FTLD/EO -> executive function",
    type: "number",
    group: "ftld",
    default: 2.4,
    min: 0,
    max: 5,
    step: 0.05,
    unit: "SD",
    basis: "empirical",
    citation: "Rascovsky et al. (2011), Brain (bvFTD executive hallmark)",
    description: "Full-stage executive function toll over 5-year progression ramp.",
  },
  {
    key: "ftldSem",
    label: "FTLD/EO -> semantic memory",
    type: "number",
    group: "ftld",
    default: 1.8,
    min: 0,
    max: 5,
    step: 0.05,
    unit: "SD",
    basis: "empirical",
    citation: "Gorno-Tempini et al. (2011), Neurology (semantic PPA hallmark)",
    description: "Full-stage semantic memory toll over 5-year progression ramp.",
  },
  {
    key: "ftldMot",
    label: "FTLD/EO -> motivation",
    type: "number",
    group: "ftld",
    default: 1.6,
    min: 0,
    max: 4,
    step: 0.05,
    unit: "SD",
    basis: "empirical",
    citation: "Rascovsky et al. (2011), Brain (bvFTD apathy)",
    description: "Full-stage motivation drop (apathy/behavioral syndrome) over 5-year ramp.",
  },
  {
    key: "ftldMortHR",
    label: "FTLD/EO mortality HR",
    type: "number",
    group: "ftld",
    default: 2.0,
    min: 1,
    max: 10,
    step: 0.1,
    unit: "HR",
    basis: "empirical",
    citation: "Hodges et al. (2003); Roberson et al. (2005), Neurology (~6–8 yr median survival)",
    description:
      "Incremental mortality hazard multiplier after FTLD/early-onset non-AD onset (acts alongside CDR dementia HRs).",
  },
];

export const WORLD_PARAM_MAP: ReadonlyMap<string, ParamDef> = new Map(
  WORLD_PARAM_DEFS.map((def) => [def.key, def]),
);

export const WORLD_PARAM_KEYS: readonly (keyof WorldParams)[] = WORLD_PARAM_DEFS.map(
  (def) => def.key as keyof WorldParams,
);

export interface MeasurePhenotypeSpec {
  readonly key: PhenotypeId;
  readonly label: string;
  readonly unit: string;
  readonly isPercentError: boolean;
  readonly errMin: number;
  readonly errMax: number;
  readonly errStep: number;
  readonly pracMin: number;
  readonly pracMax: number;
  readonly pracStep: number;
  readonly defaults: MeasureRuleConfig;
}

export const MEASUREMENT_PHENOTYPE_SPECS: readonly MeasurePhenotypeSpec[] = [
  {
    key: "mem",
    label: "Episodic memory",
    unit: "SD",
    isPercentError: false,
    errMin: 0,
    errMax: 2,
    errStep: 0.01,
    pracMin: 0,
    pracMax: 2,
    pracStep: 0.01,
    defaults: {
      err: 0.4,
      age: 1,
      cdr: 1,
      sex: 1,
      val: 1,
      p1: 0.25,
      pc: 0.45,
      ph: 3,
    },
  },
  {
    key: "sem",
    label: "Semantic memory",
    unit: "SD",
    isPercentError: false,
    errMin: 0,
    errMax: 2,
    errStep: 0.01,
    pracMin: 0,
    pracMax: 2,
    pracStep: 0.01,
    defaults: {
      err: 0.3,
      age: 1,
      cdr: 1,
      sex: 1,
      val: 1,
      p1: 0.08,
      pc: 0.15,
      ph: 3,
    },
  },
  {
    key: "spd",
    label: "Processing speed",
    unit: "SD",
    isPercentError: false,
    errMin: 0,
    errMax: 2,
    errStep: 0.01,
    pracMin: 0,
    pracMax: 2,
    pracStep: 0.01,
    defaults: {
      err: 0.35,
      age: 1,
      cdr: 1,
      sex: 1,
      val: 1,
      p1: 0.2,
      pc: 0.35,
      ph: 3,
    },
  },
  {
    key: "exe",
    label: "Executive function",
    unit: "SD",
    isPercentError: false,
    errMin: 0,
    errMax: 2,
    errStep: 0.01,
    pracMin: 0,
    pracMax: 2,
    pracStep: 0.01,
    defaults: {
      err: 0.4,
      age: 1,
      cdr: 1,
      sex: 1,
      val: 1,
      p1: 0.2,
      pc: 0.4,
      ph: 3,
    },
  },
  {
    key: "mot",
    label: "Motivation",
    unit: "SD",
    isPercentError: false,
    errMin: 0,
    errMax: 2,
    errStep: 0.01,
    pracMin: 0,
    pracMax: 2,
    pracStep: 0.01,
    defaults: {
      err: 0.5,
      age: 1,
      cdr: 1,
      sex: 1,
      val: 1,
      p1: 0.05,
      pc: 0.1,
      ph: 2,
    },
  },
  {
    key: "mmse",
    label: "MMSE",
    unit: "points",
    isPercentError: false,
    errMin: 0,
    errMax: 6,
    errStep: 0.1,
    pracMin: 0,
    pracMax: 6,
    pracStep: 0.1,
    defaults: {
      err: 1.2,
      age: 1,
      cdr: 1,
      sex: 1,
      val: 1,
      p1: 0.4,
      pc: 0.8,
      ph: 2,
    },
  },
  {
    key: "cdr",
    label: "CDR-SB",
    unit: "points",
    isPercentError: false,
    errMin: 0,
    errMax: 4,
    errStep: 0.1,
    pracMin: 0,
    pracMax: 4,
    pracStep: 0.1,
    defaults: {
      err: 0.5,
      age: 1,
      cdr: 1,
      sex: 1,
      val: 1,
      p1: 0,
      pc: 0,
      ph: 2,
    },
  },
  {
    key: "wba",
    label: "Whole brain",
    unit: "mL",
    isPercentError: false,
    errMin: 0,
    errMax: 60,
    errStep: 1,
    pracMin: 0,
    pracMax: 60,
    pracStep: 1,
    defaults: {
      err: 5,
      age: 1,
      cdr: 1,
      sex: 1,
      val: 1,
      p1: 0,
      pc: 0,
      ph: 3,
    },
  },
  {
    key: "tiv",
    label: "Total intracranial volume",
    unit: "mL",
    isPercentError: false,
    errMin: 0,
    errMax: 80,
    errStep: 1,
    pracMin: 0,
    pracMax: 80,
    pracStep: 1,
    defaults: {
      err: 8,
      age: 1,
      cdr: 1,
      sex: 1,
      val: 1,
      p1: 0,
      pc: 0,
      ph: 3,
    },
  },
  {
    key: "hip",
    label: "Hippocampus",
    unit: "mL",
    isPercentError: false,
    errMin: 0,
    errMax: 1.5,
    errStep: 0.01,
    pracMin: 0,
    pracMax: 1.5,
    pracStep: 0.01,
    defaults: {
      err: 0.15,
      age: 1,
      cdr: 1,
      sex: 1,
      val: 1,
      p1: 0,
      pc: 0,
      ph: 3,
    },
  },
  {
    key: "ctx",
    label: "Cortex",
    unit: "mm",
    isPercentError: false,
    errMin: 0,
    errMax: 0.3,
    errStep: 0.005,
    pracMin: 0,
    pracMax: 0.3,
    pracStep: 0.005,
    defaults: {
      err: 0.02,
      age: 1,
      cdr: 1,
      sex: 1,
      val: 1,
      p1: 0,
      pc: 0,
      ph: 3,
    },
  },
  {
    key: "wmh",
    label: "WMH",
    unit: "mL",
    isPercentError: false,
    errMin: 0,
    errMax: 10,
    errStep: 0.1,
    pracMin: 0,
    pracMax: 10,
    pracStep: 0.1,
    defaults: {
      err: 0.5,
      age: 1,
      cdr: 1,
      sex: 1,
      val: 1,
      p1: 0,
      pc: 0,
      ph: 3,
    },
  },
  {
    key: "amy",
    label: "Amyloid PET",
    unit: "CL",
    isPercentError: false,
    errMin: 0,
    errMax: 40,
    errStep: 0.5,
    pracMin: 0,
    pracMax: 40,
    pracStep: 0.5,
    defaults: {
      err: 4,
      age: 1,
      cdr: 1,
      sex: 1,
      val: 1,
      p1: 0,
      pc: 0,
      ph: 3,
    },
  },
  {
    key: "ptau",
    label: "Plasma pTau217",
    unit: "pg/mL",
    isPercentError: true,
    errMin: 0,
    errMax: 60,
    errStep: 1,
    pracMin: 0,
    pracMax: 0.5,
    pracStep: 0.005,
    defaults: {
      err: 15,
      age: 1,
      cdr: 1,
      sex: 1,
      val: 1,
      p1: 0,
      pc: 0,
      ph: 3,
    },
  },
  {
    key: "tau",
    label: "Tau PET",
    unit: "SUVR",
    isPercentError: false,
    errMin: 0,
    errMax: 0.4,
    errStep: 0.005,
    pracMin: 0,
    pracMax: 0.4,
    pracStep: 0.005,
    defaults: {
      err: 0.03,
      age: 1,
      cdr: 1,
      sex: 1,
      val: 1,
      p1: 0,
      pc: 0,
      ph: 3,
    },
  },
];

export const MEASUREMENT_SPEC_MAP: ReadonlyMap<string, MeasurePhenotypeSpec> = new Map(
  MEASUREMENT_PHENOTYPE_SPECS.map((spec) => [spec.key, spec]),
);

export type MeasureRuleField = keyof MeasureRuleConfig;

export interface MeasurementFieldMeta {
  readonly field: MeasureRuleField;
  readonly label: string;
  readonly description: string;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly probability?: boolean;
}

export const MEASUREMENT_FIELD_META: readonly MeasurementFieldMeta[] = [
  {
    field: "err",
    label: "Measurement error SD",
    description:
      "One-measurement error SD at age 70 in men with CDR-SB 0 (percentage of true value for pTau217).",
  },
  {
    field: "age",
    label: "Error multiplier per decade of age",
    description: "Error multiplier applied per decade above age 70 (inverse below 70).",
    min: 0.5,
    max: 2,
    step: 0.01,
  },
  {
    field: "cdr",
    label: "Error multiplier per CDR-SB point",
    description: "Error multiplier applied per point of CDR Sum of Boxes.",
    min: 0.8,
    max: 1.5,
    step: 0.01,
  },
  {
    field: "sex",
    label: "Error multiplier in women",
    description: "Measurement error multiplier in women relative to men.",
    min: 0.5,
    max: 2,
    step: 0.01,
  },
  {
    field: "val",
    label: "Validity r",
    description:
      "Construct validity correlation between error-free indicator score and latent target phenotype.",
    min: 0,
    max: 1,
    step: 0.01,
    probability: true,
  },
  {
    field: "p1",
    label: "Practice gain, 1st retest",
    description:
      "Expected practice gain at the second administration over the first for brief test intervals.",
  },
  {
    field: "pc",
    label: "Practice ceiling",
    description: "Asymptotic saturating practice gain across repeated closely spaced tests.",
  },
  {
    field: "ph",
    label: "Practice half-life",
    description: "Half-life in years over which accumulated practice gain decays between tests.",
    min: 0.1,
    max: 20,
    step: 0.1,
  },
];

/**
 * Returns the exact min/max/step bounds for a measurement parameter on a given phenotype.
 */
export function getMeasurementBounds(
  phenotype: PhenotypeId,
  field: MeasureRuleField,
): { readonly min: number; readonly max: number; readonly step: number } {
  const spec = MEASUREMENT_SPEC_MAP.get(phenotype);
  if (!spec) {
    throw new RangeError(`Unknown phenotype id: ${phenotype}`);
  }
  if (field === "err") {
    return { min: spec.errMin, max: spec.errMax, step: spec.errStep };
  }
  if (field === "p1" || field === "pc") {
    return { min: spec.pracMin, max: spec.pracMax, step: spec.pracStep };
  }
  const meta = MEASUREMENT_FIELD_META.find((item) => item.field === field);
  if (!meta || meta.min === undefined || meta.max === undefined || meta.step === undefined) {
    throw new RangeError(`Missing static bounds for measurement field: ${field}`);
  }
  return { min: meta.min, max: meta.max, step: meta.step };
}

/**
 * Flattened descriptor table for all per-phenotype measurement parameters (15 × 8 = 120 params).
 */
export const MEASUREMENT_PARAM_DEFS: readonly ParamDef<number>[] =
  MEASUREMENT_PHENOTYPE_SPECS.flatMap((spec) =>
    MEASUREMENT_FIELD_META.map((fieldMeta) => {
      const bounds = getMeasurementBounds(spec.key, fieldMeta.field);
      const unit =
        fieldMeta.field === "err"
          ? spec.isPercentError
            ? "%"
            : spec.unit
          : fieldMeta.field === "p1" || fieldMeta.field === "pc"
            ? spec.unit
            : fieldMeta.field === "ph"
              ? "y"
              : fieldMeta.field === "val"
                ? "r"
                : "×";
      const def: ParamDef<number> = {
        key: `${spec.key}.${fieldMeta.field}`,
        label: `${spec.label}: ${fieldMeta.label}`,
        type: "number",
        group: "measure",
        default: spec.defaults[fieldMeta.field],
        min: bounds.min,
        max: bounds.max,
        step: bounds.step,
        unit,
        description: fieldMeta.description,
      };
      if (fieldMeta.probability) {
        def.probability = true;
      }
      return def;
    }),
  );

/**
 * Descriptor table for visit missingness and longitudinal dropout parameters (`mx`).
 */
export const DROPOUT_PARAM_DEFS: readonly ParamDef<number | boolean>[] = [
  {
    key: "miss",
    label: "Missed visit rate at 70",
    type: "number",
    group: "dropout",
    default: 0,
    min: 0,
    max: 60,
    step: 1,
    unit: "%",
    description:
      "Baseline per-visit miss probability (%) at age 70 for average SES and no decline.",
  },
  {
    key: "missAge",
    label: "Miss OR per decade of age",
    type: "number",
    group: "dropout",
    default: 1.3,
    min: 1,
    max: 4,
    step: 0.05,
    unit: "×",
    description: "Multiplier on missed-visit odds per decade above age 70.",
  },
  {
    key: "missSes",
    label: "Miss OR per SD lower SES",
    type: "number",
    group: "dropout",
    default: 1.2,
    min: 1,
    max: 4,
    step: 0.05,
    unit: "×",
    description: "Multiplier on missed-visit odds per SD lower SES.",
  },
  {
    key: "missDec",
    label: "Miss OR per SD of decline",
    type: "number",
    group: "dropout",
    default: 1.5,
    min: 1,
    max: 6,
    step: 0.05,
    unit: "×",
    description: "Multiplier on missed-visit odds per SD cognitive decline since baseline.",
  },
  {
    key: "missDem",
    label: "Miss OR in dementia",
    type: "number",
    group: "dropout",
    default: 2,
    min: 1,
    max: 10,
    step: 0.1,
    unit: "×",
    description: "Multiplier on missed-visit odds once dementia begins.",
  },
  {
    key: "drop",
    label: "Annual dropout rate at 70",
    type: "number",
    group: "dropout",
    default: 0,
    min: 0,
    max: 60,
    step: 1,
    unit: "%/y",
    description: "Annual study attrition rate (%) at age 70.",
  },
  {
    key: "dropAge",
    label: "Dropout OR per decade of age",
    type: "number",
    group: "dropout",
    default: 1.5,
    min: 1,
    max: 4,
    step: 0.05,
    unit: "×",
    description: "Multiplier on annual dropout rate per decade above age 70.",
  },
  {
    key: "dropSes",
    label: "Dropout OR per SD lower SES",
    type: "number",
    group: "dropout",
    default: 1.3,
    min: 1,
    max: 4,
    step: 0.05,
    unit: "×",
    description: "Multiplier on annual dropout rate per SD lower SES.",
  },
  {
    key: "dropDec",
    label: "Dropout OR per SD of decline",
    type: "number",
    group: "dropout",
    default: 2,
    min: 1,
    max: 6,
    step: 0.05,
    unit: "×",
    description: "Multiplier on annual dropout rate per SD cognitive decline since baseline.",
  },
  {
    key: "dropDem",
    label: "Dropout OR in dementia",
    type: "number",
    group: "dropout",
    default: 3,
    min: 1,
    max: 10,
    step: 0.1,
    unit: "×",
    description: "Multiplier on annual dropout rate once dementia begins.",
  },
  {
    key: "fu",
    label: "Apply miss/dropout in Follow-up",
    type: "boolean",
    group: "dropout",
    default: true,
    description:
      "Applies configured missingness and attrition during longitudinal Follow-up analysis.",
  },
  {
    key: "iv",
    label: "Apply miss/dropout in Intervention",
    type: "boolean",
    group: "dropout",
    default: true,
    description: "Applies configured missingness and attrition during Intervention trials.",
  },
];

export const DEFAULT_ENROLLMENT_CONFIG: EnrollmentConfig = {
  rec: "pop",
  dem: 100,
  q: 100,
  ses: 100,
  vasc: 100,
  old: 100,
  men: 100,
};
export const DEFAULT_ANALYSIS_CONFIG: AnalysisConfig = {
  color: "bio",
  sep: false,
  subj: null,
  meas: true,
  lmeas: true,
  lprac: true,
  mode: "split",
  y: "mem",
  x: "hip",
  fit: true,
  adjAge: true,
  adjSex: true,
  adjTiv: true,
  adjE4: false,
  truth: true,
  gA: null,
  gB: null,
  ly: "mem",
  yrs: 6,
  step: 24,
  lview: "traj",
  ltime: "age",
  lx: "age",
  lmean: true,
  lfit: true,
  lAdjAge: false,
  lAdjSex: false,
  lAdjTiv: false,
  lAdjE4: false,
  ltruth: true,
};
export const DEFAULT_INTERVENTION_CONFIG: InterventionConfig = {
  kind: "aging",
  x: 30,
  share: 50,
  seed: 1,
  y: "mem",
  yrs: 6,
  step: 12,
  view: "traj",
  meas: false,
  prac: false,
  cf: true,
};

export interface SelectionControlSpec {
  readonly k?: string;
  readonly k2?: string;
  readonly type: string;
  readonly label?: string;
  readonly label2?: string;
  readonly unit?: string;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly description?: string;
  readonly options?: readonly (string | number)[];
  readonly optionLabels?: Readonly<Record<string, string>>;
}

export interface SelectionStrategySchema {
  readonly id: SelectionStrategyId;
  readonly label: string;
  readonly description: string;
  readonly defaults: Record<string, SelectionCriteriaValue>;
  readonly controls: readonly SelectionControlSpec[];
}

export const SELECTION_STRATEGY_SCHEMAS: readonly SelectionStrategySchema[] = [
  {
    id: "random",
    label: "Random sample",
    description:
      "Unbiased random sample from the enrolled pool with optional age and % women quotas.",
    defaults: {
      lo: null,
      hi: null,
      n: 400,
      women: 55,
    },
    controls: [],
  },
  {
    id: "nondem",
    label: "Non-demented (Cognitively unimpaired / MCI)",
    description:
      "Excludes dementia via MMSE cutoff, CDR-SB cutoff, or clinical stage, with optional biomarker-negative filter.",
    defaults: {
      lo: 18,
      hi: 100,
      n: 400,
      women: 55,
      by: "mmse",
      mmse: 24,
      cdr: 2.5,
      stg: "cumci",
      bneg: false,
      bAmy: 12,
      bTau: 1.25,
    },
    controls: [
      {
        k: "by",
        type: "select",
        label: "Exclusion rule",
        options: ["mmse", "cdr", "stage"],
        optionLabels: {
          mmse: "MMSE >= cutoff",
          cdr: "CDR-SB <= cutoff",
          stage: "Clinical stage",
        },
      },
      {
        k: "mmse",
        type: "number",
        label: "Minimum MMSE",
        min: 0,
        max: 30,
        step: 1,
        unit: "pts",
      },
      {
        k: "cdr",
        type: "number",
        label: "Maximum CDR-SB",
        min: 0,
        max: 18,
        step: 0.5,
        unit: "pts",
      },
      {
        k: "stg",
        type: "select",
        label: "Allowed stage",
        options: ["cumci", "cu"],
        optionLabels: {
          cumci: "CU + MCI (non-demented)",
          cu: "Cognitively unimpaired only",
        },
      },
      {
        k: "bneg",
        type: "check",
        label: "Require biomarker negative (A- T-)",
      },
      {
        k: "bAmy",
        type: "number",
        label: "Max Amyloid PET",
        min: 5,
        max: 60,
        step: 1,
        unit: "CL",
      },
      {
        k: "bTau",
        type: "number",
        label: "Max Tau PET",
        min: 1.1,
        max: 2.5,
        step: 0.05,
        unit: "SUVR",
      },
    ],
  },
  {
    id: "peers",
    label: "Top peers (Upper cognitive percentile)",
    description:
      "Selects non-demented individuals scoring in the top percentile of memory among age peers.",
    defaults: {
      lo: 65,
      hi: 100,
      n: 200,
      women: 60,
      top: 10,
    },
    controls: [
      {
        k: "top",
        type: "number",
        label: "Top percentile",
        min: 1,
        max: 50,
        step: 1,
        unit: "%",
      },
    ],
  },
  {
    id: "super",
    label: "SuperAgers (Northwestern rule)",
    description:
      "Adults 80+ without dementia whose episodic memory meets or exceeds younger adults (56–66y).",
    defaults: {
      lo: 80,
      hi: 100,
      n: 200,
      women: 60,
      thr: 0,
    },
    controls: [
      {
        k: "thr",
        type: "number",
        label: "Memory threshold vs. 56–66y",
        min: -1,
        max: 2,
        step: 0.1,
        unit: "SD",
      },
    ],
  },
  {
    id: "maint",
    label: "Maintainers (Josefsson rule)",
    description:
      "Adults preserving memory across repeated longitudinal testing relative to cohort expectations.",
    defaults: {
      lo: 75,
      hi: 100,
      n: 400,
      women: 60,
      sd: 1,
    },
    controls: [
      {
        k: "sd",
        type: "number",
        label: "Maintainer threshold",
        min: 0,
        max: 3,
        step: 0.1,
        unit: "SD",
      },
    ],
  },
  {
    id: "resil",
    label: "Resilient (High pathology, intact cognition)",
    description: "Non-demented adults maintaining cognition despite elevated amyloid pathology.",
    defaults: {
      lo: 75,
      hi: 100,
      n: 400,
      women: 55,
      cut: 1,
      apos: true,
    },
    controls: [
      {
        k: "cut",
        type: "number",
        label: "Cognitive threshold",
        min: 0,
        max: 3,
        step: 0.1,
        unit: "SD",
      },
      {
        k: "apos",
        type: "check",
        label: "Require amyloid positive (A+)",
      },
    ],
  },
  {
    id: "resist",
    label: "Resistant (Low pathology in old age)",
    description: "Older adults remaining below amyloid (and optionally tau) positivity thresholds.",
    defaults: {
      lo: 75,
      hi: 100,
      n: 400,
      women: 60,
      amy: 20,
      tauneg: false,
    },
    controls: [
      {
        k: "amy",
        type: "number",
        label: "Max Amyloid PET",
        min: 5,
        max: 60,
        step: 1,
        unit: "CL",
      },
      {
        k: "tauneg",
        type: "check",
        label: "Require tau negative (T-)",
      },
    ],
  },
  {
    id: "escape",
    label: "APOE ε4 Escapers",
    description: "Non-demented APOE ε4 carriers surviving into older age without dementia.",
    defaults: {
      lo: 75,
      hi: 100,
      n: 400,
      women: 60,
      geno: "e4e4",
    },
    controls: [
      {
        k: "geno",
        type: "select",
        label: "APOE genotype",
        options: ["e4e4", "e4"],
        optionLabels: {
          e4e4: "ε4/ε4 homozygotes",
          e4: "Any ε4 carrier",
        },
      },
    ],
  },
  {
    id: "a4",
    label: "A4-like Preclinical AD Trial",
    description:
      "Cognitively unimpaired (CDR=0) amyloid-positive older adults modeled on the A4 Study.",
    defaults: {
      lo: 65,
      hi: 85,
      n: 400,
      women: 60,
      amy: 20,
      cdr: 0,
      e4: "any",
    },
    controls: [
      {
        k: "amy",
        type: "number",
        label: "Min Amyloid PET",
        min: 5,
        max: 100,
        step: 1,
        unit: "CL",
      },
      {
        k: "cdr",
        type: "number",
        label: "Max CDR-SB",
        min: 0,
        max: 18,
        step: 0.5,
        unit: "pts",
      },
      {
        k: "e4",
        type: "select",
        label: "APOE ε4 status",
        options: ["any", "yes", "no"],
        optionLabels: {
          any: "Any genotype",
          yes: "ε4 carriers only",
          no: "Non-carriers only",
        },
      },
    ],
  },
  {
    id: "taupos",
    label: "Tau-Positive Preclinical Cohort",
    description:
      "Cognitively unimpaired or early individuals exceeding a temporal tau PET SUVR threshold.",
    defaults: {
      lo: 75,
      hi: 100,
      n: 400,
      women: 60,
      tau: 1.3,
      cdr: 0,
      e4: "any",
    },
    controls: [
      {
        k: "tau",
        type: "number",
        label: "Min Tau PET",
        min: 1,
        max: 2.5,
        step: 0.05,
        unit: "SUVR",
      },
      {
        k: "cdr",
        type: "number",
        label: "Max CDR-SB",
        min: 0,
        max: 18,
        step: 0.5,
        unit: "pts",
      },
      {
        k: "e4",
        type: "select",
        label: "APOE ε4 status",
        options: ["any", "yes", "no"],
        optionLabels: {
          any: "Any genotype",
          yes: "ε4 carriers only",
          no: "Non-carriers only",
        },
      },
    ],
  },
  {
    id: "mci",
    label: "MCI Cohort",
    description:
      "Mild cognitive impairment defined by CDR-SB/MMSE bands or clinical stage, with optional A+ filter.",
    defaults: {
      lo: 75,
      hi: 100,
      n: 400,
      women: 55,
      def: "bands",
      cdrLo: 0.5,
      cdrHi: 2.5,
      mmLo: 24,
      mmHi: 30,
      bpos: false,
      bAmy: 20,
      e4: "any",
    },
    controls: [
      {
        k: "def",
        type: "select",
        label: "MCI definition",
        options: ["bands", "stage"],
        optionLabels: {
          bands: "CDR-SB & MMSE bands",
          stage: "Clinical MCI stage",
        },
      },
      {
        k: "cdrLo",
        k2: "cdrHi",
        type: "range",
        label: "CDR-SB min",
        label2: "CDR-SB max",
        min: 0,
        max: 18,
        step: 0.5,
        unit: "pts",
      },
      {
        k: "mmLo",
        k2: "mmHi",
        type: "range",
        label: "MMSE min",
        label2: "MMSE max",
        min: 0,
        max: 30,
        step: 1,
        unit: "pts",
      },
      {
        k: "bpos",
        type: "check",
        label: "Require amyloid positive (A+)",
      },
      {
        k: "bAmy",
        type: "number",
        label: "Min Amyloid PET",
        min: 5,
        max: 100,
        step: 1,
        unit: "CL",
      },
      {
        k: "e4",
        type: "select",
        label: "APOE ε4 status",
        options: ["any", "yes", "no"],
        optionLabels: {
          any: "Any genotype",
          yes: "ε4 carriers only",
          no: "Non-carriers only",
        },
      },
    ],
  },
  {
    id: "dementia",
    label: "Dementia Cohort",
    description:
      "Individuals meeting dementia criteria, optionally filtered by CDR Global severity.",
    defaults: {
      lo: 75,
      hi: 100,
      n: 400,
      women: 55,
      cdrg: "any",
    },
    controls: [
      {
        k: "cdrg",
        type: "select",
        label: "CDR Global severity",
        options: ["any", "0.5", "1", "2", "3", "0.5-1", "2-3"],
        optionLabels: {
          any: "Any CDR Global",
          "0.5": "CDR 0.5",
          "1": "CDR 1 (Mild)",
          "2": "CDR 2 (Moderate)",
          "3": "CDR 3 (Severe)",
          "0.5-1": "CDR 0.5–1",
          "2-3": "CDR 2–3",
        },
      },
    ],
  },
];

const RECRUITMENT_SETTINGS: readonly RecruitmentSetting[] = ["pop", "clinic", "vol"];
const ENROLLMENT_GROUP_KEYS = ["dem", "q", "ses", "vasc", "old", "men"] as const;
export const SELECTION_Y_OPTIONS: readonly LongitudinalVarId[] = [
  "mem",
  "sem",
  "spd",
  "exe",
  "mmse",
  "cdr",
  "amy",
  "tau",
  "ptau",
  "hip",
  "wba",
  "wmh",
];
export const FOLLOWUP_YEARS = [1, 2, 4, 6, 8, 10, 15, 20] as const;
export const FOLLOWUP_STEPS = [1, 6, 12, 24] as const;
const ANALYSIS_COLORS = ["none", "sex", "e4", "bio", "dem", "age", "ses", "mem"] as const;
const ANALYSIS_MODES = ["age", "split", "xy"] as const;
const ANALYSIS_VIEWS = ["traj", "chg"] as const;
const ANALYSIS_TIMES = ["age", "years"] as const;
export const INTERVENTION_SHARES = [33, 50, 67] as const;
export const INTERVENTION_RANGES: Record<
  InterventionConfig["kind"],
  { readonly d: number; readonly max: number }
> = {
  aging: { d: 30, max: 100 },
  ad: { d: 30, max: 100 },
  amy: { d: 50, max: 100 },
  tau: { d: 50, max: 100 },
  cv: { d: 50, max: 100 },
  sleep: { d: 1, max: 3 },
  eng: { d: 1, max: 3 },
};

const DEFAULT_WORLD_PARAMS_TEMPLATE: WorldParams = (() => {
  const raw: Record<string, number | boolean> = {};
  for (const def of WORLD_PARAM_DEFS) {
    raw[def.key] = def.default as number | boolean;
  }
  return { ...raw } as unknown as WorldParams;
})();

/** Create a fresh copy of the default world simulation parameters with V8 fast properties. */
export function createDefaultWorldParams(): WorldParams {
  return { ...DEFAULT_WORLD_PARAMS_TEMPLATE };
}

/** Create a fresh copy of the 10 sex-specific cohort curves (1926–2026). */
export function createDefaultCohortCurves(): CohortCurves {
  const out: Record<string, { w: number[]; m: number[] }> = {};
  for (const def of COHORT_CURVE_DEFS) {
    out[def.key] = { w: [...def.defaultW], m: [...def.defaultM] };
  }
  return out as unknown as CohortCurves;
}

/** Create a fresh copy of the default v104 mortality benchmark and hazard table. */
export function createDefaultMortalityTable(): MortalityTable {
  return structuredClone(DEFAULT_MORTALITY_TABLE);
}

/** Create a complete default v104 `WorldConfig`. */
export function createDefaultWorldConfig(): WorldConfig {
  return {
    p: createDefaultWorldParams(),
    cohort: createDefaultCohortCurves(),
    mortality: createDefaultMortalityTable(),
  };
}

/** Create default per-phenotype measurement configuration (`ms`). */
export function createDefaultMeasurementConfig(): MeasurementConfig {
  const out: Record<string, MeasureRuleConfig> = {};
  for (const spec of MEASUREMENT_PHENOTYPE_SPECS) {
    out[spec.key] = { ...spec.defaults };
  }
  return out as unknown as MeasurementConfig;
}

/** Create default missingness and dropout configuration (`mx`). */
export function createDefaultDropoutConfig(): DropoutConfig {
  const out: Record<string, number | boolean> = {};
  for (const def of DROPOUT_PARAM_DEFS) {
    out[def.key] = def.default;
  }
  return out as unknown as DropoutConfig;
}

/** Create default Selection configuration for all 12 built-in sampling strategies. */
export function createDefaultSelectionConfig(): SelectionConfig {
  const q: Record<string, Record<string, SelectionCriteriaValue>> = {};
  for (const strat of SELECTION_STRATEGY_SCHEMAS) {
    q[strat.id] = { ...strat.defaults };
  }
  return {
    strat: "random",
    seed: 1,
    y: null,
    q,
    meas: false,
  };
}

/** Create a complete default v104 `SettingsDocument` (schema version 19). */
export function createDefaultSettings(): SettingsDocument {
  const defaults: WorldParams = createDefaultWorldParams();
  return {
    app: SETTINGS_APP_NAME,
    kind: "settings",
    v: SETTINGS_SCHEMA_VERSION,
    about: `World ${defaults.seed}, ${defaults.N.toLocaleString("en-US")} lives; selection: Random; on screen: World`,
    world: createDefaultWorldConfig(),
    enroll: { ...DEFAULT_ENROLLMENT_CONFIG },
    select: createDefaultSelectionConfig(),
    measure: {
      ms: createDefaultMeasurementConfig(),
      msVar: "mem",
      mx: createDefaultDropoutConfig(),
    },
    analysis: { ...DEFAULT_ANALYSIS_CONFIG },
    interv: { ...DEFAULT_INTERVENTION_CONFIG },
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function pushIssue(
  issues: ValidationIssue[],
  path: string,
  code: string,
  message: string,
  severity: ValidationIssue["severity"] = "error",
): void {
  issues.push({ path, code, message, severity });
}

function checkUnknownKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  prefix: string,
  issues: ValidationIssue[],
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      pushIssue(issues, `${prefix}.${key}`, "UNKNOWN_KEY", `Unknown parameter key "${key}".`);
    }
  }
}

export function validateParamDefValue(
  value: unknown,
  def: ParamDef,
  path: string,
  issues: ValidationIssue[],
): void {
  if (value === undefined) {
    pushIssue(issues, path, "MISSING_KEY", `Missing required parameter "${def.key}".`);
    return;
  }
  if (def.type === "boolean") {
    if (typeof value !== "boolean") {
      pushIssue(issues, path, "INVALID_TYPE", `Expected boolean for "${def.key}".`);
    }
    return;
  }
  if (def.type === "select" && typeof def.default === "string") {
    if (typeof value !== "string") {
      pushIssue(issues, path, "INVALID_TYPE", `Expected string option for "${def.key}".`);
      return;
    }
    if (def.options && !def.options.some((opt) => opt.value === value)) {
      pushIssue(
        issues,
        path,
        "INVALID_OPTION",
        `Parameter "${def.key}" must be one of [${def.options.map((o) => o.value).join(", ")}], got "${value}".`,
      );
    }
    return;
  }
  if (!isFiniteNumber(value)) {
    pushIssue(issues, path, "INVALID_TYPE", `Expected finite number for "${def.key}".`);
    return;
  }
  if (def.integer && !Number.isInteger(value)) {
    pushIssue(
      issues,
      path,
      "NOT_INTEGER",
      `Parameter "${def.key}" must be an integer, got ${value}.`,
    );
  }
  if (def.probability && (value < 0 || value > 1)) {
    pushIssue(
      issues,
      path,
      "INVALID_PROBABILITY",
      `Probability "${def.key}" must be within [0, 1], got ${value}.`,
    );
  }
  if (def.type === "select" && def.options) {
    if (!def.options.some((opt) => opt.value === value)) {
      pushIssue(
        issues,
        path,
        "INVALID_OPTION",
        `Parameter "${def.key}" must be one of [${def.options.map((o) => o.value).join(", ")}], got ${value}.`,
      );
      return;
    }
  }
  if (def.min !== undefined && value < def.min) {
    pushIssue(
      issues,
      path,
      "OUT_OF_RANGE",
      `Parameter "${def.key}" must be >= ${def.min}, got ${value}.`,
    );
  } else if (def.max !== undefined && value > def.max) {
    pushIssue(
      issues,
      path,
      "OUT_OF_RANGE",
      `Parameter "${def.key}" must be <= ${def.max}, got ${value}.`,
    );
  }
}

function validateCohortCurveArray(
  arr: unknown,
  curveDef: CohortCurveDef,
  path: string,
  issues: ValidationIssue[],
): void {
  if (!Array.isArray(arr)) {
    pushIssue(issues, path, "INVALID_TYPE", `Expected numeric array for ${path}.`);
    return;
  }
  if (arr.length !== COHORT_YEARS.length) {
    pushIssue(
      issues,
      path,
      "INVALID_COHORT_LENGTH",
      `Expected ${COHORT_YEARS.length} cohort knots for ${path}, got ${arr.length}.`,
    );
    return;
  }
  for (let i = 0; i < arr.length; i++) {
    const val = arr[i];
    if (!isFiniteNumber(val)) {
      pushIssue(
        issues,
        `${path}[${i}]`,
        "INVALID_TYPE",
        `Expected finite cohort value at knot ${i}.`,
      );
    } else if (val < 0 || val > curveDef.max) {
      pushIssue(
        issues,
        `${path}[${i}]`,
        "OUT_OF_RANGE",
        `Cohort knot ${COHORT_YEARS[i]} for ${curveDef.key} must be in [0, ${curveDef.max}], got ${val}.`,
      );
    }
  }
}

function validateCohortObject(cohort: unknown, issues: ValidationIssue[]): void {
  if (!isPlainObject(cohort)) {
    pushIssue(
      issues,
      "cohort",
      "INVALID_TYPE",
      "Expected cohort object mapping curve keys to { w, m }.",
    );
    return;
  }
  checkUnknownKeys(cohort, new Set(COHORT_CURVE_DEFS.map((c) => c.key)), "cohort", issues);
  for (const def of COHORT_CURVE_DEFS) {
    const entry = cohort[def.key];
    if (!isPlainObject(entry)) {
      pushIssue(
        issues,
        `cohort.${def.key}`,
        entry === undefined ? "MISSING_KEY" : "INVALID_TYPE",
        `Expected { w, m } arrays for cohort.${def.key}.`,
      );
      continue;
    }
    checkUnknownKeys(entry, new Set(["w", "m"]), `cohort.${def.key}`, issues);
    validateCohortCurveArray(entry.w, def, `cohort.${def.key}.w`, issues);
    validateCohortCurveArray(entry.m, def, `cohort.${def.key}.m`, issues);
  }
}

function validateMortalityObject(mortality: unknown, issues: ValidationIssue[]): void {
  if (!isPlainObject(mortality)) {
    pushIssue(issues, "mortality", "INVALID_TYPE", "Expected mortality object.");
    return;
  }
  const allowedTop = new Set([
    "childhoodByBirthYear",
    "adultGompertz",
    "cdrStageHazardMultipliers",
    "rareVariantAddedMortality",
    "ssa2023PeriodBenchmark",
  ]);
  checkUnknownKeys(mortality, allowedTop, "mortality", issues);

  const ch = mortality.childhoodByBirthYear;
  if (!isPlainObject(ch)) {
    pushIssue(
      issues,
      "mortality.childhoodByBirthYear",
      "INVALID_TYPE",
      "Missing childhoodByBirthYear table.",
    );
  } else {
    for (const sexKey of ["w", "m"] as const) {
      const arr = ch[sexKey];
      if (!Array.isArray(arr) || arr.length !== COHORT_YEARS.length) {
        pushIssue(
          issues,
          `mortality.childhoodByBirthYear.${sexKey}`,
          "INVALID_COHORT_LENGTH",
          `Expected ${COHORT_YEARS.length} SSA childhood mortality knots.`,
        );
      } else {
        for (let i = 0; i < arr.length; i++) {
          if (!isFiniteNumber(arr[i]) || arr[i] < 0 || arr[i] > 100) {
            pushIssue(
              issues,
              `mortality.childhoodByBirthYear.${sexKey}[${i}]`,
              "OUT_OF_RANGE",
              "Childhood mortality percentage must be in [0, 100].",
            );
          }
        }
      }
    }
  }

  const gomp = mortality.adultGompertz;
  if (!isPlainObject(gomp)) {
    pushIssue(
      issues,
      "mortality.adultGompertz",
      "INVALID_TYPE",
      "Missing adultGompertz specification.",
    );
  } else {
    if (!isFiniteNumber(gomp.doublingYears) || gomp.doublingYears <= 0) {
      pushIssue(
        issues,
        "mortality.adultGompertz.doublingYears",
        "OUT_OF_RANGE",
        "doublingYears must be > 0.",
      );
    }
    if (!isFiniteNumber(gomp.backgroundHazard) || gomp.backgroundHazard < 0) {
      pushIssue(
        issues,
        "mortality.adultGompertz.backgroundHazard",
        "OUT_OF_RANGE",
        "backgroundHazard must be >= 0.",
      );
    }
  }

  const cdrMults = mortality.cdrStageHazardMultipliers;
  if (!isPlainObject(cdrMults)) {
    pushIssue(
      issues,
      "mortality.cdrStageHazardMultipliers",
      "INVALID_TYPE",
      "Missing cdrStageHazardMultipliers.",
    );
  } else {
    for (const k of ["cdr0_5", "cdr1", "cdr2", "cdr3"] as const) {
      const v = cdrMults[k];
      if (!isFiniteNumber(v) || v <= 0) {
        pushIssue(
          issues,
          `mortality.cdrStageHazardMultipliers.${k}`,
          "OUT_OF_RANGE",
          `${k} hazard multiplier must be > 0.`,
        );
      }
    }
  }

  if (
    !isFiniteNumber(mortality.rareVariantAddedMortality) ||
    mortality.rareVariantAddedMortality < 0
  ) {
    pushIssue(
      issues,
      "mortality.rareVariantAddedMortality",
      "OUT_OF_RANGE",
      "rareVariantAddedMortality must be >= 0.",
    );
  }

  const ssa = mortality.ssa2023PeriodBenchmark;
  if (!isPlainObject(ssa)) {
    pushIssue(
      issues,
      "mortality.ssa2023PeriodBenchmark",
      "INVALID_TYPE",
      "Missing ssa2023PeriodBenchmark.",
    );
  } else {
    for (const k of [
      "referenceYear",
      "anchorAge",
      "medianAgeAtDeathAll",
      "medianAgeAtDeathFemale",
      "medianAgeAtDeathMale",
    ] as const) {
      if (!isFiniteNumber(ssa[k])) {
        pushIssue(
          issues,
          `mortality.ssa2023PeriodBenchmark.${k}`,
          "INVALID_TYPE",
          `Expected finite number for ssa2023PeriodBenchmark.${k}.`,
        );
      }
    }
    if (
      !Array.isArray(ssa.acceptedRange) ||
      ssa.acceptedRange.length !== 2 ||
      !isFiniteNumber(ssa.acceptedRange[0]) ||
      !isFiniteNumber(ssa.acceptedRange[1]) ||
      ssa.acceptedRange[0] > ssa.acceptedRange[1]
    ) {
      pushIssue(
        issues,
        "mortality.ssa2023PeriodBenchmark.acceptedRange",
        "OUT_OF_RANGE",
        "acceptedRange must be a valid [min, max] numeric tuple.",
      );
    }
  }
}

/**
 * Validate a `WorldConfig` object strictly, checking unknown keys, types, integer fields,
 * probabilities in `[0, 1]`, domain bounds, cross-parameter invariants, and cohort/mortality tables.
 */
export function validateWorldConfig(
  config: unknown,
  chainRegistry?: ChainRegistry<WorldParams>,
): ValidationResult {
  const issues: ValidationIssue[] = [];
  if (!isPlainObject(config)) {
    pushIssue(issues, "", "INVALID_TYPE", "WorldConfig must be an object.");
    return { valid: false, issues };
  }

  checkUnknownKeys(config, new Set(["p", "cohort", "mortality", "ext"]), "world", issues);

  if (!isPlainObject(config.p)) {
    pushIssue(issues, "p", "INVALID_TYPE", "world.p must be a parameter object.");
  } else {
    const pObj = config.p;
    checkUnknownKeys(pObj, new Set(WORLD_PARAM_DEFS.map((d) => d.key)), "p", issues);
    for (const def of WORLD_PARAM_DEFS) {
      validateParamDefValue(pObj[def.key], def, `p.${def.key}`, issues);
    }
    if (
      isFiniteNumber(pObj.birthMin) &&
      isFiniteNumber(pObj.birthMax) &&
      pObj.birthMin > pObj.birthMax
    ) {
      pushIssue(
        issues,
        "p.birthMin",
        "BIRTH_RANGE_INVALID",
        `birthMin (${pObj.birthMin}) cannot exceed birthMax (${pObj.birthMax}).`,
      );
    }
    if (pObj.ad === true && pObj.adx === true) {
      pushIssue(
        issues,
        "p.adx",
        "AD_CASCADES_MUTUALLY_EXCLUSIVE",
        "Basic AD cascade (ad) and expanded AD cascade (adx) cannot both be enabled simultaneously.",
      );
    }
    if (isFiniteNumber(pObj.e4Freq) && pObj.e4Freq + APOE_E2_FREQ > 1) {
      pushIssue(
        issues,
        "p.e4Freq",
        "APOE_FREQ_SUM_EXCEEDS_ONE",
        `e4Freq (${pObj.e4Freq}) + fixed e2Freq (${APOE_E2_FREQ}) cannot exceed 1.`,
      );
    }
  }

  validateCohortObject(config.cohort, issues);
  if (config.mortality !== undefined) {
    validateMortalityObject(config.mortality, issues);
  }

  if (config.ext !== undefined) {
    if (!isPlainObject(config.ext)) {
      pushIssue(issues, "ext", "INVALID_TYPE", "world.ext must be an object mapping chain IDs.");
    } else {
      for (const [chainId, rawExtParams] of Object.entries(config.ext)) {
        if (!isPlainObject(rawExtParams)) {
          pushIssue(
            issues,
            `ext.${chainId}`,
            "INVALID_TYPE",
            `world.ext.${chainId} must be a plain object.`,
          );
          continue;
        }
        if (chainRegistry) {
          const plugin = chainRegistry.get(chainId);
          if (!plugin) {
            pushIssue(
              issues,
              `ext.${chainId}`,
              "UNKNOWN_CHAIN",
              `Unknown custom causal chain "${chainId}" referenced in world.ext.`,
            );
            continue;
          }
          if (!plugin.isCustom) {
            pushIssue(
              issues,
              `ext.${chainId}`,
              "INVALID_EXT_TARGET",
              `Built-in causal chain "${chainId}" parameters must be placed in world.p, not world.ext.`,
            );
          }
        } else {
          pushIssue(
            issues,
            `ext.${chainId}`,
            "UNKNOWN_CHAIN",
            `Custom causal chain "${chainId}" referenced in world.ext without an active custom ChainRegistry.`,
          );
        }
      }
      if (chainRegistry && isPlainObject(config.p)) {
        for (const plugin of chainRegistry.list()) {
          if (plugin.isCustom) {
            issues.push(
              ...plugin.validate(
                config.p as unknown as WorldParams,
                config as unknown as WorldConfig,
              ),
            );
          }
        }
      }
    }
  }

  return { valid: issues.every((issue) => issue.severity !== "error"), issues };
}

/**
 * Validate measurement error/validity/practice configuration (`ms`) and optional dropout config (`mx`).
 */
export function validateMeasurementConfig(ms: unknown, mx?: unknown): ValidationResult {
  const issues: ValidationIssue[] = [];
  if (!isPlainObject(ms)) {
    pushIssue(issues, "ms", "INVALID_TYPE", "Expected measurement configuration object `ms`.");
    return { valid: false, issues };
  }
  checkUnknownKeys(ms, new Set(PHENOTYPE_IDS), "ms", issues);
  const allowedFields = new Set(MEASUREMENT_FIELD_META.map((m) => m.field));

  for (const spec of MEASUREMENT_PHENOTYPE_SPECS) {
    const rule = ms[spec.key];
    if (!isPlainObject(rule)) {
      pushIssue(
        issues,
        `ms.${spec.key}`,
        rule === undefined ? "MISSING_KEY" : "INVALID_TYPE",
        `Expected rule object for phenotype "${spec.key}".`,
      );
      continue;
    }
    checkUnknownKeys(rule, allowedFields, `ms.${spec.key}`, issues);
    for (const fieldMeta of MEASUREMENT_FIELD_META) {
      const path = `ms.${spec.key}.${fieldMeta.field}`;
      const val = rule[fieldMeta.field];
      if (!isFiniteNumber(val)) {
        pushIssue(
          issues,
          path,
          val === undefined ? "MISSING_KEY" : "INVALID_TYPE",
          `Expected finite number for ${path}.`,
        );
        continue;
      }
      if (fieldMeta.probability && (val < 0 || val > 1)) {
        pushIssue(
          issues,
          path,
          "INVALID_PROBABILITY",
          `Validity correlation ${path} must be in [0, 1], got ${val}.`,
        );
        continue;
      }
      const { min, max } = getMeasurementBounds(spec.key, fieldMeta.field);
      if (val < min || val > max) {
        pushIssue(issues, path, "OUT_OF_RANGE", `${path} must be in [${min}, ${max}], got ${val}.`);
      }
    }
  }

  if (mx !== undefined) {
    if (!isPlainObject(mx)) {
      pushIssue(issues, "mx", "INVALID_TYPE", "Expected dropout configuration object `mx`.");
    } else {
      checkUnknownKeys(mx, new Set(DROPOUT_PARAM_DEFS.map((d) => d.key)), "mx", issues);
      for (const def of DROPOUT_PARAM_DEFS) {
        validateParamDefValue(mx[def.key], def, `mx.${def.key}`, issues);
      }
    }
  }

  return { valid: issues.every((issue) => issue.severity !== "error"), issues };
}

/* ---------------- v104 Historical Settings Migration & Save/Load ---------------- */

const AG_OLD = {
  accel: 10,
  mem70: 0.0285,
  spd70: 0.035,
  exe70: 0.025,
  memLin: 0.003,
  spdLin: 0.004,
  exeLin: 0.003,
} as const;
const AG_V74 = {
  accel: 10,
  cogDbl: 6,
  linAge: 25,
  mem70: 0.0105,
  spd70: 0.0125,
  exe70: 0.009,
  memLin: 0.015,
  spdLin: 0.018,
  exeLin: 0.015,
} as const;
const AG_V82 = {
  linAge: 25,
  memLin: 0.015,
  spdLin: 0.018,
  exeLin: 0.015,
  cohortCog: 0.1,
  mem70: 0,
  spd70: 0,
  exe70: 0,
} as const;
const RF_V88 = { resFallAge: 78, resFallDbl: 5, cogDbl: 6, mem70: 0, spd70: 0, exe70: 0 } as const;
const LIN_V88 = { linAge: 60, spdLinAge: 25, memLin: 0.03, spdLin: 0.018, exeLin: 0.03 } as const;
const LR_V88 = { mem70: 0.0105, spd70: 0.0125, exe70: 0.009 } as const;
const LR_V89 = { mem70: 0.00735, spd70: 0.00875, exe70: 0.0063 } as const;
const CAL_V88: readonly Record<string, number>[] = [
  { aPos70: 27, amyDbl: 16 },
  { amyK: 0.15, amyNu: 0.05, amyMax: 100 },
  { lag: 7.5, nLag: 3, cLag: 2.5, tauK: 0.19 },
  { hipAge: 0.62, hipKnee: 58 },
  { wmhHR: 12, wmh85: 25 },
  { wmh50: 1.0, wmhAge: 1.5 },
  { wmhSpd: 0.04, wmhExe: 0.03 },
  { cvWB: 0.1 },
  { late85: 12 },
  { cdrMci: 0.6 },
  { mem70: 0.0105, spd70: 0.0125, exe70: 0.009 },
];
const COH_OLD_SMOKING = [
  25, 30, 34, 38, 42, 44, 45, 43, 42, 39, 37, 33, 29, 26, 25, 23, 21, 19, 15, 12, 10,
] as const;
const AD_OLD: readonly {
  readonly key: string;
  readonly vals: Record<string, number>;
  readonly keep: Record<string, number | boolean>;
}[] = [
  {
    key: "cogTY",
    vals: {
      lag: 8,
      amyK: 0.18,
      lagSD: 0.25,
      lagAge: 3,
      tauK: 0.4,
      tauKSD: 0.15,
      tauE4: 1.1,
      pAmyX: 8,
      tauHipp: 3,
      amyHipp: 0.25,
      tauMem: 2.5,
      amyMem: 0.3,
      tauSpd: 1,
      amySpd: 0.1,
      tauExe: 1.25,
      amyExe: 0.15,
      tauMot: 0.8,
    },
    keep: { amyNu: 1, pTauX: 1, cogTY: 0, lagPos: false, adOnsets: false },
  },
  {
    key: "nLag",
    vals: {
      lag: 7.5,
      amyK: 0.15,
      amyNu: 0.05,
      lagSD: 0.5,
      lagAge: 0,
      tauK: 0.19,
      tauKSD: 0.3,
      tauE4: 1.3,
      pAmyX: 3.3,
      pTauX: 2.6,
      cogTY: 16,
      tauHipp: 1.7,
      amyHipp: 0.5,
      tauMem: 4.5,
      amyMem: 0.08,
      tauSpd: 1.8,
      amySpd: 0.03,
      tauExe: 2.25,
      amyExe: 0.04,
      tauMot: 0.8,
    },
    keep: { adOnsets: false },
  },
  {
    key: "cogCap",
    vals: {
      lag: 7.5,
      amyK: 0.15,
      amyNu: 0.05,
      lagSD: 0.5,
      lagAge: 0,
      tauK: 0.19,
      tauKSD: 0.3,
      tauE4: 1.3,
      pAmyX: 3.3,
      pTauX: 2.6,
      nLag: 3,
      nLagSD: 0.25,
      cLag: 2.5,
      cLagSD: 0.15,
      tauHipp: 2.2,
      amyHipp: 0.5,
      tauMem: 0.3,
      amyMem: 0.08,
      tauSpd: 0.12,
      amySpd: 0.03,
      tauExe: 0.15,
      amyExe: 0.04,
      tauMot: 0.05,
    },
    keep: { cogCap: 0 },
  },
];

function asObj(val: unknown): Record<string, unknown> {
  return isPlainObject(val) ? val : {};
}

function clamp(val: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, val));
}

function readNum(
  val: unknown,
  fallback: number,
  lo = -Infinity,
  hi = Infinity,
  integer = false,
): number {
  if (!isFiniteNumber(val)) return fallback;
  const rounded = integer ? Math.round(val) : val;
  return clamp(rounded, lo, hi);
}

function readBool(val: unknown, fallback: boolean): boolean {
  return typeof val === "boolean" ? val : fallback;
}

function pickOne<T>(val: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(val as T) ? (val as T) : fallback;
}

function fitStepToYears(cfg: { yrs: number; step: number }): void {
  if (cfg.step > cfg.yrs * 12) {
    const match = [24, 12, 6, 1].find((s) => s <= cfg.yrs * 12);
    if (match !== undefined) cfg.step = match;
  }
}

function snapCohortValue(def: CohortCurveDef, val: number): number {
  const decimals = Math.max(0, -Math.floor(Math.log10(def.step) + 1e-9));
  const snapped = clamp(Math.round(val / def.step) * def.step, 0, def.max);
  return Number(snapped.toFixed(decimals));
}

function migrateWorldParams(
  wp: Record<string, unknown>,
  sourceVersion: number,
  notes: string[],
): WorldParams {
  const defaults = createDefaultWorldParams();
  const defMap = defaults as unknown as Record<string, number | boolean>;
  const p: Record<string, number | boolean> = {};

  for (const def of WORLD_PARAM_DEFS) {
    const rawVal = wp[def.key];
    if (def.type === "boolean") {
      p[def.key] = readBool(rawVal, def.default as boolean);
    } else if (def.key === "N") {
      p.N = readNum(rawVal, def.default as number, 1, 1_000_000, true);
    } else if (def.type === "select" && def.options) {
      p[def.key] = def.options.some((o) => o.value === rawVal)
        ? (rawVal as number)
        : (def.default as number);
    } else {
      p[def.key] = readNum(
        rawVal,
        def.default as number,
        def.min ?? -Infinity,
        def.max ?? Infinity,
        Boolean(def.integer),
      );
    }
  }

  if (p.ad === true && p.adx === true) {
    p.adx = false;
    notes.push("disabled adx because basic and expanded AD cascades are mutually exclusive");
  }

  let adNote = "";
  const oldAd = sourceVersion < 12 ? AD_OLD.find((entry) => !(entry.key in wp)) : undefined;
  if (oldAd && Object.keys(oldAd.vals).some((k) => k in wp)) {
    if (Object.keys(oldAd.vals).some((k) => isFiniteNumber(wp[k]) && wp[k] !== oldAd.vals[k])) {
      Object.assign(p, oldAd.keep);
      adNote = "kept";
      notes.push("preserved pre-retiming AD cascade parameterization");
    } else {
      for (const entry of AD_OLD) {
        for (const k of Object.keys(entry.vals)) {
          p[k] = defMap[k] as number | boolean;
        }
      }
      adNote = "new";
      notes.push("upgraded default pre-retiming AD cascade to v104 calibration");
    }
  }

  let agNote = "";
  if (sourceVersion < 9 && !("linAge" in wp) && Object.keys(AG_OLD).some((k) => k in wp)) {
    const own = Object.entries(AG_OLD).some(([k, v]) => isFiniteNumber(wp[k]) && wp[k] !== v);
    if (own) {
      p.linAge = 20;
      p.cogDbl = p.accel as number;
      p.cogFloor = 0;
      agNote = "kept";
    } else {
      for (const k of Object.keys(AG_OLD)) p[k] = defMap[k] as number | boolean;
      agNote = "new";
    }
  }

  if (sourceVersion < 9 && "linAge" in wp && !("resFallDbl" in wp)) {
    const own = Object.entries(AG_V74).some(([k, v]) => isFiniteNumber(wp[k]) && wp[k] !== v);
    if (own) {
      agNote = "kept";
    } else {
      for (const k of Object.keys(AG_V74)) p[k] = defMap[k] as number | boolean;
      agNote = "new";
    }
  }
  if (agNote === "kept" && !("resFallDbl" in wp)) p.resFallDbl = 0;

  if (sourceVersion < 9 && !("spdLinAge" in wp)) {
    if (agNote === "kept") {
      p.spdLinAge = p.linAge as number;
    } else if (agNote === "new") {
      p.cohortCog = defaults.cohortCog;
    } else if (Object.entries(AG_V82).some(([k, v]) => isFiniteNumber(wp[k]) && wp[k] !== v)) {
      p.spdLinAge = p.linAge as number;
      agNote = "kept";
    } else {
      for (const k of Object.keys(AG_V82)) p[k] = defMap[k] as number | boolean;
      agNote = "new";
    }
  }

  if (sourceVersion < 9 && !("eduCog" in wp)) {
    if (
      agNote === "kept" ||
      (agNote !== "new" && isFiniteNumber(wp.cohortCog) && wp.cohortCog !== 0.15)
    ) {
      p.eduCog = 0;
    } else {
      p.cohortCog = defaults.cohortCog;
    }
  }

  let msNote = "";
  if (sourceVersion < 9 && !("demHR1" in wp) && "demHR" in wp) {
    if (isFiniteNumber(wp.demHR) && wp.demHR !== 3.5) {
      p.demHR1 = p.demHR as number;
      p.demHR2 = p.demHR as number;
      p.demHR3 = p.demHR as number;
    } else {
      p.demHR = defaults.demHR;
    }
  }
  if (sourceVersion < 9 && !("memDrift" in wp) && "demHR" in wp) {
    if (agNote === "kept") p.memDrift = 0;
    else msNote = "new";
  }
  if (sourceVersion < 9 && !("cdrLin" in wp) && "demHR" in wp) {
    const own =
      (isFiniteNumber(wp.cdr9) && wp.cdr9 !== 0.5) ||
      (isFiniteNumber(wp.resFallAge) && wp.resFallAge !== 78) ||
      (isFiniteNumber(wp.resFallDbl) && wp.resFallDbl !== 5);
    if (own || agNote === "kept") p.cdrLin = false;
    else p.cdr9 = defaults.cdr9;
  }

  let lrNote = "";
  if (
    sourceVersion < 9 &&
    "resFallDbl" in wp &&
    !Object.keys(RF_V88).every((k) => wp[k] === defMap[k])
  ) {
    const ownLin =
      "spdLinAge" in wp &&
      Object.entries(LIN_V88).some(([k, v]) => isFiniteNumber(wp[k]) && wp[k] !== v);
    const ownRf = Object.entries(RF_V88).some(([k, v]) => isFiniteNumber(wp[k]) && wp[k] !== v);
    if (agNote === "kept" || ownLin || ownRf) {
      for (const k of ["mem70", "spd70", "exe70"] as const) {
        const paramDef = WORLD_PARAM_MAP.get(k);
        p[k] = readNum(wp[k], 0, paramDef?.min ?? -Infinity, paramDef?.max ?? Infinity);
      }
      if (msNote === "new") p.memDrift = 0.12;
      lrNote =
        sourceVersion === 8 &&
        wp.resPost !== false &&
        p.resil === true &&
        (p.resFallDbl as number) > 0
          ? "kept8"
          : "kept";
    } else {
      for (const k of Object.keys(RF_V88)) p[k] = defMap[k] as number | boolean;
      if (wp.memDrift === 0.12) p.memDrift = defaults.memDrift;
      lrNote = "new";
    }
  }

  if (sourceVersion < 10 && !("driftAge" in wp)) {
    const md0 = sourceVersion === 8 ? 0.12 : 0.105;
    const own =
      agNote === "kept" ||
      lrNote === "kept" ||
      lrNote === "kept8" ||
      ("memDrift" in wp && wp.memDrift !== md0) ||
      ("spdLinAge" in wp && isFiniteNumber(wp.linAge) && wp.linAge !== 60);
    if (own || (p.memDrift as number) <= 0) {
      p.driftAge = Math.max(40, p.linAge as number);
      p.spdDrift = 0;
      p.exeDrift = 0;
      p.semDrift = 0;
      p.driftDbl = 0;
    }
  }

  if (sourceVersion < 11 && "driftAge" in wp && !("driftDbl" in wp)) {
    const d10 = {
      driftAge: 40,
      memDrift: 0.105,
      spdDrift: 0.04,
      exeDrift: 0.065,
      semDrift: 0.02,
    } as const;
    if (Object.entries(d10).some(([k, v]) => isFiniteNumber(wp[k]) && wp[k] !== v)) {
      p.driftDbl = 0;
    }
  }

  if (sourceVersion < 13) {
    const inAd = (k: string): boolean => AD_OLD.some((entry) => k in entry.vals);
    const agKept = agNote === "kept" || lrNote === "kept" || lrNote === "kept8";
    const agNew = agNote === "new" || lrNote === "new";
    CAL_V88.forEach((group, gi) => {
      const keys = Object.keys(group);
      const isLr = keys.every((k) => k in LR_V88);
      if (sourceVersion >= 12 && !isLr) return;
      const own =
        (gi < 3 && adNote === "kept") ||
        (isLr && agKept) ||
        keys.some(
          (k) =>
            !((adNote === "new" && inAd(k)) || (isLr && agNew)) &&
            isFiniteNumber(wp[k]) &&
            wp[k] !== group[k],
        );
      if (own) {
        if (gi === 0) p.amyFrom = 40;
      } else {
        for (const k of keys) p[k] = defMap[k] as number | boolean;
      }
    });
  }

  if (sourceVersion < 14) {
    const lrKeys = Object.keys(LR_V89) as (keyof typeof LR_V89)[];
    if (sourceVersion >= 13) {
      if (lrKeys.some((k) => isFiniteNumber(wp[k]) && wp[k] !== LR_V89[k])) {
        p.term = false;
      } else {
        for (const k of lrKeys) p[k] = defaults[k];
      }
    } else if (!lrKeys.every((k) => p[k] === defaults[k])) {
      p.term = false;
    }
  }

  if (sourceVersion < 16) {
    if (!isFiniteNumber(wp.prsHR) || wp.prsHR === 1.3) {
      if ("prsHR" in wp) p.prsHR = defaults.prsHR;
    }
  }

  if (sourceVersion < 17 && p.resil === false) {
    p.maintOn = false;
  }

  if (sourceVersion < 18 && ("hipLoss" in wp || "hipShare" in wp)) {
    const kept =
      (isFiniteNumber(wp.hipLoss) && wp.hipLoss !== 0.05) ||
      (isFiniteNumber(wp.hipShare) && wp.hipShare !== 0.64);
    if (!kept) {
      p.hipLoss = defaults.hipLoss;
      p.hipShare = defaults.hipShare;
    }
  }

  if (sourceVersion < 19) {
    const leftAt = (vals: Record<string, number>): boolean =>
      Object.entries(vals).every(([k, v]) => !isFiniteNumber(wp[k]) || wp[k] === v);
    if (leftAt({ e4HR: 2.8 })) {
      p.e4HR = defaults.e4HR;
      p.e44HR = defaults.e44HR;
    } else {
      const e44Max = WORLD_PARAM_MAP.get("e44HR")?.max ?? 25;
      p.e44HR = Math.min(e44Max, (p.e4HR as number) * (p.e4HR as number));
    }
    if (leftAt({ partSD: 0 })) p.partSD = defaults.partSD;
    if (adNote === "kept") {
      p.pAmyK = 0;
    } else if (adNote === "") {
      if (sourceVersion >= 12 && leftAt({ amyK: 0.2, amyNu: 0.5, amyMax: 110 })) {
        p.amyK = defaults.amyK;
        p.amyNu = defaults.amyNu;
        p.amyMax = defaults.amyMax;
      }
      p.pAmyK = leftAt({ pAmyX: 3.3, pTauX: 2.6, ptauBase: 0.25, ptauSD: 0.25, pAge: 0.8 })
        ? defaults.pAmyK
        : 0;
      if (leftAt({ tauHipp: 2.2 })) p.tauHipp = defaults.tauHipp;
    }
  }

  if (sourceVersion >= 12 && sourceVersion <= 14) {
    if (!isFiniteNumber(wp.lag) || wp.lag === 14) p.lag = defaults.lag;
  }

  if (sourceVersion < 2 && wp.tauSem === 0.25) {
    p.tauSem = defaults.tauSem;
  }

  if (sourceVersion < 20) {
    // Preserve exact v104 (v <= 19) behavior when legacy settings omit the v20 early-dementia chains
    if (typeof wp.stroke !== "boolean") p.stroke = false;
    if (typeof wp.lewy !== "boolean") p.lewy = false;
    if (typeof wp.ftld !== "boolean") p.ftld = false;
  }

  p.seed = readNum(wp.seed, defaults.seed, 1, 1e9, true);
  if ((p.birthMin as number) > (p.birthMax as number)) {
    p.birthMin = p.birthMax as number;
    notes.push("clamped birthMin <= birthMax");
  }

  if (sourceVersion > SETTINGS_SCHEMA_VERSION) {
    notes.push(
      `migrated settings from newer schema v${sourceVersion} to v${SETTINGS_SCHEMA_VERSION}`,
    );
  } else if (sourceVersion < SETTINGS_SCHEMA_VERSION) {
    notes.push(`migrated settings from v${sourceVersion} to v${SETTINGS_SCHEMA_VERSION}`);
  }

  return { ...p } as unknown as WorldParams;
}

function migrateCohortCurves(wc: Record<string, unknown>): CohortCurves {
  const out = createDefaultCohortCurves() as unknown as Record<
    string,
    { w: number[]; m: number[] }
  >;
  const isValidCurve = (arr: unknown): arr is number[] =>
    Array.isArray(arr) && arr.length === COHORT_YEARS.length && arr.every(isFiniteNumber);

  for (const def of COHORT_CURVE_DEFS) {
    const raw = wc[def.key];
    if (isValidCurve(raw)) {
      if (!(def.key === "smoking" && raw.every((v, i) => v === COH_OLD_SMOKING[i]))) {
        const snapped = raw.map((v) => snapCohortValue(def, v));
        out[def.key] = { w: [...snapped], m: [...snapped] };
      }
    } else if (isPlainObject(raw) && isValidCurve(raw.w) && isValidCurve(raw.m)) {
      out[def.key] = {
        w: raw.w.map((v) => snapCohortValue(def, v)),
        m: raw.m.map((v) => snapCohortValue(def, v)),
      };
    }
  }
  return out as unknown as CohortCurves;
}

function migrateMeasurementConfig(
  rawMeasure: Record<string, unknown>,
  sourceVersion: number,
): MeasurementStageConfig {
  const mi = asObj(rawMeasure.ms);
  const ms = createDefaultMeasurementConfig();

  if (sourceVersion < 18 && isPlainObject(mi.ptau) && isFiniteNumber(mi.ptau.err)) {
    const e0 = mi.ptau.err;
    mi.ptau = { ...mi.ptau, err: e0 === 0.03 ? 15 : Math.round((100 * e0) / 0.28) };
  }

  for (const pheno of PHENOTYPE_IDS) {
    const src = asObj(mi[pheno]);
    const dst = ms[pheno];
    for (const meta of MEASUREMENT_FIELD_META) {
      const { min, max } = getMeasurementBounds(pheno, meta.field);
      dst[meta.field] = readNum(src[meta.field], dst[meta.field], min, max);
    }
  }

  const mxi = asObj(rawMeasure.mx);
  const mx = createDefaultDropoutConfig();
  const mxRecord = mx as unknown as Record<string, number | boolean>;
  for (const def of DROPOUT_PARAM_DEFS) {
    if (def.type === "boolean") {
      mxRecord[def.key] = readBool(mxi[def.key], def.default as boolean);
    } else {
      mxRecord[def.key] = readNum(
        mxi[def.key],
        def.default as number,
        def.min ?? -Infinity,
        def.max ?? Infinity,
      );
    }
  }

  const msVar = pickOne(rawMeasure.msVar, PHENOTYPE_IDS, "mem");
  return { ms, msVar, mx };
}

function migrateSelectionConfig(rawSelect: Record<string, unknown>): SelectionConfig {
  const sq = asObj(rawSelect.q);
  const q: Record<string, Record<string, SelectionCriteriaValue>> = {};

  for (const strat of SELECTION_STRATEGY_SCHEMAS) {
    const src = asObj(sq[strat.id]);
    const dst: Record<string, SelectionCriteriaValue> = { ...strat.defaults };
    for (const [k, defVal] of Object.entries(strat.defaults)) {
      const v = src[k];
      const ctl = strat.controls.find((c) => c.k === k || c.k2 === k);
      if (ctl && ctl.type === "select" && ctl.options) {
        if (ctl.options.includes(v as string | number)) dst[k] = v as string | number;
      } else if (typeof defVal === "boolean") {
        dst[k] = readBool(v, defVal);
      } else if (k === "lo" || k === "hi") {
        dst[k] =
          v === null
            ? null
            : readNum(v, (defVal as number | null) ?? AGE_MIN, AGE_MIN, AGE_MAX, true);
      } else if (k === "n") {
        dst[k] = readNum(v, defVal as number, 1, 5000, true);
      } else if (k === "women") {
        dst[k] = readNum(v, defVal as number, 0, 100, true);
      } else if (ctl && ctl.min !== undefined && ctl.max !== undefined) {
        dst[k] = readNum(v, defVal as number, ctl.min, ctl.max);
      } else if (typeof defVal === "number") {
        dst[k] = readNum(v, defVal);
      }
    }
    q[strat.id] = dst;
  }

  const stratIds = SELECTION_STRATEGY_SCHEMAS.map((s) => s.id);
  return {
    strat: pickOne(rawSelect.strat, stratIds, "random"),
    seed: readNum(rawSelect.seed, 1, 0, 1e9, true),
    y: rawSelect.y === null ? null : pickOne(rawSelect.y, SELECTION_Y_OPTIONS, "mem"),
    q,
    meas: readBool(rawSelect.meas, false),
  };
}

function migrateAnalysisConfig(rawAn: Record<string, unknown>): AnalysisConfig {
  const d = { ...DEFAULT_ANALYSIS_CONFIG };
  const allAnVars = [...PHENOTYPE_IDS, "age"] as const;
  const band = (val: unknown): [number, number] | null => {
    if (!Array.isArray(val) || val.length !== 2) return null;
    const a: unknown = val[0];
    const b: unknown = val[1];
    if (!isFiniteNumber(a) || !isFiniteNumber(b)) return null;
    const lo = clamp(Math.round(Math.min(a, b)), AGE_MIN, AGE_MAX);
    const hi = clamp(Math.round(Math.max(a, b)), AGE_MIN, AGE_MAX);
    return [lo, hi];
  };

  d.color = pickOne(rawAn.color, ANALYSIS_COLORS, DEFAULT_ANALYSIS_CONFIG.color);
  d.sep = readBool(rawAn.sep, d.sep);
  d.subj = null;
  d.meas = readBool(rawAn.meas, d.meas);
  d.lmeas = readBool(rawAn.lmeas, d.lmeas);
  d.lprac = typeof rawAn.lprac === "boolean" ? rawAn.lprac : d.lmeas;
  d.mode = pickOne(rawAn.mode, ANALYSIS_MODES, d.mode);
  d.y = pickOne(rawAn.y, PHENOTYPE_IDS, d.y);
  d.x = pickOne(rawAn.x, allAnVars, d.x);
  d.fit = readBool(rawAn.fit, d.fit);
  d.adjAge = readBool(rawAn.adjAge, d.adjAge);
  d.adjSex = readBool(rawAn.adjSex, d.adjSex);
  d.adjTiv = readBool(rawAn.adjTiv, d.adjTiv);
  d.adjE4 = readBool(rawAn.adjE4, d.adjE4);
  d.truth = readBool(rawAn.truth, d.truth);
  d.gA = band(rawAn.gA);
  d.gB = band(rawAn.gB);
  d.ly = pickOne(rawAn.ly, LONGITUDINAL_VAR_IDS, d.ly);
  d.yrs = pickOne(rawAn.yrs, FOLLOWUP_YEARS, d.yrs);
  d.step = pickOne(rawAn.step, FOLLOWUP_STEPS, d.step);
  fitStepToYears(d);
  d.lview = pickOne(rawAn.lview, ANALYSIS_VIEWS, d.lview);
  d.ltime = pickOne(rawAn.ltime, ANALYSIS_TIMES, d.ltime);
  d.lx = pickOne(rawAn.lx, allAnVars, d.lx);
  d.lmean = readBool(rawAn.lmean, d.lmean);
  d.lfit = readBool(rawAn.lfit, d.lfit);
  d.lAdjAge = readBool(rawAn.lAdjAge, d.lAdjAge);
  d.lAdjSex = readBool(rawAn.lAdjSex, d.lAdjSex);
  d.lAdjTiv = readBool(rawAn.lAdjTiv, d.lAdjTiv);
  d.lAdjE4 = readBool(rawAn.lAdjE4, d.lAdjE4);
  d.ltruth = readBool(rawAn.ltruth, d.ltruth);
  return d;
}

function migrateInterventionConfig(rawIv: Record<string, unknown>): InterventionConfig {
  const kindList = Object.keys(INTERVENTION_RANGES) as InterventionConfig["kind"][];
  const kind = pickOne(rawIv.kind, kindList, DEFAULT_INTERVENTION_CONFIG.kind);
  const range = INTERVENTION_RANGES[kind];
  const iv: InterventionConfig = {
    kind,
    x: readNum(rawIv.x, range.d, 0, range.max),
    share: pickOne(rawIv.share, INTERVENTION_SHARES, DEFAULT_INTERVENTION_CONFIG.share),
    seed: readNum(rawIv.seed, DEFAULT_INTERVENTION_CONFIG.seed, 0, 1e9, true),
    y: pickOne(rawIv.y, LONGITUDINAL_VAR_IDS, DEFAULT_INTERVENTION_CONFIG.y),
    yrs: pickOne(rawIv.yrs, FOLLOWUP_YEARS, DEFAULT_INTERVENTION_CONFIG.yrs),
    step: pickOne(rawIv.step, FOLLOWUP_STEPS, DEFAULT_INTERVENTION_CONFIG.step),
    view: pickOne(rawIv.view, ANALYSIS_VIEWS, DEFAULT_INTERVENTION_CONFIG.view),
    meas: readBool(rawIv.meas, DEFAULT_INTERVENTION_CONFIG.meas),
    prac:
      typeof rawIv.prac === "boolean"
        ? rawIv.prac
        : readBool(rawIv.meas, DEFAULT_INTERVENTION_CONFIG.meas),
    cf: readBool(rawIv.cf, DEFAULT_INTERVENTION_CONFIG.cf),
  };
  fitStepToYears(iv);
  return iv;
}

export interface SettingsMigrationResult {
  settings: SettingsDocument;
  notes: string[];
  sourceVersion: number;
}

/**
 * Migrate any historical or current v104 `kind: "settings"` JSON object into the current schema.
 */
export function migrateSettings(raw: unknown): SettingsMigrationResult {
  if (!isPlainObject(raw) || raw.kind !== "settings" || !isPlainObject(raw.world)) {
    throw new Error(
      'Invalid BCAS settings document: expected object with kind === "settings" and world.',
    );
  }

  const notes: string[] = [];
  const sourceVersion = isFiniteNumber(raw.v) ? raw.v : 0;
  const wp = asObj(raw.world.p);
  const wc = asObj(raw.world.cohort);

  const p = migrateWorldParams(wp, sourceVersion, notes);
  const cohort = migrateCohortCurves(wc);
  const mortalityIssues: ValidationIssue[] = [];
  let mortality = createDefaultMortalityTable();
  if (raw.world.mortality !== undefined) {
    validateMortalityObject(raw.world.mortality, mortalityIssues);
    if (mortalityIssues.length === 0) {
      mortality = structuredClone(raw.world.mortality) as MortalityTable;
    } else {
      notes.push("replaced invalid world.mortality table with v104 default mortality table");
    }
  }

  const rawEnr = asObj(raw.enroll);
  const enroll: EnrollmentConfig = {
    rec: pickOne(rawEnr.rec, RECRUITMENT_SETTINGS, "pop"),
    dem: readNum(rawEnr.dem, 100, 0, 100),
    q: readNum(rawEnr.q, 100, 0, 100),
    ses: readNum(rawEnr.ses, 100, 0, 100),
    vasc: readNum(rawEnr.vasc, 100, 0, 100),
    old: readNum(rawEnr.old, 100, 0, 100),
    men: readNum(rawEnr.men, 100, 0, 100),
  };

  for (const key of ENROLLMENT_GROUP_KEYS) {
    enroll[key] = readNum(rawEnr[key], 100, 0, 100);
  }

  const settings: SettingsDocument = {
    app: SETTINGS_APP_NAME,
    kind: "settings",
    v: SETTINGS_SCHEMA_VERSION,
    world: { p, cohort, mortality },
    enroll,
    select: migrateSelectionConfig(asObj(raw.select)),
    measure: migrateMeasurementConfig(asObj(raw.measure), sourceVersion),
    analysis: migrateAnalysisConfig(asObj(raw.analysis)),
    interv: migrateInterventionConfig(asObj(raw.interv)),
  };

  if (typeof raw.saved === "string") settings.saved = raw.saved;
  if (typeof raw.about === "string") settings.about = raw.about;
  if (isPlainObject(raw.view)) settings.view = structuredClone(raw.view);
  if (isPlainObject(raw.stages)) {
    const cleanStages: Record<string, Record<string, unknown>> = {};
    for (const [stageId, stageCfg] of Object.entries(raw.stages)) {
      if (isPlainObject(stageCfg)) {
        cleanStages[stageId] = structuredClone(stageCfg);
      }
    }
    if (Object.keys(cleanStages).length > 0) {
      settings.stages = cleanStages;
    }
  }

  return { settings, notes, sourceVersion };
}

export interface ParsedSettingsResult {
  settings: SettingsDocument;
  validation: ValidationResult;
  notes: string[];
  sourceVersion: number;
}

/**
 * Parse, migrate, and validate a v104-compatible BCAS JSON settings payload.
 */
export function parseSettingsJson(jsonText: string): ParsedSettingsResult {
  const parsed: unknown = JSON.parse(jsonText);
  const migrated = migrateSettings(parsed);
  const worldVal = validateWorldConfig(migrated.settings.world);
  const measVal = validateMeasurementConfig(
    migrated.settings.measure.ms,
    migrated.settings.measure.mx,
  );
  const issues = [...worldVal.issues, ...measVal.issues];
  return {
    settings: migrated.settings,
    validation: {
      valid: issues.every((issue) => issue.severity !== "error"),
      issues,
    },
    notes: migrated.notes,
    sourceVersion: migrated.sourceVersion,
  };
}

/**
 * Serialize a `SettingsDocument` to deterministic v104-compatible JSON.
 */
export function serializeSettingsJson(
  settings: SettingsDocument,
  options?: { readonly pretty?: boolean; readonly includeTimestamp?: boolean },
): string {
  const worldVal = validateWorldConfig(settings.world);
  if (!worldVal.valid) {
    const first = worldVal.issues.find((issue) => issue.severity === "error");
    throw new Error(
      `Cannot serialize invalid WorldConfig: ${first?.path ?? ""} ${first?.message ?? ""}`,
    );
  }
  const measVal = validateMeasurementConfig(settings.measure.ms, settings.measure.mx);
  if (!measVal.valid) {
    const first = measVal.issues.find((issue) => issue.severity === "error");
    throw new Error(
      `Cannot serialize invalid MeasurementConfig: ${first?.path ?? ""} ${first?.message ?? ""}`,
    );
  }

  const out: SettingsDocument = {
    app: settings.app || SETTINGS_APP_NAME,
    kind: "settings",
    v: SETTINGS_SCHEMA_VERSION,
    world: {
      p: { ...settings.world.p },
      cohort: structuredClone(settings.world.cohort),
      ...(settings.world.mortality ? { mortality: structuredClone(settings.world.mortality) } : {}),
    },
    enroll: { ...settings.enroll },
    select: structuredClone(settings.select),
    measure: structuredClone(settings.measure),
    analysis: { ...settings.analysis },
    interv: { ...settings.interv },
  };

  if (options?.includeTimestamp) {
    out.saved = new Date().toISOString();
  } else if (settings.saved !== undefined) {
    out.saved = settings.saved;
  }
  if (settings.about !== undefined) out.about = settings.about;
  if (settings.view !== undefined) out.view = structuredClone(settings.view);
  if (settings.stages !== undefined && Object.keys(settings.stages).length > 0) {
    out.stages = structuredClone(settings.stages);
  }

  return JSON.stringify(out, null, options?.pretty === false ? undefined : 2);
}
