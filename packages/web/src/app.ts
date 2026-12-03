import {
  type AnalysisConfig,
  createDefaultSettings,
  type EnrollmentConfig,
  type InterventionConfig,
  MEASUREMENT_PHENOTYPE_SPECS,
  type ParamDef,
  type PhenotypeId,
  type RealityCheckScorecard,
  type SettingsDocument,
  type WorldEquationsSummary,
  type WorldParams,
} from "@bcas/core";
import type { SelectionPresetId } from "@bcas/stages";
import type {
  EvaluateLifePayload,
  ExportCsvPayload,
  RunPipelinePayload,
  RunWorldPayload,
  WorkerRequest,
  WorkerResponse,
} from "./protocol.ts";
import {
  exportSettingsToJsonText,
  getMeasurementControlSections,
  getMeasurementParamValue,
  getStageControlSections,
  getWorldControlSections,
  getWorldParamValue,
  loadSettingsFromJsonText,
  type NormalizedInsightsDocument,
  normalizeInsightsDocument,
  setAnalysisParamValue,
  setEnrollmentParamValue,
  setInterventionParamValue,
  setMeasurementParamValue,
  setWorldParamValue,
} from "./state.ts";
import {
  renderLifeTrajectorySvg,
  renderPipelineSummarySvg,
  renderRealityChecksChartSvg,
} from "./svg.ts";

type RequestWithoutId =
  | { readonly type: "runWorld"; readonly settings: SettingsDocument }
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
    }
  | {
      readonly type: "exportCsv";
      readonly settings: SettingsDocument;
      readonly selectionPreset?: SelectionPresetId;
    }
  | { readonly type: "getEquations"; readonly world: SettingsDocument["world"] };

interface PendingRequest {
  readonly resolve: (res: WorkerResponse) => void;
  readonly reject: (err: Error) => void;
}

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required DOM element #${id}`);
  }
  return el as T;
}

function clearElement(el: Element): void {
  while (el.firstChild) {
    el.removeChild(el.firstChild);
  }
}

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function mountSvg(host: HTMLElement, svgMarkup: string): void {
  clearElement(host);
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgMarkup, "image/svg+xml");
  const svgRoot = doc.documentElement;
  if (svgRoot && svgRoot.tagName.toLowerCase() === "svg") {
    host.appendChild(document.importNode(svgRoot, true));
    return;
  }
  host.appendChild(createEl("p", "placeholder-note", "Unable to render SVG chart."));
}

function fmtOpt(value: number | null | undefined, digits = 3, suffix = ""): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "N/A";
  return `${value.toFixed(digits)}${suffix}`;
}

function renderKpiCards(
  host: HTMLElement,
  cards: readonly { readonly label: string; readonly value: string }[],
): void {
  clearElement(host);
  for (const item of cards) {
    const card = createEl("div", "kpi-card");
    card.appendChild(createEl("div", "kpi-label", item.label));
    card.appendChild(createEl("div", "kpi-value", item.value));
    host.appendChild(card);
  }
}

class BcasWebApp {
  private settings: SettingsDocument = createDefaultSettings();
  private selectionPreset: SelectionPresetId = "random";
  private selectedMeasurePheno: PhenotypeId = "mem";
  private pipelineChartView: "analysis" | "followup" | "intervention" = "analysis";
  private latestPipeline: RunPipelinePayload | null = null;
  private csvObjectUrls: string[] = [];

  private worker: Worker | null = null;
  private workerReadyPromise: Promise<void>;
  private resolveWorkerReady: (() => void) | null = null;
  private nextReqId = 1;
  private activeCount = 0;
  private readonly pending = new Map<number, PendingRequest>();
  private equationTimer: number | null = null;

  private readonly tabButtons: HTMLButtonElement[];
  private readonly tabPanels: HTMLElement[];

