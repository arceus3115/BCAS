import {
  applyBehavioralFloor,
  COHORT_CURVE_MAP,
  COHORT_YEARS,
  type CohortCurveKey,
  type CohortSexCurve,
  MEASUREMENT_PHENOTYPE_SPECS,
  type PhenotypeId,
  type RealityCheckEntry,
  type RealityCheckScorecard,
} from "@bcas/core";
import { CB_CSS, CB_TRACK_COLORS } from "./palette.ts";
import type {
  AggregateCausalPayload,
  AggregateChainId,
  AggregatePhenoKey,
  AnalysisColorMode,
  AnalysisScatterPoint,
  EvaluateLifePayload,
  LifeEventMarker,
  LifePoint,
  RunPipelinePayload,
  WorldPopulationCurves,
} from "./protocol.ts";

function escapeXml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function fmtCoord(n: number): string {
  if (!Number.isFinite(n)) return "0";
  return Number(n.toFixed(2)).toString();
}

function fmtMetric(value: number | null, unit: string): string {
  if (value === null || !Number.isFinite(value)) return "N/A";
  const decimals = unit === "r" ? 3 : unit === "yrs" ? 1 : 2;
  const suffix = unit === "r" ? "" : unit === "%" ? "%" : unit ? ` ${unit}` : "";
  return `${value.toFixed(decimals)}${suffix}`;
}

function statusColors(entry: RealityCheckEntry): {
  readonly badgeBg: string;
  readonly badgeFg: string;
  readonly dotFill: string;
  readonly label: string;
} {
  if (entry.status === "pass") {
    return {
      badgeBg: CB_CSS.passBg,
      badgeFg: CB_CSS.passText,
      dotFill: CB_CSS.teal,
      label: "PASS",
    };
  }
  if (entry.status === "warn") {
    return {
      badgeBg: CB_CSS.warnBg,
      badgeFg: CB_CSS.warnText,
      dotFill: CB_CSS.amber,
      label: "WARN",
    };
  }
  return {
    badgeBg: CB_CSS.dangerBg,
    badgeFg: CB_CSS.dangerText,
    dotFill: CB_CSS.vermilion,
    label: "FAIL",
  };
}

/**
 * Pure SVG interval plot across all 12 empirical Reality Checks showing simulated points,
 * published empirical references, target acceptance bands, and pass/warn/fail badges.
 */
export function renderRealityChecksChartSvg(scorecard: RealityCheckScorecard): string {
  const width = 1040;
  const headerH = 88;
  const rowH = 44;
  const footerH = 54;
  const rows = scorecard.checks.length;
  const height = headerH + rows * rowH + footerH;

  const plotX = 370;
  const plotW = 330;
  const rightColX = 720;
  const normMin = -0.5;
  const normMax = 1.5;

  const toPlotX = (norm: number): number => {
    const clamped = Math.max(normMin, Math.min(normMax, norm));
    return plotX + ((clamped - normMin) / (normMax - normMin)) * plotW;
  };

  const targetLeftX = toPlotX(0);
  const targetRightX = toPlotX(1);
  const midTickX = toPlotX(0.5);

  const warnCount = scorecard.checks.filter((c) => c.status === "warn").length;
  const failCount = scorecard.checks.filter((c) => c.status === "fail").length;
  const subtitle =
    `N=${scorecard.count.toLocaleString("en-US")} | seed=${scorecard.seed} | ` +
    `studyYear=${scorecard.studyYear} | ${scorecard.passCount}/${scorecard.totalCount} PASS` +
    (warnCount > 0 ? ` | ${warnCount} WARN` : "") +
    (failCount > 0 ? ` | ${failCount} FAIL` : "");

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Reality Checks Interval Chart">`,
    `<title>${escapeXml(`BCAS Reality Checks Scorecard: ${scorecard.passCount} of ${scorecard.totalCount} passing`)}</title>`,
    `<rect width="${width}" height="${height}" rx="10" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" />`,
    `<text x="24" y="34" font-family="system-ui, -apple-system, sans-serif" font-size="17" font-weight="700" fill="var(--svg-text, #0f172a)">Empirical Reality Checks Interval Chart</text>`,
    `<text x="24" y="54" font-family="system-ui, -apple-system, sans-serif" font-size="12" fill="var(--svg-muted, #475569)">${escapeXml(subtitle)}</text>`,
    `<text x="24" y="78" font-family="system-ui, -apple-system, sans-serif" font-size="11" font-weight="700" fill="var(--svg-muted, #475569)">BENCHMARK / SOURCE</text>`,
    `<text x="${fmtCoord(plotX + plotW / 2)}" y="78" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="11" font-weight="700" fill="var(--svg-muted, #475569)">NORMALIZED TARGET BAND [0..1]</text>`,
    `<text x="${rightColX}" y="78" font-family="system-ui, -apple-system, sans-serif" font-size="11" font-weight="700" fill="var(--svg-muted, #475569)">SIMULATED VS REF</text>`,
    `<rect x="${fmtCoord(targetLeftX)}" y="${headerH}" width="${fmtCoord(targetRightX - targetLeftX)}" height="${rows * rowH}" fill="var(--svg-band, #e3f5f0)" opacity="0.88" />`,
    `<line x1="${fmtCoord(targetLeftX)}" y1="${headerH}" x2="${fmtCoord(targetLeftX)}" y2="${headerH + rows * rowH}" stroke="${CB_CSS.teal}" stroke-dasharray="4 3" stroke-width="1.2" />`,
    `<line x1="${fmtCoord(targetRightX)}" y1="${headerH}" x2="${fmtCoord(targetRightX)}" y2="${headerH + rows * rowH}" stroke="${CB_CSS.teal}" stroke-dasharray="4 3" stroke-width="1.2" />`,
    `<line x1="${fmtCoord(midTickX)}" y1="${headerH}" x2="${fmtCoord(midTickX)}" y2="${headerH + rows * rowH}" stroke="var(--svg-border, #cbd5e1)" stroke-width="1" />`,
  ];

  for (let i = 0; i < scorecard.checks.length; i++) {
    const check = scorecard.checks[i];
    if (!check) continue;
    const yTop = headerH + i * rowH;
    const yMid = yTop + rowH / 2;
    const palette = statusColors(check);
    const span = check.max - check.min;

    if (i % 2 === 1) {
      parts.push(
        `<rect x="16" y="${yTop}" width="${width - 32}" height="${rowH}" fill="var(--svg-stripe, #f8fafc)" opacity="0.6" />`,
      );
    }
    parts.push(
      `<line x1="16" y1="${yTop}" x2="${width - 16}" y2="${yTop}" stroke="var(--svg-border, #e2e8f0)" stroke-width="1" />`,
      `<text x="24" y="${fmtCoord(yMid - 3)}" font-family="system-ui, -apple-system, sans-serif" font-size="12" font-weight="600" fill="var(--svg-text, #0f172a)">${escapeXml(`${i + 1}. ${check.label}`)}</text>`,
      `<text x="38" y="${fmtCoord(yMid + 12)}" font-family="system-ui, -apple-system, sans-serif" font-size="10.5" fill="var(--svg-muted, #64748b)">${escapeXml(`${check.source ?? ""} (n=${check.sampleSize.toLocaleString("en-US")})`)}</text>`,
      `<line x1="${plotX}" y1="${fmtCoord(yMid)}" x2="${plotX + plotW}" y2="${fmtCoord(yMid)}" stroke="var(--svg-border, #cbd5e1)" stroke-width="1.5" />`,
    );

    if (span > 0) {
      const refNorm = (check.reference - check.min) / span;
      const refX = toPlotX(refNorm);
      parts.push(
        `<polygon points="${fmtCoord(refX)},${fmtCoord(yMid - 5.5)} ${fmtCoord(refX + 5.5)},${fmtCoord(yMid)} ${fmtCoord(refX)},${fmtCoord(yMid + 5.5)} ${fmtCoord(refX - 5.5)},${fmtCoord(yMid)}" fill="#ffffff" stroke="#334155" stroke-width="1.6" />`,
      );
      if (check.simulated !== null && Number.isFinite(check.simulated)) {
        const simNorm = (check.simulated - check.min) / span;
        const simX = toPlotX(simNorm);
        parts.push(
          `<circle cx="${fmtCoord(simX)}" cy="${fmtCoord(yMid)}" r="5.5" fill="${palette.dotFill}" stroke="#ffffff" stroke-width="1.4" />`,
        );
      }
    }

    const simTxt = fmtMetric(check.simulated, check.unit ?? "");
    const refTxt = fmtMetric(check.reference, check.unit ?? "");
    const badgeX = width - 74;
    parts.push(
      `<text x="${rightColX}" y="${fmtCoord(yMid - 3)}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11.5" fill="var(--svg-text, #1e293b)">${escapeXml(`${simTxt} (ref ${refTxt})`)}</text>`,
      `<text x="${rightColX}" y="${fmtCoord(yMid + 12)}" font-family="system-ui, -apple-system, sans-serif" font-size="10.5" fill="var(--svg-muted, #64748b)">${escapeXml(`Target: ${check.target}`)}</text>`,
      `<rect x="${badgeX}" y="${fmtCoord(yMid - 10)}" width="50" height="20" rx="5" fill="${palette.badgeBg}" />`,
      `<text x="${badgeX + 25}" y="${fmtCoord(yMid + 3.5)}" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="10.5" font-weight="700" fill="${palette.badgeFg}">${palette.label}</text>`,
    );
  }

  const yBottom = headerH + rows * rowH;
  const legendY = yBottom + 28;
  parts.push(
    `<line x1="16" y1="${yBottom}" x2="${width - 16}" y2="${yBottom}" stroke="var(--svg-border, #cbd5e1)" stroke-width="1" />`,
    `<text x="${fmtCoord(targetLeftX)}" y="${yBottom + 14}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10" fill="var(--svg-muted, #64748b)">Min (0)</text>`,
    `<text x="${fmtCoord(midTickX)}" y="${yBottom + 14}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10" fill="var(--svg-muted, #64748b)">Mid (0.5)</text>`,
    `<text x="${fmtCoord(targetRightX)}" y="${yBottom + 14}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10" fill="var(--svg-muted, #64748b)">Max (1)</text>`,
    `<polygon points="30,${legendY - 4.5} 34.5,${legendY} 30,${legendY + 4.5} 25.5,${legendY}" fill="#ffffff" stroke="#334155" stroke-width="1.5" />`,
    `<text x="42" y="${legendY + 4}" font-family="system-ui, sans-serif" font-size="11" fill="var(--svg-muted, #475569)">Empirical Ref</text>`,
    `<circle cx="145" cy="${legendY}" r="5" fill="${CB_CSS.teal}" />`,
    `<text x="155" y="${legendY + 4}" font-family="system-ui, sans-serif" font-size="11" fill="var(--svg-muted, #475569)">Pass</text>`,
    `<circle cx="205" cy="${legendY}" r="5" fill="${CB_CSS.amber}" />`,
    `<text x="215" y="${legendY + 4}" font-family="system-ui, sans-serif" font-size="11" fill="var(--svg-muted, #475569)">Known Puzzle / Warn</text>`,
    `<circle cx="355" cy="${legendY}" r="5" fill="${CB_CSS.vermilion}" />`,
    `<text x="365" y="${legendY + 4}" font-family="system-ui, sans-serif" font-size="11" fill="var(--svg-muted, #475569)">Fail</text>`,
    "</svg>",
  );

  return parts.join("\n");
}

