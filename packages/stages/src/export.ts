/**
 * Built-in Stage 8 (`export`) — Generates RFC 4180 CSV strings (`studyyear.csv`,
 * `visits.csv`, `dictionary.csv`) covering demographics, genetics, baseline traits,
 * event onset ages, clinical staging, all 15 true & measured phenotypes, and longitudinal
 * follow-up visits for the selected study cohort.
 */

import {
  ClinicalStageCode,
  cdrStageCodeToLabel,
  getVisitAttendanceLabel,
  MEASUREMENT_SPEC_MAP,
  type ParamDef,
  PHENOTYPE_IDS,
  type PhenotypeId,
  type ValidationIssue,
  VisitAttendanceCode,
} from "@bcas/core";
import type { EnrollmentStageOutput } from "./enrollment.ts";
import type { FollowupStageOutput } from "./followup.ts";
import type { MeasurementStageOutput } from "./measurement.ts";
import { type StageContext, type StagePlugin, validateObjectAgainstSchema } from "./registry.ts";
import type { SelectionStageOutput } from "./selection.ts";
import type { WorldStageOutput } from "./world.ts";

export interface ExportStageConfig {
  readonly includeMissingAsEmpty: boolean;
  readonly precision: number;
}

export interface ExportStageOutput {
  readonly studyyearCsv: string;
  readonly visitsCsv: string;
  readonly dictionaryCsv: string;
  readonly rowCounts: {
    readonly studyyear: number;
    readonly visits: number;
    readonly dictionary: number;
  };
  readonly columns: {
    readonly studyyear: readonly string[];
    readonly visits: readonly string[];
    readonly dictionary: readonly string[];
  };
  readonly summary: Record<string, number | string | boolean>;
}

const DEFAULT_EXPORT_CONFIG: ExportStageConfig = {
  includeMissingAsEmpty: true,
  precision: 6,
};

export const EXPORT_PARAM_DEFS: readonly ParamDef[] = [
  {
    key: "includeMissingAsEmpty",
    label: "Format missing values as empty cells",
    type: "boolean",
    group: "export",
    default: true,
    description: 'When true, NaN/missing measurements export as "" rather than "NA".',
  },
  {
    key: "precision",
    label: "Decimal precision",
    type: "number",
    group: "export",
    default: 6,
    min: 1,
    max: 12,
    step: 1,
    integer: true,
    description: "Maximum fractional digits serialized for floating-point CSV cells.",
  },
];

const APOE_LABELS = ["e2/e2", "e2/e3", "e2/e4", "e3/e3", "e3/e4", "e4/e4"] as const;
const CLINICAL_LABELS = ["CU", "MCI", "Dementia"] as const;
const INTEGER_PHENOTYPES: ReadonlySet<PhenotypeId> = new Set(["mmse"]);

interface DictionaryColumnSpec {
  readonly column: string;
  readonly type: "integer" | "number" | "string" | "boolean";
  readonly unit: string;
  readonly scale: string;
  readonly truthBasis: "metadata" | "true" | "measured" | "derived";
  readonly description: string;
}

function escapeCsvCell(raw: string): string {
  if (raw.includes(",") || raw.includes('"') || raw.includes("\n") || raw.includes("\r")) {
    return `"${raw.replaceAll('"', '""')}"`;
  }
  return raw;
}

function formatNumber(
  val: number,
  precision: number,
  missingToken: string,
  integer = false,
): string {
  if (!Number.isFinite(val)) return missingToken;
  if (integer || Number.isInteger(val)) {
    return String(Math.round(val));
  }
  return Number(val.toFixed(precision)).toString();
}

function clinicalStageLabel(code: number): string {
  if (code === ClinicalStageCode.DEMENTIA) return CLINICAL_LABELS[2];
  if (code === ClinicalStageCode.MCI) return CLINICAL_LABELS[1];
  return CLINICAL_LABELS[0];
}