  constructor() {
    this.tabButtons = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="tablist"] > [role="tab"]'),
    );
    this.tabPanels = Array.from(
      document.querySelectorAll<HTMLElement>('.panels-stack > [role="tabpanel"]'),
    );

    this.workerReadyPromise = new Promise<void>((resolve) => {
      this.resolveWorkerReady = resolve;
    });

    this.bindTabs();
    this.bindTopActions();
    this.bindControlsToolbar();
    this.renderAllControls();
  }

  async init(): Promise<void> {
    this.initWorker();
    await Promise.all([this.loadBaselineFromDist(), this.loadInsightsFromDist()]);
    this.renderAllControls();
    await this.workerReadyPromise;
    await this.refreshEquations();
    await this.runWorldAction();
    await this.runPipelineAction();
  }

  private initWorker(): void {
    const worker = new Worker("./worker.js", { type: "module" });
    worker.addEventListener("message", (event: MessageEvent<WorkerResponse>) => {
      const msg = event.data;
      if (msg.type === "ready") {
        this.resolveWorkerReady?.();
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
    if (this.activeCount > 0) {
      progress.hidden = false;
    } else {
      progress.hidden = true;
    }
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

    // Sync tab state when browser find-in-page reveals a hidden="until-found" panel
    for (const panel of this.tabPanels) {
      panel.addEventListener("beforematch", () => {
        const tabId = panel.getAttribute("aria-labelledby");
        if (!tabId) return;
        const tab = this.tabButtons.find((btn) => btn.id === tabId);
        if (tab) this.selectTab(tab, false);
      });
    }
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

    selected.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (moveFocus) {
      selected.focus();
    }
  }

  private bindTopActions(): void {
    byId<HTMLButtonElement>("btn-run-world").addEventListener("click", () => {
      void this.runWorldAction();
    });
    byId<HTMLButtonElement>("btn-run-pipeline").addEventListener("click", () => {
      void this.runPipelineAction();
    });
    byId<HTMLButtonElement>("btn-pipeline-run-inline").addEventListener("click", () => {
      void this.runPipelineAction();
    });
    byId<HTMLButtonElement>("btn-export-csv").addEventListener("click", () => {
      void this.exportCsvAction();
    });
    byId<HTMLButtonElement>("btn-pipeline-export-inline").addEventListener("click", () => {
      void this.exportCsvAction();
    });
    byId<HTMLButtonElement>("btn-save-json").addEventListener("click", () => {
      this.saveJsonAction();
    });
    byId<HTMLButtonElement>("btn-reset-baseline").addEventListener("click", () => {
      void this.resetBaselineAction();
    });
    byId<HTMLInputElement>("input-load-json").addEventListener("change", (ev) => {
      void this.handleJsonUpload(ev);
    });
    byId<HTMLButtonElement>("btn-inspect-life").addEventListener("click", () => {
      const idVal = Number(byId<HTMLInputElement>("life-person-id").value);
      void this.evaluateLifeAction(idVal);
    });
    byId<HTMLSelectElement>("life-sample-select").addEventListener("change", (ev) => {
      const sel = ev.currentTarget as HTMLSelectElement;
      const idVal = Number(sel.value);
      if (Number.isInteger(idVal) && idVal >= 0) {
        byId<HTMLInputElement>("life-person-id").value = String(idVal);
        void this.evaluateLifeAction(idVal);
      }
    });
    byId<HTMLSelectElement>("pipeline-chart-view").addEventListener("change", (ev) => {
      const val = (ev.currentTarget as HTMLSelectElement).value;
      if (val === "analysis" || val === "followup" || val === "intervention") {
        this.pipelineChartView = val;
        if (this.latestPipeline) {
          this.renderPipelineResults(this.latestPipeline);
        }
      }
    });
  }

  private bindControlsToolbar(): void {
    byId<HTMLInputElement>("param-filter").addEventListener("input", () => {
      this.renderWorldControls();
    });

    const phenoSelect = byId<HTMLSelectElement>("meas-phenotype-select");
    clearElement(phenoSelect);
    for (const spec of MEASUREMENT_PHENOTYPE_SPECS) {
      const opt = createEl("option", undefined, `${spec.label} (${spec.key})`);
      opt.value = spec.key;
      if (spec.key === this.selectedMeasurePheno) opt.selected = true;
      phenoSelect.appendChild(opt);
    }
    phenoSelect.addEventListener("change", () => {
      this.selectedMeasurePheno = phenoSelect.value as PhenotypeId;
      this.renderMeasurementControls();
    });
  }

  private async loadBaselineFromDist(): Promise<void> {
    try {
      const resp = await fetch("../configs/v104-baseline.json");
      if (!resp.ok) return;
      const text = await resp.text();
      const parsed = loadSettingsFromJsonText(text);
      if (parsed.validation.valid) {
        this.settings = parsed.settings;
        this.selectionPreset = parsed.settings.select.strat;
      }
    } catch {
      this.settings = createDefaultSettings();
    }
  }

  private async loadInsightsFromDist(): Promise<void> {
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

  private renderInsights(doc: NormalizedInsightsDocument): void {
    byId<HTMLElement>("insights-description").textContent =
      `${doc.description} (Source: ${doc.sourceVersion}, ${doc.sourceDate})`;
    const root = byId<HTMLElement>("insights-root");
    clearElement(root);

    for (const entry of doc.entries) {
      const card = createEl("article", "insight-card");
      const heading = createEl("h3");
      heading.appendChild(document.createTextNode(entry.title));
      if (entry.capturedDate) {
        heading.appendChild(createEl("span", "insight-date", ` [${entry.capturedDate}]`));
      }
      card.appendChild(heading);

      for (const para of entry.paragraphs) {
        const p = createEl("p", undefined, para.text);
        card.appendChild(p);
      }
      root.appendChild(card);
    }
  }

  private renderAllControls(): void {
    this.renderWorldControls();
    this.renderMeasurementControls();
    this.renderStageControls();
  }

  private buildControlNode(
    idPrefix: string,
    def: ParamDef,
    currentVal: number | boolean | string,
    onChange: (nextVal: number | boolean | string) => void,
  ): HTMLElement {
    const inputId = `${idPrefix}-${def.key.replaceAll(".", "-")}`;
    const hintId = `${inputId}-hint`;

    if (def.type === "boolean") {
      const wrap = createEl("div", "control-item control-item-toggle");
      const input = createEl("input");
      input.type = "checkbox";
      input.id = inputId;
      input.checked = Boolean(currentVal);
      input.setAttribute("aria-describedby", hintId);
      input.addEventListener("change", () => {
        onChange(input.checked);
      });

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
      wrap.append(input, textWrap);
      return wrap;
    }

    const wrap = createEl("div", "control-item");
    const labelText = def.unit ? `${def.label} (${def.unit})` : def.label;
    const label = createEl("label", undefined, labelText);
    label.htmlFor = inputId;
    wrap.appendChild(label);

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
        if (typeof def.default === "number") {
          onChange(Number(select.value));
        } else {
          onChange(select.value);
        }
      });
      wrap.appendChild(select);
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
        }
      });
      wrap.appendChild(input);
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
    const sections = getWorldControlSections();

    for (const sec of sections) {
      const card = createEl("section", "section-card");
      card.appendChild(createEl("h3", undefined, sec.title));
      card.appendChild(createEl("p", "hint", sec.description));

      let anyVisibleInSection = false;
      for (const grp of sec.groups) {
        const matchingParams = filterText
          ? grp.params.filter((d) => {
              const hay = `${d.key} ${d.label} ${d.description} ${d.citation ?? ""}`.toLowerCase();
              return hay.includes(filterText);
            })
          : grp.params;

        if (matchingParams.length === 0) continue;
        anyVisibleInSection = true;

        const details = createEl("details", "group-details");
        if (filterText || grp.id === "pop" || grp.id === "ad") {
          details.open = true;
        }
        const summary = createEl("summary");
        summary.appendChild(createEl("span", undefined, grp.label));
        summary.appendChild(createEl("span", "control-hint", `${matchingParams.length} params`));
        details.appendChild(summary);

        const grid = createEl("div", "control-grid");
        for (const def of matchingParams) {
          const key = def.key as keyof WorldParams;
          const val = getWorldParamValue(this.settings.world.p, key);
          const node = this.buildControlNode("world", def, val, (nextVal) => {
            setWorldParamValue(this.settings, key, nextVal as number | boolean);
            // Refresh controls when ad/adx toggle mutually switches
            if (key === "ad" || key === "adx") {
              this.renderWorldControls();
            }
            this.scheduleEquationRefresh();
          });
          grid.appendChild(node);
        }
        details.appendChild(grid);
        card.appendChild(details);
      }

      if (anyVisibleInSection) {
        root.appendChild(card);
      }
    }
  }

  private renderMeasurementControls(): void {
    const sections = getMeasurementControlSections();
    const measRoot = byId<HTMLElement>("measurement-controls-root");
    clearElement(measRoot);

    const phenoDefs = sections.byPhenotype.get(this.selectedMeasurePheno) ?? [];
    for (const def of phenoDefs) {
      const val = getMeasurementParamValue(this.settings, def.key) ?? def.default;
      measRoot.appendChild(
        this.buildControlNode("meas", def, val, (nextVal) => {
          setMeasurementParamValue(this.settings, def.key, Number(nextVal));
        }),
      );
    }

    const dropRoot = byId<HTMLElement>("dropout-controls-root");
    clearElement(dropRoot);
    for (const def of sections.dropout) {
      const val = getMeasurementParamValue(this.settings, def.key) ?? def.default;
      dropRoot.appendChild(
        this.buildControlNode("drop", def, val, (nextVal) => {
          setMeasurementParamValue(
            this.settings,
            def.key,
            typeof nextVal === "boolean" ? nextVal : Number(nextVal),
          );
        }),
      );
    }
  }

  private renderStageControls(): void {
    const root = byId<HTMLElement>("stage-controls-root");
    clearElement(root);

    for (const sec of getStageControlSections()) {
      const card = createEl("section", "card");
      card.appendChild(createEl("h3", undefined, sec.title));
      const grid = createEl("div", "control-grid");

      for (const def of sec.params) {
        let currentVal: number | boolean | string = def.default;
        if (sec.stageId === "enrollment") {
          currentVal = this.settings.enroll[def.key as keyof EnrollmentConfig];
        } else if (sec.stageId === "selection") {
          if (def.key === "strat") currentVal = this.selectionPreset;
          else if (def.key === "seed") currentVal = this.settings.select.seed;
          else if (def.key === "meas") currentVal = this.settings.select.meas;
        } else if (sec.stageId === "analysis" || sec.stageId === "followup") {
          const val = this.settings.analysis[def.key as keyof AnalysisConfig];
          if (typeof val === "number" || typeof val === "boolean" || typeof val === "string") {
            currentVal = val;
          }
        } else if (sec.stageId === "intervention") {
          currentVal = this.settings.interv[def.key as keyof InterventionConfig];
        }

        const node = this.buildControlNode(`stage-${sec.stageId}`, def, currentVal, (nextVal) => {
          if (sec.stageId === "enrollment") {
            setEnrollmentParamValue(
              this.settings.enroll,
              def.key as keyof EnrollmentConfig,
              nextVal as string | number,
            );
          } else if (sec.stageId === "selection") {
            if (def.key === "strat") {
              this.selectionPreset = String(nextVal) as SelectionPresetId;
            } else if (def.key === "seed") {
              this.settings.select.seed = Number(nextVal);
            } else if (def.key === "meas") {
              this.settings.select.meas = Boolean(nextVal);
            }
          } else if (sec.stageId === "analysis" || sec.stageId === "followup") {
            setAnalysisParamValue(this.settings.analysis, def.key as keyof AnalysisConfig, nextVal);
          } else if (sec.stageId === "intervention") {
            setInterventionParamValue(
              this.settings.interv,
              def.key as keyof InterventionConfig,
              nextVal,
            );
          }
        });
        grid.appendChild(node);
      }

      card.appendChild(grid);
      root.appendChild(card);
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
      this.renderEquations(res.data);
      this.setError(null);
    } catch (err: unknown) {
      this.setError(err instanceof Error ? err.message : String(err));
    }
  }

  private async runWorldAction(): Promise<void> {
    try {
      this.setError(null);
      this.setStatus(
        `Simulating N=${this.settings.world.p.N.toLocaleString("en-US")} lives in Web Worker…`,
      );
      const res = await this.callWorker({
        type: "runWorld",
        settings: this.settings,
      });
      this.renderWorldResults(res.data);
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
      this.setStatus("World simulation failed.");
    }
  }

  private async evaluateLifeAction(personId: number): Promise<void> {
    try {
      this.setError(null);
      const res = await this.callWorker({
        type: "evaluateLife",
        personId,
      });
      this.renderLifeResults(res.data);
      this.setStatus(`Evaluated trajectory for person #${personId}.`, true);
    } catch (err: unknown) {
      this.setError(err instanceof Error ? err.message : String(err));
    }
  }

  private async runPipelineAction(): Promise<void> {
    try {
      this.setError(null);
      this.setStatus(`Running Study Pipeline (${this.selectionPreset})…`);
      const res = await this.callWorker({
        type: "runPipeline",
        settings: this.settings,
        selectionPreset: this.selectionPreset,
      });
      this.latestPipeline = res.data;
      this.renderPipelineResults(res.data);
      this.setStatus(
        `Study pipeline complete (${res.data.elapsedMs.toFixed(1)} ms) • Selected ${res.data.selection.selectedCount}/${res.data.selection.eligibleCount}`,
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
      const pipelineTab = this.tabButtons.find((btn) => btn.id === "tab-pipeline");
      if (pipelineTab) {
        this.selectTab(pipelineTab, false);
      }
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
    await this.loadBaselineFromDist();
    this.renderAllControls();
    await this.refreshEquations();
    await this.runWorldAction();
    await this.runPipelineAction();
    this.setStatus("Reset settings to locked v104 baseline.", true);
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

  private renderRealityChecks(scorecard: RealityCheckScorecard): void {
    const warnCount = scorecard.checks.filter((c) => c.status === "warn").length;
    const failCount = scorecard.checks.filter((c) => c.status === "fail").length;

    renderKpiCards(byId("checks-summary-strip"), [
      { label: "Passing", value: `${scorecard.passCount} / ${scorecard.totalCount}` },
      { label: "Known Puzzles (Warn)", value: String(warnCount) },
      { label: "Unexpected Failures", value: String(failCount) },
      { label: "Evaluation Time", value: `${scorecard.elapsedMs.toFixed(0)} ms` },
    ]);

    mountSvg(byId("checks-svg-host"), renderRealityChecksChartSvg(scorecard));

    const table = byId<HTMLTableElement>("checks-table");
    table.style.setProperty("--label-2", '"Simulated"');
    table.style.setProperty("--label-3", '"Empirical Ref"');
    table.style.setProperty("--label-4", '"Target Band"');
    table.style.setProperty("--label-5", '"Sample N"');
    table.style.setProperty("--label-6", '"Status"');
    table.style.setProperty("--label-7", '"Cohort & Source"');

    const tbody = byId("checks-table-body");
    clearElement(tbody);
    for (let i = 0; i < scorecard.checks.length; i++) {
      const check = scorecard.checks[i];
      if (!check) continue;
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

  private renderLifeResults(life: EvaluateLifePayload): void {
    byId<HTMLInputElement>("life-person-id").value = String(life.personId);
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

    mountSvg(byId("life-svg-host"), renderLifeTrajectorySvg(life));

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
    const a = pipeline.analysis;
    const f = pipeline.followup;
    const iv = pipeline.intervention;

    renderKpiCards(byId("pipeline-kpi-grid"), [
      { label: "Enrolled Pool", value: pipeline.enrollment.enrolledCount.toLocaleString("en-US") },
      {
        label: `Selected (${pipeline.selection.preset})`,
        value: `${pipeline.selection.selectedCount} (${pipeline.selection.criterionBasis})`,
      },
      { label: `True Pop r (${a.xVar}→${a.yVar})`, value: fmtOpt(a.truePopulationR, 3) },
      {
        label: "True vs Measured Sample r",
        value: `${fmtOpt(a.trueSampleR, 3)} / ${fmtOpt(a.measuredSampleR, 3)}`,
      },
      {
        label: `Follow-up Slope (${f.outcome})`,
        value: `Meas ${fmtOpt(f.meanMeasuredSlope, 4)} / True ${fmtOpt(f.meanTrueAllAliveSlope, 4)}`,
      },
      {
        label: `Trial (${iv.kind}) Welch p`,
        value: iv.welchPValue !== null ? iv.welchPValue.toExponential(2) : "N/A",
      },
      {
        label: "Trial % Slowing / CF Δ",
        value: `${fmtOpt(iv.pctSlowingVsControl, 1, "%")} / ${fmtOpt(iv.counterfactualMeanDiffTrue, 4)}`,
      },
    ]);

    mountSvg(byId("pipeline-svg-host"), renderPipelineSummarySvg(pipeline, this.pipelineChartView));

    const table = byId<HTMLTableElement>("pipeline-table");
    table.style.setProperty("--label-2", '"N"');
    table.style.setProperty("--label-3", '"Pearson r"');
    table.style.setProperty("--label-4", '"p-value"');

    const tbody = byId("pipeline-table-body");
    clearElement(tbody);
    const appendRows = (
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
        tr.appendChild(th);
        tr.appendChild(createEl("td", undefined, String(item.n)));
        tr.appendChild(createEl("td", undefined, fmtOpt(item.r, 3)));
        tr.appendChild(
          createEl("td", undefined, item.pValue !== null ? item.pValue.toExponential(2) : "N/A"),
        );
        tbody.appendChild(tr);
      }
    };
    appendRows("True", a.byBiomarkerStatus.trueBasis);
    appendRows("Measured", a.byBiomarkerStatus.measuredBasis);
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
      const link = createEl("a", "btn btn-secondary", `Download ${file.name} (${file.rows} rows)`);
      link.href = url;
      link.download = file.name;
      bar.appendChild(link);
    }
  }

  private renderEquations(summary: WorldEquationsSummary): void {
    const root = byId<HTMLElement>("equations-root");
    clearElement(root);

    const makeCard = (
      title: string,
      lines: readonly string[],
      badgeText?: string,
      badgeActive?: boolean,
    ): void => {
      const card = createEl("article", "eq-card");
      const h = createEl("h3", undefined, title);
      if (badgeText !== undefined) {
        h.appendChild(
          createEl("span", badgeActive ? "badge badge-pass" : "badge badge-warn", badgeText),
        );
      }
      card.appendChild(h);
      const ul = createEl("ul", "eq-list");
      for (const line of lines) {
        ul.appendChild(createEl("li", undefined, line));
      }
      card.appendChild(ul);
      root.appendChild(card);
    };

    makeCard("Baseline & Demographics", summary.baseline);
    for (const chain of summary.chains) {
      makeCard(
        `Causal Chain: ${chain.label}`,
        chain.lines,
        chain.active ? "ACTIVE" : "INACTIVE",
        chain.active,
      );
    }
    makeCard("Clinical Staging & Diagnostic Rules", summary.clinical);
    makeCard("Mortality & Hazard Multipliers", summary.mortality);
  }
}

const app = new BcasWebApp();
void app.init();
