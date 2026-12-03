import { MEASUREMENT_PHENOTYPE_SPECS, type PhenotypeId } from "@bcas/core";
import type { RunPipelinePayload } from "./protocol.ts";

function escXml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function fmtC(n: number): string {
  if (!Number.isFinite(n)) return "0";
  return Number(n.toFixed(2)).toString();
}

function niceTicks(lo: number, hi: number, targetCount = 4): number[] {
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

function getPhenoLabelUnit(pheno: PhenotypeId): {
  readonly label: string;
  readonly unit: string;
  readonly digits: number;
} {
  const spec = MEASUREMENT_PHENOTYPE_SPECS.find((s) => s.key === pheno);
  const label = spec?.label ?? pheno;
  const unit = spec?.unit ?? "";
  const digits = pheno === "mmse" || pheno === "wba" || pheno === "tiv" || pheno === "amy" ? 0 : 2;
  return { label, unit, digits };
}

/**
 * Pure SVG scatter for Stage 3 Selection (`selPlot`):
 * - Thinned seekers (muted gray), false-negative missed criteria (emerald), criteria-meeting (tinted),
 *   selected bold, and false positives selected under noisy measurement (hollow ringed circles).
 * - Resilience preset (`resil` + `mem`) switches X-axis to Tau PET SUVR with expected + `+cut SD` lines.
 */
export function renderSelectionScatterSvg(pipeline: RunPipelinePayload): string {
  const sel = pipeline.selection;
  const pts = sel.points;
  const meta = getPhenoLabelUnit(sel.yVar);
  const isResilTau = sel.strategy === "resil" && sel.resilienceFit !== null && sel.yVar === "mem";
  const isMeasured = sel.criterionBasis === "measured";

  const width = 760;
  const height = 340;
  const m = { l: 56, r: 18, t: 36, b: 44 };
  const pw = width - m.l - m.r;
  const ph = height - m.t - m.b;

  if (pts.length === 0) {
    return `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Selection scatter plot"><rect x="0" y="0" width="${width}" height="${height}" rx="8" fill="var(--svg-surface, #ffffff)" /><text x="${width / 2}" y="${height / 2}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="var(--svg-muted, #64748b)">No enrolled seekers fall inside ages ${sel.ageMin}–${sel.ageMax}.</text></svg>`;
  }

  let xMin = isResilTau ? 0.9 : sel.ageMin - 0.8;
  let xMax = isResilTau ? 2.6 : sel.ageMax + 0.8;
  if (isResilTau) {
    let loT = Number.POSITIVE_INFINITY;
    let hiT = Number.NEGATIVE_INFINITY;
    for (const p of pts) {
      if (Number.isFinite(p.tauSuvr)) {
        if (p.tauSuvr < loT) loT = p.tauSuvr;
        if (p.tauSuvr > hiT) hiT = p.tauSuvr;
      }
    }
    if (Number.isFinite(loT) && Number.isFinite(hiT) && hiT > loT) {
      xMin = Math.max(0.85, loT - 0.06);
      xMax = hiT + 0.06;
    }
  }

  let yMin = Number.POSITIVE_INFINITY;
  let yMax = Number.NEGATIVE_INFINITY;
  for (const p of pts) {
    const v = isMeasured ? p.yMeas : p.yTrue;
    if (Number.isFinite(v)) {
      if (v < yMin) yMin = v;
      if (v > yMax) yMax = v;
    }
  }
  for (const thr of sel.thresholds) {
    if (thr.value < yMin) yMin = thr.value;
    if (thr.value > yMax) yMax = thr.value;
  }
  if (!(yMax > yMin)) {
    yMin = 0;
    yMax = 1;
  }
  const yPad = (yMax - yMin) * 0.07;
  yMin -= yPad;
  yMax += yPad;

  const toX = (xv: number): number =>
    m.l + ((Math.max(xMin, Math.min(xMax, xv)) - xMin) / Math.max(1e-6, xMax - xMin)) * pw;
  const toY = (yv: number): number =>
    m.t + (1 - (Math.max(yMin, Math.min(yMax, yv)) - yMin) / Math.max(1e-6, yMax - yMin)) * ph;

  const parts: string[] = [
    `<svg class="study-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escXml(`${meta.label} across ${pts.length} seekers and ${sel.selectedCount} selected participants`)}">`,
    `<rect x="0" y="0" width="${width}" height="${height}" rx="8" fill="var(--svg-surface, #ffffff)" />`,
    `<text x="${m.l}" y="22" font-family="system-ui, sans-serif" font-size="13" font-weight="700" fill="var(--svg-text, #0f172a)">${escXml(`${meta.label}${meta.unit ? ` (${meta.unit})` : ""} — ${sel.preset} (${sel.criterionBasis})`)}</text>`,
  ];

  const yTicks = niceTicks(yMin, yMax, 5);
  for (const tv of yTicks) {
    const py = toY(tv);
    parts.push(
      `<line x1="${m.l}" y1="${fmtC(py)}" x2="${m.l + pw}" y2="${fmtC(py)}" stroke="var(--svg-border, #cbd5e1)" stroke-width="0.7" opacity="0.5" />`,
      `<text x="${m.l - 6}" y="${fmtC(py + 3.5)}" text-anchor="end" font-family="ui-monospace, monospace" font-size="10" fill="var(--svg-muted, #475569)">${tv.toFixed(meta.digits)}</text>`,
    );
  }

  const xTicks = niceTicks(xMin, xMax, 6);
  for (const xv of xTicks) {
    const px = toX(xv);
    parts.push(
      `<line x1="${fmtC(px)}" y1="${m.t + ph}" x2="${fmtC(px)}" y2="${m.t + ph + 4}" stroke="var(--svg-border, #94a3b8)" stroke-width="1" />`,
      `<text x="${fmtC(px)}" y="${m.t + ph + 16}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10" fill="var(--svg-muted, #475569)">${isResilTau ? xv.toFixed(2) : xv.toFixed(0)}</text>`,
    );
  }
  parts.push(
    `<rect x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" fill="none" stroke="var(--svg-border, #94a3b8)" stroke-width="1.2" />`,
    `<text x="${fmtC(m.l + pw / 2)}" y="${height - 8}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="11" fill="var(--svg-muted, #475569)">${isResilTau ? "Tau PET (SUVR)" : "Age in study year (years)"}</text>`,
  );

  // Threshold or Resilience expected/cut lines
  if (isResilTau && sel.resilienceFit) {
    const fit = sel.resilienceFit;
    const exp = (t: number) => fit.intercept + fit.slope * t;
    const cutY = (t: number) => exp(t) + fit.cutSd * fit.residSd;
    parts.push(
      `<line x1="${fmtC(toX(xMin))}" y1="${fmtC(toY(exp(xMin)))}" x2="${fmtC(toX(xMax))}" y2="${fmtC(toY(exp(xMax)))}" stroke="var(--svg-text, #0f172a)" stroke-width="1.6" />`,
      `<line x1="${fmtC(toX(xMin))}" y1="${fmtC(toY(cutY(xMin)))}" x2="${fmtC(toX(xMax))}" y2="${fmtC(toY(cutY(xMax)))}" stroke="var(--accent, #1d4ed8)" stroke-width="1.6" stroke-dasharray="5,4" />`,
    );
  } else {
    for (const thr of sel.thresholds) {
      if (thr.value < yMin || thr.value > yMax) continue;
      const py = toY(thr.value);
      parts.push(
        `<line x1="${m.l}" y1="${fmtC(py)}" x2="${m.l + pw}" y2="${fmtC(py)}" stroke="var(--svg-muted, #475569)" stroke-width="1.4" stroke-dasharray="5,4" />`,
        `<text x="${m.l + pw - 6}" y="${fmtC(py - 5)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="10" font-weight="700" fill="var(--svg-muted, #475569)">${escXml(thr.label)}</text>`,
      );
    }
  }

  // Jitter age deterministically using personId so points don't stack in integer columns
  const getX = (p: (typeof pts)[number]): number => {
    if (isResilTau) return toX(p.tauSuvr);
    const jitter = (((p.personId * 2654435761) % 1000) / 1000 - 0.5) * 0.85;
    return toX(p.age + jitter);
  };
  const getY = (p: (typeof pts)[number]): number => toY(isMeasured ? p.yMeas : p.yTrue);

  // Layer 1: Background seekers not meeting criteria
  for (const p of pts) {
    if (p.measEligible || (isMeasured && p.trueEligible) || p.selected) continue;
    parts.push(
      `<circle cx="${fmtC(getX(p))}" cy="${fmtC(getY(p))}" r="2" fill="var(--svg-muted, #94a3b8)" opacity="0.32" data-person-id="${p.personId}" data-age="${p.age}" data-val="${(isMeasured ? p.yMeas : p.yTrue).toFixed(meta.digits)}" data-true="${p.yTrue.toFixed(meta.digits)}" data-tag="Seeker" />`,
    );
  }

  // Layer 2: False-negative missed (true eligible but missed under measured criteria)
  if (isMeasured) {
    for (const p of pts) {
      if (!p.trueEligible || p.measEligible) continue;
      parts.push(
        `<circle cx="${fmtC(getX(p))}" cy="${fmtC(getY(p))}" r="2.6" fill="#10b981" opacity="0.72" data-person-id="${p.personId}" data-age="${p.age}" data-val="${p.yMeas.toFixed(meta.digits)}" data-true="${p.yTrue.toFixed(meta.digits)}" data-tag="Missed (FN)" />`,
      );
    }
  }

  // Layer 3: Criteria-meeting unselected seekers
  for (const p of pts) {
    if (!p.measEligible || p.selected) continue;
    parts.push(
      `<circle cx="${fmtC(getX(p))}" cy="${fmtC(getY(p))}" r="2.4" fill="var(--accent, #2563eb)" opacity="0.32" data-person-id="${p.personId}" data-age="${p.age}" data-val="${(isMeasured ? p.yMeas : p.yTrue).toFixed(meta.digits)}" data-true="${p.yTrue.toFixed(meta.digits)}" data-tag="Eligible" />`,
    );
  }

  // Layer 4: Selected participants (hollow ring if false positive under measured mode)
  for (const p of pts) {
    if (!p.selected) continue;
    const isFp = isMeasured && !p.trueEligible;
    const tag = isFp ? "Selected (FP)" : "Selected";
    if (isFp) {
      parts.push(
        `<circle cx="${fmtC(getX(p))}" cy="${fmtC(getY(p))}" r="4.2" fill="var(--svg-surface, #ffffff)" stroke="#dc2626" stroke-width="1.8" data-person-id="${p.personId}" data-age="${p.age}" data-val="${p.yMeas.toFixed(meta.digits)}" data-true="${p.yTrue.toFixed(meta.digits)}" data-tag="${tag}" />`,
      );
    } else {
      parts.push(
        `<circle cx="${fmtC(getX(p))}" cy="${fmtC(getY(p))}" r="3.8" fill="var(--accent, #1d4ed8)" stroke="var(--svg-surface, #ffffff)" stroke-width="0.9" data-person-id="${p.personId}" data-age="${p.age}" data-val="${(isMeasured ? p.yMeas : p.yTrue).toFixed(meta.digits)}" data-true="${p.yTrue.toFixed(meta.digits)}" data-tag="${tag}" />`,
      );
    }
  }

  parts.push("</svg>");
  return parts.join("\n");
}

/**
 * Pure SVG Measured vs. True scatter for Stage 4 Measurement with dashed y=x identity & OLS fit line.
 */
export function renderMeasurementScatterSvg(pipeline: RunPipelinePayload): string {
  const m = pipeline.measurement;
  const pts = m.measuredVsTruePoints;
  const meta = getPhenoLabelUnit(m.focusPhenotype);
  const width = 460;
  const height = 310;
  const pad = { l: 52, r: 16, t: 34, b: 40 };
  const pw = width - pad.l - pad.r;
  const ph = height - pad.t - pad.b;

  if (pts.length === 0) {
    return `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Measured vs true scatter"><rect x="0" y="0" width="${width}" height="${height}" rx="8" fill="var(--svg-surface, #ffffff)" /><text x="${width / 2}" y="${height / 2}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" fill="var(--svg-muted, #64748b)">No selected participants to measure.</text></svg>`;
  }

  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (const p of pts) {
    lo = Math.min(lo, p.trueVal, p.measVal);
    hi = Math.max(hi, p.trueVal, p.measVal);
  }
  if (!(hi > lo)) {
    lo -= 1;
    hi += 1;
  }
  const margin = (hi - lo) * 0.06;
  lo -= margin;
  hi += margin;

  const toX = (v: number): number => pad.l + ((v - lo) / (hi - lo)) * pw;
  const toY = (v: number): number => pad.t + (1 - (v - lo) / (hi - lo)) * ph;

  const rTxt = m.fitR !== null ? `r=${m.fitR.toFixed(2)}` : "r=N/A";
  const slopeTxt = m.fitSlope !== null ? `slope=${m.fitSlope.toFixed(2)}` : "";

  const parts: string[] = [
    `<svg class="study-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escXml(`${meta.label}: measured against true`)}">`,
    `<rect x="0" y="0" width="${width}" height="${height}" rx="8" fill="var(--svg-surface, #ffffff)" />`,
    `<text x="${pad.l}" y="22" font-family="system-ui, sans-serif" font-size="12.5" font-weight="700" fill="var(--svg-text, #0f172a)">${escXml(`${meta.label}: Measured vs. True (${rTxt}, ${slopeTxt})`)}</text>`,
  ];

  const ticks = niceTicks(lo, hi, 4);
  for (const tv of ticks) {
    const px = toX(tv);
    const py = toY(tv);
    parts.push(
      `<line x1="${pad.l}" y1="${fmtC(py)}" x2="${pad.l + pw}" y2="${fmtC(py)}" stroke="var(--svg-border, #cbd5e1)" stroke-width="0.6" opacity="0.45" />`,
      `<text x="${pad.l - 5}" y="${fmtC(py + 3)}" text-anchor="end" font-family="ui-monospace, monospace" font-size="9.5" fill="var(--svg-muted, #475569)">${tv.toFixed(meta.digits)}</text>`,
      `<text x="${fmtC(px)}" y="${pad.t + ph + 14}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="9.5" fill="var(--svg-muted, #475569)">${tv.toFixed(meta.digits)}</text>`,
    );
  }

  parts.push(
    `<rect x="${pad.l}" y="${pad.t}" width="${pw}" height="${ph}" fill="none" stroke="var(--svg-border, #94a3b8)" stroke-width="1.1" />`,
    // Identity y = x dashed line
    `<line x1="${fmtC(toX(lo))}" y1="${fmtC(toY(lo))}" x2="${fmtC(toX(hi))}" y2="${fmtC(toY(hi))}" stroke="var(--svg-muted, #64748b)" stroke-width="1.3" stroke-dasharray="4,3" />`,
  );

  // OLS fit line
  if (m.fitSlope !== null && m.fitIntercept !== null) {
    const y0 = m.fitIntercept + m.fitSlope * lo;
    const y1 = m.fitIntercept + m.fitSlope * hi;
    parts.push(
      `<line x1="${fmtC(toX(lo))}" y1="${fmtC(toY(y0))}" x2="${fmtC(toX(hi))}" y2="${fmtC(toY(y1))}" stroke="var(--svg-text, #0f172a)" stroke-width="1.8" />`,
    );
  }

  for (const p of pts) {
    parts.push(
      `<circle cx="${fmtC(toX(p.trueVal))}" cy="${fmtC(toY(p.measVal))}" r="2.8" fill="var(--accent, #2563eb)" opacity="0.58" data-person-id="${p.personId}" data-age="${p.age}" data-val="${p.measVal.toFixed(meta.digits)}" data-true="${p.trueVal.toFixed(meta.digits)}" />`,
    );
  }

  parts.push(
    `<text x="${fmtC(pad.l + pw / 2)}" y="${height - 6}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10.5" fill="var(--svg-muted, #475569)">${escXml(`True value${meta.unit ? ` (${meta.unit})` : ""}`)}</text>`,
    `<text x="14" y="${fmtC(pad.t + ph / 2)}" transform="rotate(-90 14 ${fmtC(pad.t + ph / 2)})" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10.5" fill="var(--svg-muted, #475569)">Measured</text>`,
    "</svg>",
  );
  return parts.join("\n");
}

/**
 * Pure SVG 4-cadence Practice Effect curve across Tests 1–8 vs dashed ceiling.
 */
export function renderPracticeCurvesSvg(pipeline: RunPipelinePayload): string {
  const pc = pipeline.measurement.practiceCurve;
  const width = 460;
  const height = 310;
  const pad = { l: 52, r: 16, t: 34, b: 48 };
  const pw = width - pad.l - pad.r;
  const ph = height - pad.t - pad.b;

  if (pc.cap <= 0) {
    return `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Practice effect curve"><rect x="0" y="0" width="${width}" height="${height}" rx="8" fill="var(--svg-surface, #ffffff)" /><text x="${pad.l}" y="22" font-family="system-ui, sans-serif" font-size="12.5" font-weight="700" fill="var(--svg-text, #0f172a)">${escXml(`${pc.label}: Practice Effect`)}</text><text x="${width / 2}" y="${height / 2}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" fill="var(--svg-muted, #64748b)">Practice gain = 0 (biomedical/inactive for this phenotype).</text></svg>`;
  }

  const yTop = Math.max(pc.cap * 1.12, 0.05);
  const xTo = (testNum: number): number => pad.l + ((testNum - 1) / 7) * pw;
  const yTo = (val: number): number => pad.t + (1 - val / yTop) * ph;

  const colors = ["#dc2626", "#d97706", "#2563eb", "#059669"];
  const parts: string[] = [
    `<svg class="study-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${escXml(`${pc.label} 4-cadence practice effect curve across Tests 1 to 8`)}">`,
    `<rect x="0" y="0" width="${width}" height="${height}" rx="8" fill="var(--svg-surface, #ffffff)" />`,
    `<text x="${pad.l}" y="22" font-family="system-ui, sans-serif" font-size="12.5" font-weight="700" fill="var(--svg-text, #0f172a)">${escXml(`${pc.label}: Practice Saturation (h=${pc.halfLife.toFixed(1)}y)`)}</text>`,
  ];

  const ticks = niceTicks(0, yTop, 4);
  for (const tv of ticks) {
    const py = yTo(tv);
    parts.push(
      `<line x1="${pad.l}" y1="${fmtC(py)}" x2="${pad.l + pw}" y2="${fmtC(py)}" stroke="var(--svg-border, #cbd5e1)" stroke-width="0.6" opacity="0.45" />`,
      `<text x="${pad.l - 5}" y="${fmtC(py + 3)}" text-anchor="end" font-family="ui-monospace, monospace" font-size="9.5" fill="var(--svg-muted, #475569)">${tv.toFixed(2)}</text>`,
    );
  }
  for (const tNum of pc.tests) {
    const px = xTo(tNum);
    parts.push(
      `<text x="${fmtC(px)}" y="${pad.t + ph + 14}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="9.5" fill="var(--svg-muted, #475569)">T${tNum}</text>`,
    );
  }

  parts.push(
    `<rect x="${pad.l}" y="${pad.t}" width="${pw}" height="${ph}" fill="none" stroke="var(--svg-border, #94a3b8)" stroke-width="1.1" />`,
    // Ceiling line
    `<line x1="${pad.l}" y1="${fmtC(yTo(pc.cap))}" x2="${pad.l + pw}" y2="${fmtC(yTo(pc.cap))}" stroke="var(--svg-muted, #475569)" stroke-width="1.3" stroke-dasharray="4,3" />`,
    `<text x="${pad.l + pw - 4}" y="${fmtC(yTo(pc.cap) - 4)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="9.5" fill="var(--svg-muted, #475569)">Ceiling ${pc.cap.toFixed(2)}</text>`,
  );

  for (let cIdx = 0; cIdx < pc.cadences.length; cIdx++) {
    const cad = pc.cadences[cIdx];
    if (!cad) continue;
    const col = colors[cIdx] ?? "#2563eb";
    const isFuCadence = cad.months === pipeline.followup.stepMonths;
    const ptsAttr = cad.gains
      .map((g, idx) => `${fmtC(xTo(pc.tests[idx] ?? idx + 1))},${fmtC(yTo(g))}`)
      .join(" ");
    parts.push(
      `<polyline fill="none" stroke="${col}" stroke-width="${isFuCadence ? "2.8" : "1.8"}" points="${ptsAttr}" />`,
    );
    const lastG = cad.gains[cad.gains.length - 1] ?? 0;
    const lx = pad.l + cIdx * 102;
    parts.push(
      `<line x1="${lx}" y1="${height - 14}" x2="${lx + 14}" y2="${height - 14}" stroke="${col}" stroke-width="${isFuCadence ? "2.8" : "2"}" />`,
      `<text x="${lx + 18}" y="${height - 10}" font-family="system-ui, sans-serif" font-size="9.5" fill="var(--svg-text, #0f172a)">${escXml(`${cad.months}m`)}</text>`,
    );
    void lastG;
  }

  parts.push("</svg>");
  return parts.join("\n");
}

/**
 * Pure SVG Attrition & Retention curve (`% Alive`, `% Still in study`, `% Seen`) across follow-up visits.
 */
export function renderAttritionRetentionSvg(pipeline: RunPipelinePayload): string {
  const curve = pipeline.measurement.attritionCurve;
  const gap = pipeline.measurement.attritionMeanDropDiff;
  const width = 460;
  const height = 310;
  const pad = { l: 48, r: 16, t: 34, b: 48 };
  const pw = width - pad.l - pad.r;
  const ph = height - pad.t - pad.b;

  if (curve.length < 2) {
    return `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Attrition and retention curve"><rect x="0" y="0" width="${width}" height="${height}" rx="8" fill="var(--svg-surface, #ffffff)" /><text x="${width / 2}" y="${height / 2}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" fill="var(--svg-muted, #64748b)">Need at least 2 follow-up visits for retention curve.</text></svg>`;
  }

  const maxYrs = Math.max(0.5, curve[curve.length - 1]?.years ?? 1);
  const toX = (yr: number): number => pad.l + (yr / maxYrs) * pw;
  const toY = (pct: number): number => pad.t + (1 - Math.max(0, Math.min(100, pct)) / 100) * ph;

  const parts: string[] = [
    `<svg class="study-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Participant retention across follow-up visits">`,
    `<rect x="0" y="0" width="${width}" height="${height}" rx="8" fill="var(--svg-surface, #ffffff)" />`,
    `<text x="${pad.l}" y="22" font-family="system-ui, sans-serif" font-size="12.5" font-weight="700" fill="var(--svg-text, #0f172a)">Retention &amp; Attrition Across Visits</text>`,
  ];

  for (const pct of [0, 25, 50, 75, 100]) {
    const py = toY(pct);
    parts.push(
      `<line x1="${pad.l}" y1="${fmtC(py)}" x2="${pad.l + pw}" y2="${fmtC(py)}" stroke="var(--svg-border, #cbd5e1)" stroke-width="0.6" opacity="0.45" />`,
      `<text x="${pad.l - 5}" y="${fmtC(py + 3)}" text-anchor="end" font-family="ui-monospace, monospace" font-size="9.5" fill="var(--svg-muted, #475569)">${pct}%</text>`,
    );
  }
  for (const pt of curve) {
    const px = toX(pt.years);
    parts.push(
      `<text x="${fmtC(px)}" y="${pad.t + ph + 14}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="9.5" fill="var(--svg-muted, #475569)">${pt.years.toFixed(1)}y</text>`,
    );
  }
  parts.push(
    `<rect x="${pad.l}" y="${pad.t}" width="${pw}" height="${ph}" fill="none" stroke="var(--svg-border, #94a3b8)" stroke-width="1.1" />`,
  );

  const poly = (getter: (p: (typeof curve)[number]) => number) =>
    curve.map((p) => `${fmtC(toX(p.years))},${fmtC(toY(getter(p)))}`).join(" ");

  parts.push(
    `<polyline fill="none" stroke="var(--svg-muted, #64748b)" stroke-width="1.8" stroke-dasharray="4,3" points="${poly((p) => p.alivePct)}" />`,
    `<polyline fill="none" stroke="#2563eb" stroke-width="2.1" points="${poly((p) => p.inStudyPct)}" />`,
    `<polyline fill="none" stroke="#059669" stroke-width="2.3" points="${poly((p) => p.seenPct)}" />`,
  );

  if (gap !== null && Number.isFinite(gap)) {
    parts.push(
      `<text x="${pad.l + 8}" y="${pad.t + ph - 8}" font-family="system-ui, sans-serif" font-size="10" font-weight="600" fill="#dc2626">${escXml(`Dropout slope gap: ${gap >= 0 ? "+" : ""}${gap.toFixed(3)}/yr faster decline`)}</text>`,
    );
  }

  parts.push(
    `<line x1="${pad.l}" y1="${height - 14}" x2="${pad.l + 16}" y2="${height - 14}" stroke="var(--svg-muted, #64748b)" stroke-width="1.8" stroke-dasharray="4,3" /><text x="${pad.l + 20}" y="${height - 10}" font-family="system-ui, sans-serif" font-size="9.5" fill="var(--svg-text, #0f172a)">% Alive</text>`,
    `<line x1="${pad.l + 90}" y1="${height - 14}" x2="${pad.l + 106}" y2="${height - 14}" stroke="#2563eb" stroke-width="2.1" /><text x="${pad.l + 110}" y="${height - 10}" font-family="system-ui, sans-serif" font-size="9.5" fill="var(--svg-text, #0f172a)">% In study</text>`,
    `<line x1="${pad.l + 195}" y1="${height - 14}" x2="${pad.l + 211}" y2="${height - 14}" stroke="#059669" stroke-width="2.3" /><text x="${pad.l + 215}" y="${height - 10}" font-family="system-ui, sans-serif" font-size="9.5" fill="var(--svg-text, #0f172a)">% Seen</text>`,
    "</svg>",
  );
  return parts.join("\n");
}
