import { A_POS_CL, MEASUREMENT_PHENOTYPE_SPECS, type PhenotypeId, T_POS_SUVR } from "@bcas/core";
import { CB_DARK, CB_LIGHT } from "./palette.ts";
import { SPAGHETTI_FLAG_BITS, type WorldSpaghettiData } from "./protocol.ts";

export type SpaghettiHighlightId =
  | "none"
  | "super"
  | "maint"
  | "superMaint"
  | "superNoAd"
  | "apoeE4"
  | "amyEarly75"
  | "demBy80"
  | "vascBy60";

export interface SpaghettiHighlightOption {
  readonly id: SpaghettiHighlightId;
  readonly label: string;
  readonly flagBit: number;
  readonly superTint: boolean;
}

export const SPAGHETTI_HIGHLIGHT_OPTIONS: readonly SpaghettiHighlightOption[] = [
  { id: "none", label: "None", flagBit: 0, superTint: false },
  {
    id: "super",
    label: "SuperAgers (Harrison & Rogalski)",
    flagBit: SPAGHETTI_FLAG_BITS.SUPER_AGER,
    superTint: true,
  },
  {
    id: "maint",
    label: "Maintainers (Josefsson 70–85)",
    flagBit: SPAGHETTI_FLAG_BITS.MAINTAINER,
    superTint: false,
  },
  {
    id: "superMaint",
    label: "SuperAgers who maintained",
    flagBit: SPAGHETTI_FLAG_BITS.SUPER_MAINT,
    superTint: true,
  },
  {
    id: "superNoAd",
    label: "SuperAgers without AD pathology",
    flagBit: SPAGHETTI_FLAG_BITS.SUPER_NO_AD,
    superTint: true,
  },
  {
    id: "apoeE4",
    label: "APOE ε4 carriers",
    flagBit: SPAGHETTI_FLAG_BITS.APOE_E4,
    superTint: false,
  },
  {
    id: "amyEarly75",
    label: "Amyloid+ before age 75",
    flagBit: SPAGHETTI_FLAG_BITS.AMY_EARLY_75,
    superTint: false,
  },
  {
    id: "demBy80",
    label: "Dementia by age 80",
    flagBit: SPAGHETTI_FLAG_BITS.DEM_BY_80,
    superTint: false,
  },
  {
    id: "vascBy60",
    label: "Vascular risk by age 60",
    flagBit: SPAGHETTI_FLAG_BITS.VASC_BY_60,
    superTint: false,
  },
];

export const DEFAULT_SPAGHETTI_PHENOTYPES: readonly PhenotypeId[] = [
  "mem",
  "amy",
  "tau",
  "ptau",
  "hip",
  "cdr",
];

interface CanvasPhenoMeta {
  readonly label: string;
  readonly unit: string;
  readonly digits: number;
  readonly fixed?: readonly [number, number];
  readonly ticks?: readonly number[];
  readonly log?: boolean;
  readonly thr?: number;
}

const PHENO_META: Readonly<Record<PhenotypeId, CanvasPhenoMeta>> = {
  mem: { label: "Episodic memory", unit: "SD", digits: 2 },
  sem: { label: "Semantic memory", unit: "SD", digits: 2 },
  spd: { label: "Speed of processing", unit: "SD", digits: 2 },
  exe: { label: "Executive function", unit: "SD", digits: 2 },
  mot: { label: "Motivation", unit: "SD", digits: 2 },
  mmse: { label: "MMSE", unit: "points", digits: 0, fixed: [0, 30.5], ticks: [0, 10, 20, 30] },
  cdr: {
    label: "CDR Sum of Boxes",
    unit: "points",
    digits: 1,
    fixed: [-0.4, 18.4],
    ticks: [0, 6, 12, 18],
  },
  wba: { label: "Whole brain volume", unit: "mL", digits: 0 },
  tiv: { label: "Total intracranial volume", unit: "mL", digits: 0 },
  hip: { label: "Hippocampal volume", unit: "mL", digits: 2 },
  ctx: { label: "Cortical thickness", unit: "mm", digits: 2 },
  wmh: { label: "White matter hyperintensities", unit: "mL", digits: 1 },
  amy: { label: "Amyloid PET", unit: "Centiloid", digits: 0, thr: A_POS_CL },
  ptau: { label: "Plasma pTau217", unit: "pg/mL, log", digits: 2, log: true },
  tau: { label: "Tau PET", unit: "SUVR", digits: 2, thr: T_POS_SUVR },
};

interface CanvasTheme {
  readonly surface: string;
  readonly text: string;
  readonly muted: string;
  readonly border: string;
  readonly grid: string;
  readonly band: string;
  readonly spread: string;
  readonly accent: string;
  readonly context: string;
  readonly superColor: string;
  readonly dementia: string;
  readonly pinStroke: string;
  readonly meanHalo: string;
  readonly meanLine: string;
}