function buildPolyline(points: readonly { readonly x: number; readonly y: number }[]): string {
  return points.map((pt) => `${fmtCoord(pt.x)},${fmtCoord(pt.y)}`).join(" ");
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function markerStrokeColor(kind: LifeEventMarker["kind"]): string {
  switch (kind) {
    case "vascular":
    case "wmh":
    case "amyloid":
    case "late":
      return CB_CSS.amber;
    case "stroke":
    case "tau":
      return CB_CSS.vermilion;
    case "lewy":
    case "ftld":
      return CB_CSS.purple;
    case "hippKnee":
      return CB_CSS.teal;
    case "mci":
      return CB_CSS.sky;
    case "dementia":
    case "cdr1":
    case "cdr2":
    case "cdr3":
      return CB_CSS.vermilion;
    case "superAger":
      return CB_CSS.teal;
    case "studyYear":
      return CB_CSS.blue;
    case "terminal":
      return CB_CSS.purple;
    case "death":
      return CB_CSS.slate;
  }
}

function niceLinearTicks(lo: number, hi: number, targetCount: number): number[] {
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

export type LifeTrackKey = "globalCog" | PhenotypeId;

interface LifeTrackSpec {
  readonly key: LifeTrackKey;
  readonly shortLabel: string;
  readonly label: string;
  readonly color: string;
  readonly dashed: boolean;
  readonly normalize: (pt: LifePoint, hippBase: number, wbBase: number, tivMl: number) => number;
}

export const LIFE_TRACK_SPECS: readonly LifeTrackSpec[] = [
  {
    key: "globalCog",
    shortLabel: "Global g",
    label: "Global cog g ([-4, +2] SD)",
    color: CB_TRACK_COLORS.globalCog,
    dashed: false,
    normalize: (pt) => (pt.globalCog + 4) / 6,
  },
  {
    key: "mem",
    shortLabel: "Memory",
    label: "Episodic mem ([-4, +2] SD)",
    color: CB_TRACK_COLORS.mem,
    dashed: true,
    normalize: (pt) => (pt.mem + 4) / 6,
  },
  {
    key: "sem",
    shortLabel: "Semantic",
    label: "Semantic mem ([-4, +2] SD)",
    color: CB_TRACK_COLORS.sem,
    dashed: false,
    normalize: (pt) => (pt.sem + 4) / 6,
  },
  {
    key: "spd",
    shortLabel: "Speed",
    label: "Processing speed ([-4, +2] SD)",
    color: CB_TRACK_COLORS.spd,
    dashed: true,
    normalize: (pt) => (pt.spd + 4) / 6,
  },
  {
    key: "exe",
    shortLabel: "Executive",
    label: "Executive fn ([-4, +2] SD)",
    color: CB_TRACK_COLORS.exe,
    dashed: false,
    normalize: (pt) => (pt.exe + 4) / 6,
  },
  {
    key: "mot",
    shortLabel: "Motivation",
    label: "Motivation ([-4, +2] SD)",
    color: CB_TRACK_COLORS.mot,
    dashed: true,
    normalize: (pt) => (pt.mot + 4) / 6,
  },
  {
    key: "mmse",
    shortLabel: "MMSE",
    label: "MMSE ([0, 30] pts)",
    color: CB_TRACK_COLORS.mmse,
    dashed: false,
    normalize: (pt) => pt.mmse / 30,
  },
  {
    key: "cdr",
    shortLabel: "CDR-SB",
    label: "CDR-SB ([0, 18] pts)",
    color: CB_TRACK_COLORS.cdr,
    dashed: true,
    normalize: (pt) => pt.cdrSb / 18,
  },
  {
    key: "amy",
    shortLabel: "Amyloid",
    label: "Amyloid PET ([0, 120] CL)",
    color: CB_TRACK_COLORS.amy,
    dashed: false,
    normalize: (pt) => pt.amyloidCl / 120,
  },
  {
    key: "tau",
    shortLabel: "Tau PET",
    label: "Tau PET ([1.0, 2.4] SUVR)",
    color: CB_TRACK_COLORS.tau,
    dashed: false,
    normalize: (pt) => (pt.tauSuvr - 1.0) / 1.4,
  },
  {
    key: "ptau",
    shortLabel: "pTau217",
    label: "Plasma pTau217 ([0, 3.0] pg/mL)",
    color: CB_TRACK_COLORS.ptau,
    dashed: true,
    normalize: (pt) => pt.ptau217 / 3.0,
  },
  {
    key: "hip",
    shortLabel: "Hipp",
    label: "Hippocampus ([60%, 105%] age-40)",
    color: CB_TRACK_COLORS.hip,
    dashed: false,
    normalize: (pt, hippBase) => (pt.hippocampusMl / Math.max(1e-3, hippBase) - 0.6) / 0.45,
  },
  {
    key: "wba",
    shortLabel: "Whole brain",
    label: "Whole brain ([75%, 105%] age-40)",
    color: CB_TRACK_COLORS.wba,
    dashed: true,
    normalize: (pt, _h, wbBase) => (pt.wholeBrainMl / Math.max(1e-3, wbBase) - 0.75) / 0.3,
  },
  {
    key: "ctx",
    shortLabel: "Cortex",
    label: "Cortical thickness ([2.0, 3.2] mm)",
    color: CB_TRACK_COLORS.ctx,
    dashed: false,
    normalize: (pt) => (pt.cortexMm - 2.0) / 1.2,
  },
  {
    key: "wmh",
    shortLabel: "WMH",
    label: "WMH ([0, 50] mL)",
    color: CB_TRACK_COLORS.wmh,
    dashed: true,
    normalize: (pt) => pt.wmhMl / 50,
  },
  {
    key: "tiv",
    shortLabel: "TIV",
    label: "TIV ([1000, 2000] mL)",
    color: CB_TRACK_COLORS.tiv,
    dashed: true,
    normalize: (_pt, _h, _w, tivMl) => (tivMl - 1000) / 1000,
  },
];

const DEFAULT_LIFE_TRACK_KEYS: readonly LifeTrackKey[] = [
  "globalCog",
  "mem",
  "amy",
  "tau",
  "hip",
  "wba",
];

/**
 * Pure SVG normalized life-course trajectory chart across ages `40..death`
 * with vertical life-event markers (`Aβ+`, `tau+`, `MCI`, `Dementia`, `Terminal`, `Death`).
 */
export function renderLifeTrajectorySvg(
  life: EvaluateLifePayload,
  activeTrackKeys?: readonly LifeTrackKey[],
): string {
  const keysToShow =
    activeTrackKeys && activeTrackKeys.length > 0 ? activeTrackKeys : DEFAULT_LIFE_TRACK_KEYS;
  const keySet = new Set<LifeTrackKey>(keysToShow);
  const selectedSpecs = LIFE_TRACK_SPECS.filter((t) => keySet.has(t.key));
  const tracksToRender = selectedSpecs.length > 0 ? selectedSpecs : LIFE_TRACK_SPECS.slice(0, 1);

  const legendRows = Math.max(2, Math.ceil(tracksToRender.length / 3));
  const width = 960;
  const height = 398 + legendRows * 16;
  const padL = 74;
  const padR = 28;
  const padT = 84;
  const padB = 40 + legendRows * 16;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const firstAge = life.points[0]?.age ?? 40;
  const lastPointAge = life.points[life.points.length - 1]?.age ?? 90;
  const minAge = Math.min(40, firstAge);
  const maxAge = Math.max(minAge + 5, life.deathAge ?? lastPointAge, lastPointAge);

  const toX = (age: number): number => {
    return padL + ((age - minAge) / (maxAge - minAge)) * plotW;
  };
  const toY = (norm: number): number => {
    return padT + (1 - clamp01(norm)) * plotH;
  };

  // Normalize heterogeneous biological units cleanly onto [0..1] display tracks
  const hippBase = life.points[0]?.hippocampusMl ?? 8;
  const wbBase = life.points[0]?.wholeBrainMl ?? 1200;

  const subtitle =
    `Person #${life.personId} (${life.sex}, born ${life.birthYear}, ${life.apoeLabel}, ` +
    `${life.educationYears.toFixed(1)}y edu, TIV ${Math.round(life.tivMl)} mL)` +
    (life.deathAge !== null
      ? ` — Death age ${life.deathAge.toFixed(1)}`
      : " — Living through max age");

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Life in detail normalized trajectory chart">`,
    `<title>${escapeXml(`Life trajectory for simulated person ${life.personId}`)}</title>`,
    `<rect width="${width}" height="${height}" rx="10" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" />`,
    `<text x="24" y="32" font-family="system-ui, -apple-system, sans-serif" font-size="16" font-weight="700" fill="var(--svg-text, #0f172a)">Life in Detail — Normalized Trajectory</text>`,
    `<text x="24" y="52" font-family="system-ui, -apple-system, sans-serif" font-size="12" fill="var(--svg-muted, #475569)">${escapeXml(subtitle)}</text>`,
  ];

  // Grid & axes
  for (let tick = 0; tick <= 4; tick++) {
    const norm = tick / 4;
    const y = toY(norm);
    parts.push(
      `<line x1="${padL}" y1="${fmtCoord(y)}" x2="${padL + plotW}" y2="${fmtCoord(y)}" stroke="var(--svg-border, #e2e8f0)" stroke-width="1" />`,
      `<text x="${padL - 10}" y="${fmtCoord(y + 4)}" text-anchor="end" font-family="ui-monospace, monospace" font-size="10.5" fill="var(--svg-muted, #64748b)">${Math.round(norm * 100)}%</text>`,
    );
  }

  for (let ageTick = Math.ceil(minAge / 10) * 10; ageTick <= Math.floor(maxAge); ageTick += 10) {
    const x = toX(ageTick);
    parts.push(
      `<line x1="${fmtCoord(x)}" y1="${padT}" x2="${fmtCoord(x)}" y2="${padT + plotH}" stroke="var(--svg-border, #f1f5f9)" stroke-width="1" />`,
      `<text x="${fmtCoord(x)}" y="${padT + plotH + 18}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10.5" fill="var(--svg-muted, #64748b)">${ageTick}y</text>`,
    );
  }

  parts.push(
    `<rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="var(--svg-border, #94a3b8)" stroke-width="1.2" />`,
    `<text x="${fmtCoord(padL + plotW / 2)}" y="${padT + plotH + 34}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11.5" font-weight="600" fill="var(--svg-muted, #475569)">Age (years)</text>`,
  );

  // Event markers (Aβ+, tau+, MCI, dementia, terminal, death)
  for (let mIdx = 0; mIdx < life.markers.length; mIdx++) {
    const marker = life.markers[mIdx];
    if (!marker) continue;
    if (marker.age < minAge || marker.age > maxAge) continue;
    const x = toX(marker.age);
    const stroke = markerStrokeColor(marker.kind);
    const labelY = padT + 14 + (mIdx % 3) * 14;
    parts.push(
      `<line x1="${fmtCoord(x)}" y1="${padT}" x2="${fmtCoord(x)}" y2="${padT + plotH}" stroke="${stroke}" stroke-dasharray="4 3" stroke-width="1.5" />`,
      `<text x="${fmtCoord(x + 4)}" y="${labelY}" font-family="system-ui, sans-serif" font-size="10.5" font-weight="700" fill="${stroke}">${escapeXml(`${marker.label} ${marker.age.toFixed(1)}y`)}</text>`,
    );
  }

  // Curves
  for (const track of tracksToRender) {
    const coords = life.points.map((pt) => ({
      x: toX(pt.age),
      y: toY(track.normalize(pt, hippBase, wbBase, life.tivMl)),
    }));
    if (coords.length >= 2) {
      const dashAttr = track.dashed ? ' stroke-dasharray="6 4"' : "";
      parts.push(
        `<polyline fill="none" stroke="${track.color}" stroke-width="2.2"${dashAttr} points="${buildPolyline(coords)}" />`,
      );
    }
  }

  // Legend rows
  const legendTopY = padT + plotH + 52;
  const colStep = Math.floor((width - 48) / 3);
  for (let i = 0; i < tracksToRender.length; i++) {
    const track = tracksToRender[i];
    if (!track) continue;
    const col = i % 3;
    const row = Math.floor(i / 3);
    const lx = 26 + col * colStep;
    const ly = legendTopY + row * 16;
    const dashAttr = track.dashed ? ' stroke-dasharray="5 3"' : "";
    parts.push(
      `<line x1="${lx}" y1="${ly}" x2="${lx + 18}" y2="${ly}" stroke="${track.color}" stroke-width="2.4"${dashAttr} />`,
      `<text x="${lx + 24}" y="${ly + 3.5}" font-family="system-ui, sans-serif" font-size="10.5" fill="var(--svg-muted, #475569)">${escapeXml(track.label)}</text>`,
    );
  }

  parts.push("</svg>");
  return parts.join("\n");
}

/**
 * Pure SVG summary chart for Study Pipeline views (`analysis`, `followup`, or `intervention`).
 */
export function renderPipelineSummarySvg(
  pipeline: RunPipelinePayload,
  view: "analysis" | "followup" | "intervention" = "analysis",
): string {
  const width = 880;
  const height = 340;

  if (view === "analysis") {
    const a = pipeline.analysis;
    const rows: readonly {
      readonly label: string;
      readonly r: number | null;
      readonly n: number;
      readonly color: string;
    }[] = [
      {
        label: "True Population (Age-Matched)",
        r: a.truePopulationR,
        n: a.truePopulationN,
        color: CB_CSS.teal,
      },
      { label: "True Selected Sample", r: a.trueSampleR, n: a.trueSampleN, color: CB_CSS.blue },
      {
        label: "Measured Selected Sample",
        r: a.measuredSampleR,
        n: a.measuredSampleN,
        color: CB_CSS.amber,
      },
      ...a.byBiomarkerStatus.measuredBasis.map((sub) => ({
        label: `Measured ${sub.label}`,
        r: sub.r,
        n: sub.n,
        color: CB_CSS.slate,
      })),
    ];

    const plotX = 285;
    const plotW = 420;
    const zeroX = plotX + plotW / 2;
    const headerH = 74;
    const rowH = 38;
    const parts: string[] = [
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Cross-sectional correlation and attenuation chart">`,
      `<title>${escapeXml(`Analysis correlation comparison for ${a.xVar} vs ${a.yVar}`)}</title>`,
      `<rect width="${width}" height="${height}" rx="10" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" />`,
      `<text x="24" y="32" font-family="system-ui, sans-serif" font-size="16" font-weight="700" fill="var(--svg-text, #0f172a)">${escapeXml(`Cross-Sectional Attenuation: ${a.xVar} vs ${a.yVar}`)}</text>`,
      `<text x="24" y="52" font-family="system-ui, sans-serif" font-size="12" fill="var(--svg-muted, #475569)">${escapeXml(`Preset "${pipeline.selection.preset}" (${pipeline.selection.criterionBasis}) | Ages ${a.ageRangeMatched[0]}–${a.ageRangeMatched[1]}`)}</text>`,
      `<line x1="${zeroX}" y1="${headerH - 8}" x2="${zeroX}" y2="${headerH + rows.length * rowH}" stroke="var(--svg-border, #94a3b8)" stroke-dasharray="3 3" />`,
      `<text x="${plotX}" y="${headerH + rows.length * rowH + 18}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10.5" fill="var(--svg-muted, #64748b)">-1.0</text>`,
      `<text x="${zeroX}" y="${headerH + rows.length * rowH + 18}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10.5" fill="var(--svg-muted, #64748b)">0.0</text>`,
      `<text x="${plotX + plotW}" y="${headerH + rows.length * rowH + 18}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10.5" fill="var(--svg-muted, #64748b)">+1.0</text>`,
    ];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row) continue;
      const y = headerH + i * rowH;
      const barY = y + 10;
      parts.push(
        `<text x="24" y="${y + 23}" font-family="system-ui, sans-serif" font-size="12" font-weight="600" fill="var(--svg-text, #0f172a)">${escapeXml(row.label)}</text>`,
      );
      if (row.r !== null && Number.isFinite(row.r)) {
        const clampedR = Math.max(-1, Math.min(1, row.r));
        const endX = zeroX + clampedR * (plotW / 2);
        const barX = Math.min(zeroX, endX);
        const barW = Math.max(2, Math.abs(endX - zeroX));
        parts.push(
          `<rect x="${fmtCoord(barX)}" y="${barY}" width="${fmtCoord(barW)}" height="16" rx="4" fill="${row.color}" opacity="0.88" />`,
        );
      }
      const rTxt = row.r !== null && Number.isFinite(row.r) ? `r=${row.r.toFixed(3)}` : "r=N/A";
      parts.push(
        `<text x="${plotX + plotW + 18}" y="${y + 23}" font-family="ui-monospace, monospace" font-size="11.5" fill="var(--svg-text, #1e293b)">${escapeXml(`${rTxt} (n=${row.n})`)}</text>`,
      );
    }

    parts.push("</svg>");
    return parts.join("\n");
  }

  // Longitudinal line chart (Follow-up OR Intervention)
  const padL = 72;
  const padR = 28;
  const padT = 76;
  const padB = 64;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const series: {
    readonly label: string;
    readonly color: string;
    readonly dashed: boolean;
    readonly pts: readonly { readonly x: number; readonly y: number }[];
  }[] = [];
  let title = "";
  let subtitle = "";

  if (view === "followup") {
    const f = pipeline.followup;
    title = `Follow-up Longitudinal Slopes (${f.outcome})`;
    subtitle = `Measured slope=${f.meanMeasuredSlope.toFixed(4)}/y | True attended=${f.meanTrueAttendedSlope.toFixed(4)}/y | True alive=${f.meanTrueAllAliveSlope.toFixed(4)}/y | Attendance=${f.attendanceRatePct.toFixed(1)}%`;
    series.push(
      {
        label: "True (All Alive)",
        color: CB_CSS.teal,
        dashed: false,
        pts: f.meanByVisit
          .filter((v) => Number.isFinite(v.meanTrueAllAlive))
          .map((v) => ({ x: v.yearsFromEntry, y: v.meanTrueAllAlive })),
      },
      {
        label: "True (Attended)",
        color: CB_CSS.blue,
        dashed: true,
        pts: f.meanByVisit
          .filter((v) => Number.isFinite(v.meanTrueAttended))
          .map((v) => ({ x: v.yearsFromEntry, y: v.meanTrueAttended })),
      },
      {
        label: "Measured (Practice + Error)",
        color: CB_CSS.vermilion,
        dashed: false,
        pts: f.meanByVisit
          .filter((v) => Number.isFinite(v.meanMeasured))
          .map((v) => ({ x: v.yearsFromEntry, y: v.meanMeasured })),
      },
    );
  } else {
    const iv = pipeline.intervention;
    title = `Intervention Trial (${iv.kind}, ${iv.efficacy}${iv.kind === "sleep" || iv.kind === "eng" ? " SD" : "%"}) — ${iv.outcome}`;
    const pTxt = iv.welchPValue !== null ? iv.welchPValue.toExponential(2) : "N/A";
    const tTxt = iv.welchTStat !== null ? iv.welchTStat.toFixed(2) : "N/A";
    subtitle = `Treated=${iv.treatedCount}, Control=${iv.controlCount} | Welch t=${tTxt}, p=${pTxt} | Counterfactual Δtrue=${iv.counterfactualMeanDiffTrue.toFixed(4)}/y`;
    series.push(
      {
        label: "Treated (Observed)",
        color: CB_CSS.blue,
        dashed: false,
        pts: iv.meanByVisit
          .filter((v) => Number.isFinite(v.meanTreatedObserved))
          .map((v) => ({ x: v.yearsFromEntry, y: v.meanTreatedObserved })),
      },
      {
        label: "Control (Observed)",
        color: CB_CSS.vermilion,
        dashed: false,
        pts: iv.meanByVisit
          .filter((v) => Number.isFinite(v.meanControlObserved))
          .map((v) => ({ x: v.yearsFromEntry, y: v.meanControlObserved })),
      },
      {
        label: "Treated Counterfactual (Untreated True)",
        color: CB_CSS.teal,
        dashed: true,
        pts: iv.meanByVisit
          .filter((v) => Number.isFinite(v.meanCounterfactualTrue))
          .map((v) => ({ x: v.yearsFromEntry, y: v.meanCounterfactualTrue })),
      },
    );
  }

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const s of series) {
    for (const pt of s.pts) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
  }
  if (!Number.isFinite(minX) || maxX <= minX) {
    minX = 0;
    maxX = 6;
  }
  if (!Number.isFinite(minY) || maxY <= minY) {
    minY = -1;
    maxY = 1;
  } else {
    const pad = (maxY - minY) * 0.12;
    minY -= pad;
    maxY += pad;
  }

  const toX = (x: number): number => padL + ((x - minX) / (maxX - minX)) * plotW;
  const toY = (y: number): number => padT + (1 - (y - minY) / (maxY - minY)) * plotH;

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${escapeXml(title)}">`,
    `<title>${escapeXml(title)}</title>`,
    `<rect width="${width}" height="${height}" rx="10" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" />`,
    `<text x="24" y="32" font-family="system-ui, sans-serif" font-size="16" font-weight="700" fill="var(--svg-text, #0f172a)">${escapeXml(title)}</text>`,
    `<text x="24" y="52" font-family="system-ui, sans-serif" font-size="11.5" fill="var(--svg-muted, #475569)">${escapeXml(subtitle)}</text>`,
    `<rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="var(--svg-border, #94a3b8)" stroke-width="1.2" />`,
  ];

  for (let i = 0; i <= 4; i++) {
    const frac = i / 4;
    const val = minY + frac * (maxY - minY);
    const y = toY(val);
    parts.push(
      `<line x1="${padL}" y1="${fmtCoord(y)}" x2="${padL + plotW}" y2="${fmtCoord(y)}" stroke="var(--svg-border, #e2e8f0)" stroke-width="1" />`,
      `<text x="${padL - 8}" y="${fmtCoord(y + 4)}" text-anchor="end" font-family="ui-monospace, monospace" font-size="10.5" fill="var(--svg-muted, #64748b)">${val.toFixed(2)}</text>`,
    );
  }

  for (let i = 0; i <= 4; i++) {
    const frac = i / 4;
    const xVal = minX + frac * (maxX - minX);
    const x = toX(xVal);
    parts.push(
      `<text x="${fmtCoord(x)}" y="${padT + plotH + 18}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10.5" fill="var(--svg-muted, #64748b)">${xVal.toFixed(1)}y</text>`,
    );
  }

  for (const s of series) {
    const mapped = s.pts.map((pt) => ({ x: toX(pt.x), y: toY(pt.y) }));
    if (mapped.length >= 2) {
      const dash = s.dashed ? ' stroke-dasharray="6 4"' : "";
      parts.push(
        `<polyline fill="none" stroke="${s.color}" stroke-width="2.4"${dash} points="${buildPolyline(mapped)}" />`,
      );
    }
    for (const pt of mapped) {
      parts.push(
        `<circle cx="${fmtCoord(pt.x)}" cy="${fmtCoord(pt.y)}" r="3.5" fill="${s.color}" />`,
      );
    }
  }

  const ly = height - 16;
  for (let i = 0; i < series.length; i++) {
    const s = series[i];
    if (!s) continue;
    const lx = 26 + i * 280;
    const dash = s.dashed ? ' stroke-dasharray="5 3"' : "";
    parts.push(
      `<line x1="${lx}" y1="${ly}" x2="${lx + 18}" y2="${ly}" stroke="${s.color}" stroke-width="2.4"${dash} />`,
      `<text x="${lx + 24}" y="${ly + 4}" font-family="system-ui, sans-serif" font-size="11" fill="var(--svg-muted, #475569)">${escapeXml(s.label)}</text>`,
    );
  }

  parts.push("</svg>");
  return parts.join("\n");
}

