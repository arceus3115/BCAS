import {
  type AnalysisConfig,
  COHORT_CURVE_DEFS,
  COHORT_CURVE_MAP,
  type CohortCurveKey,
  createDefaultCohortCurves,
  createDefaultSettings,
  DROPOUT_PARAM_DEFS,
  type DropoutConfig,
  type EnrollmentConfig,
  type InterventionConfig,
  MEASUREMENT_FIELD_META,
  MEASUREMENT_PARAM_DEFS,
  MEASUREMENT_PHENOTYPE_SPECS,
  type MeasurementConfig,
  type MeasureRuleField,
  type ParamDef,
  type ParsedSettingsResult,
  type PhenotypeId,
  parseSettingsJson,
  SELECTION_STRATEGY_SCHEMAS,
  type SelectionCriteriaValue,
  type SelectionStrategyId,
  type SelectionStrategySchema,
  type SettingsDocument,
  serializeSettingsJson,
  WORLD_PARAM_DEFS,
  type WorldParams,
} from "@bcas/core";
import {
  ANALYSIS_PARAM_DEFS,
  ENROLLMENT_PARAM_DEFS,
  FOLLOWUP_PARAM_DEFS,
  INTERVENTION_PARAM_DEFS,
  SELECTION_PARAM_DEFS,
  type SelectionPresetId,
} from "@bcas/stages";

export type WorldControlSectionId = "population" | "baseline" | "chains";

export interface ControlGroupDescriptor {
  readonly id: string;
  readonly label: string;
  readonly toggleKey?: keyof WorldParams;
  readonly params: readonly ParamDef[];
}

export interface WorldControlSectionDescriptor {
  readonly id: WorldControlSectionId;
  readonly title: string;
  readonly description: string;
  readonly groups: readonly ControlGroupDescriptor[];
}

export interface MeasurementControlSectionDescriptor {
  readonly byPhenotype: ReadonlyMap<PhenotypeId, readonly ParamDef<number>[]>;
  readonly dropout: readonly ParamDef<number | boolean>[];
}

export interface StageControlGroupDescriptor {
  readonly stageId: "enrollment" | "selection" | "analysis" | "followup" | "intervention";
  readonly title: string;
  readonly params: readonly ParamDef[];
}

export interface NormalizedInsightParagraph {
  readonly updateDate: string | null;
  readonly text: string;
}

export interface NormalizedInsightEntry {
  readonly id: string;
  readonly title: string;
  readonly capturedDate: string | null;
  readonly paragraphs: readonly NormalizedInsightParagraph[];
}

export interface NormalizedInsightsDocument {
  readonly version: number;
  readonly sourceVersion: string;
  readonly sourceDate: string;
  readonly description: string;
  readonly entries: readonly NormalizedInsightEntry[];
}

export type AdCascadeMode = "off" | "basic" | "expanded";

export const AD_MODE_PARAM_KEYS: readonly (keyof WorldParams)[] = [
  "ad",
  "adx",
  "xDrv",
  "xwL",
  "xwC",
  "xwA",
  "lagPos",
  "adOnsets",
  "cogTY",
];

export const AD_EXPANDED_ONLY_KEYS: ReadonlySet<keyof WorldParams> = new Set<keyof WorldParams>([
  "xDrv",
  "xwL",
  "xwC",
  "xwA",
]);

/**
 * Curated Essential-tier hypothesis levers shown by default in the inspector
 * (matching the original simulator's high-level disclosure before drilling into
 * all 412 empirical calibration & kinetics parameters).
 */
export const ESSENTIAL_WORLD_PARAM_KEYS: ReadonlySet<keyof WorldParams> = new Set<
  keyof WorldParams
>([
  "N",
  "seed",
  "studyYear",
  "child",
  "edu",
  "gen",
  "rare",
  "reserve",
  "resil",
  "resFallDbl",
  "aging",
  "ad",
  "adx",
  "xDrv",
  "xwL",
  "xwC",
  "xwA",
  "mets",
  "stroke",
  "lewy",
  "ftld",
  "sleep",
  "engage",
  "late",
  "term",
  "demThresh",
  "cogFloor",
]);

export function isWorldParamEssential(def: ParamDef): boolean {
  if (def.tier === "essential") return true;
  if (def.tier === "calibration") return false;
  return ESSENTIAL_WORLD_PARAM_KEYS.has(def.key as keyof WorldParams);
}

/**
 * Determine whether a custom plugin (`CausalChainPlugin` / `WebStagePlugin`) parameter
 * belongs in the default `Essential` cockpit. Custom params default to Essential unless
 * explicitly marked `tier: "calibration"`.
 */
export function isCustomParamEssential(def: ParamDef): boolean {
  return def.tier !== "calibration";
}

const AD_MODE_PARAM_KEY_SET: ReadonlySet<string> = new Set<string>(AD_MODE_PARAM_KEYS);

