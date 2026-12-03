import type {
  AnalysisVarId,
  InterventionKind,
  LongitudinalVarId,
  PhenotypeId,
  RealityCheckScorecard,
  SettingsDocument,
  Sex,
  WorldConfig,
  WorldEquationsSummary,
} from "@bcas/core";
import type {
  FollowupVisitMeanPoint,
  InterventionVisitMeanPoint,
  SelectionPresetId,
} from "@bcas/stages";

export interface PersonQuickInfo {
  readonly personId: number;
  readonly birthYear: number;
  readonly age: number;
  readonly sex: Sex;
  readonly apoeLabel: string;
  readonly clinicalStage: "CU" | "MCI" | "Dementia";
  readonly amyloidOnsetAge: number | null;
  readonly dementiaOnsetAge: number | null;
  readonly deathAge: number | null;
}

export interface WorldOverviewSummary {
  readonly count: number;
  readonly seed: number;
  readonly studyYear: number;
  readonly worldMs: number;
  readonly checksMs: number;
  readonly livingCount: number;
  readonly femaleLivingPct: number;
  readonly meanAgeLiving: number;
  readonly mciLivingPct: number;
  readonly dementiaLivingPct: number;
  readonly amyloidPosLivingPct: number;
  readonly tauPosLivingPct: number;
  readonly samplePersons: readonly PersonQuickInfo[];
}

export interface LifePoint {
  readonly age: number;
  readonly alive: boolean;
  readonly clinicalStage: number;
  readonly globalCog: number;
  readonly mem: number;
  readonly sem: number;
  readonly spd: number;
  readonly exe: number;
  readonly mot: number;
  readonly mmse: number;
  readonly cdrSb: number;
  readonly amyloidCl: number;
  readonly tauSuvr: number;
  readonly ptau217: number;
  readonly hippocampusMl: number;
  readonly wholeBrainMl: number;
  readonly cortexMm: number;
  readonly wmhMl: number;
}

export type LifeEventKind =
  | "amyloid"
  | "tau"
  | "mci"
  | "dementia"
  | "terminal"
  | "death"
  | "vascular"
  | "wmh"
  | "hippKnee"
  | "late"
  | "cdr1"
  | "cdr2"
  | "cdr3"
  | "superAger"
  | "studyYear";

export interface LifeEventMarker {
  readonly kind: LifeEventKind;
  readonly label: string;
  readonly age: number;
}

export interface EvaluateLifePayload {
  readonly personId: number;
  readonly birthYear: number;
  readonly sex: Sex;
  readonly apoeLabel: string;
  readonly educationYears: number;
  readonly tivMl: number;
  readonly baseAge: number;
  readonly studyYearAge: number | null;
  readonly isSuperAger: boolean;
  readonly rareVariantLabel: string | null;
  readonly sdAt85: Readonly<Record<PhenotypeId, number>>;
  readonly deathAge: number | null;
  readonly amyloidOnsetAge: number | null;
  readonly tauOnsetAge: number | null;
  readonly mciOnsetAge: number | null;
  readonly dementiaOnsetAge: number | null;
  readonly terminalOnsetAge: number | null;
  readonly markers: readonly LifeEventMarker[];
  readonly points: readonly LifePoint[];
}

export interface WorldAgeBinSummary {
  readonly ageMin: number;
  readonly ageMax: number;
  readonly ageMid: number;
  readonly nLiving: number;
  readonly cuPct: number;
  readonly mciPct: number;
  readonly demPct: number;
  readonly amyPosPct: number;
  readonly tauPosPct: number;
}

export interface PhenotypeAgeBinStats {
  readonly ageMid: number;
  readonly n: number;
  readonly mean: number;
  readonly sd: number;
  readonly p10: number;
  readonly p50: number;
  readonly p90: number;
  readonly meanFemale: number;
  readonly meanMale: number;
  readonly meanE4Pos: number;
  readonly meanE4Neg: number;
  readonly meanNonDem: number;
  readonly meanDem: number;
}

export interface SurvivalAgePoint {
  readonly age: number;
  readonly allPct: number;
  readonly femalePct: number;
  readonly malePct: number;
}

export interface WorldPopulationCurves {
  readonly bins: readonly WorldAgeBinSummary[];
  readonly byPhenotype: Readonly<Record<PhenotypeId, readonly PhenotypeAgeBinStats[]>>;
  readonly survival: readonly SurvivalAgePoint[];
}

export interface WorldSpaghettiQuantiles {
  readonly q02: readonly number[];
  readonly q10: readonly number[];
  readonly q50: readonly number[];
  readonly q90: readonly number[];
  readonly q98: readonly number[];
  readonly mean: readonly number[];
}