function getPhenoSpec(pheno: PhenotypeId): { readonly label: string; readonly unit: string } {
  const found = MEASUREMENT_PHENOTYPE_SPECS.find((s) => s.key === pheno);
  return found ? { label: found.label, unit: found.unit } : { label: pheno, unit: "" };
}

function computeNiceRange(values: readonly number[]): {
  readonly min: number;
  readonly max: number;
} {
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (const v of values) {
    if (Number.isFinite(v)) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { min: -1, max: 1 };
  if (hi <= lo) return { min: lo - 1, max: hi + 1 };
  const pad = (hi - lo) * 0.08;
  return { min: lo - pad, max: hi + pad };
}

/**
 * Pure SVG age-stratified population phenotype chart (`percentiles` p10–p90 + median/mean,
 * `sex`, `apoe`, or `stage` dementia vs non-demented) across living ages `20..100`.
 */
export function renderWorldPhenotypeByAgeSvg(
  curves: WorldPopulationCurves,
  pheno: PhenotypeId,
  stratify: "percentiles" | "sex" | "apoe" | "stage" = "percentiles",
): string {
  const bins = (curves.byPhenotype[pheno] ?? []).filter((b) => b.n >= 5);
  const spec = getPhenoSpec(pheno);
  const width = 920;
  const height = 360;
  const padL = 70;
  const padR = 26;
  const padT = 68;
  const padB = 58;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const yVals: number[] = [];
  for (const b of bins) {
    if (stratify === "percentiles") {
      yVals.push(b.p10, b.p50, b.p90, b.mean);
    } else if (stratify === "sex") {
      yVals.push(b.meanFemale, b.meanMale);
    } else if (stratify === "apoe") {
      yVals.push(b.meanE4Pos, b.meanE4Neg);
    } else {
      yVals.push(b.meanNonDem, b.meanDem);
    }
  }
  const { min: yMin, max: yMax } = computeNiceRange(yVals);
  const minAge = 20;
  const maxAge = 100;
  const toX = (age: number): number =>
    padL + ((Math.max(minAge, Math.min(maxAge, age)) - minAge) / (maxAge - minAge)) * plotW;
  const toY = (val: number): number => padT + (1 - (val - yMin) / (yMax - yMin)) * plotH;

  const stratLabel =
    stratify === "percentiles"
      ? "Median (p50), Mean & 10th–90th Percentile Band"
      : stratify === "sex"
        ? "Stratified by Sex (Women vs. Men)"
        : stratify === "apoe"
          ? "Stratified by APOE ε4 Carrier Status"
          : "Stratified by Dementia Status (Non-Demented vs. Dementia)";

  const title = `${spec.label} (${spec.unit}) Across Age`;
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${escapeXml(title)}">`,
    `<title>${escapeXml(title)}</title>`,
    `<rect width="${width}" height="${height}" rx="10" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" />`,
    `<text x="24" y="30" font-family="system-ui, sans-serif" font-size="16" font-weight="700" fill="var(--svg-text, #0f172a)">${escapeXml(title)}</text>`,
    `<text x="24" y="49" font-family="system-ui, sans-serif" font-size="12" fill="var(--svg-muted, #475569)">${escapeXml(stratLabel)}</text>`,
    `<rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="var(--svg-border, #94a3b8)" stroke-width="1.2" />`,
  ];

  for (let i = 0; i <= 4; i++) {
    const val = yMin + (i / 4) * (yMax - yMin);
    const y = toY(val);
    const labelTxt = Math.abs(val) >= 100 ? val.toFixed(0) : val.toFixed(2);
    parts.push(
      `<line x1="${padL}" y1="${fmtCoord(y)}" x2="${padL + plotW}" y2="${fmtCoord(y)}" stroke="var(--svg-border, #e2e8f0)" stroke-width="1" />`,
      `<text x="${padL - 8}" y="${fmtCoord(y + 4)}" text-anchor="end" font-family="ui-monospace, monospace" font-size="10.5" fill="var(--svg-muted, #64748b)">${labelTxt}</text>`,
    );
  }
  for (let ageTick = 20; ageTick <= 100; ageTick += 10) {
    const x = toX(ageTick);
    parts.push(
      `<line x1="${fmtCoord(x)}" y1="${padT}" x2="${fmtCoord(x)}" y2="${padT + plotH}" stroke="var(--svg-border, #f1f5f9)" stroke-width="1" />`,
      `<text x="${fmtCoord(x)}" y="${padT + plotH + 17}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10.5" fill="var(--svg-muted, #64748b)">${ageTick}y</text>`,
    );
  }

  const legendItems: {
    readonly label: string;
    readonly color: string;
    readonly dashed?: boolean;
  }[] = [];

  if (stratify === "percentiles") {
    const bandBins = bins.filter((b) => Number.isFinite(b.p10) && Number.isFinite(b.p90));
    if (bandBins.length >= 2) {
      const upper = bandBins.map((b) => `${fmtCoord(toX(b.ageMid))},${fmtCoord(toY(b.p90))}`);
      const lower = bandBins
        .toReversed()
        .map((b) => `${fmtCoord(toX(b.ageMid))},${fmtCoord(toY(b.p10))}`);
      parts.push(
        `<polygon points="${[...upper, ...lower].join(" ")}" fill="${CB_CSS.blue}" opacity="0.16" />`,
      );
    }
    const p50Pts = bins
      .filter((b) => Number.isFinite(b.p50))
      .map((b) => ({ x: toX(b.ageMid), y: toY(b.p50) }));
    const meanPts = bins
      .filter((b) => Number.isFinite(b.mean))
      .map((b) => ({ x: toX(b.ageMid), y: toY(b.mean) }));
    if (p50Pts.length >= 2) {
      parts.push(
        `<polyline fill="none" stroke="${CB_CSS.blue}" stroke-width="2.4" points="${buildPolyline(p50Pts)}" />`,
      );
    }
    if (meanPts.length >= 2) {
      parts.push(
        `<polyline fill="none" stroke="${CB_CSS.teal}" stroke-width="2" stroke-dasharray="6 4" points="${buildPolyline(meanPts)}" />`,
      );
    }
    legendItems.push(
      { label: "Median (p50)", color: CB_CSS.blue },
      { label: "Mean", color: CB_CSS.teal, dashed: true },
      { label: "10th–90th Percentile Band", color: CB_CSS.sky },
    );
  } else {
    const seriesList =
      stratify === "sex"
        ? [
            {
              label: "Women",
              color: CB_CSS.magenta,
              pts: bins
                .filter((b) => Number.isFinite(b.meanFemale))
                .map((b) => ({ x: toX(b.ageMid), y: toY(b.meanFemale) })),
            },
            {
              label: "Men",
              color: CB_CSS.blue,
              pts: bins
                .filter((b) => Number.isFinite(b.meanMale))
                .map((b) => ({ x: toX(b.ageMid), y: toY(b.meanMale) })),
            },
          ]
        : stratify === "apoe"
          ? [
              {
                label: "APOE ε4+",
                color: CB_CSS.vermilion,
                pts: bins
                  .filter((b) => Number.isFinite(b.meanE4Pos))
                  .map((b) => ({ x: toX(b.ageMid), y: toY(b.meanE4Pos) })),
              },
              {
                label: "APOE ε4-",
                color: CB_CSS.teal,
                pts: bins
                  .filter((b) => Number.isFinite(b.meanE4Neg))
                  .map((b) => ({ x: toX(b.ageMid), y: toY(b.meanE4Neg) })),
              },
            ]
          : [
              {
                label: "Non-Demented",
                color: CB_CSS.teal,
                pts: bins
                  .filter((b) => Number.isFinite(b.meanNonDem))
                  .map((b) => ({ x: toX(b.ageMid), y: toY(b.meanNonDem) })),
              },
              {
                label: "Dementia",
                color: CB_CSS.vermilion,
                pts: bins
                  .filter((b) => Number.isFinite(b.meanDem))
                  .map((b) => ({ x: toX(b.ageMid), y: toY(b.meanDem) })),
              },
            ];

    for (const s of seriesList) {
      if (s.pts.length >= 2) {
        parts.push(
          `<polyline fill="none" stroke="${s.color}" stroke-width="2.4" points="${buildPolyline(s.pts)}" />`,
        );
      }
      legendItems.push({ label: s.label, color: s.color });
    }
  }

  const ly = height - 16;
  for (let i = 0; i < legendItems.length; i++) {
    const item = legendItems[i];
    if (!item) continue;
    const lx = 26 + i * 230;
    const dash = item.dashed ? ' stroke-dasharray="5 3"' : "";
    parts.push(
      `<line x1="${lx}" y1="${ly}" x2="${lx + 18}" y2="${ly}" stroke="${item.color}" stroke-width="2.6"${dash} />`,
      `<text x="${lx + 24}" y="${ly + 4}" font-family="system-ui, sans-serif" font-size="11" fill="var(--svg-muted, #475569)">${escapeXml(item.label)}</text>`,
    );
  }

  parts.push("</svg>");
  return parts.join("\n");
}

