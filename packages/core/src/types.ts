/**
 * Core domain types, stage contracts, configuration schemas, and validation interfaces
 * for the Brain & Cognitive Aging Simulator (@bcas/core).
 * Strictly zero runtime dependencies and erasable syntax only.
 */

import type { ChainRegistry } from "./chains/registry.ts";
import type { PopulationStore, StudyYearSnapshot } from "./population.ts";

export type ScientificBasis = "empirical" | "assumption" | "exploratory";

export interface ExtraChannelSpec {
  readonly id: string;
  readonly label: string;
  readonly unit: string;
  readonly tier: "baseline" | "annual";
  readonly min?: number | undefined;
  readonly max?: number | undefined;
  readonly basis: ScientificBasis;
  readonly citation?: string | undefined;
  readonly description: string;
}

export type Sex = "female" | "male";

/** Compact SoA code used inside typed population arrays: 1 = female, 0 = male. */
export type SexCode = 0 | 1;

/** Core simulated phenotypes tracked at baseline and/or across longitudinal follow-up. */
export type PhenotypeId =
  | "mem"
  | "sem"
  | "spd"
  | "exe"
  | "mot"
  | "mmse"
  | "cdr"
  | "wba"
  | "tiv"
  | "hip"
  | "ctx"
  | "wmh"
  | "amy"
  | "ptau"
  | "tau";

export type LongitudinalVarId = Exclude<PhenotypeId, "tiv">;

export type AnalysisVarId = PhenotypeId | "age";

export type CdrGlobalScore = 0 | 0.5 | 1 | 2 | 3;

export type CdrStage = "unimpaired" | "very_mild" | "mild" | "moderate" | "severe";

/** Index mapping to [e2/e2, e2/e3, e2/e4, e3/e3, e3/e4, e4/e4]. */
export type ApoeGenotypeIndex = 0 | 1 | 2 | 3 | 4 | 5;

/** Index mapping to [<HS, HS, Some college, Bachelor's or more]. */
export type EducationLevelIndex = 0 | 1 | 2 | 3;

/** Autosomal dominant mutation code: 0 = none, 1 = PSEN1, 2 = APP, 3 = PSEN2. */
export type RareVariantCode = 0 | 1 | 2 | 3;

export type CohortCurveKey =
  | "edu"
  | "ch18"
  | "vacc"
  | "depression"
  | "war"
  | "smoking"
  | "pandemic"
  | "folic"
  | "screen"
  | "ai";

export interface CohortSexCurve {
  w: number[];
  m: number[];
}

export type CohortCurves = Record<CohortCurveKey, CohortSexCurve>;

export interface ChildhoodMortalityTable {
  y0: number;
  dy: number;
  source: string;
  w: number[];
  m: number[];
}

export interface AdultGompertzMortalitySpec {
  anchorAge: number;
  doublingYears: number;
  backgroundHazard: number;
  minAdultAge: number;
  maxAge: number;
}

export interface CdrStageHazardMultipliers {
  cdr0_5: number;
  cdr1: number;
  cdr2: number;
  cdr3: number;
  source: string;
}

export interface SsaPeriodMortalityBenchmark {
  referenceYear: number;
  anchorAge: number;
  source: string;
  medianAgeAtDeathAll: number;
  medianAgeAtDeathFemale: number;
  medianAgeAtDeathMale: number;
  acceptedRange: [number, number];
}

export interface MortalityTable {
  childhoodByBirthYear: ChildhoodMortalityTable;
  adultGompertz: AdultGompertzMortalitySpec;
  cdrStageHazardMultipliers: CdrStageHazardMultipliers;
  rareVariantAddedMortality: number;
  ssa2023PeriodBenchmark: SsaPeriodMortalityBenchmark;
}

