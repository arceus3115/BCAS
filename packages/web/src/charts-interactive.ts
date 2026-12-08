import { CB_CSS } from "./palette.ts";
import type {
  AggregateCausalPayload,
  AggregateChainId,
  AggregatePhenoKey,
  EvaluateLifePayload,
} from "./protocol.ts";
import {
  AGGREGATE_CHAIN_META,
  AGGREGATE_PHENO_KEYS,
  computeAggregateGeometry,
  computeLifeDetailDepartures,
  LIFE_DETAIL_TRACKS,
  type LifeDetailContext,
  type LifeDetailTrackMeta,
  type LifeTrackKey,
  readLifePointValue,
  renderAggregateCausalSvg,
  renderLifeDetailV104Svg,
  renderLifeTrajectorySvg,
} from "./svg.ts";
import { parseSvgSafe as parseSvgFragment, readDataAttr as readSvgDataAttr } from "./ui-kit.ts";

export type LifeDetailScaleMode = "sd_worse_up" | "normalized";

export interface MountLifeDetailOptions {
  readonly activeTracks: readonly LifeTrackKey[];
  readonly context?: LifeDetailContext;
  readonly initialScaleMode?: LifeDetailScaleMode;
  readonly restAge?: number;
  readonly onScaleModeChange?: (mode: LifeDetailScaleMode) => void;
  readonly onRestAgeChange?: (age: number) => void;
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
  tipNote.textContent =
    "Scrub with pointer or ←/→ keys (Shift = 5y, Enter to pin) • Hover legend row to isolate curve";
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
    svgNode.setAttribute("tabindex", "0");
    chartHost.appendChild(svgNode);

    const kbdLive = document.createElement("div");
    kbdLive.className = "visually-hidden";
    kbdLive.setAttribute("aria-live", "polite");
    kbdLive.setAttribute("aria-atomic", "true");
    chartHost.appendChild(kbdLive);

    const x0 = Number(readSvgDataAttr(svgNode, "x0") ?? life.baseAge ?? 40);
    const x1 = Number(readSvgDataAttr(svgNode, "x1") ?? 100);
    const l0 = Number(readSvgDataAttr(svgNode, "l0") ?? 44);
    const r0 = Number(readSvgDataAttr(svgNode, "r0") ?? 744);
    const top = Number(readSvgDataAttr(svgNode, "top") ?? 40);
    const bot = Number(readSvgDataAttr(svgNode, "bot") ?? 330);
    const yLo = Number(readSvgDataAttr(svgNode, "ylo") ?? -0.5);
    const yHi = Number(readSvgDataAttr(svgNode, "yhi") ?? 2);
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
        el.classList.toggle("ld-on", readSvgDataAttr(el, "k") === focusKey);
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
      const k = readSvgDataAttr(dot, "k") as LifeTrackKey | undefined;
      if (k) dotByKey.set(k, dot);
    }

    const pts = life.points;
    const minAgePt = pts[0]?.age ?? x0;
    const maxAgePt = pts[pts.length - 1]?.age ?? minAgePt;
    if (pts.length === 0) {
      headerEl.textContent = "No alive observations in age range";
      return;
    }
    restAge = Math.max(minAgePt, Math.min(maxAgePt, Math.round(restAge)));
    let isPinnedAge = false;

    const updateCursor = (targetAge: number, pinned = false): void => {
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
      headerEl.textContent = `Age ${pt.age} (${life.birthYear + pt.age}) · vs age ${x0} (worse +)${pinned ? " · pinned" : ""}`;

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
      updateCursor(ageFromPointer(ev as PointerEvent), false);
    });
    svgNode.addEventListener("pointerleave", () => {
      updateCursor(restAge, isPinnedAge);
    });
    svgNode.addEventListener("click", (ev) => {
      restAge = Math.max(
        minAgePt,
        Math.min(maxAgePt, Math.round(ageFromPointer(ev as PointerEvent))),
      );
      isPinnedAge = true;
      options.onRestAgeChange?.(restAge);
      updateCursor(restAge, true);
    });

    svgNode.addEventListener("keydown", (ev) => {
      const ke = ev as KeyboardEvent;
      const step = ke.shiftKey ? 5 : 1;
      let nextAge: number | null = null;
      if (ke.key === "ArrowLeft") nextAge = restAge - step;
      else if (ke.key === "ArrowRight") nextAge = restAge + step;
      else if (ke.key === "Home") nextAge = minAgePt;
      else if (ke.key === "End") nextAge = maxAgePt;
      else if (ke.key === "Enter" || ke.key === " ") {
        ke.preventDefault();
        isPinnedAge = !isPinnedAge;
        updateCursor(restAge, isPinnedAge);
        kbdLive.textContent = `${headerEl.textContent ?? ""}`;
        return;
      }
      if (nextAge !== null) {
        ke.preventDefault();
        restAge = Math.max(minAgePt, Math.min(maxAgePt, nextAge));
        isPinnedAge = true;
        options.onRestAgeChange?.(restAge);
        updateCursor(restAge, true);
        const topSummary = activeTracks
          .slice(0, 3)
          .map((tr) => `${tr.label}: ${rowValueEls.get(tr.key)?.val.textContent ?? "—"}`)
          .join(", ");
        kbdLive.textContent = `Age ${restAge} (${life.birthYear + restAge}): ${topSummary}`;
      }
    });

    updateCursor(restAge, false);
  };

  btnSd.addEventListener("click", () => {
    scaleMode = "sd_worse_up";
    options.onScaleModeChange?.(scaleMode);
    renderChart();
  });
  btnNorm.addEventListener("click", () => {
    scaleMode = "normalized";
    options.onScaleModeChange?.(scaleMode);
    renderChart();
  });

  renderChart();
}