function readCanvasTheme(): CanvasTheme {
  const themeAttr = document.documentElement.getAttribute("data-theme");
  const isDark =
    themeAttr === "dark"
      ? true
      : themeAttr === "light"
        ? false
        : typeof window !== "undefined" &&
          typeof window.matchMedia === "function" &&
          window.matchMedia("(prefers-color-scheme: dark)").matches;
  const cs = getComputedStyle(document.documentElement);
  const prop = (name: string, fallback: string): string => {
    const v = cs.getPropertyValue(name).trim();
    return v || fallback;
  };
  const pal = isDark ? CB_DARK : CB_LIGHT;
  return {
    surface: prop("--surface", isDark ? "#111827" : "#ffffff"),
    text: prop("--text", isDark ? "#f1f5f9" : "#0f172a"),
    muted: prop("--muted", isDark ? "#94a3b8" : "#475569"),
    border: prop("--border", isDark ? "#334155" : "#cbd5e1"),
    grid: isDark ? "rgba(148, 163, 184, 0.16)" : "rgba(148, 163, 184, 0.28)",
    band: isDark ? "rgba(77, 212, 172, 0.11)" : "rgba(0, 135, 108, 0.10)",
    spread: isDark ? "rgba(86, 180, 233, 0.15)" : "rgba(0, 90, 181, 0.11)",
    accent: prop("--cb-blue", pal.blue),
    context: isDark ? "rgba(148, 163, 184, 0.52)" : "rgba(100, 116, 139, 0.48)",
    superColor: prop("--cb-teal", pal.teal),
    dementia: prop("--cb-vermilion", pal.vermilion),
    pinStroke: prop("--cb-purple", pal.purple),
    meanHalo: isDark ? "rgba(2, 6, 23, 0.96)" : "rgba(255, 255, 255, 0.96)",
    meanLine: isDark ? "#ffffff" : "#020617",
  };
}

function niceTicks(lo: number, hi: number, targetCount: number): number[] {
  const span = hi - lo;
  if (!(span > 0)) return [lo];
  const raw = span / targetCount;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const err = raw / mag;
  const mult = err >= 7 ? 10 : err >= 3 ? 5 : err >= 1.5 ? 2 : 1;
  const step = mult * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + 1e-9; v += step) {
    out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
  }
  return out;
}

function formatTickLabel(v: number, step: number): string {
  const digits = step >= 1 ? 0 : step >= 0.1 ? 1 : 2;
  const absText = Math.abs(v).toFixed(digits);
  return (v < 0 && Number(absText) !== 0 ? "−" : "") + absText;
}

function formatVal(v: number, digits: number): string {
  if (!Number.isFinite(v)) return "—";
  const absText = Math.abs(v).toFixed(digits);
  return (v < 0 && Number(absText) !== 0 ? "−" : "") + absText;
}

interface SlotGeometry {
  readonly xFn: (age: number) => number;
  readonly yFn: (val: number) => number;
  readonly invX: (px: number) => number;
  readonly pIdx: number;
  readonly m: { readonly l: number; readonly r: number; readonly t: number; readonly b: number };
  readonly W: number;
  readonly H: number;
}

interface PlotSlot {
  readonly index: number;
  readonly card: HTMLElement;
  readonly select: HTMLSelectElement;
  readonly unitEl: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly baseCanvas: HTMLCanvasElement;
  readonly tipEl: HTMLElement;
  pheno: PhenotypeId;
  geom: SlotGeometry | null;
  lastAge: number;
}

export interface WorldSpaghettiGridCallbacks {
  readonly onOpenLifeInDetail?: (personId: number, age: number) => void;
}

/**
 * 6-panel synchronized Canvas trajectory visualizer matching Buckner Lab v104:
 * - Offscreen static base canvas per plot + fast 60fps overlay for cross-plot hover & pinning.
 * - Pre-dementia context/highlighted trajectories transitioning to dementia crimson.
 */
export class WorldSpaghettiGridController {
  private readonly host: HTMLElement;
  private readonly callbacks: WorldSpaghettiGridCallbacks;
  private data: WorldSpaghettiData | null = null;
  private slotPhenos: PhenotypeId[] = [...DEFAULT_SPAGHETTI_PHENOTYPES];
  private ageLo = 40;
  private ageHi = 100;
  private highlightId: SpaghettiHighlightId = "none";
  private showStudyDots = true;

  private hoverSampleIdx: number | null = null;
  private pinSampleIdx: number | null = null;
  private pinAge: number | null = null;
  private overlayRaf = 0;