/** Complete v104 world simulation parameters (`E.DEFAULTS`, 217 keys). */
export interface WorldParams {
  N: number;
  seed: number;
  birthMin: number;
  birthMax: number;
  studyYear: number;
  pctFemale: number;
  cohortCog: number;
  edu: boolean;
  eduCog: number;
  eduSES: number;
  eduAbil: number;
  gen: boolean;
  e4Freq: number;
  e4HR: number;
  e44HR: number;
  e2HR: number;
  prsHR: number;
  rare: boolean;
  rareRate: number;
  aging: boolean;
  accel: number;
  cogDbl: number;
  linAge: number;
  spdLinAge: number;
  mem70: number;
  spd70: number;
  exe70: number;
  mot70: number;
  memLin: number;
  spdLin: number;
  exeLin: number;
  semAge: number;
  driftAge: number;
  memDrift: number;
  spdDrift: number;
  exeDrift: number;
  semDrift: number;
  gDrift: number;
  driftDbl: number;
  driftTop: number;
  hipAge: number;
  hipKnee: number;
  hipKneeSD: number;
  hipAcc: number;
  ctx70: number;
  wbAge: number;
  partRate: number;
  partSD: number;
  pAge: number;
  mets: boolean;
  mets60: number;
  metsSES: number;
  wmhAge: number;
  wmh85: number;
  wmhDbl: number;
  wmhHR: number;
  wmhGrow: number;
  wmhGrowSD: number;
  wmhSeed: number;
  wmhCap: number;
  wmhCapSD: number;
  metsAtrophy: number;
  metsCtx: number;
  cvWB: number;
  wmhMem: number;
  wmhSpd: number;
  wmhExe: number;
  wmhMot: number;
  sleepCV: number;
  engCVill: number;
  metsHR: number;
  ad: boolean;
  aPos70: number;
  amyDbl: number;
  amyFrom: number;
  sleepAmy: number;
  lag: number;
  lagPos: boolean;
  nLag: number;
  nLagSD: number;
  cLag: number;
  cLagSD: number;
  adOnsets: boolean;
  amyK: number;
  amyNu: number;
  amyMax: number;
  amyMaxSD: number;
  lagSD: number;
  lagAge: number;
  tauK: number;
  tauKSD: number;
  tauMax: number;
  tauMaxSD: number;
  tauE4: number;
  tauFem: number;
  pAmyX: number;
  pAmyK: number;
  pTauX: number;
  cogTY: number;
  amyWMH: number;
  tauHipp: number;
  amyHipp: number;
  tauCtx: number;
  amyCtx: number;
  tauWB: number;
  amyWB: number;
  tauMem: number;
  amyMem: number;
  tauSpd: number;
  amySpd: number;
  tauExe: number;
  amyExe: number;
  tauMot: number;
  sleepAD: number;
  tauSem: number;
  semCdr: number;
  cogCap: number;
  adx: boolean;
  xwL: number;
  xwC: number;
  xwA: number;
  xDrv: number;
  sleep: boolean;
  sleepSD: number;
  sleepAge: number;
  sleepCVin: number;
  sleepMem: number;
  sleepSpd: number;
  sleepExe: number;
  sleepMot: number;
  engage: boolean;
  engSES: number;
  engAbil: number;
  engAge: number;
  engRetire: number;
  engDem: number;
  engCog: number;
  engBrain: number;
  engMot: number;
  engCV: number;
  term: boolean;
  termShare: number;
  termDur: number;
  termRate: number;
  termSD: number;
  late: boolean;
  late85: number;
  lateAD: number;
  lateHipp: number;
  lateCtx: number;
  lateWB: number;
  lateMem: number;
  lateSpd: number;
  lateExe: number;
  reserve: boolean;
  abilityCog: number;
  sesCog: number;
  rSesAbility: number;
  buffer: number;
  hipMem: number;
  sexMem: number;
  etivF: number;
  etivM: number;
  etivSD: number;
  tivAbil: number;
  bpf20: number;
  wbSD: number;
  hipShare: number;
  hipLoss: number;
  hipLossSD: number;
  bpfHipR: number;
  hipAbil: number;
  ctxMean: number;
  ctxSD: number;
  ctxHipR: number;
  amyBase: number;
  amyBaseSD: number;
  tauBase: number;
  tauBaseSD: number;
  ptauBase: number;
  ptauSD: number;
  wmh50: number;
  wmhSD: number;
  resil: boolean;
  resistSD: number;
  resilSD: number;
  traitR: number;
  resFallAge: number;
  resFallDbl: number;
  maintOn: boolean;
  maintSD: number;
  saThr: number;
  mtSD: number;
  demThresh: number;
  demDecline: number;
  demHR: number;
  demHR1: number;
  demHR2: number;
  demHR3: number;
  mmseMid: number;
  cdrMci: number;
  cdr9: number;
  cdrLin: boolean;
  cogFloor: number;
  child: boolean;
  chSesHR: number;
  chAbilHR: number;
  mort70: number;
  femHR: number;
  sesHR: number;
  mortImprove: number;
  sexAging: number;
  sexCV: number;
  sexAD: number;
  sexSleep: number;
  sexEng: number;
  sexLate: number;
  stroke: boolean;
  stroke75: number;
  strokeDbl: number;
  strokeMetsHR: number;
  strokeSevSD: number;
  strokeMem: number;
  strokeSpd: number;
  strokeExe: number;
  strokeMot: number;
  strokeMortHR: number;
  sexStroke: number;
  lewy: boolean;
  lewy80: number;
  lewyAD: number;
  lewyMem: number;
  lewySpd: number;
  lewyExe: number;
  lewyMot: number;
  lewyCtx: number;
  lewyMortHR: number;
  sexLewy: number;
  ftld: boolean;
  ftldRisk: number;
  ftldPeakAge: number;
  ftldPeakSD: number;
  ftldMem: number;
  ftldSpd: number;
  ftldExe: number;
  ftldSem: number;
  ftldMot: number;
  ftldMortHR: number;
}

export type CustomChainParamValues = Readonly<Record<string, number | boolean | string>>;

export interface WorldConfig {
  p: WorldParams;
  cohort: CohortCurves;
  mortality?: MortalityTable;
  ext?: Readonly<Record<string, CustomChainParamValues>> | undefined;
}

/**
 * Dual-tier typed SoA population descriptor produced by the World stage.
 */