export function getAdCascadeMode(params: WorldParams): AdCascadeMode {
  if (params.adx && !params.ad) return "expanded";
  if (params.ad) return "basic";
  return "off";
}

export function setAdCascadeMode(settings: SettingsDocument, mode: AdCascadeMode): void {
  if (mode === "off") {
    settings.world.p.ad = false;
    settings.world.p.adx = false;
  } else if (mode === "basic") {
    settings.world.p.ad = true;
    settings.world.p.adx = false;
  } else {
    settings.world.p.ad = false;
    settings.world.p.adx = true;
  }
}

const WORLD_GROUP_META: Readonly<
  Record<
    string,
    {
      readonly section: WorldControlSectionId;
      readonly label: string;
      readonly toggleKey?: keyof WorldParams;
    }
  >
> = {
  pop: { section: "population", label: "Population & Seed" },
  surv: { section: "population", label: "Adult Mortality" },
  child: { section: "population", label: "Childhood Mortality", toggleKey: "child" },
  edu: { section: "baseline", label: "Education", toggleKey: "edu" },
  gen: { section: "baseline", label: "Genetics (APOE, PRS, Rare)", toggleKey: "gen" },
  res: { section: "baseline", label: "Cognitive Reserve & Buffer", toggleKey: "reserve" },
  start: { section: "baseline", label: "Structural & Biomarker Anchors" },
  resil: { section: "baseline", label: "Resistance & Resilience", toggleKey: "resil" },
  exc: { section: "baseline", label: "Exceptional Aging Thresholds" },
  aging: { section: "chains", label: "Aging & Personal Drift", toggleKey: "aging" },
  ad: { section: "chains", label: "AD Cascade (Mode & Pathways)" },
  ad_kinetics: { section: "chains", label: "AD Cascade — Shared Kinetics & Effects" },
  cv: { section: "chains", label: "Cardiovascular / WMH", toggleKey: "mets" },
  stroke: { section: "chains", label: "Clinical Stroke", toggleKey: "stroke" },
  lewy: { section: "chains", label: "Lewy Body (α-Synuclein)", toggleKey: "lewy" },
  ftld: { section: "chains", label: "FTLD & Early-Onset Non-AD", toggleKey: "ftld" },
  sleep: { section: "chains", label: "Sleep", toggleKey: "sleep" },
  engage: { section: "chains", label: "Engagement", toggleKey: "engage" },
  late: { section: "chains", label: "LATE Pathology", toggleKey: "late" },
  term: { section: "chains", label: "Terminal Decline", toggleKey: "term" },
  dem: { section: "chains", label: "Clinical Staging & Thresholds" },
};

const SECTION_META: readonly {
  readonly id: WorldControlSectionId;
  readonly title: string;
  readonly description: string;
}[] = [
  {
    id: "population",
    title: "Population & Seed",
    description: "Simulated cohort size, world PRNG seed, birth cohorts, and mortality tables.",
  },
  {
    id: "baseline",
    title: "Baseline Determinants",
    description:
      "Schooling, APOE/PRS genetics, reserve, resilience/maintenance traits, and age-20/40 anchors.",
  },
  {
    id: "chains",
    title: "Causal Chains & Clinical Staging",
    description:
      "Toggleable biological pathways (Aging, AD basic/expanded, WMH, Sleep, Engagement, LATE, Terminal) and staging cutoffs.",
  },
];

/** Resolve the UI control group ID for a `WorldParams` definition. */
function resolveWorldUiGroupId(def: ParamDef): string {
  if (def.group === "ad" || def.group === "adx") {
    return AD_MODE_PARAM_KEY_SET.has(def.key) ? "ad" : "ad_kinetics";
  }
  return def.group;
}

/**
 * Derive grouped UI control sections directly from `WORLD_PARAM_DEFS` (zero manual schema duplication).
 */
export function getWorldControlSections(): readonly WorldControlSectionDescriptor[] {
  const grouped = new Map<string, ParamDef[]>();
  for (const def of WORLD_PARAM_DEFS) {
    const uiGroup = resolveWorldUiGroupId(def);
    const existing = grouped.get(uiGroup);
    if (existing) {
      existing.push(def);
    } else {
      grouped.set(uiGroup, [def]);
    }
  }

  return SECTION_META.map((sec) => {
    const groups: ControlGroupDescriptor[] = [];
    for (const [groupId, meta] of Object.entries(WORLD_GROUP_META)) {
      if (meta.section !== sec.id) continue;
      const params = grouped.get(groupId);
      if (!params || params.length === 0) continue;
      groups.push({
        id: groupId,
        label: meta.label,
        ...(meta.toggleKey !== undefined ? { toggleKey: meta.toggleKey } : {}),
        params,
      });
    }

    // Preserve any future param groups added to WORLD_PARAM_DEFS automatically
    if (sec.id === "chains") {
      for (const [groupId, params] of grouped.entries()) {
        if (!(groupId in WORLD_GROUP_META)) {
          groups.push({
            id: groupId,
            label: groupId,
            params,
          });
        }
      }
    }

    return {
      id: sec.id,
      title: sec.title,
      description: sec.description,
      groups,
    };
  });
}