  private readonly slots: PlotSlot[] = [];
  private pinBannerEl: HTMLElement | null = null;
  private pinTextEl: HTMLElement | null = null;
  private readonly resizeObserver: ResizeObserver | null = null;

  constructor(host: HTMLElement, callbacks: WorldSpaghettiGridCallbacks = {}) {
    this.host = host;
    this.callbacks = callbacks;
    this.buildDom();

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.data) this.drawAllPlots();
      });
      this.resizeObserver.observe(this.host);
    }

    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      mq.addEventListener("change", () => {
        if (this.data) this.drawAllPlots();
      });
    }
  }

  setData(data: WorldSpaghettiData): void {
    this.data = data;
    this.hoverSampleIdx = null;
    this.pinSampleIdx = null;
    this.pinAge = null;
    this.syncPinBanner();
    this.drawAllPlots();
  }

  setAgeRange(ageLo: number, ageHi: number): void {
    this.ageLo = ageLo;
    this.ageHi = ageHi;
    this.drawAllPlots();
  }

  setHighlight(highlightId: SpaghettiHighlightId): void {
    this.highlightId = highlightId;
    this.drawAllPlots();
  }

  setShowStudyDots(show: boolean): void {
    this.showStudyDots = show;
    this.drawAllPlots();
  }

  refreshTheme(): void {
    if (this.data) {
      this.drawAllPlots();
    }
  }

  destroy(): void {
    this.resizeObserver?.disconnect();
    if (this.overlayRaf) {
      cancelAnimationFrame(this.overlayRaf);
      this.overlayRaf = 0;
    }
  }

  private buildDom(): void {
    this.host.replaceChildren();
    this.slots.length = 0;

    // Pinned life inspection bar
    const pinBar = document.createElement("div");
    pinBar.className = "spag-pin-bar";
    pinBar.hidden = true;
    const pinText = document.createElement("span");
    pinText.className = "spag-pin-text";
    const pinActions = document.createElement("div");
    pinActions.className = "btn-group";
    const openBtn = document.createElement("button");
    openBtn.type = "button";
    openBtn.className = "btn btn-secondary btn-compact";
    openBtn.textContent = "Open in Life in Detail →";
    openBtn.addEventListener("click", () => {
      if (!this.data || this.pinSampleIdx === null) return;
      const pid = this.data.samplePersonIds[this.pinSampleIdx] ?? 0;
      const age = this.pinAge ?? 70;
      this.callbacks.onOpenLifeInDetail?.(pid, age);
    });
    const clearBtn = document.createElement("button");
    clearBtn.type = "button";
    clearBtn.className = "btn btn-compact";
    clearBtn.textContent = "Clear pin";
    clearBtn.addEventListener("click", () => {
      this.pinSampleIdx = null;
      this.pinAge = null;
      this.syncPinBanner();
      this.scheduleOverlay();
    });
    pinActions.append(openBtn, clearBtn);
    pinBar.append(pinText, pinActions);
    this.host.appendChild(pinBar);
    this.pinBannerEl = pinBar;
    this.pinTextEl = pinText;

    const grid = document.createElement("div");
    grid.className = "spag-grid";

    for (let si = 0; si < 6; si++) {
      const pheno = this.slotPhenos[si] ?? "mem";
      const card = document.createElement("article");
      card.className = "spag-card";

      const head = document.createElement("div");
      head.className = "spag-card-head";
      const select = document.createElement("select");
      select.className = "spag-pheno-sel";
      select.setAttribute("aria-label", `Phenotype for World plot ${si + 1}`);
      for (const spec of MEASUREMENT_PHENOTYPE_SPECS) {
        const opt = document.createElement("option");
        opt.value = spec.key;
        opt.textContent = PHENO_META[spec.key].label;
        if (spec.key === pheno) opt.selected = true;
        select.appendChild(opt);
      }
      const unitEl = document.createElement("span");
      unitEl.className = "spag-unit";
      unitEl.textContent = PHENO_META[pheno].unit;
      head.append(select, unitEl);

      const canvasWrap = document.createElement("div");
      canvasWrap.className = "spag-canvas-wrap";
      const canvas = document.createElement("canvas");
      canvas.className = "spag-canvas";
      canvas.setAttribute("role", "img");
      const tipEl = document.createElement("div");
      tipEl.className = "spag-tip";
      tipEl.hidden = true;
      canvasWrap.append(canvas, tipEl);
      card.append(head, canvasWrap);
      grid.appendChild(card);

      const slot: PlotSlot = {
        index: si,
        card,
        select,
        unitEl,
        canvas,
        baseCanvas: document.createElement("canvas"),
        tipEl,
        pheno,
        geom: null,
        lastAge: 70,
      };

      select.addEventListener("change", () => {
        const nextPheno = select.value as PhenotypeId;
        this.slotPhenos[si] = nextPheno;
        slot.pheno = nextPheno;
        this.drawPlot(slot);
      });

      canvas.addEventListener("pointermove", (ev) => {
        this.onPointerMove(slot, ev);
      });
      canvas.addEventListener("pointerleave", () => {
        slot.tipEl.hidden = true;
        if (this.hoverSampleIdx !== null) {
          this.hoverSampleIdx = null;
          this.scheduleOverlay();
        }
      });
      canvas.addEventListener("click", () => {
        if (this.hoverSampleIdx !== null) {
          this.pinSampleIdx = this.hoverSampleIdx;
          this.pinAge = Math.round(slot.lastAge);
        } else {
          this.pinSampleIdx = null;
          this.pinAge = null;
        }
        this.syncPinBanner();
        this.scheduleOverlay();
      });

      this.slots.push(slot);
    }

    this.host.appendChild(grid);
  }

  private syncPinBanner(): void {
    if (!this.pinBannerEl || !this.pinTextEl) return;
    if (!this.data || this.pinSampleIdx === null) {
      this.pinBannerEl.hidden = true;
      return;
    }
    const idx = this.pinSampleIdx;
    const pid = this.data.samplePersonIds[idx] ?? 0;
    const demAge = this.data.sampleDementiaAge[idx] ?? 999;
    const deathAge = this.data.sampleDeathAge[idx] ?? 999;
    const flags = this.data.sampleFlags[idx] ?? 0;
    const tags: string[] = [];
    if ((flags & SPAGHETTI_FLAG_BITS.SUPER_AGER) !== 0) tags.push("SuperAger");
    if ((flags & SPAGHETTI_FLAG_BITS.MAINTAINER) !== 0) tags.push("Maintainer");
    if ((flags & SPAGHETTI_FLAG_BITS.APOE_E4) !== 0) tags.push("ε4+");
    if (demAge < 200) tags.push(`Dementia ${demAge.toFixed(0)}y`);
    if (deathAge < 200) tags.push(`Death ${deathAge.toFixed(0)}y`);

    this.pinTextEl.textContent = `Pinned Life #${pid.toLocaleString("en-US")}${
      this.pinAge !== null ? ` @ age ${this.pinAge}` : ""
    }${tags.length > 0 ? ` — ${tags.join(" · ")}` : ""}`;
    this.pinBannerEl.hidden = false;
  }

  drawAllPlots(): void {
    for (const slot of this.slots) {
      this.drawPlot(slot);
    }
  }

  private computeYDomain(
    data: WorldSpaghettiData,
    pheno: PhenotypeId,
    meta: CanvasPhenoMeta,
    x0: number,
    x1: number,
  ): readonly [number, number] {
    if (meta.fixed) return meta.fixed;
    const q = data.quantiles[pheno];
    let lo = Number.POSITIVE_INFINITY;
    let hi = Number.NEGATIVE_INFINITY;
    for (let ai = 0; ai < data.nAges; ai++) {
      const age = data.ageMin + ai;
      const aliveN = data.aliveCount[ai] ?? 0;
      if (aliveN < 15 || age > 104 || age < x0 || age > x1) continue;
      const v0 = q.q02[ai] ?? Number.NaN;
      const v1 = q.q98[ai] ?? Number.NaN;
      if (Number.isFinite(v0) && v0 < lo) lo = v0;
      if (Number.isFinite(v1) && v1 > hi) hi = v1;
    }
    if (!(hi > lo)) {
      for (let ai = 0; ai < data.nAges; ai++) {
        const v0 = q.q10[ai] ?? Number.NaN;
        const v1 = q.q90[ai] ?? Number.NaN;
        if (Number.isFinite(v0) && v0 < lo) lo = v0;
        if (Number.isFinite(v1) && v1 > hi) hi = v1;
      }
    }
    if (!(hi > lo)) {
      lo = 0;
      hi = 1;
    }
    if (meta.log) {
      const l0 = Math.log10(Math.max(0.05, lo));
      const l1 = Math.log10(Math.max(l0 + 0.5, hi));
      return [l0 - 0.08, l1 + 0.08];
    }
    if (meta.thr !== undefined) {
      lo = Math.min(lo, meta.thr);
      hi = Math.max(hi, meta.thr);
    }
    const pad = (hi - lo) * 0.07;
    return [lo - pad, hi + pad];
  }

  private drawPlot(slot: PlotSlot): void {
    const data = this.data;
    if (!data) return;

    const meta = PHENO_META[slot.pheno];
    const pIdx = data.phenotypes.indexOf(slot.pheno);
    if (pIdx < 0) return;

    slot.unitEl.textContent = meta.unit;
    slot.canvas.setAttribute(
      "aria-label",
      `${meta.label} trajectories from age ${this.ageLo} to ${this.ageHi} across ${data.sampleCount} sampled lives with population mean and 10th–90th percentile band`,
    );

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = slot.canvas.getBoundingClientRect();
    const W = Math.max(220, Math.round(rect.width || 320));
    const H = Math.max(160, Math.round(rect.height || 205));
    if (slot.canvas.width !== Math.round(W * dpr) || slot.canvas.height !== Math.round(H * dpr)) {
      slot.canvas.width = Math.round(W * dpr);
      slot.canvas.height = Math.round(H * dpr);
    }
    slot.baseCanvas.width = slot.canvas.width;
    slot.baseCanvas.height = slot.canvas.height;

    const ctx = slot.baseCanvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const theme = readCanvasTheme();
    const m = { l: 40, r: 8, t: 8, b: 22 };
    const x0 = this.ageLo;
    const x1 = Math.min(
      data.ageMax + 1,
      this.ageHi + Math.max(1, Math.round((this.ageHi - this.ageLo) / 12)),
    );
    const [d0, d1] = this.computeYDomain(data, slot.pheno, meta, x0, x1);
    const pw = Math.max(40, W - m.l - m.r);
    const ph = Math.max(40, H - m.t - m.b);
    const fy = meta.log ? (v: number) => Math.log10(Math.max(1e-3, v)) : (v: number) => v;
    const xFn = (age: number) => m.l + ((age - x0) / (x1 - x0)) * pw;
    const yFn = (val: number) => m.t + (1 - (fy(val) - d0) / (d1 - d0)) * ph;

    slot.geom = {
      xFn,
      yFn,
      invX: (px: number) => x0 + ((px - m.l) / pw) * (x1 - x0),
      pIdx,
      m,
      W,
      H,
    };

    // Study age benchmark window (80–89; used for reality checks & SD-at-85 normalization)
    const s0 = Math.max(80, x0);
    const s1 = Math.min(90, x1);
    if (s1 > s0) {
      const bx0 = xFn(s0);
      const bw = xFn(s1) - bx0;
      ctx.fillStyle = theme.band;
      ctx.fillRect(bx0, m.t, bw, ph);
      if (bw >= 30) {
        ctx.save();
        ctx.font = "600 9px system-ui, -apple-system, sans-serif";
        ctx.fillStyle = theme.muted;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillText("80–89 ref", bx0 + bw * 0.5, m.t + 3);
        ctx.restore();
      }
    }

    // Y gridlines & ticks
    ctx.font = "10.5px system-ui, -apple-system, sans-serif";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 1;
    let yt: number[];
    let step = 1;
    if (meta.ticks) {
      yt = [...meta.ticks];
    } else if (meta.log) {
      const seq = d1 - d0 > 1.6 ? [1, 3] : [1, 2, 5];
      yt = [];
      for (let e = Math.floor(d0) - 1; e <= Math.ceil(d1); e++) {
        for (const mult of seq) {
          const val = mult * 10 ** e;
          const lv = Math.log10(val);
          if (lv >= d0 && lv <= d1) {
            yt.push(Number(val.toPrecision(3)));
          }
        }
      }
    } else {
      yt = niceTicks(d0, d1, 4);
      step = yt.length > 1 ? (yt[1] ?? 1) - (yt[0] ?? 0) : 1;
    }

    for (const tickVal of yt) {
      const py = Math.round(yFn(tickVal)) + 0.5;
      if (py < m.t - 2 || py > m.t + ph + 2) continue;
      ctx.strokeStyle = theme.grid;
      ctx.beginPath();
      ctx.moveTo(m.l, py);
      ctx.lineTo(W - m.r, py);
      ctx.stroke();
      ctx.fillStyle = theme.muted;
      ctx.textAlign = "right";
      ctx.fillText(meta.log ? String(tickVal) : formatTickLabel(tickVal, step), m.l - 6, py);
    }

    // X ticks
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    const span = this.ageHi - this.ageLo;
    const xStep = span >= 45 ? 10 : span >= 18 ? 5 : 2;
    for (let age = Math.ceil(this.ageLo / xStep) * xStep; age <= this.ageHi; age += xStep) {
      const px = Math.round(xFn(age)) + 0.5;
      ctx.strokeStyle = theme.grid;
      ctx.beginPath();
      ctx.moveTo(px, m.t + ph);
      ctx.lineTo(px, m.t + ph + 4);
      ctx.stroke();
      ctx.fillStyle = theme.muted;
      ctx.fillText(String(age), px, H - 6);
    }

    ctx.strokeStyle = theme.border;
    ctx.beginPath();
    ctx.moveTo(m.l, Math.round(m.t + ph) + 0.5);
    ctx.lineTo(W - m.r, Math.round(m.t + ph) + 0.5);
    ctx.stroke();

    // Clip to plot box
    ctx.save();
    ctx.beginPath();
    ctx.rect(m.l, m.t, pw, ph);
    ctx.clip();

    // Clinical positivity dashed line
    if (meta.thr !== undefined) {
      const py = yFn(meta.thr);
      ctx.strokeStyle = theme.muted;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(m.l, py);
      ctx.lineTo(W - m.r, py);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 10th–90th percentile shaded ribbon
    const q = data.quantiles[slot.pheno];
    const okAge = (ai: number): boolean => {
      const age = data.ageMin + ai;
      return (
        (data.aliveCount[ai] ?? 0) >= 5 &&
        age <= 104 &&
        age >= x0 - 1 &&
        age <= x1 + 1 &&
        Number.isFinite(q.q10[ai] ?? Number.NaN) &&
        Number.isFinite(q.q90[ai] ?? Number.NaN)
      );
    };
    const q10Back: [number, number][] = [];
    ctx.fillStyle = theme.spread;
    ctx.beginPath();
    let bandStarted = false;
    for (let ai = 0; ai < data.nAges; ai++) {
      if (!okAge(ai)) continue;
      const px = xFn(data.ageMin + ai);
      const yTop = yFn(q.q90[ai] ?? 0);
      if (!bandStarted) {
        ctx.moveTo(px, yTop);
        bandStarted = true;
      } else {
        ctx.lineTo(px, yTop);
      }
      q10Back.push([px, yFn(q.q10[ai] ?? 0)]);
    }
    for (let i = q10Back.length - 1; i >= 0; i--) {
      const pt = q10Back[i];
      if (pt) ctx.lineTo(pt[0], pt[1]);
    }
    if (bandStarted) {
      ctx.closePath();
      ctx.fill();
    }

    // Sampled trajectories
    const hlSpec =
      SPAGHETTI_HIGHLIGHT_OPTIONS.find((h) => h.id === this.highlightId) ??
      SPAGHETTI_HIGHLIGHT_OPTIONS[0];
    const hlBit = hlSpec?.flagBit ?? 0;
    const hlColor = hlSpec?.superTint ? theme.superColor : theme.accent;
    const dense = data.sampleCount > 800;
    const blockStride = data.phenotypes.length * data.nAges;
    const phenoOffset = pIdx * data.nAges;
    const aiMin = Math.max(0, Math.floor(x0) - data.ageMin - 1);
    const aiMax = Math.min(data.nAges - 1, Math.ceil(x1) - data.ageMin + 1);

    const drawSampleSegment = (sIdx: number, fromAi: number, toAi: number): void => {
      const start = Math.max(aiMin, fromAi);
      const end = Math.min(aiMax, toAi);
      if (end <= start) return;
      const baseOff = sIdx * blockStride + phenoOffset;
      ctx.beginPath();
      let open = false;
      for (let ai = start; ai <= end; ai++) {
        const val = data.values[baseOff + ai] ?? Number.NaN;
        if (!Number.isFinite(val)) break;
        const px = xFn(data.ageMin + ai);
        const py = yFn(val);
        if (!open) {
          ctx.moveTo(px, py);
          open = true;
        } else {
          ctx.lineTo(px, py);
        }
      }
      if (open) ctx.stroke();
    };

    const getDemSplitAi = (sIdx: number): number => {
      const demAge = data.sampleDementiaAge[sIdx] ?? 999;
      if (demAge >= 200) return data.nAges - 1;
      return Math.max(0, Math.min(data.nAges - 1, Math.round(demAge) - data.ageMin));
    };

    ctx.lineJoin = "round";

    // Pass 1: Background un-highlighted pre-dementia lines
    ctx.strokeStyle = theme.context;
    ctx.lineWidth = 1;
    ctx.globalAlpha = dense ? 0.22 : 0.4;
    for (let s = 0; s < data.sampleCount; s++) {
      const isHl = hlBit !== 0 && ((data.sampleFlags[s] ?? 0) & hlBit) !== 0;
      if (!isHl) drawSampleSegment(s, 0, getDemSplitAi(s));
    }

    // Pass 2: Highlighted cohort lines
    if (hlBit !== 0) {
      ctx.strokeStyle = hlColor;
      ctx.lineWidth = 1.4;
      ctx.globalAlpha = dense ? 0.58 : 0.82;
      for (let s = 0; s < data.sampleCount; s++) {
        if (((data.sampleFlags[s] ?? 0) & hlBit) !== 0) {
          drawSampleSegment(s, 0, getDemSplitAi(s));
        }
      }
    }

    // Pass 3: Dementia post-onset crimson segments
    ctx.strokeStyle = theme.dementia;
    ctx.lineWidth = 1.25;
    ctx.globalAlpha = dense ? 0.46 : 0.72;
    for (let s = 0; s < data.sampleCount; s++) {
      const demAge = data.sampleDementiaAge[s] ?? 999;
      if (demAge < 200) {
        drawSampleSegment(s, getDemSplitAi(s), data.nAges - 1);
      }
    }
    ctx.globalAlpha = 1;

    // Optional study-year dots (drawn beneath population mean so the average curve is never occluded)
    if (this.showStudyDots) {
      for (let s = 0; s < data.sampleCount; s++) {
        const syAge = data.sampleStudyAge[s] ?? -1;
        if (syAge < data.ageMin || syAge > data.ageMax || syAge < x0 || syAge > x1) continue;
        const ai = syAge - data.ageMin;
        const val = data.values[s * blockStride + phenoOffset + ai] ?? Number.NaN;
        if (!Number.isFinite(val)) continue;
        const px = xFn(syAge);
        const py = yFn(val);
        ctx.fillStyle = theme.surface;
        ctx.beginPath();
        ctx.arc(px, py, 2.3, 0, Math.PI * 2);
        ctx.fill();
        const isDem = syAge >= (data.sampleDementiaAge[s] ?? 999);
        const isHl = hlBit !== 0 && ((data.sampleFlags[s] ?? 0) & hlBit) !== 0;
        ctx.fillStyle = isDem ? theme.dementia : isHl ? hlColor : theme.text;
        ctx.beginPath();
        ctx.arc(px, py, 1.35, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // High-contrast population mean curve with crisp wide halo casing on top of trajectories & dots
    const strokeMean = (): void => {
      ctx.beginPath();
      let startedMean = false;
      for (let ai = 0; ai < data.nAges; ai++) {
        if (!okAge(ai)) continue;
        const meanVal = q.mean[ai] ?? Number.NaN;
        if (!Number.isFinite(meanVal)) continue;
        const px = xFn(data.ageMin + ai);
        const py = yFn(meanVal);
        if (!startedMean) {
          ctx.moveTo(px, py);
          startedMean = true;
        } else {
          ctx.lineTo(px, py);
        }
      }
      ctx.stroke();
    };
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = theme.meanHalo;
    ctx.lineWidth = 7.2;
    strokeMean();
    ctx.strokeStyle = theme.meanLine;
    ctx.lineWidth = 3.2;
    strokeMean();

    ctx.restore();
    this.drawOverlay(slot);
  }

  private drawOverlay(slot: PlotSlot): void {
    const data = this.data;
    const g = slot.geom;
    if (!data || !g) return;
    const ctx = slot.canvas.getContext("2d");
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, slot.canvas.width, slot.canvas.height);
    ctx.drawImage(slot.baseCanvas, 0, 0);
    ctx.restore();

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.beginPath();
    ctx.rect(g.m.l, g.m.t, g.W - g.m.l - g.m.r, g.H - g.m.t - g.m.b);
    ctx.clip();

    const theme = readCanvasTheme();
    const blockStride = data.phenotypes.length * data.nAges;
    const phenoOffset = g.pIdx * data.nAges;

    const drawSingleLife = (sIdx: number | null, color: string, lineWidth: number): void => {
      if (sIdx === null) return;
      const baseOff = sIdx * blockStride + phenoOffset;
      let lastX = Number.NaN;
      let lastY = Number.NaN;
      const trace = (): void => {
        ctx.beginPath();
        let open = false;
        for (let ai = 0; ai < data.nAges; ai++) {
          const val = data.values[baseOff + ai] ?? Number.NaN;
          if (!Number.isFinite(val)) break;
          const px = g.xFn(data.ageMin + ai);
          const py = g.yFn(val);
          lastX = px;
          lastY = py;
          if (!open) {
            ctx.moveTo(px, py);
            open = true;
          } else {
            ctx.lineTo(px, py);
          }
        }
        ctx.stroke();
      };
      ctx.lineJoin = "round";
      ctx.strokeStyle = theme.surface;
      ctx.lineWidth = lineWidth + 3;
      trace();
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      trace();

      if (Number.isFinite(lastX) && Number.isFinite(lastY)) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.7;
        ctx.beginPath();
        ctx.moveTo(lastX - 3.5, lastY - 3.5);
        ctx.lineTo(lastX + 3.5, lastY + 3.5);
        ctx.moveTo(lastX - 3.5, lastY + 3.5);
        ctx.lineTo(lastX + 3.5, lastY - 3.5);
        ctx.stroke();
      }
    };

    drawSingleLife(this.pinSampleIdx, theme.pinStroke, 2.3);
    if (this.hoverSampleIdx !== null && this.hoverSampleIdx !== this.pinSampleIdx) {
      drawSingleLife(this.hoverSampleIdx, theme.accent, 1.8);
    }

    if (this.pinSampleIdx !== null && this.pinAge !== null) {
      const ai = this.pinAge - data.ageMin;
      if (ai >= 0 && ai < data.nAges) {
        const val = data.values[this.pinSampleIdx * blockStride + phenoOffset + ai] ?? Number.NaN;
        if (Number.isFinite(val)) {
          const px = g.xFn(this.pinAge);
          const py = g.yFn(val);
          ctx.fillStyle = theme.surface;
          ctx.beginPath();
          ctx.arc(px, py, 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = theme.pinStroke;
          ctx.beginPath();
          ctx.arc(px, py, 3.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    ctx.restore();
  }

  private scheduleOverlay(): void {
    if (this.overlayRaf) return;
    this.overlayRaf = requestAnimationFrame(() => {
      this.overlayRaf = 0;
      for (const slot of this.slots) {
        this.drawOverlay(slot);
      }
    });
  }

  private interpolateSampleValue(sIdx: number, pIdx: number, age: number): number {
    const data = this.data;
    if (!data) return Number.NaN;
    const ai = age - data.ageMin;
    if (ai < 0 || ai > data.nAges - 1) return Number.NaN;
    const i0 = Math.floor(ai);
    const i1 = Math.min(data.nAges - 1, i0 + 1);
    const frac = ai - i0;
    const baseOff = sIdx * (data.phenotypes.length * data.nAges) + pIdx * data.nAges;
    const v0 = data.values[baseOff + i0] ?? Number.NaN;
    const v1 = data.values[baseOff + i1] ?? Number.NaN;
    if (!Number.isFinite(v0) || !Number.isFinite(v1)) return Number.NaN;
    return v0 * (1 - frac) + v1 * frac;
  }

  private onPointerMove(slot: PlotSlot, ev: PointerEvent): void {
    const data = this.data;
    const g = slot.geom;
    if (!data || !g || data.sampleCount === 0) return;

    const rect = slot.canvas.getBoundingClientRect();
    const px = ev.clientX - rect.left;
    const py = ev.clientY - rect.top;
    const age = g.invX(px);
    slot.lastAge = age;

    let bestIdx: number | null = null;
    let bestDist = 11;
    for (let s = 0; s < data.sampleCount; s++) {
      const val = this.interpolateSampleValue(s, g.pIdx, age);
      if (!Number.isFinite(val)) continue;
      const dy = Math.abs(g.yFn(val) - py);
      if (dy < bestDist) {
        bestDist = dy;
        bestIdx = s;
      }
    }

    if (bestIdx !== this.hoverSampleIdx) {
      this.hoverSampleIdx = bestIdx;
      this.scheduleOverlay();
    }

    if (bestIdx === null) {
      slot.tipEl.hidden = true;
      return;
    }

    const meta = PHENO_META[slot.pheno];
    const roundAge = Math.max(data.ageMin, Math.min(data.ageMax, Math.round(age)));
    const ai = roundAge - data.ageMin;
    const val =
      data.values[bestIdx * (data.phenotypes.length * data.nAges) + g.pIdx * data.nAges + ai] ??
      Number.NaN;
    const pid = data.samplePersonIds[bestIdx] ?? 0;
    const demAge = data.sampleDementiaAge[bestIdx] ?? 999;
    const isSuper = ((data.sampleFlags[bestIdx] ?? 0) & SPAGHETTI_FLAG_BITS.SUPER_AGER) !== 0;

    slot.tipEl.replaceChildren();
    const titleEl = document.createElement("strong");
    titleEl.textContent = `Life #${pid.toLocaleString("en-US")}${isSuper ? " · SuperAger" : ""}`;
    const line2 = document.createElement("div");
    line2.textContent = `Age ${roundAge}: ${formatVal(val, meta.digits)} ${meta.unit.replace(", log", "")}${
      roundAge >= demAge ? ` · dementia since ${demAge.toFixed(0)}y` : ""
    }`;
    slot.tipEl.append(titleEl, line2);
    slot.tipEl.hidden = false;

    const tw = slot.tipEl.offsetWidth || 160;
    const th = slot.tipEl.offsetHeight || 42;
    let left = px + 12;
    let top = py - th - 10;
    if (left + tw > rect.width) left = px - tw - 12;
    if (top < 0) top = py + 12;
    slot.tipEl.style.left = `${Math.max(4, left)}px`;
    slot.tipEl.style.top = `${Math.max(4, top)}px`;
  }
}
