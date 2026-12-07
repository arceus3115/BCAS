import type {
  AnalysisVarId,
  InterventionKind,
  LongitudinalVarId,
  ParamDef,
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
  | "stroke"
  | "lewy"
  | "ftld"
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

export type AnalysisColorMode = "none" | "sex" | "e4" | "bio" | "dem" | "age" | "ses" | "mem";
export type AnalysisViewMode = "age" | "split" | "xy";

export interface AnalysisScatterPoint {
  readonly personId: number;
  readonly xTrue: number;
  readonly yTrue: number;
  readonly xMeas: number;
  readonly yMeas: number;
  readonly xTrueAdj: number;
  readonly yTrueAdj: number;
  readonly xMeasAdj: number;
  readonly yMeasAdj: number;
  readonly age: number;
  readonly sex: "female" | "male";
  readonly apoeE4: number;
  readonly ses: number;
  readonly tiv: number;
  readonly mem: number;
  readonly stage: "CU" | "MCI" | "Dementia";
  readonly bioGroup: "A-T-" | "A+T-" | "A-T+" | "A+T+";
}

export interface AnalysisLinearFit {
  readonly slope: number;
  readonly intercept: number;
  readonly n: number;
  readonly r: number | null;
}

export interface AnalysisSplitGroupStat {
  readonly label: string;
  readonly n: number;
  readonly meanMeas: number | null;
  readonly ciLoMeas: number | null;
  readonly ciHiMeas: number | null;
  readonly meanTrue: number | null;
  readonly ciLoTrue: number | null;
  readonly ciHiTrue: number | null;
  readonly jitterMeas: readonly number[];
  readonly jitterTrue: readonly number[];
}

export interface AnalysisSplitBarGroup {
  readonly ageLabel: string;
  readonly low: AnalysisSplitGroupStat;
  readonly high: AnalysisSplitGroupStat;
  readonly meanAllAliveTrue: number | null;
}

export interface AnalysisSplitSummary {
  readonly enabled: boolean;
  readonly splitByLabel: string;
  readonly thresholdLabel: string;
  readonly interactionPMeas: number | null;
  readonly interactionPTrue: number | null;
  readonly groups: readonly [AnalysisSplitBarGroup, AnalysisSplitBarGroup] | null;
}

export interface AnalysisPopulationTrendPoint {
  readonly age: number;
  readonly meanY: number;
}

export interface FollowupCourseTrace {
  readonly personId: number;
  readonly entryAge: number;
  readonly ageBandLabel: string;
  readonly ages: readonly number[];
  readonly years: readonly number[];
  readonly measVals: readonly (number | null)[];
  readonly trueVals: readonly (number | null)[];
  readonly attended: readonly boolean[];
  readonly slopeMeas: number | null;
  readonly slopeTrue: number | null;
  readonly slopeTrueAll: number | null;
  readonly entryPredictor: number | null;
  readonly dropped: boolean;
  readonly died: boolean;
}

export interface FollowupAgeBandCurve {
  readonly label: string;
  readonly minAge: number;
  readonly maxAge: number;
  readonly nPeople: number;
  readonly points: readonly {
    readonly visitIndex: number;
    readonly yearsFromEntry: number;
    readonly meanAge: number;
    readonly meanMeas: number | null;
    readonly meanTrueAttended: number | null;
    readonly meanTrueAllAlive: number | null;
  }[];
}

export interface FollowupVisitAttendancePct {
  readonly visitIndex: number;
  readonly yearsFromEntry: number;
  readonly scheduledCount: number;
  readonly seenCount: number;
  readonly aliveCount: number;
  readonly seenPct: number;
  readonly alivePct: number;
  readonly leftStudyPct: number;
  readonly missedPct: number;
  readonly deadPct: number;
}

export interface InterventionCourseTrace {
  readonly personId: number;
  readonly arm: "treated" | "control";
  readonly entryAge: number;
  readonly years: readonly number[];
  readonly obsDeltas: readonly (number | null)[];
  readonly trueDeltas: readonly (number | null)[];
  readonly cfObsDeltas: readonly (number | null)[];
  readonly cfTrueDeltas: readonly (number | null)[];
  readonly attended: readonly boolean[];
  readonly slopeObs: number | null;
  readonly slopeTrue: number | null;
  readonly cfSlopeObs: number | null;
  readonly cfSlopeTrue: number | null;
}

export interface InterventionArmStat {
  readonly n: number;
  readonly nWithSlope: number;
  readonly meanSlope: number | null;
  readonly ciLo: number | null;
  readonly ciHi: number | null;
  readonly sdSlope: number | null;
  readonly finalMeanDelta: number | null;
  readonly finalCiLo: number | null;
  readonly finalCiHi: number | null;
  readonly seenAtFinalCount: number;
  readonly seenAtFinalPct: number;
  readonly jitterSlopes: readonly number[];
}

export interface InterventionVisitAttendanceRow {
  readonly visitIndex: number;
  readonly yearsFromEntry: number;
  readonly treatedSeen: number;
  readonly treatedSeenPct: number;
  readonly treatedDroppedPct: number;
  readonly controlSeen: number;
  readonly controlSeenPct: number;
  readonly controlDroppedPct: number;
}

export interface InterventionTreatmentEffect {
  readonly welchDiff: number | null;
  readonly welchCiLo: number | null;
  readonly welchCiHi: number | null;
  readonly welchP: number | null;
  readonly trueWelchDiff: number | null;
  readonly trueWelchP: number | null;
  readonly pctSlowing: number | null;
  readonly cfDiffTrue: number | null;
  readonly cfCiLo: number | null;
  readonly cfCiHi: number | null;
  readonly cfPTrue: number | null;
  readonly cfDiffObs: number | null;
  readonly cfPObs: number | null;
}

export type PipelineCachedStageName =
  | "enrollment"
  | "selection"
  | "measurement"
  | "analysis"
  | "followup"
  | "intervention";

export interface EnrollmentComparisonRow {
  readonly id: string;
  readonly label: string;
  readonly aliveDisplay: string;
  readonly seekersDisplay: string;
  readonly deltaDisplay: string;
  readonly isChanged: boolean;
}

export interface SelectionPlotPoint {
  readonly personId: number;
  readonly age: number;
  readonly tauSuvr: number;
  readonly yTrue: number;
  readonly yMeas: number;
  readonly trueEligible: boolean;
  readonly measEligible: boolean;
  readonly selected: boolean;
  readonly apoeLabel: string;
  readonly sex: Sex;
}

export interface SelectionResilienceFit {
  readonly slope: number;
  readonly intercept: number;
  readonly cutSd: number;
  readonly residSd: number;
}

export interface SelectionMisclassification {
  readonly trueEligibleCount: number;
  readonly measEligibleCount: number;
  readonly fpEligibleCount: number;
  readonly fnEligibleCount: number;
  readonly selectedWrongCount: number;
  readonly jaccardOverlapPct: number;
}

export interface SelectionThresholdLine {
  readonly value: number;
  readonly label: string;
}

export interface MeasurementPhenoRow {
  readonly phenotype: PhenotypeId;
  readonly label: string;
  readonly unit: string;
  readonly rValid: number;
  readonly errSd: number;
  readonly retestR: number | null;
  readonly rWithTrue: number | null;
  readonly mdc95: number | null;
  readonly prac1: number;
  readonly pracCap: number;
  readonly pracHalf: number;
}

export interface MeasurementScatterPoint {
  readonly personId: number;
  readonly age: number;
  readonly sex: Sex;
  readonly trueVal: number;
  readonly measVal: number;
}

export interface PracticeCadenceCurve {
  readonly months: number;
  readonly label: string;
  readonly gains: readonly number[];
}

export interface AttritionCurvePoint {
  readonly visitIndex: number;
  readonly years: number;
  readonly alivePct: number;
  readonly inStudyPct: number;
  readonly seenPct: number;
}

export interface RunPipelinePayload {
  readonly elapsedMs: number;
  readonly recomputedStages: readonly PipelineCachedStageName[];
  readonly enrollment: {
    readonly rec: string;
    readonly livingCount: number;
    readonly enrolledCount: number;
    readonly meanProbability: number;
    readonly comparisonRows: readonly EnrollmentComparisonRow[];
  };
  readonly selection: {
    readonly preset: SelectionPresetId;
    readonly strategy: string;
    readonly criterionBasis: "true" | "measured";
    readonly yVar: PhenotypeId;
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
    readonly resilienceFit: SelectionResilienceFit | null;
    readonly misclassification: SelectionMisclassification | null;
    readonly thresholds: readonly SelectionThresholdLine[];
    readonly points: readonly SelectionPlotPoint[];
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
    readonly applyErrorInAnalysis: boolean;
    readonly applyErrorInFollowup: boolean;
    readonly applyPracticeInFollowup: boolean;
    readonly applyDropoutInFollowup: boolean;
    readonly applyErrorInIntervention: boolean;
    readonly applyPracticeInIntervention: boolean;
    readonly applyDropoutInIntervention: boolean;
    readonly fitSlope: number | null;
    readonly fitIntercept: number | null;
    readonly fitR: number | null;
    readonly retestR: number | null;
    readonly phenoStats: readonly MeasurementPhenoRow[];
    readonly measuredVsTruePoints: readonly MeasurementScatterPoint[];
    readonly practiceCurve: {
      readonly phenotype: PhenotypeId;
      readonly label: string;
      readonly unit: string;
      readonly cap: number;
      readonly halfLife: number;
      readonly test1Gain: number;
      readonly tests: readonly number[];
      readonly cadences: readonly PracticeCadenceCurve[];
    };
    readonly attritionCurve: readonly AttritionCurvePoint[];
    readonly attritionMeanDropDiff: number | null;
  };
  readonly analysis: {
    readonly xVar: AnalysisVarId;
    readonly yVar: PhenotypeId;
    readonly mode: AnalysisViewMode;
    readonly color: AnalysisColorMode;
    readonly meas: boolean;
    readonly fit: boolean;
    readonly truth: boolean;
    readonly adjAge: boolean;
    readonly adjSex: boolean;
    readonly adjTiv: boolean;
    readonly adjE4: boolean;
    readonly gA: readonly [number, number] | null;
    readonly gB: readonly [number, number] | null;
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
    readonly populationFit: AnalysisLinearFit | null;
    readonly sampleTrueFit: AnalysisLinearFit | null;
    readonly sampleMeasFit: AnalysisLinearFit | null;
    readonly splitSummary: AnalysisSplitSummary;
    readonly populationTrendPoints: readonly AnalysisPopulationTrendPoint[];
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
    readonly predictorVar: AnalysisVarId;
    readonly years: number;
    readonly stepMonths: number;
    readonly visitsPerParticipant: number;
    readonly lview: "traj" | "chg";
    readonly ltime: "age" | "years";
    readonly lmeas: boolean;
    readonly lprac: boolean;
    readonly lmean: boolean;
    readonly lfit: boolean;
    readonly ltruth: boolean;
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
    readonly crossSectionalAgeSlope: number | null;
    readonly slopeVsPredictorFitMeas: AnalysisLinearFit | null;
    readonly slopeVsPredictorFitTrue: AnalysisLinearFit | null;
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
    readonly courses: readonly FollowupCourseTrace[];
    readonly ageBandCurves: readonly FollowupAgeBandCurve[];
    readonly visitAttendanceMatrix: readonly FollowupVisitAttendancePct[];
  };
  readonly intervention: {
    readonly kind: InterventionKind;
    readonly efficacy: number;
    readonly share: number;
    readonly seed: number;
    readonly outcome: LongitudinalVarId;
    readonly years: number;
    readonly stepMonths: number;
    readonly view: "traj" | "chg";
    readonly meas: boolean;
    readonly prac: boolean;
    readonly cf: boolean;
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
    readonly courses: readonly InterventionCourseTrace[];
    readonly armStats: {
      readonly treatedObs: InterventionArmStat;
      readonly controlObs: InterventionArmStat;
      readonly treatedTrue: InterventionArmStat;
      readonly controlTrue: InterventionArmStat;
      readonly counterfactualTrue: InterventionArmStat;
    };
    readonly perVisitAttendance: readonly InterventionVisitAttendanceRow[];
    readonly treatmentEffect: InterventionTreatmentEffect;
    readonly plainEnglishSummary: string;
  };
  /** Outputs from registered custom / workspace stages (keyed by canonical stage ID). */
  readonly extraStageOutputs?: Readonly<Record<string, unknown>>;
}

export interface WorkspaceManifest {
  readonly name: string;
  readonly workspaceDir: string;
  readonly manifestVersion?: number;
  readonly standalone?: boolean;
  readonly activePatchId?: string;
  readonly patchDigest?: string;
  readonly attachedLabs?: readonly string[];
  readonly runSlug?: string;
  readonly hypothesis?: string;
  readonly baselinePatch?: Readonly<Record<string, unknown>>;
  readonly chains: readonly string[];
  readonly stages: readonly string[];
  readonly checks: readonly string[];
  readonly insightsUrl?: string | null;
  readonly warnings?: readonly string[];
}

export interface StandaloneBundleData {
  readonly formatVersion: 1;
  readonly generatedAt: string;
  readonly title: string;
  readonly activePatchId: string;
  readonly activePatchDigest?: string;
  readonly bundleDigest: string;
  readonly attachedLabs: readonly string[];
  readonly runSlug?: string;
  readonly hypothesis?: string;
  readonly baselineSettings: SettingsDocument;
  readonly insights: unknown;
  readonly workspaceManifest: WorkspaceManifest;
  readonly patchSnapshot?: Readonly<Record<string, unknown>>;
}

export interface WorkspaceCustomChainInfo {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly paramsSchema: readonly ParamDef[];
  readonly extraChannels: readonly {
    readonly id: string;
    readonly label: string;
    readonly unit: string;
    readonly basis: string;
    readonly citation?: string;
  }[];
}

export interface WorkspaceCustomStageInfo {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly dependsOn: readonly string[];
  readonly paramsSchema: readonly ParamDef[];
  readonly defaultConfig: Readonly<Record<string, unknown>>;
}

export interface WorkspaceCustomCheckInfo {
  readonly id: string;
  readonly label: string;
  readonly target: string;
  readonly unit: string;
  readonly basis?: string;
  readonly source?: string;
}

export interface WorkspaceLoadedPayload {
  readonly name: string;
  readonly workspaceDir: string;
  readonly manifestVersion: number;
  readonly baselinePatch?: Readonly<Record<string, unknown>>;
  readonly insightsUrl?: string | null;
  readonly customChains: readonly WorkspaceCustomChainInfo[];
  readonly customStages: readonly WorkspaceCustomStageInfo[];
  readonly customChecks: readonly WorkspaceCustomCheckInfo[];
  readonly warnings: readonly string[];
}

export type AggregateChainId =
  | "aging"
  | "mets"
  | "stroke"
  | "ad"
  | "adx"
  | "late"
  | "lewy"
  | "ftld"
  | "part"
  | "sleep"
  | "engage";

export type AggregatePhenoKey = Exclude<PhenotypeId, "tiv">;

export interface AggregateCausalPayload {
  readonly ages: readonly number[];
  readonly selectedChains: readonly AggregateChainId[];
  readonly worldActiveChains: readonly AggregateChainId[];
  readonly cogFloor: number;
  readonly sdAt85: Readonly<Record<PhenotypeId, number>>;
  readonly withChains: Readonly<Record<AggregatePhenoKey, readonly number[]>>;
  readonly withoutChains: Readonly<Record<AggregatePhenoKey, readonly number[]>>;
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
    }
  | {
      readonly id: number;
      readonly type: "evaluateAggregateChains";
      readonly chains: readonly AggregateChainId[];
    }
  | {
      readonly id: number;
      readonly type: "loadWorkspace";
      readonly manifest: WorkspaceManifest;
    };

export type WorkerResponse =
  | { readonly id: 0; readonly type: "ready" }
  | {
      readonly id: number;
      readonly type: "result";
      readonly action: "loadWorkspace";
      readonly data: WorkspaceLoadedPayload;
    }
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
      readonly type: "result";
      readonly action: "evaluateAggregateChains";
      readonly data: AggregateCausalPayload;
    }
  | {
      readonly id: number;
      readonly type: "error";
      readonly action?: WorkerRequest["type"];
      readonly message: string;
    };