export const SPAGHETTI_FLAG_BITS = {
  SUPER_AGER: 1 << 0,
  MAINTAINER: 1 << 1,
  SUPER_MAINT: 1 << 2,
  SUPER_NO_AD: 1 << 3,
  APOE_E4: 1 << 4,
  AMY_EARLY_75: 1 << 5,
  DEM_BY_80: 1 << 6,
  VASC_BY_60: 1 << 7,
} as const;

export interface WorldSpaghettiData {
  readonly ageMin: number;
  readonly ageMax: number;
  readonly nAges: number;
  readonly phenotypes: readonly PhenotypeId[];
  readonly aliveCount: readonly number[];
  readonly quantiles: Readonly<Record<PhenotypeId, WorldSpaghettiQuantiles>>;
  readonly sampleCount: number;
  readonly requestedSampleSize: number;
  readonly samplePersonIds: Int32Array;
  readonly sampleDeathAge: Float32Array;
  readonly sampleDementiaAge: Float32Array;
  readonly sampleStudyAge: Int16Array;
  readonly sampleFlags: Uint16Array;
  readonly values: Float32Array;
}

export interface RunWorldPayload {
  readonly overview: WorldOverviewSummary;
  readonly scorecard: RealityCheckScorecard;
  readonly equations: WorldEquationsSummary;
  readonly defaultLife: EvaluateLifePayload;
  readonly populationCurves: WorldPopulationCurves;
  readonly spaghetti: WorldSpaghettiData;
  readonly sdAt85: Readonly<Record<PhenotypeId, number>>;
}

export interface AnalysisSubgroupSummary {
  readonly label: string;
  readonly n: number;
  readonly r: number | null;
  readonly pValue: number | null;
}

export interface AnalysisScatterPoint {
  readonly xTrue: number;
  readonly yTrue: number;
  readonly xMeas: number;
  readonly yMeas: number;
  readonly age: number;
  readonly stage: "CU" | "MCI" | "Dementia";
  readonly bioGroup: "A-T-" | "A+T-" | "A-T+" | "A+T+";
}

export type PipelineCachedStageName =
  | "enrollment"
  | "selection"
  | "measurement"
  | "analysis"
  | "followup"
  | "intervention";

export interface RunPipelinePayload {
  readonly elapsedMs: number;
  readonly recomputedStages: readonly PipelineCachedStageName[];
  readonly enrollment: {
    readonly rec: string;
    readonly livingCount: number;
    readonly enrolledCount: number;
    readonly meanProbability: number;
  };
  readonly selection: {
    readonly preset: SelectionPresetId;
    readonly strategy: string;
    readonly criterionBasis: "true" | "measured";
    readonly targetN: number;
    readonly targetWomenPct: number;
    readonly eligibleCount: number;
    readonly selectedCount: number;
    readonly ageMin: number;
    readonly ageMax: number;
    readonly selectedWomenPct: number;
    readonly selectedMeanAge: number;
    readonly selectedCuPct: number;
    readonly selectedMciPct: number;
    readonly selectedDemPct: number;
    readonly selectedAmyPosPct: number;
    readonly selectedTauPosPct: number;
  };
  readonly measurement: {
    readonly count: number;
    readonly focusPhenotype: PhenotypeId;
    readonly trueMeanFocus: number;
    readonly trueSdFocus: number;
    readonly measuredMeanFocus: number;
    readonly measuredSdFocus: number;
    readonly missRatePct: number;
    readonly dropRatePct: number;
  };
  readonly analysis: {
    readonly xVar: AnalysisVarId;
    readonly yVar: PhenotypeId;
    readonly ageRangeMatched: readonly [number, number];
    readonly truePopulationR: number | null;
    readonly truePopulationN: number;
    readonly trueSampleR: number | null;
    readonly trueSampleN: number;
    readonly measuredSampleR: number | null;
    readonly measuredSampleN: number;
    readonly selectionBiasR: number | null;
    readonly measurementAttenuationR: number | null;
    readonly totalBiasR: number | null;
    readonly attenuationRatio: number | null;
    readonly selectionMeanDeltaY: number;
    readonly measurementMeanDeltaY: number;
    readonly byAgeBand: {
      readonly trueSample: readonly AnalysisSubgroupSummary[];
      readonly measuredSample: readonly AnalysisSubgroupSummary[];
    };
    readonly byBiomarkerStatus: {
      readonly trueBasis: readonly AnalysisSubgroupSummary[];
      readonly measuredBasis: readonly AnalysisSubgroupSummary[];
    };
    readonly scatterPoints: readonly AnalysisScatterPoint[];
  };
  readonly followup: {
    readonly outcome: LongitudinalVarId;
    readonly years: number;
    readonly stepMonths: number;
    readonly visitsPerParticipant: number;
    readonly nWithSlope: number;
    readonly meanMeasuredSlope: number;
    readonly measuredSlopeSd: number;
    readonly meanTrueAttendedSlope: number;
    readonly trueAttendedSlopeSd: number;
    readonly meanTrueAllAliveSlope: number;
    readonly trueAllAliveSlopeSd: number;
    readonly practiceAndErrorBias: number;
    readonly attritionBias: number;
    readonly totalSlopeBias: number;
    readonly attendanceRatePct: number;
    readonly dropoutParticipantPct: number;
    readonly attendance: {
      readonly attendedVisits: number;
      readonly missedVisits: number;
      readonly droppedVisits: number;
      readonly deadVisits: number;
      readonly insufficientVisitsCount: number;
    };
    readonly meanByVisit: readonly FollowupVisitMeanPoint[];
  };
  readonly intervention: {
    readonly kind: InterventionKind;
    readonly efficacy: number;
    readonly share: number;
    readonly outcome: LongitudinalVarId;
    readonly years: number;
    readonly stepMonths: number;
    readonly treatedCount: number;
    readonly controlCount: number;
    readonly meanTreatedObservedSlope: number;
    readonly meanControlObservedSlope: number;
    readonly meanTreatedTrueSlope: number;
    readonly meanControlTrueSlope: number;
    readonly meanCounterfactualTrueSlope: number;
    readonly welchTStat: number | null;
    readonly welchDf: number | null;
    readonly welchPValue: number | null;
    readonly trueWelchTStat: number | null;
    readonly trueWelchPValue: number | null;
    readonly cohensD: number | null;
    readonly pctSlowingVsControl: number | null;
    readonly counterfactualMeanDiffTrue: number;
    readonly counterfactualMeanDiffObserved: number;
    readonly counterfactualObservedPValue: number | null;
    readonly counterfactualTruePValue: number | null;
    readonly meanByVisit: readonly InterventionVisitMeanPoint[];
  };
}