export interface WorldState {
  seed: number;
  count: number;
  studyYear: number;
  config: WorldConfig;
  population: PopulationStore;
  snapshot: StudyYearSnapshot;
  readonly extraChannelSpecs?: Readonly<Record<string, ExtraChannelSpec>> | undefined;
  readonly chainRegistry?: ChainRegistry<WorldParams> | undefined;
}

/** Per-phenotype measurement error, validity, and saturating practice parameters. */
export interface MeasureRuleConfig {
  err: number;
  age: number;
  cdr: number;
  sex: number;
  val: number;
  p1: number;
  pc: number;
  ph: number;
}

export type MeasurementConfig = Record<PhenotypeId, MeasureRuleConfig>;

export interface DropoutConfig {
  miss: number;
  missAge: number;
  missSes: number;
  missDec: number;
  missDem: number;
  drop: number;
  dropAge: number;
  dropSes: number;
  dropDec: number;
  dropDem: number;
  fu: boolean;
  iv: boolean;
}

export interface MeasurementStageConfig {
  ms: MeasurementConfig;
  msVar: PhenotypeId;
  mx: DropoutConfig;
}

export type RecruitmentSetting = "pop" | "clinic" | "vol";

export interface EnrollmentConfig {
  rec: RecruitmentSetting;
  dem: number;
  q: number;
  ses: number;
  vasc: number;
  old: number;
  men: number;
}

export type SelectionStrategyId =
  | "random"
  | "nondem"
  | "peers"
  | "super"
  | "maint"
  | "resil"
  | "resist"
  | "escape"
  | "a4"
  | "taupos"
  | "mci"
  | "dementia";

export type SelectionCriteriaValue = number | boolean | string | null;

export interface SelectionConfig {
  strat: SelectionStrategyId;
  seed: number;
  y: LongitudinalVarId | null;
  q: Record<string, Record<string, SelectionCriteriaValue>>;
  meas: boolean;
}

export interface AnalysisConfig {
  color: string;
  sep: boolean;
  subj: number | null;
  meas: boolean;
  lmeas: boolean;
  lprac: boolean;
  mode: "age" | "split" | "xy";
  y: PhenotypeId;
  x: AnalysisVarId;
  fit: boolean;
  adjAge: boolean;
  adjSex: boolean;
  adjTiv: boolean;
  adjE4: boolean;
  truth: boolean;
  gA: [number, number] | null;
  gB: [number, number] | null;
  ly: LongitudinalVarId;
  yrs: number;
  step: number;
  lview: "traj" | "chg";
  ltime: "age" | "years";
  lx: AnalysisVarId;
  lmean: boolean;
  lfit: boolean;
  lAdjAge: boolean;
  lAdjSex: boolean;
  lAdjTiv: boolean;
  lAdjE4: boolean;
  ltruth: boolean;
}

export type InterventionKind = "aging" | "ad" | "amy" | "tau" | "cv" | "sleep" | "eng";

export interface InterventionConfig {
  kind: InterventionKind;
  x: number;
  share: number;
  seed: number;
  y: LongitudinalVarId;
  yrs: number;
  step: number;
  view: "traj" | "chg";
  meas: boolean;
  prac: boolean;
  cf: boolean;
}

export interface SettingsDocument {
  app: string;
  kind: "settings";
  v: number;
  saved?: string;
  about?: string;
  world: WorldConfig;
  view?: Record<string, unknown>;
  /** Optional extensible stage configuration bucket keyed by `StagePlugin.id`. */
  stages?: Record<string, Record<string, unknown>>;
  enroll: EnrollmentConfig;
  select: SelectionConfig;
  measure: MeasurementStageConfig;
  analysis: AnalysisConfig;
  interv: InterventionConfig;
}

export type ValidationSeverity = "error" | "warning";

export interface ValidationIssue {
  path: string;
  code: string;
  message: string;
  severity: ValidationSeverity;
}

export interface ValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
}

export type RealityCheckStatus = "pass" | "warn" | "fail";

export interface RealityCheckResult {
  id: string;
  label: string;
  simulated: number | null;
  target: string;
  inRange: boolean;
  status: RealityCheckStatus;
  unit?: string;
  source?: string;
  notes?: string;
}

export interface StageResult<TData = unknown> {
  stageId: string;
  seed: number;
  elapsedMs: number;
  summary: Record<string, number | string | boolean>;
  data: TData;
}

export type ParamType = "number" | "boolean" | "select";

export interface ParamOption<T = string | number> {
  value: T;
  label: string;
}

export type ParamTier = "essential" | "calibration";

export interface ParamDef<T = number | boolean | string> {
  key: string;
  label: string;
  type: ParamType;
  group: string;
  tier?: ParamTier;
  default: T;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  integer?: boolean;
  probability?: boolean;
  options?: readonly ParamOption<T>[];
  basis?: ScientificBasis | undefined;
  citation?: string;
  description: string;
}

export interface InsightParagraphObject {
  updateDate: string | null;
  text: string;
}

export interface InsightEntry {
  id: string;
  title: string;
  capturedDate: string | null;
  paragraphs: (string | InsightParagraphObject)[];
}

export interface InsightsDocument {
  version: number;
  sourceVersion: string;
  sourceDate: string;
  description: string;
  entries: InsightEntry[];
}