/**
 * Derive measurement & dropout UI controls directly from `MEASUREMENT_PARAM_DEFS` and `DROPOUT_PARAM_DEFS`.
 */
export function getMeasurementControlSections(): MeasurementControlSectionDescriptor {
  const byPhenotype = new Map<PhenotypeId, ParamDef<number>[]>();
  for (const spec of MEASUREMENT_PHENOTYPE_SPECS) {
    byPhenotype.set(spec.key, []);
  }
  for (const def of MEASUREMENT_PARAM_DEFS) {
    const [phenoRaw] = def.key.split(".");
    const pheno = phenoRaw as PhenotypeId;
    const list = byPhenotype.get(pheno);
    if (list) {
      list.push(def);
    }
  }
  return {
    byPhenotype,
    dropout: DROPOUT_PARAM_DEFS,
  };
}

/**
 * Derive downstream study pipeline controls directly from `@bcas/stages` `ParamDef` exports.
 */
export function getStageControlSections(): readonly StageControlGroupDescriptor[] {
  return [
    { stageId: "enrollment", title: "Enrollment", params: ENROLLMENT_PARAM_DEFS },
    { stageId: "selection", title: "Selection", params: SELECTION_PARAM_DEFS },
    { stageId: "analysis", title: "Cross-Sectional Analysis", params: ANALYSIS_PARAM_DEFS },
    { stageId: "followup", title: "Longitudinal Follow-up", params: FOLLOWUP_PARAM_DEFS },
    { stageId: "intervention", title: "Intervention Trial", params: INTERVENTION_PARAM_DEFS },
  ];
}

export function getWorldParamValue(
  params: WorldParams,
  key: keyof WorldParams,
): number | boolean | string {
  return params[key];
}

/**
 * Update a `WorldParams` field safely, preserving `ad` / `adx` mutual exclusivity.
 */
export function setWorldParamValue(
  settings: SettingsDocument,
  key: keyof WorldParams,
  value: number | boolean,
): void {
  const p = settings.world.p as unknown as Record<string, number | boolean>;
  p[key] = value;
  if (key === "ad" && value === true) {
    settings.world.p.adx = false;
  } else if (key === "adx" && value === true) {
    settings.world.p.ad = false;
  }
}

export function getMeasurementParamValue(
  settings: SettingsDocument,
  key: string,
): number | boolean | undefined {
  if (key.includes(".")) {
    const [pheno, field] = key.split(".") as [PhenotypeId, MeasureRuleField];
    const rule = settings.measure.ms[pheno];
    return rule ? rule[field] : undefined;
  }
  const mx = settings.measure.mx as unknown as Record<string, number | boolean>;
  return mx[key];
}

export function setMeasurementParamValue(
  settings: SettingsDocument,
  key: string,
  value: number | boolean,
): void {
  if (key.includes(".")) {
    const [pheno, field] = key.split(".") as [PhenotypeId, MeasureRuleField];
    const rule = settings.measure.ms[pheno];
    if (rule && typeof value === "number") {
      rule[field] = value;
    }
    return;
  }
  const mx = settings.measure.mx as unknown as Record<string, number | boolean>;
  if (key in (settings.measure.mx satisfies DropoutConfig)) {
    mx[key] = value;
  }
}

export function setEnrollmentParamValue(
  enroll: EnrollmentConfig,
  key: keyof EnrollmentConfig,
  value: string | number,
): void {
  const rec = enroll as unknown as Record<string, string | number>;
  rec[key] = value;
}

export function setAnalysisParamValue(
  analysis: AnalysisConfig,
  key: keyof AnalysisConfig,
  value: string | number | boolean,
): void {
  const rec = analysis as unknown as Record<
    string,
    string | number | boolean | null | [number, number]
  >;
  rec[key] = value;
}

export function setInterventionParamValue(
  interv: InterventionConfig,
  key: keyof InterventionConfig,
  value: string | number | boolean,
): void {
  const rec = interv as unknown as Record<string, string | number | boolean>;
  rec[key] = value;
}

export function setMeasurementConfigRule(
  ms: MeasurementConfig,
  pheno: PhenotypeId,
  field: MeasureRuleField,
  value: number,
): void {
  ms[pheno][field] = value;
}

const SELECTION_ALIAS_TO_CANONICAL: Readonly<Record<string, SelectionStrategyId>> = {
  nondemented: "nondem",
  biomarker_negative: "nondem",
  superager: "super",
  maintainer: "maint",
  slope_maintainer: "maint",
  a4_like: "a4",
};