function buildPhenotypeColumnSpecs(truthBasis: "true" | "measured"): DictionaryColumnSpec[] {
  const prefix = truthBasis === "true" ? "true_" : "meas_";
  return PHENOTYPE_IDS.map((pheno) => {
    const spec = MEASUREMENT_SPEC_MAP.get(pheno);
    const label = spec?.label ?? pheno;
    const unit = spec?.unit ?? "";
    return {
      column: `${prefix}${pheno}`,
      type: INTEGER_PHENOTYPES.has(pheno) ? "integer" : "number",
      unit,
      scale: pheno === "ptau" || pheno === "wmh" ? "positive" : "linear",
      truthBasis,
      description: `${truthBasis === "true" ? "Error-free latent true" : "Downstream measured"} ${label} (${unit}).`,
    };
  });
}

const STUDYYEAR_BASE_SPECS: readonly DictionaryColumnSpec[] = [
  {
    column: "person_id",
    type: "integer",
    unit: "id",
    scale: "nominal",
    truthBasis: "metadata",
    description: "Zero-based unique simulated individual identifier.",
  },
  {
    column: "birth_year",
    type: "integer",
    unit: "year",
    scale: "interval",
    truthBasis: "true",
    description: "Simulated calendar year of birth.",
  },
  {
    column: "study_year",
    type: "integer",
    unit: "year",
    scale: "interval",
    truthBasis: "metadata",
    description: "Target cross-sectional study calendar year.",
  },
  {
    column: "age",
    type: "integer",
    unit: "years",
    scale: "ratio",
    truthBasis: "true",
    description: "Participant age at study_year.",
  },
  {
    column: "sex",
    type: "string",
    unit: "category",
    scale: "nominal",
    truthBasis: "true",
    description: "Biological sex (female or male).",
  },
  {
    column: "alive",
    type: "integer",
    unit: "flag",
    scale: "binary",
    truthBasis: "true",
    description: "Living indicator at study_year (1 = alive, 0 = deceased).",
  },
  {
    column: "enrollment_prob",
    type: "number",
    unit: "probability",
    scale: "ratio",
    truthBasis: "derived",
    description: "Enrollment probability from recruitment setting and group filters.",
  },
  {
    column: "selection_strategy",
    type: "string",
    unit: "category",
    scale: "nominal",
    truthBasis: "metadata",
    description: "Cohort selection strategy/preset identifier.",
  },
  {
    column: "criterion_basis",
    type: "string",
    unit: "category",
    scale: "nominal",
    truthBasis: "metadata",
    description: 'Scale used for selection criteria ("true" or "measured").',
  },
  {
    column: "apoe_genotype",
    type: "string",
    unit: "genotype",
    scale: "nominal",
    truthBasis: "true",
    description: "APOE genotype (e2/e2 through e4/e4).",
  },
  {
    column: "apoe_e4",
    type: "integer",
    unit: "alleles",
    scale: "ordinal",
    truthBasis: "true",
    description: "Count of APOE epsilon-4 alleles (0, 1, or 2).",
  },
  {
    column: "apoe_e2",
    type: "integer",
    unit: "alleles",
    scale: "ordinal",
    truthBasis: "true",
    description: "Count of APOE epsilon-2 alleles (0, 1, or 2).",
  },
  {
    column: "prs",
    type: "number",
    unit: "SD",
    scale: "interval",
    truthBasis: "true",
    description: "Polygenic risk score z-score.",
  },
  {
    column: "rare_variant",
    type: "integer",
    unit: "code",
    scale: "nominal",
    truthBasis: "true",
    description: "Autosomal dominant AD variant code (0=none, 1=PSEN1, 2=APP, 3=PSEN2).",
  },
  {
    column: "family_ses",
    type: "number",
    unit: "SD",
    scale: "interval",
    truthBasis: "true",
    description: "Family socioeconomic status z-score.",
  },
  {
    column: "childhood_ability",
    type: "number",
    unit: "SD",
    scale: "interval",
    truthBasis: "true",
    description: "Childhood cognitive ability z-score.",
  },
  {
    column: "education_level",
    type: "integer",
    unit: "level",
    scale: "ordinal",
    truthBasis: "true",
    description: "Educational attainment category (0=<HS, 1=HS, 2=Some college, 3=Bachelor+).",
  },
  {
    column: "education_years",
    type: "number",
    unit: "years",
    scale: "ratio",
    truthBasis: "true",
    description: "Years of schooling assigned from birth-cohort CPS tables.",
  },
  {
    column: "resistance",
    type: "number",
    unit: "SD",
    scale: "interval",
    truthBasis: "true",
    description: "Latent resistance trait against pathology onset.",
  },
  {
    column: "resilience",
    type: "number",
    unit: "SD",
    scale: "interval",
    truthBasis: "true",
    description: "Latent resilience trait buffering brain/cognitive toll.",
  },
  {
    column: "maintenance",
    type: "number",
    unit: "SD",
    scale: "interval",
    truthBasis: "true",
    description: "Latent brain maintenance trait slowing normal aging.",
  },
  {
    column: "sleep_trait",
    type: "number",
    unit: "SD",
    scale: "interval",
    truthBasis: "true",
    description: "Baseline poor-sleep trait z-score.",
  },
  {
    column: "engagement_trait",
    type: "number",
    unit: "SD",
    scale: "interval",
    truthBasis: "true",
    description: "Baseline cognitive/lifestyle engagement trait z-score.",
  },
  {
    column: "death_age",
    type: "number",
    unit: "years",
    scale: "ratio",
    truthBasis: "true",
    description: "Simulated age at death.",
  },
  {
    column: "amyloid_onset_age",
    type: "number",
    unit: "years",
    scale: "ratio",
    truthBasis: "true",
    description: "Age at amyloid cascade onset (empty if never).",
  },
  {
    column: "tau_onset_age",
    type: "number",
    unit: "years",
    scale: "ratio",
    truthBasis: "true",
    description: "Age at tau PET positivity >= 1.30 SUVR (empty if never).",
  },
  {
    column: "late_onset_age",
    type: "number",
    unit: "years",
    scale: "ratio",
    truthBasis: "true",
    description: "Age at LATE pathology onset (empty if never).",
  },
  {
    column: "cv_risk_onset_age",
    type: "number",
    unit: "years",
    scale: "ratio",
    truthBasis: "true",
    description: "Age at vascular risk onset (empty if never).",
  },
  {
    column: "wmh_onset_age",
    type: "number",
    unit: "years",
    scale: "ratio",
    truthBasis: "true",
    description: "Age at WMH lesion onset (empty if never).",
  },
  {
    column: "stroke_onset_age",
    type: "number",
    unit: "years",
    scale: "ratio",
    truthBasis: "true",
    description: "Age at acute clinical stroke onset (empty if never).",
  },
  {
    column: "lewy_onset_age",
    type: "number",
    unit: "years",
    scale: "ratio",
    truthBasis: "true",
    description: "Age at Lewy body (alpha-synuclein) pathology onset (empty if never).",
  },
  {
    column: "early_non_ad_onset_age",
    type: "number",
    unit: "years",
    scale: "ratio",
    truthBasis: "true",
    description: "Age at FTLD / early-onset non-AD dementia onset (empty if never).",
  },
  {
    column: "mci_onset_age",
    type: "number",
    unit: "years",
    scale: "ratio",
    truthBasis: "true",
    description: "Age at first MCI threshold crossing (empty if never).",
  },
  {
    column: "dementia_onset_age",
    type: "number",
    unit: "years",
    scale: "ratio",
    truthBasis: "true",
    description: "Age at dementia conversion (empty if never).",
  },
  {
    column: "clinical_stage",
    type: "string",
    unit: "category",
    scale: "ordinal",
    truthBasis: "true",
    description: "True clinical stage (CU, MCI, Dementia).",
  },
  {
    column: "cdr_stage",
    type: "string",
    unit: "category",
    scale: "ordinal",
    truthBasis: "true",
    description: "True global CDR stage label.",
  },
  {
    column: "dementia_flag",
    type: "integer",
    unit: "flag",
    scale: "binary",
    truthBasis: "true",
    description: "True dementia indicator at study_year (1/0).",
  },
  {
    column: "vascular_risk_flag",
    type: "integer",
    unit: "flag",
    scale: "binary",
    truthBasis: "true",
    description: "True vascular risk indicator at study_year (1/0).",
  },
  {
    column: "late_flag",
    type: "integer",
    unit: "flag",
    scale: "binary",
    truthBasis: "true",
    description: "True LATE pathology indicator at study_year (1/0).",
  },
  {
    column: "stroke_flag",
    type: "integer",
    unit: "flag",
    scale: "binary",
    truthBasis: "true",
    description: "True clinical stroke history indicator at study_year (1/0).",
  },
  {
    column: "lewy_flag",
    type: "integer",
    unit: "flag",
    scale: "binary",
    truthBasis: "true",
    description: "True Lewy body pathology indicator at study_year (1/0).",
  },
  {
    column: "early_non_ad_flag",
    type: "integer",
    unit: "flag",
    scale: "binary",
    truthBasis: "true",
    description: "True FTLD / early-onset non-AD indicator at study_year (1/0).",
  },
  {
    column: "global_cog",
    type: "number",
    unit: "SD",
    scale: "interval",
    truthBasis: "true",
    description: "True unfloored global cognition composite g = (mem + spd + exe)/3.",
  },
];

