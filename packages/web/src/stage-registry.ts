/**
 * Single source of truth for canonical Web UI pipeline stage descriptors.
 * Unifies pipeline rail tabs, panel IDs, inspector scope mapping, and canonical
 * `@bcas/stages` IDs so adding a new stage requires registering one descriptor
 * rather than updating scattered routing maps across `app.ts` and tests.
 */

import type { ParamDef, SettingsDocument } from "@bcas/core";
import { PIPELINE_STAGES, type PipelineStageId, type PipelineStageMeta } from "./pipeline-icons.ts";
import type { RunPipelinePayload, RunWorldPayload } from "./protocol.ts";

export type WebInspectorScope = "world" | "study";
export type WebStudyCategory =
  | "enrollment"
  | "selection"
  | "measurement"
  | "analysis"
  | "followup"
  | "intervention";

/** Minimal DOM container contract satisfied by `HTMLElement` and Node test stubs. */
export interface WebStageDomHost {
  innerHTML: string;
  textContent: string | null;
  replaceChildren(...nodes: readonly unknown[]): void;
}

/** Runtime context passed to a `WebStagePlugin.renderPanel()` implementation. */
export interface WebStageRenderContext<
  TConfig extends Record<string, unknown> = Record<string, unknown>,
  TOutput = unknown,
> {
  readonly config: TConfig;
  readonly output: TOutput | undefined;
  readonly settings: SettingsDocument;
  readonly world: RunWorldPayload | null;
  readonly pipeline: RunPipelinePayload | null;
  readonly onParamChange: (key: string, value: unknown) => void;
  readonly onRunPipeline: () => void;
}

/**
 * Self-registering 2-file Web UI Stage Plugin contract.
 * Adding a new stage to both `@bcas/stages` and `@bcas/web` requires only:
 * 1. A declarative `StagePlugin` (in `@bcas/stages` or workspace `stages/*.ts`), and
 * 2. A `WebStagePlugin` registered via `registerWebStagePlugin(...)` (or auto-mounted by `bcas dev`).
 */
export interface WebStagePlugin<
  TConfig extends Record<string, unknown> = Record<string, unknown>,
  TOutput = unknown,
> {
  readonly id: string;
  readonly canonicalStageId: string;
  readonly title: string;
  readonly subtitle: string;
  readonly iconInnerMarkup?: string;
  /** Target stage ID before which this stage is inserted (defaults to `"imagine"` so Imagine stays final). */
  readonly insertBefore?: string;
  readonly paramsSchema: readonly ParamDef[];
  readonly defaultConfig: TConfig;
  readonly formatRailBadge: (output: TOutput | undefined) => string;
  readonly renderPanel: (
    host: WebStageDomHost,
    ctx: WebStageRenderContext<TConfig, TOutput>,
  ) => void;
}

export interface WebStageDescriptor {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly tabId: string;
  readonly panelId: string;
  readonly badgeId: string;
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
  /** True for dynamically registered `WebStagePlugin` descriptors. */
  readonly isDynamicPlugin?: boolean;
}