/** Resolve any selection preset or alias to its canonical `SelectionStrategyId`. */
export function getCanonicalSelectionStrategyId(preset: SelectionPresetId): SelectionStrategyId {
  if (preset in SELECTION_ALIAS_TO_CANONICAL) {
    return SELECTION_ALIAS_TO_CANONICAL[preset] ?? "random";
  }
  const found = SELECTION_STRATEGY_SCHEMAS.find((s) => s.id === preset);
  return found ? found.id : "random";
}

/** Look up the `SelectionStrategySchema` for any preset or alias. */
export function getSelectionStrategySchema(preset: SelectionPresetId): SelectionStrategySchema {
  const canonical = getCanonicalSelectionStrategyId(preset);
  const found = SELECTION_STRATEGY_SCHEMAS.find((s) => s.id === canonical);
  if (!found) {
    throw new Error(`Unknown selection strategy: ${preset}`);
  }
  return found;
}

/** Update a strategy-specific criterion inside `settings.select.q[canonical]`. */
export function setSelectionCriteriaValue(
  settings: SettingsDocument,
  preset: SelectionPresetId,
  key: string,
  value: SelectionCriteriaValue,
): void {
  const canonical = getCanonicalSelectionStrategyId(preset);
  const schema = getSelectionStrategySchema(preset);
  const bucket = settings.select.q[canonical] ?? { ...schema.defaults };
  bucket[key] = value;
  settings.select.q[canonical] = bucket;
}

/** Reset a selection strategy's criteria dictionary back to baseline (or schema defaults). */
export function resetSelectionPresetCriteria(
  settings: SettingsDocument,
  preset: SelectionPresetId,
  baseline?: SettingsDocument,
): void {
  const canonical = getCanonicalSelectionStrategyId(preset);
  const schema = getSelectionStrategySchema(preset);
  const baseBucket = baseline?.select.q[canonical] ?? schema.defaults;
  settings.select.q[canonical] = { ...baseBucket };
}

/** Update a single knot (for women, men, or both) on a cohort exposure/birth curve. */
export function setCohortCurveKnot(
  settings: SettingsDocument,
  curveKey: CohortCurveKey,
  sex: "w" | "m" | "both",
  knotIndex: number,
  value: number,
): void {
  const def = COHORT_CURVE_MAP.get(curveKey);
  const curve = settings.world.cohort[curveKey];
  if (!def || !curve || knotIndex < 0 || knotIndex >= curve.w.length) return;
  const clamped = Math.max(0, Math.min(def.max, Number.isFinite(value) ? value : 0));
  const decimals = Math.max(0, -Math.floor(Math.log10(def.step) + 1e-9));
  const snapped = Number((Math.round(clamped / def.step) * def.step).toFixed(decimals));
  if (sex === "w" || sex === "both") {
    curve.w[knotIndex] = snapped;
  }
  if (sex === "m" || sex === "both") {
    curve.m[knotIndex] = snapped;
  }
}

/** Reset a single cohort curve back to baseline (or v104 defaults). */
export function resetCohortCurve(
  settings: SettingsDocument,
  curveKey: CohortCurveKey,
  baseline?: SettingsDocument,
): void {
  const fallback = createDefaultCohortCurves()[curveKey];
  const src = baseline?.world.cohort[curveKey] ?? fallback;
  settings.world.cohort[curveKey] = {
    w: [...src.w],
    m: [...src.m],
  };
}

/** Reset one `WorldParams` field back to baseline. */
export function resetWorldParam(
  settings: SettingsDocument,
  baseline: SettingsDocument,
  key: keyof WorldParams,
): void {
  const p = settings.world.p as unknown as Record<string, number | boolean>;
  const b = baseline.world.p as unknown as Record<string, number | boolean>;
  const val = b[key];
  if (val !== undefined) {
    p[key] = val;
    if (key === "ad" && val === true) settings.world.p.adx = false;
    if (key === "adx" && val === true) settings.world.p.ad = false;
  }
}

/** Reset all parameters in a `WorldParams` UI group (e.g. `ad`, `ad_kinetics`, `aging`, `late`) back to baseline. */
export function resetWorldGroup(
  settings: SettingsDocument,
  baseline: SettingsDocument,
  groupId: string,
): void {
  for (const def of WORLD_PARAM_DEFS) {
    if (resolveWorldUiGroupId(def) === groupId || def.group === groupId) {
      resetWorldParam(settings, baseline, def.key as keyof WorldParams);
    }
  }
}

/** Reset measurement validity/error/practice parameters for a single phenotype back to baseline. */
export function resetMeasurementPhenotype(
  settings: SettingsDocument,
  baseline: SettingsDocument,
  pheno: PhenotypeId,
): void {
  settings.measure.ms[pheno] = { ...baseline.measure.ms[pheno] };
}

/** Reset all visit missingness & dropout parameters (`mx`) back to baseline. */
export function resetDropoutConfig(settings: SettingsDocument, baseline: SettingsDocument): void {
  settings.measure.mx = { ...baseline.measure.mx };
}