/**
 * Pure SVG clinical stage & biomarker positivity prevalence across ages `40..100`.
 */
export function renderWorldPrevalenceByAgeSvg(curves: WorldPopulationCurves): string {
  const bins = curves.bins.filter((b) => b.ageMid >= 40 && b.nLiving >= 5);
  const width = 920;
  const height = 360;
  const padL = 62;
  const padR = 26;
  const padT = 68;
  const padB = 58;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const toX = (age: number): number =>
    padL + ((Math.max(40, Math.min(100, age)) - 40) / 60) * plotW;
  const toY = (pct: number): number => padT + (1 - clamp01(pct / 100)) * plotH;

  const series: readonly {
    readonly label: string;
    readonly color: string;
    readonly dashed: boolean;
    readonly read: (b: WorldPopulationCurves["bins"][number]) => number;
  }[] = [
    { label: "Cognitively Unimpaired", color: CB_CSS.teal, dashed: false, read: (b) => b.cuPct },
    { label: "MCI", color: CB_CSS.sky, dashed: false, read: (b) => b.mciPct },
    { label: "Dementia", color: CB_CSS.vermilion, dashed: false, read: (b) => b.demPct },
    { label: "Amyloid+ (≥20 CL)", color: CB_CSS.amber, dashed: true, read: (b) => b.amyPosPct },
    { label: "Tau+ (≥1.30 SUVR)", color: CB_CSS.purple, dashed: true, read: (b) => b.tauPosPct },
  ];

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Clinical and Pathology Prevalence by Age">`,
    `<title>Clinical Stage and Biomarker Positivity Prevalence by Age</title>`,
    `<rect width="${width}" height="${height}" rx="10" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" />`,
    `<text x="24" y="30" font-family="system-ui, sans-serif" font-size="16" font-weight="700" fill="var(--svg-text, #0f172a)">Clinical &amp; Pathology Prevalence by Age (Living Cohort)</text>`,
    `<text x="24" y="49" font-family="system-ui, sans-serif" font-size="12" fill="var(--svg-muted, #475569)">Percentage of living adults aged 40–100 meeting CU, MCI, Dementia, Aβ+, and Tau+ criteria</text>`,
    `<rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="var(--svg-border, #94a3b8)" stroke-width="1.2" />`,
  ];

  for (let tick = 0; tick <= 4; tick++) {
    const pct = tick * 25;
    const y = toY(pct);
    parts.push(
      `<line x1="${padL}" y1="${fmtCoord(y)}" x2="${padL + plotW}" y2="${fmtCoord(y)}" stroke="var(--svg-border, #e2e8f0)" stroke-width="1" />`,
      `<text x="${padL - 8}" y="${fmtCoord(y + 4)}" text-anchor="end" font-family="ui-monospace, monospace" font-size="10.5" fill="var(--svg-muted, #64748b)">${pct}%</text>`,
    );
  }
  for (let ageTick = 40; ageTick <= 100; ageTick += 10) {
    const x = toX(ageTick);
    parts.push(
      `<line x1="${fmtCoord(x)}" y1="${padT}" x2="${fmtCoord(x)}" y2="${padT + plotH}" stroke="var(--svg-border, #f1f5f9)" stroke-width="1" />`,
      `<text x="${fmtCoord(x)}" y="${padT + plotH + 17}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10.5" fill="var(--svg-muted, #64748b)">${ageTick}y</text>`,
    );
  }

  for (const s of series) {
    const pts = bins.map((b) => ({ x: toX(b.ageMid), y: toY(s.read(b)) }));
    if (pts.length >= 2) {
      const dash = s.dashed ? ' stroke-dasharray="6 4"' : "";
      parts.push(
        `<polyline fill="none" stroke="${s.color}" stroke-width="2.3"${dash} points="${buildPolyline(pts)}" />`,
      );
    }
  }

  const ly = height - 16;
  for (let i = 0; i < series.length; i++) {
    const s = series[i];
    if (!s) continue;
    const lx = 24 + i * 176;
    const dash = s.dashed ? ' stroke-dasharray="5 3"' : "";
    parts.push(
      `<line x1="${lx}" y1="${ly}" x2="${lx + 16}" y2="${ly}" stroke="${s.color}" stroke-width="2.4"${dash} />`,
      `<text x="${lx + 21}" y="${ly + 4}" font-family="system-ui, sans-serif" font-size="10.5" fill="var(--svg-muted, #475569)">${escapeXml(s.label)}</text>`,
    );
  }

  parts.push("</svg>");
  return parts.join("\n");
}

/**
 * Pure SVG simulated cohort survival curve (`All`, `Women`, `Men`) across ages `18..105`.
 */
export function renderWorldSurvivalSvg(curves: WorldPopulationCurves): string {
  const pts = curves.survival;
  const width = 920;
  const height = 340;
  const padL = 62;
  const padR = 26;
  const padT = 68;
  const padB = 56;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const minAge = 18;
  const maxAge = 105;
  const toX = (age: number): number =>
    padL + ((Math.max(minAge, Math.min(maxAge, age)) - minAge) / (maxAge - minAge)) * plotW;
  const toY = (pct: number): number => padT + (1 - clamp01(pct / 100)) * plotH;

  const y50 = toY(50);
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Simulated Cohort Survival Curve">`,
    `<title>Simulated Cohort Survival Curve (Ages 18–105)</title>`,
    `<rect width="${width}" height="${height}" rx="10" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" />`,
    `<text x="24" y="30" font-family="system-ui, sans-serif" font-size="16" font-weight="700" fill="var(--svg-text, #0f172a)">Simulated Cohort Survival Curve</text>`,
    `<text x="24" y="49" font-family="system-ui, sans-serif" font-size="12" fill="var(--svg-muted, #475569)">Fraction of simulated individuals surviving to each age (dashed horizontal line = 50% median survival)</text>`,
    `<rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="var(--svg-border, #94a3b8)" stroke-width="1.2" />`,
    `<line x1="${padL}" y1="${fmtCoord(y50)}" x2="${padL + plotW}" y2="${fmtCoord(y50)}" stroke="#94a3b8" stroke-dasharray="4 4" stroke-width="1.2" />`,
  ];

  for (let tick = 0; tick <= 4; tick++) {
    const pct = tick * 25;
    const y = toY(pct);
    parts.push(
      `<line x1="${padL}" y1="${fmtCoord(y)}" x2="${padL + plotW}" y2="${fmtCoord(y)}" stroke="var(--svg-border, #e2e8f0)" stroke-width="1" />`,
      `<text x="${padL - 8}" y="${fmtCoord(y + 4)}" text-anchor="end" font-family="ui-monospace, monospace" font-size="10.5" fill="var(--svg-muted, #64748b)">${pct}%</text>`,
    );
  }
  for (let ageTick = 20; ageTick <= 100; ageTick += 10) {
    const x = toX(ageTick);
    parts.push(
      `<text x="${fmtCoord(x)}" y="${padT + plotH + 17}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10.5" fill="var(--svg-muted, #64748b)">${ageTick}y</text>`,
    );
  }

  const series = [
    {
      label: "All",
      color: CB_CSS.teal,
      dashed: false,
      coords: pts.map((p) => ({ x: toX(p.age), y: toY(p.allPct) })),
    },
    {
      label: "Women",
      color: CB_CSS.magenta,
      dashed: true,
      coords: pts.map((p) => ({ x: toX(p.age), y: toY(p.femalePct) })),
    },
    {
      label: "Men",
      color: CB_CSS.blue,
      dashed: true,
      coords: pts.map((p) => ({ x: toX(p.age), y: toY(p.malePct) })),
    },
  ];
  for (const s of series) {
    if (s.coords.length >= 2) {
      const dash = s.dashed ? ' stroke-dasharray="6 4"' : "";
      parts.push(
        `<polyline fill="none" stroke="${s.color}" stroke-width="2.4"${dash} points="${buildPolyline(s.coords)}" />`,
      );
    }
  }

  const ly = height - 15;
  for (let i = 0; i < series.length; i++) {
    const s = series[i];
    if (!s) continue;
    const lx = 26 + i * 140;
    const dash = s.dashed ? ' stroke-dasharray="5 3"' : "";
    parts.push(
      `<line x1="${lx}" y1="${ly}" x2="${lx + 18}" y2="${ly}" stroke="${s.color}" stroke-width="2.4"${dash} />`,
      `<text x="${lx + 24}" y="${ly + 4}" font-family="system-ui, sans-serif" font-size="11" fill="var(--svg-muted, #475569)">${escapeXml(s.label)}</text>`,
    );
  }

  parts.push("</svg>");
  return parts.join("\n");
}

/**
 * High-density normalized target-band overview of all 12 Reality Checks for the top-down World cockpit.
 */
