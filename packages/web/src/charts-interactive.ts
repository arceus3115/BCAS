import type { EvaluateLifePayload } from "./protocol.ts";
import {
  computeLifeDetailDepartures,
  LIFE_DETAIL_TRACKS,
  type LifeDetailContext,
  type LifeDetailTrackMeta,
  type LifeTrackKey,
  readLifePointValue,
  renderLifeDetailV104Svg,
  renderLifeTrajectorySvg,
} from "./svg.ts";

export type LifeDetailScaleMode = "sd_worse_up" | "normalized";

export interface MountLifeDetailOptions {
  readonly activeTracks: readonly LifeTrackKey[];
  readonly context?: LifeDetailContext;
  readonly initialScaleMode?: LifeDetailScaleMode;
  readonly restAge?: number;
}

function parseSvgFragment(markup: string): SVGElement | null {
  const parser = new DOMParser();
  const doc = parser.parseFromString(markup, "image/svg+xml");
  const root = doc.documentElement;
  if (root && root.tagName.toLowerCase() === "svg") {
    return document.importNode(root, true) as unknown as SVGElement;
  }
  return null;
}

function fmtSigned(v: number, digits = 1): string {
  if (!Number.isFinite(v)) return "—";
  const abs = Math.abs(v).toFixed(digits);
  if (Number(abs) === 0) return abs;
  return `${v < 0 ? "−" : "+"}${abs}`;
}

function fmtNative(v: number, track: LifeDetailTrackMeta): string {
  if (!Number.isFinite(v)) return "—";
  const abs = Math.abs(v).toFixed(track.digits);
  const signed = v < 0 && Number(abs) !== 0 ? `−${abs}` : abs;
  return track.unit ? `${signed} ${track.unit}` : signed;
}

/**
 * Mount the interactive v104 Life in Detail visualizer with pointer scrubber,
 * synced domain-grouped readout legend, track isolation on hover, and scale mode toggle.
 */