export interface ParamDiffEntry {
  readonly scope: "world" | "study";
  readonly section: string;
  readonly group: string;
  readonly key: string;
  readonly label: string;
  readonly baselineValue: string;
  readonly currentValue: string;
  readonly unit?: string;
  readonly revertKind:
    | "worldParam"
    | "worldExt"
    | "cohortCurve"
    | "measureRule"
    | "dropout"
    | "enroll"
    | "selectTop"
    | "selectCriteria"
    | "analysis"
    | "followup"
    | "intervention"
    | "customStage";
  readonly revertTarget: string;
}

export interface SettingsDiffReport {
  readonly entries: readonly ParamDiffEntry[];
  readonly worldDiffCount: number;
  readonly studyDiffCount: number;
  readonly totalDiffCount: number;
}

function fmtDiffVal(val: unknown): string {
  if (val === null) return "none";
  if (val === undefined) return "—";
  if (typeof val === "boolean") return val ? "ON" : "OFF";
  if (typeof val === "number") {
    return Number.isInteger(val) ? String(val) : String(Number(val.toFixed(4)));
  }
  return String(val);
}

/** Compare `current` settings against `baseline` across World, Cohorts, Measurement, Dropout, and Study stages. */
export function computeSettingsDiff(
  current: SettingsDocument,
  baseline: SettingsDocument = createDefaultSettings(),
): SettingsDiffReport {
  const entries: ParamDiffEntry[] = [];

  // 1. World params
  const curP = current.world.p as unknown as Record<string, number | boolean>;
  const baseP = baseline.world.p as unknown as Record<string, number | boolean>;
  for (const def of WORLD_PARAM_DEFS) {
    if (curP[def.key] !== baseP[def.key]) {
      const meta = WORLD_GROUP_META[def.group];
      entries.push({
        scope: "world",
        section: "World Parameters",
        group: meta?.label ?? def.group,
        key: def.key,
        label: def.label,
        baselineValue: fmtDiffVal(baseP[def.key]),
        currentValue: fmtDiffVal(curP[def.key]),
        ...(def.unit ? { unit: def.unit } : {}),
        revertKind: "worldParam",
        revertTarget: def.key,
      });
    }
  }

  // 1b. Custom causal chain extension parameters (`settings.world.ext[chainId]`)
  const extChainIds = new Set<string>([
    ...Object.keys(current.world.ext ?? {}),
    ...Object.keys(baseline.world.ext ?? {}),
  ]);
  for (const chainId of [...extChainIds].sort()) {
    const curBag = current.world.ext?.[chainId] ?? {};
    const baseBag = baseline.world.ext?.[chainId] ?? {};
    const paramKeys = new Set<string>([...Object.keys(curBag), ...Object.keys(baseBag)]);
    for (const key of [...paramKeys].sort()) {
      const curVal = curBag[key];
      const baseVal = baseBag[key];
      if (JSON.stringify(curVal) !== JSON.stringify(baseVal)) {
        entries.push({
          scope: "world",
          section: "Custom Chain",
          group: `ext.${chainId}`,
          key: `ext.${chainId}.${key}`,
          label: `${chainId}.${key}`,
          baselineValue: fmtDiffVal(baseVal),
          currentValue: fmtDiffVal(curVal),
          revertKind: "worldExt",
          revertTarget: `${chainId}:${key}`,
        });
      }
    }
  }

  // 2. Cohort curves
  for (const def of COHORT_CURVE_DEFS) {
    const curC = current.world.cohort[def.key];
    const baseC = baseline.world.cohort[def.key];
    let diffKnots = 0;
    for (let i = 0; i < def.defaultW.length; i++) {
      if (curC.w[i] !== baseC.w[i] || curC.m[i] !== baseC.m[i]) {
        diffKnots++;
      }
    }
    if (diffKnots > 0) {
      entries.push({
        scope: "world",
        section: "Cohort Curves",
        group: def.label,
        key: `cohort.${def.key}`,
        label: `${def.label} curve`,
        baselineValue: "v104 knots",
        currentValue: `${diffKnots} modified knot(s)`,
        ...(def.unit ? { unit: def.unit } : {}),
        revertKind: "cohortCurve",
        revertTarget: def.key,
      });
    }
  }

  // 3. Measurement rules
  for (const spec of MEASUREMENT_PHENOTYPE_SPECS) {
    const curM = current.measure.ms[spec.key];
    const baseM = baseline.measure.ms[spec.key];
    for (const meta of MEASUREMENT_FIELD_META) {
      if (curM[meta.field] !== baseM[meta.field]) {
        entries.push({
          scope: "study",
          section: "Measurement",
          group: spec.label,
          key: `${spec.key}.${meta.field}`,
          label: `${spec.label} — ${meta.label}`,
          baselineValue: fmtDiffVal(baseM[meta.field]),
          currentValue: fmtDiffVal(curM[meta.field]),
          revertKind: "measureRule",
          revertTarget: `${spec.key}.${meta.field}`,
        });
      }
    }
  }

  // 4. Dropout rules
  const curMx = current.measure.mx as unknown as Record<string, number | boolean>;
  const baseMx = baseline.measure.mx as unknown as Record<string, number | boolean>;
  for (const def of DROPOUT_PARAM_DEFS) {
    if (curMx[def.key] !== baseMx[def.key]) {
      entries.push({
        scope: "study",
        section: "Attrition",
        group: "Visit Missingness & Dropout",
        key: def.key,
        label: def.label,
        baselineValue: fmtDiffVal(baseMx[def.key]),
        currentValue: fmtDiffVal(curMx[def.key]),
        ...(def.unit ? { unit: def.unit } : {}),
        revertKind: "dropout",
        revertTarget: def.key,
      });
    }
  }

  // 5. Enrollment
  const curEn = current.enroll as unknown as Record<string, unknown>;
  const baseEn = baseline.enroll as unknown as Record<string, unknown>;
  for (const def of ENROLLMENT_PARAM_DEFS) {
    if (curEn[def.key] !== baseEn[def.key]) {
      entries.push({
        scope: "study",
        section: "Enrollment",
        group: "Enrollment",
        key: `enroll.${def.key}`,
        label: def.label,
        baselineValue: fmtDiffVal(baseEn[def.key]),
        currentValue: fmtDiffVal(curEn[def.key]),
        ...(def.unit ? { unit: def.unit } : {}),
        revertKind: "enroll",
        revertTarget: def.key,
      });
    }
  }

  // 6. Selection top-level & per-strategy criteria
  if (current.select.strat !== baseline.select.strat) {
    entries.push({
      scope: "study",
      section: "Selection",
      group: "Selection",
      key: "select.strat",
      label: "Selection preset",
      baselineValue: baseline.select.strat,
      currentValue: current.select.strat,
      revertKind: "selectTop",
      revertTarget: "strat",
    });
  }
  if (current.select.seed !== baseline.select.seed) {
    entries.push({
      scope: "study",
      section: "Selection",
      group: "Selection",
      key: "select.seed",
      label: "Selection PRNG seed",
      baselineValue: String(baseline.select.seed),
      currentValue: String(current.select.seed),
      revertKind: "selectTop",
      revertTarget: "seed",
    });
  }
  if (current.select.meas !== baseline.select.meas) {
    entries.push({
      scope: "study",
      section: "Selection",
      group: "Selection",
      key: "select.meas",
      label: "Select on measured values",
      baselineValue: fmtDiffVal(baseline.select.meas),
      currentValue: fmtDiffVal(current.select.meas),
      revertKind: "selectTop",
      revertTarget: "meas",
    });
  }

  for (const schema of SELECTION_STRATEGY_SCHEMAS) {
    const curQ = current.select.q[schema.id] ?? {};
    const baseQ = baseline.select.q[schema.id] ?? schema.defaults;
    const keys = new Set([...Object.keys(baseQ), ...Object.keys(curQ)]);
    for (const k of keys) {
      if (curQ[k] !== baseQ[k]) {
        entries.push({
          scope: "study",
          section: "Selection Criteria",
          group: schema.label,
          key: `select.q.${schema.id}.${k}`,
          label: `${schema.id}.${k}`,
          baselineValue: fmtDiffVal(baseQ[k]),
          currentValue: fmtDiffVal(curQ[k]),
          revertKind: "selectCriteria",
          revertTarget: `${schema.id}:${k}`,
        });
      }
    }
  }

  // 7. Analysis & Follow-up
  const curAn = current.analysis as unknown as Record<string, unknown>;
  const baseAn = baseline.analysis as unknown as Record<string, unknown>;
  for (const def of ANALYSIS_PARAM_DEFS) {
    if (curAn[def.key] !== baseAn[def.key]) {
      entries.push({
        scope: "study",
        section: "Analysis",
        group: "Cross-Sectional Analysis",
        key: `analysis.${def.key}`,
        label: def.label,
        baselineValue: fmtDiffVal(baseAn[def.key]),
        currentValue: fmtDiffVal(curAn[def.key]),
        revertKind: "analysis",
        revertTarget: def.key,
      });
    }
  }
  for (const def of FOLLOWUP_PARAM_DEFS) {
    if (curAn[def.key] !== baseAn[def.key]) {
      entries.push({
        scope: "study",
        section: "Follow-up",
        group: "Longitudinal Follow-up",
        key: `followup.${def.key}`,
        label: def.label,
        baselineValue: fmtDiffVal(baseAn[def.key]),
        currentValue: fmtDiffVal(curAn[def.key]),
        ...(def.unit ? { unit: def.unit } : {}),
        revertKind: "followup",
        revertTarget: def.key,
      });
    }
  }

  // 8. Intervention
  const curIv = current.interv as unknown as Record<string, unknown>;
  const baseIv = baseline.interv as unknown as Record<string, unknown>;
  for (const def of INTERVENTION_PARAM_DEFS) {
    if (curIv[def.key] !== baseIv[def.key]) {
      entries.push({
        scope: "study",
        section: "Intervention",
        group: "Intervention Trial",
        key: `interv.${def.key}`,
        label: def.label,
        baselineValue: fmtDiffVal(baseIv[def.key]),
        currentValue: fmtDiffVal(curIv[def.key]),
        ...(def.unit ? { unit: def.unit } : {}),
        revertKind: "intervention",
        revertTarget: def.key,
      });
    }
  }

  // 9. Extensible stage configurations (`settings.stages[stageId]`)
  const stageIds = new Set<string>([
    ...Object.keys(current.stages ?? {}),
    ...Object.keys(baseline.stages ?? {}),
  ]);
  for (const stageId of [...stageIds].sort()) {
    const curStage = current.stages?.[stageId] ?? {};
    const baseStage = baseline.stages?.[stageId] ?? {};
    const paramKeys = new Set<string>([...Object.keys(curStage), ...Object.keys(baseStage)]);
    for (const key of [...paramKeys].sort()) {
      const curVal = curStage[key];
      const baseVal = baseStage[key];
      if (JSON.stringify(curVal) !== JSON.stringify(baseVal)) {
        entries.push({
          scope: "study",
          section: "Custom Stage",
          group: stageId,
          key: `stages.${stageId}.${key}`,
          label: `${stageId}.${key}`,
          baselineValue: fmtDiffVal(baseVal),
          currentValue: fmtDiffVal(curVal),
          revertKind: "customStage",
          revertTarget: `${stageId}:${key}`,
        });
      }
    }
  }

  const worldDiffCount = entries.filter((e) => e.scope === "world").length;
  const studyDiffCount = entries.length - worldDiffCount;
  return {
    entries,
    worldDiffCount,
    studyDiffCount,
    totalDiffCount: entries.length,
  };
}