export interface BuiltinWebStageDescriptor extends PipelineStageMeta {
  readonly canonicalStageId: string;
  readonly inspectorScope: WebInspectorScope | null;
  readonly studyCategory?: WebStudyCategory;
  readonly runButtonId?: string;
  readonly paramsSchema?: readonly ParamDef[];
  readonly defaultConfig?: Readonly<Record<string, unknown>>;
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

/** Ordered canonical built-in Web UI pipeline stage descriptors (`imagine` is always final). */
export const WEB_STAGE_DESCRIPTORS: readonly BuiltinWebStageDescriptor[] = PIPELINE_STAGES.map(
  (stage) => ({
    ...stage,
    ...STAGE_ROUTING_META[stage.id],
  }),
);

const BY_ID = new Map<string, WebStageDescriptor>(WEB_STAGE_DESCRIPTORS.map((d) => [d.id, d]));
const BY_TAB_ID = new Map<string, WebStageDescriptor>(
  WEB_STAGE_DESCRIPTORS.map((d) => [d.tabId, d]),
);

const dynamicWebStagePlugins = new Map<string, WebStagePlugin>();

/** Build a standardized `WebStageDescriptor` from a registered `WebStagePlugin`. */
export function buildWebStagePluginDescriptor(plugin: WebStagePlugin): WebStageDescriptor {
  return {
    id: plugin.id,
    title: plugin.title,
    subtitle: plugin.subtitle,
    tabId: `tab-${plugin.id}`,
    panelId: `panel-${plugin.id}`,
    badgeId: `rail-badge-${plugin.id}`,
    canonicalStageId: plugin.canonicalStageId,
    inspectorScope: "study",
    paramsSchema: plugin.paramsSchema,
    defaultConfig: plugin.defaultConfig,
    isDynamicPlugin: true,
  };
}

/**
 * Register a self-contained `WebStagePlugin` for dynamic rail & panel mounting.
 * Plugins are always inserted before `insertBefore` (default `"imagine"`), keeping
 * the `imagine` extensibility slot final.
 */
export function registerWebStagePlugin<
  TConfig extends Record<string, unknown> = Record<string, unknown>,
  TOutput = unknown,
>(plugin: WebStagePlugin<TConfig, TOutput>): WebStageDescriptor {
  if (!plugin.id.trim()) {
    throw new Error("WebStagePlugin.id must be a non-empty string.");
  }
  if (plugin.id === "imagine") {
    throw new Error('Cannot overwrite reserved final extensibility slot "imagine".');
  }
  const normalized = plugin as unknown as WebStagePlugin;
  dynamicWebStagePlugins.set(plugin.id, normalized);
  return buildWebStagePluginDescriptor(normalized);
}

/** Remove a dynamically registered `WebStagePlugin` by ID (primarily for clean test isolation). */
export function unregisterWebStagePlugin(id: string): boolean {
  return dynamicWebStagePlugins.delete(id);
}

/** Clear all dynamically registered `WebStagePlugin`s. */
export function clearWebStagePlugins(): void {
  dynamicWebStagePlugins.clear();
}

/** List all registered dynamic `WebStagePlugin`s in registration order. */
export function getRegisteredWebStagePlugins(): readonly WebStagePlugin[] {
  return Array.from(dynamicWebStagePlugins.values());
}

/**
 * Return the full ordered stage descriptor list combining built-in stages and any
 * registered `WebStagePlugin`s. Guarantees `"imagine"` remains the final slot.
 */
export function getAllWebStageDescriptors(): readonly WebStageDescriptor[] {
  const list: WebStageDescriptor[] = [...WEB_STAGE_DESCRIPTORS];
  for (const plugin of dynamicWebStagePlugins.values()) {
    const desc = buildWebStagePluginDescriptor(plugin);
    const existingIdx = list.findIndex((d) => d.id === desc.id);
    if (existingIdx >= 0) {
      list[existingIdx] = desc;
      continue;
    }
    const targetBefore = plugin.insertBefore ?? "imagine";
    let insertIdx = list.findIndex((d) => d.id === targetBefore);
    if (insertIdx < 0) {
      insertIdx = list.findIndex((d) => d.id === "imagine");
    }
    if (insertIdx < 0) {
      list.push(desc);
    } else {
      list.splice(insertIdx, 0, desc);
    }
  }
  return list;
}

export function getWebStageById(id: string): WebStageDescriptor | undefined {
  const dyn = dynamicWebStagePlugins.get(id);
  if (dyn) return buildWebStagePluginDescriptor(dyn);
  return BY_ID.get(id);
}

export function getWebStageByTabId(tabId: string): WebStageDescriptor | undefined {
  for (const plugin of dynamicWebStagePlugins.values()) {
    if (`tab-${plugin.id}` === tabId) return buildWebStagePluginDescriptor(plugin);
  }
  return BY_TAB_ID.get(tabId);
}

export function getStageStudyCategoryMap(): Readonly<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const d of WEB_STAGE_DESCRIPTORS) {
    if (d.studyCategory !== undefined) {
      out[d.tabId] = d.studyCategory;
    }
  }
  for (const plugin of dynamicWebStagePlugins.values()) {
    const desc = buildWebStagePluginDescriptor(plugin);
    if (desc.inspectorScope === "study") {
      out[desc.tabId] = desc.canonicalStageId;
    }
  }
  return out;
}

export function getStageInspectorScopeMap(): Readonly<
  Record<string, { readonly scope: WebInspectorScope; readonly label: string }>
> {
  const out: Record<string, { readonly scope: WebInspectorScope; readonly label: string }> = {};
  for (const d of getAllWebStageDescriptors()) {
    if (d.inspectorScope !== null) {
      out[d.tabId] = { scope: d.inspectorScope, label: d.title };
    }
  }
  return out;
}