export function renderCompactRealityChecksStripSvg(scorecard: RealityCheckScorecard): string {
  const width = 920;
  const colW = width / 2;
  const headerH = 48;
  const rowH = 30;
  const rowsPerCol = Math.ceil(scorecard.checks.length / 2);
  const footerH = 26;
  const height = headerH + rowsPerCol * rowH + footerH;
  const normMin = -0.4;
  const normMax = 1.4;

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Compact Reality Checks Normalized Target Band HUD">`,
    `<title>${escapeXml(`Reality Checks HUD: ${scorecard.passCount}/${scorecard.totalCount} PASS`)}</title>`,
    `<rect width="${width}" height="${height}" rx="10" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" />`,
    `<text x="18" y="28" font-family="system-ui, sans-serif" font-size="14" font-weight="700" fill="var(--svg-text, #0f172a)">Empirical Reality Checks HUD — Normalized Target Bands [0..1]</text>`,
    `<text x="${width - 18}" y="28" text-anchor="end" font-family="ui-monospace, monospace" font-size="12" font-weight="700" fill="var(--svg-muted, #475569)">${scorecard.passCount}/${scorecard.totalCount} PASS</text>`,
  ];

  for (let col = 0; col < 2; col++) {
    const baseX = col * colW;
    const bandX0 = baseX + 225;
    const bandW = 140;
    const toPlotX = (norm: number): number => {
      const clamped = Math.max(normMin, Math.min(normMax, norm));
      return bandX0 + ((clamped - normMin) / (normMax - normMin)) * bandW;
    };
    const t0 = toPlotX(0);
    const t1 = toPlotX(1);
    parts.push(
      `<rect x="${fmtCoord(t0)}" y="${headerH}" width="${fmtCoord(t1 - t0)}" height="${rowsPerCol * rowH}" fill="var(--svg-band, #e3f5f0)" opacity="0.88" />`,
      `<line x1="${fmtCoord(t0)}" y1="${headerH}" x2="${fmtCoord(t0)}" y2="${headerH + rowsPerCol * rowH}" stroke="${CB_CSS.teal}" stroke-dasharray="3 2" stroke-width="1" />`,
      `<line x1="${fmtCoord(t1)}" y1="${headerH}" x2="${fmtCoord(t1)}" y2="${headerH + rowsPerCol * rowH}" stroke="${CB_CSS.teal}" stroke-dasharray="3 2" stroke-width="1" />`,
    );

    for (let r = 0; r < rowsPerCol; r++) {
      const idx = col * rowsPerCol + r;
      const check = scorecard.checks[idx];
      if (!check) continue;
      const yTop = headerH + r * rowH;
      const yMid = yTop + rowH / 2;
      const palette = statusColors(check);
      const span = check.max - check.min;
      const shortName = check.label.length > 27 ? `${check.label.slice(0, 26)}…` : check.label;

      parts.push(
        `<line x1="${baseX + 12}" y1="${yTop}" x2="${baseX + colW - 12}" y2="${yTop}" stroke="var(--svg-border, #e2e8f0)" stroke-width="0.8" />`,
        `<text x="${baseX + 16}" y="${fmtCoord(yMid + 3.5)}" font-family="system-ui, sans-serif" font-size="11" font-weight="600" fill="var(--svg-text, #0f172a)">${escapeXml(`${idx + 1}. ${shortName}`)}</text>`,
        `<line x1="${bandX0}" y1="${fmtCoord(yMid)}" x2="${bandX0 + bandW}" y2="${fmtCoord(yMid)}" stroke="var(--svg-border, #cbd5e1)" stroke-width="1.2" />`,
      );

      if (span > 0) {
        const refX = toPlotX((check.reference - check.min) / span);
        parts.push(
          `<polygon points="${fmtCoord(refX)},${fmtCoord(yMid - 4.2)} ${fmtCoord(refX + 4.2)},${fmtCoord(yMid)} ${fmtCoord(refX)},${fmtCoord(yMid + 4.2)} ${fmtCoord(refX - 4.2)},${fmtCoord(yMid)}" fill="#ffffff" stroke="#334155" stroke-width="1.3" />`,
        );
        if (check.simulated !== null && Number.isFinite(check.simulated)) {
          const simX = toPlotX((check.simulated - check.min) / span);
          parts.push(
            `<circle cx="${fmtCoord(simX)}" cy="${fmtCoord(yMid)}" r="4.2" fill="${palette.dotFill}" stroke="#ffffff" stroke-width="1.1" />`,
          );
        }
      }

      const badgeX = baseX + colW - 62;
      parts.push(
        `<rect x="${badgeX}" y="${fmtCoord(yMid - 8.5)}" width="44" height="17" rx="4" fill="${palette.badgeBg}" />`,
        `<text x="${badgeX + 22}" y="${fmtCoord(yMid + 3)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="9.5" font-weight="700" fill="${palette.badgeFg}">${palette.label}</text>`,
      );
    }
  }

  const ly = height - 9;
  parts.push(
    `<text x="18" y="${ly}" font-family="system-ui, sans-serif" font-size="10" fill="var(--svg-muted, #64748b)">Shaded teal = target interval [0..1] • Hollow diamond = empirical reference • Colored circle = simulated cohort</text>`,
    "</svg>",
  );
  return parts.join("\n");
}

/**
 * Pure SVG preview of a 1926–2026 sex-specific cohort exposure/birth curve.
 */
export function renderCohortCurveSvg(curveKey: CohortCurveKey, curveData: CohortSexCurve): string {
  const def = COHORT_CURVE_MAP.get(curveKey);
  const label = def?.label ?? curveKey;
  const unit = def?.unit ?? "";
  const yMax = def?.max ?? 100;
  const width = 560;
  const height = 185;
  const padL = 46;
  const padR = 16;
  const padT = 36;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const n = COHORT_YEARS.length;
  const toX = (idx: number): number => padL + (idx / Math.max(1, n - 1)) * plotW;
  const toY = (val: number): number => padT + (1 - clamp01(val / Math.max(1e-6, yMax))) * plotH;

  const wPts = curveData.w.map((v, i) => ({ x: toX(i), y: toY(v) }));
  const mPts = curveData.m.map((v, i) => ({ x: toX(i), y: toY(v) }));

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${escapeXml(`${label} cohort curve`)}">`,
    `<title>${escapeXml(`${label} (1926–2026)`)}</title>`,
    `<rect width="${width}" height="${height}" rx="8" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" />`,
    `<text x="16" y="22" font-family="system-ui, sans-serif" font-size="13" font-weight="700" fill="var(--svg-text, #0f172a)">${escapeXml(`${label}${unit ? ` (${unit})` : ""}`)}</text>`,
    `<rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="none" stroke="var(--svg-border, #94a3b8)" stroke-width="1" />`,
    `<text x="${padL - 6}" y="${padT + 4}" text-anchor="end" font-family="ui-monospace, monospace" font-size="9.5" fill="var(--svg-muted, #64748b)">${yMax}</text>`,
    `<text x="${padL - 6}" y="${padT + plotH + 3}" text-anchor="end" font-family="ui-monospace, monospace" font-size="9.5" fill="var(--svg-muted, #64748b)">0</text>`,
  ];

  for (let i = 0; i < n; i += 4) {
    const yr = COHORT_YEARS[i];
    if (yr !== undefined) {
      parts.push(
        `<text x="${fmtCoord(toX(i))}" y="${padT + plotH + 14}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="9.5" fill="var(--svg-muted, #64748b)">${yr}</text>`,
      );
    }
  }

  parts.push(
    `<polyline fill="none" stroke="${CB_CSS.magenta}" stroke-width="2.2" points="${buildPolyline(wPts)}" />`,
    `<polyline fill="none" stroke="${CB_CSS.blue}" stroke-width="2.2" stroke-dasharray="5 3" points="${buildPolyline(mPts)}" />`,
    `<line x1="${width - 155}" y1="18" x2="${width - 140}" y2="18" stroke="${CB_CSS.magenta}" stroke-width="2.2" />`,
    `<text x="${width - 135}" y="22" font-family="system-ui, sans-serif" font-size="10.5" fill="var(--svg-muted, #475569)">Women</text>`,
    `<line x1="${width - 82}" y1="18" x2="${width - 67}" y2="18" stroke="${CB_CSS.blue}" stroke-width="2.2" stroke-dasharray="4 2" />`,
    `<text x="${width - 62}" y="22" font-family="system-ui, sans-serif" font-size="10.5" fill="var(--svg-muted, #475569)">Men</text>`,
    "</svg>",
  );
  return parts.join("\n");
}

/**
 * Pure SVG side-by-side True vs. Measured Cross-Sectional Scatter Plot colored by biomarker status.
 */
export interface AnalysisScatterRenderOptions {
  readonly mode?: "age" | "xy";
  readonly color?: AnalysisColorMode;
  readonly useAdjusted?: boolean;
  readonly showFit?: boolean;
  readonly showTruth?: boolean;
}

function analysisPointColor(
  pt: AnalysisScatterPoint,
  color: AnalysisColorMode,
  contMin: number,
  contMax: number,
): string {
  switch (color) {
    case "none":
      return CB_CSS.blue;
    case "sex":
      return pt.sex === "female" ? CB_CSS.magenta : CB_CSS.blue;
    case "e4":
      return pt.apoeE4 >= 2 ? CB_CSS.vermilion : pt.apoeE4 === 1 ? CB_CSS.amber : CB_CSS.blue;
    case "dem":
      return pt.stage === "Dementia"
        ? CB_CSS.vermilion
        : pt.stage === "MCI"
          ? CB_CSS.amber
          : CB_CSS.teal;
    case "bio":
      switch (pt.bioGroup) {
        case "A-T-":
          return CB_CSS.teal;
        case "A+T-":
          return CB_CSS.amber;
        case "A-T+":
          return CB_CSS.purple;
        case "A+T+":
          return CB_CSS.vermilion;
      }
      break;
    case "age":
    case "ses":
    case "mem": {
      const val = color === "age" ? pt.age : color === "ses" ? pt.ses : pt.mem;
      const span = Math.max(1e-6, contMax - contMin);
      const t = Math.max(0, Math.min(1, (val - contMin) / span));
      if (t < 0.35) return CB_CSS.blue;
      if (t < 0.7) return CB_CSS.amber;
      return CB_CSS.vermilion;
    }
  }
  return CB_CSS.blue;
}

