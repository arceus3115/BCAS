/**
 * Headless pure-SVG diagnostic plot generators (`reality-checks.svg` & `trajectories.svg`).
 * Zero external charting dependencies; deterministic and strictly read-only on `WorldState`.
 */

import {
  AGE_MIN,
  type RealityCheckEntry,
  type RealityCheckScorecard,
  replayCohortSlots,
  type WorldState,
} from "@bcas/core";

const TRAJECTORY_AGES = [40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95] as const;
const MAX_SAMPLE_PER_STRATUM = 250;

interface SeriesPoint {
  readonly age: number;
  readonly value: number;
  readonly n: number;
}

interface TrajectorySeries {
  readonly label: string;
  readonly color: string;
  readonly dashed: boolean;
  readonly points: readonly SeriesPoint[];
}

interface PanelSpec {
  readonly title: string;
  readonly yLabel: string;
  readonly series: readonly TrajectorySeries[];
  readonly threshold?: { readonly value: number; readonly label: string } | undefined;
}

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

function fmtMetricValue(value: number | null, unit: string): string {
  if (value === null || !Number.isFinite(value)) return "N/A";
  const decimals = unit === "r" ? 3 : unit === "yrs" ? 1 : 2;
  const suffix = unit === "r" ? "" : unit === "%" ? "%" : ` ${unit}`;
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
 * Render a normalized target-interval forest plot (`reality-checks.svg`) comparing
 * simulated values against published reference benchmarks and target acceptance bands
 * across all 12 empirical Reality Checks.
 */
export function renderRealityChecksSvg(
  scorecard: RealityCheckScorecard,
  meta?: { readonly configLabel?: string },
): string {
  const width = 1100;
  const headerH = 92;
  const rowH = 44;
  const footerH = 56;
  const rows = scorecard.checks.length;
  const height = headerH + rows * rowH + footerH;

  const plotX = 405;
  const plotW = 350;
  const rightColX = 778;
  const normMin = -0.5;
  const normMax = 1.5;

  const toPlotX = (norm: number): number => {
    const clamped = Math.max(normMin, Math.min(normMax, norm));
    return plotX + ((clamped - normMin) / (normMax - normMin)) * plotW;
  };

  const targetLeftX = toPlotX(0);
  const targetRightX = toPlotX(1);
  const zeroTickX = toPlotX(0.5);

  const warnCount = scorecard.checks.filter((c) => c.status === "warn").length;
  const failCount = scorecard.checks.filter((c) => c.status === "fail").length;
  const subtitle =
    `N=${scorecard.count.toLocaleString("en-US")} | seed=${scorecard.seed} | studyYear=${scorecard.studyYear} | ` +
    `${scorecard.passCount}/${scorecard.totalCount} PASS` +
    (warnCount > 0 ? ` | ${warnCount} WARN (known puzzle)` : "") +
    (failCount > 0 ? ` | ${failCount} FAIL` : "") +
    (meta?.configLabel ? ` | ${meta.configLabel}` : "");

  const parts: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="BCAS Empirical Reality Checks Scorecard">`,
    "<style>",
    "  .title { font: 700 18px system-ui, -apple-system, sans-serif; fill: #0f172a; }",
    "  .subtitle { font: 400 12px system-ui, -apple-system, sans-serif; fill: #475569; }",
    "  .col-hdr { font: 700 11px system-ui, -apple-system, sans-serif; fill: #334155; text-transform: uppercase; letter-spacing: 0.4px; }",
    "  .lbl { font: 600 12px system-ui, -apple-system, sans-serif; fill: #0f172a; }",
    "  .src { font: 400 10.5px system-ui, -apple-system, sans-serif; fill: #64748b; }",
    "  .val { font: 500 11.5px ui-monospace, SFMono-Regular, Menlo, monospace; fill: #1e293b; }",
    "  .badge { font: 700 10.5px system-ui, -apple-system, sans-serif; }",
    "  .axis { font: 400 10px ui-monospace, SFMono-Regular, Menlo, monospace; fill: #64748b; }",
    "</style>",
    `<rect width="${width}" height="${height}" fill="#ffffff" />`,
    `<rect x="16" y="14" width="${width - 32}" height="${height - 28}" rx="10" fill="#f8fafc" stroke="#e2e8f0" />`,
    `<text x="34" y="42" class="title">BCAS Empirical Reality Checks Scorecard</text>`,
    `<text x="34" y="62" class="subtitle">${escapeXml(subtitle)}</text>`,
    `<text x="34" y="84" class="col-hdr">Invariant / Source</text>`,
    `<text x="${fmtCoord(plotX + plotW / 2)}" y="84" text-anchor="middle" class="col-hdr">Normalized Target Interval ([min, max] = [0, 1])</text>`,
    `<text x="${rightColX}" y="84" class="col-hdr">Sim vs. Ref (Target)</text>`,
    // Shaded target band across all rows
    `<rect x="${fmtCoord(targetLeftX)}" y="${headerH}" width="${fmtCoord(targetRightX - targetLeftX)}" height="${rows * rowH}" fill="#ecfdf5" opacity="0.85" />`,
    `<line x1="${fmtCoord(targetLeftX)}" y1="${headerH}" x2="${fmtCoord(targetLeftX)}" y2="${headerH + rows * rowH}" stroke="#22c55e" stroke-dasharray="4 3" stroke-width="1.2" />`,
    `<line x1="${fmtCoord(targetRightX)}" y1="${headerH}" x2="${fmtCoord(targetRightX)}" y2="${headerH + rows * rowH}" stroke="#22c55e" stroke-dasharray="4 3" stroke-width="1.2" />`,
    `<line x1="${fmtCoord(zeroTickX)}" y1="${headerH}" x2="${fmtCoord(zeroTickX)}" y2="${headerH + rows * rowH}" stroke="#cbd5e1" stroke-width="1" />`,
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
        `<rect x="28" y="${yTop}" width="${width - 56}" height="${rowH}" fill="#f1f5f9" opacity="0.45" />`,
      );
    }
    parts.push(
      `<line x1="28" y1="${yTop}" x2="${width - 28}" y2="${yTop}" stroke="#e2e8f0" stroke-width="1" />`,
    );

    const checkTitle = `${i + 1}. ${check.label}`;
    const checkSub = `${check.source ?? ""} (n=${check.sampleSize.toLocaleString("en-US")})`;
    parts.push(
      `<text x="34" y="${fmtCoord(yMid - 3)}" class="lbl">${escapeXml(checkTitle)}</text>`,
    );
    parts.push(`<text x="48" y="${fmtCoord(yMid + 12)}" class="src">${escapeXml(checkSub)}</text>`);

    // Baseline axis line inside plot
    parts.push(
      `<line x1="${plotX}" y1="${fmtCoord(yMid)}" x2="${plotX + plotW}" y2="${fmtCoord(yMid)}" stroke="#cbd5e1" stroke-width="1.5" />`,
    );

    if (span > 0) {
      const refNorm = (check.reference - check.min) / span;
      const refX = toPlotX(refNorm);
      // Hollow diamond for published empirical reference
      parts.push(
        `<polygon points="${fmtCoord(refX)},${fmtCoord(yMid - 5.5)} ${fmtCoord(refX + 5.5)},${fmtCoord(yMid)} ${fmtCoord(refX)},${fmtCoord(yMid + 5.5)} ${fmtCoord(refX - 5.5)},${fmtCoord(yMid)}" fill="#ffffff" stroke="#334155" stroke-width="1.6" />`,
      );

      if (check.simulated !== null && Number.isFinite(check.simulated)) {
        const simNorm = (check.simulated - check.min) / span;
        const simX = toPlotX(simNorm);
        parts.push(
          `<circle cx="${fmtCoord(simX)}" cy="${fmtCoord(yMid)}" r="5.5" fill="${palette.dotFill}" stroke="#ffffff" stroke-width="1.4" />`,
        );
        if (simNorm < normMin) {
          parts.push(
            `<text x="${plotX + 4}" y="${fmtCoord(yMid - 7)}" class="axis" fill="${palette.dotFill}">&lt;min</text>`,
          );
        } else if (simNorm > normMax) {
          parts.push(
            `<text x="${plotX + plotW - 26}" y="${fmtCoord(yMid - 7)}" class="axis" fill="${palette.dotFill}">&gt;max</text>`,
          );
        }
      }
    }

    const simTxt = fmtMetricValue(check.simulated, check.unit ?? "");
    const refTxt = fmtMetricValue(check.reference, check.unit ?? "");
    parts.push(
      `<text x="${rightColX}" y="${fmtCoord(yMid - 3)}" class="val">${escapeXml(`${simTxt} (ref ${refTxt})`)}</text>`,
    );
    parts.push(
      `<text x="${rightColX}" y="${fmtCoord(yMid + 12)}" class="src">${escapeXml(`Target: ${check.target}`)}</text>`,
    );

    const badgeX = width - 84;
    parts.push(
      `<rect x="${badgeX}" y="${fmtCoord(yMid - 10)}" width="48" height="20" rx="5" fill="${palette.badgeBg}" />`,
    );
    parts.push(
      `<text x="${badgeX + 24}" y="${fmtCoord(yMid + 3.5)}" text-anchor="middle" class="badge" fill="${palette.badgeFg}">${palette.label}</text>`,
    );
  }

  // Axis ticks & legend in footer
  const yAxisBottom = headerH + rows * rowH;
  const legendY = yAxisBottom + 24;
  parts.push(
    `<line x1="28" y1="${yAxisBottom}" x2="${width - 28}" y2="${yAxisBottom}" stroke="#cbd5e1" stroke-width="1" />`,
  );
  parts.push(
    `<text x="${fmtCoord(targetLeftX)}" y="${yAxisBottom + 14}" text-anchor="middle" class="axis">Target Min (0)</text>`,
  );
  parts.push(
    `<text x="${fmtCoord(zeroTickX)}" y="${yAxisBottom + 14}" text-anchor="middle" class="axis">Midpoint (0.5)</text>`,
  );
  parts.push(
    `<text x="${fmtCoord(targetRightX)}" y="${yAxisBottom + 14}" text-anchor="middle" class="axis">Target Max (1)</text>`,
  );

  parts.push(
    `<polygon points="44,${legendY - 4.5} 48.5,${legendY} 44,${legendY + 4.5} 39.5,${legendY}" fill="#ffffff" stroke="#334155" stroke-width="1.5" />`,
    `<text x="55" y="${legendY + 3.5}" class="src">Empirical Reference</text>`,
    `<circle cx="190" cy="${legendY}" r="5" fill="#16a34a" />`,
    `<text x="200" y="${legendY + 3.5}" class="src">Simulated (Pass)</text>`,
    `<circle cx="316" cy="${legendY}" r="5" fill="#d97706" />`,
    `<text x="326" y="${legendY + 3.5}" class="src">Simulated (Known Puzzle / Warn)</text>`,
    `<circle cx="520" cy="${legendY}" r="5" fill="#dc2626" />`,
    `<text x="530" y="${legendY + 3.5}" class="src">Simulated (Fail)</text>`,
    `<rect x="654" y="${legendY - 6}" width="14" height="12" fill="#ecfdf5" stroke="#22c55e" stroke-dasharray="3 2" />`,
    `<text x="674" y="${legendY + 3.5}" class="src">Target Acceptance Band</text>`,
  );

  parts.push("</svg>");
  return `${parts.join("\n")}\n`;
}

function takeEvenSample(indices: readonly number[], limit: number): number[] {
  if (indices.length <= limit) return [...indices];
  const out: number[] = [];
  const step = indices.length / limit;
  for (let k = 0; k < limit; k++) {
    const idx = indices[Math.floor(k * step)];
    if (idx !== undefined) out.push(idx);
  }
  return out;
}

interface TrajectoryAccumulator {
  readonly sums: Float64Array;
  readonly counts: Int32Array;
}

function createTrajectoryAcc(nAges: number): TrajectoryAccumulator {
  return {
    sums: new Float64Array(nAges),
    counts: new Int32Array(nAges),
  };
}

function accToSeriesPoints(acc: TrajectoryAccumulator): SeriesPoint[] {
  const pts: SeriesPoint[] = [];
  for (let k = 0; k < TRAJECTORY_AGES.length; k++) {
    const n = acc.counts[k] ?? 0;
    const age = TRAJECTORY_AGES[k];
    if (n > 0 && age !== undefined) {
      pts.push({
        age,
        value: (acc.sums[k] ?? 0) / n,
        n,
      });
    }
  }
  return pts;
}

function computeNiceBounds(
  series: readonly TrajectorySeries[],
  thresholdValue?: number,
): { readonly yMin: number; readonly yMax: number; readonly ticks: readonly number[] } {
  let minV = Number.POSITIVE_INFINITY;
  let maxV = Number.NEGATIVE_INFINITY;
  for (const s of series) {
    for (const pt of s.points) {
      if (Number.isFinite(pt.value)) {
        if (pt.value < minV) minV = pt.value;
        if (pt.value > maxV) maxV = pt.value;
      }
    }
  }
  if (thresholdValue !== undefined && Number.isFinite(thresholdValue)) {
    if (thresholdValue < minV) minV = thresholdValue;
    if (thresholdValue > maxV) maxV = thresholdValue;
  }
  if (!Number.isFinite(minV) || !Number.isFinite(maxV)) {
    return { yMin: 0, yMax: 1, ticks: [0, 0.5, 1] };
  }
  if (Math.abs(maxV - minV) < 1e-6) {
    minV -= 0.5;
    maxV += 0.5;
  }
  const pad = (maxV - minV) * 0.1;
  const lo = minV - pad;
  const hi = maxV + pad;
  const tickCount = 5;
  const ticks: number[] = [];
  for (let i = 0; i < tickCount; i++) {
    ticks.push(lo + ((hi - lo) * i) / (tickCount - 1));
  }
  return { yMin: lo, yMax: hi, ticks };
}

function renderPanel(
  panel: PanelSpec,
  x0: number,
  y0: number,
  panelW: number,
  panelH: number,
): string {
  const padL = 56;
  const padR = 18;
  const padT = 38;
  const padB = 48;
  const plotX = x0 + padL;
  const plotY = y0 + padT;
  const plotW = panelW - padL - padR;
  const plotH = panelH - padT - padB;

  const minAge = TRAJECTORY_AGES[0];
  const maxAge = TRAJECTORY_AGES[TRAJECTORY_AGES.length - 1] ?? 95;
  const { yMin, yMax, ticks } = computeNiceBounds(panel.series, panel.threshold?.value);
  const ySpan = Math.max(1e-9, yMax - yMin);

  const mapX = (age: number): number =>
    plotX + ((age - minAge) / Math.max(1, maxAge - minAge)) * plotW;
  const mapY = (val: number): number => plotY + plotH - ((val - yMin) / ySpan) * plotH;

  const parts: string[] = [
    `<rect x="${x0}" y="${y0}" width="${panelW}" height="${panelH}" rx="8" fill="#ffffff" stroke="#e2e8f0" />`,
    `<text x="${x0 + 16}" y="${y0 + 23}" class="panel-title">${escapeXml(panel.title)}</text>`,
  ];

  // Horizontal gridlines + Y ticks
  for (const tick of ticks) {
    const ty = mapY(tick);
    const label = Math.abs(tick) >= 10 ? tick.toFixed(0) : tick.toFixed(2);
    parts.push(
      `<line x1="${plotX}" y1="${fmtCoord(ty)}" x2="${plotX + plotW}" y2="${fmtCoord(ty)}" stroke="#f1f5f9" stroke-width="1" />`,
      `<text x="${plotX - 7}" y="${fmtCoord(ty + 3.5)}" text-anchor="end" class="axis">${escapeXml(label)}</text>`,
    );
  }

  // X ticks every 10 years
  for (let age = 40; age <= 95; age += 10) {
    const tx = mapX(age);
    parts.push(
      `<line x1="${fmtCoord(tx)}" y1="${plotY}" x2="${fmtCoord(tx)}" y2="${plotY + plotH}" stroke="#f8fafc" stroke-width="1" />`,
      `<text x="${fmtCoord(tx)}" y="${plotY + plotH + 16}" text-anchor="middle" class="axis">${age}</text>`,
    );
  }

  // Axes
  parts.push(
    `<line x1="${plotX}" y1="${plotY}" x2="${plotX}" y2="${plotY + plotH}" stroke="#94a3b8" stroke-width="1.2" />`,
    `<line x1="${plotX}" y1="${plotY + plotH}" x2="${plotX + plotW}" y2="${plotY + plotH}" stroke="#94a3b8" stroke-width="1.2" />`,
    `<text x="${x0 + 14}" y="${fmtCoord(plotY + plotH / 2)}" transform="rotate(-90 ${x0 + 14} ${fmtCoord(plotY + plotH / 2)})" text-anchor="middle" class="axis-lbl">${escapeXml(panel.yLabel)}</text>`,
  );

  // Optional threshold line (e.g. 20 CL or 1.30 SUVR)
  if (panel.threshold && Number.isFinite(panel.threshold.value)) {
    const thrY = mapY(panel.threshold.value);
    if (thrY >= plotY && thrY <= plotY + plotH) {
      parts.push(
        `<line x1="${plotX}" y1="${fmtCoord(thrY)}" x2="${plotX + plotW}" y2="${fmtCoord(thrY)}" stroke="#94a3b8" stroke-dasharray="4 3" stroke-width="1.2" />`,
        `<text x="${plotX + plotW - 4}" y="${fmtCoord(thrY - 4)}" text-anchor="end" class="axis">${escapeXml(panel.threshold.label)}</text>`,
      );
    }
  }

  // Series lines + markers
  for (const s of panel.series) {
    if (s.points.length === 0) continue;
    const pathCmds: string[] = [];
    for (let i = 0; i < s.points.length; i++) {
      const pt = s.points[i];
      if (!pt || !Number.isFinite(pt.value)) continue;
      const px = mapX(pt.age);
      const py = mapY(pt.value);
      pathCmds.push(`${i === 0 ? "M" : "L"}${fmtCoord(px)},${fmtCoord(py)}`);
      parts.push(`<circle cx="${fmtCoord(px)}" cy="${fmtCoord(py)}" r="2.7" fill="${s.color}" />`);
    }
    if (pathCmds.length >= 2) {
      parts.push(
        `<path d="${pathCmds.join(" ")}" fill="none" stroke="${s.color}" stroke-width="2.2"${s.dashed ? ' stroke-dasharray="5 3"' : ""} />`,
      );
    }
  }

  // Inline legend at bottom of panel
  let legX = plotX;
  const legY = y0 + panelH - 12;
  for (const s of panel.series) {
    parts.push(
      `<line x1="${fmtCoord(legX)}" y1="${legY - 3}" x2="${fmtCoord(legX + 16)}" y2="${legY - 3}" stroke="${s.color}" stroke-width="2.4"${s.dashed ? ' stroke-dasharray="4 2"' : ""} />`,
      `<text x="${fmtCoord(legX + 20)}" y="${legY}" class="legend">${escapeXml(s.label)}</text>`,
    );
    legX += 28 + s.label.length * 6.1;
  }

  return parts.join("\n");
}

/**
 * Render a 2x2 multi-panel pure-SVG diagnostic figure (`trajectories.svg`) showing
 * representative latent age curves (ages 40–95) stratified by APOE genotype (`e4=0, 1, 2`)
 * and lifetime clinical trajectory group (`CU`, `MCI`, `Dementia`).
 */
export function renderTrajectoriesSvg(world: WorldState): string {
  const pop = world.population;
  const nAges = TRAJECTORY_AGES.length;

  const apoeGroups: [number[], number[], number[]] = [[], [], []];
  const clinGroups: [number[], number[], number[]] = [[], [], []]; // 0=CU, 1=MCI-only, 2=Dementia

  for (let i = 0; i < world.count; i++) {
    if (pop.diedInChildhood[i] === 1) continue;
    const deathAge = pop.deathAge[i] ?? 0;
    if (!Number.isFinite(deathAge) || deathAge < 40) continue;

    const e4 = Math.min(2, Math.max(0, pop.apoeE4[i] ?? 0)) as 0 | 1 | 2;
    apoeGroups[e4].push(i);

    const hasDem = Number.isFinite(pop.dementiaOnsetAge[i]);
    const hasMci = Number.isFinite(pop.mciOnsetAge[i]);
    if (hasDem) {
      clinGroups[2].push(i);
    } else if (hasMci) {
      clinGroups[1].push(i);
    } else if (deathAge >= 65) {
      clinGroups[0].push(i);
    }
  }

  const sampledIdsSet = new Set<number>();
  for (const bucket of [...apoeGroups, ...clinGroups]) {
    for (const id of takeEvenSample(bucket, MAX_SAMPLE_PER_STRATUM)) {
      sampledIdsSet.add(id);
    }
  }
  const sampledIds = Int32Array.from(sampledIdsSet).sort((a, b) => a - b);

  const apoeRole = new Int8Array(world.count).fill(-1);
  const clinRole = new Int8Array(world.count).fill(-1);
  for (let g = 0; g < 3; g++) {
    for (const id of takeEvenSample(apoeGroups[g] ?? [], MAX_SAMPLE_PER_STRATUM)) {
      apoeRole[id] = g;
    }
    for (const id of takeEvenSample(clinGroups[g] ?? [], MAX_SAMPLE_PER_STRATUM)) {
      clinRole[id] = g;
    }
  }

  const amyByApoe = [
    createTrajectoryAcc(nAges),
    createTrajectoryAcc(nAges),
    createTrajectoryAcc(nAges),
  ] as const;
  const tauByApoe = [
    createTrajectoryAcc(nAges),
    createTrajectoryAcc(nAges),
    createTrajectoryAcc(nAges),
  ] as const;
  const memByApoe = [
    createTrajectoryAcc(nAges),
    createTrajectoryAcc(nAges),
    createTrajectoryAcc(nAges),
  ] as const;
  const memByClin = [
    createTrajectoryAcc(nAges),
    createTrajectoryAcc(nAges),
    createTrajectoryAcc(nAges),
  ] as const;
  const hipByClin = [
    createTrajectoryAcc(nAges),
    createTrajectoryAcc(nAges),
    createTrajectoryAcc(nAges),
  ] as const;

  if (sampledIds.length > 0) {
    replayCohortSlots(world, sampledIds, 95, (slots) => {
      const id = slots.personId;
      const aGrp = apoeRole[id] ?? -1;
      const cGrp = clinRole[id] ?? -1;

      for (let k = 0; k < nAges; k++) {
        const age = TRAJECTORY_AGES[k];
        if (age === undefined) continue;
        const slot = age - AGE_MIN;
        if (slots.slotValid[slot] !== 1 || age > slots.deathAge) break;

        if (aGrp >= 0 && aGrp <= 2) {
          const amyVal = slots.amyloidCl[slot] ?? Number.NaN;
          const tauVal = slots.tauSuvr[slot] ?? Number.NaN;
          const memVal = slots.episodicOut[slot] ?? Number.NaN;
          const amyAcc = amyByApoe[aGrp];
          const tauAcc = tauByApoe[aGrp];
          const memAcc = memByApoe[aGrp];
          if (amyAcc && Number.isFinite(amyVal)) {
            amyAcc.sums[k] = (amyAcc.sums[k] ?? 0) + amyVal;
            amyAcc.counts[k] = (amyAcc.counts[k] ?? 0) + 1;
          }
          if (tauAcc && Number.isFinite(tauVal)) {
            tauAcc.sums[k] = (tauAcc.sums[k] ?? 0) + tauVal;
            tauAcc.counts[k] = (tauAcc.counts[k] ?? 0) + 1;
          }
          if (memAcc && Number.isFinite(memVal)) {
            memAcc.sums[k] = (memAcc.sums[k] ?? 0) + memVal;
            memAcc.counts[k] = (memAcc.counts[k] ?? 0) + 1;
          }
        }

        if (cGrp >= 0 && cGrp <= 2) {
          const memVal = slots.episodicOut[slot] ?? Number.NaN;
          const hipVal = slots.hippocampusMl[slot] ?? Number.NaN;
          const memAcc = memByClin[cGrp];
          const hipAcc = hipByClin[cGrp];
          if (memAcc && Number.isFinite(memVal)) {
            memAcc.sums[k] = (memAcc.sums[k] ?? 0) + memVal;
            memAcc.counts[k] = (memAcc.counts[k] ?? 0) + 1;
          }
          if (hipAcc && Number.isFinite(hipVal)) {
            hipAcc.sums[k] = (hipAcc.sums[k] ?? 0) + hipVal;
            hipAcc.counts[k] = (hipAcc.counts[k] ?? 0) + 1;
          }
        }
      }
    });
  }

  const panels: readonly PanelSpec[] = [
    {
      title: "Amyloid PET (CL) by APOE e4 Dosage",
      yLabel: "Centiloids (CL)",
      threshold: { value: 20, label: "A+ (20 CL)" },
      series: [
        { label: "e4=0", color: "#2563eb", dashed: false, points: accToSeriesPoints(amyByApoe[0]) },
        { label: "e4=1", color: "#d97706", dashed: false, points: accToSeriesPoints(amyByApoe[1]) },
        { label: "e4=2", color: "#dc2626", dashed: false, points: accToSeriesPoints(amyByApoe[2]) },
      ],
    },
    {
      title: "Tau PET (SUVR) by APOE e4 Dosage",
      yLabel: "Temporal Tau SUVR",
      threshold: { value: 1.3, label: "T+ (1.30)" },
      series: [
        { label: "e4=0", color: "#2563eb", dashed: false, points: accToSeriesPoints(tauByApoe[0]) },
        { label: "e4=1", color: "#d97706", dashed: false, points: accToSeriesPoints(tauByApoe[1]) },
        { label: "e4=2", color: "#dc2626", dashed: false, points: accToSeriesPoints(tauByApoe[2]) },
      ],
    },
    {
      title: "Episodic Memory (SD) by APOE & Clinical Fate",
      yLabel: "Episodic Memory (SD)",
      series: [
        { label: "e4=0", color: "#2563eb", dashed: true, points: accToSeriesPoints(memByApoe[0]) },
        { label: "e4=2", color: "#f97316", dashed: true, points: accToSeriesPoints(memByApoe[2]) },
        {
          label: "Remained CU",
          color: "#16a34a",
          dashed: false,
          points: accToSeriesPoints(memByClin[0]),
        },
        {
          label: "MCI (no Dem)",
          color: "#7c3aed",
          dashed: false,
          points: accToSeriesPoints(memByClin[1]),
        },
        {
          label: "Dementia",
          color: "#dc2626",
          dashed: false,
          points: accToSeriesPoints(memByClin[2]),
        },
      ],
    },
    {
      title: "Hippocampal Volume (mL) by Clinical Fate",
      yLabel: "Hippocampus (mL)",
      series: [
        {
          label: "Remained CU",
          color: "#16a34a",
          dashed: false,
          points: accToSeriesPoints(hipByClin[0]),
        },
        {
          label: "MCI (no Dem)",
          color: "#7c3aed",
          dashed: false,
          points: accToSeriesPoints(hipByClin[1]),
        },
        {
          label: "Dementia",
          color: "#dc2626",
          dashed: false,
          points: accToSeriesPoints(hipByClin[2]),
        },
      ],
    },
  ];

  const width = 1040;
  const height = 740;
  const panelW = 482;
  const panelH = 304;
  const gapX = 24;
  const gapY = 20;
  const startX = 26;
  const startY = 82;

  const subtitle =
    `True latent age trajectories (ages 40-95) | N=${world.count.toLocaleString("en-US")}, ` +
    `seed=${world.seed}, replayed stratified sample=${sampledIds.length.toLocaleString("en-US")} lives`;

  const svgParts: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="BCAS Representative Life-Course Trajectories">`,
    "<style>",
    "  .title { font: 700 18px system-ui, -apple-system, sans-serif; fill: #0f172a; }",
    "  .subtitle { font: 400 12px system-ui, -apple-system, sans-serif; fill: #475569; }",
    "  .panel-title { font: 700 13px system-ui, -apple-system, sans-serif; fill: #1e293b; }",
    "  .axis { font: 400 10px ui-monospace, SFMono-Regular, Menlo, monospace; fill: #64748b; }",
    "  .axis-lbl { font: 600 11px system-ui, -apple-system, sans-serif; fill: #475569; }",
    "  .legend { font: 500 10.5px system-ui, -apple-system, sans-serif; fill: #334155; }",
    "</style>",
    `<rect width="${width}" height="${height}" fill="#f8fafc" />`,
    `<text x="28" y="38" class="title">BCAS Representative Age Trajectories by APOE &amp; Clinical Outcome</text>`,
    `<text x="28" y="58" class="subtitle">${escapeXml(subtitle)}</text>`,
  ];

  for (let idx = 0; idx < panels.length; idx++) {
    const panel = panels[idx];
    if (!panel) continue;
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = startX + col * (panelW + gapX);
    const y = startY + row * (panelH + gapY);
    svgParts.push(renderPanel(panel, x, y, panelW, panelH));
  }

  svgParts.push("</svg>");
  return `${svgParts.join("\n")}\n`;
}
