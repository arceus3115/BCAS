/**
 * Single source of truth for canonical Web UI pipeline stage descriptors.
 * Unifies pipeline rail tabs, panel IDs, inspector scope mapping, and canonical
 * `@bcas/stages` IDs so adding a new stage requires registering one descriptor
 * rather than updating scattered routing maps across `app.ts` and tests.
 */

import type { ParamDef } from "@bcas/core";
import { PIPELINE_STAGES, type PipelineStageId, type PipelineStageMeta } from "./pipeline-icons.ts";

export type WebInspectorScope = "world" | "study";
export type WebStudyCategory =
  | "enrollment"
  | "selection"
  | "measurement"
  | "analysis"
  | "followup"
  | "intervention";

export interface WebStageDescriptor extends PipelineStageMeta {
  /** Canonical stage ID in `@bcas/stages` (`createDefaultStageRegistry()`). */
  readonly canonicalStageId: string;
  /** Default Left Inspector scope when this stage tab is active. */
  readonly inspectorScope: WebInspectorScope | null;
  /** Matching Study Inspector category pill (when `inspectorScope === "study"`). */
  readonly studyCategory?: WebStudyCategory;
  /** Optional stage-scoped "Run" action button ID in the panel header. */
  readonly runButtonId?: string;
  /** Optional parameter schema for extensible stage controls serialized under `settings.stages[canonicalStageId]`. */
  readonly paramsSchema?: readonly ParamDef[];
  /** Optional default config object when serialized under `settings.stages[canonicalStageId]`. */
  readonly defaultConfig?: Readonly<Record<string, unknown>>;
  /** True for the reserved final extensibility slot (`imagine`). */
  readonly isExtensibilitySlot?: boolean;
}

const STAGE_ROUTING_META: Readonly<
  Record<
    PipelineStageId,
    {
      readonly canonicalStageId: string;
      readonly inspectorScope: WebInspectorScope | null;
      readonly studyCategory?: WebStudyCategory;
      readonly runButtonId?: string;
      readonly isExtensibilitySlot?: boolean;
    }
  >
> = {
  world: {
    canonicalStageId: "world",
    inspectorScope: "world",
    runButtonId: "btn-run-world",
  },
  enroll: {
    canonicalStageId: "enrollment",
    inspectorScope: "study",
    studyCategory: "enrollment",
    runButtonId: "btn-run-enroll",
  },
  select: {
    canonicalStageId: "selection",
    inspectorScope: "study",
    studyCategory: "selection",
    runButtonId: "btn-run-select",
  },
  measure: {
    canonicalStageId: "measurement",
    inspectorScope: "study",
    studyCategory: "measurement",
    runButtonId: "btn-run-measure",
  },
  analysis: {
    canonicalStageId: "analysis",
    inspectorScope: "study",
    studyCategory: "analysis",
    runButtonId: "btn-run-analysis",
  },
  follow: {
    canonicalStageId: "followup",
    inspectorScope: "study",
    studyCategory: "followup",
    runButtonId: "btn-run-follow",
  },
  interv: {
    canonicalStageId: "intervention",
    inspectorScope: "study",
    studyCategory: "intervention",
    runButtonId: "btn-run-interv",
  },
  imagine: {
    canonicalStageId: "imagine",
    inspectorScope: null,
    isExtensibilitySlot: true,
  },
};

/** Ordered canonical Web UI pipeline stage descriptors (`imagine` is always final). */
export const WEB_STAGE_DESCRIPTORS: readonly WebStageDescriptor[] = PIPELINE_STAGES.map(
  (stage) => ({
    ...stage,
    ...STAGE_ROUTING_META[stage.id],
  }),
);

const BY_ID = new Map<PipelineStageId, WebStageDescriptor>(
  WEB_STAGE_DESCRIPTORS.map((d) => [d.id, d]),
);
const BY_TAB_ID = new Map<string, WebStageDescriptor>(
  WEB_STAGE_DESCRIPTORS.map((d) => [d.tabId, d]),
);

export function getWebStageById(id: PipelineStageId): WebStageDescriptor | undefined {
  return BY_ID.get(id);
}

export function getWebStageByTabId(tabId: string): WebStageDescriptor | undefined {
  return BY_TAB_ID.get(tabId);
}

export function getStageStudyCategoryMap(): Readonly<Record<string, WebStudyCategory>> {
  const out: Record<string, WebStudyCategory> = {};
  for (const d of WEB_STAGE_DESCRIPTORS) {
    if (d.studyCategory !== undefined) {
      out[d.tabId] = d.studyCategory;
    }
  }
  return out;
}

export function getStageInspectorScopeMap(): Readonly<
  Record<string, { readonly scope: WebInspectorScope; readonly label: string }>
> {
  const out: Record<string, { readonly scope: WebInspectorScope; readonly label: string }> = {};
  for (const d of WEB_STAGE_DESCRIPTORS) {
    if (d.inspectorScope !== null) {
      out[d.tabId] = { scope: d.inspectorScope, label: d.title };
    }
  }
  return out;
}