export function renderAnalysisScatterSvg(
  pipeline: RunPipelinePayload,
  options?: AnalysisScatterRenderOptions,
): string {
  const a = pipeline.analysis;
  const pts = a.scatterPoints;
  const width = 920;
  const height = 365;
  const panelW = 376;
  const panelH = 228;
  const padT = 72;
  const leftPanelX = 64;
  const rightPanelX = 508;

  const isAgeMode = (options?.mode ?? (a.mode === "age" ? "age" : "xy")) === "age";
  const colorMode = options?.color ?? a.color;
  const hasAdj = !isAgeMode && (a.adjAge || a.adjSex || a.adjTiv || a.adjE4);
  const useAdjusted = options?.useAdjusted ?? hasAdj;
  const showFit = options?.showFit ?? a.fit;
  const showTruth = options?.showTruth ?? a.truth;

  const getTrueX = (p: AnalysisScatterPoint): number =>
    isAgeMode ? p.age : useAdjusted ? p.xTrueAdj : p.xTrue;
  const getTrueY = (p: AnalysisScatterPoint): number =>
    useAdjusted && !isAgeMode ? p.yTrueAdj : p.yTrue;
  const getMeasX = (p: AnalysisScatterPoint): number =>
    isAgeMode ? p.age : useAdjusted ? p.xMeasAdj : p.xMeas;
  const getMeasY = (p: AnalysisScatterPoint): number =>
    useAdjusted && !isAgeMode ? p.yMeasAdj : p.yMeas;

  const allX = pts.flatMap((p) => [getTrueX(p), getMeasX(p)]);
  const allY = pts.flatMap((p) => [getTrueY(p), getMeasY(p)]);
  if (isAgeMode && a.populationTrendPoints.length > 0) {
    for (const tp of a.populationTrendPoints) {
      allX.push(tp.age);
      allY.push(tp.meanY);
    }
  }
  const { min: xMin, max: xMax } = computeNiceRange(allX);
  const { min: yMin, max: yMax } = computeNiceRange(allY);

  let contMin = 0;
  let contMax = 1;
  if (colorMode === "age" || colorMode === "ses" || colorMode === "mem") {
    const vals = pts.map((p) =>
      colorMode === "age" ? p.age : colorMode === "ses" ? p.ses : p.mem,
    );
    if (vals.length > 0) {
      contMin = Math.min(...vals);
      contMax = Math.max(...vals);
    }
  }

  const adjTags: string[] = [];
  if (useAdjusted) {
    if (a.adjAge && a.xVar !== "age") adjTags.push("age");
    if (a.adjSex) adjTags.push("sex");
    if (a.adjTiv && a.xVar !== "tiv" && a.yVar !== "tiv") adjTags.push("tiv");
    if (a.adjE4) adjTags.push("e4");
  }
  const xLabel = isAgeMode ? "age (yrs)" : a.xVar;
  const subtitle = `n=${pts.length} plotted (${a.measuredSampleN} selected) • Population r=${a.truePopulationR !== null ? a.truePopulationR.toFixed(3) : "N/A"}${adjTags.length > 0 ? ` • FWL adj: ${adjTags.join(", ")}` : " • unadjusted"}`;

  const parts: string[] = [
    `<svg class="study-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="True vs Measured Cross-Sectional Scatter Plot">`,
    `<title>${escapeXml(`True vs Measured Scatter: ${xLabel} vs ${a.yVar}`)}</title>`,
    `<rect width="${width}" height="${height}" rx="10" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" />`,
    `<text x="24" y="28" font-family="system-ui, sans-serif" font-size="15.5" font-weight="700" fill="var(--svg-text, #0f172a)">${escapeXml(`${isAgeMode ? "Age Relationship" : "Selected Cohort Scatter"}: ${xLabel} vs ${a.yVar}`)}</text>`,
    `<text x="24" y="46" font-family="system-ui, sans-serif" font-size="11" fill="var(--svg-muted, #475569)">${escapeXml(subtitle)}</text>`,
  ];

  const panels = [
    {
      title: `True Selected Sample (r=${a.trueSampleR !== null ? a.trueSampleR.toFixed(3) : "N/A"})`,
      x0: leftPanelX,
      getX: getTrueX,
      getY: getTrueY,
      fit: !isAgeMode ? a.sampleTrueFit : null,
      isMeasured: false,
    },
    {
      title: `Measured Selected Sample (r=${a.measuredSampleR !== null ? a.measuredSampleR.toFixed(3) : "N/A"})`,
      x0: rightPanelX,
      getX: getMeasX,
      getY: getMeasY,
      fit: !isAgeMode ? a.sampleMeasFit : null,
      isMeasured: true,
    },
  ];

  const computePanelOls = (
    xs: readonly number[],
    ys: readonly number[],
  ): { slope: number; intercept: number } | null => {
    if (xs.length < 3) return null;
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < xs.length; i++) {
      sx += xs[i] ?? 0;
      sy += ys[i] ?? 0;
    }
    const mx = sx / xs.length;
    const my = sy / xs.length;
    let sxx = 0;
    let sxy = 0;
    for (let i = 0; i < xs.length; i++) {
      const dx = (xs[i] ?? 0) - mx;
      const dy = (ys[i] ?? 0) - my;
      sxx += dx * dx;
      sxy += dx * dy;
    }
    if (sxx <= 1e-12) return null;
    const slope = sxy / sxx;
    return { slope, intercept: my - slope * mx };
  };

  for (const pan of panels) {
    const toX = (v: number): number => pan.x0 + ((v - xMin) / Math.max(1e-6, xMax - xMin)) * panelW;
    const toY = (v: number): number =>
      padT + (1 - (v - yMin) / Math.max(1e-6, yMax - yMin)) * panelH;
    parts.push(
      `<text x="${pan.x0}" y="${padT - 8}" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="var(--svg-text, #0f172a)">${escapeXml(pan.title)}</text>`,
      `<rect x="${pan.x0}" y="${padT}" width="${panelW}" height="${panelH}" fill="none" stroke="var(--svg-border, #94a3b8)" stroke-width="1.2" />`,
      `<text x="${pan.x0 - 6}" y="${padT + 8}" text-anchor="end" font-family="ui-monospace, monospace" font-size="9.5" fill="var(--svg-muted, #64748b)">${yMax.toFixed(1)}</text>`,
      `<text x="${pan.x0 - 6}" y="${padT + panelH}" text-anchor="end" font-family="ui-monospace, monospace" font-size="9.5" fill="var(--svg-muted, #64748b)">${yMin.toFixed(1)}</text>`,
      `<text x="${pan.x0}" y="${padT + panelH + 14}" font-family="ui-monospace, monospace" font-size="9.5" fill="var(--svg-muted, #64748b)">${xMin.toFixed(1)}</text>`,
      `<text x="${pan.x0 + panelW}" y="${padT + panelH + 14}" text-anchor="end" font-family="ui-monospace, monospace" font-size="9.5" fill="var(--svg-muted, #64748b)">${xMax.toFixed(1)}</text>`,
      `<text x="${pan.x0 + panelW / 2}" y="${padT + panelH + 16}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="9.5" fill="var(--svg-muted, #475569)">${escapeXml(xLabel)}</text>`,
    );

    const xs: number[] = [];
    const ys: number[] = [];
    for (const pt of pts) {
      const xv = pan.getX(pt);
      const yv = pan.getY(pt);
      xs.push(xv);
      ys.push(yv);
      const cx = toX(xv);
      const cy = toY(yv);
      const fill = analysisPointColor(pt, colorMode, contMin, contMax);
      parts.push(
        `<circle class="study-dot" data-person-id="${pt.personId}" data-x-val="${xv.toFixed(2)}" data-y-val="${yv.toFixed(2)}" data-age="${pt.age.toFixed(1)}" data-stage="${pt.stage}" data-bio="${pt.bioGroup}" data-apoe="${pt.apoeE4}" data-sex="${pt.sex}" data-kind="${pan.isMeasured ? "Measured" : "True"}" cx="${fmtCoord(cx)}" cy="${fmtCoord(cy)}" r="2.9" fill="${fill}" opacity="0.68" />`,
      );
    }

    if (showTruth) {
      if (isAgeMode && a.populationTrendPoints.length >= 2) {
        const polyPts = a.populationTrendPoints
          .map((tp) => `${fmtCoord(toX(tp.age))},${fmtCoord(toY(tp.meanY))}`)
          .join(" ");
        parts.push(
          `<polyline fill="none" stroke="var(--svg-surface, #ffffff)" stroke-width="5.6" stroke-linecap="round" stroke-linejoin="round" opacity="0.92" points="${polyPts}" />`,
          `<polyline fill="none" stroke="${CB_CSS.teal}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="6,4" points="${polyPts}" />`,
        );
      } else if (!isAgeMode && a.populationFit && !useAdjusted) {
        const y0 = a.populationFit.intercept + a.populationFit.slope * xMin;
        const y1 = a.populationFit.intercept + a.populationFit.slope * xMax;
        const x1s = fmtCoord(toX(xMin));
        const y1s = fmtCoord(toY(Math.max(yMin, Math.min(yMax, y0))));
        const x2s = fmtCoord(toX(xMax));
        const y2s = fmtCoord(toY(Math.max(yMin, Math.min(yMax, y1))));
        parts.push(
          `<line x1="${x1s}" y1="${y1s}" x2="${x2s}" y2="${y2s}" stroke="var(--svg-surface, #ffffff)" stroke-width="5.6" stroke-linecap="round" opacity="0.92" />`,
          `<line x1="${x1s}" y1="${y1s}" x2="${x2s}" y2="${y2s}" stroke="${CB_CSS.teal}" stroke-width="2.8" stroke-linecap="round" stroke-dasharray="6,4" />`,
        );
      }
    }

    if (showFit) {
      const lineFit = !isAgeMode && !useAdjusted && pan.fit ? pan.fit : computePanelOls(xs, ys);
      if (lineFit) {
        const y0 = lineFit.intercept + lineFit.slope * xMin;
        const y1 = lineFit.intercept + lineFit.slope * xMax;
        const x1s = fmtCoord(toX(xMin));
        const y1s = fmtCoord(toY(Math.max(yMin, Math.min(yMax, y0))));
        const x2s = fmtCoord(toX(xMax));
        const y2s = fmtCoord(toY(Math.max(yMin, Math.min(yMax, y1))));
        parts.push(
          `<line x1="${x1s}" y1="${y1s}" x2="${x2s}" y2="${y2s}" stroke="var(--svg-surface, #ffffff)" stroke-width="5.6" stroke-linecap="round" opacity="0.94" />`,
          `<line x1="${x1s}" y1="${y1s}" x2="${x2s}" y2="${y2s}" stroke="var(--svg-text, #0f172a)" stroke-width="2.8" stroke-linecap="round" />`,
        );
      }
    }
  }

  const legendItems: { label: string; color: string }[] =
    colorMode === "sex"
      ? [
          { label: "Female", color: CB_CSS.magenta },
          { label: "Male", color: CB_CSS.blue },
        ]
      : colorMode === "e4"
        ? [
            { label: "ε4− (0)", color: CB_CSS.blue },
            { label: "ε4 het (1)", color: CB_CSS.amber },
            { label: "ε4/ε4 (2)", color: CB_CSS.vermilion },
          ]
        : colorMode === "dem"
          ? [
              { label: "CU", color: CB_CSS.teal },
              { label: "MCI", color: CB_CSS.amber },
              { label: "Dementia", color: CB_CSS.vermilion },
            ]
          : colorMode === "none"
            ? [{ label: "Participant", color: CB_CSS.blue }]
            : colorMode === "age" || colorMode === "ses" || colorMode === "mem"
              ? [
                  { label: `Low ${colorMode}`, color: CB_CSS.blue },
                  { label: `Mid ${colorMode}`, color: CB_CSS.amber },
                  { label: `High ${colorMode}`, color: CB_CSS.vermilion },
                ]
              : [
                  { label: "A-T-", color: CB_CSS.teal },
                  { label: "A+T-", color: CB_CSS.amber },
                  { label: "A-T+", color: CB_CSS.purple },
                  { label: "A+T+", color: CB_CSS.vermilion },
                ];

  const ly = height - 14;
  for (let i = 0; i < legendItems.length; i++) {
    const item = legendItems[i];
    if (!item) continue;
    const lx = 26 + i * 105;
    parts.push(
      `<circle cx="${lx}" cy="${ly - 3}" r="4" fill="${item.color}" />`,
      `<text x="${lx + 9}" y="${ly}" font-family="system-ui, sans-serif" font-size="10.5" fill="var(--svg-muted, #475569)">${escapeXml(item.label)}</text>`,
    );
  }
  if (showTruth) {
    parts.push(
      `<line x1="480" y1="${ly - 3}" x2="500" y2="${ly - 3}" stroke="${CB_CSS.teal}" stroke-width="2" stroke-dasharray="5,3" />`,
      `<text x="506" y="${ly}" font-family="system-ui, sans-serif" font-size="10.5" fill="var(--svg-muted, #475569)">Population truth</text>`,
    );
  }
  if (showFit) {
    parts.push(
      `<line x1="628" y1="${ly - 3}" x2="648" y2="${ly - 3}" stroke="var(--svg-text, #0f172a)" stroke-width="1.9" />`,
      `<text x="654" y="${ly}" font-family="system-ui, sans-serif" font-size="10.5" fill="var(--svg-muted, #475569)">Sample OLS fit</text>`,
    );
  }

  parts.push("</svg>");
  return parts.join("\n");
}

export type LifeDetailDomainId = "cog" | "clin" | "struct" | "path";

export interface LifeDetailTrackMeta {
  readonly key: LifeTrackKey;
  readonly domain: LifeDetailDomainId;
  readonly domainTitle: string;
  readonly label: string;
  readonly unit: string;
  readonly digits: number;
  readonly color: string;
  readonly dash: string;
  readonly up: 1 | -1;
  readonly log: boolean;
}

export const LIFE_DETAIL_TRACKS: readonly LifeDetailTrackMeta[] = [
  {
    key: "globalCog",
    domain: "cog",
    domainTitle: "Cognition",
    label: "Global cognition (g)",
    unit: "SD",
    digits: 2,
    color: CB_TRACK_COLORS.globalCog,
    dash: "",
    up: -1,
    log: false,
  },
  {
    key: "mem",
    domain: "cog",
    domainTitle: "Cognition",
    label: "Episodic memory",
    unit: "SD",
    digits: 2,
    color: CB_TRACK_COLORS.mem,
    dash: "6,3",
    up: -1,
    log: false,
  },
  {
    key: "sem",
    domain: "cog",
    domainTitle: "Cognition",
    label: "Semantic memory",
    unit: "SD",
    digits: 2,
    color: CB_TRACK_COLORS.sem,
    dash: "2,3",
    up: -1,
    log: false,
  },
  {
    key: "spd",
    domain: "cog",
    domainTitle: "Cognition",
    label: "Processing speed",
    unit: "SD",
    digits: 2,
    color: CB_TRACK_COLORS.spd,
    dash: "8,3,2,3",
    up: -1,
    log: false,
  },
  {
    key: "exe",
    domain: "cog",
    domainTitle: "Cognition",
    label: "Executive function",
    unit: "SD",
    digits: 2,
    color: CB_TRACK_COLORS.exe,
    dash: "4,2",
    up: -1,
    log: false,
  },
  {
    key: "mot",
    domain: "cog",
    domainTitle: "Cognition",
    label: "Motivation",
    unit: "SD",
    digits: 2,
    color: CB_TRACK_COLORS.mot,
    dash: "1,3",
    up: -1,
    log: false,
  },
  {
    key: "mmse",
    domain: "clin",
    domainTitle: "Clinical Scales",
    label: "MMSE",
    unit: "pts",
    digits: 0,
    color: CB_TRACK_COLORS.mmse,
    dash: "",
    up: -1,
    log: false,
  },
  {
    key: "cdr",
    domain: "clin",
    domainTitle: "Clinical Scales",
    label: "CDR Sum of Boxes",
    unit: "pts",
    digits: 1,
    color: CB_TRACK_COLORS.cdr,
    dash: "6,3",
    up: 1,
    log: false,
  },
  {
    key: "hip",
    domain: "struct",
    domainTitle: "Brain Structure",
    label: "Hippocampal volume",
    unit: "mL",
    digits: 2,
    color: CB_TRACK_COLORS.hip,
    dash: "",
    up: -1,
    log: false,
  },
  {
    key: "wba",
    domain: "struct",
    domainTitle: "Brain Structure",
    label: "Whole brain volume",
    unit: "mL",
    digits: 0,
    color: CB_TRACK_COLORS.wba,
    dash: "6,3",
    up: -1,
    log: false,
  },
  {
    key: "ctx",
    domain: "struct",
    domainTitle: "Brain Structure",
    label: "Cortical thickness",
    unit: "mm",
    digits: 2,
    color: CB_TRACK_COLORS.ctx,
    dash: "2,3",
    up: -1,
    log: false,
  },
  {
    key: "amy",
    domain: "path",
    domainTitle: "AD & Vascular Pathology",
    label: "Amyloid PET",
    unit: "CL",
    digits: 0,
    color: CB_TRACK_COLORS.amy,
    dash: "",
    up: 1,
    log: false,
  },
  {
    key: "ptau",
    domain: "path",
    domainTitle: "AD & Vascular Pathology",
    label: "Plasma pTau217",
    unit: "pg/mL",
    digits: 2,
    color: CB_TRACK_COLORS.ptau,
    dash: "6,3",
    up: 1,
    log: true,
  },
  {
    key: "tau",
    domain: "path",
    domainTitle: "AD & Vascular Pathology",
    label: "Tau PET",
    unit: "SUVR",
    digits: 2,
    color: CB_TRACK_COLORS.tau,
    dash: "2,3",
    up: 1,
    log: false,
  },
  {
    key: "wmh",
    domain: "path",
    domainTitle: "AD & Vascular Pathology",
    label: "WMH",
    unit: "mL",
    digits: 1,
    color: CB_TRACK_COLORS.wmh,
    dash: "8,3,2,3",
    up: 1,
    log: true,
  },
  {
    key: "tiv",
    domain: "struct",
    domainTitle: "Brain Structure",
    label: "Total intracranial vol.",
    unit: "mL",
    digits: 0,
    color: CB_TRACK_COLORS.tiv,
    dash: "1,3",
    up: -1,
    log: false,
  },
];