export function mountLifeDetailInteractive(
  host: HTMLElement,
  life: EvaluateLifePayload,
  options: MountLifeDetailOptions,
): void {
  host.replaceChildren();

  let scaleMode: LifeDetailScaleMode = options.initialScaleMode ?? "sd_worse_up";
  let restAge =
    options.restAge ??
    options.context?.lockAge ??
    life.studyYearAge ??
    Math.round(
      ((life.points[0]?.age ?? 40) + (life.points[life.points.length - 1]?.age ?? 80)) / 2,
    );

  const shell = document.createElement("div");
  shell.className = "ld-shell";

  const mainCol = document.createElement("div");
  mainCol.className = "ld-main";

  // Mode toggle bar
  const modeBar = document.createElement("div");
  modeBar.className = "ld-mode-bar";
  const modeSwitch = document.createElement("fieldset");
  modeSwitch.className = "scope-switch ld-scale-switch";
  const legendEl = document.createElement("legend");
  legendEl.className = "visually-hidden";
  legendEl.textContent = "Trajectory vertical scale";
  const btnSd = document.createElement("button");
  btnSd.type = "button";
  btnSd.className = "scope-btn";
  btnSd.textContent = "Worse ↑ (Age-85 SD)";
  const btnNorm = document.createElement("button");
  btnNorm.type = "button";
  btnNorm.className = "scope-btn";
  btnNorm.textContent = "Normalized 0–1";
  modeSwitch.append(legendEl, btnSd, btnNorm);
  const tipNote = document.createElement("span");
  tipNote.className = "control-hint";
  tipNote.textContent = "Scrub chart to inspect age • Hover legend row to isolate curve";
  modeBar.append(modeSwitch, tipNote);

  const chartHost = document.createElement("div");
  chartHost.className = "svg-host ld-chart-host";

  mainCol.append(modeBar, chartHost);

  const sideCol = document.createElement("aside");
  sideCol.className = "ld-legend";
  sideCol.setAttribute("aria-label", "Trajectory values at inspected age");

  shell.append(mainCol, sideCol);
  host.appendChild(shell);

  const renderChart = (): void => {
    btnSd.setAttribute("aria-pressed", scaleMode === "sd_worse_up" ? "true" : "false");
    btnNorm.setAttribute("aria-pressed", scaleMode === "normalized" ? "true" : "false");

    chartHost.replaceChildren();
    sideCol.replaceChildren();

    if (scaleMode === "normalized") {
      const svgNode = parseSvgFragment(renderLifeTrajectorySvg(life, options.activeTracks));
      if (svgNode) chartHost.appendChild(svgNode);
      sideCol.hidden = true;
      shell.classList.add("ld-no-side");
      return;
    }

    shell.classList.remove("ld-no-side");
    sideCol.hidden = false;

    const svgNode = parseSvgFragment(
      renderLifeDetailV104Svg(life, options.activeTracks, options.context),
    );
    if (!svgNode) return;
    chartHost.appendChild(svgNode);

    const x0 = Number(svgNode.dataset.x0 ?? life.baseAge ?? 40);
    const x1 = Number(svgNode.dataset.x1 ?? 100);
    const l0 = Number(svgNode.dataset.l0 ?? 44);
    const r0 = Number(svgNode.dataset.r0 ?? 744);
    const top = Number(svgNode.dataset.top ?? 40);
    const bot = Number(svgNode.dataset.bot ?? 330);
    const yLo = Number(svgNode.dataset.ylo ?? -0.5);
    const yHi = Number(svgNode.dataset.yhi ?? 2);
    const viewBoxW = 760;

    const xMap = (a: number): number => l0 + ((a - x0) / Math.max(1, x1 - x0)) * (r0 - l0);
    const yMap = (v: number): number => bot - ((v - yLo) / Math.max(1e-6, yHi - yLo)) * (bot - top);

    const activeSet = new Set<LifeTrackKey>(
      options.activeTracks.length > 0
        ? options.activeTracks
        : ["globalCog", "mem", "amy", "tau", "hip", "wba"],
    );
    const markSet = new Set<string>(options.context?.markPhenotypes ?? []);
    const activeTracks = LIFE_DETAIL_TRACKS.filter((t) => activeSet.has(t.key));
    const depMap = new Map<LifeTrackKey, number[]>();
    for (const track of activeTracks) {
      depMap.set(track.key, computeLifeDetailDepartures(life, track));
    }

    const headerEl = document.createElement("div");
    headerEl.className = "ld-lg-hdr";
    sideCol.appendChild(headerEl);

    const rowValueEls = new Map<
      LifeTrackKey,
      { readonly row: HTMLElement; readonly val: HTMLElement; readonly delta: HTMLElement }
    >();

    // Group active tracks by domain for scannable readout
    const domainOrder: readonly {
      readonly id: LifeDetailTrackMeta["domain"];
      readonly title: string;
    }[] = [
      { id: "cog", title: "Cognition" },
      { id: "clin", title: "Clinical Scales" },
      { id: "struct", title: "Brain Structure" },
      { id: "path", title: "AD & Vascular Pathology" },
    ];

    const setHighlight = (focusKey: LifeTrackKey | null): void => {
      svgNode.classList.toggle("ld-has-hl", focusKey !== null);
      for (const el of Array.from(svgNode.querySelectorAll<SVGElement>(".ld-ln, .ld-dot"))) {
        el.classList.toggle("ld-on", el.dataset.k === focusKey);
      }
      for (const [k, entry] of rowValueEls.entries()) {
        entry.row.classList.toggle("ld-on", k === focusKey);
      }
    };

    for (const dom of domainOrder) {
      const groupTracks = activeTracks.filter((t) => t.domain === dom.id);
      if (groupTracks.length === 0) continue;

      const grpEl = document.createElement("div");
      grpEl.className = "ld-lg-group";
      const h5 = document.createElement("h4");
      h5.className = "ld-lg-title";
      h5.textContent = dom.title;
      grpEl.appendChild(h5);

      for (const tr of groupTracks) {
        const row = document.createElement("div");
        row.className = `ld-lg-row${markSet.has(tr.key) ? " ld-mark" : ""}`;
        row.dataset.k = tr.key;

        const sw = document.createElement("span");
        sw.className = "ld-lg-swatch";
        sw.style.borderTopColor = tr.color;
        if (tr.dash) sw.style.borderTopStyle = "dashed";

        const labelWrap = document.createElement("div");
        labelWrap.className = "ld-lg-namecol";
        const nameEl = document.createElement("span");
        nameEl.className = "ld-lg-name";
        nameEl.textContent = tr.label;
        const valEl = document.createElement("span");
        valEl.className = "ld-lg-val";
        labelWrap.append(nameEl, valEl);

        const deltaEl = document.createElement("span");
        deltaEl.className = "ld-lg-delta";

        row.append(sw, labelWrap, deltaEl);
        row.addEventListener("pointerenter", () => setHighlight(tr.key));
        row.addEventListener("pointerleave", () => setHighlight(null));

        grpEl.appendChild(row);
        rowValueEls.set(tr.key, { row, val: valEl, delta: deltaEl });
      }
      sideCol.appendChild(grpEl);
    }

    const curLine = svgNode.querySelector<SVGLineElement>(".ld-cur");
    const dotByKey = new Map<LifeTrackKey, SVGCircleElement>();
    for (const dot of Array.from(svgNode.querySelectorAll<SVGCircleElement>(".ld-dot"))) {
      const k = dot.dataset.k as LifeTrackKey | undefined;
      if (k) dotByKey.set(k, dot);
    }

    const pts = life.points;
    const minAgePt = pts[0]?.age ?? x0;
    const maxAgePt = pts[pts.length - 1]?.age ?? minAgePt;

    const updateCursor = (targetAge: number): void => {
      if (pts.length === 0) return;
      const clamped = Math.max(minAgePt, Math.min(maxAgePt, Math.round(targetAge)));
      let ptIdx = pts.findIndex((p) => p.age === clamped);
      if (ptIdx < 0) {
        ptIdx = pts.length - 1;
      }
      const pt = pts[ptIdx];
      if (!pt) return;

      const xx = xMap(pt.age);
      if (curLine) {
        curLine.setAttribute("x1", xx.toFixed(1));
        curLine.setAttribute("x2", xx.toFixed(1));
      }
      headerEl.textContent = `Age ${pt.age} (${life.birthYear + pt.age}) · vs age ${x0} (worse +)`;

      for (const tr of activeTracks) {
        const dep = depMap.get(tr.key)?.[ptIdx] ?? Number.NaN;
        const raw = readLifePointValue(pt, life.tivMl, tr.key);
        const dot = dotByKey.get(tr.key);
        if (dot) {
          if (Number.isFinite(dep)) {
            dot.setAttribute("cx", xx.toFixed(1));
            dot.setAttribute("cy", yMap(dep).toFixed(1));
          } else {
            dot.setAttribute("cx", "-99");
            dot.setAttribute("cy", "-99");
          }
        }
        const cells = rowValueEls.get(tr.key);
        if (cells) {
          cells.val.textContent = Number.isFinite(raw) ? fmtNative(raw, tr) : "—";
          cells.delta.textContent = Number.isFinite(dep) ? fmtSigned(dep, 1) : "—";
        }
      }
    };

    const ageFromPointer = (ev: PointerEvent): number => {
      const rect = svgNode.getBoundingClientRect();
      const px = ((ev.clientX - rect.left) * viewBoxW) / Math.max(1, rect.width);
      return x0 + ((px - l0) / Math.max(1, r0 - l0)) * (x1 - x0);
    };

    svgNode.addEventListener("pointermove", (ev) => {
      updateCursor(ageFromPointer(ev as PointerEvent));
    });
    svgNode.addEventListener("pointerleave", () => {
      updateCursor(restAge);
    });
    svgNode.addEventListener("click", (ev) => {
      restAge = Math.round(ageFromPointer(ev as PointerEvent));
      updateCursor(restAge);
    });

    updateCursor(restAge);
  };

  btnSd.addEventListener("click", () => {
    scaleMode = "sd_worse_up";
    renderChart();
  });
  btnNorm.addEventListener("click", () => {
    scaleMode = "normalized";
    renderChart();
  });

  renderChart();
}
