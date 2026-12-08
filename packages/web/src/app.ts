import {
  type AnalysisConfig,
  type AnalysisVarId,
  COHORT_CURVE_DEFS,
  COHORT_CURVE_MAP,
  COHORT_YEARS,
  type CohortCurveKey,
  createDefaultSettings,
  type EnrollmentConfig,
  INTERVENTION_RANGES,
  type InterventionConfig,
  type LongitudinalVarId,
  MEASUREMENT_PHENOTYPE_SPECS,
  type ParamDef,
  PHENOTYPE_IDS,
  type PhenotypeId,
  type RealityCheckScorecard,
  SELECTION_Y_OPTIONS,
  type SelectionCriteriaValue,
  type SettingsDocument,
  type WorldEquationsSummary,
  type WorldParams,
} from "@bcas/core";
import type { SelectionPresetId } from "@bcas/stages";
import { renderEquationsPanel, renderInsightsPanel } from "./app-notes.ts";
import {
  SPAGHETTI_HIGHLIGHT_OPTIONS,
  type SpaghettiHighlightId,
  WorldSpaghettiGridController,
} from "./charts-canvas.ts";
import {
  type LifeDetailScaleMode,
  mountAggregateCausalDial,
  mountLifeDetailInteractive,
} from "./charts-interactive.ts";
import {
  renderAnalysisSplitBarsSvg,
  renderAttritionRetentionSvg,
  renderFollowupCoursesSvg,
  renderFollowupSlopesSvg,
  renderInterventionCoursesSvg,
  renderInterventionSlopesBarSvg,
  renderMeasurementScatterSvg,
  renderPracticeCurvesSvg,
  renderSelectionScatterSvg,
} from "./charts-study.ts";
import type {
  AggregateCausalPayload,
  AggregateChainId,
  AggregatePhenoKey,
  AnalysisColorMode,
  AnalysisViewMode,
  EvaluateLifePayload,
  ExportCsvPayload,
  PipelineCachedStageName,
  RunPipelinePayload,
  RunWorldPayload,
  StandaloneBundleData,
  WorkerRequest,
  WorkerResponse,
  WorkspaceLoadedPayload,
  WorkspaceManifest,
} from "./protocol.ts";
import {
  deriveScenarioHypothesisLevers,
  GUIDED_SCENARIOS,
  type GuidedScenarioSpec,
  type HypothesisLeverRef,
} from "./scenarios.ts";
import {
  buildWebStagePluginDescriptor,
  getRegisteredWebStagePlugins,
  getStageInspectorScopeMap,
  getStageStudyCategoryMap,
  registerWebStagePlugin,
} from "./stage-registry.ts";
import {
  AD_EXPANDED_ONLY_KEYS,
  type AdCascadeMode,
  computeSettingsDiff,
  exportSettingsToJsonText,
  getAdCascadeMode,
  getCanonicalSelectionStrategyId,
  getCustomStageConfig,
  getMeasurementControlSections,
  getMeasurementParamValue,
  getSelectionStrategySchema,
  getStageControlSections,
  getWorldControlSections,
  getWorldParamValue,
  isCustomParamEssential,
  isWorldParamEssential,
  loadSettingsFromJsonText,
  type NormalizedInsightsDocument,
  normalizeInsightsDocument,
  resetCohortCurve,
  resetDropoutConfig,
  resetMeasurementPhenotype,
  resetSelectionPresetCriteria,
  resetWorldGroup,
  resetWorldParam,
  revertSettingsDiffEntry,
  setAdCascadeMode,
  setAnalysisParamValue,
  setCohortCurveKnot,
  setCustomStageParamValue,
  setEnrollmentParamValue,
  setInterventionParamValue,
  setMeasurementParamValue,
  setSelectionCriteriaValue,
  setWorldParamValue,
} from "./state.ts";
import {
  LIFE_TRACK_SPECS,
  type LifeDetailContext,
  type LifeTrackKey,
  renderAnalysisScatterSvg,
  renderCohortCurveSvg,
  renderCompactRealityChecksStripSvg,
  renderPipelineSummarySvg,
  renderRealityChecksChartSvg,
  renderWorldPhenotypeByAgeSvg,
  renderWorldPrevalenceByAgeSvg,
  renderWorldSurvivalSvg,
} from "./svg.ts";
import {
  byId,
  clearElement,
  createEl,
  mountSvgSafe as mountSvg,
  renderKpiCards,
} from "./ui-kit.ts";

type RequestWithoutId =
  | {
      readonly type: "runWorld";
      readonly settings: SettingsDocument;
      readonly spaghettiSampleSize?: number;
    }
  | {
      readonly type: "getWorldSpaghetti";
      readonly sampleSize: number;
    }
  | {
      readonly type: "evaluateLife";
      readonly personId: number;
      readonly minAge?: number;
      readonly maxAge?: number;
    }
  | {
      readonly type: "runPipeline";
      readonly settings: SettingsDocument;
      readonly selectionPreset?: SelectionPresetId;
      readonly fromStage?: PipelineCachedStageName;
    }
  | {
      readonly type: "exportCsv";
      readonly settings: SettingsDocument;
      readonly selectionPreset?: SelectionPresetId;
    }
  | { readonly type: "getEquations"; readonly world: SettingsDocument["world"] }
  | { readonly type: "evaluateAggregateChains"; readonly chains: readonly AggregateChainId[] }
  | { readonly type: "loadWorkspace"; readonly manifest: WorkspaceManifest };

interface PendingRequest {
  readonly resolve: (res: WorkerResponse) => void;
  readonly reject: (err: Error) => void;
}

type WorldCategory = "all" | "population" | "baseline" | "chains" | "cohorts";
type StudyCategory =
  | "all"
  | "enrollment"
  | "selection"
  | "measurement"
  | "analysis"
  | "followup"
  | "intervention"
  | (string & {});

function fmtOpt(value: number | null | undefined, digits = 3, suffix = ""): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "N/A";
  return `${value.toFixed(digits)}${suffix}`;
}

function deriveStep(min: number, max: number, explicitStep?: number, integer?: boolean): number {
  if (explicitStep !== undefined && explicitStep > 0) return explicitStep;
  if (integer) return 1;
  const span = Math.abs(max - min);
  if (span <= 2) return 0.05;
  if (span <= 10) return 0.1;
  if (span <= 50) return 0.5;
  return 1;
}

class BcasWebApp {
  private baselineSettings: SettingsDocument = createDefaultSettings();
  private settings: SettingsDocument = createDefaultSettings();
  private selectionPreset: SelectionPresetId = "random";
  private selectedMeasurePheno: PhenotypeId = "mem";

  private baselineScorecard: RealityCheckScorecard | null = null;
  private latestWorld: RunWorldPayload | null = null;
  private latestPipeline: RunPipelinePayload | null = null;
  private latestLife: EvaluateLifePayload | null = null;
  private latestEquations: WorldEquationsSummary | null = null;
  private latestInsights: NormalizedInsightsDocument | null = null;
  private workspaceLoaded: WorkspaceLoadedPayload | null = null;
  private readonly mountedDynamicStageIds = new Set<string>();
  private eqCategory: "all" | "active" | "baseline" | "chains" | "clinical" | "mortality" = "all";
  private eqRenderMode: "rendered" | "latex" = "rendered";
  private insightsCategory: "all" | "puzzle" | "calibration" | "mechanic" = "all";
  private insightsSort: "latest" | "chronological" = "latest";
  private csvObjectUrls: string[] = [];

  private lastRunWorldJson = "";
  private lastRunPipelineJson = "";
  private lastRunPipelineWorldJson = "";

  private inspectorScope: "world" | "study" = "world";
  private inspectorTier: "essential" | "all" = "essential";
  private activeScenarioId: string | null = "v104_baseline";
  private readonly pinnedWorldKeys = new Set<keyof WorldParams>();
  private openCommandPalette: (() => void) | null = null;
  private inspectorAutoFollow = true;
  private activeTabId = "tab-world";
  private worldCategory: WorldCategory = "all";
  private studyCategory: StudyCategory = "all";
  private editedOnly = false;
  private readonly openGroupIds = new Set<string>([
    "pop",
    "ad",
    "stage-selection",
    "stage-intervention",
  ]);

  private worldChartMode: "phenotype" | "prevalence" | "survival" = "phenotype";
  private worldChartPheno: PhenotypeId = "mem";
  private worldChartStratify: "percentiles" | "sex" | "apoe" | "stage" = "percentiles";
  private spaghettiSampleSize = 500;
  private spaghettiGrid: WorldSpaghettiGridController | null = null;
  private readonly aggSelectedChains = new Set<AggregateChainId>(["ad"]);
  private readonly aggActivePhenos = new Set<AggregatePhenoKey>(["amy", "tau", "hip", "mem"]);
  private aggDialPct = 100;
  private latestAgg: AggregateCausalPayload | null = null;
  private checksStatusFilter: "all" | "pass" | "warn" | "fail" = "all";
  private readonly activeLifeTracks = new Set<LifeTrackKey>([
    "globalCog",
    "mem",
    "amy",
    "tau",
    "hip",
    "wba",
  ]);
  private lifeScaleMode: LifeDetailScaleMode = "sd_worse_up";
  private lifeRestAge: number | undefined = undefined;
  private selectionAutoRunTimer: number | null = null;
  private selectedCohortKey: CohortCurveKey = "edu";
  private selectedCohortSex: "w" | "m" | "both" = "w";

  private standaloneData: StandaloneBundleData | null = null;
  private worker: Worker | null = null;
  private readonly workerReadyPromise: Promise<void>;
  private readonly resolveWorkerReady: () => void;
  private nextReqId = 1;
  private activeCount = 0;
  private readonly pending = new Map<number, PendingRequest>();
  private equationTimer: number | null = null;

  private readonly tabButtons: HTMLButtonElement[];
  private readonly tabPanels: HTMLElement[];