export interface LifeDetailContext {
  readonly lockAge?: number;
  readonly followupBand?: readonly [number, number];
  readonly visitAges?: readonly number[];
  readonly markPhenotypes?: readonly PhenotypeId[];
}

export function readLifePointValue(pt: LifePoint, tivMl: number, key: LifeTrackKey): number {
  switch (key) {
    case "globalCog":
      return pt.globalCog;
    case "mem":
      return pt.mem;
    case "sem":
      return pt.sem;
    case "spd":
      return pt.spd;
    case "exe":
      return pt.exe;
    case "mot":
      return pt.mot;
    case "mmse":
      return pt.mmse;
    case "cdr":
      return pt.cdrSb;
    case "amy":
      return pt.amyloidCl;
    case "tau":
      return pt.tauSuvr;
    case "ptau":
      return pt.ptau217;
    case "hip":
      return pt.hippocampusMl;
    case "wba":
      return pt.wholeBrainMl;
    case "ctx":
      return pt.cortexMm;
    case "wmh":
      return pt.wmhMl;
    case "tiv":
      return tivMl;
  }
}

/**
 * Compute age-85 SD departure ("worse ↑") series from `life.baseAge` for each track.
 */
export function computeLifeDetailDepartures(
  life: EvaluateLifePayload,
  track: LifeDetailTrackMeta,
): number[] {
  const firstPt = life.points[0];
  if (!firstPt) return [];
  const raw0 = readLifePointValue(firstPt, life.tivMl, track.key);
  const tr = (v: number): number => (track.log ? Math.log(Math.max(1e-6, v)) : v);
  const b0 = Number.isFinite(raw0) ? tr(raw0) : 0;
  const sdKey: PhenotypeId = track.key === "globalCog" ? "mem" : track.key;
  const sd85 = Math.max(1e-3, life.sdAt85[sdKey] ?? 1);
  return life.points.map((pt) => {
    const val = readLifePointValue(pt, life.tivMl, track.key);
    if (!Number.isFinite(val)) return Number.NaN;
    return (track.up * (tr(val) - b0)) / sd85;
  });
}

/**
 * Pure v104-grade SVG renderer for Life in Detail:
 * SD departure from `baseAge` scaled by age-85 population SD, oriented "worse ↑",
 * collision-free multi-row milestone callout lanes, optional study context overlays,
 * and scrubber hooks (`ld-cur`, `ld-dot`, `ld-hit`).
 */
export function renderLifeDetailV104Svg(
  life: EvaluateLifePayload,
  activeTrackKeys?: readonly LifeTrackKey[],
  context?: LifeDetailContext,
): string {
  const keysToShow =
    activeTrackKeys && activeTrackKeys.length > 0 ? activeTrackKeys : DEFAULT_LIFE_TRACK_KEYS;
  const keySet = new Set<LifeTrackKey>(keysToShow);
  const tracks = LIFE_DETAIL_TRACKS.filter((t) => keySet.has(t.key));
  const activeTracks = tracks.length > 0 ? tracks : LIFE_DETAIL_TRACKS.slice(0, 1);

  const pts = life.points;
  const width = 760;
  if (pts.length === 0) {
    const height = 220;
    const deathMsg =
      life.deathAge !== null
        ? `Person #${life.personId} died at age ${life.deathAge.toFixed(1)}, before the selected Min age (${life.baseAge}).`
        : `No alive trajectory points available for Person #${life.personId} in the selected age range.`;
    return [
      `<svg class="ld-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${escapeXml(deathMsg)}">`,
      `<rect x="0" y="0" width="${width}" height="${height}" rx="8" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" />`,
      `<text x="${width / 2}" y="${height / 2 - 8}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13.5" font-weight="600" fill="var(--svg-text, #0f172a)">${escapeXml(deathMsg)}</text>`,
      `<text x="${width / 2}" y="${height / 2 + 14}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11.5" fill="var(--svg-muted, #64748b)">Lower Min age (e.g., 18) or inspect another individual to view full curves.</text>`,
      "</svg>",
    ].join("\n");
  }

  const x0 = pts[0]?.age ?? life.baseAge ?? 40;
  const lastAge = pts[pts.length - 1]?.age ?? 90;
  const deathOrLast = life.deathAge !== null ? Math.min(lastAge + 1, life.deathAge) : lastAge;
  const x1 = Math.min(
    110,
    Math.max(x0 + 10, Math.ceil((Math.max(lastAge, deathOrLast) + 1) / 5) * 5),
  );

  const depsByKey = new Map<LifeTrackKey, number[]>();
  let yLo = -0.25;
  let yHi = 1.25;
  for (const track of activeTracks) {
    const deps = computeLifeDetailDepartures(life, track);
    depsByKey.set(track.key, deps);
    for (const v of deps) {
      if (Number.isFinite(v)) {
        if (v < yLo) yLo = v;
        if (v > yHi) yHi = v;
      }
    }
  }
  const yt = niceLinearTicks(yLo, yHi, 5);
  yLo = Math.min(yLo, yt[0] ?? yLo);
  yHi = Math.max(yHi, yt[yt.length - 1] ?? yHi);
  const pad = Math.max(0.15, (yHi - yLo) * 0.05);
  yLo -= pad;
  yHi += pad;

  const L0 = 44;
  const R0 = width - 16;
  const xMap = (a: number): number => L0 + ((a - x0) / Math.max(1, x1 - x0)) * (R0 - L0);

  // Pack milestone markers into collision-free rows
  const sortedMarkers = life.markers
    .filter((m) => m.age >= x0 && m.age <= Math.min(x1, deathOrLast + 1e-6))
    .toSorted((a, b) => a.age - b.age);

  const rowEnds: number[] = [];
  const rowH = 14;
  const placedMarkers = sortedMarkers.map((m) => {
    const labelText =
      m.kind === "studyYear" || m.kind === "vascular" || m.kind === "superAger"
        ? m.label
        : `${m.label} ${m.age.toFixed(0)}`;
    const estW = labelText.length * 6.0 + 10;
    const xl = xMap(m.age);
    let anchor: "start" | "end" = "start";
    let xs = xl + 3;
    if (xs + estW > R0) {
      anchor = "end";
      xs = xl - 3;
    }
    const lft = anchor === "start" ? xs : xs - estW;
    const rgt = anchor === "start" ? xs + estW : xs;
    let r = rowEnds.findIndex((end) => lft > end + 6);
    if (r < 0) {
      r = Math.min(6, rowEnds.length);
      if (r === rowEnds.length) rowEnds.push(-1e9);
    }
    rowEnds[r] = Math.max(rowEnds[r] ?? -1e9, rgt);
    return { marker: m, labelText, xl, xs, anchor, row: r };
  });

  const top = Math.max(2, rowEnds.length) * rowH + 14;
  const plotH = 290;
  const bot = top + plotH;
  const height = bot + 40;
  const yMap = (v: number): number => bot - ((v - yLo) / Math.max(1e-6, yHi - yLo)) * plotH;

  const parts: string[] = [
    `<svg class="ld-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" data-x0="${x0}" data-x1="${x1}" data-l0="${L0}" data-r0="${R0}" data-top="${top}" data-bot="${bot}" data-ylo="${yLo}" data-yhi="${yHi}" data-base-age="${x0}" role="img" aria-label="${escapeXml(`Person #${life.personId} trajectory: SD departure from age ${x0}, worse upward`)}">`,
    `<rect x="0" y="0" width="${width}" height="${height}" rx="8" fill="var(--svg-surface, #ffffff)" />`,
  ];

  // Optional follow-up shaded band
  if (context?.followupBand) {
    const b0 = Math.max(x0, context.followupBand[0]);
    const b1 = Math.min(x1, context.followupBand[1], deathOrLast);
    if (b1 > b0) {
      parts.push(
        `<rect class="ld-fu" x="${fmtCoord(xMap(b0))}" y="${top}" width="${fmtCoord(xMap(b1) - xMap(b0))}" height="${plotH}" fill="var(--svg-band, #ecfdf5)" opacity="0.65" />`,
      );
    }
  }

  // Horizontal gridlines + zero baseline
  for (const tv of yt) {
    const py = yMap(tv);
    const isZero = Math.abs(tv) < 1e-6;
    parts.push(
      `<line x1="${L0}" y1="${fmtCoord(py)}" x2="${R0}" y2="${fmtCoord(py)}" stroke="${isZero ? "var(--svg-border, #64748b)" : "var(--svg-border, #cbd5e1)"}" stroke-width="${isZero ? "1.3" : "0.7"}" stroke-dasharray="${isZero ? "" : "3,3"}" opacity="${isZero ? "0.75" : "0.45"}" />`,
      `<text x="${L0 - 6}" y="${fmtCoord(py + 3.5)}" text-anchor="end" font-family="ui-monospace, monospace" font-size="10" fill="var(--svg-muted, #475569)">${tv === 0 ? "0" : tv > 0 ? `+${tv.toFixed(1)}` : tv.toFixed(1)}</text>`,
    );
  }

  // Collision-free milestone lanes
  for (const pm of placedMarkers) {
    const col = markerStrokeColor(pm.marker.kind);
    const yl = top - 6 - pm.row * rowH;
    parts.push(
      `<line x1="${fmtCoord(pm.xl)}" y1="${fmtCoord(yl - 8)}" x2="${fmtCoord(pm.xl)}" y2="${bot}" stroke="${col}" stroke-width="1.1" stroke-dasharray="3,2" opacity="0.72" />`,
      `<text x="${fmtCoord(pm.xs)}" y="${fmtCoord(yl)}" text-anchor="${pm.anchor}" font-family="system-ui, sans-serif" font-size="10" font-weight="700" fill="${col}">${escapeXml(pm.labelText)}</text>`,
    );
  }

  // Study measurement lock age vertical line
  if (context?.lockAge !== undefined && context.lockAge >= x0 && context.lockAge <= x1) {
    const lx = xMap(context.lockAge);
    parts.push(
      `<line x1="${fmtCoord(lx)}" y1="${top}" x2="${fmtCoord(lx)}" y2="${bot}" stroke="var(--accent, #1d4ed8)" stroke-width="1.8" opacity="0.85" />`,
    );
  }

  parts.push(
    `<text x="${L0 + 6}" y="${top + 14}" font-family="system-ui, sans-serif" font-size="10.5" font-weight="700" fill="var(--svg-muted, #475569)">${escapeXml(`SD change from age ${x0} · worse ↑`)}</text>`,
  );

  // Phenotype trajectory paths
  for (const track of activeTracks) {
    const deps = depsByKey.get(track.key) ?? [];
    const segs: string[] = [];
    for (let i = 0; i < pts.length; i++) {
      const pt = pts[i];
      const dv = deps[i];
      if (!pt || dv === undefined || !Number.isFinite(dv)) continue;
      segs.push(`${segs.length === 0 ? "M" : "L"}${fmtCoord(xMap(pt.age))} ${fmtCoord(yMap(dv))}`);
    }
    if (segs.length >= 2) {
      const dashAttr = track.dash ? ` stroke-dasharray="${track.dash}"` : "";
      parts.push(
        `<path class="ld-ln" data-k="${track.key}" fill="none" stroke="${track.color}" stroke-width="2.1" stroke-linecap="round"${dashAttr} d="${segs.join(" ")}" />`,
      );
    }
  }

  // Age + calendar year X-axis ticks
  parts.push(
    `<line x1="${L0}" y1="${bot}" x2="${R0}" y2="${bot}" stroke="var(--svg-border, #94a3b8)" stroke-width="1.2" />`,
  );
  for (let a = Math.ceil(x0 / 10) * 10; a <= x1; a += 10) {
    const xx = xMap(a);
    parts.push(
      `<line x1="${fmtCoord(xx)}" y1="${bot}" x2="${fmtCoord(xx)}" y2="${bot + 4}" stroke="var(--svg-border, #94a3b8)" stroke-width="1" />`,
      `<text x="${fmtCoord(xx)}" y="${bot + 16}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10" fill="var(--svg-text, #0f172a)">${a}</text>`,
      `<text x="${fmtCoord(xx)}" y="${bot + 28}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="9" fill="var(--svg-muted, #64748b)">${life.birthYear + a}</text>`,
    );
  }

  // Optional longitudinal follow-up visit ticks
  if (context?.visitAges) {
    for (const va of context.visitAges) {
      if (va >= x0 && va <= Math.min(x1, deathOrLast)) {
        const vx = xMap(va);
        parts.push(
          `<line x1="${fmtCoord(vx)}" y1="${bot}" x2="${fmtCoord(vx)}" y2="${bot - 7}" stroke="var(--accent, #1d4ed8)" stroke-width="1.6" />`,
        );
      }
    }
  }

  // Interactive cursor line, dots, and pointer hit rect
  parts.push(
    `<line class="ld-cur" x1="-99" y1="${top}" x2="-99" y2="${bot}" stroke="var(--accent, #1d4ed8)" stroke-width="1.5" stroke-dasharray="3,2" />`,
  );
  for (const track of activeTracks) {
    parts.push(
      `<circle class="ld-dot" data-k="${track.key}" cx="-99" cy="-99" r="3.6" fill="${track.color}" stroke="var(--svg-surface, #ffffff)" stroke-width="1.2" />`,
    );
  }
  parts.push(
    `<rect class="ld-hit" x="${L0}" y="0" width="${fmtCoord(R0 - L0)}" height="${bot}" fill="transparent" />`,
    "</svg>",
  );

  return parts.join("\n");
}