export interface ExportCsvPayload {
  readonly studyyearCsv: string;
  readonly visitsCsv: string;
  readonly dictionaryCsv: string;
  readonly rowCounts: {
    readonly studyyear: number;
    readonly visits: number;
    readonly dictionary: number;
  };
}

export type WorkerRequest =
  | {
      readonly id: number;
      readonly type: "runWorld";
      readonly settings: SettingsDocument;
      readonly spaghettiSampleSize?: number;
    }
  | {
      readonly id: number;
      readonly type: "getWorldSpaghetti";
      readonly sampleSize: number;
    }
  | {
      readonly id: number;
      readonly type: "evaluateLife";
      readonly personId: number;
      readonly minAge?: number;
      readonly maxAge?: number;
    }
  | {
      readonly id: number;
      readonly type: "runPipeline";
      readonly settings: SettingsDocument;
      readonly selectionPreset?: SelectionPresetId;
      readonly fromStage?: PipelineCachedStageName;
    }
  | {
      readonly id: number;
      readonly type: "exportCsv";
      readonly settings: SettingsDocument;
      readonly selectionPreset?: SelectionPresetId;
    }
  | {
      readonly id: number;
      readonly type: "getEquations";
      readonly world: WorldConfig;
    };

export type WorkerResponse =
  | { readonly id: 0; readonly type: "ready" }
  | {
      readonly id: number;
      readonly type: "result";
      readonly action: "runWorld";
      readonly data: RunWorldPayload;
    }
  | {
      readonly id: number;
      readonly type: "result";
      readonly action: "getWorldSpaghetti";
      readonly data: WorldSpaghettiData;
    }
  | {
      readonly id: number;
      readonly type: "result";
      readonly action: "evaluateLife";
      readonly data: EvaluateLifePayload;
    }
  | {
      readonly id: number;
      readonly type: "result";
      readonly action: "runPipeline";
      readonly data: RunPipelinePayload;
    }
  | {
      readonly id: number;
      readonly type: "result";
      readonly action: "exportCsv";
      readonly data: ExportCsvPayload;
    }
  | {
      readonly id: number;
      readonly type: "result";
      readonly action: "getEquations";
      readonly data: WorldEquationsSummary;
    }
  | {
      readonly id: number;
      readonly type: "error";
      readonly action?: WorkerRequest["type"];
      readonly message: string;
    };