const VISITS_BASE_SPECS: readonly DictionaryColumnSpec[] = [
  {
    column: "person_id",
    type: "integer",
    unit: "id",
    scale: "nominal",
    truthBasis: "metadata",
    description: "Zero-based unique simulated individual identifier.",
  },
  {
    column: "visit_index",
    type: "integer",
    unit: "index",
    scale: "ordinal",
    truthBasis: "metadata",
    description: "Zero-based scheduled longitudinal visit index.",
  },
  {
    column: "years_from_entry",
    type: "number",
    unit: "years",
    scale: "ratio",
    truthBasis: "metadata",
    description: "Elapsed years since baseline study_year visit.",
  },
  {
    column: "calendar_year",
    type: "number",
    unit: "year",
    scale: "interval",
    truthBasis: "metadata",
    description: "Scheduled calendar year of the visit.",
  },
  {
    column: "age",
    type: "number",
    unit: "years",
    scale: "ratio",
    truthBasis: "true",
    description: "Participant age at scheduled visit.",
  },
  {
    column: "sex",
    type: "string",
    unit: "category",
    scale: "nominal",
    truthBasis: "true",
    description: "Biological sex (female or male).",
  },
  {
    column: "status",
    type: "string",
    unit: "category",
    scale: "nominal",
    truthBasis: "derived",
    description: "Visit attendance outcome (attended, missed, dropped, dead).",
  },
  {
    column: "attended",
    type: "integer",
    unit: "flag",
    scale: "binary",
    truthBasis: "derived",
    description: "Indicator whether the visit was attended (1) or not (0).",
  },
  {
    column: "alive",
    type: "integer",
    unit: "flag",
    scale: "binary",
    truthBasis: "true",
    description: "True vital status at visit age (1 = alive, 0 = deceased).",
  },
  {
    column: "clinical_stage",
    type: "string",
    unit: "category",
    scale: "ordinal",
    truthBasis: "true",
    description: "True clinical stage at visit (CU, MCI, Dementia).",
  },
  {
    column: "cdr_stage",
    type: "string",
    unit: "category",
    scale: "ordinal",
    truthBasis: "true",
    description: "True global CDR stage at visit.",
  },
  {
    column: "dementia_flag",
    type: "integer",
    unit: "flag",
    scale: "binary",
    truthBasis: "true",
    description: "True dementia status at visit (1/0).",
  },
  {
    column: "global_cog",
    type: "number",
    unit: "SD",
    scale: "interval",
    truthBasis: "true",
    description: "True unfloored global cognition composite at visit.",
  },
];