export const AGGREGATE_CHAIN_META: readonly {
  readonly id: AggregateChainId;
  readonly label: string;
}[] = [
  { id: "aging", label: "Aging" },
  { id: "mets", label: "Vascular / WMH" },
  { id: "stroke", label: "Clinical stroke" },
  { id: "ad", label: "AD cascade (basic)" },
  { id: "adx", label: "AD cascade (expanded)" },
  { id: "late", label: "LATE" },
  { id: "lewy", label: "Lewy body" },
  { id: "ftld", label: "FTLD / Early-onset" },
  { id: "part", label: "PART" },
  { id: "sleep", label: "Sleep" },
  { id: "engage", label: "Engagement" },
];

export const AGGREGATE_PHENO_KEYS: readonly AggregatePhenoKey[] = [
  "amy",
  "tau",
  "ptau",
  "hip",
  "wba",
  "ctx",
  "wmh",
  "mem",
  "sem",
  "spd",
  "exe",
  "mot",
  "mmse",
  "cdr",
];

const AGG_FLOOR_KEYS = new Set<AggregatePhenoKey>(["mem", "sem", "spd", "exe", "mot"]);
const AGG_BOUNDS: Readonly<Partial<Record<AggregatePhenoKey, readonly [number, number]>>> = {
  mmse: [0, 30],
  cdr: [0, 18],
  hip: [0.05, Number.POSITIVE_INFINITY],
  wba: [1, Number.POSITIVE_INFINITY],
  ctx: [0.05, Number.POSITIVE_INFINITY],
};

export interface AggregateCurveSeries {
  readonly key: AggregatePhenoKey;
  readonly label: string;
  readonly unit: string;
  readonly digits: number;
  readonly color: string;
  readonly dash: string;
  readonly natAt: (ageIdx: number, g: number) => number;
  readonly ySeriesAt: (g: number) => number[];
  readonly y0: number[];
}

export interface AggregateChartGeometry {
  readonly width: number;
  readonly height: number;
  readonly pad: { readonly l: number; readonly r: number; readonly t: number; readonly b: number };
  readonly lo: number;
  readonly hi: number;
  readonly xMin: number;
  readonly xMax: number;
  readonly series: readonly AggregateCurveSeries[];
  readonly xMap: (age: number) => number;
  readonly yMap: (y: number) => number;
  readonly buildPathD: (ys: readonly number[]) => string;
}

export function computeAggregateGeometry(
  data: AggregateCausalPayload,
  activePhenos: readonly AggregatePhenoKey[],
  width = 860,
  height = 310,
): AggregateChartGeometry {
  const trackMap = new Map(LIFE_DETAIL_TRACKS.map((t) => [t.key, t]));
  const ages = data.ages;
  const na = ages.length;
  const series: AggregateCurveSeries[] = [];

  for (const key of activePhenos) {
    const tr = trackMap.get(key);
    const aArr = data.withChains[key];
    const bArr = data.withoutChains[key];
    if (!tr || !aArr || !bArr || aArr.length !== na || bArr.length !== na) continue;

    const lg = tr.log;
    const up = tr.up;
    const lim = AGG_BOUNDS[key] ?? [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY];
    const sd = Math.max(1e-6, data.sdAt85[key] ?? 1);
    const tA = aArr.map((v) => (lg ? Math.log(Math.max(v, 1e-6)) : v));
    const tB = bArr.map((v) => (lg ? Math.log(Math.max(v, 1e-6)) : v));
    const useFloor = AGG_FLOOR_KEYS.has(key);

    const natAt = (idx: number, g: number): number => {
      const a = tA[idx] ?? 0;
      const b = tB[idx] ?? 0;
      const t = b + g * (a - b);
      if (lg) return Math.exp(t);
      const bounded = Math.max(lim[0], Math.min(lim[1], t));
      return useFloor ? applyBehavioralFloor(0, bounded, data.cogFloor) : bounded;
    };
    const trScale = (v: number): number => (lg ? Math.log(Math.max(v, 1e-6)) : v);
    const ySeriesAt = (g: number): number[] => {
      const t0 = trScale(natAt(0, g));
      const out = new Array<number>(na);
      for (let i = 0; i < na; i++) {
        out[i] = (up * (trScale(natAt(i, g)) - t0)) / sd;
      }
      return out;
    };

    series.push({
      key,
      label: tr.label,
      unit: tr.unit,
      digits: tr.digits,
      color: tr.color,
      dash: tr.dash,
      natAt,
      ySeriesAt,
      y0: ySeriesAt(0),
    });
  }

  let lo = -0.25;
  let hi = 1.0;
  for (const s of series) {
    for (const g of [0, 0.5, 1, 1.5, 2]) {
      for (const v of s.ySeriesAt(g)) {
        if (Number.isFinite(v)) {
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      }
    }
  }
  const span = Math.max(0.5, hi - lo);
  lo -= span * 0.06;
  hi += span * 0.08;

  const pad = { l: 52, r: 18, t: 30, b: 36 };
  const pw = width - pad.l - pad.r;
  const ph = height - pad.t - pad.b;
  const xMin = ages[0] ?? 40;
  const xMax = ages[na - 1] ?? 100;
  const xMap = (age: number): number => pad.l + ((age - xMin) / Math.max(1, xMax - xMin)) * pw;
  const yMap = (y: number): number => pad.t + (1 - (y - lo) / Math.max(1e-6, hi - lo)) * ph;
  const buildPathD = (ys: readonly number[]): string => {
    const segs: string[] = [];
    for (let i = 0; i < ys.length; i++) {
      const yv = ys[i];
      const ag = ages[i];
      if (yv === undefined || ag === undefined || !Number.isFinite(yv)) continue;
      segs.push(`${segs.length === 0 ? "M" : "L"}${fmtCoord(xMap(ag))} ${fmtCoord(yMap(yv))}`);
    }
    return segs.join(" ");
  };

  return { width, height, pad, lo, hi, xMin, xMax, series, xMap, yMap, buildPathD };
}

/**
 * Pure ES2024 SVG: Aggregate Causal Chain Effects Dial Plot (ages 40–100, fixed axis across 0%–200%).
 */
export function renderAggregateCausalSvg(
  data: AggregateCausalPayload,
  options?: {
    readonly activePhenos?: readonly AggregatePhenoKey[];
    readonly dialPct?: number;
    readonly width?: number;
    readonly height?: number;
  },
): string {
  const activePhenos = options?.activePhenos ?? ["amy", "tau", "hip", "mem"];
  const g = Math.max(0, Math.min(2, (options?.dialPct ?? 100) / 100));
  const geo = computeAggregateGeometry(
    data,
    activePhenos,
    options?.width ?? 860,
    options?.height ?? 310,
  );
  const { width, height, pad, lo, hi, xMin, xMax, series, xMap, yMap, buildPathD } = geo;
  const pw = width - pad.l - pad.r;
  const ph = height - pad.t - pad.b;
  const hasSelected = data.selectedChains.length > 0;

  const parts: string[] = [
    `<svg class="study-svg agg-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Aggregate causal chain effects from age 40 to 100">`,
    `<rect width="${width}" height="${height}" rx="8" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" />`,
    `<text x="${pad.l}" y="19" font-family="system-ui, sans-serif" font-size="11" font-weight="600" fill="var(--svg-muted, #475569)">SD change from age 40 (age-85 SD units) &middot; worse &uarr;</text>`,
  ];

  // Y gridlines
  const step = hi - lo > 8 ? 2 : hi - lo > 3.5 ? 1 : 0.5;
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-6; v += step) {
    const val = Math.abs(v) < 1e-6 ? 0 : v;
    const py = yMap(val);
    const isZero = val === 0;
    parts.push(
      `<line x1="${pad.l}" y1="${fmtCoord(py)}" x2="${pad.l + pw}" y2="${fmtCoord(py)}" stroke="${isZero ? "var(--svg-text, #334155)" : "var(--svg-border, #cbd5e1)"}" stroke-width="${isZero ? "1.1" : "0.65"}" ${isZero ? 'stroke-dasharray="3,3"' : 'opacity="0.55"'} />`,
      `<text x="${pad.l - 7}" y="${fmtCoord(py + 3.5)}" text-anchor="end" font-family="ui-monospace, monospace" font-size="10" fill="var(--svg-muted, #475569)">${val.toFixed(step < 1 ? 1 : 0)}</text>`,
    );
  }
  for (let a = xMin; a <= xMax; a += 10) {
    const px = xMap(a);
    parts.push(
      `<line x1="${fmtCoord(px)}" y1="${pad.t}" x2="${fmtCoord(px)}" y2="${pad.t + ph}" stroke="var(--svg-border, #cbd5e1)" stroke-width="0.5" opacity="0.4" />`,
      `<text x="${fmtCoord(px)}" y="${pad.t + ph + 16}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10" fill="var(--svg-muted, #475569)">${a}</text>`,
    );
  }
  parts.push(
    `<text x="${fmtCoord(pad.l + pw / 2)}" y="${height - 4}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10.5" fill="var(--svg-muted, #475569)">Age (years)</text>`,
    `<rect x="${pad.l}" y="${pad.t}" width="${pw}" height="${ph}" fill="none" stroke="var(--svg-border, #94a3b8)" stroke-width="1.1" />`,
  );

  // Faint 0% baseline paths (when at least one chain is selected)
  if (hasSelected) {
    for (const s of series) {
      const dashAttr = s.dash ? ` stroke-dasharray="${s.dash}"` : "";
      parts.push(
        `<path class="agg-base" data-agg-base="${s.key}" fill="none" stroke="${s.color}" stroke-width="1.5" opacity="0.28"${dashAttr} d="${buildPathD(s.y0)}" />`,
      );
    }
  }

  // Active morphed curves
  for (const s of series) {
    const dashAttr = s.dash ? ` stroke-dasharray="${s.dash}"` : "";
    parts.push(
      `<path class="agg-ln" data-agg-pheno="${s.key}" fill="none" stroke="${s.color}" stroke-width="2.4" stroke-linecap="round"${dashAttr} d="${buildPathD(s.ySeriesAt(g))}" />`,
    );
  }

  if (series.length === 0) {
    parts.push(
      `<text x="${fmtCoord(pad.l + pw / 2)}" y="${fmtCoord(pad.t + ph / 2)}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" fill="var(--svg-muted, #64748b)">Select one or more phenotypes above to plot them.</text>`,
    );
  }

  parts.push(
    `<line class="agg-cur" x1="-99" y1="${pad.t}" x2="-99" y2="${pad.t + ph}" stroke="var(--accent, #1d4ed8)" stroke-width="1.4" stroke-dasharray="3,2" visibility="hidden" />`,
    `<rect class="agg-hit" x="${pad.l}" y="${pad.t}" width="${pw}" height="${ph}" fill="transparent" />`,
    "</svg>",
  );
  return parts.join("\n");
}
