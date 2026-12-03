import {
  COHORT_CURVE_MAP,
  COHORT_YEARS,
  type CohortCurveKey,
  type CohortSexCurve,
  MEASUREMENT_PHENOTYPE_SPECS,
  type PhenotypeId,
  type RealityCheckEntry,
  type RealityCheckScorecard,
} from "@bcas/core";
import type {
  EvaluateLifePayload,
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
      badgeBg: "#dcfce7",
      badgeFg: "#166534",
      dotFill: "#16a34a",
      label: "PASS",
    };
  }
  if (entry.status === "warn") {
    return {
      badgeBg: "#fef3c7",
      badgeFg: "#92400e",
      dotFill: "#d97706",
      label: "WARN",
    };
  }
  return {
    badgeBg: "#fee2e2",
    badgeFg: "#991b1b",
    dotFill: "#dc2626",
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
    `<rect x="${fmtCoord(targetLeftX)}" y="${headerH}" width="${fmtCoord(targetRightX - targetLeftX)}" height="${rows * rowH}" fill="var(--svg-band, #ecfdf5)" opacity="0.85" />`,
    `<line x1="${fmtCoord(targetLeftX)}" y1="${headerH}" x2="${fmtCoord(targetLeftX)}" y2="${headerH + rows * rowH}" stroke="#22c55e" stroke-dasharray="4 3" stroke-width="1.2" />`,
    `<line x1="${fmtCoord(targetRightX)}" y1="${headerH}" x2="${fmtCoord(targetRightX)}" y2="${headerH + rows * rowH}" stroke="#22c55e" stroke-dasharray="4 3" stroke-width="1.2" />`,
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
    `<circle cx="145" cy="${legendY}" r="5" fill="#16a34a" />`,
    `<text x="155" y="${legendY + 4}" font-family="system-ui, sans-serif" font-size="11" fill="var(--svg-muted, #475569)">Pass</text>`,
    `<circle cx="205" cy="${legendY}" r="5" fill="#d97706" />`,
    `<text x="215" y="${legendY + 4}" font-family="system-ui, sans-serif" font-size="11" fill="var(--svg-muted, #475569)">Known Puzzle / Warn</text>`,
    `<circle cx="355" cy="${legendY}" r="5" fill="#dc2626" />`,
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

function markerStrokeColor(kind: EvaluateLifePayload["markers"][number]["kind"]): string {
  switch (kind) {
    case "amyloid":
      return "#d97706";
    case "tau":
      return "#dc2626";
    case "mci":
      return "#7c3aed";
    case "dementia":
      return "#be123c";
    case "terminal":
      return "#0284c7";
    case "death":
      return "#475569";
  }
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
    color: "#2563eb",
    dashed: false,
    normalize: (pt) => (pt.globalCog + 4) / 6,
  },
  {
    key: "mem",
    shortLabel: "Memory",
    label: "Episodic mem ([-4, +2] SD)",
    color: "#0ea5e9",
    dashed: true,
    normalize: (pt) => (pt.mem + 4) / 6,
  },
  {
    key: "sem",
    shortLabel: "Semantic",
    label: "Semantic mem ([-4, +2] SD)",
    color: "#06b6d4",
    dashed: false,
    normalize: (pt) => (pt.sem + 4) / 6,
  },
  {
    key: "spd",
    shortLabel: "Speed",
    label: "Processing speed ([-4, +2] SD)",
    color: "#3b82f6",
    dashed: true,
    normalize: (pt) => (pt.spd + 4) / 6,
  },
  {
    key: "exe",
    shortLabel: "Executive",
    label: "Executive fn ([-4, +2] SD)",
    color: "#6366f1",
    dashed: false,
    normalize: (pt) => (pt.exe + 4) / 6,
  },
  {
    key: "mot",
    shortLabel: "Motivation",
    label: "Motivation ([-4, +2] SD)",
    color: "#8b5cf6",
    dashed: true,
    normalize: (pt) => (pt.mot + 4) / 6,
  },
  {
    key: "mmse",
    shortLabel: "MMSE",
    label: "MMSE ([0, 30] pts)",
    color: "#14b8a6",
    dashed: false,
    normalize: (pt) => pt.mmse / 30,
  },
  {
    key: "cdr",
    shortLabel: "CDR-SB",
    label: "CDR-SB ([0, 18] pts)",
    color: "#e11d48",
    dashed: true,
    normalize: (pt) => pt.cdrSb / 18,
  },
  {
    key: "amy",
    shortLabel: "Amyloid",
    label: "Amyloid PET ([0, 120] CL)",
    color: "#d97706",
    dashed: false,
    normalize: (pt) => pt.amyloidCl / 120,
  },
  {
    key: "tau",
    shortLabel: "Tau PET",
    label: "Tau PET ([1.0, 2.4] SUVR)",
    color: "#dc2626",
    dashed: false,
    normalize: (pt) => (pt.tauSuvr - 1.0) / 1.4,
  },
  {
    key: "ptau",
    shortLabel: "pTau217",
    label: "Plasma pTau217 ([0, 3.0] pg/mL)",
    color: "#ea580c",
    dashed: true,
    normalize: (pt) => pt.ptau217 / 3.0,
  },
  {
    key: "hip",
    shortLabel: "Hipp",
    label: "Hippocampus ([60%, 105%] age-40)",
    color: "#16a34a",
    dashed: false,
    normalize: (pt, hippBase) => (pt.hippocampusMl / Math.max(1e-3, hippBase) - 0.6) / 0.45,
  },
  {
    key: "wba",
    shortLabel: "Whole brain",
    label: "Whole brain ([75%, 105%] age-40)",
    color: "#7c3aed",
    dashed: true,
    normalize: (pt, _h, wbBase) => (pt.wholeBrainMl / Math.max(1e-3, wbBase) - 0.75) / 0.3,
  },
  {
    key: "ctx",
    shortLabel: "Cortex",
    label: "Cortical thickness ([2.0, 3.2] mm)",
    color: "#10b981",
    dashed: false,
    normalize: (pt) => (pt.cortexMm - 2.0) / 1.2,
  },
  {
    key: "wmh",
    shortLabel: "WMH",
    label: "WMH ([0, 50] mL)",
    color: "#b45309",
    dashed: true,
    normalize: (pt) => pt.wmhMl / 50,
  },
  {
    key: "tiv",
    shortLabel: "TIV",
    label: "TIV ([1000, 2000] mL)",
    color: "#64748b",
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
        color: "#0f766e",
      },
      { label: "True Selected Sample", r: a.trueSampleR, n: a.trueSampleN, color: "#2563eb" },
      {
        label: "Measured Selected Sample",
        r: a.measuredSampleR,
        n: a.measuredSampleN,
        color: "#d97706",
      },
      ...a.byBiomarkerStatus.measuredBasis.map((sub) => ({
        label: `Measured ${sub.label}`,
        r: sub.r,
        n: sub.n,
        color: "#64748b",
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
        color: "#0f766e",
        dashed: false,
        pts: f.meanByVisit
          .filter((v) => Number.isFinite(v.meanTrueAllAlive))
          .map((v) => ({ x: v.yearsFromEntry, y: v.meanTrueAllAlive })),
      },
      {
        label: "True (Attended)",
        color: "#2563eb",
        dashed: true,
        pts: f.meanByVisit
          .filter((v) => Number.isFinite(v.meanTrueAttended))
          .map((v) => ({ x: v.yearsFromEntry, y: v.meanTrueAttended })),
      },
      {
        label: "Measured (Practice + Error)",
        color: "#d97706",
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
        color: "#16a34a",
        dashed: false,
        pts: iv.meanByVisit
          .filter((v) => Number.isFinite(v.meanTreatedObserved))
          .map((v) => ({ x: v.yearsFromEntry, y: v.meanTreatedObserved })),
      },
      {
        label: "Control (Observed)",
        color: "#dc2626",
        dashed: false,
        pts: iv.meanByVisit
          .filter((v) => Number.isFinite(v.meanControlObserved))
          .map((v) => ({ x: v.yearsFromEntry, y: v.meanControlObserved })),
      },
      {
        label: "Treated Counterfactual (Untreated True)",
        color: "#2563eb",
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
        `<polygon points="${[...upper, ...lower].join(" ")}" fill="#3b82f6" opacity="0.16" />`,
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
        `<polyline fill="none" stroke="#2563eb" stroke-width="2.4" points="${buildPolyline(p50Pts)}" />`,
      );
    }
    if (meanPts.length >= 2) {
      parts.push(
        `<polyline fill="none" stroke="#0f766e" stroke-width="2" stroke-dasharray="6 4" points="${buildPolyline(meanPts)}" />`,
      );
    }
    legendItems.push(
      { label: "Median (p50)", color: "#2563eb" },
      { label: "Mean", color: "#0f766e", dashed: true },
      { label: "10th–90th Percentile Band", color: "#93c5fd" },
    );
  } else {
    const seriesList =
      stratify === "sex"
        ? [
            {
              label: "Women",
              color: "#db2777",
              pts: bins
                .filter((b) => Number.isFinite(b.meanFemale))
                .map((b) => ({ x: toX(b.ageMid), y: toY(b.meanFemale) })),
            },
            {
              label: "Men",
              color: "#2563eb",
              pts: bins
                .filter((b) => Number.isFinite(b.meanMale))
                .map((b) => ({ x: toX(b.ageMid), y: toY(b.meanMale) })),
            },
          ]
        : stratify === "apoe"
          ? [
              {
                label: "APOE ε4+",
                color: "#dc2626",
                pts: bins
                  .filter((b) => Number.isFinite(b.meanE4Pos))
                  .map((b) => ({ x: toX(b.ageMid), y: toY(b.meanE4Pos) })),
              },
              {
                label: "APOE ε4-",
                color: "#0f766e",
                pts: bins
                  .filter((b) => Number.isFinite(b.meanE4Neg))
                  .map((b) => ({ x: toX(b.ageMid), y: toY(b.meanE4Neg) })),
              },
            ]
          : [
              {
                label: "Non-Demented",
                color: "#16a34a",
                pts: bins
                  .filter((b) => Number.isFinite(b.meanNonDem))
                  .map((b) => ({ x: toX(b.ageMid), y: toY(b.meanNonDem) })),
              },
              {
                label: "Dementia",
                color: "#dc2626",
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
    { label: "Cognitively Unimpaired", color: "#16a34a", dashed: false, read: (b) => b.cuPct },
    { label: "MCI", color: "#0ea5e9", dashed: false, read: (b) => b.mciPct },
    { label: "Dementia", color: "#dc2626", dashed: false, read: (b) => b.demPct },
    { label: "Amyloid+ (≥20 CL)", color: "#d97706", dashed: true, read: (b) => b.amyPosPct },
    { label: "Tau+ (≥1.30 SUVR)", color: "#7c3aed", dashed: true, read: (b) => b.tauPosPct },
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
      color: "#0f766e",
      dashed: false,
      coords: pts.map((p) => ({ x: toX(p.age), y: toY(p.allPct) })),
    },
    {
      label: "Women",
      color: "#db2777",
      dashed: true,
      coords: pts.map((p) => ({ x: toX(p.age), y: toY(p.femalePct) })),
    },
    {
      label: "Men",
      color: "#2563eb",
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
      `<rect x="${fmtCoord(t0)}" y="${headerH}" width="${fmtCoord(t1 - t0)}" height="${rowsPerCol * rowH}" fill="var(--svg-band, #ecfdf5)" opacity="0.85" />`,
      `<line x1="${fmtCoord(t0)}" y1="${headerH}" x2="${fmtCoord(t0)}" y2="${headerH + rowsPerCol * rowH}" stroke="#22c55e" stroke-dasharray="3 2" stroke-width="1" />`,
      `<line x1="${fmtCoord(t1)}" y1="${headerH}" x2="${fmtCoord(t1)}" y2="${headerH + rowsPerCol * rowH}" stroke="#22c55e" stroke-dasharray="3 2" stroke-width="1" />`,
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
    `<text x="18" y="${ly}" font-family="system-ui, sans-serif" font-size="10" fill="var(--svg-muted, #64748b)">Shaded green = target interval [0..1] • Hollow diamond = empirical reference • Colored circle = simulated cohort</text>`,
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
    `<polyline fill="none" stroke="#db2777" stroke-width="2.2" points="${buildPolyline(wPts)}" />`,
    `<polyline fill="none" stroke="#2563eb" stroke-width="2.2" stroke-dasharray="5 3" points="${buildPolyline(mPts)}" />`,
    `<line x1="${width - 155}" y1="18" x2="${width - 140}" y2="18" stroke="#db2777" stroke-width="2.2" />`,
    `<text x="${width - 135}" y="22" font-family="system-ui, sans-serif" font-size="10.5" fill="var(--svg-muted, #475569)">Women</text>`,
    `<line x1="${width - 82}" y1="18" x2="${width - 67}" y2="18" stroke="#2563eb" stroke-width="2.2" stroke-dasharray="4 2" />`,
    `<text x="${width - 62}" y="22" font-family="system-ui, sans-serif" font-size="10.5" fill="var(--svg-muted, #475569)">Men</text>`,
    "</svg>",
  );
  return parts.join("\n");
}

/**
 * Pure SVG side-by-side True vs. Measured Cross-Sectional Scatter Plot colored by biomarker status.
 */
export function renderAnalysisScatterSvg(pipeline: RunPipelinePayload): string {
  const a = pipeline.analysis;
  const pts = a.scatterPoints;
  const width = 880;
  const height = 340;
  const panelW = 365;
  const panelH = 215;
  const padT = 70;
  const leftPanelX = 60;
  const rightPanelX = 485;

  const allX = pts.flatMap((p) => [p.xTrue, p.xMeas]);
  const allY = pts.flatMap((p) => [p.yTrue, p.yMeas]);
  const { min: xMin, max: xMax } = computeNiceRange(allX);
  const { min: yMin, max: yMax } = computeNiceRange(allY);

  const bioColor = (grp: RunPipelinePayload["analysis"]["scatterPoints"][number]["bioGroup"]) => {
    switch (grp) {
      case "A-T-":
        return "#16a34a";
      case "A+T-":
        return "#d97706";
      case "A-T+":
        return "#7c3aed";
      case "A+T+":
        return "#dc2626";
    }
  };

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="True vs Measured Cross-Sectional Scatter Plot">`,
    `<title>${escapeXml(`True vs Measured Scatter: ${a.xVar} vs ${a.yVar}`)}</title>`,
    `<rect width="${width}" height="${height}" rx="10" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" />`,
    `<text x="24" y="30" font-family="system-ui, sans-serif" font-size="16" font-weight="700" fill="var(--svg-text, #0f172a)">${escapeXml(`Selected Cohort Scatter: ${a.xVar} vs ${a.yVar}`)}</text>`,
    `<text x="24" y="48" font-family="system-ui, sans-serif" font-size="11.5" fill="var(--svg-muted, #475569)">${escapeXml(`Up to 350 strided participants • True r=${a.trueSampleR !== null ? a.trueSampleR.toFixed(3) : "N/A"} vs Measured r=${a.measuredSampleR !== null ? a.measuredSampleR.toFixed(3) : "N/A"}`)}</text>`,
  ];

  const panels = [
    {
      title: `True Selected Sample (r=${a.trueSampleR !== null ? a.trueSampleR.toFixed(3) : "N/A"})`,
      x0: leftPanelX,
      getX: (p: (typeof pts)[number]) => p.xTrue,
      getY: (p: (typeof pts)[number]) => p.yTrue,
    },
    {
      title: `Measured Selected Sample (r=${a.measuredSampleR !== null ? a.measuredSampleR.toFixed(3) : "N/A"})`,
      x0: rightPanelX,
      getX: (p: (typeof pts)[number]) => p.xMeas,
      getY: (p: (typeof pts)[number]) => p.yMeas,
    },
  ];

  for (const pan of panels) {
    const toX = (v: number): number => pan.x0 + ((v - xMin) / (xMax - xMin)) * panelW;
    const toY = (v: number): number => padT + (1 - (v - yMin) / (yMax - yMin)) * panelH;
    parts.push(
      `<text x="${pan.x0}" y="${padT - 8}" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="var(--svg-text, #0f172a)">${escapeXml(pan.title)}</text>`,
      `<rect x="${pan.x0}" y="${padT}" width="${panelW}" height="${panelH}" fill="none" stroke="var(--svg-border, #94a3b8)" stroke-width="1.2" />`,
      `<text x="${pan.x0 - 6}" y="${padT + 8}" text-anchor="end" font-family="ui-monospace, monospace" font-size="9.5" fill="var(--svg-muted, #64748b)">${yMax.toFixed(1)}</text>`,
      `<text x="${pan.x0 - 6}" y="${padT + panelH}" text-anchor="end" font-family="ui-monospace, monospace" font-size="9.5" fill="var(--svg-muted, #64748b)">${yMin.toFixed(1)}</text>`,
      `<text x="${pan.x0}" y="${padT + panelH + 14}" font-family="ui-monospace, monospace" font-size="9.5" fill="var(--svg-muted, #64748b)">${xMin.toFixed(1)}</text>`,
      `<text x="${pan.x0 + panelW}" y="${padT + panelH + 14}" text-anchor="end" font-family="ui-monospace, monospace" font-size="9.5" fill="var(--svg-muted, #64748b)">${xMax.toFixed(1)}</text>`,
    );

    for (const pt of pts) {
      const cx = toX(pan.getX(pt));
      const cy = toY(pan.getY(pt));
      parts.push(
        `<circle cx="${fmtCoord(cx)}" cy="${fmtCoord(cy)}" r="2.8" fill="${bioColor(pt.bioGroup)}" opacity="0.65" />`,
      );
    }
  }

  const bioLegend = [
    { label: "A-T-", color: "#16a34a" },
    { label: "A+T-", color: "#d97706" },
    { label: "A-T+", color: "#7c3aed" },
    { label: "A+T+", color: "#dc2626" },
  ];
  const ly = height - 14;
  for (let i = 0; i < bioLegend.length; i++) {
    const item = bioLegend[i];
    if (!item) continue;
    const lx = 26 + i * 110;
    parts.push(
      `<circle cx="${lx}" cy="${ly - 3}" r="4" fill="${item.color}" />`,
      `<text x="${lx + 10}" y="${ly}" font-family="system-ui, sans-serif" font-size="11" fill="var(--svg-muted, #475569)">${item.label}</text>`,
    );
  }

  parts.push("</svg>");
  return parts.join("\n");
}