/** Revert a single parameter entry from `SettingsDiffReport` back to `baseline`. */
export function revertSettingsDiffEntry(
  settings: SettingsDocument,
  baseline: SettingsDocument,
  entry: ParamDiffEntry,
): void {
  switch (entry.revertKind) {
    case "worldParam":
      resetWorldParam(settings, baseline, entry.revertTarget as keyof WorldParams);
      break;
    case "worldExt": {
      const colonIdx = entry.revertTarget.indexOf(":");
      if (colonIdx > 0) {
        const chainId = entry.revertTarget.slice(0, colonIdx);
        const paramKey = entry.revertTarget.slice(colonIdx + 1);
        const baseBag = baseline.world.ext?.[chainId];
        const hasBase = baseBag !== undefined && Object.hasOwn(baseBag, paramKey);
        const nextExt: Record<string, Record<string, string | number | boolean>> = {};
        for (const [cid, bag] of Object.entries(settings.world.ext ?? {})) {
          nextExt[cid] = { ...bag };
        }
        if (hasBase && baseBag[paramKey] !== undefined) {
          const nextBag = { ...(nextExt[chainId] ?? {}), [paramKey]: baseBag[paramKey] };
          nextExt[chainId] = nextBag;
          settings.world.ext = nextExt;
        } else if (nextExt[chainId]) {
          delete nextExt[chainId][paramKey];
          if (Object.keys(nextExt[chainId]).length === 0) {
            delete nextExt[chainId];
          }
          if (Object.keys(nextExt).length === 0) {
            delete settings.world.ext;
          } else {
            settings.world.ext = nextExt;
          }
        }
      }
      break;
    }
    case "cohortCurve":
      resetCohortCurve(settings, entry.revertTarget as CohortCurveKey, baseline);
      break;
    case "measureRule": {
      const [pheno, field] = entry.revertTarget.split(".") as [PhenotypeId, MeasureRuleField];
      settings.measure.ms[pheno][field] = baseline.measure.ms[pheno][field];
      break;
    }
    case "dropout": {
      const cur = settings.measure.mx as unknown as Record<string, number | boolean>;
      const base = baseline.measure.mx as unknown as Record<string, number | boolean>;
      const val = base[entry.revertTarget];
      if (val !== undefined) cur[entry.revertTarget] = val;
      break;
    }
    case "enroll": {
      const cur = settings.enroll as unknown as Record<string, string | number>;
      const base = baseline.enroll as unknown as Record<string, string | number>;
      const val = base[entry.revertTarget];
      if (val !== undefined) cur[entry.revertTarget] = val;
      break;
    }
    case "selectTop": {
      if (entry.revertTarget === "strat") settings.select.strat = baseline.select.strat;
      else if (entry.revertTarget === "seed") settings.select.seed = baseline.select.seed;
      else if (entry.revertTarget === "meas") settings.select.meas = baseline.select.meas;
      break;
    }
    case "selectCriteria": {
      const [stratId, critKey] = entry.revertTarget.split(":");
      if (stratId && critKey) {
        const baseVal = baseline.select.q[stratId]?.[critKey];
        if (baseVal !== undefined && settings.select.q[stratId]) {
          settings.select.q[stratId][critKey] = baseVal;
        }
      }
      break;
    }
    case "analysis":
    case "followup": {
      const cur = settings.analysis as unknown as Record<string, unknown>;
      const base = baseline.analysis as unknown as Record<string, unknown>;
      cur[entry.revertTarget] = base[entry.revertTarget];
      break;
    }
    case "intervention": {
      const cur = settings.interv as unknown as Record<string, unknown>;
      const base = baseline.interv as unknown as Record<string, unknown>;
      cur[entry.revertTarget] = base[entry.revertTarget];
      break;
    }
    case "customStage": {
      const colonIdx = entry.revertTarget.indexOf(":");
      if (colonIdx > 0) {
        const stageId = entry.revertTarget.slice(0, colonIdx);
        const paramKey = entry.revertTarget.slice(colonIdx + 1);
        const baseStage = baseline.stages?.[stageId];
        const hasBase = baseStage !== undefined && Object.hasOwn(baseStage, paramKey);
        if (hasBase) {
          if (!settings.stages) settings.stages = {};
          if (!settings.stages[stageId]) settings.stages[stageId] = {};
          settings.stages[stageId][paramKey] = structuredClone(baseStage[paramKey]);
        } else if (settings.stages?.[stageId]) {
          delete settings.stages[stageId][paramKey];
          if (Object.keys(settings.stages[stageId]).length === 0) {
            delete settings.stages[stageId];
          }
          if (Object.keys(settings.stages).length === 0) {
            delete settings.stages;
          }
        }
      }
      break;
    }
  }
}