export interface MountAggregateDialOptions {
  readonly activePhenos: readonly AggregatePhenoKey[];
  readonly dialPct: number;
  readonly onToggleChain: (chainId: AggregateChainId) => void;
  readonly onTogglePheno: (pheno: AggregatePhenoKey) => void;
  readonly onDialChange: (pct: number) => void;
}

/**
 * Mounts v104's interactive Aggregate Causal Chain Effects Dial (0%–200%) with synchronous
 * 60fps SVG path morphing on a fixed Y-axis and native-unit hover cursor comparison.
 */
export function mountAggregateCausalDial(
  host: HTMLElement,
  data: AggregateCausalPayload,
  options: MountAggregateDialOptions,
): void {
  host.replaceChildren();

  const liveSet = new Set(data.worldActiveChains);
  const selSet = new Set(data.selectedChains);
  const phenoSet = new Set(options.activePhenos);
  const trackMap = new Map(LIFE_DETAIL_TRACKS.map((t) => [t.key, t]));

  const onsets: string[] = [];
  if (liveSet.has("mets")) onsets.push("vascular risk at 55");
  if (liveSet.has("ftld")) onsets.push("FTLD/early-onset at 62");
  if (liveSet.has("ad") || liveSet.has("adx")) onsets.push("amyloid at 65");
  if (liveSet.has("stroke")) onsets.push("stroke at 68");
  if (liveSet.has("lewy")) onsets.push("Lewy body at 72");
  if (liveSet.has("late")) onsets.push("LATE at 80");
  const onsetStr =
    onsets.length > 2
      ? `${onsets.slice(0, -1).join(", ")} and ${onsets[onsets.length - 1]}`
      : onsets.join(" and ");

  const cap = document.createElement("p");
  cap.className = "panel-lead agg-cap";
  cap.textContent = `Reference woman at mean baseline (APOE ε3/ε3)${onsetStr ? ` developing ${onsetStr}` : ""}, ages 40–100 without mortality. Faint tracks show 0% (selected chains removed); drag the dial from 0% to 200% to morph their combined effect.`;
  host.appendChild(cap);

  // Chain toggle chips
  const chainFs = document.createElement("fieldset");
  chainFs.className = "chip-bar agg-chip-bar";
  const chainLeg = document.createElement("legend");
  chainLeg.className = "visually-hidden";
  chainLeg.textContent = "Select causal chains to scale with the dial";
  chainFs.appendChild(chainLeg);
  const chainLabel = document.createElement("span");
  chainLabel.className = "agg-bar-label";
  chainLabel.textContent = "Chains:";
  chainFs.appendChild(chainLabel);

  for (const ch of AGGREGATE_CHAIN_META) {
    if (ch.id === "adx" && liveSet.has("ad")) continue;
    if (ch.id === "ad" && liveSet.has("adx")) continue;
    const isLive = liveSet.has(ch.id);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip-btn";
    btn.textContent = ch.label;
    btn.setAttribute("aria-pressed", String(isLive && selSet.has(ch.id)));
    if (!isLive) {
      btn.disabled = true;
      btn.title = "Switched off in this World";
    } else {
      btn.addEventListener("click", () => options.onToggleChain(ch.id));
    }
    chainFs.appendChild(btn);
  }
  host.appendChild(chainFs);

  // Phenotype toggle chips
  const phFs = document.createElement("fieldset");
  phFs.className = "chip-bar agg-chip-bar";
  const phLeg = document.createElement("legend");
  phLeg.className = "visually-hidden";
  phLeg.textContent = "Select phenotypes to display";
  phFs.appendChild(phLeg);
  const phLabel = document.createElement("span");
  phLabel.className = "agg-bar-label";
  phLabel.textContent = "Phenotypes:";
  phFs.appendChild(phLabel);

  for (const pk of AGGREGATE_PHENO_KEYS) {
    const tr = trackMap.get(pk);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip-btn";
    btn.setAttribute("aria-pressed", String(phenoSet.has(pk)));
    const sw = document.createElement("span");
    sw.className = "agg-chip-swatch";
    sw.style.borderTopColor = tr?.color ?? CB_CSS.blue;
    if (tr?.dash) sw.style.borderTopStyle = "dashed";
    btn.append(sw, document.createTextNode(tr?.label ?? pk));
    btn.addEventListener("click", () => options.onTogglePheno(pk));
    phFs.appendChild(btn);
  }
  host.appendChild(phFs);

  // Dial slider bar
  let currentPct = Math.max(0, Math.min(200, Math.round(options.dialPct)));
  const hasSelected = data.selectedChains.length > 0;
  const dialBar = document.createElement("div");
  dialBar.className = "agg-dial-bar";

  const dialLbl = document.createElement("label");
  dialLbl.className = "agg-dial-label";
  dialLbl.textContent = "Combined chain magnitude:";
  const dialInput = document.createElement("input");
  dialInput.type = "range";
  dialInput.className = "agg-dial-slider";
  dialInput.min = "0";
  dialInput.max = "200";
  dialInput.step = "5";
  dialInput.value = String(currentPct);
  dialInput.disabled = !hasSelected;
  dialInput.title = "Double-click to reset to 100%";

  const dialOut = document.createElement("output");
  dialOut.className = "agg-dial-output";
  const formatDialOut = (pct: number): string =>
    !hasSelected
      ? "Select a chain"
      : pct === 100
        ? "100% (this world)"
        : pct === 0
          ? "0% (removed)"
          : `${pct}%`;
  dialOut.textContent = formatDialOut(currentPct);

  const resetBtn = document.createElement("button");
  resetBtn.type = "button";
  resetBtn.className = "btn btn-compact";
  resetBtn.textContent = "100%";
  resetBtn.disabled = !hasSelected;

  dialBar.append(dialLbl, dialInput, dialOut, resetBtn);
  host.appendChild(dialBar);

  // Chart + hover tooltip container
  const plotWrap = document.createElement("div");
  plotWrap.className = "interactive-chart-card agg-plot-wrap";
  const geo = computeAggregateGeometry(data, options.activePhenos, 860, 310);
  const svgNode = parseSvgFragment(
    renderAggregateCausalSvg(data, { activePhenos: options.activePhenos, dialPct: currentPct }),
  );
  if (!svgNode) return;
  plotWrap.appendChild(svgNode);

  const tip = document.createElement("div");
  tip.className = "spag-tip";
  tip.hidden = true;
  plotWrap.appendChild(tip);
  host.appendChild(plotWrap);

  const pathByPheno = new Map<AggregatePhenoKey, SVGPathElement>();
  for (const el of Array.from(svgNode.querySelectorAll<SVGPathElement>("path[data-agg-pheno]"))) {
    const k = el.dataset.aggPheno as AggregatePhenoKey | undefined;
    if (k) pathByPheno.set(k, el);
  }
  const curLine = svgNode.querySelector<SVGLineElement>(".agg-cur");
  const hitRect = svgNode.querySelector<SVGRectElement>(".agg-hit");

  const applyDial = (pct: number): void => {
    currentPct = Math.max(0, Math.min(200, Math.round(pct / 5) * 5));
    dialInput.value = String(currentPct);
    dialOut.textContent = formatDialOut(currentPct);
    const g = currentPct / 100;
    for (const s of geo.series) {
      const pathEl = pathByPheno.get(s.key);
      if (pathEl) {
        pathEl.setAttribute("d", geo.buildPathD(s.ySeriesAt(g)));
      }
    }
    options.onDialChange(currentPct);
  };

  dialInput.addEventListener("input", () => applyDial(Number(dialInput.value)));
  dialInput.addEventListener("dblclick", () => applyDial(100));
  resetBtn.addEventListener("click", () => applyDial(100));

  if (hitRect && curLine) {
    const pw = geo.width - geo.pad.l - geo.pad.r;
    hitRect.addEventListener("pointermove", (ev) => {
      if (geo.series.length === 0) return;
      const rect = svgNode.getBoundingClientRect();
      const px = ((ev.clientX - rect.left) * geo.width) / Math.max(1, rect.width);
      const age = Math.max(
        geo.xMin,
        Math.min(
          geo.xMax,
          Math.round(geo.xMin + ((px - geo.pad.l) / Math.max(1, pw)) * (geo.xMax - geo.xMin)),
        ),
      );
      const idx = age - geo.xMin;
      const gx = geo.xMap(age);
      curLine.setAttribute("x1", gx.toFixed(1));
      curLine.setAttribute("x2", gx.toFixed(1));
      curLine.setAttribute("visibility", "visible");

      const g = currentPct / 100;
      tip.replaceChildren();
      const hdr = document.createElement("strong");
      hdr.textContent = hasSelected ? `Age ${age} · ${currentPct}%` : `Age ${age}`;
      tip.appendChild(hdr);
      for (const s of geo.series) {
        const row = document.createElement("div");
        const val = s.natAt(idx, g);
        const val0 = s.natAt(idx, 0);
        const unit = s.unit ? ` ${s.unit}` : "";
        row.textContent = hasSelected
          ? `${s.label}: ${val.toFixed(s.digits)}${unit} (0%: ${val0.toFixed(s.digits)})`
          : `${s.label}: ${val.toFixed(s.digits)}${unit}`;
        tip.appendChild(row);
      }
      tip.hidden = false;
      const boxRect = plotWrap.getBoundingClientRect();
      const lx = ev.clientX - boxRect.left;
      const ly = ev.clientY - boxRect.top;
      tip.style.left = `${Math.max(8, Math.min(boxRect.width - 235, lx + 14))}px`;
      tip.style.top = `${Math.max(8, ly - 24)}px`;
    });
    hitRect.addEventListener("pointerleave", () => {
      curLine.setAttribute("visibility", "hidden");
      tip.hidden = true;
    });
  }
}
