/**
 * Evidence-First Interactive Science Mockup HTML/SVG generator (`bcas mockup`).
 * Produces zero-dependency, self-contained HTML artifacts for lab-meeting critique:
 * 1. Hypothesis Hero Evidence (same-life `compareWorlds` subgroup SVG + custom `StagePlugin.renderMockupEvidence()`).
 * 2. Zero-server interactive parameter-sweep scrubbers (live KPI & scorecard updates via inline JS).
 * 3. Side-by-side competing hypothesis comparison cards (`bcas mockup --compare <runA> <runB>`)
 *    with automated top subgroup divergences, equation diffs, and discriminating-experiment callouts.
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  type CompareWorldsResult,
  compareWorlds,
  createDefaultSettings,
  diffScorecards,
  evaluateRealityChecks,
  runWorld,
  type WorldState,
  type WorldStratumComparison,
  type WorldStratumPreset,
} from "@bcas/core";
import { type MockupEvidenceBlock, runPipeline, settingsToStageConfigs } from "@bcas/stages";
import {
  applySettingsPatch,
  type LedgerRunArtifact,
  loadLedgerArtifact,
  resolveLedgerDir,
} from "./ledger.ts";
import { renderRealityChecksSvg, renderTrajectoriesSvg } from "./svg.ts";
import type { LoadedWorkspace } from "./workspace.ts";

export interface MockupCommandOptions {
  readonly runRef: string;
  readonly outDir?: string | undefined;
  readonly strataPreset?: WorldStratumPreset | undefined;
  readonly falsifiablePrediction?: string | undefined;
  readonly workspace?: LoadedWorkspace | undefined;
}

export interface MockupCommandOutput {
  readonly ok: boolean;
  readonly runId: string;
  readonly slug: string;
  readonly verified: boolean;
  readonly htmlPath: string;
  readonly heroEvidenceCount: number;
  readonly hasInteractiveScrubber: boolean;
}

export interface MockupCompareCommandOptions {
  readonly runRefA: string;
  readonly runRefB: string;
  readonly outDir?: string | undefined;
  readonly strataPreset?: WorldStratumPreset | undefined;
  readonly workspace?: LoadedWorkspace | undefined;
}

export interface TopDivergenceItem {
  readonly stratumId: string;
  readonly stratumLabel: string;
  readonly metric: string;
  readonly unit: string;
  readonly valueA: number;
  readonly valueB: number;
  readonly deltaBMinusA: number;
  readonly absDelta: number;
}

export interface MockupCompareCommandOutput {
  readonly ok: boolean;
  readonly runA: { readonly runId: string; readonly slug: string; readonly passCount: number };
  readonly runB: { readonly runId: string; readonly slug: string; readonly passCount: number };
  readonly htmlPath: string;
  readonly topDivergences: readonly TopDivergenceItem[];
}

function escapeHtml(raw: string | undefined): string {
  if (typeof raw !== "string") return "";
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function fmtNum(v: number | null | undefined, digits = 2, suffix = ""): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "n/a";
  return `${v.toFixed(digits)}${suffix}`;
}

function fmtDelta(v: number | null | undefined, digits = 2, suffix = ""): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "n/a";
  return `${v >= 0 ? "+" : ""}${v.toFixed(digits)}${suffix}`;
}

function basisBadgeHtml(basis: string | undefined): string {
  const b = basis ?? "exploratory";
  if (b === "empirical") {
    return `<span class="badge badge-empirical">EMPIRICAL</span>`;
  }
  if (b === "assumption") {
    return `<span class="badge badge-assumption">ASSUMPTION</span>`;
  }
  return `<span class="badge badge-exploratory">EXPLORATORY</span>`;
}

const SHARED_CSS = `
  :root { color-scheme: light; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  body { margin: 0; background: #f8fafc; color: #0f172a; line-height: 1.5; }
  main { max-width: 1120px; margin: 24px auto; padding: 0 20px 48px; }
  .banner { padding: 12px 16px; border-radius: 8px; font-weight: 600; margin-bottom: 16px; }
  .banner-verified { background: #e0f2fe; border: 1px solid #0072B2; color: #004a75; }
  .banner-draft { background: #fef3c7; border: 1px solid #E69F00; color: #78350f; }
  .banner-compare { background: #eef2ff; border: 1px solid #4f46e5; color: #312e81; }
  .card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px 20px; margin-bottom: 16px; }
  .hero-card { border-left: 4px solid #0072B2; }
  h1 { margin: 0 0 8px; font-size: 1.5rem; }
  h2 { margin: 0 0 10px; font-size: 1.1rem; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; }
  h3 { margin: 10px 0 6px; font-size: 0.98rem; }
  .meta { font-size: 0.9rem; color: #475569; display: flex; flex-wrap: wrap; gap: 12px; }
  .kpi-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; margin: 12px 0; }
  .kpi-box { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 10px 12px; }
  .kpi-label { font-size: 0.78rem; color: #475569; text-transform: uppercase; letter-spacing: 0.03em; }
  .kpi-val { font-size: 1.15rem; font-weight: 700; margin-top: 2px; }
  .kpi-delta { font-size: 0.82rem; color: #0072B2; font-weight: 600; }
  .split-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 16px; }
  .callout { background: #f0f9ff; border: 1px solid #bae6fd; border-radius: 6px; padding: 10px 14px; margin-top: 10px; font-size: 0.92rem; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 0.75rem; font-weight: 700; }
  .badge-empirical { background: #e0f2fe; color: #0072B2; border: 1px solid #0072B2; }
  .badge-assumption { background: #fef3c7; color: #92400e; border: 1px solid #E69F00; }
  .badge-exploratory { background: #fce7f3; color: #831843; border: 1px solid #CC79A7; }
  .badge-warn { background: #ffedd5; color: #9a3412; border: 1px solid #D55E00; }
  .badge-pass { background: #dcfce7; color: #166534; border: 1px solid #16a34a; }
  .badge-fail { background: #fee2e2; color: #991b1b; border: 1px solid #dc2626; }
  table { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #e2e8f0; }
  th { background: #f1f5f9; }
  .svg-grid { display: grid; gap: 16px; }
  svg { max-width: 100%; height: auto; }
  pre { background: #0f172a; color: #f8fafc; padding: 12px; border-radius: 6px; overflow-x: auto; font-size: 0.82rem; }
  .scrubber-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; margin: 10px 0 14px; padding: 12px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; }
  .scrubber-controls input[type="range"] { flex: 1; min-width: 200px; accent-color: #0072B2; }
`;

function renderSweepSvg(artifact: LedgerRunArtifact): string {
  const sweep = artifact.sweep;
  if (!sweep || sweep.points.length === 0) return "";
  const w = 680;
  const h = 200;
  const padL = 56;
  const padR = 24;
  const padT = 28;
  const padB = 36;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const n = sweep.points.length;

  const pointsAttr = sweep.points
    .map((pt, idx) => {
      const x = padL + (n === 1 ? plotW / 2 : (idx / (n - 1)) * plotW);
      const ratio = pt.totalCount > 0 ? pt.passCount / pt.totalCount : 0;
      const y = padT + (1 - ratio) * plotH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const circles = sweep.points
    .map((pt, idx) => {
      const x = padL + (n === 1 ? plotW / 2 : (idx / (n - 1)) * plotW);
      const ratio = pt.totalCount > 0 ? pt.passCount / pt.totalCount : 0;
      const y = padT + (1 - ratio) * plotH;
      const fill = pt.failedIds.length > 0 ? "#D55E00" : "#0072B2";
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.5" fill="${fill}" /><text x="${x.toFixed(1)}" y="${(h - 10).toFixed(1)}" text-anchor="middle" font-size="10" fill="#475569">${pt.paramValue}</text>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="Parameter sweep break-point chart">
  <rect width="${w}" height="${h}" fill="#ffffff" stroke="#e2e8f0" rx="6" />
  <text x="${padL}" y="19" font-size="12" font-weight="600" fill="#0f172a">Sweep Break-Point: ${escapeHtml(sweep.paramPath)} (${sweep.firstBreakPointValue !== null ? `breaks at ${sweep.firstBreakPointValue}` : "no break"})</text>
  <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#94a3b8" />
  <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="#94a3b8" />
  <polyline fill="none" stroke="#0072B2" stroke-width="2" points="${pointsAttr}" />
  ${circles}
</svg>`;
}

/** Render an Okabe–Ito paired horizontal bar SVG comparing Baseline vs Candidate across strata. */
function renderPairedStratumBarSvg(
  title: string,
  strata: readonly WorldStratumComparison[],
  metricKey: "dementiaPct" | "vascularRiskBy60Pct",
  unitLabel: string,
): string {
  const rows = strata.filter(
    (s) => s.baseline[metricKey] !== null && s.candidate[metricKey] !== null,
  );
  if (rows.length === 0) return "";
  const w = 680;
  const rowH = 38;
  const padL = 175;
  const padR = 90;
  const padT = 38;
  const padB = 22;
  const h = padT + rows.length * rowH + padB;
  const plotW = w - padL - padR;

  let maxVal = 1;
  for (const r of rows) {
    maxVal = Math.max(maxVal, r.baseline[metricKey] ?? 0, r.candidate[metricKey] ?? 0);
  }
  const scaleMax = Math.ceil(maxVal / 10) * 10 || 10;

  const bars = rows
    .map((r, idx) => {
      const y = padT + idx * rowH;
      const bVal = r.baseline[metricKey] ?? 0;
      const cVal = r.candidate[metricKey] ?? 0;
      const bW = Math.max(1, (bVal / scaleMax) * plotW);
      const cW = Math.max(1, (cVal / scaleMax) * plotW);
      const delta = cVal - bVal;
      return `
  <text x="${padL - 8}" y="${(y + 18).toFixed(1)}" text-anchor="end" font-size="11" fill="#1e293b">${escapeHtml(r.label)}</text>
  <rect x="${padL}" y="${(y + 4).toFixed(1)}" width="${bW.toFixed(1)}" height="11" rx="2" fill="#94a3b8" />
  <rect x="${padL}" y="${(y + 17).toFixed(1)}" width="${cW.toFixed(1)}" height="11" rx="2" fill="#0072B2" />
  <text x="${(padL + Math.max(bW, cW) + 6).toFixed(1)}" y="${(y + 22).toFixed(1)}" font-size="10.5" font-weight="600" fill="#0f172a">${bVal.toFixed(1)} → ${cVal.toFixed(1)}${escapeHtml(unitLabel)} (${fmtDelta(delta, 1)})</text>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${escapeHtml(title)}">
  <rect width="${w}" height="${h}" fill="#ffffff" stroke="#e2e8f0" rx="6" />
  <text x="16" y="22" font-size="12.5" font-weight="700" fill="#0f172a">${escapeHtml(title)}</text>
  <rect x="${w - 190}" y="12" width="10" height="10" rx="2" fill="#94a3b8" />
  <text x="${w - 176}" y="21" font-size="10.5" fill="#475569">Baseline</text>
  <rect x="${w - 115}" y="12" width="10" height="10" rx="2" fill="#0072B2" />
  <text x="${w - 101}" y="21" font-size="10.5" fill="#0072B2">Hypothesis</text>
  <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${h - padB}" stroke="#cbd5e1" />
  ${bars}
</svg>`;
}

/** Render a 3-series Okabe–Ito overlay SVG comparing Baseline vs Hypothesis A vs Hypothesis B. */
function renderDualHypothesisOverlaySvg(
  title: string,
  slugA: string,
  slugB: string,
  baseVsA: readonly WorldStratumComparison[],
  baseVsB: readonly WorldStratumComparison[],
  metricKey: "dementiaPct" | "meanEpisodic",
  unitLabel: string,
): string {
  const rows = baseVsA
    .map((sA, i) => ({ sA, sB: baseVsB[i] }))
    .filter(
      (pair): pair is { sA: WorldStratumComparison; sB: WorldStratumComparison } =>
        pair.sB !== undefined &&
        pair.sA.baseline[metricKey] !== null &&
        pair.sA.candidate[metricKey] !== null &&
        pair.sB.candidate[metricKey] !== null,
    );
  if (rows.length === 0) return "";

  const w = 700;
  const h = 230;
  const padL = 56;
  const padR = 24;
  const padT = 40;
  const padB = 42;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const allVals: number[] = [];
  for (const { sA, sB } of rows) {
    allVals.push(
      sA.baseline[metricKey] ?? 0,
      sA.candidate[metricKey] ?? 0,
      sB.candidate[metricKey] ?? 0,
    );
  }
  let yMin = Math.min(...allVals);
  let yMax = Math.max(...allVals);
  if (Math.abs(yMax - yMin) < 1e-6) {
    yMin -= 1;
    yMax += 1;
  } else {
    const pad = (yMax - yMin) * 0.12;
    yMin -= pad;
    yMax += pad;
  }

  const xAt = (idx: number) =>
    padL + (rows.length === 1 ? plotW / 2 : (idx / (rows.length - 1)) * plotW);
  const yAt = (v: number) => padT + ((yMax - v) / (yMax - yMin)) * plotH;

  const poly = (getter: (pair: (typeof rows)[number]) => number) =>
    rows.map((p, idx) => `${xAt(idx).toFixed(1)},${yAt(getter(p)).toFixed(1)}`).join(" ");

  const labels = rows
    .map(
      ({ sA }, idx) =>
        `<text x="${xAt(idx).toFixed(1)}" y="${(h - 14).toFixed(1)}" text-anchor="middle" font-size="10.5" fill="#334155">${escapeHtml(sA.label)}</text>`,
    )
    .join("");

  const dotsA = rows
    .map(
      ({ sA }, idx) =>
        `<circle cx="${xAt(idx).toFixed(1)}" cy="${yAt(sA.candidate[metricKey] ?? 0).toFixed(1)}" r="4" fill="#0072B2" />`,
    )
    .join("");
  const dotsB = rows
    .map(
      ({ sB }, idx) =>
        `<circle cx="${xAt(idx).toFixed(1)}" cy="${yAt(sB.candidate[metricKey] ?? 0).toFixed(1)}" r="4" fill="#D55E00" />`,
    )
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${escapeHtml(title)}">
  <rect width="${w}" height="${h}" fill="#ffffff" stroke="#e2e8f0" rx="6" />
  <text x="16" y="22" font-size="12.5" font-weight="700" fill="#0f172a">${escapeHtml(title)} (${escapeHtml(unitLabel)})</text>
  <line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + plotH}" stroke="#94a3b8" />
  <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="#94a3b8" />
  <text x="${padL - 6}" y="${(padT + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#64748b">${yMax.toFixed(1)}</text>
  <text x="${padL - 6}" y="${(padT + plotH + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#64748b">${yMin.toFixed(1)}</text>
  <polyline fill="none" stroke="#94a3b8" stroke-width="2" stroke-dasharray="5 4" points="${poly((p) => p.sA.baseline[metricKey] ?? 0)}" />
  <polyline fill="none" stroke="#0072B2" stroke-width="2.6" points="${poly((p) => p.sA.candidate[metricKey] ?? 0)}" />
  <polyline fill="none" stroke="#D55E00" stroke-width="2.6" points="${poly((p) => p.sB.candidate[metricKey] ?? 0)}" />
  ${dotsA}
  ${dotsB}
  ${labels}
  <text x="${w - 22}" y="22" text-anchor="end" font-size="10.5" fill="#475569">Dashed: Baseline | <tspan fill="#0072B2" font-weight="700">A: ${escapeHtml(slugA)}</tspan> | <tspan fill="#D55E00" font-weight="700">B: ${escapeHtml(slugB)}</tspan></text>
</svg>`;
}

function renderEvidenceBlockHtml(block: MockupEvidenceBlock): string {
  const kpisHtml =
    block.kpis && block.kpis.length > 0
      ? `<div class="kpi-row">${block.kpis
          .map(
            (k) => `<div class="kpi-box">
          <div class="kpi-label">${escapeHtml(k.label)}</div>
          <div class="kpi-val">${escapeHtml(k.candidate)}</div>
          <div class="kpi-delta">vs ${escapeHtml(k.baseline)} (${escapeHtml(k.delta)})</div>
        </div>`,
          )
          .join("")}</div>`
      : "";

  const tableHtml =
    block.table && block.table.rows.length > 0
      ? `<table>
      <thead><tr>${block.table.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead>
      <tbody>${block.table.rows
        .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join("")}</tr>`)
        .join("")}</tbody>
    </table>`
      : "";

  const predHtml = block.falsifiablePrediction
    ? `<div class="callout"><strong>Falsifiable Prediction / Next Study:</strong> ${escapeHtml(block.falsifiablePrediction)}</div>`
    : "";

  return `<section class="card hero-card" data-evidence-id="${escapeHtml(block.id)}">
    <h2>${escapeHtml(block.title)} ${basisBadgeHtml(block.basis)}</h2>
    <p><strong>Headline Finding:</strong> ${escapeHtml(block.headline)}</p>
    ${kpisHtml}
    ${block.svgMarkup ? `<div style="margin:12px 0">${block.svgMarkup}</div>` : ""}
    ${tableHtml}
    ${predHtml}
  </section>`;
}

function buildAutoCounterfactualHero(
  cmp: CompareWorldsResult,
  strataPreset: WorldStratumPreset,
  falsifiablePrediction?: string,
): MockupEvidenceBlock {
  const ov = cmp.overall;
  const maxStratumCv = cmp.strata.reduce(
    (best, s) =>
      Math.abs(s.deltas.vascularRiskBy60Pct ?? 0) > Math.abs(best)
        ? (s.deltas.vascularRiskBy60Pct ?? 0)
        : best,
    0,
  );
  const maxStratumDem = cmp.strata.reduce(
    (best, s) =>
      Math.abs(s.deltas.dementiaPct ?? 0) > Math.abs(best) ? (s.deltas.dementiaPct ?? 0) : best,
    0,
  );
  const useCvChart = Math.abs(maxStratumCv) > Math.abs(maxStratumDem) + 0.5;
  const chartSvg = renderPairedStratumBarSvg(
    useCvChart
      ? `Counterfactual Shift by ${strataPreset} — Age-60 Vascular Risk (%)`
      : `Counterfactual Shift by ${strataPreset} — Dementia Prevalence (%)`,
    cmp.strata,
    useCvChart ? "vascularRiskBy60Pct" : "dementiaPct",
    "%",
  );

  const headline = `Across ${cmp.populationSize.toLocaleString("en-US")} identical lives (seed=${cmp.seed}): dementia ${fmtNum(ov.baseline.dementiaPct, 2, "%")} → ${fmtNum(ov.candidate.dementiaPct, 2, "%")} (${fmtDelta(ov.deltas.dementiaPct, 2, " pp")}), age-60 vascular risk ${fmtNum(ov.baseline.vascularRiskBy60Pct, 2, "%")} → ${fmtNum(ov.candidate.vascularRiskBy60Pct, 2, "%")} (${fmtDelta(ov.deltas.vascularRiskBy60Pct, 2, " pp")}), mean episodic memory ${fmtDelta(ov.deltas.meanEpisodic, 3, " SD")}.`;

  return {
    id: "auto_counterfactual_hero",
    title: `Hypothesis Hero Evidence (Same-Life Counterfactual, strata=${strataPreset})`,
    headline,
    basis: "assumption",
    svgMarkup: chartSvg || undefined,
    kpis: [
      {
        label: "Living Dementia %",
        baseline: fmtNum(ov.baseline.dementiaPct, 2, "%"),
        candidate: fmtNum(ov.candidate.dementiaPct, 2, "%"),
        delta: fmtDelta(ov.deltas.dementiaPct, 2, " pp"),
      },
      {
        label: "Age-60 Vascular Risk %",
        baseline: fmtNum(ov.baseline.vascularRiskBy60Pct, 2, "%"),
        candidate: fmtNum(ov.candidate.vascularRiskBy60Pct, 2, "%"),
        delta: fmtDelta(ov.deltas.vascularRiskBy60Pct, 2, " pp"),
      },
      {
        label: "Mean Episodic Memory",
        baseline: fmtNum(ov.baseline.meanEpisodic, 3, " SD"),
        candidate: fmtNum(ov.candidate.meanEpisodic, 3, " SD"),
        delta: fmtDelta(ov.deltas.meanEpisodic, 3, " SD"),
      },
      {
        label: "Amyloid+ Prevalence",
        baseline: fmtNum(ov.baseline.amyloidPosPct, 2, "%"),
        candidate: fmtNum(ov.candidate.amyloidPosPct, 2, "%"),
        delta: fmtDelta(ov.deltas.amyloidPosPct, 2, " pp"),
      },
    ],
    table: {
      headers: [
        "Stratum",
        "N (Base → Cand)",
        "Dementia % (Δ)",
        "CV by 60 % (Δ)",
        "Episodic SD (Δ)",
      ],
      rows: cmp.strata.map((s) => [
        s.label,
        `${s.baseline.count} → ${s.candidate.count}`,
        `${fmtNum(s.baseline.dementiaPct, 2, "%")} → ${fmtNum(s.candidate.dementiaPct, 2, "%")} (${fmtDelta(s.deltas.dementiaPct, 2)})`,
        `${fmtNum(s.baseline.vascularRiskBy60Pct, 2, "%")} → ${fmtNum(s.candidate.vascularRiskBy60Pct, 2, "%")} (${fmtDelta(s.deltas.vascularRiskBy60Pct, 2)})`,
        `${fmtNum(s.baseline.meanEpisodic, 3)} → ${fmtNum(s.candidate.meanEpisodic, 3)} (${fmtDelta(s.deltas.meanEpisodic, 3)})`,
      ]),
    },
    falsifiablePrediction,
  };
}

function renderInteractiveSweepScrubberHtml(artifact: LedgerRunArtifact): {
  readonly html: string;
  readonly hasScrubber: boolean;
} {
  const sweep = artifact.sweep;
  if (!sweep || sweep.points.length < 2 || !sweep.points.some((p) => (p.checks?.length ?? 0) > 0)) {
    return { html: "", hasScrubber: false };
  }
  const safeJson = JSON.stringify(sweep).replaceAll("<", "\\u003c");
  const initial = sweep.points[0];
  const html = `<section class="card" id="interactive-sweep-scrubber">
    <h2>Interactive What-If Parameter Scrubber: <code>${escapeHtml(sweep.paramPath)}</code></h2>
    <p style="margin:0 0 8px;color:#475569;font-size:0.9rem">Drag the slider during lab discussion to inspect how reality checks and population outcomes respond across pre-computed sweep steps (zero server required).</p>
    <div class="scrubber-controls">
      <label for="sweep-range"><strong>${escapeHtml(sweep.paramPath)}</strong> = <code id="sweep-cur-val">${initial?.paramValue ?? sweep.min}</code></label>
      <input id="sweep-range" type="range" min="0" max="${sweep.points.length - 1}" step="1" value="0" aria-label="Sweep parameter value" />
      <span id="sweep-regime-badge" class="badge ${(initial?.failedIds.length ?? 0) > 0 ? "badge-fail" : "badge-pass"}">${(initial?.failedIds.length ?? 0) > 0 ? `BREAKS (${initial?.failedIds.join(", ")})` : "VALID REGIME"}</span>
    </div>
    <div class="kpi-row">
      <div class="kpi-box"><div class="kpi-label">Checks Passing</div><div class="kpi-val" id="sweep-kpi-pass">${initial?.passCount ?? 0}/${initial?.totalCount ?? 0}</div></div>
      <div class="kpi-box"><div class="kpi-label">Living Dementia %</div><div class="kpi-val" id="sweep-kpi-dem">${fmtNum(initial?.metrics?.dementiaPct, 2, "%")}</div></div>
      <div class="kpi-box"><div class="kpi-label">Age-60 Vascular %</div><div class="kpi-val" id="sweep-kpi-cv60">${fmtNum(initial?.metrics?.vascularBy60Pct, 2, "%")}</div></div>
      <div class="kpi-box"><div class="kpi-label">Mean Episodic</div><div class="kpi-val" id="sweep-kpi-mem">${fmtNum(initial?.metrics?.meanEpisodic, 3, " SD")}</div></div>
    </div>
    <script>
    (function(){
      var sweep = ${safeJson};
      var slider = document.getElementById("sweep-range");
      if (!slider || !sweep || !sweep.points) return;
      function renderStep(idx) {
        var pt = sweep.points[idx];
        if (!pt) return;
        var valEl = document.getElementById("sweep-cur-val");
        if (valEl) valEl.textContent = String(pt.paramValue);
        var badge = document.getElementById("sweep-regime-badge");
        if (badge) {
          var broken = pt.failedIds && pt.failedIds.length > 0;
          badge.className = "badge " + (broken ? "badge-fail" : "badge-pass");
          badge.textContent = broken ? ("BREAKS (" + pt.failedIds.join(", ") + ")") : "VALID REGIME";
        }
        var pEl = document.getElementById("sweep-kpi-pass");
        if (pEl) pEl.textContent = pt.passCount + "/" + pt.totalCount;
        var m = pt.metrics || {};
        var dEl = document.getElementById("sweep-kpi-dem");
        if (dEl) dEl.textContent = typeof m.dementiaPct === "number" ? m.dementiaPct.toFixed(2) + "%" : "n/a";
        var cEl = document.getElementById("sweep-kpi-cv60");
        if (cEl) cEl.textContent = typeof m.vascularBy60Pct === "number" ? m.vascularBy60Pct.toFixed(2) + "%" : "n/a";
        var eEl = document.getElementById("sweep-kpi-mem");
        if (eEl) eEl.textContent = typeof m.meanEpisodic === "number" ? m.meanEpisodic.toFixed(3) + " SD" : "n/a";
        if (pt.checks) {
          for (var i = 0; i < pt.checks.length; i++) {
            var chk = pt.checks[i];
            var simCell = document.getElementById("rc-sim-" + chk.id);
            var stCell = document.getElementById("rc-status-" + chk.id);
            if (simCell) simCell.textContent = chk.simulated === null ? "N/A" : String(chk.simulated);
            if (stCell) stCell.textContent = String(chk.status).toUpperCase();
          }
        }
      }
      slider.addEventListener("input", function(){ renderStep(Number(slider.value)); });
    })();
    </script>
  </section>`;
  return { html, hasScrubber: true };
}

function collectGroundingRows(workspace?: LoadedWorkspace): readonly {
  readonly sourceType: string;
  readonly id: string;
  readonly label: string;
  readonly basis: string;
  readonly citation: string;
}[] {
  const rows: {
    sourceType: string;
    id: string;
    label: string;
    basis: string;
    citation: string;
  }[] = [];

  if (workspace) {
    for (const cid of workspace.customChainIds) {
      const chain = workspace.chainRegistry.get(cid);
      if (!chain) continue;
      for (const def of chain.paramsSchema) {
        rows.push({
          sourceType: "Param",
          id: `ext.${cid}.${def.key}`,
          label: def.label,
          basis: def.basis ?? "exploratory",
          citation: def.citation ?? "",
        });
      }
      for (const ch of chain.extraChannels ?? []) {
        rows.push({
          sourceType: "Channel",
          id: ch.id,
          label: `${ch.label} (${ch.unit})`,
          basis: ch.basis,
          citation: ch.citation ?? "",
        });
      }
    }
    for (const checkId of workspace.customCheckIds) {
      const c = workspace.realityCheckRegistry.get(checkId);
      if (c) {
        rows.push({
          sourceType: "Check",
          id: c.id,
          label: `${c.label} [${c.target}]`,
          basis: c.basis ?? "exploratory",
          citation: c.source ?? "",
        });
      }
    }
  }

  return rows;
}

export function runMockupCommand(options: MockupCommandOptions): {
  readonly exitCode: number;
  readonly text: string;
  readonly data: MockupCommandOutput;
} {
  const ws = options.workspace;
  const artifact = loadLedgerArtifact(options.runRef, ws);
  const strataPreset: WorldStratumPreset = options.strataPreset ?? "age_bands";
  const replayN = Math.min(artifact.populationN, 10_000);

  const baselineSettings = createDefaultSettings();
  const baseWorld = runWorld({
    ...baselineSettings.world,
    p: { ...baselineSettings.world.p, N: replayN, seed: artifact.seed },
  });
  const baseScorecard = evaluateRealityChecks(baseWorld, baselineSettings.measure.ms);

  const plotSettings = applySettingsPatch(createDefaultSettings(), artifact.configPatch, replayN);
  plotSettings.world.p.seed = artifact.seed;
  const plotWorld: WorldState = runWorld(
    plotSettings.world,
    ws ? { chainRegistry: ws.chainRegistry } : undefined,
  );

  // Automatic same-life counterfactual Hero Evidence
  const cmp = compareWorlds(baseWorld, plotWorld, {
    strataPreset,
    includeScorecard: false,
  });
  const heroBlocks: MockupEvidenceBlock[] = [
    buildAutoCounterfactualHero(cmp, strataPreset, options.falsifiablePrediction),
  ];

  // Execute custom stages and collect optional StagePlugin.renderMockupEvidence() Hero blocks
  const customStageSummaries: { id: string; summary: Record<string, number | string | boolean> }[] =
    [];
  if (ws && ws.customStageIds.length > 0) {
    const pipeRes = runPipeline(
      ws.stageRegistry,
      settingsToStageConfigs(plotSettings),
      ws.customStageIds,
    );
    for (const sid of ws.customStageIds) {
      const sr = pipeRes.getResult(sid);
      if (sr) customStageSummaries.push({ id: sid, summary: sr.summary });
      const plugin = ws.stageRegistry.get(sid);
      const output = pipeRes.outputs[sid];
      if (plugin?.renderMockupEvidence && output !== undefined) {
        const rendered = plugin.renderMockupEvidence(output);
        if (rendered) {
          if (Array.isArray(rendered)) {
            heroBlocks.push(...rendered);
          } else {
            heroBlocks.push(rendered as MockupEvidenceBlock);
          }
        }
      }
    }
  }

  const rcSvg = renderRealityChecksSvg(artifact.scorecard);
  const trajSvg = renderTrajectoriesSvg(plotWorld);
  const sweepSvg = renderSweepSvg(artifact);
  const scrubber = renderInteractiveSweepScrubberHtml(artifact);
  const diff = diffScorecards(baseScorecard, artifact.scorecard);
  const groundingRows = collectGroundingRows(ws);

  const ledgerDir = resolveLedgerDir(ws);
  const outDir = options.outDir
    ? resolve(options.outDir)
    : join(ledgerDir, "mockups", artifact.slug);
  mkdirSync(outDir, { recursive: true });
  const htmlPath = join(outDir, "index.html");

  const statusBanner = artifact.verified
    ? `<div class="banner banner-verified">VERIFIED MOCKUP &mdash; N=${artifact.populationN.toLocaleString("en-US")} | seed=${artifact.seed}</div>`
    : `<div class="banner banner-draft">DRAFT SMOKE RUN (Not Verified) &mdash; N=${artifact.populationN.toLocaleString("en-US")} | seed=${artifact.seed}. Re-run with <code>--full --save</code> for verified results.</div>`;

  const dirtyWarning =
    artifact.gitDirty === true ? `<span class="badge badge-warn">UNCOMMITTED CHANGES</span>` : "";

  const pluginHashEntries = Object.entries(artifact.pluginHashes);

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>BCAS Science Mockup: ${escapeHtml(artifact.slug)}</title>
<style>${SHARED_CSS}</style>
</head>
<body>
<main>
  ${statusBanner}
  <section class="card">
    <h1>Science Mockup: ${escapeHtml(artifact.slug)}</h1>
    <p><strong>Claim / Hypothesis:</strong> ${escapeHtml(artifact.hypothesis ?? "(none recorded)")}</p>
    <div class="meta">
      <span><strong>Run ID:</strong> ${escapeHtml(artifact.runId)}</span>
      <span><strong>Timestamp:</strong> ${escapeHtml(artifact.timestamp)}</span>
      <span><strong>BCAS:</strong> v${escapeHtml(artifact.bcasVersion)}</span>
      <span><strong>Git:</strong> ${escapeHtml(artifact.gitSha ?? "non-git")} ${dirtyWarning}</span>
      <span><strong>Scorecard:</strong> ${artifact.passCount}/${artifact.totalCount} PASS (${artifact.warnCount} WARN, ${artifact.failCount} FAIL)</span>
    </div>
    ${
      artifact.lowDenominatorWarnings.length > 0
        ? `<p style="color:#9a3412;margin-top:10px"><strong>Tail-Noise Warning (N &lt; 200):</strong> ${escapeHtml(artifact.lowDenominatorWarnings.map((w) => `${w.id} (N=${w.sampleSize})`).join(", "))}</p>`
        : ""
    }
  </section>

  ${heroBlocks.map(renderEvidenceBlockHtml).join("\n")}

  ${scrubber.html}

  <section class="card">
    <h2>Scientific Grounding &amp; Assumptions</h2>
    ${
      groundingRows.length === 0
        ? "<p>Uses standard v104 baseline biological schemas (no custom lab parameters or checks).</p>"
        : `<table>
      <thead><tr><th>Kind</th><th>Identifier</th><th>Description</th><th>Basis</th><th>Citation / Notes</th></tr></thead>
      <tbody>
        ${groundingRows
          .map(
            (r) =>
              `<tr><td>${escapeHtml(r.sourceType)}</td><td><code>${escapeHtml(r.id)}</code></td><td>${escapeHtml(r.label)}</td><td>${basisBadgeHtml(r.basis)}</td><td>${escapeHtml(r.citation)}</td></tr>`,
          )
          .join("\n        ")}
      </tbody>
    </table>`
    }
  </section>

  <section class="card">
    <h2>Active Equations</h2>
    ${artifact.equations.chains
      .filter((c) => c.active)
      .map(
        (c) =>
          `<div><strong>${escapeHtml(c.label)}</strong><ul>${c.lines.map((l) => `<li><code>${escapeHtml(l)}</code></li>`).join("")}</ul></div>`,
      )
      .join("")}
  </section>

  <section class="card svg-grid">
    <h2>Visual Diagnostics</h2>
    <div>${rcSvg}</div>
    <div>${trajSvg}</div>
    ${sweepSvg ? `<div>${sweepSvg}</div>` : ""}
  </section>

  ${
    customStageSummaries.length > 0
      ? `<section class="card">
    <h2>Custom Stage Summaries</h2>
    ${customStageSummaries
      .map(
        (st) =>
          `<p><strong>${escapeHtml(st.id)}:</strong> <code>${escapeHtml(JSON.stringify(st.summary))}</code></p>`,
      )
      .join("")}
  </section>`
      : ""
  }

  <section class="card">
    <h2>Reality Check Scorecard vs. Baseline</h2>
    <table>
      <thead><tr><th>Check</th><th>Simulated</th><th>Target</th><th>Status</th><th>N</th><th>Transition vs Base</th></tr></thead>
      <tbody>
        ${artifact.scorecard.checks
          .map((c) => {
            const diffItem = diff.items.find((d) => d.id === c.id);
            const sim =
              c.simulated !== null && Number.isFinite(c.simulated)
                ? c.simulated.toFixed(c.unit === "r" ? 3 : 2)
                : "N/A";
            return `<tr><td><code>${escapeHtml(c.id)}</code> — ${escapeHtml(c.label)}</td><td id="rc-sim-${escapeHtml(c.id)}">${sim}</td><td>${escapeHtml(c.target)}</td><td><strong id="rc-status-${escapeHtml(c.id)}">${escapeHtml(c.status.toUpperCase())}</strong></td><td>${c.sampleSize}</td><td>${escapeHtml(diffItem?.transition ?? "-")}</td></tr>`;
          })
          .join("\n        ")}
      </tbody>
    </table>
  </section>

  <section class="card">
    <h2>Reproducibility &amp; Plugin Provenance</h2>
    <details open>
      <summary>Config Patch &amp; Reproduction Command</summary>
      <pre>${escapeHtml(JSON.stringify(artifact.configPatch, null, 2))}</pre>
      <p><strong>Reproduce:</strong> <code>bcas check ${artifact.verified ? "--full" : "--fast"}</code></p>
      ${
        pluginHashEntries.length > 0
          ? `<p><strong>Plugin SHA-256 prefixes:</strong> ${escapeHtml(pluginHashEntries.map(([k, v]) => `${k.split("/").pop()}:${v}`).join(", "))}</p>`
          : ""
      }
    </details>
  </section>
</main>
</body>
</html>
`;

  writeFileSync(htmlPath, html, "utf8");

  const data: MockupCommandOutput = {
    ok: true,
    runId: artifact.runId,
    slug: artifact.slug,
    verified: artifact.verified,
    htmlPath,
    heroEvidenceCount: heroBlocks.length,
    hasInteractiveScrubber: scrubber.hasScrubber,
  };

  return {
    exitCode: 0,
    text: `Generated Science Mockup [${artifact.verified ? "VERIFIED" : "DRAFT"}] -> ${htmlPath}\n`,
    data,
  };
}

/**
 * Generate a Side-by-Side Competing Hypothesis Comparison Card (`bcas mockup --compare runA runB`)
 * with equation diff, automated top subgroup divergences, overlay SVG, and discriminating-test callout.
 */
export function runMockupCompareCommand(options: MockupCompareCommandOptions): {
  readonly exitCode: number;
  readonly text: string;
  readonly data: MockupCompareCommandOutput;
} {
  const ws = options.workspace;
  const artA = loadLedgerArtifact(options.runRefA, ws);
  const artB = loadLedgerArtifact(options.runRefB, ws);
  const strataPreset: WorldStratumPreset = options.strataPreset ?? "age_bands";
  const replayN = Math.min(artA.populationN, artB.populationN, 10_000);
  const seed = artA.seed;

  const baseSettings = createDefaultSettings();
  const baseWorld = runWorld({
    ...baseSettings.world,
    p: { ...baseSettings.world.p, N: replayN, seed },
  });

  const settingsA = applySettingsPatch(createDefaultSettings(), artA.configPatch, replayN);
  settingsA.world.p.seed = seed;
  const worldA = runWorld(settingsA.world, ws ? { chainRegistry: ws.chainRegistry } : undefined);

  const settingsB = applySettingsPatch(createDefaultSettings(), artB.configPatch, replayN);
  settingsB.world.p.seed = seed;
  const worldB = runWorld(settingsB.world, ws ? { chainRegistry: ws.chainRegistry } : undefined);

  const baseVsA = compareWorlds(baseWorld, worldA, { strataPreset, includeScorecard: false });
  const baseVsB = compareWorlds(baseWorld, worldB, { strataPreset, includeScorecard: false });
  const aVsB = compareWorlds(worldA, worldB, { strataPreset, includeScorecard: false });
  const aVsBApoe = compareWorlds(worldA, worldB, { strataPreset: "apoe", includeScorecard: false });

  // Automated Top Subgroup x Phenotype Divergence Finder
  const candidates: TopDivergenceItem[] = [];
  const allStrata = [aVsB.overall, ...aVsB.strata, ...aVsBApoe.strata];
  const metricSpecs: readonly {
    readonly key: "dementiaPct" | "vascularRiskBy60Pct" | "amyloidPosPct" | "meanEpisodic";
    readonly label: string;
    readonly unit: string;
    readonly weight: number;
  }[] = [
    { key: "dementiaPct", label: "Dementia Prevalence", unit: "%", weight: 1 },
    { key: "vascularRiskBy60Pct", label: "Age-60 Vascular Risk", unit: "%", weight: 1 },
    { key: "amyloidPosPct", label: "Amyloid+ Prevalence", unit: "%", weight: 0.8 },
    { key: "meanEpisodic", label: "Mean Episodic Memory", unit: "SD", weight: 10 },
  ];
  for (const st of allStrata) {
    for (const ms of metricSpecs) {
      const vA = st.baseline[ms.key];
      const vB = st.candidate[ms.key];
      if (vA === null || vB === null || !Number.isFinite(vA) || !Number.isFinite(vB)) continue;
      const d = vB - vA;
      candidates.push({
        stratumId: st.id,
        stratumLabel: st.label,
        metric: ms.label,
        unit: ms.unit,
        valueA: Number(vA.toFixed(ms.unit === "SD" ? 3 : 2)),
        valueB: Number(vB.toFixed(ms.unit === "SD" ? 3 : 2)),
        deltaBMinusA: Number(d.toFixed(ms.unit === "SD" ? 3 : 2)),
        absDelta: Math.abs(d) * ms.weight,
      });
    }
  }
  const topDivergences = candidates.toSorted((x, y) => y.absDelta - x.absDelta).slice(0, 3);

  // Active equations diff (only rules differing between A and B)
  const eqLinesA = new Set(artA.equations.chains.filter((c) => c.active).flatMap((c) => c.lines));
  const eqLinesB = new Set(artB.equations.chains.filter((c) => c.active).flatMap((c) => c.lines));
  const onlyInA = [...eqLinesA].filter((l) => !eqLinesB.has(l));
  const onlyInB = [...eqLinesB].filter((l) => !eqLinesA.has(l));

  const overlayDemSvg = renderDualHypothesisOverlaySvg(
    `Competing Hypotheses Overlay by ${strataPreset} — Dementia Prevalence`,
    artA.slug,
    artB.slug,
    baseVsA.strata,
    baseVsB.strata,
    "dementiaPct",
    "%",
  );
  const overlayMemSvg = renderDualHypothesisOverlaySvg(
    `Competing Hypotheses Overlay by ${strataPreset} — Episodic Memory`,
    artA.slug,
    artB.slug,
    baseVsA.strata,
    baseVsB.strata,
    "meanEpisodic",
    "SD",
  );

  const scDiff = diffScorecards(artA.scorecard, artB.scorecard);
  const top1 = topDivergences[0];
  const discriminatingText = top1
    ? `Largest predicted separation occurs in ${top1.stratumLabel} on ${top1.metric}: Hypothesis A (${artA.slug}) predicts ${top1.valueA}${top1.unit} vs. Hypothesis B (${artB.slug}) predicting ${top1.valueB}${top1.unit} (${fmtDelta(top1.deltaBMinusA, top1.unit === "SD" ? 3 : 2, top1.unit)}). Targeting empirical data in ${top1.stratumLabel} is the highest-leverage test to falsify one mechanism.`
    : "Hypotheses A and B produce nearly identical trajectories across all tested strata; inspect longitudinal follow-up or interventional counterfactuals to separate them.";

  const ledgerDir = resolveLedgerDir(ws);
  const outDir = options.outDir
    ? resolve(options.outDir)
    : join(ledgerDir, "mockups", `compare-${artA.slug}-vs-${artB.slug}`);
  mkdirSync(outDir, { recursive: true });
  const htmlPath = join(outDir, "index.html");

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>BCAS Competing Hypotheses: ${escapeHtml(artA.slug)} vs. ${escapeHtml(artB.slug)}</title>
<style>${SHARED_CSS}</style>
</head>
<body>
<main>
  <div class="banner banner-compare">COMPETING HYPOTHESES COMPARISON &mdash; ${escapeHtml(artA.slug)} (${artA.passCount}/${artA.totalCount} PASS) vs. ${escapeHtml(artB.slug)} (${artB.passCount}/${artB.totalCount} PASS) | N=${replayN.toLocaleString("en-US")}, seed=${seed}</div>

  <div class="split-2">
    <section class="card" style="border-top:4px solid #0072B2">
      <h2>Hypothesis A: ${escapeHtml(artA.slug)}</h2>
      <p><strong>Claim:</strong> ${escapeHtml(artA.hypothesis ?? "(none recorded)")}</p>
      <p class="meta"><span>Run: ${escapeHtml(artA.runId)}</span><span>Scorecard: <strong>${artA.passCount}/${artA.totalCount} PASS</strong></span></p>
    </section>
    <section class="card" style="border-top:4px solid #D55E00">
      <h2>Hypothesis B: ${escapeHtml(artB.slug)}</h2>
      <p><strong>Claim:</strong> ${escapeHtml(artB.hypothesis ?? "(none recorded)")}</p>
      <p class="meta"><span>Run: ${escapeHtml(artB.runId)}</span><span>Scorecard: <strong>${artB.passCount}/${artB.totalCount} PASS</strong></span></p>
    </section>
  </div>

  <section class="card hero-card">
    <h2>Where Do They Diverge Most? (Top Predicted Separations)</h2>
    <table>
      <thead><tr><th>Subgroup Stratum</th><th>Metric</th><th>Hypothesis A (${escapeHtml(artA.slug)})</th><th>Hypothesis B (${escapeHtml(artB.slug)})</th><th>B &minus; A</th></tr></thead>
      <tbody>
        ${topDivergences
          .map(
            (d) =>
              `<tr><td>${escapeHtml(d.stratumLabel)}</td><td>${escapeHtml(d.metric)}</td><td>${d.valueA}${escapeHtml(d.unit)}</td><td>${d.valueB}${escapeHtml(d.unit)}</td><td><strong>${fmtDelta(d.deltaBMinusA, d.unit === "SD" ? 3 : 2, d.unit)}</strong></td></tr>`,
          )
          .join("\n        ")}
      </tbody>
    </table>
    <div class="callout"><strong>Discriminating Experiment:</strong> ${escapeHtml(discriminatingText)}</div>
  </section>

  <section class="card svg-grid">
    <h2>Dual-Hypothesis Overlay Charts</h2>
    ${overlayDemSvg ? `<div>${overlayDemSvg}</div>` : ""}
    ${overlayMemSvg ? `<div>${overlayMemSvg}</div>` : ""}
  </section>

  <section class="card">
    <h2>Active Equations Diff (Rules Unique to Each Hypothesis)</h2>
    <div class="split-2">
      <div>
        <h3>Only in A (${escapeHtml(artA.slug)})</h3>
        ${onlyInA.length === 0 ? "<p>No unique active equation lines.</p>" : `<ul>${onlyInA.map((l) => `<li><code>${escapeHtml(l)}</code></li>`).join("")}</ul>`}
      </div>
      <div>
        <h3>Only in B (${escapeHtml(artB.slug)})</h3>
        ${onlyInB.length === 0 ? "<p>No unique active equation lines.</p>" : `<ul>${onlyInB.map((l) => `<li><code>${escapeHtml(l)}</code></li>`).join("")}</ul>`}
      </div>
    </div>
  </section>

  <section class="card">
    <h2>Reality Check Scorecard: A vs. B</h2>
    <table>
      <thead><tr><th>Check</th><th>Hypothesis A</th><th>Hypothesis B</th><th>Delta (B &minus; A)</th><th>Transition</th></tr></thead>
      <tbody>
        ${scDiff.items
          .map(
            (it) =>
              `<tr><td><code>${escapeHtml(it.id)}</code></td><td>${fmtNum(it.baselineValue, 3)}</td><td>${fmtNum(it.candidateValue, 3)}</td><td>${fmtDelta(it.delta, 3)}</td><td>${escapeHtml(it.transition)}</td></tr>`,
          )
          .join("\n        ")}
      </tbody>
    </table>
  </section>
</main>
</body>
</html>
`;

  writeFileSync(htmlPath, html, "utf8");

  return {
    exitCode: 0,
    text: `Generated Competing Hypotheses Mockup (${artA.slug} vs ${artB.slug}) -> ${htmlPath}\n`,
    data: {
      ok: true,
      runA: { runId: artA.runId, slug: artA.slug, passCount: artA.passCount },
      runB: { runId: artB.runId, slug: artB.slug, passCount: artB.passCount },
      htmlPath,
      topDivergences,
    },
  };
}

export { existsSync };