/** Read a merged config object for an extensible stage from `settings.stages[stageId]`. */
export function getCustomStageConfig<T extends Record<string, unknown>>(
  settings: SettingsDocument,
  stageId: string,
  defaultConfig: T,
): T {
  const overrides = settings.stages?.[stageId];
  return overrides
    ? ({ ...structuredClone(defaultConfig), ...structuredClone(overrides) } as T)
    : structuredClone(defaultConfig);
}

/** Update a single parameter inside `settings.stages[stageId]`, pruning empty buckets cleanly. */
export function setCustomStageParamValue(
  settings: SettingsDocument,
  stageId: string,
  key: string,
  value: unknown,
): void {
  if (!settings.stages) settings.stages = {};
  if (!settings.stages[stageId]) settings.stages[stageId] = {};
  settings.stages[stageId][key] = structuredClone(value);
}

/** Serialize active BCAS settings to versioned v104-compatible JSON text. */
export function exportSettingsToJsonText(settings: SettingsDocument): string {
  return serializeSettingsJson(settings, { pretty: true, includeTimestamp: true });
}

/** Parse, migrate (v14/v18 -> v19), and validate an uploaded or pasted BCAS JSON settings file. */
export function loadSettingsFromJsonText(jsonText: string): ParsedSettingsResult {
  return parseSettingsJson(jsonText);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Normalize `configs/insights.json` payloads into a strict UI view-model. */
export function normalizeInsightsDocument(raw: unknown): NormalizedInsightsDocument {
  if (!isRecord(raw) || !Array.isArray(raw.entries)) {
    throw new Error("Invalid insights document: expected object with entries array.");
  }

  const entries: NormalizedInsightEntry[] = [];
  for (const item of raw.entries) {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.title !== "string") {
      continue;
    }
    const paragraphsRaw = Array.isArray(item.paragraphs) ? item.paragraphs : [];
    const paragraphs: NormalizedInsightParagraph[] = [];
    for (const pItem of paragraphsRaw) {
      if (typeof pItem === "string") {
        paragraphs.push({ updateDate: null, text: pItem });
      } else if (isRecord(pItem) && typeof pItem.text === "string") {
        paragraphs.push({
          updateDate: typeof pItem.updateDate === "string" ? pItem.updateDate : null,
          text: pItem.text,
        });
      }
    }
    entries.push({
      id: item.id,
      title: item.title,
      capturedDate: typeof item.capturedDate === "string" ? item.capturedDate : null,
      paragraphs,
    });
  }

  return {
    version: typeof raw.version === "number" ? raw.version : 1,
    sourceVersion: typeof raw.sourceVersion === "string" ? raw.sourceVersion : "v104",
    sourceDate: typeof raw.sourceDate === "string" ? raw.sourceDate : "",
    description: typeof raw.description === "string" ? raw.description : "",
    entries,
  };
}
