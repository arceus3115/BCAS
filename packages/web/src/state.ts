import {
  type AnalysisConfig,
  DROPOUT_PARAM_DEFS,
  type DropoutConfig,
  type EnrollmentConfig,
  type InterventionConfig,
  MEASUREMENT_PARAM_DEFS,
  MEASUREMENT_PHENOTYPE_SPECS,
  type MeasurementConfig,
  type MeasureRuleField,
  type ParamDef,
  type ParsedSettingsResult,
  type PhenotypeId,
  parseSettingsJson,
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
  ad: { section: "chains", label: "AD Cascade (Basic)", toggleKey: "ad" },
  adx: { section: "chains", label: "AD Cascade (Expanded & Kinetics)" },
  cv: { section: "chains", label: "Cardiovascular / WMH", toggleKey: "mets" },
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

/**
 * Derive grouped UI control sections directly from `WORLD_PARAM_DEFS` (zero manual schema duplication).
 */
export function getWorldControlSections(): readonly WorldControlSectionDescriptor[] {
  const grouped = new Map<string, ParamDef[]>();
  for (const def of WORLD_PARAM_DEFS) {
    const existing = grouped.get(def.group);
    if (existing) {
      existing.push(def);
    } else {
      grouped.set(def.group, [def]);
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