  constructor() {
    this.tabButtons = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="tablist"] [role="tab"]'),
    );
    this.tabPanels = Array.from(
      document.querySelectorAll<HTMLElement>('.panels-stack > [role="tabpanel"]'),
    );

    const { promise, resolve } = Promise.withResolvers<void>();
    this.workerReadyPromise = promise;
    this.resolveWorkerReady = resolve;

    this.bindTabs();
    this.bindTopActions();
    this.bindInspectorToolbar();
    this.bindCommandPalette();
    this.bindViewportControls();
    this.renderGuidedScenarios();
    this.renderLifeTrackChips();
    this.renderAllControls();
    this.syncHudBadges();
  }

  async init(): Promise<void> {
    this.initWorker();
    await Promise.all([this.loadBaselineFromDist(), this.loadInsightsFromDist()]);
    this.renderAllControls();
    this.syncHudBadges();
    await this.workerReadyPromise;
    await this.tryLoadWorkspaceFromServer();
    this.mountDynamicWebStages();
    await this.refreshEquations();
    await this.runWorldAction(true);
    await this.runPipelineAction();
  }

  private readStandaloneBundleData(): StandaloneBundleData | null {
    if (this.standaloneData) return this.standaloneData;
    const el = document.getElementById("bcas-standalone-data");
    if (!el?.textContent) return null;
    try {
      const parsed = JSON.parse(el.textContent) as unknown;
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        (parsed as { formatVersion?: unknown }).formatVersion === 1
      ) {
        this.standaloneData = parsed as StandaloneBundleData;
        return this.standaloneData;
      }
    } catch {
      return null;
    }
    return null;
  }

  private replaceStandaloneDataInHtml(html: string, nextData: StandaloneBundleData): string {
    const startTag = '<script type="application/json" id="bcas-standalone-data">';
    const startIdx = html.indexOf(startTag);
    if (startIdx < 0) return html;
    const contentStart = startIdx + startTag.length;
    const endIdx = html.indexOf("</script>", contentStart);
    if (endIdx < 0) return html;
    const safeJson = JSON.stringify(nextData).replaceAll("<", "\\u003c");
    return `${html.slice(0, contentStart)}${safeJson}${html.slice(endIdx)}`;
  }

  private extractStandaloneDataFromHtml(html: string): StandaloneBundleData | null {
    const startTag = '<script type="application/json" id="bcas-standalone-data">';
    const startIdx = html.indexOf(startTag);
    if (startIdx < 0) return null;
    const contentStart = startIdx + startTag.length;
    const endIdx = html.indexOf("</script>", contentStart);
    if (endIdx < 0) return null;
    try {
      const parsed = JSON.parse(html.slice(contentStart, endIdx)) as unknown;
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        (parsed as { formatVersion?: unknown }).formatVersion === 1
      ) {
        return parsed as StandaloneBundleData;
      }
    } catch {
      return null;
    }
    return null;
  }

  private async tryLoadWorkspaceFromServer(): Promise<void> {
    try {
      const standalone = this.readStandaloneBundleData();
      let manifest: WorkspaceManifest;
      if (standalone?.workspaceManifest) {
        manifest = standalone.workspaceManifest;
      } else {
        const resp = await fetch("/workspace/manifest.json", { cache: "no-store" });
        if (!resp.ok) return;
        manifest = (await resp.json()) as WorkspaceManifest;
      }
      if (!manifest || typeof manifest.name !== "string") return;

      const res = await this.callWorker({ type: "loadWorkspace", manifest });
      const ws = res.data;
      this.workspaceLoaded = ws;

      // Apply workspace baselinePatch (world.p & world.ext) onto baseline and active settings
      const applyExtDefaults = (target: SettingsDocument): void => {
        const extRoot: Record<string, Record<string, number | boolean | string>> = {};
        if (target.world.ext) {
          for (const [k, v] of Object.entries(target.world.ext)) {
            extRoot[k] = { ...v };
          }
        }
        for (const ch of ws.customChains) {
          const bag: Record<string, number | boolean | string> = { ...(extRoot[ch.id] ?? {}) };
          for (const def of ch.paramsSchema) {
            if (!(def.key in bag)) {
              bag[def.key] = def.default;
            }
          }
          extRoot[ch.id] = bag;
        }
        if (
          ws.baselinePatch &&
          typeof ws.baselinePatch.world === "object" &&
          ws.baselinePatch.world !== null
        ) {
          const wPatch = ws.baselinePatch.world as Record<string, unknown>;
          if (typeof wPatch.p === "object" && wPatch.p !== null) {
            Object.assign(target.world.p, wPatch.p);
          }
          if (typeof wPatch.ext === "object" && wPatch.ext !== null) {
            for (const [cid, cvals] of Object.entries(wPatch.ext as Record<string, unknown>)) {
              if (typeof cvals === "object" && cvals !== null) {
                extRoot[cid] = {
                  ...(extRoot[cid] ?? {}),
                  ...(cvals as Record<string, number | boolean | string>),
                };
              }
            }
          }
        }
        if (Object.keys(extRoot).length > 0) {
          target.world.ext = extRoot;
        }
      };

      applyExtDefaults(this.baselineSettings);
      applyExtDefaults(this.settings);

      // Register fallback declarative WebStagePlugin for any custom workspace stage not already registered
      const registeredIds = new Set(getRegisteredWebStagePlugins().map((p) => p.canonicalStageId));
      for (const st of ws.customStages) {
        if (registeredIds.has(st.id)) continue;
        registerWebStagePlugin({
          id: st.id,
          canonicalStageId: st.id,
          title: st.label,
          subtitle: st.description ?? "Workspace custom stage",
          paramsSchema: st.paramsSchema,
          defaultConfig: { ...st.defaultConfig },
          formatRailBadge: (output) => {
            if (!output || typeof output !== "object") return "Custom stage";
            const summary = (output as { summary?: Record<string, unknown> }).summary;
            if (summary && typeof summary === "object") {
              const firstEntry = Object.entries(summary)[0];
              if (firstEntry) return `${firstEntry[0]}: ${String(firstEntry[1])}`;
            }
            return "Ready";
          },
          renderPanel: (host, ctx) => {
            host.replaceChildren();
            const hdr = createEl("div", "panel-header");
            const titleBlock = createEl("div");
            titleBlock.append(
              createEl("h2", undefined, st.label),
              createEl(
                "p",
                "stage-subtitle",
                st.description ?? `Custom workspace stage (${st.id})`,
              ),
            );
            const runBtn = createEl("button", "btn btn-primary btn-compact", "Run Study");
            runBtn.type = "button";
            runBtn.addEventListener("click", () => ctx.onRunPipeline());
            hdr.append(titleBlock, runBtn);
            (host as HTMLElement).appendChild(hdr);

            if (!ctx.output || typeof ctx.output !== "object") {
              (host as HTMLElement).appendChild(
                createEl(
                  "p",
                  "placeholder-note",
                  "Run Study to compute output for this custom stage. Parameters live in the Left Inspector.",
                ),
              );
              return;
            }

            const outObj = ctx.output as Record<string, unknown>;
            const summary =
              typeof outObj.summary === "object" && outObj.summary !== null
                ? (outObj.summary as Record<string, unknown>)
                : null;
            if (summary && Object.keys(summary).length > 0) {
              const kpiGrid = createEl("div", "kpi-grid");
              for (const [k, v] of Object.entries(summary)) {
                const kpi = createEl("div", "kpi-card");
                const formatted =
                  typeof v === "number"
                    ? Number.isInteger(v)
                      ? v.toLocaleString("en-US")
                      : v.toFixed(3)
                    : String(v);
                kpi.append(
                  createEl("div", "kpi-label", k),
                  createEl("div", "kpi-value", formatted),
                );
                kpiGrid.appendChild(kpi);
              }
              (host as HTMLElement).appendChild(kpiGrid);
            }

            const rawDetails = createEl("details", "group-card");
            rawDetails.appendChild(
              createEl("summary", undefined, "Structured stage output (JSON)"),
            );
            const pre = createEl("pre", "code-preview", JSON.stringify(ctx.output, null, 2));
            rawDetails.appendChild(pre);
            (host as HTMLElement).appendChild(rawDetails);
          },
        });
      }

      if (ws.insightsUrl) {
        try {
          const insResp = await fetch(ws.insightsUrl, { cache: "no-store" });
          if (insResp.ok) {
            const insJson: unknown = await insResp.json();
            this.renderInsights(normalizeInsightsDocument(insJson));
          }
        } catch {
          // Keep core insights if workspace insights cannot be read
        }
      }

      if (ws.warnings.length > 0) {
        this.setError(`Workspace warnings (${ws.name}): ${ws.warnings.join(" | ")}`);
      }
      const standaloneMeta = this.readStandaloneBundleData();
      if (standaloneMeta) {
        const patchLabel = standaloneMeta.activePatchDigest
          ? `${standaloneMeta.activePatchId}#${standaloneMeta.activePatchDigest.slice(0, 8)}`
          : standaloneMeta.activePatchId;
        const labsInfo =
          standaloneMeta.attachedLabs.length > 0
            ? `, labs: ${standaloneMeta.attachedLabs.join(", ")}`
            : "";
        this.setStatus(
          `Detached bundle "${ws.name}" (${patchLabel}${labsInfo}) — ${ws.customChains.length} chains, ${ws.customStages.length} stages, ${ws.customChecks.length} checks.`,
          true,
        );
      } else {
        this.setStatus(
          `Loaded workspace "${ws.name}" (${ws.customChains.length} chains, ${ws.customStages.length} stages, ${ws.customChecks.length} checks).`,
          true,
        );
      }
      this.renderCategoryPills();
      this.renderAllControls();
      this.syncHudBadges();
    } catch {
      // Static web build without `bcas dev --workspace` server — ignore cleanly
    }
  }

  private mountDynamicWebStages(): void {
    const stagesGroup = document.querySelector<HTMLElement>(".rail-group-stages");
    const panelsStack = document.querySelector<HTMLElement>(".panels-stack");
    const imagineTab = document.getElementById("tab-imagine");
    const imaginePanel = document.getElementById("panel-imagine");
    if (!stagesGroup || !panelsStack || !imagineTab || !imaginePanel) return;

    for (const plugin of getRegisteredWebStagePlugins()) {
      if (this.mountedDynamicStageIds.has(plugin.id)) continue;
      const desc = buildWebStagePluginDescriptor(plugin);
      const tabBtn = createEl("button", "rail-stage");
      tabBtn.type = "button";
      tabBtn.setAttribute("role", "tab");
      tabBtn.id = desc.tabId;
      tabBtn.setAttribute("aria-selected", "false");
      tabBtn.setAttribute("aria-controls", desc.panelId);
      tabBtn.tabIndex = -1;
      tabBtn.dataset.stage = desc.id;
      tabBtn.append(
        createEl("span", "rail-title", desc.title),
        Object.assign(createEl("span", "rail-badge", desc.subtitle), { id: desc.badgeId }),
      );

      const arrow = createEl("span", "rail-arrow", "→");
      arrow.setAttribute("aria-hidden", "true");
      const imagineArrow = document.getElementById("rail-arrow-imagine");
      if (imagineArrow) imagineArrow.hidden = false;
      imagineTab.hidden = false;
      stagesGroup.insertBefore(tabBtn, imagineArrow ?? imagineTab);
      stagesGroup.insertBefore(arrow, imagineTab);

      const panel = createEl("section", "stage-panel");
      panel.setAttribute("role", "tabpanel");
      panel.id = desc.panelId;
      panel.setAttribute("aria-labelledby", desc.tabId);
      panel.setAttribute("hidden", "until-found");

      const body = createEl("div", "panel-body");
      body.dataset.dynamicStageBody = desc.id;
      panel.appendChild(body);
      panelsStack.insertBefore(panel, imaginePanel);

      tabBtn.addEventListener("click", () => {
        this.selectTab(tabBtn, false);
      });
      panel.addEventListener("beforematch", () => {
        this.selectTab(tabBtn, false);
      });

      const tabImagineIdx = this.tabButtons.indexOf(imagineTab as HTMLButtonElement);
      if (tabImagineIdx >= 0) {
        this.tabButtons.splice(tabImagineIdx, 0, tabBtn);
      } else {
        this.tabButtons.push(tabBtn);
      }
      const panelImagineIdx = this.tabPanels.indexOf(imaginePanel);
      if (panelImagineIdx >= 0) {
        this.tabPanels.splice(panelImagineIdx, 0, panel);
      } else {
        this.tabPanels.push(panel);
      }
      this.mountedDynamicStageIds.add(plugin.id);
    }
  }

  private renderDynamicWebStagePanels(pipeline: RunPipelinePayload): void {
    for (const plugin of getRegisteredWebStagePlugins()) {
      const desc = buildWebStagePluginDescriptor(plugin);
      const output = pipeline.extraStageOutputs?.[plugin.canonicalStageId];
      const badgeEl = document.getElementById(desc.badgeId);
      if (badgeEl) {
        badgeEl.textContent = plugin.formatRailBadge(output);
      }
      const panel = document.getElementById(desc.panelId);
      const body = panel?.querySelector<HTMLElement>(`[data-dynamic-stage-body="${desc.id}"]`);
      if (body) {
        const cfg = getCustomStageConfig(
          this.settings,
          plugin.canonicalStageId,
          plugin.defaultConfig,
        );
        plugin.renderPanel(body, {
          config: cfg,
          output,
          settings: this.settings,
          world: this.latestWorld,
          pipeline,
          onParamChange: (key, value) => {
            setCustomStageParamValue(this.settings, plugin.canonicalStageId, key, value);
            this.syncHudBadges();
          },
          onRunPipeline: () => {
            void this.runPipelineAction();
          },
        });
      }
    }
  }

  private initWorker(): void {
    const workerSourceEl = document.getElementById("bcas-worker-source");
    let worker: Worker;
    if (workerSourceEl?.textContent && workerSourceEl.textContent.trim().length > 0) {
      const blob = new Blob([workerSourceEl.textContent], { type: "text/javascript" });
      const blobUrl = URL.createObjectURL(blob);
      worker = new Worker(blobUrl);
      URL.revokeObjectURL(blobUrl);
    } else {
      worker = new Worker("./worker.js", { type: "module" });
    }
    worker.addEventListener("message", (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      if (msg.type === "ready") {
        this.resolveWorkerReady();
        this.setStatus("Web Worker ready.");
        return;
      }
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      this.activeCount = Math.max(0, this.activeCount - 1);
      this.syncBusyState();
      if (msg.type === "error") {
        entry.reject(new Error(msg.message));
      } else {
        entry.resolve(msg);
      }
    });
    worker.addEventListener("error", (err: ErrorEvent) => {
      this.setError(`Web Worker error: ${err.message}`);
    });
    this.worker = worker;
  }

  private callWorker<TAction extends RequestWithoutId["type"]>(
    payload: Extract<RequestWithoutId, { readonly type: TAction }>,
  ): Promise<Extract<WorkerResponse, { readonly type: "result"; readonly action: TAction }>> {
    if (!this.worker) {
      return Promise.reject(new Error("Web Worker has not initialized."));
    }
    const id = this.nextReqId++;
    const req = { ...payload, id } as WorkerRequest;
    this.activeCount++;
    this.syncBusyState();

    return new Promise((resolve, reject) => {
      this.pending.set(id, {
        resolve: (res) => {
          if (res.type === "result" && res.action === payload.type) {
            resolve(
              res as Extract<WorkerResponse, { readonly type: "result"; readonly action: TAction }>,
            );
          } else {
            reject(new Error("Unexpected worker response type."));
          }
        },
        reject,
      });
      this.worker?.postMessage(req);
    });
  }

  private syncBusyState(): void {
    const progress = byId<HTMLProgressElement>("worker-progress");
    progress.hidden = this.activeCount <= 0;
  }

  private setStatus(text: string, announce = false): void {
    byId<HTMLElement>("worker-status-text").textContent = text;
    if (announce) {
      byId<HTMLElement>("status-live").textContent = text;
    }
  }

  private setError(message: string | null): void {
    const el = byId<HTMLElement>("error-live");
    if (!message) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.textContent = message;
  }

  private bindTabs(): void {
    const tablist = document.querySelector<HTMLElement>('[role="tablist"]');
    if (!tablist) return;

    for (const tab of this.tabButtons) {
      tab.addEventListener("click", () => {
        this.selectTab(tab, false);
      });
    }

    tablist.addEventListener("keydown", (event: KeyboardEvent) => {
      if (!(document.activeElement instanceof HTMLButtonElement)) return;
      const activeIdx = this.tabButtons.indexOf(document.activeElement);
      if (activeIdx < 0) return;

      let nextIdx = -1;
      if (event.key === "ArrowRight") {
        nextIdx = (activeIdx + 1) % this.tabButtons.length;
      } else if (event.key === "ArrowLeft") {
        nextIdx = (activeIdx - 1 + this.tabButtons.length) % this.tabButtons.length;
      } else if (event.key === "Home") {
        nextIdx = 0;
      } else if (event.key === "End") {
        nextIdx = this.tabButtons.length - 1;
      }

      if (nextIdx >= 0) {
        event.preventDefault();
        const target = this.tabButtons[nextIdx];
        if (target) this.selectTab(target, true);
      }
    });

    for (const panel of this.tabPanels) {
      panel.addEventListener("beforematch", () => {
        const tabId = panel.getAttribute("aria-labelledby");
        if (!tabId) return;
        const tab = this.tabButtons.find((btn) => btn.id === tabId);
        if (tab) this.selectTab(tab, false);
      });
    }
  }

  private selectTabById(tabId: string): void {
    const tab = this.tabButtons.find((btn) => btn.id === tabId);
    if (tab) this.selectTab(tab, false);
  }

  private selectTab(selected: HTMLButtonElement, moveFocus: boolean): void {
    for (const tab of this.tabButtons) {
      const isSelected = tab === selected;
      tab.setAttribute("aria-selected", isSelected ? "true" : "false");
      tab.tabIndex = isSelected ? 0 : -1;
    }

    for (const panel of this.tabPanels) {
      const matches = panel.getAttribute("aria-labelledby") === selected.id;
      if (matches) {
        panel.removeAttribute("hidden");
      } else {
        panel.setAttribute("hidden", "until-found");
      }
    }

    this.activeTabId = selected.id;
    // Automatically scope Left Settings Inspector to the active stage tab when Follow tab is enabled
    const stageCategoryMap = getStageStudyCategoryMap();
    const nextStudyCat = stageCategoryMap[selected.id];
    if (this.inspectorAutoFollow) {
      if (selected.id === "tab-world") {
        if (this.inspectorScope !== "world") {
          this.setInspectorScope("world");
        }
      } else if (nextStudyCat !== undefined) {
        this.studyCategory = nextStudyCat;
        if (this.inspectorScope !== "study") {
          this.setInspectorScope("study");
        } else {
          this.renderCategoryPills();
        }
        this.renderInspectorByScope();
      }
    }
    this.syncInspectorScopeHint();
    this.renderStudyContextRibbon();

    const tabTitle =
      selected.querySelector(".rail-title")?.textContent?.trim() ||
      selected.textContent?.trim() ||
      "Workspace";
    document.title = `${tabTitle} — BCAS`;

    if (moveFocus) {
      selected.focus();
    }
  }

  private initThemePreference(): void {
    const applyTheme = (mode: "auto" | "light" | "dark"): void => {
      if (mode === "auto") {
        document.documentElement.removeAttribute("data-theme");
      } else {
        document.documentElement.setAttribute("data-theme", mode);
      }
      byId<HTMLButtonElement>("theme-auto").setAttribute(
        "aria-pressed",
        mode === "auto" ? "true" : "false",
      );
      byId<HTMLButtonElement>("theme-light").setAttribute(
        "aria-pressed",
        mode === "light" ? "true" : "false",
      );
      byId<HTMLButtonElement>("theme-dark").setAttribute(
        "aria-pressed",
        mode === "dark" ? "true" : "false",
      );
      try {
        window.localStorage.setItem("bcas-theme", mode);
      } catch {
        // ignore storage restrictions
      }
    };

    let initial: "auto" | "light" | "dark" = "auto";
    try {
      const saved = window.localStorage.getItem("bcas-theme");
      if (saved === "light" || saved === "dark" || saved === "auto") {
        initial = saved;
      }
    } catch {
      // ignore
    }
    applyTheme(initial);

    byId<HTMLButtonElement>("theme-auto").addEventListener("click", () => applyTheme("auto"));
    byId<HTMLButtonElement>("theme-light").addEventListener("click", () => applyTheme("light"));
    byId<HTMLButtonElement>("theme-dark").addEventListener("click", () => applyTheme("dark"));
  }

  private setInspectorCollapsed(collapsed: boolean): void {
    const pane = byId<HTMLElement>("inspector-pane");
    const shell = pane.closest(".cockpit-shell");
    const btn = byId<HTMLButtonElement>("btn-toggle-inspector");
    pane.dataset.collapsed = collapsed ? "true" : "false";
    shell?.classList.toggle("inspector-collapsed", collapsed);
    btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
    try {
      window.localStorage.setItem("bcas-inspector-collapsed", collapsed ? "true" : "false");
    } catch {
      // ignore
    }
  }

  private bindTopActions(): void {
    this.initThemePreference();
    byId<HTMLButtonElement>("btn-run-world").addEventListener("click", () => {
      void this.runWorldAction();
    });
    byId<HTMLButtonElement>("btn-run-pipeline").addEventListener("click", () => {
      void this.runPipelineAction();
    });
    this.bindHudTooltips();
    byId<HTMLButtonElement>("btn-run-enroll").addEventListener("click", () => {
      void this.runPipelineAction("enrollment");
    });
    byId<HTMLButtonElement>("btn-run-select").addEventListener("click", () => {
      void this.runPipelineAction("selection");
    });
    byId<HTMLButtonElement>("btn-run-measure").addEventListener("click", () => {
      void this.runPipelineAction("measurement");
    });
    byId<HTMLButtonElement>("btn-run-analysis").addEventListener("click", () => {
      void this.runPipelineAction("analysis");
    });
    byId<HTMLButtonElement>("btn-run-follow").addEventListener("click", () => {
      void this.runPipelineAction("followup");
    });
    byId<HTMLButtonElement>("btn-run-interv").addEventListener("click", () => {
      void this.runPipelineAction("intervention");
    });
    byId<HTMLButtonElement>("btn-export-csv").addEventListener("click", () => {
      void this.exportCsvAction();
    });
    byId<HTMLButtonElement>("btn-interv-export").addEventListener("click", () => {
      void this.exportCsvAction();
    });
    byId<HTMLButtonElement>("btn-save-json").addEventListener("click", () => {
      this.saveJsonAction();
    });
    byId<HTMLButtonElement>("btn-export-html").addEventListener("click", () => {
      void this.exportStandaloneHtmlAction();
    });
    byId<HTMLButtonElement>("btn-reset-baseline").addEventListener("click", () => {
      void this.resetBaselineAction();
    });
    byId<HTMLInputElement>("input-load-json").addEventListener("change", (ev) => {
      void this.handleJsonUpload(ev);
    });
    byId<HTMLButtonElement>("btn-popover-open-checks").addEventListener("click", () => {
      const pop = document.getElementById("checks-delta-popover");
      if (pop && "hidePopover" in pop && typeof pop.hidePopover === "function") {
        pop.hidePopover();
      }
      this.selectTabById("tab-checks");
    });
    if (!Object.hasOwn(HTMLElement.prototype, "popover")) {
      byId<HTMLButtonElement>("hud-checks-badge").addEventListener("click", () => {
        this.selectTabById("tab-checks");
      });
    }
    byId<HTMLButtonElement>("btn-jump-checks").addEventListener("click", () => {
      this.selectTabById("tab-checks");
    });
    byId<HTMLButtonElement>("hud-diff-badge").addEventListener("click", () => {
      this.openDiffDialog();
    });
    byId<HTMLButtonElement>("btn-open-diff").addEventListener("click", () => {
      const popover = document.getElementById("config-popover");
      if (popover && "hidePopover" in popover && typeof popover.hidePopover === "function") {
        popover.hidePopover();
      }
      this.openDiffDialog();
    });
    if (!("commandForElement" in HTMLButtonElement.prototype)) {
      byId<HTMLButtonElement>("btn-diff-close").addEventListener("click", () => {
        byId<HTMLDialogElement>("diff-dialog").close();
      });
    }
    byId<HTMLButtonElement>("btn-diff-reset-all").addEventListener("click", () => {
      byId<HTMLDialogElement>("diff-dialog").close();
      void this.resetBaselineAction();
    });

    byId<HTMLButtonElement>("btn-open-imagine").addEventListener("click", () => {
      const popover = document.getElementById("config-popover");
      if (popover && "hidePopover" in popover && typeof popover.hidePopover === "function") {
        popover.hidePopover();
      }
      const imagineTab = byId<HTMLButtonElement>("tab-imagine");
      imagineTab.hidden = false;
      byId<HTMLElement>("rail-arrow-imagine").hidden = false;
      this.selectTabById("tab-imagine");
    });

    const toggleInspectorBtn = byId<HTMLButtonElement>("btn-toggle-inspector");
    try {
      if (window.localStorage.getItem("bcas-inspector-collapsed") === "true") {
        this.setInspectorCollapsed(true);
      }
    } catch {
      // ignore
    }
    toggleInspectorBtn.addEventListener("click", () => {
      const pane = byId<HTMLElement>("inspector-pane");
      this.setInspectorCollapsed(pane.dataset.collapsed !== "true");
    });
    document.addEventListener("keydown", (ev) => {
      const target = ev.target as HTMLElement | null;
      const inEditable =
        target !== null &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (ev.key === "[" && !ev.metaKey && !ev.ctrlKey && !ev.altKey && !inEditable) {
        ev.preventDefault();
        const pane = byId<HTMLElement>("inspector-pane");
        this.setInspectorCollapsed(pane.dataset.collapsed !== "true");
      }
    });
  }

  private setInspectorTier(tier: "essential" | "all"): void {
    this.inspectorTier = tier;
    byId<HTMLButtonElement>("tier-btn-essential").setAttribute(
      "aria-pressed",
      tier === "essential" ? "true" : "false",
    );
    byId<HTMLButtonElement>("tier-btn-all").setAttribute(
      "aria-pressed",
      tier === "all" ? "true" : "false",
    );
    this.renderCategoryPills();
    this.renderAllControls();
  }

  private renderGuidedScenarios(): void {
    const host = byId<HTMLElement>("scenarios-grid");
    clearElement(host);
    for (const sc of GUIDED_SCENARIOS) {
      const btn = createEl("button", "scenario-chip");
      btn.type = "button";
      btn.title = sc.description;
      btn.setAttribute("aria-pressed", this.activeScenarioId === sc.id ? "true" : "false");
      btn.append(
        createEl("span", undefined, sc.title),
        createEl("span", "scenario-chip-sub", sc.subtitle),
      );
      btn.addEventListener("click", () => {
        void this.applyGuidedScenario(sc);
      });
      host.appendChild(btn);
    }
  }

  private async applyGuidedScenario(sc: GuidedScenarioSpec): Promise<void> {
    this.activeScenarioId = sc.id;
    this.pinnedWorldKeys.clear();
    this.settings = sc.apply(this.baselineSettings);
    if (sc.targetPreset) {
      this.selectionPreset = sc.targetPreset as SelectionPresetId;
    }
    this.renderGuidedScenarios();
    this.renderAllControls();
    this.syncHudBadges();
    this.selectTabById(sc.targetTabId);
    await this.refreshEquations();
    if (sc.requiresWorldRun) {
      await this.runWorldAction();
    }
    await this.runPipelineAction();
    this.setStatus(`Applied scenario: ${sc.title}`, true);
  }

  private bindCommandPalette(): void {
    const dlg = byId<HTMLDialogElement>("cmdk-dialog");
    const input = byId<HTMLInputElement>("cmdk-input");
    const list = byId<HTMLUListElement>("cmdk-list");
    const closeBtn = byId<HTMLButtonElement>("btn-cmdk-close");

    interface CmdItem {
      readonly label: string;
      readonly meta: string;
      readonly keywords: string;
      readonly run: () => void;
    }

    const buildItems = (): CmdItem[] => {
      const items: CmdItem[] = [
        {
          label: "Run World Simulation",
          meta: "Action",
          keywords: "run simulate world population",
          run: () => void this.runWorldAction(),
        },
        {
          label: "Run Study Pipeline",
          meta: "Action",
          keywords: "run study pipeline stages trial",
          run: () => void this.runPipelineAction(),
        },
        {
          label: "Toggle Settings Inspector ([)",
          meta: "Action",
          keywords: "toggle hide show inspector sidebar",
          run: () => {
            const pane = byId<HTMLElement>("inspector-pane");
            this.setInspectorCollapsed(pane.dataset.collapsed !== "true");
          },
        },
        {
          label: "Review Modified Parameters vs. v104",
          meta: "Action",
          keywords: "diff modified changes baseline",
          run: () => this.openDiffDialog(),
        },
      ];

      for (const sc of GUIDED_SCENARIOS) {
        items.push({
          label: `Scenario: ${sc.title}`,
          meta: sc.subtitle,
          keywords: `${sc.id} ${sc.title} ${sc.subtitle} ${sc.description}`,
          run: () => void this.applyGuidedScenario(sc),
        });
      }

      for (const tab of this.tabButtons) {
        const title =
          tab.querySelector(".rail-title")?.textContent?.trim() ||
          tab.textContent?.trim() ||
          tab.id;
        items.push({
          label: `View: ${title}`,
          meta: "Tab",
          keywords: `tab view stage ${title} ${tab.id}`,
          run: () => {
            if (tab.id === "tab-imagine") {
              tab.hidden = false;
              byId<HTMLElement>("rail-arrow-imagine").hidden = false;
            }
            this.selectTabById(tab.id);
          },
        });
      }

      for (const sec of getWorldControlSections()) {
        for (const grp of sec.groups) {
          for (const def of grp.params) {
            const tierLabel = isWorldParamEssential(def) ? "Essential" : "Calibration";
            items.push({
              label: `${def.label} (${def.key})`,
              meta: `World · ${tierLabel}`,
              keywords: `${def.key} ${def.label} ${def.description} ${grp.label}`,
              run: () => {
                this.setInspectorCollapsed(false);
                this.setInspectorScope("world");
                if (this.inspectorTier === "essential") {
                  this.pinnedWorldKeys.add(def.key as keyof WorldParams);
                  byId<HTMLInputElement>("param-filter").value = "";
                  this.renderInspectorByScope();
                } else {
                  const filter = byId<HTMLInputElement>("param-filter");
                  filter.value = def.key;
                  this.renderInspectorByScope();
                  filter.focus();
                }
              },
            });
          }
        }
      }

      for (const st of getStageControlSections()) {
        for (const def of st.params) {
          items.push({
            label: `${def.label} (${def.key})`,
            meta: `Study · ${st.title}`,
            keywords: `${def.key} ${def.label} ${def.description} ${st.title}`,
            run: () => {
              this.setInspectorCollapsed(false);
              this.setInspectorScope("study");
              const filter = byId<HTMLInputElement>("param-filter");
              filter.value = def.key;
              this.renderInspectorByScope();
              filter.focus();
            },
          });
        }
      }

      // Index custom workspace causal chains (`world.ext.<chainId>`)
      for (const ch of this.workspaceLoaded?.customChains ?? []) {
        for (const def of ch.paramsSchema) {
          const tierLabel = isCustomParamEssential(def) ? "Essential" : "Calibration";
          items.push({
            label: `${ch.label}: ${def.label} (ext.${ch.id}.${def.key})`,
            meta: `Chain · ${tierLabel}`,
            keywords: `${ch.id} ${ch.label} ${def.key} ${def.label} ${def.description}`,
            run: () => {
              this.setInspectorCollapsed(false);
              if (!isCustomParamEssential(def) && this.inspectorTier !== "all") {
                this.setInspectorTier("all");
              }
              this.setInspectorScope("world");
              const filter = byId<HTMLInputElement>("param-filter");
              filter.value = def.key;
              this.renderInspectorByScope();
              filter.focus();
            },
          });
        }
      }

      // Index custom registered WebStagePlugins (`stages.<stageId>`)
      for (const plugin of getRegisteredWebStagePlugins()) {
        for (const def of plugin.paramsSchema ?? []) {
          const tierLabel = isCustomParamEssential(def) ? "Essential" : "Calibration";
          items.push({
            label: `${plugin.title}: ${def.label} (${def.key})`,
            meta: `Custom Stage · ${tierLabel}`,
            keywords: `${plugin.id} ${plugin.title} ${def.key} ${def.label} ${def.description}`,
            run: () => {
              this.setInspectorCollapsed(false);
              if (!isCustomParamEssential(def) && this.inspectorTier !== "all") {
                this.setInspectorTier("all");
              }
              this.setInspectorScope("study");
              const filter = byId<HTMLInputElement>("param-filter");
              filter.value = def.key;
              this.renderInspectorByScope();
              filter.focus();
            },
          });
        }
      }

      return items;
    };

    let visibleItems: CmdItem[] = [];
    let activeIdx = 0;

    const renderList = (): void => {
      const q = input.value.trim().toLowerCase();
      const all = buildItems();
      visibleItems = (
        q
          ? all.filter((it) => `${it.label} ${it.meta} ${it.keywords}`.toLowerCase().includes(q))
          : all
      ).slice(0, 30);
      activeIdx = 0;
      clearElement(list);

      if (visibleItems.length === 0) {
        const li = createEl("li");
        li.appendChild(createEl("p", "placeholder-note", "No matching parameters or commands."));
        list.appendChild(li);
        return;
      }

      visibleItems.forEach((item, idx) => {
        const li = createEl("li");
        const btn = createEl("button", `cmdk-item-btn${idx === activeIdx ? " is-active" : ""}`);
        btn.type = "button";
        btn.append(
          createEl("span", undefined, item.label),
          createEl("span", "cmdk-item-meta", item.meta),
        );
        btn.addEventListener("click", () => {
          dlg.close();
          item.run();
        });
        li.appendChild(btn);
        list.appendChild(li);
      });
    };

    const highlightActive = (): void => {
      const btns = Array.from(list.querySelectorAll<HTMLButtonElement>(".cmdk-item-btn"));
      btns.forEach((b, i) => {
        b.classList.toggle("is-active", i === activeIdx);
        if (i === activeIdx) b.scrollIntoView({ block: "nearest" });
      });
    };

    const openPalette = (): void => {
      input.value = "";
      renderList();
      if (!dlg.open) dlg.showModal();
      input.focus();
    };
    this.openCommandPalette = openPalette;

    byId<HTMLButtonElement>("btn-open-cmdk").addEventListener("click", openPalette);
    closeBtn.addEventListener("click", () => dlg.close());
    dlg.addEventListener("click", (ev) => {
      if (ev.target === dlg) dlg.close();
    });
    input.addEventListener("input", renderList);
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "ArrowDown") {
        ev.preventDefault();
        if (visibleItems.length > 0) {
          activeIdx = (activeIdx + 1) % visibleItems.length;
          highlightActive();
        }
      } else if (ev.key === "ArrowUp") {
        ev.preventDefault();
        if (visibleItems.length > 0) {
          activeIdx = (activeIdx - 1 + visibleItems.length) % visibleItems.length;
          highlightActive();
        }
      } else if (ev.key === "Enter") {
        ev.preventDefault();
        const chosen = visibleItems[activeIdx];
        if (chosen) {
          dlg.close();
          chosen.run();
        }
      }
    });

    document.addEventListener("keydown", (ev) => {
      if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "k") {
        ev.preventDefault();
        if (dlg.open) dlg.close();
        else openPalette();
      }
    });
  }

  private bindInspectorToolbar(): void {
    byId<HTMLButtonElement>("tier-btn-essential").addEventListener("click", () => {
      this.setInspectorTier("essential");
    });
    byId<HTMLButtonElement>("tier-btn-all").addEventListener("click", () => {
      this.setInspectorTier("all");
    });
    byId<HTMLButtonElement>("scope-btn-world").addEventListener("click", () => {
      this.setInspectorScope("world");
    });
    byId<HTMLButtonElement>("scope-btn-study").addEventListener("click", () => {
      this.setInspectorScope("study");
    });
    byId<HTMLInputElement>("inspector-follow-tab").addEventListener("change", (ev) => {
      this.inspectorAutoFollow = (ev.currentTarget as HTMLInputElement).checked;
      if (this.inspectorAutoFollow) {
        this.selectTabById(this.activeTabId);
      } else {
        this.syncInspectorScopeHint();
      }
    });
    byId<HTMLInputElement>("param-filter").addEventListener("input", () => {
      this.renderInspectorByScope();
    });
    byId<HTMLInputElement>("filter-edited-only").addEventListener("change", (ev) => {
      this.editedOnly = (ev.currentTarget as HTMLInputElement).checked;
      this.renderInspectorByScope();
    });
    byId<HTMLButtonElement>("btn-toggle-all-groups").addEventListener("click", () => {
      this.toggleAllVisibleGroups();
    });
    this.renderCategoryPills();
    this.syncInspectorScopeHint();
  }

  private isGlobalInspectorFilter(): boolean {
    const q = byId<HTMLInputElement>("param-filter").value.trim();
    return q.length > 0 || this.editedOnly;
  }

  private syncInspectorScopeHint(): void {
    const hint = byId<HTMLElement>("inspector-scope-hint");
    const isGlobal = this.isGlobalInspectorFilter();
    byId<HTMLElement>("inspector-world-body").hidden = !isGlobal && this.inspectorScope !== "world";
    byId<HTMLElement>("inspector-study-body").hidden = !isGlobal && this.inspectorScope !== "study";
    if (isGlobal) {
      hint.hidden = false;
      hint.textContent = "Searching across both World Rules & Study Pipeline (all stages shown).";
      return;
    }

    const tabScopeMap = getStageInspectorScopeMap();
    const tabMeta = tabScopeMap[this.activeTabId];
    if (tabMeta && tabMeta.scope !== this.inspectorScope) {
      hint.hidden = false;
      hint.textContent =
        this.inspectorScope === "world"
          ? `Editing World Rules while viewing ${tabMeta.label} — press Run World to propagate.`
          : `Editing Study Pipeline while viewing ${tabMeta.label} — press Run Study to update.`;
    } else if (!this.inspectorAutoFollow) {
      hint.hidden = false;
      hint.textContent = "Sidebar unlocked from top tab — browse any stage freely.";
    } else {
      hint.hidden = true;
    }
  }

  private setInspectorScope(scope: "world" | "study"): void {
    this.inspectorScope = scope;
    byId<HTMLButtonElement>("scope-btn-world").setAttribute(
      "aria-pressed",
      scope === "world" ? "true" : "false",
    );
    byId<HTMLButtonElement>("scope-btn-study").setAttribute(
      "aria-pressed",
      scope === "study" ? "true" : "false",
    );
    this.renderCategoryPills();
    this.syncInspectorScopeHint();
    this.syncExpandAllButton();
  }

  private renderCategoryPills(): void {
    const bar = byId<HTMLElement>("inspector-category-bar");
    const toggleAllBtn = byId<HTMLButtonElement>("btn-toggle-all-groups");
    clearElement(bar);
    const hideForEssentialWorld =
      !this.isGlobalInspectorFilter() &&
      this.inspectorScope === "world" &&
      this.inspectorTier === "essential";
    bar.hidden = hideForEssentialWorld;
    toggleAllBtn.hidden = hideForEssentialWorld;
    if (hideForEssentialWorld) {
      return;
    }
    const items: readonly { readonly id: string; readonly label: string }[] =
      this.inspectorScope === "world"
        ? [
            { id: "all", label: "All" },
            { id: "population", label: "Pop & Mort" },
            { id: "baseline", label: "Baseline" },
            { id: "chains", label: "Chains" },
            { id: "cohorts", label: "Cohorts" },
          ]
        : [
            { id: "all", label: "All" },
            { id: "enrollment", label: "Enroll" },
            { id: "selection", label: "Select" },
            { id: "measurement", label: "Measure" },
            { id: "analysis", label: "Analyze" },
            { id: "followup", label: "Follow-up" },
            { id: "intervention", label: "Trial" },
            ...getRegisteredWebStagePlugins()
              .filter((p) => (p.paramsSchema?.length ?? 0) > 0)
              .map((p) => ({ id: p.canonicalStageId, label: p.title })),
          ];

    const activeId = this.inspectorScope === "world" ? this.worldCategory : this.studyCategory;
    for (const item of items) {
      const btn = createEl("button", "cat-pill", item.label);
      btn.type = "button";
      btn.setAttribute("aria-pressed", item.id === activeId ? "true" : "false");
      btn.addEventListener("click", () => {
        if (this.inspectorScope === "world") {
          this.worldCategory = item.id as WorldCategory;
        } else {
          this.studyCategory = item.id as StudyCategory;
        }
        this.renderCategoryPills();
        this.renderInspectorByScope();
      });
      bar.appendChild(btn);
    }
  }

  private toggleAllVisibleGroups(): void {
    const containerId =
      this.inspectorScope === "world" ? "inspector-world-body" : "inspector-study-body";
    const detailsList = Array.from(
      byId<HTMLElement>(containerId).querySelectorAll<HTMLDetailsElement>("details.group-details"),
    );
    const allOpen = detailsList.length > 0 && detailsList.every((d) => d.open);
    const targetOpen = !allOpen;
    for (const d of detailsList) {
      d.open = targetOpen;
      const gid = d.dataset.groupId;
      if (gid) {
        if (targetOpen) this.openGroupIds.add(gid);
        else this.openGroupIds.delete(gid);
      }
    }
    this.syncExpandAllButton();
  }

  private syncExpandAllButton(): void {
    const containerId =
      this.inspectorScope === "world" ? "inspector-world-body" : "inspector-study-body";
    const detailsList = Array.from(
      byId<HTMLElement>(containerId).querySelectorAll<HTMLDetailsElement>("details.group-details"),
    );
    const allOpen = detailsList.length > 0 && detailsList.every((d) => d.open);
    const btn = byId<HTMLButtonElement>("btn-toggle-all-groups");
    btn.textContent = allOpen ? "Collapse all" : "Expand all";
    btn.setAttribute("aria-expanded", allOpen ? "true" : "false");
  }

  private bindViewportControls(): void {
    // 6-panel synchronized Canvas spaghetti grid & controls
    const hlSelect = byId<HTMLSelectElement>("world-spag-highlight");
    clearElement(hlSelect);
    for (const optDef of SPAGHETTI_HIGHLIGHT_OPTIONS) {
      const opt = createEl("option", undefined, optDef.label);
      opt.value = optDef.id;
      hlSelect.appendChild(opt);
    }
    this.spaghettiGrid = new WorldSpaghettiGridController(byId("world-spag-host"), {
      onOpenLifeInDetail: (personId, clickedAge) => {
        this.selectTabById("tab-life");
        byId<HTMLInputElement>("life-person-id").value = String(personId);
        byId<HTMLInputElement>("life-age-min").value = "40";
        byId<HTMLInputElement>("life-age-max").value = "110";
        this.lifeRestAge = Number.isFinite(clickedAge) ? Math.round(clickedAge) : undefined;
        void this.evaluateLifeAction(personId, 40, 110);
      },
    });
    byId<HTMLSelectElement>("world-spag-age-range").addEventListener("change", (ev) => {
      const val = (ev.currentTarget as HTMLSelectElement).value;
      const parts = val.split("-").map(Number);
      const lo = parts[0] ?? 40;
      const hi = parts[1] ?? 100;
      this.spaghettiGrid?.setAgeRange(lo, hi);
    });
    hlSelect.addEventListener("change", () => {
      this.spaghettiGrid?.setHighlight(hlSelect.value as SpaghettiHighlightId);
    });
    byId<HTMLSelectElement>("world-spag-sample").addEventListener("change", (ev) => {
      const nextN = Number((ev.currentTarget as HTMLSelectElement).value);
      if (Number.isFinite(nextN) && nextN > 0) {
        this.spaghettiSampleSize = nextN;
        if (this.latestWorld) {
          void this.refreshWorldSpaghetti(nextN);
        }
      }
    });
    byId<HTMLInputElement>("world-spag-dots").addEventListener("change", (ev) => {
      this.spaghettiGrid?.setShowStudyDots((ev.currentTarget as HTMLInputElement).checked);
    });

    // World population chart controls
    const worldPhenoSelect = byId<HTMLSelectElement>("world-chart-pheno");
    clearElement(worldPhenoSelect);
    for (const spec of MEASUREMENT_PHENOTYPE_SPECS) {
      const opt = createEl("option", undefined, `${spec.label} (${spec.unit})`);
      opt.value = spec.key;
      if (spec.key === this.worldChartPheno) opt.selected = true;
      worldPhenoSelect.appendChild(opt);
    }
    byId<HTMLSelectElement>("world-chart-mode").addEventListener("change", (ev) => {
      this.worldChartMode = (ev.currentTarget as HTMLSelectElement).value as
        | "phenotype"
        | "prevalence"
        | "survival";
      const isPheno = this.worldChartMode === "phenotype";
      byId<HTMLElement>("world-chart-pheno-wrap").hidden = !isPheno;
      byId<HTMLElement>("world-chart-stratify-wrap").hidden = !isPheno;
      this.renderWorldPopulationChart();
    });
    worldPhenoSelect.addEventListener("change", () => {
      this.worldChartPheno = worldPhenoSelect.value as PhenotypeId;
      this.renderWorldPopulationChart();
    });
    byId<HTMLSelectElement>("world-chart-stratify").addEventListener("change", (ev) => {
      this.worldChartStratify = (ev.currentTarget as HTMLSelectElement).value as
        | "percentiles"
        | "sex"
        | "apoe"
        | "stage";
      this.renderWorldPopulationChart();
    });

    // Reality checks status filter chips
    const filterBar = byId<HTMLElement>("checks-filter-bar");
    for (const btn of Array.from(
      filterBar.querySelectorAll<HTMLButtonElement>("button.chip-btn"),
    )) {
      btn.addEventListener("click", () => {
        const nextStatus = btn.dataset.status as "all" | "pass" | "warn" | "fail";
        this.checksStatusFilter = nextStatus;
        for (const sibling of Array.from(
          filterBar.querySelectorAll<HTMLButtonElement>("button.chip-btn"),
        )) {
          sibling.setAttribute(
            "aria-pressed",
            sibling.dataset.status === nextStatus ? "true" : "false",
          );
        }
        if (this.latestWorld) {
          this.renderRealityChecks(this.latestWorld.scorecard);
        }
      });
    }

    // Life in Detail controls
    const readBoundedAges = (): { readonly minAge: number; readonly maxAge: number } => {
      const minInput = byId<HTMLInputElement>("life-age-min");
      const maxInput = byId<HTMLInputElement>("life-age-max");
      const rawMin = Math.round(Number(minInput.value));
      const rawMax = Math.round(Number(maxInput.value));
      const minAge = Number.isFinite(rawMin) ? Math.max(18, Math.min(109, rawMin)) : 40;
      const maxAge = Number.isFinite(rawMax)
        ? Math.max(minAge + 1, Math.min(110, rawMax))
        : Math.max(minAge + 1, 110);
      minInput.value = String(minAge);
      maxInput.value = String(maxAge);
      return { minAge, maxAge };
    };
    const inspectWithBounds = (personId: number, resetRestAge = true): void => {
      const maxId = Math.max(0, (this.latestWorld?.overview.count ?? 1) - 1);
      const safeId = Number.isFinite(personId)
        ? Math.max(0, Math.min(maxId, Math.round(personId)))
        : 0;
      if (resetRestAge) this.lifeRestAge = undefined;
      const { minAge, maxAge } = readBoundedAges();
      void this.evaluateLifeAction(safeId, minAge, maxAge);
    };
    const lifeIdInput = byId<HTMLInputElement>("life-person-id");
    const lifeMinInput = byId<HTMLInputElement>("life-age-min");
    const lifeMaxInput = byId<HTMLInputElement>("life-age-max");
    byId<HTMLButtonElement>("btn-inspect-life").addEventListener("click", () => {
      inspectWithBounds(Number(lifeIdInput.value));
    });
    lifeIdInput.addEventListener("change", () => {
      inspectWithBounds(Number(lifeIdInput.value));
    });
    lifeIdInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") inspectWithBounds(Number(lifeIdInput.value));
    });
    lifeMinInput.addEventListener("change", () => {
      inspectWithBounds(Number(lifeIdInput.value), false);
    });
    lifeMaxInput.addEventListener("change", () => {
      inspectWithBounds(Number(lifeIdInput.value), false);
    });
    byId<HTMLButtonElement>("btn-life-prev").addEventListener("click", () => {
      inspectWithBounds(Math.max(0, Number(lifeIdInput.value) - 1));
    });
    byId<HTMLButtonElement>("btn-life-next").addEventListener("click", () => {
      const maxId = Math.max(0, (this.latestWorld?.overview.count ?? 1) - 1);
      inspectWithBounds(Math.min(maxId, Number(lifeIdInput.value) + 1));
    });
    byId<HTMLButtonElement>("btn-life-random").addEventListener("click", () => {
      const spagIds = this.latestWorld?.spaghetti.samplePersonIds;
      if (spagIds && spagIds.length > 0) {
        const pick = spagIds[Math.floor(Math.random() * spagIds.length)] ?? 0;
        inspectWithBounds(pick);
        return;
      }
      const count = this.latestWorld?.overview.count ?? 1;
      inspectWithBounds(Math.floor(Math.random() * count));
    });
    byId<HTMLSelectElement>("life-sample-select").addEventListener("change", (ev) => {
      const sel = ev.currentTarget as HTMLSelectElement;
      const idVal = Number(sel.value);
      if (Number.isInteger(idVal) && idVal >= 0) {
        lifeIdInput.value = String(idVal);
        inspectWithBounds(idVal);
      }
    });

    // Model & Notes mode toggle + equation filter
    byId<HTMLButtonElement>("notes-mode-eq").addEventListener("click", () => {
      byId<HTMLButtonElement>("notes-mode-eq").setAttribute("aria-pressed", "true");
      byId<HTMLButtonElement>("notes-mode-insights").setAttribute("aria-pressed", "false");
      byId<HTMLElement>("equations-view").hidden = false;
      byId<HTMLElement>("insights-view").hidden = true;
    });
    byId<HTMLButtonElement>("notes-mode-insights").addEventListener("click", () => {
      byId<HTMLButtonElement>("notes-mode-eq").setAttribute("aria-pressed", "false");
      byId<HTMLButtonElement>("notes-mode-insights").setAttribute("aria-pressed", "true");
      byId<HTMLElement>("equations-view").hidden = true;
      byId<HTMLElement>("insights-view").hidden = false;
    });
    byId<HTMLInputElement>("eq-filter").addEventListener("input", () => {
      if (this.latestEquations) {
        this.renderEquations(this.latestEquations);
      }
    });

    // Live Equations category filter chips
    const eqCatBar = byId<HTMLElement>("eq-category-bar");
    for (const btn of Array.from(
      eqCatBar.querySelectorAll<HTMLButtonElement>("button[data-eq-cat]"),
    )) {
      btn.addEventListener("click", () => {
        this.eqCategory = (btn.dataset.eqCat ?? "all") as typeof this.eqCategory;
        for (const sib of Array.from(
          eqCatBar.querySelectorAll<HTMLButtonElement>("button[data-eq-cat]"),
        )) {
          sib.setAttribute("aria-pressed", sib === btn ? "true" : "false");
        }
        if (this.latestEquations) {
          this.renderEquations(this.latestEquations);
        }
      });
    }

    // Live Equations display format toggle (Rendered MathML vs raw LaTeX)
    byId<HTMLButtonElement>("eq-render-math").addEventListener("click", () => {
      this.eqRenderMode = "rendered";
      byId<HTMLButtonElement>("eq-render-math").setAttribute("aria-pressed", "true");
      byId<HTMLButtonElement>("eq-render-latex").setAttribute("aria-pressed", "false");
      if (this.latestEquations) {
        this.renderEquations(this.latestEquations);
      }
    });
    byId<HTMLButtonElement>("eq-render-latex").addEventListener("click", () => {
      this.eqRenderMode = "latex";
      byId<HTMLButtonElement>("eq-render-math").setAttribute("aria-pressed", "false");
      byId<HTMLButtonElement>("eq-render-latex").setAttribute("aria-pressed", "true");
      if (this.latestEquations) {
        this.renderEquations(this.latestEquations);
      }
    });

    // Patch Notes & Puzzles filters & sort
    byId<HTMLInputElement>("insights-filter").addEventListener("input", () => {
      if (this.latestInsights) this.renderInsights(this.latestInsights);
    });
    const insCatBar = byId<HTMLElement>("insights-category-bar");
    for (const btn of Array.from(
      insCatBar.querySelectorAll<HTMLButtonElement>("button[data-ins-cat]"),
    )) {
      btn.addEventListener("click", () => {
        this.insightsCategory = (btn.dataset.insCat ?? "all") as typeof this.insightsCategory;
        for (const sib of Array.from(
          insCatBar.querySelectorAll<HTMLButtonElement>("button[data-ins-cat]"),
        )) {
          sib.setAttribute("aria-pressed", sib === btn ? "true" : "false");
        }
        if (this.latestInsights) this.renderInsights(this.latestInsights);
      });
    }
    byId<HTMLSelectElement>("insights-sort").addEventListener("change", (ev) => {
      this.insightsSort =
        (ev.currentTarget as HTMLSelectElement).value === "chronological"
          ? "chronological"
          : "latest";
      if (this.latestInsights) this.renderInsights(this.latestInsights);
    });

    // Accessible Copy-Button delegation via Invoker Commands + fallback (copy-button guide)
    this.bindCopyCommands();

    // World Aggregate Causal Chain Dial (lazy-loads on open)
    byId<HTMLDetailsElement>("world-agg-details").addEventListener("toggle", (ev) => {
      if ((ev.currentTarget as HTMLDetailsElement).open && this.latestWorld) {
        void this.refreshAggregateCausalDial();
      }
    });

    // Stage 2: Enrollment actions (parameters live exclusively in Left Inspector)
    byId<HTMLButtonElement>("btn-enroll-no-bias").addEventListener("click", () => {
      this.settings.enroll = {
        rec: "pop",
        dem: 100,
        q: 100,
        ses: 100,
        vasc: 100,
        old: 100,
        men: 100,
      };
      this.renderStageControls();
      this.syncHudBadges();
      void this.runPipelineAction("enrollment");
    });

    // Stage 3: Selection Plot Lens & interactive hover/click
    const selYSelect = byId<HTMLSelectElement>("select-quick-y");
    clearElement(selYSelect);
    for (const yOpt of SELECTION_Y_OPTIONS) {
      const spec = MEASUREMENT_PHENOTYPE_SPECS.find((s) => s.key === yOpt);
      const opt = createEl("option", undefined, spec ? `${spec.label} (${spec.key})` : yOpt);
      opt.value = yOpt;
      selYSelect.appendChild(opt);
    }
    selYSelect.addEventListener("change", () => {
      this.settings.select.y = selYSelect.value as LongitudinalVarId;
      this.syncHudBadges();
      void this.runPipelineAction("selection");
    });

    byId<HTMLButtonElement>("btn-select-reseed").addEventListener("click", () => {
      this.settings.select.seed = Math.max(1, (this.settings.select.seed + 1) % 99999);
      this.renderStageControls();
      this.syncHudBadges();
      void this.runPipelineAction("selection");
    });

    this.bindSvgScatterInteraction(
      byId<HTMLElement>("select-svg-host"),
      byId<HTMLElement>("select-hover-tip"),
      (pid, age) => {
        void this.openInlineLifeDrawer(byId("select-inline-life"), pid, { lockAge: age });
      },
    );

    // Stage 4: Measurement Plot Lens
    const measPhenoSel = byId<HTMLSelectElement>("meas-quick-pheno");
    clearElement(measPhenoSel);
    for (const spec of MEASUREMENT_PHENOTYPE_SPECS) {
      const opt = createEl("option", undefined, `${spec.label} (${spec.key})`);
      opt.value = spec.key;
      measPhenoSel.appendChild(opt);
    }
    measPhenoSel.addEventListener("change", () => {
      this.selectedMeasurePheno = measPhenoSel.value as PhenotypeId;
      this.settings.measure.msVar = this.selectedMeasurePheno;
      this.renderStageControls();
      this.syncHudBadges();
      void this.runPipelineAction("measurement");
    });

    // Stage 5: Analysis Plot Lens & interactive hover/click
    const populateVarSelect = (sel: HTMLSelectElement, vars: readonly string[]): void => {
      clearElement(sel);
      for (const v of vars) {
        const spec = MEASUREMENT_PHENOTYPE_SPECS.find((s) => s.key === v);
        const opt = createEl("option", undefined, spec ? `${spec.label} (${v})` : "Age (yrs)");
        opt.value = v;
        sel.appendChild(opt);
      }
    };

    const applyAnalysisLens = (): void => {
      this.syncHudBadges();
      void this.runPipelineAction("analysis");
    };
    byId<HTMLSelectElement>("analysis-quick-mode").addEventListener("change", (ev) => {
      this.settings.analysis.mode = (ev.currentTarget as HTMLSelectElement)
        .value as AnalysisViewMode;
      applyAnalysisLens();
    });
    byId<HTMLSelectElement>("analysis-quick-color").addEventListener("change", (ev) => {
      this.settings.analysis.color = (ev.currentTarget as HTMLSelectElement)
        .value as AnalysisColorMode;
      applyAnalysisLens();
    });
    byId<HTMLInputElement>("analysis-quick-fit").addEventListener("change", (ev) => {
      this.settings.analysis.fit = (ev.currentTarget as HTMLInputElement).checked;
      applyAnalysisLens();
    });
    byId<HTMLInputElement>("analysis-quick-truth").addEventListener("change", (ev) => {
      this.settings.analysis.truth = (ev.currentTarget as HTMLInputElement).checked;
      applyAnalysisLens();
    });

    this.bindSvgScatterInteraction(
      byId<HTMLElement>("analysis-scatter-host"),
      byId<HTMLElement>("analysis-hover-tip"),
      (pid, age) => {
        void this.openInlineLifeDrawer(byId("analysis-inline-life"), pid, { lockAge: age });
      },
    );

    // Stage 6: Follow-up Plot Lens & interactive trace hover/click
    const fuLx = byId<HTMLSelectElement>("follow-quick-lx");
    populateVarSelect(fuLx, ["age", ...PHENOTYPE_IDS]);

    const applyFollowLens = (): void => {
      this.syncHudBadges();
      void this.runPipelineAction("followup");
    };
    byId<HTMLSelectElement>("follow-quick-view").addEventListener("change", (ev) => {
      this.settings.analysis.lview =
        (ev.currentTarget as HTMLSelectElement).value === "chg" ? "chg" : "traj";
      applyFollowLens();
    });
    byId<HTMLSelectElement>("follow-quick-time").addEventListener("change", (ev) => {
      this.settings.analysis.ltime =
        (ev.currentTarget as HTMLSelectElement).value === "years" ? "years" : "age";
      applyFollowLens();
    });
    fuLx.addEventListener("change", () => {
      this.settings.analysis.lx = fuLx.value as AnalysisVarId;
      applyFollowLens();
    });
    byId<HTMLInputElement>("follow-quick-truth").addEventListener("change", (ev) => {
      this.settings.analysis.ltruth = (ev.currentTarget as HTMLInputElement).checked;
      applyFollowLens();
    });

    this.bindSvgScatterInteraction(
      byId<HTMLElement>("follow-courses-host"),
      byId<HTMLElement>("follow-hover-tip"),
      (pid, age) => {
        const fu = this.latestPipeline?.followup;
        const trace = fu?.courses.find((c) => c.personId === pid);
        const startAge = trace?.entryAge ?? age;
        const yrs = fu?.years ?? this.settings.analysis.yrs;
        const visitAges = trace
          ? trace.ages.filter((_, i) => trace.attended[i] !== false)
          : undefined;
        void this.openInlineLifeDrawer(byId("follow-inline-life"), pid, {
          lockAge: startAge,
          followupBand: [startAge, startAge + yrs],
          ...(visitAges ? { visitAges } : {}),
        });
      },
    );

    // Stage 7: Clinical Trial Plot Lens & actions (trial design parameters live in Left Inspector)
    byId<HTMLButtonElement>("btn-interv-rerand").addEventListener("click", () => {
      this.settings.interv.seed = Math.max(1, (this.settings.interv.seed + 1) % 99999);
      this.renderStageControls();
      this.syncHudBadges();
      void this.runPipelineAction("intervention");
    });
    byId<HTMLSelectElement>("interv-quick-view").addEventListener("change", (ev) => {
      this.settings.interv.view =
        (ev.currentTarget as HTMLSelectElement).value === "chg" ? "chg" : "traj";
      this.syncHudBadges();
      void this.runPipelineAction("intervention");
    });

    this.bindSvgScatterInteraction(
      byId<HTMLElement>("interv-svg-host"),
      byId<HTMLElement>("interv-hover-tip"),
      (pid, age) => {
        const iv = this.latestPipeline?.intervention;
        const trace = iv?.courses.find((c) => c.personId === pid);
        const startAge = trace?.entryAge ?? age;
        const yrs = iv?.years ?? this.settings.interv.yrs;
        const visitAges = trace
          ? trace.years.map((dt) => startAge + dt).filter((_, i) => trace.attended[i] !== false)
          : undefined;
        void this.openInlineLifeDrawer(byId("interv-inline-life"), pid, {
          lockAge: startAge,
          followupBand: [startAge, startAge + yrs],
          ...(visitAges ? { visitAges } : {}),
        });
      },
    );
  }

  private bindSvgScatterInteraction(
    svgHost: HTMLElement,
    tipEl: HTMLElement,
    onPick: (personId: number, age: number) => void,
  ): void {
    svgHost.addEventListener("pointermove", (ev) => {
      const target = ev.target;
      if (!(target instanceof Element)) return;
      const el = target.closest<SVGElement>("[data-person-id]");
      if (!el) {
        tipEl.hidden = true;
        return;
      }
      const pid = Number(el.dataset.personId ?? "0");
      const age = el.dataset.age ?? el.dataset.entryAge ?? "";
      const val = el.dataset.val ?? el.dataset.yVal ?? "";
      const trueVal = el.dataset.true ?? "";
      const xVal = el.dataset.xVal ?? "";
      const slopeMeas = el.dataset.slopeMeas ?? "";
      const slopeTrue = el.dataset.slopeTrue ?? "";
      const tag =
        el.dataset.tag ??
        el.dataset.kind ??
        (el.dataset.bio ? `${el.dataset.bio} · ${el.dataset.stage ?? ""}` : "Participant");

      tipEl.replaceChildren();
      const strong = createEl("strong", undefined, `Life #${pid.toLocaleString("en-US")} · ${tag}`);
      let msg = `Entry / study age ${age}`;
      if (slopeMeas) {
        msg = `Entry ${age}y • Slope ${slopeMeas}/yr (true ${slopeTrue}/yr)`;
      } else if (xVal && val) {
        msg = `Age ${age}: X=${xVal}, Y=${val}`;
      } else if (val) {
        msg = `Age ${age}: ${val}${trueVal && trueVal !== val ? ` (true ${trueVal})` : ""}`;
      }
      const detail = createEl("div", undefined, msg);
      tipEl.append(strong, detail);
      tipEl.hidden = false;

      const card = svgHost.parentElement;
      if (card) {
        const rect = card.getBoundingClientRect();
        const px = (ev as PointerEvent).clientX - rect.left;
        const py = (ev as PointerEvent).clientY - rect.top;
        tipEl.style.left = `${Math.max(8, Math.min(rect.width - 210, px + 12))}px`;
        tipEl.style.top = `${Math.max(8, py - 44)}px`;
      }
    });
    svgHost.addEventListener("pointerleave", () => {
      tipEl.hidden = true;
    });
    svgHost.addEventListener("click", (ev) => {
      const target = ev.target;
      if (!(target instanceof Element)) return;
      const el = target.closest<SVGElement>("[data-person-id]");
      if (!el) return;
      const pid = Number(el.dataset.personId);
      const age = Number(el.dataset.age ?? el.dataset.entryAge ?? "70");
      if (Number.isInteger(pid) && pid >= 0) {
        onPick(pid, Number.isFinite(age) ? age : 70);
      }
    });
  }

  private async openInlineLifeDrawer(
    drawerEl: HTMLElement,
    personId: number,
    context?: LifeDetailContext,
  ): Promise<void> {
    try {
      const res = await this.callWorker({
        type: "evaluateLife",
        personId,
        minAge: 40,
        maxAge: 110,
      });
      const life = res.data;
      drawerEl.replaceChildren();
      const hdr = createEl("div", "hud-strip-header");
      hdr.appendChild(
        createEl(
          "h3",
          undefined,
          `Life #${life.personId.toLocaleString("en-US")} (${life.sex}, ${life.apoeLabel}, b.${life.birthYear})`,
        ),
      );
      const btns = createEl("div", "btn-group");
      const jumpBtn = createEl("button", "btn btn-secondary btn-compact", "Full Life View →");
      jumpBtn.type = "button";
      jumpBtn.addEventListener("click", () => {
        this.latestLife = life;
        this.renderLifeResults(life);
        this.selectTabById("tab-life");
      });
      const closeBtn = createEl("button", "btn btn-compact", "Close");
      closeBtn.type = "button";
      closeBtn.addEventListener("click", () => {
        drawerEl.hidden = true;
        drawerEl.replaceChildren();
      });
      btns.append(jumpBtn, closeBtn);
      hdr.appendChild(btns);

      const host = createEl("div");
      drawerEl.append(hdr, host);
      drawerEl.hidden = false;
      mountLifeDetailInteractive(host, life, {
        activeTracks: Array.from(this.activeLifeTracks),
        ...(context !== undefined ? { context } : {}),
      });
    } catch (err: unknown) {
      this.setError(err instanceof Error ? err.message : String(err));
    }
  }

  private renderLifeTrackChips(): void {
    const bar = byId<HTMLElement>("life-tracks-bar");
    clearElement(bar);
    for (const spec of LIFE_TRACK_SPECS) {
      const btn = createEl("button", "chip-btn", spec.shortLabel);
      btn.type = "button";
      btn.setAttribute("aria-pressed", this.activeLifeTracks.has(spec.key) ? "true" : "false");
      btn.addEventListener("click", () => {
        if (this.activeLifeTracks.has(spec.key)) {
          if (this.activeLifeTracks.size > 1) {
            this.activeLifeTracks.delete(spec.key);
          }
        } else {
          this.activeLifeTracks.add(spec.key);
        }
        btn.setAttribute("aria-pressed", this.activeLifeTracks.has(spec.key) ? "true" : "false");
        if (this.latestLife) {
          this.mountLifeDetailChart(this.latestLife);
        }
      });
      bar.appendChild(btn);
    }
  }

  private defaultYForSelectionStrategy(canonical: string): LongitudinalVarId {
    switch (canonical) {
      case "a4":
      case "resist":
        return "amy";
      case "taupos":
        return "tau";
      case "mci":
      case "dementia":
        return "cdr";
      case "nondem":
        return "mmse";
      default:
        return "mem";
    }
  }

  private scheduleSelectionRefresh(): void {
    if (this.selectionAutoRunTimer !== null) {
      window.clearTimeout(this.selectionAutoRunTimer);
    }
    this.selectionAutoRunTimer = window.setTimeout(() => {
      this.selectionAutoRunTimer = null;
      if (this.latestWorld) {
        void this.runPipelineAction("selection");
      }
    }, 220);
  }

  private mountLifeDetailChart(life: EvaluateLifePayload): void {
    mountLifeDetailInteractive(byId("life-svg-host"), life, {
      activeTracks: Array.from(this.activeLifeTracks),
      initialScaleMode: this.lifeScaleMode,
      ...(this.lifeRestAge !== undefined ? { restAge: this.lifeRestAge } : {}),
      onScaleModeChange: (mode) => {
        this.lifeScaleMode = mode;
      },
      onRestAgeChange: (age) => {
        this.lifeRestAge = age;
      },
    });
  }

  private syncLifeSampleDropdown(personId: number): void {
    const select = byId<HTMLSelectElement>("life-sample-select");
    const targetVal = String(personId);
    const existingCustom = select.querySelector<HTMLOptionElement>('option[data-custom="true"]');
    const hasMatch = Array.from(select.options).some(
      (o) => o.dataset.custom !== "true" && o.value === targetVal,
    );
    if (hasMatch) {
      existingCustom?.remove();
      select.value = targetVal;
      return;
    }
    const customOpt = existingCustom ?? createEl("option");
    customOpt.dataset.custom = "true";
    customOpt.value = "";
    customOpt.textContent = `Custom — Person #${personId.toLocaleString("en-US")}`;
    if (!existingCustom) {
      select.prepend(customOpt);
    }
    select.value = "";
  }

  private async loadBaselineFromDist(): Promise<void> {
    const standalone = this.readStandaloneBundleData();
    if (standalone?.baselineSettings) {
      this.baselineSettings = structuredClone(standalone.baselineSettings);
      this.settings = structuredClone(standalone.baselineSettings);
      this.selectionPreset = standalone.baselineSettings.select.strat;
      return;
    }
    try {
      const resp = await fetch("../configs/v105-default.json");
      if (!resp.ok) return;
      const text = await resp.text();
      const parsed = loadSettingsFromJsonText(text);
      if (parsed.validation.valid) {
        this.baselineSettings = structuredClone(parsed.settings);
        this.settings = parsed.settings;
        this.selectionPreset = parsed.settings.select.strat;
      }
    } catch {
      this.baselineSettings = createDefaultSettings();
      this.settings = createDefaultSettings();
    }
  }

  private async loadInsightsFromDist(): Promise<void> {
    const standalone = this.readStandaloneBundleData();
    if (standalone?.insights) {
      this.renderInsights(normalizeInsightsDocument(standalone.insights));
      return;
    }
    const root = byId<HTMLElement>("insights-root");
    clearElement(root);
    try {
      const resp = await fetch("../configs/insights.json");
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const json: unknown = await resp.json();
      const doc = normalizeInsightsDocument(json);
      this.renderInsights(doc);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      root.appendChild(
        createEl("p", "placeholder-note", `Could not load configs/insights.json (${msg}).`),
      );
    }
  }

  private bindCopyCommands(): void {
    const timers = new WeakMap<HTMLElement, number>();
    let lastMessage = "";

    const report = (button: HTMLElement, ok: boolean): void => {
      const tip = button.nextElementSibling;
      const existing = timers.get(button);
      if (existing !== undefined) window.clearTimeout(existing);
      button.removeAttribute("data-copied");
      button.removeAttribute("data-failed");
      let message = ok ? "Copied" : "Copy failed";
      if (message === lastMessage) message += "\u00A0";
      lastMessage = message;
      if (tip instanceof HTMLElement) tip.textContent = "";
      void button.offsetWidth;
      button.setAttribute(ok ? "data-copied" : "data-failed", "");
      requestAnimationFrame(() => {
        if (tip instanceof HTMLElement) tip.textContent = message;
      });
      timers.set(
        button,
        window.setTimeout(() => {
          button.removeAttribute("data-copied");
          button.removeAttribute("data-failed");
          if (tip instanceof HTMLElement) tip.textContent = "";
        }, 2000),
      );
    };

    const copyTarget = async (button: HTMLElement, target: Element | null): Promise<void> => {
      if (!target) return;
      const text =
        target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
          ? target.value
          : (target.textContent ?? "").trim();
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        report(button, true);
      } catch {
        report(button, false);
      }
    };

    if ("CommandEvent" in window) {
      document.addEventListener(
        "command",
        (ev: Event) => {
          const cmdEv = ev as Event & {
            readonly command?: string;
            readonly source?: HTMLElement;
          };
          if (cmdEv.command !== "--copy" || !cmdEv.source) return;
          void copyTarget(cmdEv.source, ev.target instanceof Element ? ev.target : null);
        },
        true,
      );
    } else {
      document.addEventListener("click", (ev) => {
        if (ev.defaultPrevented) return;
        const targetEl = ev.target;
        if (!(targetEl instanceof Element)) return;
        const button = targetEl.closest<HTMLElement>('button[command="--copy"]');
        if (!button) return;
        const forId = button.getAttribute("commandfor");
        if (!forId) return;
        void copyTarget(button, document.getElementById(forId));
      });
    }
  }

  private renderInsights(doc: NormalizedInsightsDocument): void {
    this.latestInsights = doc;
    renderInsightsPanel({
      doc,
      category: this.insightsCategory,
      sort: this.insightsSort,
    });
  }

  private renderInspectorByScope(): void {
    this.renderCategoryPills();
    if (this.isGlobalInspectorFilter()) {
      this.renderWorldControls();
      this.renderCohortControls();
      this.renderStageControls();
    } else if (this.inspectorScope === "world") {
      this.renderWorldControls();
      this.renderCohortControls();
    } else {
      this.renderStageControls();
    }
    this.syncInspectorScopeHint();
    this.syncExpandAllButton();
  }

  private renderAllControls(): void {
    this.renderWorldControls();
    this.renderCohortControls();
    this.renderStageControls();
    this.syncExpandAllButton();
    this.syncHudBadges();
  }

  private syncHudBadges(): void {
    byId<HTMLElement>("hud-telemetry").textContent =
      `N=${this.settings.world.p.N.toLocaleString("en-US")} • Seed ${this.settings.world.p.seed} • Year ${this.settings.world.p.studyYear}`;

    const diff = computeSettingsDiff(this.settings, this.baselineSettings);
    const diffBadge = byId<HTMLButtonElement>("hud-diff-badge");
    const diffMenuBtn = byId<HTMLButtonElement>("btn-open-diff");
    diffMenuBtn.textContent = `Review Modified (${diff.totalDiffCount})`;
    if (diff.totalDiffCount > 0) {
      diffBadge.textContent = `${diff.totalDiffCount} edited`;
      diffBadge.className = "hud-pill hud-pill-dirty";
    } else {
      diffBadge.textContent = "v104 Baseline";
      diffBadge.className = "hud-pill";
    }

    const worldStale =
      this.lastRunWorldJson !== "" && JSON.stringify(this.settings.world) !== this.lastRunWorldJson;
    const pipeKey = JSON.stringify({
      world: this.settings.world,
      enroll: this.settings.enroll,
      select: this.settings.select,
      preset: this.selectionPreset,
      measure: this.settings.measure,
      analysis: this.settings.analysis,
      interv: this.settings.interv,
    });
    const pipeStale = this.lastRunPipelineJson !== "" && pipeKey !== this.lastRunPipelineJson;
    const pipeStaleFromWorld =
      pipeStale &&
      this.lastRunWorldJson !== "" &&
      JSON.stringify(this.settings.world) !== this.lastRunPipelineWorldJson;

    const runWorldBtn = byId<HTMLButtonElement>("btn-run-world");
    runWorldBtn.classList.toggle("btn-stale", worldStale);
    const worldTipText = worldStale
      ? "World rules changed since the last run — click Run World to re-simulate the population."
      : "Population simulation is up to date with current World Rules.";
    byId<HTMLElement>("tooltip-run-world").textContent = worldTipText;

    const runPipeBtn = byId<HTMLButtonElement>("btn-run-pipeline");
    runPipeBtn.classList.toggle("btn-stale", pipeStale);
    const pipeTipText = !pipeStale
      ? "Study pipeline results are up to date with current World & Study settings."
      : pipeStaleFromWorld
        ? "World parameters changed since the last Study run — click Run Study to update downstream results."
        : "Study pipeline settings changed since the last run — click Run Study to recompute.";
    byId<HTMLElement>("tooltip-run-pipeline").textContent = pipeTipText;

    if (!Object.hasOwn(HTMLElement.prototype, "popover")) {
      runWorldBtn.title = worldTipText;
      runPipeBtn.title = pipeTipText;
    }
    this.renderStudyContextRibbon();
  }

  private renderStudyContextRibbon(): void {
    const ribbon = byId<HTMLElement>("study-context-ribbon");
    const studyTabs = new Set([
      "tab-enroll",
      "tab-select",
      "tab-measure",
      "tab-analysis",
      "tab-follow",
      "tab-interv",
    ]);
    if (!studyTabs.has(this.activeTabId)) {
      ribbon.hidden = true;
      return;
    }

    ribbon.hidden = false;
    clearElement(ribbon);
    ribbon.appendChild(createEl("span", "ctx-ribbon-label", "Active Pipeline:"));

    const adMode = getAdCascadeMode(this.settings.world.p);
    const adTxt =
      adMode === "expanded" ? "AD Expanded" : adMode === "basic" ? "AD Basic" : "AD Off";
    const worldMod =
      JSON.stringify(this.settings.world) !== JSON.stringify(this.baselineSettings.world);
    const enrollMod =
      JSON.stringify(this.settings.enroll) !== JSON.stringify(this.baselineSettings.enroll);
    const selectMod =
      JSON.stringify(this.settings.select) !== JSON.stringify(this.baselineSettings.select);
    const measMod =
      JSON.stringify(this.settings.measure) !== JSON.stringify(this.baselineSettings.measure);

    const recLabels: Readonly<Record<EnrollmentConfig["rec"], string>> = {
      pop: "Population",
      clinic: "Memory clinic",
      vol: "Volunteers",
    };

    const chips: readonly {
      readonly text: string;
      readonly modified: boolean;
      readonly jump: () => void;
    }[] = [
      {
        text: `World: ${adTxt} · N=${(this.settings.world.p.N / 1000).toFixed(0)}k`,
        modified: worldMod,
        jump: () => {
          this.setInspectorCollapsed(false);
          this.setInspectorScope("world");
        },
      },
      {
        text: `Enroll: ${recLabels[this.settings.enroll.rec]}`,
        modified: enrollMod,
        jump: () => {
          this.setInspectorCollapsed(false);
          this.studyCategory = "enrollment";
          this.setInspectorScope("study");
          this.renderInspectorByScope();
        },
      },
      {
        text: `Select: ${this.settings.select.strat} (${this.settings.select.meas ? "Measured" : "True"})`,
        modified: selectMod,
        jump: () => {
          this.setInspectorCollapsed(false);
          this.studyCategory = "selection";
          this.setInspectorScope("study");
          this.renderInspectorByScope();
        },
      },
      {
        text: `Measure: ${this.settings.measure.mx.fu ? "Dropout ON" : "Dropout OFF"}`,
        modified: measMod,
        jump: () => {
          this.setInspectorCollapsed(false);
          this.studyCategory = "measurement";
          this.setInspectorScope("study");
          this.renderInspectorByScope();
        },
      },
    ];

    chips.forEach((item, idx) => {
      if (idx > 0) {
        const arr = createEl("span", "rail-arrow", "→");
        arr.setAttribute("aria-hidden", "true");
        ribbon.appendChild(arr);
      }
      const btn = createEl(
        "button",
        `ctx-chip${item.modified ? " ctx-chip-modified" : ""}`,
        item.text,
      );
      btn.type = "button";
      btn.title = "Click to open and edit these assumptions in the Inspector";
      btn.addEventListener("click", item.jump);
      ribbon.appendChild(btn);
    });
  }

  private bindHudTooltips(): void {
    const supportsPopover = Object.hasOwn(HTMLElement.prototype, "popover");
    const supportsInterest = "interestForElement" in HTMLButtonElement.prototype;
    const supportsAnchor =
      typeof CSS !== "undefined" &&
      typeof CSS.supports === "function" &&
      CSS.supports("position-area: block-end");
    if (!supportsPopover || supportsInterest) return;

    const pairs: readonly [string, string][] = [
      ["btn-run-world", "tooltip-run-world"],
      ["btn-run-pipeline", "tooltip-run-pipeline"],
    ];

    for (const [btnId, tipId] of pairs) {
      const btn = byId<HTMLButtonElement>(btnId);
      const tip = byId<HTMLElement>(tipId);
      let hideTimer: number | null = null;

      const cancelHide = (): void => {
        if (hideTimer !== null) {
          window.clearTimeout(hideTimer);
          hideTimer = null;
        }
      };

      const positionFallback = (): void => {
        if (supportsAnchor) return;
        tip.classList.add("hud-tooltip-fallback");
        const r = btn.getBoundingClientRect();
        const tipW = tip.offsetWidth || 260;
        const left = Math.max(
          8,
          Math.min(window.innerWidth - tipW - 8, r.left + r.width / 2 - tipW / 2),
        );
        tip.style.left = `${left}px`;
        tip.style.top = `${r.bottom + 6}px`;
      };

      const showTip = (): void => {
        cancelHide();
        if (!tip.matches(":popover-open")) {
          try {
            tip.showPopover();
          } catch {
            return;
          }
        }
        positionFallback();
      };

      const scheduleHide = (): void => {
        cancelHide();
        hideTimer = window.setTimeout(() => {
          if (tip.matches(":popover-open")) {
            try {
              tip.hidePopover();
            } catch {
              // ignore
            }
          }
        }, 120);
      };

      btn.addEventListener("pointerenter", showTip);
      btn.addEventListener("pointerleave", scheduleHide);
      btn.addEventListener("focus", showTip);
      btn.addEventListener("blur", scheduleHide);
      tip.addEventListener("pointerenter", cancelHide);
      tip.addEventListener("pointerleave", scheduleHide);
      btn.addEventListener("keydown", (ev) => {
        if (ev.key === "Escape" && tip.matches(":popover-open")) {
          try {
            tip.hidePopover();
          } catch {
            // ignore
          }
        }
      });
    }
  }

  private buildControlNode(
    idPrefix: string,
    def: ParamDef,
    currentVal: number | boolean | string,
    baselineVal: number | boolean | string | undefined,
    onChange: (nextVal: number | boolean | string) => void,
    onReset?: () => void,
  ): HTMLElement {
    const inputId = `${idPrefix}-${def.key.replaceAll(".", "-")}`;
    const hintId = `${inputId}-hint`;
    const isModified = baselineVal !== undefined && currentVal !== baselineVal;

    if (def.type === "boolean") {
      const wrap = createEl(
        "div",
        `control-item control-item-toggle${isModified ? " is-modified" : ""}`,
      );
      const toggleMain = createEl("div", "toggle-main");
      const input = createEl("input");
      input.type = "checkbox";
      input.id = inputId;
      input.checked = Boolean(currentVal);
      input.setAttribute("aria-describedby", hintId);

      const textWrap = createEl("div");
      const label = createEl("label", undefined, def.label);
      label.htmlFor = inputId;
      const hint = createEl(
        "div",
        "control-hint",
        def.citation ? `${def.key} — ${def.citation}` : def.key,
      );
      hint.id = hintId;
      textWrap.append(label, hint);
      toggleMain.append(input, textWrap);
      wrap.appendChild(toggleMain);

      let resetBtn: HTMLButtonElement | null = null;
      if (onReset) {
        resetBtn = createEl("button", "mini-btn", "Reset");
        resetBtn.type = "button";
        resetBtn.hidden = !isModified;
        resetBtn.addEventListener("click", onReset);
        wrap.appendChild(resetBtn);
      }

      input.addEventListener("change", () => {
        onChange(input.checked);
        const nowMod = baselineVal !== undefined && input.checked !== baselineVal;
        wrap.classList.toggle("is-modified", nowMod);
        if (resetBtn) resetBtn.hidden = !nowMod;
        this.syncHudBadges();
      });

      return wrap;
    }

    const wrap = createEl("div", `control-item${isModified ? " is-modified" : ""}`);
    const head = createEl("div", "control-head");
    const labelText = def.unit ? `${def.label} (${def.unit})` : def.label;
    const label = createEl("label", undefined, labelText);
    label.htmlFor = inputId;
    head.appendChild(label);

    let resetBtn: HTMLButtonElement | null = null;
    if (onReset) {
      resetBtn = createEl("button", "mini-btn", "Reset");
      resetBtn.type = "button";
      resetBtn.hidden = !isModified;
      resetBtn.addEventListener("click", onReset);
      head.appendChild(resetBtn);
    }
    wrap.appendChild(head);

    const markModified = (val: number | boolean | string): void => {
      const nowMod = baselineVal !== undefined && val !== baselineVal;
      wrap.classList.toggle("is-modified", nowMod);
      if (resetBtn) resetBtn.hidden = !nowMod;
      this.syncHudBadges();
    };

    if (def.type === "select" && def.options && def.options.length > 0) {
      const select = createEl("select");
      select.id = inputId;
      select.setAttribute("aria-describedby", hintId);
      for (const optDef of def.options) {
        const opt = createEl("option", undefined, optDef.label);
        opt.value = String(optDef.value);
        if (String(optDef.value) === String(currentVal)) {
          opt.selected = true;
        }
        select.appendChild(opt);
      }
      select.addEventListener("change", () => {
        const nextVal = typeof def.default === "number" ? Number(select.value) : select.value;
        onChange(nextVal);
        markModified(nextVal);
      });
      wrap.appendChild(select);
    } else if (def.key === "seed") {
      const row = createEl("div", "control-inline-row");
      const input = createEl("input");
      input.type = "number";
      input.id = inputId;
      input.value = String(currentVal);
      if (def.min !== undefined) input.min = String(def.min);
      if (def.max !== undefined) input.max = String(def.max);
      input.step = "1";
      input.setAttribute("aria-describedby", hintId);

      const randBtn = createEl("button", "mini-btn", "Random");
      randBtn.type = "button";
      randBtn.title = "Pick a random PRNG seed";
      randBtn.addEventListener("click", () => {
        const lo = Math.max(1, def.min ?? 1);
        const nextSeed = lo + Math.floor(Math.random() * 99999);
        input.value = String(nextSeed);
        onChange(nextSeed);
        markModified(nextSeed);
      });

      input.addEventListener("change", () => {
        const parsed = Number(input.value);
        if (Number.isFinite(parsed)) {
          onChange(parsed);
          markModified(parsed);
        }
      });
      row.append(input, randBtn);
      wrap.appendChild(row);
    } else if (
      def.min !== undefined &&
      def.max !== undefined &&
      Number.isFinite(def.min) &&
      Number.isFinite(def.max) &&
      def.key !== "N"
    ) {
      const stepVal = deriveStep(def.min, def.max, def.step, def.integer);
      const row = createEl("div", "control-slider-row");
      const range = createEl("input");
      range.type = "range";
      range.min = String(def.min);
      range.max = String(def.max);
      range.step = String(stepVal);
      range.value = String(currentVal);
      range.setAttribute("aria-label", `${def.label} slider`);

      const numInput = createEl("input");
      numInput.type = "number";
      numInput.id = inputId;
      numInput.min = String(def.min);
      numInput.max = String(def.max);
      numInput.step = String(stepVal);
      numInput.value = String(currentVal);
      numInput.setAttribute("aria-describedby", hintId);

      range.addEventListener("input", () => {
        const parsed = Number(range.value);
        if (Number.isFinite(parsed)) {
          numInput.value = String(parsed);
          onChange(parsed);
          markModified(parsed);
        }
      });
      numInput.addEventListener("change", () => {
        const parsed = Number(numInput.value);
        if (Number.isFinite(parsed)) {
          const clamped = Math.max(def.min ?? parsed, Math.min(def.max ?? parsed, parsed));
          numInput.value = String(clamped);
          range.value = String(clamped);
          onChange(clamped);
          markModified(clamped);
        }
      });
      row.append(range, numInput);
      wrap.appendChild(row);
    } else {
      const input = createEl("input");
      input.type = "number";
      input.id = inputId;
      input.value = String(currentVal);
      if (def.min !== undefined) input.min = String(def.min);
      if (def.max !== undefined) input.max = String(def.max);
      if (def.step !== undefined) input.step = String(def.step);
      input.setAttribute("aria-describedby", hintId);
      input.addEventListener("change", () => {
        const parsed = Number(input.value);
        if (Number.isFinite(parsed)) {
          onChange(parsed);
          markModified(parsed);
        }
      });
      wrap.appendChild(input);

      if (def.key === "N") {
        const presets = createEl("div", "preset-row");
        for (const nVal of [10000, 30000, 60000, 120000, 240000]) {
          const pBtn = createEl("button", "mini-btn", `${nVal / 1000}k`);
          pBtn.type = "button";
          pBtn.addEventListener("click", () => {
            input.value = String(nVal);
            onChange(nVal);
            markModified(nVal);
          });
          presets.appendChild(pBtn);
        }
        wrap.appendChild(presets);
      }
    }

    const hintParts = [def.key];
    if (def.min !== undefined && def.max !== undefined) {
      hintParts.push(`[${def.min}..${def.max}]`);
    }
    if (def.citation) {
      hintParts.push(def.citation);
    }
    const hint = createEl("div", "control-hint", hintParts.join(" · "));
    hint.id = hintId;
    wrap.appendChild(hint);

    return wrap;
  }

  private renderWorldControls(): void {
    const root = byId<HTMLElement>("world-controls-root");
    clearElement(root);

    const filterText = byId<HTMLInputElement>("param-filter").value.trim().toLowerCase();
    const isGlobal = Boolean(filterText) || this.editedOnly;
    if (!isGlobal && this.inspectorTier === "essential") {
      this.renderWorldEssentialCockpit(root);
      return;
    }
    if (!isGlobal && this.worldCategory === "cohorts") return;

    const sections = getWorldControlSections();
    const baseP = this.baselineSettings.world.p;
    const curP = this.settings.world.p;

    for (const sec of sections) {
      if (!isGlobal && this.worldCategory !== "all" && this.worldCategory !== sec.id) {
        continue;
      }

      const secBlock = createEl("div");
      const secHeading = createEl("div", "section-block-title", sec.title);
      secBlock.appendChild(secHeading);

      let anyVisibleInSection = false;
      for (const grp of sec.groups) {
        const matchingParams = grp.params.filter((d) => {
          const key = d.key as keyof WorldParams;
          const isMod = getWorldParamValue(curP, key) !== getWorldParamValue(baseP, key);
          if (this.editedOnly && !isMod) return false;
          if (!filterText) return true;
          const hay = `${d.key} ${d.label} ${d.description} ${d.citation ?? ""}`.toLowerCase();
          return hay.includes(filterText);
        });

        if (matchingParams.length === 0) continue;
        anyVisibleInSection = true;

        const modCount = grp.params.filter((d) => {
          const k = d.key as keyof WorldParams;
          return getWorldParamValue(curP, k) !== getWorldParamValue(baseP, k);
        }).length;

        const isAdGroup = grp.id === "ad";
        const adMode = getAdCascadeMode(curP);
        const toggleKey = grp.toggleKey;
        const isGroupEnabled = isAdGroup
          ? adMode !== "off"
          : toggleKey !== undefined
            ? Boolean(getWorldParamValue(curP, toggleKey))
            : true;

        const card = createEl("div", "group-card");
        card.dataset.groupId = grp.id;
        card.dataset.enabled = isGroupEnabled ? "true" : "false";

        const details = createEl(
          "details",
          `group-details${toggleKey ? " has-master-toggle" : ""}`,
        );
        details.dataset.groupId = grp.id;
        if (filterText || this.editedOnly || this.openGroupIds.has(grp.id)) {
          details.open = true;
        }
        details.addEventListener("toggle", () => {
          if (details.open) this.openGroupIds.add(grp.id);
          else this.openGroupIds.delete(grp.id);
          this.syncExpandAllButton();
        });

        const summary = createEl("summary");
        summary.appendChild(createEl("span", undefined, grp.label));
        if (isAdGroup) {
          const modeLabel =
            adMode === "expanded" ? "Expanded" : adMode === "basic" ? "Basic" : "Off";
          summary.appendChild(createEl("span", `ad-mode-badge ad-mode-badge-${adMode}`, modeLabel));
        }
        const metaSpan = createEl("span", "summary-meta", `${matchingParams.length}`);
        if (modCount > 0) {
          const dot = createEl("span", "summary-diff-dot", `${modCount} edited`);
          summary.appendChild(dot);
        }
        summary.appendChild(metaSpan);
        details.appendChild(summary);

        // Master chain ON/OFF toggle placed as a sibling outside <summary>
        if (toggleKey) {
          const masterWrap = createEl("label", "master-toggle-wrap");
          const masterInput = createEl("input");
          masterInput.type = "checkbox";
          masterInput.checked = isGroupEnabled;
          masterInput.setAttribute("aria-label", `Enable ${grp.label}`);
          masterInput.addEventListener("change", () => {
            setWorldParamValue(this.settings, toggleKey, masterInput.checked);
            // Sync any mirrored checkbox inside the group body
            this.syncWorldToggleInDom(toggleKey, masterInput.checked);
            this.syncHudBadges();
            this.scheduleEquationRefresh();
          });
          masterWrap.append(masterInput, document.createTextNode("ON"));
          card.appendChild(masterWrap);
        }

        const body = createEl("div", "group-body");
        if (isAdGroup) {
          const modeBox = createEl("div", "ad-mode-panel");
          const modeSwitch = createEl("fieldset", "scope-switch ad-mode-switch");
          const modeLegend = createEl("legend", "visually-hidden", "Alzheimer's cascade mode");
          modeSwitch.appendChild(modeLegend);

          const modeChoices: readonly { readonly id: AdCascadeMode; readonly label: string }[] = [
            { id: "off", label: "Off" },
            { id: "basic", label: "Basic" },
            { id: "expanded", label: "Expanded" },
          ];
          for (const choice of modeChoices) {
            const btn = createEl("button", "scope-btn", choice.label);
            btn.type = "button";
            btn.setAttribute("aria-pressed", adMode === choice.id ? "true" : "false");
            btn.addEventListener("click", () => {
              if (getAdCascadeMode(this.settings.world.p) === choice.id) return;
              setAdCascadeMode(this.settings, choice.id);
              this.renderWorldControls();
              this.syncHudBadges();
              this.scheduleEquationRefresh();
            });
            modeSwitch.appendChild(btn);
          }

          const modeExplain =
            adMode === "expanded"
              ? "Expanded: plaque drives tau rise (xDrv) and AD toll splits across tau level (xwL), tau rise (xwC), and amyloid (xwA). Untreated lives match Basic bit-for-bit at weights (1, 0, 0)."
              : adMode === "basic"
                ? "Basic (v104 default): amyloid triggers tau after a lag; 100% of AD toll comes from tau level present (plaqueDrive = 0%)."
                : "Off: Alzheimer's amyloid/tau cascade disabled (ad = false, adx = false).";

          modeBox.append(modeSwitch, createEl("p", "control-hint ad-mode-hint", modeExplain));
          body.appendChild(modeBox);
        }

        if (modCount > 0) {
          const actionsBar = createEl("div", "group-actions-bar");
          actionsBar.appendChild(createEl("span", "control-hint", `${modCount} modified in group`));
          const resetGrpBtn = createEl("button", "mini-btn", "Reset group");
          resetGrpBtn.type = "button";
          resetGrpBtn.addEventListener("click", () => {
            resetWorldGroup(this.settings, this.baselineSettings, grp.id);
            this.renderWorldControls();
            this.syncHudBadges();
            this.scheduleEquationRefresh();
          });
          actionsBar.appendChild(resetGrpBtn);
          body.appendChild(actionsBar);
        }

        const buildWorldParamControl = (def: ParamDef): HTMLElement => {
          const key = def.key as keyof WorldParams;
          const val = getWorldParamValue(curP, key);
          const baseVal = getWorldParamValue(baseP, key);
          const node = this.buildControlNode(
            "world",
            def,
            val,
            baseVal,
            (nextVal) => {
              setWorldParamValue(this.settings, key, nextVal as number | boolean);
              if (key === toggleKey) {
                this.syncWorldToggleInDom(key, Boolean(nextVal));
              }
              this.syncHudBadges();
              this.scheduleEquationRefresh();
            },
            () => {
              resetWorldParam(this.settings, this.baselineSettings, key);
              this.renderWorldControls();
              this.syncHudBadges();
              this.scheduleEquationRefresh();
            },
          );
          if (isAdGroup && AD_EXPANDED_ONLY_KEYS.has(key) && adMode !== "expanded") {
            node.classList.add("control-item-inactive-mode");
            node.title = "Applied when AD Cascade mode is set to Expanded";
          }
          return node;
        };

        if (isAdGroup) {
          const expParams = matchingParams.filter((d) =>
            AD_EXPANDED_ONLY_KEYS.has(d.key as keyof WorldParams),
          );
          const sharedParams = matchingParams.filter(
            (d) =>
              d.key !== "ad" &&
              d.key !== "adx" &&
              !AD_EXPANDED_ONLY_KEYS.has(d.key as keyof WorldParams),
          );
          if (expParams.length > 0 && (adMode === "expanded" || isGlobal)) {
            body.appendChild(createEl("div", "essential-sub-label", "Expanded Pathway Weights"));
            const expGrid = createEl("div", "control-grid");
            for (const def of expParams) expGrid.appendChild(buildWorldParamControl(def));
            body.appendChild(expGrid);
          }
          if (sharedParams.length > 0) {
            body.appendChild(
              createEl("div", "essential-sub-label", "Onset, Biomarker & Clinical Kinetics"),
            );
            const sharedGrid = createEl("div", "control-grid");
            for (const def of sharedParams) sharedGrid.appendChild(buildWorldParamControl(def));
            body.appendChild(sharedGrid);
          }
        } else {
          const grid = createEl("div", "control-grid");
          for (const def of matchingParams) {
            grid.appendChild(buildWorldParamControl(def));
          }
          body.appendChild(grid);
        }
        details.appendChild(body);
        card.appendChild(details);
        secBlock.appendChild(card);
      }

      if (anyVisibleInSection) {
        root.appendChild(secBlock);
      }
    }

    // Auto-render custom workspace chain controls (`world.ext.<chainId>`) with grounding badges
    if (
      this.workspaceLoaded &&
      this.workspaceLoaded.customChains.length > 0 &&
      (isGlobal || this.worldCategory === "all" || this.worldCategory === "chains")
    ) {
      const wsBlock = createEl("div");
      wsBlock.appendChild(
        createEl(
          "div",
          "section-block-title",
          `Lab Workspace Chains (${this.workspaceLoaded.name})`,
        ),
      );
      let anyVisibleWs = false;
      for (const ch of this.workspaceLoaded.customChains) {
        const curBag = this.settings.world.ext?.[ch.id] ?? {};
        const baseBag = this.baselineSettings.world.ext?.[ch.id] ?? {};
        const matchingParams = ch.paramsSchema.filter((d) => {
          const curVal = curBag[d.key] ?? d.default;
          const baseVal = baseBag[d.key] ?? d.default;
          if (this.editedOnly && curVal === baseVal) return false;
          if (!filterText) return true;
          const hay =
            `${ch.id} ${ch.label} ${d.key} ${d.label} ${d.description} ${d.citation ?? ""}`.toLowerCase();
          return hay.includes(filterText);
        });
        if (matchingParams.length === 0) continue;
        anyVisibleWs = true;

        const card = createEl("div", "group-card");
        card.dataset.groupId = `ext-${ch.id}`;
        const details = createEl("details", "group-details");
        details.open = true;
        const summary = createEl("summary");
        summary.appendChild(createEl("span", undefined, `${ch.label} [ext.${ch.id}]`));
        summary.appendChild(createEl("span", "summary-meta", `${matchingParams.length}`));
        details.appendChild(summary);

        const body = createEl("div", "group-body");
        if (ch.description) {
          body.appendChild(createEl("p", "control-hint", ch.description));
        }
        const grid = createEl("div", "controls-grid");
        for (const def of matchingParams) {
          const curVal = curBag[def.key] ?? def.default;
          const baseVal = baseBag[def.key] ?? def.default;
          const basisTag = (def.basis ?? "exploratory").toUpperCase();
          const labeledDef: ParamDef = {
            ...def,
            label: `${def.label} [${basisTag}]`,
          };
          const node = this.buildControlNode(
            `world-ext-${ch.id}`,
            labeledDef,
            curVal,
            baseVal,
            (nextVal) => {
              const nextBag = { ...(this.settings.world.ext?.[ch.id] ?? {}), [def.key]: nextVal };
              this.settings.world.ext = { ...(this.settings.world.ext ?? {}), [ch.id]: nextBag };
              this.syncHudBadges();
              this.scheduleEquationRefresh();
            },
            () => {
              const nextBag = { ...(this.settings.world.ext?.[ch.id] ?? {}), [def.key]: baseVal };
              this.settings.world.ext = { ...(this.settings.world.ext ?? {}), [ch.id]: nextBag };
              this.renderWorldControls();
              this.syncHudBadges();
              this.scheduleEquationRefresh();
            },
          );
          grid.appendChild(node);
        }
        body.appendChild(grid);
        details.appendChild(body);
        card.appendChild(details);
        wsBlock.appendChild(card);
      }
      if (anyVisibleWs) {
        root.appendChild(wsBlock);
      }
    }
  }

  private renderWorldEssentialCockpit(root: HTMLElement): void {
    const curP = this.settings.world.p;
    const baseP = this.baselineSettings.world.p;
    const sections = getWorldControlSections();
    const paramMap = new Map<string, ParamDef>();
    for (const sec of sections) {
      for (const grp of sec.groups) {
        for (const def of grp.params) {
          paramMap.set(def.key, def);
        }
      }
    }

    const shownWorldKeys = new Set<string>(["ad", "adx"]);

    // Dynamically derive built-in chain & determinant pills so any new WORLD_PARAM_DEFS
    // group with a toggleKey lands inside Causal Chains & Determinants automatically.
    const shortLabels: Readonly<Record<string, string>> = {
      aging: "Aging",
      mets: "Cardiometabolic",
      stroke: "Stroke",
      late: "LATE",
      lewy: "Lewy",
      ftld: "FTLD",
      sleep: "Sleep",
      engage: "Engagement",
      term: "Terminal",
      edu: "Education",
      gen: "APOE & PRS",
      rare: "Rare Genetics",
      reserve: "Reserve",
      resil: "Resilience",
      child: "Childhood",
    };

    const deriveTogglePills = (
      sectionId: "chains" | "baseline",
    ): { readonly key: keyof WorldParams; readonly label: string }[] => {
      const sec = sections.find((s) => s.id === sectionId);
      if (!sec) return [];
      const out: { readonly key: keyof WorldParams; readonly label: string }[] = [];
      for (const grp of sec.groups) {
        if (!grp.toggleKey || grp.id === "ad") continue;
        out.push({
          key: grp.toggleKey,
          label: shortLabels[grp.toggleKey] ?? grp.label,
        });
      }
      return out;
    };

    const adMode = getAdCascadeMode(curP);
    const chainPills = deriveTogglePills("chains");
    const detPills = deriveTogglePills("baseline");
    const customChains = this.workspaceLoaded?.customChains ?? [];

    const runKeys = new Set<keyof WorldParams>(["N", "seed", "studyYear"]);
    const chainAndDetKeys = new Set<keyof WorldParams>([
      "ad",
      "adx",
      ...chainPills.map((c) => c.key),
      ...detPills.map((d) => d.key),
      ...(adMode === "expanded" ? (["xDrv", "xwL", "xwC", "xwA"] as const) : []),
    ]);

    const activeScenario = GUIDED_SCENARIOS.find((s) => s.id === this.activeScenarioId) ?? null;
    const scenarioLevers = activeScenario
      ? deriveScenarioHypothesisLevers(activeScenario, this.baselineSettings)
      : [];
    const diff = computeSettingsDiff(this.settings, this.baselineSettings);

    // Card 1: Hypothesis-Driven Levers — dynamically exposes ONLY values varied or probed by the active hypothesis
    const hypothesisWorldKeys: (keyof WorldParams)[] = [];
    const seenHypWorld = new Set<keyof WorldParams>();
    const addHypWorldKey = (k: keyof WorldParams): void => {
      if (seenHypWorld.has(k) || chainAndDetKeys.has(k) || runKeys.has(k)) return;
      if (!paramMap.has(k)) return;
      seenHypWorld.add(k);
      hypothesisWorldKeys.push(k);
    };
    for (const ref of scenarioLevers) {
      if (ref.scope === "world") addHypWorldKey(ref.key);
    }
    for (const entry of diff.entries) {
      if (entry.revertKind === "worldParam") {
        addHypWorldKey(entry.revertTarget as keyof WorldParams);
      }
    }
    for (const pinned of this.pinnedWorldKeys) {
      addHypWorldKey(pinned);
    }

    const scenarioStudyLevers = scenarioLevers.filter((r) => r.scope !== "world");
    const hypCard = createEl("section", "essential-card essential-card-hypothesis");
    const hypHdr = createEl("div", "essential-card-hdr");
    const hypTitle =
      activeScenario && activeScenario.id !== "v104_baseline"
        ? `Hypothesis · ${activeScenario.title}`
        : "Active Hypothesis Levers";
    hypHdr.appendChild(createEl("span", "essential-card-title", hypTitle));
    const hypHdrActions = createEl("div", "btn-group");
    const pinBtn = createEl("button", "mini-btn", "+ Vary param (⌘K)");
    pinBtn.type = "button";
    pinBtn.addEventListener("click", () => this.openCommandPalette?.());
    hypHdrActions.appendChild(pinBtn);
    hypHdr.appendChild(hypHdrActions);
    hypCard.appendChild(hypHdr);

    if (hypothesisWorldKeys.length > 0) {
      const hypGrid = createEl("div", "control-grid");
      for (const key of hypothesisWorldKeys) {
        shownWorldKeys.add(key);
        const def = paramMap.get(key);
        if (!def) continue;
        hypGrid.appendChild(
          this.buildControlNode(
            "world",
            def,
            getWorldParamValue(curP, key),
            getWorldParamValue(baseP, key),
            (nextVal) => {
              setWorldParamValue(this.settings, key, nextVal as number | boolean);
              this.syncHudBadges();
              this.scheduleEquationRefresh();
            },
            () => {
              resetWorldParam(this.settings, this.baselineSettings, key);
              this.pinnedWorldKeys.delete(key);
              this.renderWorldControls();
              this.syncHudBadges();
              this.scheduleEquationRefresh();
            },
          ),
        );
      }
      hypCard.appendChild(hypGrid);
    } else if (scenarioStudyLevers.length === 0) {
      hypCard.appendChild(
        createEl(
          "p",
          "control-hint",
          "At locked v104 baseline. Pick a Guided Hypothesis above, toggle a Causal Chain below, or click + Vary param (⌘K) to test any parameter.",
        ),
      );
    }

    if (scenarioStudyLevers.length > 0) {
      const studyJumpBtn = createEl(
        "button",
        "mini-btn essential-study-link",
        `${scenarioStudyLevers.length} Study Pipeline hypothesis lever${scenarioStudyLevers.length === 1 ? "" : "s"} active →`,
      );
      studyJumpBtn.type = "button";
      studyJumpBtn.addEventListener("click", () => {
        this.setInspectorScope("study");
        this.renderInspectorByScope();
      });
      hypCard.appendChild(studyJumpBtn);
    }
    root.appendChild(hypCard);

    // Card 2: Causal Chains & Baseline Determinants (AD + built-in chains + custom workspace chains)

    const resolveCustomToggleDef = (ch: (typeof customChains)[number]): ParamDef | undefined =>
      ch.paramsSchema.find((d) => d.key === "enabled" && d.type === "boolean") ??
      ch.paramsSchema.find((d) => d.type === "boolean");

    const isCustomChainOn = (ch: (typeof customChains)[number]): boolean => {
      const toggleDef = resolveCustomToggleDef(ch);
      if (!toggleDef) return true;
      const curBag = this.settings.world.ext?.[ch.id] ?? {};
      return Boolean(curBag[toggleDef.key] ?? toggleDef.default);
    };

    const chainsCard = createEl("section", "essential-card");
    const chainsHdr = createEl("div", "essential-card-hdr");
    chainsHdr.appendChild(createEl("span", "essential-card-title", "Causal Chains & Determinants"));
    const totalChains = 1 + chainPills.length + customChains.length;
    const onCount =
      (adMode !== "off" ? 1 : 0) +
      chainPills.filter((c) => Boolean(getWorldParamValue(curP, c.key))).length +
      customChains.filter((ch) => isCustomChainOn(ch)).length;
    chainsHdr.appendChild(
      createEl("span", "summary-meta", `${onCount} / ${totalChains} chains ON`),
    );
    chainsCard.appendChild(chainsHdr);

    // Alzheimer's Cascade sits directly inside Causal Chains (3-way Off / Basic / Expanded)
    const adSubRow = createEl("div", "essential-card-hdr");
    adSubRow.appendChild(createEl("div", "essential-sub-label", "Alzheimer's Cascade"));
    const adModeLabel = adMode === "expanded" ? "Expanded" : adMode === "basic" ? "Basic" : "Off";
    adSubRow.appendChild(createEl("span", `ad-mode-badge ad-mode-badge-${adMode}`, adModeLabel));
    chainsCard.appendChild(adSubRow);

    const adBox = createEl("div", "essential-ad-box");
    const modeSwitch = createEl("fieldset", "scope-switch ad-mode-switch");
    modeSwitch.appendChild(createEl("legend", "visually-hidden", "Alzheimer's cascade mode"));
    const modeChoices: readonly { readonly id: AdCascadeMode; readonly label: string }[] = [
      { id: "off", label: "Off" },
      { id: "basic", label: "Basic" },
      { id: "expanded", label: "Expanded" },
    ];
    for (const choice of modeChoices) {
      const btn = createEl("button", "scope-btn", choice.label);
      btn.type = "button";
      btn.setAttribute("aria-pressed", adMode === choice.id ? "true" : "false");
      btn.addEventListener("click", () => {
        if (getAdCascadeMode(this.settings.world.p) === choice.id) return;
        setAdCascadeMode(this.settings, choice.id);
        this.renderWorldControls();
        this.syncHudBadges();
        this.scheduleEquationRefresh();
      });
      modeSwitch.appendChild(btn);
    }
    adBox.appendChild(modeSwitch);

    const modeExplain =
      adMode === "expanded"
        ? "Plaque drives tau rise (xDrv) and AD toll splits across tau level (xwL), tau rise (xwC), and amyloid (xwA)."
        : adMode === "basic"
          ? "v104 default: amyloid triggers tau after a lag; 100% of AD toll comes from tau level."
          : "Alzheimer's amyloid/tau cascade disabled.";
    adBox.appendChild(createEl("p", "control-hint ad-mode-hint", modeExplain));

    if (adMode === "expanded") {
      const expGrid = createEl("div", "control-grid");
      for (const k of ["xDrv", "xwL", "xwC", "xwA"] as const) {
        shownWorldKeys.add(k);
        const def = paramMap.get(k);
        if (!def) continue;
        expGrid.appendChild(
          this.buildControlNode(
            "world",
            def,
            getWorldParamValue(curP, k),
            getWorldParamValue(baseP, k),
            (nextVal) => {
              setWorldParamValue(this.settings, k, nextVal as number | boolean);
              this.syncHudBadges();
              this.scheduleEquationRefresh();
            },
            () => {
              resetWorldParam(this.settings, this.baselineSettings, k);
              this.renderWorldControls();
              this.syncHudBadges();
              this.scheduleEquationRefresh();
            },
          ),
        );
      }
      adBox.appendChild(expGrid);
    }
    chainsCard.appendChild(adBox);

    const buildPillGrid = (
      items: readonly { readonly key: keyof WorldParams; readonly label: string }[],
    ): HTMLElement => {
      const grid = createEl("div", "essential-pill-grid");
      for (const item of items) {
        shownWorldKeys.add(item.key);
        const def = paramMap.get(item.key);
        const active = Boolean(getWorldParamValue(curP, item.key));
        const baseActive = Boolean(getWorldParamValue(baseP, item.key));
        const btn = createEl("button", "essential-chain-pill", item.label);
        btn.type = "button";
        btn.setAttribute("aria-pressed", active ? "true" : "false");
        btn.classList.toggle("is-modified", active !== baseActive);
        if (def?.description) {
          btn.title = `${def.label} — ${def.description}`;
        }
        btn.addEventListener("click", () => {
          const next = !getWorldParamValue(this.settings.world.p, item.key);
          setWorldParamValue(this.settings, item.key, next);
          this.renderWorldControls();
          this.syncHudBadges();
          this.scheduleEquationRefresh();
        });
        grid.appendChild(btn);
      }
      return grid;
    };

    chainsCard.appendChild(
      createEl("div", "essential-sub-label", "Other Pathology & Aging Chains"),
    );
    const otherChainsGrid = buildPillGrid(chainPills);

    // Custom Lab Workspace Chains integrate seamlessly inside Causal Chains & Determinants
    for (const ch of customChains) {
      const toggleDef = resolveCustomToggleDef(ch);
      if (!toggleDef) continue;
      shownWorldKeys.add(`ext.${ch.id}.${toggleDef.key}`);
      const curBag = this.settings.world.ext?.[ch.id] ?? {};
      const baseBag = this.baselineSettings.world.ext?.[ch.id] ?? {};
      const active = Boolean(curBag[toggleDef.key] ?? toggleDef.default);
      const baseActive = Boolean(baseBag[toggleDef.key] ?? toggleDef.default);
      const btn = createEl("button", "essential-chain-pill", ch.label);
      btn.type = "button";
      btn.setAttribute("aria-pressed", active ? "true" : "false");
      btn.classList.toggle("is-modified", active !== baseActive);
      btn.title = ch.description
        ? `${ch.label} (ext.${ch.id}) — ${ch.description}`
        : `${ch.label} (ext.${ch.id})`;
      btn.addEventListener("click", () => {
        const nextBag = { ...(this.settings.world.ext?.[ch.id] ?? {}), [toggleDef.key]: !active };
        this.settings.world.ext = { ...(this.settings.world.ext ?? {}), [ch.id]: nextBag };
        this.renderWorldControls();
        this.syncHudBadges();
        this.scheduleEquationRefresh();
      });
      otherChainsGrid.appendChild(btn);
    }
    chainsCard.appendChild(otherChainsGrid);

    // Render active custom workspace chain Essential parameters inline inside Causal Chains & Determinants
    for (const ch of customChains) {
      const toggleDef = resolveCustomToggleDef(ch);
      if (!isCustomChainOn(ch)) continue;
      const curBag = this.settings.world.ext?.[ch.id] ?? {};
      const baseBag = this.baselineSettings.world.ext?.[ch.id] ?? {};
      const extraParams = ch.paramsSchema.filter((d) => {
        if (d.key === toggleDef?.key) return false;
        const curVal = curBag[d.key] ?? d.default;
        const baseVal = baseBag[d.key] ?? d.default;
        return isCustomParamEssential(d) || curVal !== baseVal;
      });
      if (extraParams.length === 0) continue;

      const wsSubRow = createEl("div", "essential-card-hdr");
      wsSubRow.appendChild(createEl("div", "essential-sub-label", ch.label));
      wsSubRow.appendChild(createEl("span", "summary-meta", `ext.${ch.id}`));
      chainsCard.appendChild(wsSubRow);

      const wsBox = createEl("div", "essential-ad-box");
      const wsGrid = createEl("div", "control-grid");
      for (const def of extraParams) {
        shownWorldKeys.add(`ext.${ch.id}.${def.key}`);
        const curVal = curBag[def.key] ?? def.default;
        const baseVal = baseBag[def.key] ?? def.default;
        wsGrid.appendChild(
          this.buildControlNode(
            `world-ext-${ch.id}`,
            def,
            curVal,
            baseVal,
            (nextVal) => {
              const nextBag = { ...(this.settings.world.ext?.[ch.id] ?? {}), [def.key]: nextVal };
              this.settings.world.ext = { ...(this.settings.world.ext ?? {}), [ch.id]: nextBag };
              this.syncHudBadges();
              this.scheduleEquationRefresh();
            },
            () => {
              const nextBag = { ...(this.settings.world.ext?.[ch.id] ?? {}), [def.key]: baseVal };
              this.settings.world.ext = { ...(this.settings.world.ext ?? {}), [ch.id]: nextBag };
              this.renderWorldControls();
              this.syncHudBadges();
              this.scheduleEquationRefresh();
            },
          ),
        );
      }
      wsBox.appendChild(wsGrid);
      chainsCard.appendChild(wsBox);
    }

    chainsCard.appendChild(createEl("div", "essential-sub-label", "Baseline Determinants"));
    chainsCard.appendChild(buildPillGrid(detPills));
    root.appendChild(chainsCard);

    // Card 3: Simulation Run (compact collapsible envelope — N, seed, studyYear)
    const runKeyList: readonly (keyof WorldParams)[] = ["N", "seed", "studyYear"];
    const runModified = runKeyList.some(
      (k) => getWorldParamValue(curP, k) !== getWorldParamValue(baseP, k),
    );
    const runCard = createEl("div", "group-card");
    const runDetails = createEl("details", "group-details");
    runDetails.dataset.groupId = "essential-run";
    if (runModified || this.openGroupIds.has("essential-run")) {
      runDetails.open = true;
    }
    runDetails.addEventListener("toggle", () => {
      if (runDetails.open) this.openGroupIds.add("essential-run");
      else this.openGroupIds.delete("essential-run");
    });
    const runSummary = createEl("summary");
    runSummary.appendChild(createEl("span", undefined, "Simulation Run"));
    runSummary.appendChild(
      createEl(
        "span",
        "summary-meta",
        `N=${(curP.N / 1000).toFixed(0)}k · Seed ${curP.seed} · ${curP.studyYear}`,
      ),
    );
    runDetails.appendChild(runSummary);

    const runBody = createEl("div", "group-body");
    const runGrid = createEl("div", "control-grid");
    for (const key of runKeyList) {
      shownWorldKeys.add(key);
      const def = paramMap.get(key);
      if (!def) continue;
      runGrid.appendChild(
        this.buildControlNode(
          "world",
          def,
          getWorldParamValue(curP, key),
          getWorldParamValue(baseP, key),
          (nextVal) => {
            setWorldParamValue(this.settings, key, nextVal as number | boolean);
            this.syncHudBadges();
            this.scheduleEquationRefresh();
          },
          () => {
            resetWorldParam(this.settings, this.baselineSettings, key);
            this.renderWorldControls();
            this.syncHudBadges();
            this.scheduleEquationRefresh();
          },
        ),
      );
    }
    runBody.appendChild(runGrid);
    runDetails.appendChild(runBody);
    runCard.appendChild(runDetails);
    root.appendChild(runCard);

    // Bottom expand bar with hidden calibration edit indicator
    const hiddenWorldEdits = diff.entries.filter(
      (e) => e.scope === "world" && !shownWorldKeys.has(e.key),
    ).length;
    const expandBar = createEl("div", "tier-expand-bar");
    expandBar.appendChild(
      createEl(
        "span",
        undefined,
        hiddenWorldEdits > 0
          ? `Hypothesis cockpit · ${hiddenWorldEdits} additional calibration/cohort edit${hiddenWorldEdits === 1 ? "" : "s"} in All (412).`
          : "Hypothesis cockpit · All 412 calibration kinetics & cohort curves in All (412).",
      ),
    );
    const showAllBtn = createEl("button", "mini-btn", "Open All (412)");
    showAllBtn.type = "button";
    showAllBtn.addEventListener("click", () => this.setInspectorTier("all"));
    expandBar.appendChild(showAllBtn);
    root.appendChild(expandBar);
  }

  private syncWorldToggleInDom(key: keyof WorldParams, checked: boolean): void {
    const innerInput = document.getElementById(`world-${key}`);
    if (innerInput instanceof HTMLInputElement && innerInput.type === "checkbox") {
      innerInput.checked = checked;
      const baseVal = getWorldParamValue(this.baselineSettings.world.p, key);
      const wrap = innerInput.closest(".control-item");
      if (wrap) {
        wrap.classList.toggle("is-modified", checked !== baseVal);
      }
    }
    const groupId = key === "mets" ? "cv" : key === "reserve" ? "res" : String(key);
    const card = document.querySelector<HTMLElement>(`.group-card[data-group-id="${groupId}"]`);
    if (card) {
      card.dataset.enabled = checked ? "true" : "false";
      const master = card.querySelector<HTMLInputElement>(".master-toggle-wrap input");
      if (master) master.checked = checked;
    }
  }

  private renderCohortControls(): void {
    const root = byId<HTMLElement>("cohort-controls-root");
    clearElement(root);

    const filterText = byId<HTMLInputElement>("param-filter").value.trim().toLowerCase();
    const isGlobal = Boolean(filterText) || this.editedOnly;
    if (!isGlobal && this.inspectorTier === "essential") return;
    if (!isGlobal && this.worldCategory !== "all" && this.worldCategory !== "cohorts") return;
    const curDef = COHORT_CURVE_MAP.get(this.selectedCohortKey) ?? COHORT_CURVE_DEFS[0];
    if (!curDef) return;

    if (filterText) {
      const matchesAny = COHORT_CURVE_DEFS.some((d) =>
        `${d.key} ${d.label} ${d.note}`.toLowerCase().includes(filterText),
      );
      if (!matchesAny && !"cohort curves 1926 2026".includes(filterText)) return;
    }

    const curveData = this.settings.world.cohort[this.selectedCohortKey];
    const baseCurveData = this.baselineSettings.world.cohort[this.selectedCohortKey];
    let diffKnots = 0;
    for (let i = 0; i < COHORT_YEARS.length; i++) {
      if (curveData.w[i] !== baseCurveData.w[i] || curveData.m[i] !== baseCurveData.m[i]) {
        diffKnots++;
      }
    }
    if (this.editedOnly && diffKnots === 0) return;

    const secHeading = createEl("div", "section-block-title", "Cohort Exposure & Birth Curves");
    root.appendChild(secHeading);

    const card = createEl("div", "group-card");
    const details = createEl("details", "group-details");
    details.dataset.groupId = "cohort-curves";
    if (
      this.worldCategory === "cohorts" ||
      filterText ||
      this.editedOnly ||
      this.openGroupIds.has("cohort-curves")
    ) {
      details.open = true;
    }
    details.addEventListener("toggle", () => {
      if (details.open) this.openGroupIds.add("cohort-curves");
      else this.openGroupIds.delete("cohort-curves");
      this.syncExpandAllButton();
    });

    const summary = createEl("summary");
    summary.appendChild(createEl("span", undefined, "1926–2026 Sex-Specific Curves"));
    if (diffKnots > 0) {
      summary.appendChild(createEl("span", "summary-diff-dot", `${diffKnots} knots`));
    }
    summary.appendChild(createEl("span", "summary-meta", "10 curves"));
    details.appendChild(summary);

    const body = createEl("div", "group-body");

    const curveSelectWrap = createEl("div", "control-item");
    const curveLbl = createEl("label", undefined, "Cohort curve");
    curveLbl.htmlFor = "cohort-curve-select";
    const curveSelect = createEl("select");
    curveSelect.id = "cohort-curve-select";
    for (const def of COHORT_CURVE_DEFS) {
      const opt = createEl("option", undefined, `${def.label} (${def.key})`);
      opt.value = def.key;
      if (def.key === this.selectedCohortKey) opt.selected = true;
      curveSelect.appendChild(opt);
    }
    curveSelect.addEventListener("change", () => {
      this.selectedCohortKey = curveSelect.value as CohortCurveKey;
      this.renderCohortControls();
    });
    curveSelectWrap.append(curveLbl, curveSelect, createEl("div", "control-hint", curDef.note));
    body.appendChild(curveSelectWrap);

    const svgHost = createEl("div", "svg-host");
    mountSvg(svgHost, renderCohortCurveSvg(this.selectedCohortKey, curveData));
    body.appendChild(svgHost);

    const sexBar = createEl("div", "group-actions-bar");
    const sexGroup = createEl("div", "btn-group");
    for (const sexMode of [
      { id: "w", label: "Women" },
      { id: "m", label: "Men" },
      { id: "both", label: "Both" },
    ] as const) {
      const btn = createEl("button", "mini-btn", sexMode.label);
      btn.type = "button";
      btn.setAttribute("aria-pressed", this.selectedCohortSex === sexMode.id ? "true" : "false");
      if (this.selectedCohortSex === sexMode.id) {
        btn.style.borderColor = "var(--accent)";
        btn.style.color = "var(--accent)";
      }
      btn.addEventListener("click", () => {
        this.selectedCohortSex = sexMode.id;
        this.renderCohortControls();
      });
      sexGroup.appendChild(btn);
    }
    const resetCurveBtn = createEl("button", "mini-btn", "Reset curve");
    resetCurveBtn.type = "button";
    resetCurveBtn.addEventListener("click", () => {
      resetCohortCurve(this.settings, this.selectedCohortKey, this.baselineSettings);
      this.renderCohortControls();
      this.syncHudBadges();
    });
    sexBar.append(sexGroup, resetCurveBtn);
    body.appendChild(sexBar);

    const knotsGrid = createEl("div", "cohort-knots-grid");
    for (let kIdx = 0; kIdx < COHORT_YEARS.length; kIdx++) {
      const yr = COHORT_YEARS[kIdx];
      if (yr === undefined) continue;
      const cell = createEl("div", "knot-cell");
      const kId = `cohort-knot-${this.selectedCohortKey}-${kIdx}`;
      const lbl = createEl("label", undefined, String(yr));
      lbl.htmlFor = kId;
      const input = createEl("input");
      input.type = "number";
      input.id = kId;
      input.min = "0";
      input.max = String(curDef.max);
      input.step = String(curDef.step);
      const val =
        this.selectedCohortSex === "m" ? (curveData.m[kIdx] ?? 0) : (curveData.w[kIdx] ?? 0);
      input.value = String(val);
      input.addEventListener("change", () => {
        const parsed = Number(input.value);
        if (Number.isFinite(parsed)) {
          setCohortCurveKnot(
            this.settings,
            this.selectedCohortKey,
            this.selectedCohortSex,
            kIdx,
            parsed,
          );
          mountSvg(
            svgHost,
            renderCohortCurveSvg(
              this.selectedCohortKey,
              this.settings.world.cohort[this.selectedCohortKey],
            ),
          );
          this.syncHudBadges();
        }
      });
      cell.append(lbl, input);
      knotsGrid.appendChild(cell);
    }
    body.appendChild(knotsGrid);
    details.appendChild(body);
    card.appendChild(details);
    root.appendChild(card);
  }

  private renderStudyHypothesisCard(
    root: HTMLElement,
    sections: ReturnType<typeof getStageControlSections>,
    measSections: ReturnType<typeof getMeasurementControlSections>,
  ): void {
    const activeScenario = GUIDED_SCENARIOS.find((s) => s.id === this.activeScenarioId) ?? null;
    const scenarioLevers = activeScenario
      ? deriveScenarioHypothesisLevers(activeScenario, this.baselineSettings)
      : [];
    const diff = computeSettingsDiff(this.settings, this.baselineSettings);

    const studyLevers: HypothesisLeverRef[] = [];
    const seen = new Set<string>();
    const pushRef = (ref: HypothesisLeverRef): void => {
      if (ref.scope === "world") return;
      const id =
        ref.scope === "stage" ? `stage:${ref.stageId}:${ref.key}` : `${ref.scope}:${ref.key}`;
      if (seen.has(id)) return;
      seen.add(id);
      studyLevers.push(ref);
    };

    for (const ref of scenarioLevers) pushRef(ref);
    for (const entry of diff.entries) {
      if (entry.scope !== "study") continue;
      if (entry.revertKind === "measureRule") {
        pushRef({ scope: "measure", key: entry.revertTarget });
      } else if (entry.revertKind === "dropout") {
        pushRef({ scope: "dropout", key: entry.revertTarget });
      } else if (entry.revertKind === "enroll") {
        pushRef({ scope: "stage", stageId: "enrollment", key: entry.revertTarget });
      } else if (entry.revertKind === "selectTop") {
        pushRef({ scope: "stage", stageId: "selection", key: entry.revertTarget });
      } else if (entry.revertKind === "analysis") {
        pushRef({ scope: "stage", stageId: "analysis", key: entry.revertTarget });
      } else if (entry.revertKind === "followup") {
        pushRef({ scope: "stage", stageId: "followup", key: entry.revertTarget });
      } else if (entry.revertKind === "intervention") {
        pushRef({ scope: "stage", stageId: "intervention", key: entry.revertTarget });
      }
    }

    if (studyLevers.length === 0) return;

    const card = createEl("section", "essential-card essential-card-hypothesis");
    const hdr = createEl("div", "essential-card-hdr");
    const title =
      activeScenario && activeScenario.id !== "v104_baseline"
        ? `Hypothesis Study Levers · ${activeScenario.title}`
        : "Active Hypothesis Study Levers";
    hdr.appendChild(createEl("span", "essential-card-title", title));
    hdr.appendChild(createEl("span", "summary-meta", `${studyLevers.length}`));
    card.appendChild(hdr);

    const grid = createEl("div", "control-grid");
    for (const ref of studyLevers) {
      if (ref.scope === "measure") {
        const pheno = ref.key.split(".")[0] as PhenotypeId;
        const def = measSections.byPhenotype.get(pheno)?.find((d) => d.key === ref.key);
        if (!def) continue;
        const val = getMeasurementParamValue(this.settings, def.key) ?? def.default;
        const baseVal = getMeasurementParamValue(this.baselineSettings, def.key) ?? def.default;
        grid.appendChild(
          this.buildControlNode("hyp-meas", def, val, baseVal, (nextVal) => {
            setMeasurementParamValue(this.settings, def.key, Number(nextVal));
            this.syncHudBadges();
          }),
        );
      } else if (ref.scope === "dropout") {
        const def = measSections.dropout.find((d) => d.key === ref.key);
        if (!def) continue;
        const val = getMeasurementParamValue(this.settings, def.key) ?? def.default;
        const baseVal = getMeasurementParamValue(this.baselineSettings, def.key) ?? def.default;
        grid.appendChild(
          this.buildControlNode("hyp-drop", def, val, baseVal, (nextVal) => {
            setMeasurementParamValue(
              this.settings,
              def.key,
              typeof nextVal === "boolean" ? nextVal : Number(nextVal),
            );
            this.syncHudBadges();
          }),
        );
      } else if (ref.scope === "stage") {
        const sec = sections.find((s) => s.stageId === ref.stageId);
        let def = sec?.params.find((d) => d.key === ref.key);
        if (!sec || !def) continue;
        if (sec.stageId === "intervention" && def.key === "x") {
          const kind = this.settings.interv.kind;
          const range = INTERVENTION_RANGES[kind];
          const isSd = kind === "sleep" || kind === "eng";
          def = { ...def, max: range.max, step: isSd ? 0.1 : 1, unit: isSd ? "SD" : "%" };
        }
        let curVal: number | boolean | string = def.default;
        let baseVal: number | boolean | string = def.default;
        if (sec.stageId === "enrollment") {
          curVal = this.settings.enroll[def.key as keyof EnrollmentConfig];
          baseVal = this.baselineSettings.enroll[def.key as keyof EnrollmentConfig];
        } else if (sec.stageId === "selection") {
          if (def.key === "strat") {
            curVal = this.selectionPreset;
            baseVal = this.baselineSettings.select.strat;
          } else if (def.key === "seed") {
            curVal = this.settings.select.seed;
            baseVal = this.baselineSettings.select.seed;
          } else if (def.key === "meas") {
            curVal = this.settings.select.meas;
            baseVal = this.baselineSettings.select.meas;
          }
        } else if (sec.stageId === "analysis" || sec.stageId === "followup") {
          const v = this.settings.analysis[def.key as keyof AnalysisConfig];
          const bv = this.baselineSettings.analysis[def.key as keyof AnalysisConfig];
          if (typeof v === "number" || typeof v === "boolean" || typeof v === "string") curVal = v;
          if (typeof bv === "number" || typeof bv === "boolean" || typeof bv === "string")
            baseVal = bv;
        } else if (sec.stageId === "intervention") {
          curVal = this.settings.interv[def.key as keyof InterventionConfig];
          baseVal = this.baselineSettings.interv[def.key as keyof InterventionConfig];
        }
        const stageId = sec.stageId;
        const paramKey = def.key;
        grid.appendChild(
          this.buildControlNode(`hyp-${stageId}`, def, curVal, baseVal, (nextVal) => {
            if (stageId === "enrollment") {
              setEnrollmentParamValue(
                this.settings.enroll,
                paramKey as keyof EnrollmentConfig,
                nextVal as string | number,
              );
            } else if (stageId === "selection") {
              if (paramKey === "strat") {
                this.selectionPreset = String(nextVal) as SelectionPresetId;
                const canonical = getCanonicalSelectionStrategyId(this.selectionPreset);
                this.settings.select.strat = canonical;
                this.settings.select.y = this.defaultYForSelectionStrategy(canonical);
                this.renderStageControls();
                this.scheduleSelectionRefresh();
              } else if (paramKey === "seed") {
                this.settings.select.seed = Number(nextVal);
                this.scheduleSelectionRefresh();
              } else if (paramKey === "meas") {
                this.settings.select.meas = Boolean(nextVal);
                this.scheduleSelectionRefresh();
              }
            } else if (stageId === "analysis" || stageId === "followup") {
              setAnalysisParamValue(
                this.settings.analysis,
                paramKey as keyof AnalysisConfig,
                nextVal,
              );
            } else if (stageId === "intervention") {
              setInterventionParamValue(
                this.settings.interv,
                paramKey as keyof InterventionConfig,
                nextVal,
              );
              if (paramKey === "kind") {
                const nextKind = String(nextVal) as InterventionConfig["kind"];
                this.settings.interv.x = INTERVENTION_RANGES[nextKind].d;
                this.renderStageControls();
              }
            }
            this.syncHudBadges();
          }),
        );
      }
    }

    if (grid.childElementCount === 0) return;
    card.appendChild(grid);
    root.appendChild(card);
  }

  private renderStageControls(): void {
    const root = byId<HTMLElement>("stage-controls-root");
    clearElement(root);

    const filterText = byId<HTMLInputElement>("param-filter").value.trim().toLowerCase();
    const sections = getStageControlSections();
    const measSections = getMeasurementControlSections();

    const orderedOrder: readonly (
      | "enrollment"
      | "selection"
      | "measurement"
      | "analysis"
      | "followup"
      | "intervention"
    )[] = ["enrollment", "selection", "measurement", "analysis", "followup", "intervention"];

    const isGlobal = Boolean(filterText) || this.editedOnly;

    // Hypothesis-Driven Study Levers card in Essential mode (surfaces exact Study params varied by the active hypothesis)
    if (!isGlobal && this.inspectorTier === "essential") {
      this.renderStudyHypothesisCard(root, sections, measSections);
    }

    for (const catId of orderedOrder) {
      if (!isGlobal && this.studyCategory !== "all" && this.studyCategory !== catId) continue;

      if (catId === "measurement") {
        this.renderMeasurementGroupInto(root, measSections, filterText);
        continue;
      }

      const sec = sections.find((s) => s.stageId === catId);
      if (!sec) continue;

      const groupId = `stage-${sec.stageId}`;
      const card = createEl("div", "group-card");
      const details = createEl("details", "group-details");
      details.dataset.groupId = groupId;
      if (
        this.studyCategory === catId ||
        filterText ||
        this.editedOnly ||
        this.openGroupIds.has(groupId)
      ) {
        details.open = true;
      }
      details.addEventListener("toggle", () => {
        if (details.open) this.openGroupIds.add(groupId);
        else this.openGroupIds.delete(groupId);
        this.syncExpandAllButton();
      });

      const summary = createEl("summary");
      summary.appendChild(createEl("span", undefined, sec.title));
      summary.appendChild(createEl("span", "summary-meta", `${sec.params.length}`));
      details.appendChild(summary);

      const body = createEl("div", "group-body");
      const grid = createEl("div", "control-grid");
      let renderedCount = 0;

      for (const baseDef of sec.params) {
        let def = baseDef;
        // Dynamically adjust intervention efficacy bounds/step when kind is sleep/eng
        if (sec.stageId === "intervention" && def.key === "x") {
          const kind = this.settings.interv.kind;
          const range = INTERVENTION_RANGES[kind];
          const isSd = kind === "sleep" || kind === "eng";
          def = {
            ...def,
            max: range.max,
            step: isSd ? 0.1 : 1,
            unit: isSd ? "SD" : "%",
          };
        }

        let currentVal: number | boolean | string = def.default;
        let baseVal: number | boolean | string = def.default;
        if (sec.stageId === "enrollment") {
          currentVal = this.settings.enroll[def.key as keyof EnrollmentConfig];
          baseVal = this.baselineSettings.enroll[def.key as keyof EnrollmentConfig];
        } else if (sec.stageId === "selection") {
          if (def.key === "strat") {
            currentVal = this.selectionPreset;
            baseVal = this.baselineSettings.select.strat;
          } else if (def.key === "seed") {
            currentVal = this.settings.select.seed;
            baseVal = this.baselineSettings.select.seed;
          } else if (def.key === "meas") {
            currentVal = this.settings.select.meas;
            baseVal = this.baselineSettings.select.meas;
          }
        } else if (sec.stageId === "analysis" || sec.stageId === "followup") {
          const v = this.settings.analysis[def.key as keyof AnalysisConfig];
          const bv = this.baselineSettings.analysis[def.key as keyof AnalysisConfig];
          if (typeof v === "number" || typeof v === "boolean" || typeof v === "string") {
            currentVal = v;
          }
          if (typeof bv === "number" || typeof bv === "boolean" || typeof bv === "string") {
            baseVal = bv;
          }
        } else if (sec.stageId === "intervention") {
          currentVal = this.settings.interv[def.key as keyof InterventionConfig];
          baseVal = this.baselineSettings.interv[def.key as keyof InterventionConfig];
        }

        if (this.editedOnly && currentVal === baseVal) continue;
        if (filterText) {
          const hay = `${def.key} ${def.label} ${def.description}`.toLowerCase();
          if (!hay.includes(filterText)) continue;
        }

        renderedCount++;
        const node = this.buildControlNode(
          `stage-${sec.stageId}`,
          def,
          currentVal,
          baseVal,
          (nextVal) => {
            if (sec.stageId === "enrollment") {
              setEnrollmentParamValue(
                this.settings.enroll,
                def.key as keyof EnrollmentConfig,
                nextVal as string | number,
              );
            } else if (sec.stageId === "selection") {
              if (def.key === "strat") {
                this.selectionPreset = String(nextVal) as SelectionPresetId;
                const canonical = getCanonicalSelectionStrategyId(this.selectionPreset);
                this.settings.select.strat = canonical;
                this.settings.select.y = this.defaultYForSelectionStrategy(canonical);
                this.renderStageControls();
                this.scheduleSelectionRefresh();
              } else if (def.key === "seed") {
                this.settings.select.seed = Number(nextVal);
                this.scheduleSelectionRefresh();
              } else if (def.key === "meas") {
                this.settings.select.meas = Boolean(nextVal);
                this.scheduleSelectionRefresh();
              }
            } else if (sec.stageId === "analysis" || sec.stageId === "followup") {
              setAnalysisParamValue(
                this.settings.analysis,
                def.key as keyof AnalysisConfig,
                nextVal,
              );
            } else if (sec.stageId === "intervention") {
              setInterventionParamValue(
                this.settings.interv,
                def.key as keyof InterventionConfig,
                nextVal,
              );
              if (def.key === "kind") {
                const nextKind = String(nextVal) as InterventionConfig["kind"];
                const nextRange = INTERVENTION_RANGES[nextKind];
                this.settings.interv.x = nextRange.d;
                this.renderStageControls();
              }
            }
            this.syncHudBadges();
          },
        );
        grid.appendChild(node);
      }

      body.appendChild(grid);

      // Render strategy-specific Selection criteria (n, women, lo, hi, cutoffs, toggles)
      if (sec.stageId === "selection") {
        const critNodes = this.buildSelectionCriteriaNodes(filterText);
        if (critNodes.length > 0) {
          renderedCount += critNodes.length;
          for (const cNode of critNodes) {
            body.appendChild(cNode);
          }
        }
      }

      if (renderedCount === 0) continue;
      details.appendChild(body);
      card.appendChild(details);
      root.appendChild(card);
    }

    // Auto-render registered custom WebStagePlugin parameters cleanly inside Left Inspector Study Pipeline
    for (const plugin of getRegisteredWebStagePlugins()) {
      const schema = plugin.paramsSchema ?? [];
      if (schema.length === 0) continue;
      if (
        !isGlobal &&
        this.studyCategory !== "all" &&
        this.studyCategory !== plugin.canonicalStageId
      ) {
        continue;
      }

      const defaultCfg = plugin.defaultConfig ?? {};
      const curCfg = getCustomStageConfig(this.settings, plugin.canonicalStageId, defaultCfg);
      const baseCfg = getCustomStageConfig(
        this.baselineSettings,
        plugin.canonicalStageId,
        defaultCfg,
      );
      const isEssentialStage = !isGlobal && this.inspectorTier === "essential";

      const groupId = `stage-custom-${plugin.canonicalStageId}`;
      const card = createEl("div", "group-card");
      const details = createEl("details", "group-details");
      details.dataset.groupId = groupId;
      if (
        this.studyCategory === plugin.canonicalStageId ||
        filterText ||
        this.editedOnly ||
        this.openGroupIds.has(groupId)
      ) {
        details.open = true;
      }
      details.addEventListener("toggle", () => {
        if (details.open) this.openGroupIds.add(groupId);
        else this.openGroupIds.delete(groupId);
        this.syncExpandAllButton();
      });

      let hiddenCalCount = 0;
      const body = createEl("div", "group-body");
      const grid = createEl("div", "control-grid");
      let renderedCount = 0;

      for (const def of schema) {
        const curVal = (curCfg[def.key] ?? def.default) as number | boolean | string;
        const baseVal = (baseCfg[def.key] ?? def.default) as number | boolean | string;
        const isMod = curVal !== baseVal;
        if (this.editedOnly && !isMod) continue;
        if (isEssentialStage && !isCustomParamEssential(def) && !isMod) {
          hiddenCalCount++;
          continue;
        }
        if (filterText) {
          const hay =
            `${plugin.id} ${plugin.title} ${def.key} ${def.label} ${def.description}`.toLowerCase();
          if (!hay.includes(filterText)) continue;
        }
        renderedCount++;
        grid.appendChild(
          this.buildControlNode(
            `stage-${plugin.canonicalStageId}`,
            def,
            curVal,
            baseVal,
            (nextVal) => {
              setCustomStageParamValue(this.settings, plugin.canonicalStageId, def.key, nextVal);
              this.syncHudBadges();
            },
            () => {
              setCustomStageParamValue(this.settings, plugin.canonicalStageId, def.key, baseVal);
              this.renderStageControls();
              this.syncHudBadges();
            },
          ),
        );
      }

      if (renderedCount === 0 && hiddenCalCount === 0) continue;

      const summary = createEl("summary");
      summary.appendChild(createEl("span", undefined, plugin.title));
      summary.appendChild(createEl("span", "summary-meta", `${renderedCount}`));
      details.appendChild(summary);

      if (renderedCount > 0) {
        body.appendChild(grid);
      }
      if (hiddenCalCount > 0) {
        const expandBar = createEl("div", "tier-expand-bar");
        expandBar.appendChild(
          createEl(
            "span",
            undefined,
            `${hiddenCalCount} calibration parameter${hiddenCalCount === 1 ? "" : "s"} hidden in Essential.`,
          ),
        );
        const showAllBtn = createEl("button", "mini-btn", "Open All (412)");
        showAllBtn.type = "button";
        showAllBtn.addEventListener("click", () => this.setInspectorTier("all"));
        expandBar.appendChild(showAllBtn);
        body.appendChild(expandBar);
      }
      details.appendChild(body);
      card.appendChild(details);
      root.appendChild(card);
    }
  }

  private buildSelectionCriteriaNodes(filterText: string): HTMLElement[] {
    const schema = getSelectionStrategySchema(this.selectionPreset);
    const canonical = schema.id;
    const bucket = this.settings.select.q[canonical] ?? { ...schema.defaults };
    const baseBucket = this.baselineSettings.select.q[canonical] ?? schema.defaults;
    const out: HTMLElement[] = [];

    const hdr = createEl("div", "group-actions-bar");
    hdr.appendChild(createEl("span", "control-hint", `${schema.label} — inclusion criteria`));
    const rstBtn = createEl("button", "mini-btn", "Reset preset");
    rstBtn.type = "button";
    rstBtn.addEventListener("click", () => {
      resetSelectionPresetCriteria(this.settings, this.selectionPreset, this.baselineSettings);
      this.renderStageControls();
      this.syncHudBadges();
      this.scheduleSelectionRefresh();
    });
    hdr.appendChild(rstBtn);
    out.push(hdr);

    const grid = createEl("div", "control-grid");
    const commonDefs: readonly ParamDef[] = [
      {
        key: "n",
        label: "Target sample N",
        type: "number",
        group: "selection",
        default: Number(schema.defaults.n ?? 400),
        min: 1,
        max: 5000,
        step: 10,
        integer: true,
        description: "Maximum number of participants selected.",
      },
      {
        key: "women",
        label: "Target % women",
        type: "number",
        group: "selection",
        default: Number(schema.defaults.women ?? 55),
        min: 0,
        max: 100,
        step: 1,
        unit: "%",
        integer: true,
        description: "Target female quota percentage.",
      },
      {
        key: "lo",
        label: "Min age (blank = none)",
        type: "number",
        group: "selection",
        default: typeof schema.defaults.lo === "number" ? schema.defaults.lo : 18,
        min: 18,
        max: 110,
        step: 1,
        integer: true,
        description: "Minimum eligible age at study year.",
      },
      {
        key: "hi",
        label: "Max age (blank = none)",
        type: "number",
        group: "selection",
        default: typeof schema.defaults.hi === "number" ? schema.defaults.hi : 110,
        min: 18,
        max: 110,
        step: 1,
        integer: true,
        description: "Maximum eligible age at study year.",
      },
    ];

    for (const cDef of commonDefs) {
      const rawVal = bucket[cDef.key];
      const baseRawVal = baseBucket[cDef.key];
      if (this.editedOnly && rawVal === baseRawVal) continue;
      if (filterText && !`${cDef.key} ${cDef.label}`.toLowerCase().includes(filterText)) continue;

      if (cDef.key === "lo" || cDef.key === "hi") {
        // Nullable age bound input so random preset can keep/clear null
        const wrap = createEl("div", `control-item${rawVal !== baseRawVal ? " is-modified" : ""}`);
        const head = createEl("div", "control-head");
        const inputId = `selcrit-${canonical}-${cDef.key}`;
        const lbl = createEl("label", undefined, cDef.label);
        lbl.htmlFor = inputId;
        head.appendChild(lbl);
        wrap.appendChild(head);

        const input = createEl("input");
        input.type = "number";
        input.id = inputId;
        input.min = "18";
        input.max = "110";
        input.step = "1";
        input.placeholder = "none";
        input.value = typeof rawVal === "number" ? String(rawVal) : "";
        input.addEventListener("change", () => {
          const trimmed = input.value.trim();
          const next: SelectionCriteriaValue =
            trimmed === "" ? null : Math.max(18, Math.min(110, Math.round(Number(trimmed))));
          setSelectionCriteriaValue(
            this.settings,
            this.selectionPreset,
            cDef.key,
            next !== null && !Number.isFinite(next) ? null : next,
          );
          wrap.classList.toggle(
            "is-modified",
            (this.settings.select.q[canonical]?.[cDef.key] ?? null) !== baseRawVal,
          );
          this.syncHudBadges();
          this.scheduleSelectionRefresh();
        });
        wrap.appendChild(input);
        grid.appendChild(wrap);
        continue;
      }

      const numVal = typeof rawVal === "number" ? rawVal : Number(cDef.default);
      const baseNumVal = typeof baseRawVal === "number" ? baseRawVal : Number(cDef.default);
      grid.appendChild(
        this.buildControlNode(`selcrit-${canonical}`, cDef, numVal, baseNumVal, (nextVal) => {
          setSelectionCriteriaValue(this.settings, this.selectionPreset, cDef.key, Number(nextVal));
          this.scheduleSelectionRefresh();
        }),
      );
    }

    // Strategy-specific controls from SELECTION_STRATEGY_SCHEMAS
    for (const ctl of schema.controls) {
      const keysToRender: readonly {
        readonly k: string;
        readonly label: string;
        readonly type: string;
      }[] =
        ctl.type === "range" && ctl.k && ctl.k2
          ? [
              { k: ctl.k, label: ctl.label ?? ctl.k, type: "number" },
              { k: ctl.k2, label: ctl.label2 ?? ctl.k2, type: "number" },
            ]
          : ctl.k
            ? [{ k: ctl.k, label: ctl.label ?? ctl.k, type: ctl.type }]
            : [];

      for (const item of keysToRender) {
        const curV = bucket[item.k] ?? schema.defaults[item.k] ?? 0;
        const baseV = baseBucket[item.k] ?? schema.defaults[item.k] ?? 0;
        if (this.editedOnly && curV === baseV) continue;
        if (filterText && !`${item.k} ${item.label}`.toLowerCase().includes(filterText)) continue;

        if (item.type === "check") {
          const pDef: ParamDef = {
            key: item.k,
            label: item.label,
            type: "boolean",
            group: "selection",
            default: Boolean(schema.defaults[item.k]),
            description: ctl.description ?? "",
          };
          grid.appendChild(
            this.buildControlNode(
              `selcrit-${canonical}`,
              pDef,
              Boolean(curV),
              Boolean(baseV),
              (nextVal) => {
                setSelectionCriteriaValue(
                  this.settings,
                  this.selectionPreset,
                  item.k,
                  Boolean(nextVal),
                );
                this.scheduleSelectionRefresh();
              },
            ),
          );
        } else if (item.type === "select" && ctl.options) {
          const pDef: ParamDef = {
            key: item.k,
            label: item.label,
            type: "select",
            group: "selection",
            default: String(schema.defaults[item.k] ?? ctl.options[0] ?? ""),
            options: ctl.options.map((optVal) => ({
              value: optVal,
              label: ctl.optionLabels?.[String(optVal)] ?? String(optVal),
            })),
            description: ctl.description ?? "",
          };
          grid.appendChild(
            this.buildControlNode(
              `selcrit-${canonical}`,
              pDef,
              curV as string | number,
              baseV as string | number,
              (nextVal) => {
                setSelectionCriteriaValue(
                  this.settings,
                  this.selectionPreset,
                  item.k,
                  nextVal as string | number,
                );
                this.scheduleSelectionRefresh();
              },
            ),
          );
        } else {
          const pDef: ParamDef = {
            key: item.k,
            label: item.label,
            type: "number",
            group: "selection",
            default: Number(schema.defaults[item.k] ?? 0),
            ...(ctl.min !== undefined ? { min: ctl.min } : {}),
            ...(ctl.max !== undefined ? { max: ctl.max } : {}),
            ...(ctl.step !== undefined ? { step: ctl.step } : {}),
            ...(ctl.unit !== undefined ? { unit: ctl.unit } : {}),
            description: ctl.description ?? "",
          };
          grid.appendChild(
            this.buildControlNode(
              `selcrit-${canonical}`,
              pDef,
              Number(curV),
              Number(baseV),
              (nextVal) => {
                setSelectionCriteriaValue(
                  this.settings,
                  this.selectionPreset,
                  item.k,
                  Number(nextVal),
                );
                this.scheduleSelectionRefresh();
              },
            ),
          );
        }
      }
    }

    if (grid.childElementCount > 0) {
      out.push(grid);
    }
    return out;
  }

  private renderMeasurementGroupInto(
    root: HTMLElement,
    measSections: ReturnType<typeof getMeasurementControlSections>,
    filterText: string,
  ): void {
    const groupId = "stage-measurement";
    const card = createEl("div", "group-card");
    const details = createEl("details", "group-details");
    details.dataset.groupId = groupId;
    if (
      this.studyCategory === "measurement" ||
      filterText ||
      this.editedOnly ||
      this.openGroupIds.has(groupId)
    ) {
      details.open = true;
    }
    details.addEventListener("toggle", () => {
      if (details.open) this.openGroupIds.add(groupId);
      else this.openGroupIds.delete(groupId);
      this.syncExpandAllButton();
    });

    const isEssentialMeas = !filterText && !this.editedOnly && this.inspectorTier === "essential";
    const summary = createEl("summary");
    summary.appendChild(createEl("span", undefined, "Measurement Error & Attrition"));
    summary.appendChild(
      createEl(
        "span",
        "summary-meta",
        isEssentialMeas ? "Essential (7 knobs)" : "15 phenotypes + dropout",
      ),
    );
    details.appendChild(summary);

    const body = createEl("div", "group-body");

    // Phenotype selector + reset
    const phenoWrap = createEl("div", "control-item");
    const head = createEl("div", "control-head");
    const phenoLbl = createEl("label", undefined, "Focus phenotype");
    phenoLbl.htmlFor = "meas-phenotype-select";
    const rstPhenoBtn = createEl("button", "mini-btn", "Reset phenotype");
    rstPhenoBtn.type = "button";
    rstPhenoBtn.addEventListener("click", () => {
      resetMeasurementPhenotype(this.settings, this.baselineSettings, this.selectedMeasurePheno);
      this.renderStageControls();
      this.syncHudBadges();
    });
    head.append(phenoLbl, rstPhenoBtn);
    const phenoSelect = createEl("select");
    phenoSelect.id = "meas-phenotype-select";
    for (const spec of MEASUREMENT_PHENOTYPE_SPECS) {
      const opt = createEl("option", undefined, `${spec.label} (${spec.key})`);
      opt.value = spec.key;
      if (spec.key === this.selectedMeasurePheno) opt.selected = true;
      phenoSelect.appendChild(opt);
    }
    phenoSelect.addEventListener("change", () => {
      this.selectedMeasurePheno = phenoSelect.value as PhenotypeId;
      this.renderStageControls();
    });
    phenoWrap.append(head, phenoSelect);
    body.appendChild(phenoWrap);

    const essentialMeasFields = new Set(["err", "val", "p1"]);
    const measGrid = createEl("div", "control-grid");
    const phenoDefs = measSections.byPhenotype.get(this.selectedMeasurePheno) ?? [];
    for (const def of phenoDefs) {
      const val = getMeasurementParamValue(this.settings, def.key) ?? def.default;
      const baseVal = getMeasurementParamValue(this.baselineSettings, def.key) ?? def.default;
      const isMod = val !== baseVal;
      if (this.editedOnly && !isMod) continue;
      if (isEssentialMeas && !isMod) {
        const fieldSuffix = def.key.split(".")[1] ?? "";
        if (!essentialMeasFields.has(fieldSuffix)) continue;
      }
      if (
        filterText &&
        !`${def.key} ${def.label} ${def.description}`.toLowerCase().includes(filterText)
      ) {
        continue;
      }
      measGrid.appendChild(
        this.buildControlNode("meas", def, val, baseVal, (nextVal) => {
          setMeasurementParamValue(this.settings, def.key, Number(nextVal));
        }),
      );
    }
    if (measGrid.childElementCount > 0) body.appendChild(measGrid);

    const dropBar = createEl("div", "group-actions-bar");
    dropBar.appendChild(createEl("span", "control-hint", "Visit Missingness & Selective Dropout"));
    const rstDropBtn = createEl("button", "mini-btn", "Reset dropout");
    rstDropBtn.type = "button";
    rstDropBtn.addEventListener("click", () => {
      resetDropoutConfig(this.settings, this.baselineSettings);
      this.renderStageControls();
      this.syncHudBadges();
    });
    dropBar.appendChild(rstDropBtn);
    body.appendChild(dropBar);

    const essentialDropKeys = new Set(["miss", "drop", "fu", "iv"]);
    const dropGrid = createEl("div", "control-grid");
    for (const def of measSections.dropout) {
      const val = getMeasurementParamValue(this.settings, def.key) ?? def.default;
      const baseVal = getMeasurementParamValue(this.baselineSettings, def.key) ?? def.default;
      const isMod = val !== baseVal;
      if (this.editedOnly && !isMod) continue;
      if (isEssentialMeas && !isMod && !essentialDropKeys.has(def.key)) continue;
      if (
        filterText &&
        !`${def.key} ${def.label} ${def.description}`.toLowerCase().includes(filterText)
      ) {
        continue;
      }
      dropGrid.appendChild(
        this.buildControlNode("drop", def, val, baseVal, (nextVal) => {
          setMeasurementParamValue(
            this.settings,
            def.key,
            typeof nextVal === "boolean" ? nextVal : Number(nextVal),
          );
        }),
      );
    }
    if (dropGrid.childElementCount > 0) body.appendChild(dropGrid);

    if (isEssentialMeas) {
      const measExpandBar = createEl("div", "tier-expand-bar");
      measExpandBar.appendChild(
        createEl(
          "span",
          undefined,
          "Essential reliability & attrition levers shown · Age/CDR/sex multipliers & attrition ORs in All (412).",
        ),
      );
      const showAllMeasBtn = createEl("button", "mini-btn", "Open All (412)");
      showAllMeasBtn.type = "button";
      showAllMeasBtn.addEventListener("click", () => this.setInspectorTier("all"));
      measExpandBar.appendChild(showAllMeasBtn);
      body.appendChild(measExpandBar);
    }

    if (
      measGrid.childElementCount === 0 &&
      dropGrid.childElementCount === 0 &&
      (filterText || this.editedOnly)
    ) {
      return;
    }

    details.appendChild(body);
    card.appendChild(details);
    root.appendChild(card);
  }

  private openDiffDialog(): void {
    const dialog = byId<HTMLDialogElement>("diff-dialog");
    const report = computeSettingsDiff(this.settings, this.baselineSettings);
    byId<HTMLElement>("diff-dialog-summary").textContent =
      report.totalDiffCount === 0
        ? "All parameters match the locked v104 baseline."
        : `${report.totalDiffCount} modified (${report.worldDiffCount} World, ${report.studyDiffCount} Study Pipeline).`;

    const body = byId<HTMLElement>("diff-dialog-body");
    clearElement(body);
    if (report.entries.length === 0) {
      body.appendChild(createEl("p", "placeholder-note", "No parameter edits vs. v104 baseline."));
    } else {
      for (const entry of report.entries) {
        const row = createEl("div", "diff-row");
        const meta = createEl("div", "diff-row-meta");
        meta.appendChild(createEl("strong", undefined, entry.label));
        meta.appendChild(
          createEl("span", "control-hint", `${entry.section} • ${entry.group} (${entry.key})`),
        );

        const vals = createEl("div", "diff-row-vals");
        vals.appendChild(
          createEl(
            "span",
            undefined,
            `${entry.baselineValue} → ${entry.currentValue}${entry.unit ? ` ${entry.unit}` : ""}`,
          ),
        );
        const revBtn = createEl("button", "mini-btn", "Revert");
        revBtn.type = "button";
        revBtn.addEventListener("click", () => {
          revertSettingsDiffEntry(this.settings, this.baselineSettings, entry);
          this.renderAllControls();
          this.scheduleEquationRefresh();
          this.openDiffDialog();
        });
        vals.appendChild(revBtn);
        row.append(meta, vals);
        body.appendChild(row);
      }
    }

    if (!dialog.open) {
      dialog.showModal();
    }
  }

  private scheduleEquationRefresh(): void {
    if (this.equationTimer !== null) {
      window.clearTimeout(this.equationTimer);
    }
    this.equationTimer = window.setTimeout(() => {
      void this.refreshEquations();
    }, 150);
  }

  private async refreshEquations(): Promise<void> {
    try {
      const res = await this.callWorker({
        type: "getEquations",
        world: this.settings.world,
      });
      this.latestEquations = res.data;
      this.renderEquations(res.data);
      this.setError(null);
    } catch (err: unknown) {
      this.setError(err instanceof Error ? err.message : String(err));
    }
  }

  private async runWorldAction(captureBaselineScorecard = false): Promise<void> {
    let workerSucceeded = false;
    try {
      this.setError(null);
      this.setStatus(
        `Simulating N=${this.settings.world.p.N.toLocaleString("en-US")} lives in Web Worker…`,
      );
      const res = await this.callWorker({
        type: "runWorld",
        settings: this.settings,
        spaghettiSampleSize: this.spaghettiSampleSize,
      });
      workerSucceeded = true;
      this.latestWorld = res.data;
      this.latestEquations = res.data.equations;
      this.latestLife = res.data.defaultLife;
      this.lastRunWorldJson = JSON.stringify(this.settings.world);
      if (captureBaselineScorecard && this.baselineScorecard === null) {
        this.baselineScorecard = res.data.scorecard;
      }
      this.syncHudBadges();

      this.renderWorldResults(res.data);
      this.renderWorldPopulationChart();
      this.latestAgg = null;
      if (byId<HTMLDetailsElement>("world-agg-details").open) {
        void this.refreshAggregateCausalDial();
      }
      this.renderRealityChecks(res.data.scorecard);
      this.renderEquations(res.data.equations);
      this.renderLifeResults(res.data.defaultLife);

      this.setStatus(
        `World complete (${res.data.overview.worldMs.toFixed(0)} ms) • Checks ${res.data.scorecard.passCount}/${res.data.scorecard.totalCount} PASS`,
        true,
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.setError(msg);
      this.setStatus(
        workerSucceeded ? "World completed, but rendering failed." : "World simulation failed.",
        true,
      );
    }
  }

  private async refreshWorldSpaghetti(sampleSize: number): Promise<void> {
    try {
      this.setError(null);
      const res = await this.callWorker({
        type: "getWorldSpaghetti",
        sampleSize,
      });
      this.spaghettiGrid?.setData(res.data);
      this.setStatus(`Updated trajectory overlay to ${res.data.sampleCount} sampled lives.`, true);
    } catch (err: unknown) {
      this.setError(err instanceof Error ? err.message : String(err));
    }
  }

  private async evaluateLifeAction(personId: number, minAge = 40, maxAge = 110): Promise<void> {
    try {
      this.setError(null);
      const res = await this.callWorker({
        type: "evaluateLife",
        personId,
        minAge,
        maxAge,
      });
      this.latestLife = res.data;
      this.renderLifeResults(res.data);
      this.setStatus(`Evaluated trajectory for person #${personId}.`, true);
    } catch (err: unknown) {
      this.setError(err instanceof Error ? err.message : String(err));
    }
  }

  private async runPipelineAction(fromStage?: PipelineCachedStageName): Promise<void> {
    try {
      this.setError(null);
      this.setStatus(`Running Study Pipeline (${this.selectionPreset})…`);
      const res = await this.callWorker({
        type: "runPipeline",
        settings: this.settings,
        selectionPreset: this.selectionPreset,
        ...(fromStage !== undefined ? { fromStage } : {}),
      });
      this.lastRunPipelineWorldJson = JSON.stringify(this.settings.world);
      this.lastRunPipelineJson = JSON.stringify({
        world: this.settings.world,
        enroll: this.settings.enroll,
        select: this.settings.select,
        preset: this.selectionPreset,
        measure: this.settings.measure,
        analysis: this.settings.analysis,
        interv: this.settings.interv,
      });
      this.renderPipelineResults(res.data);
      this.syncHudBadges();
      const recomputedNote =
        res.data.recomputedStages.length < 6
          ? ` [cached: ${6 - res.data.recomputedStages.length}/6]`
          : "";
      this.setStatus(
        `Study pipeline complete (${res.data.elapsedMs.toFixed(1)} ms${recomputedNote}) • Selected ${res.data.selection.selectedCount}/${res.data.selection.eligibleCount}`,
        true,
      );
    } catch (err: unknown) {
      this.setError(err instanceof Error ? err.message : String(err));
    }
  }

  private async exportCsvAction(): Promise<void> {
    try {
      this.setError(null);
      this.setStatus(`Generating CSV exports (${this.selectionPreset})…`);
      const res = await this.callWorker({
        type: "exportCsv",
        settings: this.settings,
        selectionPreset: this.selectionPreset,
      });
      this.renderCsvDownloads(res.data);
      this.setStatus(
        `CSV ready: studyyear (${res.data.rowCounts.studyyear} rows), visits (${res.data.rowCounts.visits} rows), dictionary (${res.data.rowCounts.dictionary} rows).`,
        true,
      );
    } catch (err: unknown) {
      this.setError(err instanceof Error ? err.message : String(err));
    }
  }

  private saveJsonAction(): void {
    try {
      this.setError(null);
      const jsonText = exportSettingsToJsonText(this.settings);
      const blob = new Blob([jsonText], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `bcas-settings-seed${this.settings.world.p.seed}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      this.setStatus("Exported versioned BCAS JSON settings.", true);
    } catch (err: unknown) {
      this.setError(err instanceof Error ? err.message : String(err));
    }
  }

  private async exportStandaloneHtmlAction(): Promise<void> {
    try {
      this.setError(null);
      const popover = document.getElementById("config-popover");
      if (popover && "hidePopover" in popover && typeof popover.hidePopover === "function") {
        popover.hidePopover();
      }

      const standalone = this.readStandaloneBundleData();
      let outHtml = "";
      let fileName = `bcas-detached-seed${this.settings.world.p.seed}.html`;

      if (standalone) {
        const nextData: StandaloneBundleData = {
          ...standalone,
          generatedAt: new Date().toISOString(),
          baselineSettings: structuredClone(this.settings),
        };
        const rawDoc = `<!doctype html>\n${document.documentElement.outerHTML}`;
        outHtml = this.replaceStandaloneDataInHtml(rawDoc, nextData);
        const slug = (standalone.runSlug ?? standalone.workspaceManifest.name ?? "bcas")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "");
        fileName = `${slug || "bcas"}-detached.html`;
      } else {
        const resp = await fetch("/workspace/export-standalone.html", { cache: "no-store" });
        if (!resp.ok) {
          this.setStatus(
            "Detached HTML download requires `bcas dev` / `bcas plugin start` or a bundled HTML. From terminal, run: npx bcas bundle --out bcas-standalone.html",
          );
          return;
        }
        const fetchedHtml = await resp.text();
        const embeddedData = this.extractStandaloneDataFromHtml(fetchedHtml);
        if (embeddedData) {
          const nextData: StandaloneBundleData = {
            ...embeddedData,
            generatedAt: new Date().toISOString(),
            baselineSettings: structuredClone(this.settings),
          };
          outHtml = this.replaceStandaloneDataInHtml(fetchedHtml, nextData);
          const slug = (embeddedData.runSlug ?? embeddedData.workspaceManifest.name ?? "bcas")
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "");
          fileName = `${slug || "bcas"}-detached.html`;
        } else {
          outHtml = fetchedHtml;
        }
      }

      const blob = new Blob([outHtml], { type: "text/html; charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      this.setStatus(`Downloaded detached standalone HTML (${fileName}).`, true);
    } catch (err: unknown) {
      this.setError(err instanceof Error ? err.message : String(err));
    }
  }

  private async handleJsonUpload(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      this.setError(null);
      const text = await file.text();
      const parsed = loadSettingsFromJsonText(text);
      if (!parsed.validation.valid) {
        const first = parsed.validation.issues.find((i) => i.severity === "error");
        throw new Error(
          `Settings JSON invalid: ${first?.path ?? ""} ${first?.message ?? "validation error"}`,
        );
      }
      this.settings = parsed.settings;
      this.selectionPreset = parsed.settings.select.strat;
      this.renderAllControls();
      await this.refreshEquations();
      await this.runWorldAction();
      await this.runPipelineAction();
      const noteText =
        parsed.notes.length > 0
          ? ` (migrated v${parsed.sourceVersion} -> v${parsed.settings.v})`
          : "";
      this.setStatus(`Loaded ${file.name}${noteText}.`, true);
    } catch (err: unknown) {
      this.setError(err instanceof Error ? err.message : String(err));
    } finally {
      input.value = "";
    }
  }

  private async resetBaselineAction(): Promise<void> {
    this.pinnedWorldKeys.clear();
    this.activeScenarioId = "v104_baseline";
    await this.loadBaselineFromDist();
    this.renderGuidedScenarios();
    this.renderAllControls();
    await this.refreshEquations();
    await this.runWorldAction();
    await this.runPipelineAction();
    this.setStatus("Reset settings to locked v104 baseline.", true);
  }

  private async refreshAggregateCausalDial(): Promise<void> {
    if (!this.latestWorld) return;
    try {
      const res = await this.callWorker({
        type: "evaluateAggregateChains",
        chains: Array.from(this.aggSelectedChains),
      });
      this.latestAgg = res.data;
      this.renderAggregateCausalDial(res.data);
    } catch (err: unknown) {
      this.setStatus(
        `Aggregate causal dial error: ${err instanceof Error ? err.message : String(err)}`,
        true,
      );
    }
  }

  private renderAggregateCausalDial(data: AggregateCausalPayload): void {
    const host = byId<HTMLElement>("world-agg-host");
    mountAggregateCausalDial(host, data, {
      activePhenos: Array.from(this.aggActivePhenos),
      dialPct: this.aggDialPct,
      onToggleChain: (chainId) => {
        if (this.aggSelectedChains.has(chainId)) {
          this.aggSelectedChains.delete(chainId);
        } else {
          this.aggSelectedChains.add(chainId);
        }
        void this.refreshAggregateCausalDial();
      },
      onTogglePheno: (pheno) => {
        if (this.aggActivePhenos.has(pheno)) {
          this.aggActivePhenos.delete(pheno);
        } else {
          this.aggActivePhenos.add(pheno);
        }
        if (this.latestAgg) {
          this.renderAggregateCausalDial(this.latestAgg);
        }
      },
      onDialChange: (pct) => {
        this.aggDialPct = pct;
      },
    });
  }

  private renderWorldResults(payload: RunWorldPayload): void {
    const ov = payload.overview;
    renderKpiCards(byId("world-kpi-grid"), [
      { label: "Simulated Lives", value: ov.count.toLocaleString("en-US") },
      { label: "Living at Study Year", value: ov.livingCount.toLocaleString("en-US") },
      { label: "Mean Living Age", value: `${ov.meanAgeLiving.toFixed(1)} yrs` },
      { label: "Female Living", value: `${ov.femaleLivingPct.toFixed(1)}%` },
      { label: "MCI Prevalence", value: `${ov.mciLivingPct.toFixed(1)}%` },
      { label: "Dementia Prevalence", value: `${ov.dementiaLivingPct.toFixed(1)}%` },
      { label: "Amyloid+ Living", value: `${ov.amyloidPosLivingPct.toFixed(1)}%` },
      { label: "Tau+ Living", value: `${ov.tauPosLivingPct.toFixed(1)}%` },
    ]);

    mountSvg(byId("world-checks-hud-host"), renderCompactRealityChecksStripSvg(payload.scorecard));
    this.spaghettiGrid?.setData(payload.spaghetti);
    const nCompact = ov.count >= 1000 ? `${Math.round(ov.count / 1000)}k` : String(ov.count);
    byId<HTMLElement>("rail-badge-world").textContent =
      `${nCompact} lives • ${payload.scorecard.passCount}/${payload.scorecard.totalCount} checks`;

    const select = byId<HTMLSelectElement>("life-sample-select");
    clearElement(select);
    for (const person of ov.samplePersons) {
      const label =
        `#${person.personId} — ${person.sex}, ${person.age}y, ${person.apoeLabel}, ` +
        `${person.clinicalStage}${person.amyloidOnsetAge !== null ? `, Aβ+${person.amyloidOnsetAge.toFixed(0)}` : ""}`;
      const opt = createEl("option", undefined, label);
      opt.value = String(person.personId);
      select.appendChild(opt);
    }
    byId<HTMLInputElement>("life-person-id").max = String(Math.max(0, ov.count - 1));
    byId<HTMLInputElement>("life-person-id").value = String(payload.defaultLife.personId);
  }

  private renderWorldPopulationChart(): void {
    if (!this.latestWorld) return;
    const curves = this.latestWorld.populationCurves;
    const host = byId("world-chart-svg-host");
    if (this.worldChartMode === "phenotype") {
      mountSvg(
        host,
        renderWorldPhenotypeByAgeSvg(curves, this.worldChartPheno, this.worldChartStratify),
      );
    } else if (this.worldChartMode === "prevalence") {
      mountSvg(host, renderWorldPrevalenceByAgeSvg(curves));
    } else {
      mountSvg(host, renderWorldSurvivalSvg(curves));
    }
  }

  private renderRealityChecks(scorecard: RealityCheckScorecard): void {
    const warnCount = scorecard.checks.filter((c) => c.status === "warn").length;
    const failCount = scorecard.checks.filter((c) => c.status === "fail").length;

    const checksBadge = byId<HTMLButtonElement>("hud-checks-badge");
    checksBadge.textContent = `Checks: ${scorecard.passCount}/${scorecard.totalCount}`;
    checksBadge.className = `hud-pill ${
      failCount > 0 ? "hud-pill-fail" : warnCount > 0 ? "hud-pill-warn" : "hud-pill-pass"
    }`;
    this.renderChecksDeltaPopover(scorecard);

    renderKpiCards(byId("checks-summary-strip"), [
      { label: "Passing", value: `${scorecard.passCount} / ${scorecard.totalCount}` },
      { label: "Known Puzzles (Warn)", value: String(warnCount) },
      { label: "Unexpected Failures", value: String(failCount) },
      { label: "Evaluation Time", value: `${scorecard.elapsedMs.toFixed(0)} ms` },
    ]);

    mountSvg(byId("checks-svg-host"), renderRealityChecksChartSvg(scorecard));

    const table = byId<HTMLTableElement>("checks-table");
    table.style.setProperty("--label-2", '"Simulated"');
    table.style.setProperty("--label-3", '"Δ vs v104"');
    table.style.setProperty("--label-4", '"Empirical Ref"');
    table.style.setProperty("--label-5", '"Target Band"');
    table.style.setProperty("--label-6", '"Sample N"');
    table.style.setProperty("--label-7", '"Status"');
    table.style.setProperty("--label-8", '"Cohort & Source"');

    const tbody = byId("checks-table-body");
    clearElement(tbody);
    for (let i = 0; i < scorecard.checks.length; i++) {
      const check = scorecard.checks[i];
      if (!check) continue;
      if (this.checksStatusFilter !== "all" && check.status !== this.checksStatusFilter) {
        continue;
      }

      const baseCheck = this.baselineScorecard?.checks.find((c) => c.id === check.id);
      const deltaVal =
        check.simulated !== null &&
        baseCheck?.simulated !== null &&
        baseCheck?.simulated !== undefined
          ? check.simulated - baseCheck.simulated
          : null;
      const deltaStr =
        deltaVal === null
          ? "—"
          : `${deltaVal >= 0 ? "+" : ""}${deltaVal.toFixed(check.unit === "r" ? 3 : 2)}`;

      const tr = createEl("tr");
      const th = createEl("th", undefined, `${i + 1}. ${check.label}`);
      th.scope = "row";
      tr.appendChild(th);

      tr.appendChild(
        createEl(
          "td",
          undefined,
          fmtOpt(check.simulated, check.unit === "r" ? 3 : 2, check.unit ? ` ${check.unit}` : ""),
        ),
      );
      tr.appendChild(createEl("td", undefined, deltaStr));
      tr.appendChild(
        createEl(
          "td",
          undefined,
          fmtOpt(check.reference, check.unit === "r" ? 3 : 2, check.unit ? ` ${check.unit}` : ""),
        ),
      );
      tr.appendChild(createEl("td", undefined, check.target));
      tr.appendChild(createEl("td", undefined, check.sampleSize.toLocaleString("en-US")));

      const badgeTd = createEl("td");
      const badgeClass =
        check.status === "pass"
          ? "badge badge-pass"
          : check.status === "warn"
            ? "badge badge-warn"
            : "badge badge-fail";
      badgeTd.appendChild(createEl("span", badgeClass, check.status.toUpperCase()));
      tr.appendChild(badgeTd);

      const srcText = check.notes
        ? `${check.source ?? ""} — ${check.cohort} (${check.notes})`
        : `${check.source ?? ""} — ${check.cohort}`;
      tr.appendChild(createEl("td", undefined, srcText));
      tbody.appendChild(tr);
    }
  }

  private renderChecksDeltaPopover(scorecard: RealityCheckScorecard): void {
    const summaryEl = byId<HTMLElement>("checks-delta-summary");
    const bodyEl = byId<HTMLElement>("checks-delta-body");
    clearElement(bodyEl);

    let shiftedCount = 0;
    const rows: {
      readonly label: string;
      readonly baseStr: string;
      readonly curStr: string;
      readonly deltaStr: string;
      readonly status: string;
      readonly shifted: boolean;
    }[] = [];

    for (const check of scorecard.checks) {
      const baseCheck = this.baselineScorecard?.checks.find((c) => c.id === check.id);
      const digits = check.unit === "r" ? 3 : 2;
      const curStr = fmtOpt(check.simulated, digits);
      const baseStr = fmtOpt(baseCheck?.simulated, digits);
      const deltaVal =
        check.simulated !== null &&
        baseCheck?.simulated !== null &&
        baseCheck?.simulated !== undefined
          ? check.simulated - baseCheck.simulated
          : null;
      const statusChanged = baseCheck !== undefined && baseCheck.status !== check.status;
      const shifted =
        statusChanged ||
        (deltaVal !== null && Math.abs(deltaVal) >= (check.unit === "r" ? 0.01 : 0.25));
      if (shifted) shiftedCount++;
      rows.push({
        label: check.label,
        baseStr,
        curStr,
        deltaStr:
          deltaVal === null ? "—" : `${deltaVal >= 0 ? "+" : ""}${deltaVal.toFixed(digits)}`,
        status: check.status.toUpperCase(),
        shifted,
      });
    }

    summaryEl.textContent =
      shiftedCount > 0
        ? `${scorecard.passCount}/${scorecard.totalCount} PASS · ${shiftedCount} benchmark${shiftedCount === 1 ? "" : "s"} shifted vs. v104 baseline.`
        : `${scorecard.passCount}/${scorecard.totalCount} PASS · Matches v104 baseline across all ${scorecard.totalCount} checks.`;

    const table = createEl("table", "checks-delta-table");
    const thead = createEl("thead");
    const hr = createEl("tr");
    for (const col of ["Benchmark", "v104", "Current", "Δ", "Status"]) {
      const th = createEl("th", undefined, col);
      th.scope = "col";
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    const tbody = createEl("tbody");
    const ordered = [...rows].sort((a, b) => Number(b.shifted) - Number(a.shifted));
    for (const r of ordered) {
      const tr = createEl("tr", r.shifted ? "checks-delta-shifted" : undefined);
      const th = createEl("th", undefined, r.label);
      th.scope = "row";
      tr.append(
        th,
        createEl("td", undefined, r.baseStr),
        createEl("td", undefined, r.curStr),
        createEl("td", undefined, r.deltaStr),
        createEl("td", undefined, r.status),
      );
      tbody.appendChild(tr);
    }
    table.append(thead, tbody);
    bodyEl.appendChild(table);
  }

  private renderLifeResults(life: EvaluateLifePayload): void {
    byId<HTMLInputElement>("life-person-id").value = String(life.personId);
    this.syncLifeSampleDropdown(life.personId);
    renderKpiCards(byId("life-meta-strip"), [
      { label: "Person ID", value: `#${life.personId}` },
      { label: "Demographics", value: `${life.sex}, b.${life.birthYear}` },
      { label: "APOE / Edu", value: `${life.apoeLabel}, ${life.educationYears.toFixed(1)}y` },
      {
        label: "Aβ+ Onset",
        value: life.amyloidOnsetAge !== null ? `${life.amyloidOnsetAge.toFixed(1)}y` : "Never",
      },
      {
        label: "Tau+ Onset",
        value: life.tauOnsetAge !== null ? `${life.tauOnsetAge.toFixed(1)}y` : "Never",
      },
      {
        label: "MCI / Dem",
        value: `${life.mciOnsetAge !== null ? life.mciOnsetAge.toFixed(1) : "—"} / ${life.dementiaOnsetAge !== null ? life.dementiaOnsetAge.toFixed(1) : "—"}`,
      },
      {
        label: "Death Age",
        value: life.deathAge !== null ? `${life.deathAge.toFixed(1)}y` : "Surviving",
      },
    ]);

    this.mountLifeDetailChart(life);

    const table = byId<HTMLTableElement>("life-table");
    table.style.setProperty("--label-2", '"Stage"');
    table.style.setProperty("--label-3", '"Global g"');
    table.style.setProperty("--label-4", '"Mem"');
    table.style.setProperty("--label-5", '"MMSE"');
    table.style.setProperty("--label-6", '"CDR-SB"');
    table.style.setProperty("--label-7", '"Amyloid CL"');
    table.style.setProperty("--label-8", '"Tau SUVR"');
    table.style.setProperty("--label-9", '"pTau217"');
    table.style.setProperty("--label-10", '"Hipp mL"');

    const tbody = byId("life-table-body");
    clearElement(tbody);
    for (const pt of life.points) {
      const tr = createEl("tr");
      const th = createEl("th", undefined, `${pt.age}y`);
      th.scope = "row";
      tr.appendChild(th);
      const stageTxt = pt.clinicalStage === 2 ? "Dementia" : pt.clinicalStage === 1 ? "MCI" : "CU";
      tr.appendChild(createEl("td", undefined, stageTxt));
      tr.appendChild(createEl("td", undefined, pt.globalCog.toFixed(2)));
      tr.appendChild(createEl("td", undefined, pt.mem.toFixed(2)));
      tr.appendChild(createEl("td", undefined, pt.mmse.toFixed(0)));
      tr.appendChild(createEl("td", undefined, pt.cdrSb.toFixed(1)));
      tr.appendChild(createEl("td", undefined, pt.amyloidCl.toFixed(1)));
      tr.appendChild(createEl("td", undefined, pt.tauSuvr.toFixed(2)));
      tr.appendChild(createEl("td", undefined, pt.ptau217.toFixed(2)));
      tr.appendChild(createEl("td", undefined, pt.hippocampusMl.toFixed(2)));
      tbody.appendChild(tr);
    }
  }

  private renderPipelineResults(pipeline: RunPipelinePayload): void {
    this.latestPipeline = pipeline;
    const e = pipeline.enrollment;
    const s = pipeline.selection;
    const m = pipeline.measurement;
    const a = pipeline.analysis;
    const f = pipeline.followup;
    const iv = pipeline.intervention;

    // 1. Update Top Horizontal Visual Pipeline Rail live telemetry badges
    const enrollPct = e.livingCount > 0 ? (100 * e.enrolledCount) / e.livingCount : 0;
    byId<HTMLElement>("rail-badge-enroll").textContent =
      `${e.enrolledCount.toLocaleString("en-US")} (${enrollPct.toFixed(0)}%)`;
    byId<HTMLElement>("rail-badge-select").textContent =
      `${s.preset} • n=${s.selectedCount.toLocaleString("en-US")}`;
    byId<HTMLElement>("rail-badge-measure").textContent =
      `${m.focusPhenotype} • r=${fmtOpt(m.fitR, 2)}`;
    byId<HTMLElement>("rail-badge-analysis").textContent =
      `r=${fmtOpt(a.measuredSampleR, 2)} (true ${fmtOpt(a.truePopulationR, 2)})`;
    byId<HTMLElement>("rail-badge-follow").textContent =
      `${f.years}y • ${f.visitsPerParticipant}v • ${f.attendanceRatePct.toFixed(0)}%`;
    byId<HTMLElement>("rail-badge-interv").textContent =
      `${iv.kind} ${iv.efficacy}${iv.kind === "sleep" || iv.kind === "eng" ? "SD" : "%"} • Δ=${fmtOpt(iv.counterfactualMeanDiffTrue, 3)}`;

    // 2. Stage 2: Enrollment
    renderKpiCards(byId("enroll-kpi-grid"), [
      { label: "Recruitment Setting", value: e.rec.toUpperCase() },
      { label: "Living in Study Year", value: e.livingCount.toLocaleString("en-US") },
      { label: "Seek to Enroll", value: e.enrolledCount.toLocaleString("en-US") },
      {
        label: "Share Coming Forward",
        value: `${enrollPct.toFixed(1)}% (p̄=${(e.meanProbability * 100).toFixed(1)}%)`,
      },
    ]);
    const enrollTable = byId<HTMLTableElement>("enroll-table");
    enrollTable.style.setProperty("--label-2", '"Alive in Study Year"');
    enrollTable.style.setProperty("--label-3", '"Seek to Enroll"');
    enrollTable.style.setProperty("--label-4", '"Difference"');
    const enrollTbody = byId("enroll-table-body");
    clearElement(enrollTbody);
    for (const row of e.comparisonRows) {
      const tr = createEl("tr");
      const th = createEl("th", undefined, row.label);
      th.scope = "row";
      const tdAlive = createEl("td", undefined, row.aliveDisplay);
      const tdSeek = createEl("td", undefined, row.seekersDisplay);
      const tdDelta = createEl("td", row.isChanged ? "delta-changed" : undefined, row.deltaDisplay);
      tr.append(th, tdAlive, tdSeek, tdDelta);
      enrollTbody.appendChild(tr);
    }

    // 3. Stage 3: Selection
    byId<HTMLSelectElement>("select-quick-y").value = s.yVar;

    renderKpiCards(byId("select-kpi-grid"), [
      { label: "Strategy / Basis", value: `${s.preset} (${s.criterionBasis})` },
      { label: "Eligible Pool", value: s.eligibleCount.toLocaleString("en-US") },
      { label: "Selected Cohort", value: `${s.selectedCount} / ${s.targetN}` },
      {
        label: "% Women / Mean Age",
        value: `${s.selectedWomenPct.toFixed(1)}% / ${s.selectedMeanAge.toFixed(1)}y`,
      },
      {
        label: "CU / MCI / Dem (%)",
        value: `${s.selectedCuPct.toFixed(0)} / ${s.selectedMciPct.toFixed(0)} / ${s.selectedDemPct.toFixed(0)}`,
      },
      {
        label: "Aβ+ / Tau+ Selected",
        value: `${s.selectedAmyPosPct.toFixed(1)}% / ${s.selectedTauPosPct.toFixed(1)}%`,
      },
    ]);

    const misBanner = byId<HTMLElement>("select-misclass-banner");
    if (s.misclassification) {
      const ms = s.misclassification;
      misBanner.hidden = false;
      if (
        ms.fpEligibleCount === 0 &&
        ms.fnEligibleCount === 0 &&
        (s.strategy === "random" || s.strategy === "escape" || s.strategy === "dementia")
      ) {
        misBanner.textContent = `No phenotype-threshold misclassification under "${s.preset}" (selection uses demographics/genotype/diagnosis rather than noisy continuous cutoffs). Switch to SuperAgers, A4-like, Non-demented, Maintainers, or Resilience to observe false positives and missed cases.`;
      } else {
        misBanner.textContent = `Misclassification under noisy entry screening: ${ms.fpEligibleCount} false-positive seekers qualify on noise (${ms.selectedWrongCount} of ${s.selectedCount} selected fail true criteria); ${ms.fnEligibleCount} of ${ms.trueEligibleCount} true-eligible seekers were missed. True vs. measured selected overlap (Jaccard): ${ms.jaccardOverlapPct.toFixed(1)}%.`;
      }
    } else {
      misBanner.hidden = true;
    }

    mountSvg(byId("select-svg-host"), renderSelectionScatterSvg(pipeline));
    const selLegend = byId<HTMLElement>("select-legend");
    clearElement(selLegend);
    const makeSelSwatch = (label: string, color: string, hollow = false): HTMLElement => {
      const span = createEl("span");
      const sw = createEl("i", "spag-swatch");
      sw.style.inlineSize = "10px";
      sw.style.blockSize = "10px";
      sw.style.borderRadius = "999px";
      if (hollow) {
        sw.style.background = "var(--surface)";
        sw.style.border = `2px solid ${color}`;
      } else {
        sw.style.background = color;
      }
      span.append(sw, document.createTextNode(label));
      return span;
    };
    selLegend.append(
      makeSelSwatch("Seekers (outside criteria)", "var(--muted)"),
      makeSelSwatch(
        "Eligible (unselected)",
        "color-mix(in oklab, var(--cb-blue) 45%, transparent)",
      ),
      makeSelSwatch("Selected cohort", "var(--cb-blue)"),
    );
    if (s.misclassification) {
      selLegend.append(
        makeSelSwatch("False positive (selected, fails true)", "var(--cb-vermilion)", true),
        makeSelSwatch("Missed (meets true, fails measured)", "var(--cb-teal)"),
      );
    }

    // 4. Stage 4: Measurement
    byId<HTMLSelectElement>("meas-quick-pheno").value = m.focusPhenotype;

    const focusRow = m.phenoStats.find((r) => r.phenotype === m.focusPhenotype);
    renderKpiCards(byId("measure-kpi-grid"), [
      { label: "Focus Phenotype", value: focusRow?.label ?? m.focusPhenotype },
      { label: "r with True / Retest r", value: `${fmtOpt(m.fitR, 2)} / ${fmtOpt(m.retestR, 2)}` },
      { label: "MDC95 (95% Change)", value: fmtOpt(focusRow?.mdc95, 2) },
      {
        label: "Practice 1st / Cap",
        value: `${fmtOpt(focusRow?.prac1, 2)} / ${fmtOpt(focusRow?.pracCap, 2)}`,
      },
      {
        label: "Base Miss / Dropout",
        value: `${m.missRatePct.toFixed(1)}% / ${m.dropRatePct.toFixed(1)}%`,
      },
    ]);

    mountSvg(byId("measure-scatter-host"), renderMeasurementScatterSvg(pipeline));
    mountSvg(byId("measure-practice-host"), renderPracticeCurvesSvg(pipeline));
    mountSvg(byId("measure-attrition-host"), renderAttritionRetentionSvg(pipeline));

    const measTable = byId<HTMLTableElement>("measure-phenos-table");
    measTable.style.setProperty("--label-2", '"Validity r"');
    measTable.style.setProperty("--label-3", '"Error SD"');
    measTable.style.setProperty("--label-4", '"Retest r"');
    measTable.style.setProperty("--label-5", '"MDC95"');
    measTable.style.setProperty("--label-6", '"r with true"');
    measTable.style.setProperty("--label-7", '"Practice 1st / Cap"');
    const measTbody = byId("measure-table-body");
    clearElement(measTbody);
    for (const row of m.phenoStats) {
      const isFocused = row.phenotype === m.focusPhenotype;
      const tr = createEl("tr", `row-clickable${isFocused ? " row-focused" : ""}`);
      const th = createEl("th", undefined, `${row.label} (${row.unit})`);
      th.scope = "row";
      tr.append(
        th,
        createEl("td", undefined, row.rValid.toFixed(2)),
        createEl("td", undefined, row.errSd.toFixed(2)),
        createEl("td", undefined, fmtOpt(row.retestR, 2)),
        createEl("td", undefined, fmtOpt(row.mdc95, 2)),
        createEl("td", undefined, fmtOpt(row.rWithTrue, 2)),
        createEl("td", undefined, `${row.prac1.toFixed(2)} / ${row.pracCap.toFixed(2)}`),
      );
      tr.addEventListener("click", () => {
        if (this.selectedMeasurePheno === row.phenotype) return;
        this.selectedMeasurePheno = row.phenotype;
        this.settings.measure.msVar = row.phenotype;
        this.renderStageControls();
        void this.runPipelineAction("measurement");
      });
      measTbody.appendChild(tr);
    }

    // 5. Stage 5: Analysis
    byId<HTMLSelectElement>("analysis-quick-mode").value = a.mode;
    byId<HTMLSelectElement>("analysis-quick-color").value = a.color;
    byId<HTMLInputElement>("analysis-quick-fit").checked = a.fit;
    byId<HTMLInputElement>("analysis-quick-truth").checked = a.truth;

    renderKpiCards(byId("analysis-kpi-grid"), [
      {
        label: `Vars (${a.xVar} → ${a.yVar})`,
        value: `${a.ageRangeMatched[0]}–${a.ageRangeMatched[1]}y`,
      },
      {
        label: "True Population r",
        value: `${fmtOpt(a.truePopulationR, 3)} (N=${a.truePopulationN.toLocaleString("en-US")})`,
      },
      { label: "True Sample r", value: `${fmtOpt(a.trueSampleR, 3)} (N=${a.trueSampleN})` },
      {
        label: "Measured Sample r",
        value: `${fmtOpt(a.measuredSampleR, 3)} (N=${a.measuredSampleN})`,
      },
      { label: "Attenuation Ratio", value: fmtOpt(a.attenuationRatio, 3) },
    ]);
    mountSvg(byId("analysis-svg-host"), renderPipelineSummarySvg(pipeline, "analysis"));
    const scatterHost = byId<HTMLElement>("analysis-scatter-host");
    if (a.mode === "split") {
      scatterHost.hidden = false;
      mountSvg(scatterHost, renderAnalysisSplitBarsSvg(pipeline));
    } else if (a.scatterPoints.length > 0) {
      scatterHost.hidden = false;
      mountSvg(scatterHost, renderAnalysisScatterSvg(pipeline));
    } else {
      scatterHost.hidden = true;
      clearElement(scatterHost);
    }
    const analysisTable = byId<HTMLTableElement>("analysis-table");
    analysisTable.style.setProperty("--label-2", '"N"');
    analysisTable.style.setProperty("--label-3", '"Pearson r"');
    analysisTable.style.setProperty("--label-4", '"p-value"');
    const analysisTbody = byId("analysis-table-body");
    clearElement(analysisTbody);
    const appendAnalysisRows = (
      basisLabel: string,
      list: readonly {
        readonly label: string;
        readonly n: number;
        readonly r: number | null;
        readonly pValue: number | null;
      }[],
    ): void => {
      for (const item of list) {
        const tr = createEl("tr");
        const th = createEl("th", undefined, `${basisLabel}: ${item.label}`);
        th.scope = "row";
        tr.append(
          th,
          createEl("td", undefined, String(item.n)),
          createEl("td", undefined, fmtOpt(item.r, 3)),
          createEl("td", undefined, item.pValue !== null ? item.pValue.toExponential(2) : "N/A"),
        );
        analysisTbody.appendChild(tr);
      }
    };
    appendAnalysisRows("True", a.byBiomarkerStatus.trueBasis);
    appendAnalysisRows("Measured", a.byBiomarkerStatus.measuredBasis);
    appendAnalysisRows("Age Band (True)", a.byAgeBand.trueSample);
    appendAnalysisRows("Age Band (Measured)", a.byAgeBand.measuredSample);

    // 6. Stage 6: Follow-up
    byId<HTMLSelectElement>("follow-quick-view").value = f.lview;
    byId<HTMLSelectElement>("follow-quick-time").value = f.ltime;
    byId<HTMLSelectElement>("follow-quick-lx").value = f.predictorVar;
    byId<HTMLInputElement>("follow-quick-truth").checked = f.ltruth;

    renderKpiCards(byId("follow-kpi-grid"), [
      {
        label: `Outcome (${f.outcome})`,
        value: `${f.years}y / q${f.stepMonths}m (${f.visitsPerParticipant}v)`,
      },
      { label: "Measured Slope", value: `${fmtOpt(f.meanMeasuredSlope, 4)}/y` },
      { label: "True Attended Slope", value: `${fmtOpt(f.meanTrueAttendedSlope, 4)}/y` },
      { label: "True All-Alive Slope", value: `${fmtOpt(f.meanTrueAllAliveSlope, 4)}/y` },
      {
        label: "Practice Bias / Attn",
        value: `${fmtOpt(f.practiceAndErrorBias, 4)}/y (${f.attendanceRatePct.toFixed(0)}%)`,
      },
    ]);
    mountSvg(
      byId("follow-courses-host"),
      f.lview === "chg" ? renderFollowupSlopesSvg(pipeline) : renderFollowupCoursesSvg(pipeline),
    );
    mountSvg(byId("follow-svg-host"), renderPipelineSummarySvg(pipeline, "followup"));
    const followTable = byId<HTMLTableElement>("follow-table");
    followTable.style.setProperty("--label-2", '"Count"');
    followTable.style.setProperty("--label-3", '"Mean / Rate"');
    followTable.style.setProperty("--label-4", '"Detail"');
    const followTbody = byId("follow-table-body");
    clearElement(followTbody);
    const followRows = [
      [
        "Measured OLS Slopes",
        String(f.nWithSlope),
        `${fmtOpt(f.meanMeasuredSlope, 4)}/y`,
        `SD ${fmtOpt(f.measuredSlopeSd, 4)}`,
      ],
      [
        "True Attended Slopes",
        String(f.nWithSlope),
        `${fmtOpt(f.meanTrueAttendedSlope, 4)}/y`,
        `SD ${fmtOpt(f.trueAttendedSlopeSd, 4)}`,
      ],
      [
        "True All Alive Slopes",
        String(s.selectedCount),
        `${fmtOpt(f.meanTrueAllAliveSlope, 4)}/y`,
        `SD ${fmtOpt(f.trueAllAliveSlopeSd, 4)}`,
      ],
      [
        "Cross-Sectional Age Slope (Pop)",
        String(a.truePopulationN),
        `${fmtOpt(f.crossSectionalAgeSlope, 4)}/y`,
        f.crossSectionalAgeSlope !== null
          ? `Gap vs all-alive: ${f.meanTrueAllAliveSlope - f.crossSectionalAgeSlope >= 0 ? "+" : ""}${(f.meanTrueAllAliveSlope - f.crossSectionalAgeSlope).toFixed(4)}/y`
          : "Matched ages",
      ],
      [
        "Practice & Error Bias",
        String(f.nWithSlope),
        `${fmtOpt(f.practiceAndErrorBias, 4)}/y`,
        `Attrition ${fmtOpt(f.attritionBias, 4)}/y · Total ${fmtOpt(f.totalSlopeBias, 4)}/y`,
      ],
      [
        "Attendance Breakdown",
        String(f.attendance.attendedVisits),
        `${f.attendanceRatePct.toFixed(1)}% attended`,
        `Missed ${f.attendance.missedVisits}, Dropped ${f.attendance.droppedVisits}, Dead ${f.attendance.deadVisits}`,
      ],
    ] as const;
    for (const [label, nStr, est, det] of followRows) {
      const tr = createEl("tr");
      const th = createEl("th", undefined, label);
      th.scope = "row";
      tr.append(
        th,
        createEl("td", undefined, nStr),
        createEl("td", undefined, est),
        createEl("td", undefined, det),
      );
      followTbody.appendChild(tr);
    }

    const attTable = byId<HTMLTableElement>("follow-attendance-table");
    attTable.style.setProperty("--label-2", '"Seen (N / %)"');
    attTable.style.setProperty("--label-3", '"Alive %"');
    attTable.style.setProperty("--label-4", '"Left Study %"');
    const attTbody = byId("follow-attendance-body");
    clearElement(attTbody);
    for (const vr of f.visitAttendanceMatrix) {
      const tr = createEl("tr");
      const th = createEl(
        "th",
        undefined,
        `V${vr.visitIndex + 1} (${vr.yearsFromEntry.toFixed(1)}y)`,
      );
      th.scope = "row";
      tr.append(
        th,
        createEl("td", undefined, `${vr.seenCount} (${vr.seenPct.toFixed(1)}%)`),
        createEl("td", undefined, `${vr.alivePct.toFixed(1)}%`),
        createEl(
          "td",
          undefined,
          `${vr.leftStudyPct.toFixed(1)}% (miss ${vr.missedPct.toFixed(1)}%)`,
        ),
      );
      attTbody.appendChild(tr);
    }

    // 7. Stage 7: Intervention / Clinical Trial
    byId<HTMLSelectElement>("interv-quick-view").value = iv.view;
    const isSdKind = iv.kind === "sleep" || iv.kind === "eng";

    renderKpiCards(byId("interv-kpi-grid"), [
      {
        label: "Trial Intervention",
        value: `${iv.kind} @ ${iv.efficacy}${isSdKind ? " SD" : "%"}`,
      },
      { label: "Arms (Treated / Ctrl)", value: `${iv.treatedCount} / ${iv.controlCount}` },
      {
        label: "Welch Observed p",
        value: iv.welchPValue !== null ? iv.welchPValue.toExponential(2) : "N/A",
      },
      { label: "% Slowing vs Ctrl", value: fmtOpt(iv.pctSlowingVsControl, 1, "%") },
      { label: "Counterfactual Δ True", value: fmtOpt(iv.counterfactualMeanDiffTrue, 4) },
    ]);

    const primaryIvSvg =
      iv.view === "chg"
        ? renderInterventionSlopesBarSvg(pipeline)
        : renderInterventionCoursesSvg(pipeline);
    const secondaryIvSvg =
      iv.view === "chg"
        ? renderInterventionCoursesSvg(pipeline)
        : renderInterventionSlopesBarSvg(pipeline);
    mountSvg(byId("interv-svg-host"), primaryIvSvg);
    mountSvg(byId("interv-summary-svg-host"), secondaryIvSvg);

    const fmtCi = (
      mean: number | null,
      lo: number | null,
      hi: number | null,
      digits = 4,
    ): string =>
      mean === null
        ? "N/A"
        : lo !== null && hi !== null
          ? `${mean.toFixed(digits)} [${lo.toFixed(digits)}, ${hi.toFixed(digits)}]`
          : mean.toFixed(digits);

    const armTable = byId<HTMLTableElement>("interv-arm-table");
    armTable.style.setProperty("--label-2", '"Mean Slope (95% CI)"');
    armTable.style.setProperty("--label-3", '"Final Δ (95% CI)"');
    armTable.style.setProperty("--label-4", '"Seen at Final"');
    const armTbody = byId("interv-arm-body");
    clearElement(armTbody);
    const activeTrArm = iv.meas ? iv.armStats.treatedObs : iv.armStats.treatedTrue;
    const activeCtArm = iv.meas ? iv.armStats.controlObs : iv.armStats.controlTrue;
    const cfArm = iv.armStats.counterfactualTrue;
    const armSummaryRows = [
      [
        `Treated (${iv.meas ? "Observed" : "True"}, n=${activeTrArm.n})`,
        fmtCi(activeTrArm.meanSlope, activeTrArm.ciLo, activeTrArm.ciHi, 4),
        fmtCi(activeTrArm.finalMeanDelta, activeTrArm.finalCiLo, activeTrArm.finalCiHi, 3),
        `${activeTrArm.seenAtFinalCount} (${activeTrArm.seenAtFinalPct.toFixed(1)}%)`,
      ],
      [
        `Control (${iv.meas ? "Observed" : "True"}, n=${activeCtArm.n})`,
        fmtCi(activeCtArm.meanSlope, activeCtArm.ciLo, activeCtArm.ciHi, 4),
        fmtCi(activeCtArm.finalMeanDelta, activeCtArm.finalCiLo, activeCtArm.finalCiHi, 3),
        `${activeCtArm.seenAtFinalCount} (${activeCtArm.seenAtFinalPct.toFixed(1)}%)`,
      ],
      [
        `Counterfactual (Treated untreated, n=${cfArm.n})`,
        fmtCi(cfArm.meanSlope, cfArm.ciLo, cfArm.ciHi, 4),
        fmtCi(cfArm.finalMeanDelta, cfArm.finalCiLo, cfArm.finalCiHi, 3),
        "Exact latent truth",
      ],
    ] as const;
    for (const [label, sl, fin, seen] of armSummaryRows) {
      const tr = createEl("tr");
      const th = createEl("th", undefined, label);
      th.scope = "row";
      tr.append(
        th,
        createEl("td", undefined, sl),
        createEl("td", undefined, fin),
        createEl("td", undefined, seen),
      );
      armTbody.appendChild(tr);
    }

    const te = iv.treatmentEffect;
    const intervTable = byId<HTMLTableElement>("interv-table");
    intervTable.style.setProperty("--label-2", '"N"');
    intervTable.style.setProperty("--label-3", '"Estimate"');
    intervTable.style.setProperty("--label-4", '"p-value / CI"');
    const intervTbody = byId("interv-table-body");
    clearElement(intervTbody);
    const intervRows = [
      [
        "Observed Trial (Welch: Treated − Control)",
        String(iv.treatedCount + iv.controlCount),
        `${fmtOpt(te.welchDiff, 4)}/y (${fmtOpt(te.pctSlowing, 1, "%")} slowing)`,
        `p=${te.welchP !== null ? te.welchP.toExponential(2) : "N/A"} · 95% CI [${fmtOpt(te.welchCiLo, 4)}, ${fmtOpt(te.welchCiHi, 4)}]`,
      ],
      [
        "Counterfactual Truth (Paired: Treated − Untreated)",
        String(iv.treatedCount),
        `${fmtOpt(te.cfDiffTrue, 4)}/y`,
        `p=${te.cfPTrue !== null ? te.cfPTrue.toExponential(2) : "N/A"} · 95% CI [${fmtOpt(te.cfCiLo, 4)}, ${fmtOpt(te.cfCiHi, 4)}]`,
      ],
      [
        "True Latent Trial (Welch: Treated − Control)",
        String(iv.treatedCount + iv.controlCount),
        `${fmtOpt(te.trueWelchDiff, 4)}/y (t=${fmtOpt(iv.trueWelchTStat, 2)})`,
        `p=${te.trueWelchP !== null ? te.trueWelchP.toExponential(2) : "N/A"}`,
      ],
      [
        "Effect Size (Cohen's d / Randomization seed)",
        `seed=${iv.seed}`,
        `d=${fmtOpt(iv.cohensD, 3)}`,
        `Welch t=${fmtOpt(iv.welchTStat, 2)}, df=${fmtOpt(iv.welchDf, 1)}`,
      ],
    ] as const;
    for (const [label, nStr, est, det] of intervRows) {
      const tr = createEl("tr");
      const th = createEl("th", undefined, label);
      th.scope = "row";
      tr.append(
        th,
        createEl("td", undefined, nStr),
        createEl("td", undefined, est),
        createEl("td", undefined, det),
      );
      intervTbody.appendChild(tr);
    }

    const ivAttTable = byId<HTMLTableElement>("interv-attendance-table");
    ivAttTable.style.setProperty("--label-2", '"Treated Seen"');
    ivAttTable.style.setProperty("--label-3", '"Treated Drop %"');
    ivAttTable.style.setProperty("--label-4", '"Control Seen"');
    ivAttTable.style.setProperty("--label-5", '"Control Drop %"');
    const ivAttTbody = byId("interv-attendance-body");
    clearElement(ivAttTbody);
    for (const row of iv.perVisitAttendance) {
      const tr = createEl("tr");
      const th = createEl(
        "th",
        undefined,
        `V${row.visitIndex + 1} (${row.yearsFromEntry.toFixed(1)}y)`,
      );
      th.scope = "row";
      tr.append(
        th,
        createEl("td", undefined, `${row.treatedSeen} (${row.treatedSeenPct.toFixed(1)}%)`),
        createEl("td", undefined, `${row.treatedDroppedPct.toFixed(1)}%`),
        createEl("td", undefined, `${row.controlSeen} (${row.controlSeenPct.toFixed(1)}%)`),
        createEl("td", undefined, `${row.controlDroppedPct.toFixed(1)}%`),
      );
      ivAttTbody.appendChild(tr);
    }

    this.renderDynamicWebStagePanels(pipeline);
  }

  private renderCsvDownloads(payload: ExportCsvPayload): void {
    for (const url of this.csvObjectUrls) {
      URL.revokeObjectURL(url);
    }
    this.csvObjectUrls = [];

    const bar = byId<HTMLElement>("csv-downloads-bar");
    clearElement(bar);
    bar.hidden = false;

    const files: readonly {
      readonly name: string;
      readonly content: string;
      readonly rows: number;
    }[] = [
      { name: "studyyear.csv", content: payload.studyyearCsv, rows: payload.rowCounts.studyyear },
      { name: "visits.csv", content: payload.visitsCsv, rows: payload.rowCounts.visits },
      {
        name: "dictionary.csv",
        content: payload.dictionaryCsv,
        rows: payload.rowCounts.dictionary,
      },
    ];

    for (const file of files) {
      const blob = new Blob([file.content], { type: "text/csv;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      this.csvObjectUrls.push(url);
      const link = createEl(
        "a",
        "btn btn-secondary btn-compact",
        `Download ${file.name} (${file.rows} rows)`,
      );
      link.href = url;
      link.download = file.name;
      bar.appendChild(link);
    }
  }

  private renderEquations(summary: WorldEquationsSummary): void {
    renderEquationsPanel({
      summary,
      eqCategory: this.eqCategory,
      eqRenderMode: this.eqRenderMode,
      currentWorldParams: this.settings.world.p,
      baselineWorldParams: this.baselineSettings.world.p,
      onJumpToWorldParam: (keyName) => {
        this.setInspectorScope("world");
        const filterInput = byId<HTMLInputElement>("param-filter");
        filterInput.value = keyName;
        this.renderInspectorByScope();
        filterInput.focus();
      },
    });
  }
}

const app = new BcasWebApp();
void app.init();