const DICTIONARY_COLUMNS = [
  "table",
  "column",
  "type",
  "unit",
  "scale",
  "truth_basis",
  "description",
] as const;

export const exportStage: StagePlugin<ExportStageConfig, ExportStageOutput> = {
  id: "export",
  label: "Export",
  dependsOn: ["world", "enrollment", "selection", "measurement", "followup"],
  defaultConfig: { ...DEFAULT_EXPORT_CONFIG },
  paramsSchema: EXPORT_PARAM_DEFS,
  validateConfig(config: unknown): ValidationIssue[] {
    return validateObjectAgainstSchema(config, EXPORT_PARAM_DEFS, "Export");
  },
  execute(ctx: StageContext, config: ExportStageConfig): ExportStageOutput {
    const { world } = ctx.getData<WorldStageOutput>("world");
    const enrollment = ctx.getData<EnrollmentStageOutput>("enrollment");
    const selection = ctx.getData<SelectionStageOutput>("selection");
    const measurement = ctx.getData<MeasurementStageOutput>("measurement");
    const followup = ctx.getData<FollowupStageOutput>("followup");

    const precision = config.precision;
    const missingToken = config.includeMissingAsEmpty ? "" : "NA";
    const snap = world.snapshot;
    const pop = world.population;

    const truePhenoSpecs = buildPhenotypeColumnSpecs("true");
    const measPhenoSpecs = buildPhenotypeColumnSpecs("measured");
    const extraChannelIds = Object.keys(snap.extraChannels);
    const extraSpecs: DictionaryColumnSpec[] = extraChannelIds.map((channelId) => {
      const chMeta = world.extraChannelSpecs?.[channelId];
      return {
        column: `true_${channelId}`,
        type: "number",
        unit: chMeta?.unit ?? "",
        scale: "linear",
        truthBasis: "true",
        description: chMeta?.description ?? `Custom biological channel "${channelId}".`,
      };
    });
    const studyyearSpecs = [
      ...STUDYYEAR_BASE_SPECS,
      ...truePhenoSpecs,
      ...measPhenoSpecs,
      ...extraSpecs,
    ];
    const visitsSpecs = [...VISITS_BASE_SPECS, ...truePhenoSpecs, ...measPhenoSpecs, ...extraSpecs];

    // 1. studyyear.csv
    const studyLines: string[] = [studyyearSpecs.map((s) => escapeCsvCell(s.column)).join(",")];
    const personIds = selection.selectedIds;

    for (let k = 0; k < personIds.length; k++) {
      const id = personIds[k] ?? 0;
      const isFemale = pop.sex[id] === 1;
      const row: string[] = [
        String(id),
        String(pop.birthYear[id] ?? 0),
        String(world.studyYear),
        String(snap.ageAtStudyYear[id] ?? -1),
        isFemale ? "female" : "male",
        String(snap.aliveAtStudyYear[id] ?? 0),
        formatNumber(enrollment.probabilities[id] ?? 0, precision, missingToken),
        selection.preset,
        selection.criterionBasis,
        APOE_LABELS[pop.apoeGenotype[id] ?? 3] ?? "e3/e3",
        String(pop.apoeE4[id] ?? 0),
        String(pop.apoeE2[id] ?? 0),
        formatNumber(pop.prs[id] ?? 0, precision, missingToken),
        String(pop.rareVariant[id] ?? 0),
        formatNumber(pop.familySes[id] ?? 0, precision, missingToken),
        formatNumber(pop.childhoodAbility[id] ?? 0, precision, missingToken),
        String(pop.educationLevel[id] ?? 0),
        formatNumber(pop.educationYears[id] ?? 0, precision, missingToken),
        formatNumber(pop.resistance[id] ?? 0, precision, missingToken),
        formatNumber(pop.resilience[id] ?? 0, precision, missingToken),
        formatNumber(pop.maintenance[id] ?? 0, precision, missingToken),
        formatNumber(pop.sleepTrait[id] ?? 0, precision, missingToken),
        formatNumber(pop.engagementTrait[id] ?? 0, precision, missingToken),
        formatNumber(pop.deathAge[id] ?? Number.NaN, precision, missingToken),
        formatNumber(pop.amyloidOnsetAge[id] ?? Number.NaN, precision, missingToken),
        formatNumber(pop.tauOnsetAge[id] ?? Number.NaN, precision, missingToken),
        formatNumber(pop.lateOnsetAge[id] ?? Number.NaN, precision, missingToken),
        formatNumber(pop.cvRiskOnsetAge[id] ?? Number.NaN, precision, missingToken),
        formatNumber(pop.wmhOnsetAge[id] ?? Number.NaN, precision, missingToken),
        formatNumber(pop.strokeOnsetAge[id] ?? Number.NaN, precision, missingToken),
        formatNumber(pop.lewyOnsetAge[id] ?? Number.NaN, precision, missingToken),
        formatNumber(pop.earlyNonAdOnsetAge[id] ?? Number.NaN, precision, missingToken),
        formatNumber(pop.mciOnsetAge[id] ?? Number.NaN, precision, missingToken),
        formatNumber(pop.dementiaOnsetAge[id] ?? Number.NaN, precision, missingToken),
        clinicalStageLabel(snap.clinicalStage[id] ?? 0),
        cdrStageCodeToLabel(snap.cdrStage[id] ?? 0),
        String(snap.dementiaFlag[id] ?? 0),
        String(snap.vascularRiskFlag[id] ?? 0),
        String(snap.lateFlag[id] ?? 0),
        String(snap.strokeFlag[id] ?? 0),
        String(snap.lewyFlag[id] ?? 0),
        String(snap.earlyNonAdFlag[id] ?? 0),
        formatNumber(snap.globalCog[id] ?? Number.NaN, precision, missingToken),
      ];

      for (let pIdx = 0; pIdx < PHENOTYPE_IDS.length; pIdx++) {
        const pheno = PHENOTYPE_IDS[pIdx];
        if (!pheno) continue;
        row.push(
          formatNumber(
            measurement.trueValues[pheno][k] ?? Number.NaN,
            precision,
            missingToken,
            INTEGER_PHENOTYPES.has(pheno),
          ),
        );
      }
      for (let pIdx = 0; pIdx < PHENOTYPE_IDS.length; pIdx++) {
        const pheno = PHENOTYPE_IDS[pIdx];
        if (!pheno) continue;
        row.push(
          formatNumber(
            measurement.measured.byPhenotype[pheno][k] ?? Number.NaN,
            precision,
            missingToken,
            INTEGER_PHENOTYPES.has(pheno),
          ),
        );
      }
      for (let cIdx = 0; cIdx < extraChannelIds.length; cIdx++) {
        const chId = extraChannelIds[cIdx];
        if (!chId) continue;
        row.push(
          formatNumber(snap.extraChannels[chId]?.[id] ?? Number.NaN, precision, missingToken),
        );
      }

      studyLines.push(row.map(escapeCsvCell).join(","));
    }

    // 2. visits.csv
    const visitLines: string[] = [visitsSpecs.map((s) => escapeCsvCell(s.column)).join(",")];
    const dtYears = followup.stepMonths / 12;
    let visitDataRows = 0;

    for (let k = 0; k < followup.trueCohort.count; k++) {
      const traj = followup.trueCohort.trajectories[k];
      const meas = followup.measuredVisits.byPerson[k];
      if (!traj || !meas) continue;
      const id = traj.personId;
      const sexLabel = pop.sex[id] === 1 ? "female" : "male";

      for (let v = 0; v < traj.ages.length; v++) {
        const yearsFromEntry = v * dtYears;
        const calYear = world.studyYear + yearsFromEntry;
        const statusCode = meas.statusCodes[v] ?? VisitAttendanceCode.DEAD;
        const statusLabel = getVisitAttendanceLabel(statusCode);
        const attendedFlag = statusCode === VisitAttendanceCode.ATTENDED ? "1" : "0";
        const aliveFlag = traj.alive[v] ?? 0;

        const row: string[] = [
          String(id),
          String(v),
          formatNumber(yearsFromEntry, precision, missingToken),
          formatNumber(calYear, precision, missingToken),
          formatNumber(traj.ages[v] ?? Number.NaN, precision, missingToken),
          sexLabel,
          statusLabel,
          attendedFlag,
          String(aliveFlag),
          aliveFlag === 1 ? clinicalStageLabel(traj.clinicalStage[v] ?? 0) : missingToken,
          aliveFlag === 1 ? cdrStageCodeToLabel(traj.cdrStage[v] ?? 0) : missingToken,
          aliveFlag === 1 ? String(traj.dementiaFlag[v] ?? 0) : missingToken,
          formatNumber(traj.globalCog[v] ?? Number.NaN, precision, missingToken),
        ];

        for (let pIdx = 0; pIdx < PHENOTYPE_IDS.length; pIdx++) {
          const pheno = PHENOTYPE_IDS[pIdx];
          if (!pheno) continue;
          row.push(
            formatNumber(
              traj.byPhenotype[pheno][v] ?? Number.NaN,
              precision,
              missingToken,
              INTEGER_PHENOTYPES.has(pheno),
            ),
          );
        }
        for (let pIdx = 0; pIdx < PHENOTYPE_IDS.length; pIdx++) {
          const pheno = PHENOTYPE_IDS[pIdx];
          if (!pheno) continue;
          row.push(
            formatNumber(
              meas.byPhenotype[pheno][v] ?? Number.NaN,
              precision,
              missingToken,
              INTEGER_PHENOTYPES.has(pheno),
            ),
          );
        }
        for (let cIdx = 0; cIdx < extraChannelIds.length; cIdx++) {
          const chId = extraChannelIds[cIdx];
          if (!chId) continue;
          row.push(
            formatNumber(traj.extraChannels[chId]?.[v] ?? Number.NaN, precision, missingToken),
          );
        }

        visitLines.push(row.map(escapeCsvCell).join(","));
        visitDataRows++;
      }
    }

    // 3. dictionary.csv
    const dictLines: string[] = [DICTIONARY_COLUMNS.join(",")];
    for (const spec of studyyearSpecs) {
      dictLines.push(
        [
          "studyyear.csv",
          spec.column,
          spec.type,
          spec.unit,
          spec.scale,
          spec.truthBasis,
          spec.description,
        ]
          .map(escapeCsvCell)
          .join(","),
      );
    }
    for (const spec of visitsSpecs) {
      dictLines.push(
        [
          "visits.csv",
          spec.column,
          spec.type,
          spec.unit,
          spec.scale,
          spec.truthBasis,
          spec.description,
        ]
          .map(escapeCsvCell)
          .join(","),
      );
    }

    const dictionaryRowCount = studyyearSpecs.length + visitsSpecs.length;

    return {
      studyyearCsv: studyLines.join("\n"),
      visitsCsv: visitLines.join("\n"),
      dictionaryCsv: dictLines.join("\n"),
      rowCounts: {
        studyyear: personIds.length,
        visits: visitDataRows,
        dictionary: dictionaryRowCount,
      },
      columns: {
        studyyear: studyyearSpecs.map((s) => s.column),
        visits: visitsSpecs.map((s) => s.column),
        dictionary: [...DICTIONARY_COLUMNS],
      },
      summary: {
        studyyearRows: personIds.length,
        visitsRows: visitDataRows,
        dictionaryRows: dictionaryRowCount,
        studyyearColumns: studyyearSpecs.length,
        visitsColumns: visitsSpecs.length,
      },
    };
  },
};
