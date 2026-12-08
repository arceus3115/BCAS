import { MEASUREMENT_PHENOTYPE_SPECS, type PhenotypeId } from "@bcas/core";
import { CB_CSS } from "./palette.ts";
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
    return `<svg class="study-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Selection scatter plot"><rect x="0" y="0" width="${width}" height="${height}" rx="8" fill="var(--svg-surface, #ffffff)" /><text x="${width / 2}" y="${height / 2}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="var(--svg-muted, #64748b)">No enrolled seekers fall inside ages ${sel.ageMin}–${sel.ageMax}.</text></svg>`;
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
  const toYUnclamped = (yv: number): number =>
    m.t + (1 - (yv - yMin) / Math.max(1e-6, yMax - yMin)) * ph;

  const parts: string[] = [
    `<svg class="study-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${escXml(`${meta.label} across ${pts.length} seekers and ${sel.selectedCount} selected participants`)}">`,
    `<defs><clipPath id="sel-plot-clip"><rect x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" /></clipPath></defs>`,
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

  // Threshold or Resilience expected/cut lines (clipped cleanly to plot box so slopes never distort)
  if (isResilTau && sel.resilienceFit) {
    const fit = sel.resilienceFit;
    const exp = (t: number) => fit.intercept + fit.slope * t;
    const cutY = (t: number) => exp(t) + fit.cutSd * fit.residSd;
    parts.push(
      `<g clip-path="url(#sel-plot-clip)">`,
      `<line x1="${fmtC(toX(xMin))}" y1="${fmtC(toYUnclamped(exp(xMin)))}" x2="${fmtC(toX(xMax))}" y2="${fmtC(toYUnclamped(exp(xMax)))}" stroke="var(--svg-text, #0f172a)" stroke-width="1.6" />`,
      `<line x1="${fmtC(toX(xMin))}" y1="${fmtC(toYUnclamped(cutY(xMin)))}" x2="${fmtC(toX(xMax))}" y2="${fmtC(toYUnclamped(cutY(xMax)))}" stroke="var(--accent, #1d4ed8)" stroke-width="1.6" stroke-dasharray="5,4" />`,
      `</g>`,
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
      `<circle class="study-dot" cx="${fmtC(getX(p))}" cy="${fmtC(getY(p))}" r="2" fill="var(--svg-muted, #94a3b8)" opacity="0.32" data-person-id="${p.personId}" data-age="${p.age}" data-val="${(isMeasured ? p.yMeas : p.yTrue).toFixed(meta.digits)}" data-true="${p.yTrue.toFixed(meta.digits)}" data-tag="Seeker" />`,
    );
  }

  // Layer 2: False-negative missed (true eligible but missed under measured criteria)
  if (isMeasured) {
    for (const p of pts) {
      if (!p.trueEligible || p.measEligible) continue;
      parts.push(
        `<circle class="study-dot" cx="${fmtC(getX(p))}" cy="${fmtC(getY(p))}" r="2.8" fill="${CB_CSS.teal}" opacity="0.82" data-person-id="${p.personId}" data-age="${p.age}" data-val="${p.yMeas.toFixed(meta.digits)}" data-true="${p.yTrue.toFixed(meta.digits)}" data-tag="Missed (FN)" />`,
      );
    }
  }

  // Layer 3: Criteria-meeting unselected seekers
  for (const p of pts) {
    if (!p.measEligible || p.selected) continue;
    parts.push(
      `<circle class="study-dot" cx="${fmtC(getX(p))}" cy="${fmtC(getY(p))}" r="2.4" fill="var(--accent, #2563eb)" opacity="0.34" data-person-id="${p.personId}" data-age="${p.age}" data-val="${(isMeasured ? p.yMeas : p.yTrue).toFixed(meta.digits)}" data-true="${p.yTrue.toFixed(meta.digits)}" data-tag="Eligible" />`,
    );
  }

  // Layer 4: Selected participants (hollow ring if false positive under measured mode)
  for (const p of pts) {
    if (!p.selected) continue;
    const isFp = isMeasured && !p.trueEligible;
    const tag = isFp ? "Selected (FP)" : "Selected";
    if (isFp) {
      parts.push(
        `<circle class="study-dot" cx="${fmtC(getX(p))}" cy="${fmtC(getY(p))}" r="4.3" fill="var(--svg-surface, #ffffff)" stroke="${CB_CSS.vermilion}" stroke-width="1.9" data-person-id="${p.personId}" data-age="${p.age}" data-val="${p.yMeas.toFixed(meta.digits)}" data-true="${p.yTrue.toFixed(meta.digits)}" data-tag="${tag}" />`,
      );
    } else {
      parts.push(
        `<circle class="study-dot" cx="${fmtC(getX(p))}" cy="${fmtC(getY(p))}" r="3.8" fill="${CB_CSS.blue}" stroke="var(--svg-surface, #ffffff)" stroke-width="0.9" data-person-id="${p.personId}" data-age="${p.age}" data-val="${(isMeasured ? p.yMeas : p.yTrue).toFixed(meta.digits)}" data-true="${p.yTrue.toFixed(meta.digits)}" data-tag="${tag}" />`,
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
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Measured vs true scatter"><rect x="0" y="0" width="${width}" height="${height}" rx="8" fill="var(--svg-surface, #ffffff)" /><text x="${width / 2}" y="${height / 2}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" fill="var(--svg-muted, #64748b)">No selected participants to measure.</text></svg>`;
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
    `<svg class="study-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${escXml(`${meta.label}: measured against true`)}">`,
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
      `<circle cx="${fmtC(toX(p.trueVal))}" cy="${fmtC(toY(p.measVal))}" r="2.8" fill="${CB_CSS.blue}" opacity="0.58" data-person-id="${p.personId}" data-age="${p.age}" data-val="${p.measVal.toFixed(meta.digits)}" data-true="${p.trueVal.toFixed(meta.digits)}" />`,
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
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Practice effect curve"><rect x="0" y="0" width="${width}" height="${height}" rx="8" fill="var(--svg-surface, #ffffff)" /><text x="${pad.l}" y="22" font-family="system-ui, sans-serif" font-size="12.5" font-weight="700" fill="var(--svg-text, #0f172a)">${escXml(`${pc.label}: Practice Effect`)}</text><text x="${width / 2}" y="${height / 2}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" fill="var(--svg-muted, #64748b)">Practice gain = 0 (biomedical/inactive for this phenotype).</text></svg>`;
  }

  const yTop = Math.max(pc.cap * 1.12, 0.05);
  const xTo = (testNum: number): number => pad.l + ((testNum - 1) / 7) * pw;
  const yTo = (val: number): number => pad.t + (1 - val / yTop) * ph;

  const colors = [CB_CSS.vermilion, CB_CSS.amber, CB_CSS.blue, CB_CSS.teal];
  const parts: string[] = [
    `<svg class="study-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${escXml(`${pc.label} 4-cadence practice effect curve across Tests 1 to 8`)}">`,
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
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Attrition and retention curve"><rect x="0" y="0" width="${width}" height="${height}" rx="8" fill="var(--svg-surface, #ffffff)" /><text x="${width / 2}" y="${height / 2}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" fill="var(--svg-muted, #64748b)">Need at least 2 follow-up visits for retention curve.</text></svg>`;
  }

  const maxYrs = Math.max(0.5, curve[curve.length - 1]?.years ?? 1);
  const toX = (yr: number): number => pad.l + (yr / maxYrs) * pw;
  const toY = (pct: number): number => pad.t + (1 - Math.max(0, Math.min(100, pct)) / 100) * ph;

  const parts: string[] = [
    `<svg class="study-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Participant retention across follow-up visits">`,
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
    `<polyline fill="none" stroke="${CB_CSS.blue}" stroke-width="2.1" points="${poly((p) => p.inStudyPct)}" />`,
    `<polyline fill="none" stroke="${CB_CSS.teal}" stroke-width="2.3" points="${poly((p) => p.seenPct)}" />`,
  );

  if (gap !== null && Number.isFinite(gap)) {
    parts.push(
      `<text x="${pad.l + 8}" y="${pad.t + ph - 8}" font-family="system-ui, sans-serif" font-size="10" font-weight="600" fill="${CB_CSS.vermilion}">${escXml(`Dropout slope gap: ${gap >= 0 ? "+" : ""}${gap.toFixed(3)}/yr faster decline`)}</text>`,
    );
  }

  parts.push(
    `<line x1="${pad.l}" y1="${height - 14}" x2="${pad.l + 16}" y2="${height - 14}" stroke="var(--svg-muted, #64748b)" stroke-width="1.8" stroke-dasharray="4,3" /><text x="${pad.l + 20}" y="${height - 10}" font-family="system-ui, sans-serif" font-size="9.5" fill="var(--svg-text, #0f172a)">% Alive</text>`,
    `<line x1="${pad.l + 90}" y1="${height - 14}" x2="${pad.l + 106}" y2="${height - 14}" stroke="${CB_CSS.blue}" stroke-width="2.1" /><text x="${pad.l + 110}" y="${height - 10}" font-family="system-ui, sans-serif" font-size="9.5" fill="var(--svg-text, #0f172a)">% In study</text>`,
    `<line x1="${pad.l + 195}" y1="${height - 14}" x2="${pad.l + 211}" y2="${height - 14}" stroke="${CB_CSS.teal}" stroke-width="2.3" /><text x="${pad.l + 215}" y="${height - 10}" font-family="system-ui, sans-serif" font-size="9.5" fill="var(--svg-text, #0f172a)">% Seen</text>`,
    "</svg>",
  );
  return parts.join("\n");
}

function computeSpanBounds(values: readonly number[]): {
  readonly lo: number;
  readonly hi: number;
} {
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { lo: -1, hi: 1 };
  const pad = Math.max(0.15, (hi - lo) * 0.12);
  return { lo: lo - pad, hi: hi + pad };
}

/**
 * Pure ES2024 SVG: 2x2 Age x Group Clustered Bars + Jitter + 95% CI + Population Truth + Interaction p.
 */
export function renderAnalysisSplitBarsSvg(
  pipeline: RunPipelinePayload,
  options?: { readonly showMeasured?: boolean; readonly showTruth?: boolean },
): string {
  const a = pipeline.analysis;
  const split = a.splitSummary;
  const width = 920;
  const height = 365;
  if (!split.enabled || !split.groups) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Age-by-group split bar comparison"><rect width="${width}" height="${height}" rx="10" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" /><text x="${width / 2}" y="${height / 2}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="var(--svg-muted, #64748b)">Insufficient participants across age/group cells for split comparison.</text></svg>`;
  }

  const useMeas = options?.showMeasured ?? a.meas;
  const showTruth = options?.showTruth ?? a.truth;
  const [g0, g1] = split.groups;
  const meta = getPhenoLabelUnit(a.yVar);

  const vals: number[] = [];
  for (const g of [g0, g1]) {
    if (g.meanAllAliveTrue !== null) vals.push(g.meanAllAliveTrue);
    for (const c of [g.low, g.high]) {
      const m = useMeas ? c.meanMeas : c.meanTrue;
      const lo = useMeas ? c.ciLoMeas : c.ciLoTrue;
      const hi = useMeas ? c.ciHiMeas : c.ciHiTrue;
      const jit = useMeas ? c.jitterMeas : c.jitterTrue;
      if (m !== null) vals.push(m);
      if (lo !== null) vals.push(lo);
      if (hi !== null) vals.push(hi);
      for (const jv of jit) vals.push(jv);
    }
  }
  const { lo: yMinRaw, hi: yMaxRaw } = computeSpanBounds(vals);
  const yMin = yMinRaw > 0 && yMinRaw < (yMaxRaw - yMinRaw) * 0.35 ? 0 : yMinRaw;
  const yMax = yMaxRaw;

  const pad = { l: 74, r: 32, t: 68, b: 64 };
  const pw = width - pad.l - pad.r;
  const ph = height - pad.t - pad.b;
  const toY = (v: number): number => pad.t + (1 - (v - yMin) / Math.max(1e-6, yMax - yMin)) * ph;

  const pVal = useMeas ? split.interactionPMeas : split.interactionPTrue;
  const pText =
    pVal !== null && Number.isFinite(pVal)
      ? `Interaction p = ${pVal < 0.001 ? pVal.toExponential(2) : pVal.toFixed(3)}`
      : "Interaction p = N/A";

  const parts: string[] = [
    `<svg class="study-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="2-by-2 Age by Group Clustered Bar Comparison">`,
    `<rect width="${width}" height="${height}" rx="10" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" />`,
    `<text x="24" y="28" font-family="system-ui, sans-serif" font-size="15.5" font-weight="700" fill="var(--svg-text, #0f172a)">${escXml(`${meta.label} (${meta.unit || "SD"}) by Age Band × ${split.splitByLabel}`)}</text>`,
    `<text x="24" y="46" font-family="system-ui, sans-serif" font-size="11" fill="var(--svg-muted, #475569)">${escXml(`${useMeas ? "Measured" : "True"} values • ${split.thresholdLabel} • ${pText}`)}</text>`,
  ];

  for (const tick of niceTicks(yMin, yMax, 5)) {
    const py = toY(tick);
    if (py < pad.t - 2 || py > pad.t + ph + 2) continue;
    parts.push(
      `<line x1="${pad.l}" y1="${fmtC(py)}" x2="${pad.l + pw}" y2="${fmtC(py)}" stroke="var(--svg-border, #cbd5e1)" stroke-width="0.65" opacity="0.55" />`,
      `<text x="${pad.l - 8}" y="${fmtC(py + 3)}" text-anchor="end" font-family="ui-monospace, monospace" font-size="10" fill="var(--svg-muted, #475569)">${tick.toFixed(meta.digits)}</text>`,
    );
  }
  if (yMin <= 0 && yMax >= 0) {
    const zy = toY(0);
    parts.push(
      `<line x1="${pad.l}" y1="${fmtC(zy)}" x2="${pad.l + pw}" y2="${fmtC(zy)}" stroke="var(--svg-muted, #64748b)" stroke-width="1.1" stroke-dasharray="3,3" />`,
    );
  }
  parts.push(
    `<rect x="${pad.l}" y="${pad.t}" width="${pw}" height="${ph}" fill="none" stroke="var(--svg-border, #94a3b8)" stroke-width="1.2" />`,
  );

  const baselineY = yMin <= 0 && yMax >= 0 ? toY(0) : pad.t + ph;
  const bandCenters = [pad.l + pw * 0.27, pad.l + pw * 0.73];
  const barW = 92;
  const barColors = [CB_CSS.blue, CB_CSS.vermilion];

  [g0, g1].forEach((grp, bi) => {
    const cxBand = bandCenters[bi] ?? pad.l + pw * 0.5;
    if (showTruth && grp.meanAllAliveTrue !== null) {
      const ty = toY(grp.meanAllAliveTrue);
      parts.push(
        `<line x1="${fmtC(cxBand - 125)}" y1="${fmtC(ty)}" x2="${fmtC(cxBand + 125)}" y2="${fmtC(ty)}" stroke="${CB_CSS.teal}" stroke-width="2" stroke-dasharray="5,3" />`,
        `<text x="${fmtC(cxBand + 125)}" y="${fmtC(ty - 4)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="9.5" font-weight="600" fill="${CB_CSS.teal}">${escXml(`Truth ${grp.meanAllAliveTrue.toFixed(meta.digits)}`)}</text>`,
      );
    }

    [grp.low, grp.high].forEach((cell, gi) => {
      const cxBar = cxBand + (gi === 0 ? -56 : 56);
      const mean = useMeas ? cell.meanMeas : cell.meanTrue;
      const ciLo = useMeas ? cell.ciLoMeas : cell.ciLoTrue;
      const ciHi = useMeas ? cell.ciHiMeas : cell.ciHiTrue;
      const jit = useMeas ? cell.jitterMeas : cell.jitterTrue;
      const col = barColors[gi] ?? "#2563eb";

      if (mean !== null && Number.isFinite(mean)) {
        const my = toY(mean);
        const topY = Math.min(my, baselineY);
        const bh = Math.max(2, Math.abs(baselineY - my));
        parts.push(
          `<rect x="${fmtC(cxBar - barW / 2)}" y="${fmtC(topY)}" width="${barW}" height="${fmtC(bh)}" rx="3" fill="${col}" opacity="0.22" stroke="${col}" stroke-width="1.5" />`,
        );

        // Deterministic horizontal jitter dots inside bar column
        for (let ji = 0; ji < jit.length; ji++) {
          const jv = jit[ji];
          if (jv === undefined || !Number.isFinite(jv)) continue;
          const hash = ((ji * 2654435761) % 100) / 100 - 0.5;
          const jx = cxBar + hash * (barW * 0.64);
          const jy = toY(jv);
          parts.push(
            `<circle cx="${fmtC(jx)}" cy="${fmtC(jy)}" r="2.2" fill="${col}" opacity="0.45" />`,
          );
        }

        if (ciLo !== null && ciHi !== null) {
          const yLo = toY(ciLo);
          const yHi = toY(ciHi);
          parts.push(
            `<line x1="${fmtC(cxBar)}" y1="${fmtC(yLo)}" x2="${fmtC(cxBar)}" y2="${fmtC(yHi)}" stroke="var(--svg-text, #0f172a)" stroke-width="1.8" />`,
            `<line x1="${fmtC(cxBar - 8)}" y1="${fmtC(yLo)}" x2="${fmtC(cxBar + 8)}" y2="${fmtC(yLo)}" stroke="var(--svg-text, #0f172a)" stroke-width="1.8" />`,
            `<line x1="${fmtC(cxBar - 8)}" y1="${fmtC(yHi)}" x2="${fmtC(cxBar + 8)}" y2="${fmtC(yHi)}" stroke="var(--svg-text, #0f172a)" stroke-width="1.8" />`,
          );
        }
        parts.push(
          `<circle cx="${fmtC(cxBar)}" cy="${fmtC(my)}" r="4" fill="${col}" stroke="#ffffff" stroke-width="1.2" />`,
        );
      }

      parts.push(
        `<text x="${fmtC(cxBar)}" y="${pad.t + ph + 16}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="10.5" font-weight="600" fill="${col}">${escXml(`${cell.label} (n=${cell.n})`)}</text>`,
      );
    });

    parts.push(
      `<text x="${fmtC(cxBand)}" y="${pad.t + ph + 36}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="var(--svg-text, #0f172a)">${escXml(grp.ageLabel)}</text>`,
    );
  });

  // Interaction badge & legend
  const badgeX = width - 210;
  parts.push(
    `<rect x="${badgeX}" y="14" width="184" height="24" rx="12" fill="var(--accent-soft, #dcebfd)" stroke="${CB_CSS.blue}" stroke-width="1" />`,
    `<text x="${badgeX + 92}" y="30" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10.5" font-weight="700" fill="${CB_CSS.blue}">${escXml(pText)}</text>`,
    `<line x1="${pad.l}" y1="${height - 12}" x2="${pad.l + 18}" y2="${height - 12}" stroke="${CB_CSS.teal}" stroke-width="2" stroke-dasharray="5,3" />`,
    `<text x="${pad.l + 24}" y="${height - 8}" font-family="system-ui, sans-serif" font-size="10.5" fill="var(--svg-muted, #475569)">All-alive age-band truth mean ± 95% CI bars &amp; sample jitter</text>`,
    "</svg>",
  );
  return parts.join("\n");
}

/**
 * Pure ES2024 SVG: Follow-up Longitudinal Courses (thinned traces + 5-yr age-band means / overall mean + truth).
 */
export function renderFollowupCoursesSvg(
  pipeline: RunPipelinePayload,
  options?: {
    readonly timeMode?: "age" | "years";
    readonly showMeasured?: boolean;
    readonly showMean?: boolean;
    readonly showTruth?: boolean;
  },
): string {
  const f = pipeline.followup;
  const courses = f.courses;
  const meta = getPhenoLabelUnit(f.outcome);
  const timeMode = options?.timeMode ?? f.ltime;
  const showMeas = options?.showMeasured ?? f.lmeas;
  const showMean = options?.showMean ?? f.lmean;
  const showTruth = options?.showTruth ?? f.ltruth;

  const width = 920;
  const height = 365;
  const pad = { l: 72, r: 28, t: 62, b: 48 };
  const pw = width - pad.l - pad.r;
  const ph = height - pad.t - pad.b;

  if (courses.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Longitudinal follow-up courses"><rect width="${width}" height="${height}" rx="10" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" /><text x="${width / 2}" y="${height / 2}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="var(--svg-muted, #64748b)">No follow-up participants available.</text></svg>`;
  }

  const xs: number[] = [];
  const ys: number[] = [];
  for (const c of courses) {
    const vals = showMeas ? c.measVals : c.trueVals;
    for (let v = 0; v < vals.length; v++) {
      const yv = vals[v];
      const xv = timeMode === "age" ? c.ages[v] : c.years[v];
      if (yv !== null && yv !== undefined && Number.isFinite(yv) && xv !== undefined) {
        xs.push(xv);
        ys.push(yv);
      }
    }
  }
  for (const m of f.meanByVisit) {
    if (Number.isFinite(m.meanMeasured)) ys.push(m.meanMeasured);
    if (Number.isFinite(m.meanTrueAttended)) ys.push(m.meanTrueAttended);
    if (Number.isFinite(m.meanTrueAllAlive)) ys.push(m.meanTrueAllAlive);
    if (timeMode === "years") xs.push(m.yearsFromEntry);
  }
  const { lo: xMinRaw, hi: xMaxRaw } = computeSpanBounds(xs);
  const xMin = timeMode === "years" ? 0 : Math.floor(xMinRaw);
  const xMax = timeMode === "years" ? Math.max(0.5, f.years) : Math.ceil(xMaxRaw);
  const { lo: yMin, hi: yMax } = computeSpanBounds(ys);
  const toX = (x: number): number => pad.l + ((x - xMin) / Math.max(1e-6, xMax - xMin)) * pw;
  const toY = (y: number): number => pad.t + (1 - (y - yMin) / Math.max(1e-6, yMax - yMin)) * ph;

  const parts: string[] = [
    `<svg class="study-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Longitudinal Follow-up Courses">`,
    `<rect width="${width}" height="${height}" rx="10" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" />`,
    `<text x="24" y="28" font-family="system-ui, sans-serif" font-size="15.5" font-weight="700" fill="var(--svg-text, #0f172a)">${escXml(`Longitudinal ${meta.label} Courses vs ${timeMode === "age" ? "Age" : "Years From Entry"}`)}</text>`,
    `<text x="24" y="45" font-family="system-ui, sans-serif" font-size="11" fill="var(--svg-muted, #475569)">${escXml(`${courses.length} strided individuals • Mean ${showMeas ? "measured" : "true attended"} slope = ${(showMeas ? f.meanMeasuredSlope : f.meanTrueAttendedSlope).toFixed(4)}/yr vs true all-alive = ${f.meanTrueAllAliveSlope.toFixed(4)}/yr`)}</text>`,
  ];

  for (const yt of niceTicks(yMin, yMax, 5)) {
    const py = toY(yt);
    if (py < pad.t - 2 || py > pad.t + ph + 2) continue;
    parts.push(
      `<line x1="${pad.l}" y1="${fmtC(py)}" x2="${pad.l + pw}" y2="${fmtC(py)}" stroke="var(--svg-border, #cbd5e1)" stroke-width="0.65" opacity="0.55" />`,
      `<text x="${pad.l - 8}" y="${fmtC(py + 3)}" text-anchor="end" font-family="ui-monospace, monospace" font-size="10" fill="var(--svg-muted, #475569)">${yt.toFixed(meta.digits)}</text>`,
    );
  }
  for (const xt of niceTicks(xMin, xMax, 6)) {
    const px = toX(xt);
    if (px < pad.l - 2 || px > pad.l + pw + 2) continue;
    parts.push(
      `<line x1="${fmtC(px)}" y1="${pad.t}" x2="${fmtC(px)}" y2="${pad.t + ph}" stroke="var(--svg-border, #cbd5e1)" stroke-width="0.5" opacity="0.4" />`,
      `<text x="${fmtC(px)}" y="${pad.t + ph + 15}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10" fill="var(--svg-muted, #475569)">${timeMode === "years" ? `${xt.toFixed(1)}y` : `${Math.round(xt)}`}</text>`,
    );
  }
  parts.push(
    `<rect x="${pad.l}" y="${pad.t}" width="${pw}" height="${ph}" fill="none" stroke="var(--svg-border, #94a3b8)" stroke-width="1.2" />`,
  );

  // Thinned individual trajectories (click-to-inspect via data-person-id)
  for (const c of courses) {
    const vals = showMeas ? c.measVals : c.trueVals;
    const pts: string[] = [];
    for (let v = 0; v < vals.length; v++) {
      const yv = vals[v];
      const xv = timeMode === "age" ? c.ages[v] : c.years[v];
      if (yv === null || yv === undefined || xv === undefined || !Number.isFinite(yv)) continue;
      pts.push(`${fmtC(toX(xv))},${fmtC(toY(yv))}`);
    }
    if (pts.length >= 2) {
      parts.push(
        `<polyline class="study-trace" data-person-id="${c.personId}" data-entry-age="${c.entryAge.toFixed(1)}" data-slope-meas="${c.slopeMeas !== null ? c.slopeMeas.toFixed(4) : "N/A"}" data-slope-true="${c.slopeTrueAll !== null ? c.slopeTrueAll.toFixed(4) : "N/A"}" fill="none" stroke="${c.dropped ? CB_CSS.vermilion : CB_CSS.slate}" stroke-width="1.05" opacity="${c.dropped ? "0.32" : "0.22"}" points="${pts.join(" ")}" />`,
      );
    } else if (pts.length === 1 && pts[0]) {
      const [cx, cy] = pts[0].split(",");
      if (cx && cy) {
        parts.push(
          `<circle class="study-trace" data-person-id="${c.personId}" data-entry-age="${c.entryAge.toFixed(1)}" data-slope-meas="N/A" data-slope-true="N/A" cx="${cx}" cy="${cy}" r="2" fill="#94a3b8" opacity="0.45" />`,
        );
      }
    }
  }

  // Group mean overlay
  if (showMean) {
    if (timeMode === "age" && f.ageBandCurves.length > 0) {
      for (const band of f.ageBandCurves) {
        const measPts: string[] = [];
        const truePts: string[] = [];
        for (const p of band.points) {
          const mv = showMeas ? p.meanMeas : p.meanTrueAttended;
          if (mv !== null) measPts.push(`${fmtC(toX(p.meanAge))},${fmtC(toY(mv))}`);
          if (showTruth && p.meanTrueAllAlive !== null) {
            truePts.push(`${fmtC(toX(p.meanAge))},${fmtC(toY(p.meanTrueAllAlive))}`);
          }
        }
        if (showTruth && truePts.length >= 2) {
          parts.push(
            `<polyline fill="none" stroke="var(--svg-surface, #ffffff)" stroke-width="4.6" stroke-linecap="round" stroke-linejoin="round" opacity="0.9" points="${truePts.join(" ")}" />`,
            `<polyline fill="none" stroke="${CB_CSS.teal}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="5,3" points="${truePts.join(" ")}" />`,
          );
        }
        if (measPts.length >= 2) {
          parts.push(
            `<polyline fill="none" stroke="var(--svg-surface, #ffffff)" stroke-width="5.2" stroke-linecap="round" stroke-linejoin="round" opacity="0.92" points="${measPts.join(" ")}" />`,
            `<polyline fill="none" stroke="${CB_CSS.vermilion}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" points="${measPts.join(" ")}" />`,
          );
        }
      }
    } else {
      const measPts: string[] = [];
      const truePts: string[] = [];
      for (const m of f.meanByVisit) {
        const mv = showMeas ? m.meanMeasured : m.meanTrueAttended;
        if (Number.isFinite(mv)) measPts.push(`${fmtC(toX(m.yearsFromEntry))},${fmtC(toY(mv))}`);
        if (showTruth && Number.isFinite(m.meanTrueAllAlive)) {
          truePts.push(`${fmtC(toX(m.yearsFromEntry))},${fmtC(toY(m.meanTrueAllAlive))}`);
        }
      }
      if (showTruth && truePts.length >= 2) {
        parts.push(
          `<polyline fill="none" stroke="var(--svg-surface, #ffffff)" stroke-width="5.2" stroke-linecap="round" stroke-linejoin="round" opacity="0.9" points="${truePts.join(" ")}" />`,
          `<polyline fill="none" stroke="${CB_CSS.teal}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="5,3" points="${truePts.join(" ")}" />`,
        );
      }
      if (measPts.length >= 2) {
        parts.push(
          `<polyline fill="none" stroke="var(--svg-surface, #ffffff)" stroke-width="5.8" stroke-linecap="round" stroke-linejoin="round" opacity="0.94" points="${measPts.join(" ")}" />`,
          `<polyline fill="none" stroke="${CB_CSS.vermilion}" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" points="${measPts.join(" ")}" />`,
        );
      }
    }
  }

  // Population cross-sectional curve when x-axis is age
  if (
    showTruth &&
    timeMode === "age" &&
    f.outcome === pipeline.analysis.yVar &&
    pipeline.analysis.populationTrendPoints.length >= 2
  ) {
    const csPts = pipeline.analysis.populationTrendPoints
      .filter((tp) => tp.age >= xMin && tp.age <= xMax)
      .map((tp) => `${fmtC(toX(tp.age))},${fmtC(toY(tp.meanY))}`)
      .join(" ");
    if (csPts.length > 0) {
      parts.push(
        `<polyline fill="none" stroke="${CB_CSS.blue}" stroke-width="2" stroke-dasharray="2,3" points="${csPts}" />`,
      );
    }
  }

  parts.push(
    `<line x1="${pad.l}" y1="${height - 12}" x2="${pad.l + 18}" y2="${height - 12}" stroke="${CB_CSS.vermilion}" stroke-width="2.5" />`,
    `<text x="${pad.l + 24}" y="${height - 8}" font-family="system-ui, sans-serif" font-size="10.5" fill="var(--svg-muted, #475569)">${timeMode === "age" ? "5-yr entry-age mean observed" : "Mean observed"}</text>`,
    `<line x1="${pad.l + 225}" y1="${height - 12}" x2="${pad.l + 243}" y2="${height - 12}" stroke="${CB_CSS.teal}" stroke-width="2.1" stroke-dasharray="5,3" />`,
    `<text x="${pad.l + 249}" y="${height - 8}" font-family="system-ui, sans-serif" font-size="10.5" fill="var(--svg-muted, #475569)">True all-alive cohort</text>`,
    `<text x="${width - 26}" y="${height - 8}" text-anchor="end" font-family="system-ui, sans-serif" font-size="10" fill="var(--svg-muted, #64748b)">Click any participant trace to inspect full life</text>`,
    "</svg>",
  );
  return parts.join("\n");
}

/**
 * Pure ES2024 SVG: Follow-up Individual Change-per-Year Slopes vs Predictor (`lx`).
 */
export function renderFollowupSlopesSvg(
  pipeline: RunPipelinePayload,
  options?: {
    readonly showMeasured?: boolean;
    readonly showFit?: boolean;
    readonly showTruth?: boolean;
  },
): string {
  const f = pipeline.followup;
  const courses = f.courses;
  const meta = getPhenoLabelUnit(f.outcome);
  const showMeas = options?.showMeasured ?? f.lmeas;
  const showFit = options?.showFit ?? f.lfit;
  const showTruth = options?.showTruth ?? f.ltruth;

  const width = 920;
  const height = 365;
  const pad = { l: 74, r: 28, t: 62, b: 48 };
  const pw = width - pad.l - pad.r;
  const ph = height - pad.t - pad.b;

  const pts: { pid: number; x: number; y: number; dropped: boolean; age: number }[] = [];
  for (const c of courses) {
    const xv = c.entryPredictor;
    const yv = showMeas ? c.slopeMeas : c.slopeTrue;
    if (xv === null || yv === null || !Number.isFinite(xv) || !Number.isFinite(yv)) continue;
    pts.push({ pid: c.personId, x: xv, y: yv, dropped: c.dropped, age: c.entryAge });
  }

  if (pts.length === 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Individual slopes scatter"><rect width="${width}" height="${height}" rx="10" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" /><text x="${width / 2}" y="${height / 2}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="var(--svg-muted, #64748b)">Insufficient multi-visit participants to compute OLS slopes.</text></svg>`;
  }

  const { lo: xMin, hi: xMax } = computeSpanBounds(pts.map((p) => p.x));
  const { lo: yMinRaw, hi: yMaxRaw } = computeSpanBounds(pts.map((p) => p.y));
  const yMin = Math.min(yMinRaw, -0.05);
  const yMax = Math.max(yMaxRaw, 0.05);
  const toX = (x: number): number => pad.l + ((x - xMin) / Math.max(1e-6, xMax - xMin)) * pw;
  const toY = (y: number): number => pad.t + (1 - (y - yMin) / Math.max(1e-6, yMax - yMin)) * ph;

  const fit = showMeas ? f.slopeVsPredictorFitMeas : f.slopeVsPredictorFitTrue;
  const rTxt = fit?.r !== null && fit?.r !== undefined ? `r = ${fit.r.toFixed(3)}` : "r = N/A";

  const parts: string[] = [
    `<svg class="study-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Follow-up Change-per-Year Slopes">`,
    `<rect width="${width}" height="${height}" rx="10" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" />`,
    `<text x="24" y="28" font-family="system-ui, sans-serif" font-size="15.5" font-weight="700" fill="var(--svg-text, #0f172a)">${escXml(`${meta.label} Change per Year (/yr) vs Entry ${f.predictorVar}`)}</text>`,
    `<text x="24" y="45" font-family="system-ui, sans-serif" font-size="11" fill="var(--svg-muted, #475569)">${escXml(`n=${pts.length} plotted (${f.nWithSlope} total with ≥2 visits) • ${rTxt} • Practice/error bias = ${f.practiceAndErrorBias >= 0 ? "+" : ""}${f.practiceAndErrorBias.toFixed(4)}/yr`)}</text>`,
  ];

  for (const yt of niceTicks(yMin, yMax, 5)) {
    const py = toY(yt);
    if (py < pad.t - 2 || py > pad.t + ph + 2) continue;
    parts.push(
      `<line x1="${pad.l}" y1="${fmtC(py)}" x2="${pad.l + pw}" y2="${fmtC(py)}" stroke="var(--svg-border, #cbd5e1)" stroke-width="0.65" opacity="0.55" />`,
      `<text x="${pad.l - 8}" y="${fmtC(py + 3)}" text-anchor="end" font-family="ui-monospace, monospace" font-size="10" fill="var(--svg-muted, #475569)">${yt.toFixed(3)}</text>`,
    );
  }
  for (const xt of niceTicks(xMin, xMax, 6)) {
    const px = toX(xt);
    if (px < pad.l - 2 || px > pad.l + pw + 2) continue;
    parts.push(
      `<text x="${fmtC(px)}" y="${pad.t + ph + 15}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10" fill="var(--svg-muted, #475569)">${xt.toFixed(1)}</text>`,
    );
  }
  parts.push(
    `<rect x="${pad.l}" y="${pad.t}" width="${pw}" height="${ph}" fill="none" stroke="var(--svg-border, #94a3b8)" stroke-width="1.2" />`,
    `<line x1="${pad.l}" y1="${fmtC(toY(0))}" x2="${pad.l + pw}" y2="${fmtC(toY(0))}" stroke="var(--svg-text, #0f172a)" stroke-width="1.1" stroke-dasharray="3,3" />`,
  );

  for (const p of pts) {
    parts.push(
      `<circle class="study-dot" data-person-id="${p.pid}" data-age="${p.age.toFixed(1)}" data-x-val="${p.x.toFixed(2)}" data-y-val="${p.y.toFixed(4)}" cx="${fmtC(toX(p.x))}" cy="${fmtC(toY(p.y))}" r="3.1" fill="${p.dropped ? CB_CSS.vermilion : CB_CSS.blue}" opacity="0.68" />`,
    );
  }

  if (showTruth && Number.isFinite(f.meanTrueAllAliveSlope)) {
    const ty = toY(Math.max(yMin, Math.min(yMax, f.meanTrueAllAliveSlope)));
    parts.push(
      `<line x1="${pad.l}" y1="${fmtC(ty)}" x2="${pad.l + pw}" y2="${fmtC(ty)}" stroke="${CB_CSS.teal}" stroke-width="2" stroke-dasharray="5,3" />`,
    );
  }
  if (showFit && fit) {
    const y0 = fit.intercept + fit.slope * xMin;
    const y1 = fit.intercept + fit.slope * xMax;
    parts.push(
      `<line x1="${fmtC(toX(xMin))}" y1="${fmtC(toY(Math.max(yMin, Math.min(yMax, y0))))}" x2="${fmtC(toX(xMax))}" y2="${fmtC(toY(Math.max(yMin, Math.min(yMax, y1))))}" stroke="${CB_CSS.vermilion}" stroke-width="2.1" />`,
    );
  }

  parts.push(
    `<circle cx="${pad.l + 6}" cy="${height - 14}" r="4" fill="${CB_CSS.blue}" /><text x="${pad.l + 15}" y="${height - 10}" font-family="system-ui, sans-serif" font-size="10.5" fill="var(--svg-muted, #475569)">Completed</text>`,
    `<circle cx="${pad.l + 100}" cy="${height - 14}" r="4" fill="${CB_CSS.vermilion}" /><text x="${pad.l + 109}" y="${height - 10}" font-family="system-ui, sans-serif" font-size="10.5" fill="var(--svg-muted, #475569)">Dropped out</text>`,
    `<line x1="${pad.l + 205}" y1="${height - 14}" x2="${pad.l + 225}" y2="${height - 14}" stroke="${CB_CSS.teal}" stroke-width="2" stroke-dasharray="5,3" /><text x="${pad.l + 231}" y="${height - 10}" font-family="system-ui, sans-serif" font-size="10.5" fill="var(--svg-muted, #475569)">True all-alive mean slope</text>`,
    "</svg>",
  );
  return parts.join("\n");
}

/**
 * Pure ES2024 SVG: Clinical Trial Change-from-Entry Courses (Treated vs Control vs Counterfactual).
 */
export function renderInterventionCoursesSvg(
  pipeline: RunPipelinePayload,
  options?: { readonly showMeasured?: boolean; readonly showCounterfactual?: boolean },
): string {
  const iv = pipeline.intervention;
  const courses = iv.courses;
  const meta = getPhenoLabelUnit(iv.outcome);
  const showMeas = options?.showMeasured ?? iv.meas;
  const showCf = options?.showCounterfactual ?? iv.cf;

  const width = 920;
  const height = 365;
  const pad = { l: 74, r: 28, t: 62, b: 48 };
  const pw = width - pad.l - pad.r;
  const ph = height - pad.t - pad.b;

  if (courses.length === 0 || iv.meanByVisit.length < 2) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Intervention trial courses"><rect width="${width}" height="${height}" rx="10" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" /><text x="${width / 2}" y="${height / 2}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="13" fill="var(--svg-muted, #64748b)">Insufficient participants or visits for trial course plot.</text></svg>`;
  }

  const v0 = iv.meanByVisit[0];
  const baseTr = showMeas ? (v0?.meanTreatedObserved ?? 0) : (v0?.meanTreatedTrue ?? 0);
  const baseCt = showMeas ? (v0?.meanControlObserved ?? 0) : (v0?.meanControlTrue ?? 0);
  const baseCf = v0?.meanCounterfactualTrue ?? baseTr;

  const meanTrPts = iv.meanByVisit.map((m) => ({
    x: m.yearsFromEntry,
    y: (showMeas ? m.meanTreatedObserved : m.meanTreatedTrue) - baseTr,
  }));
  const meanCtPts = iv.meanByVisit.map((m) => ({
    x: m.yearsFromEntry,
    y: (showMeas ? m.meanControlObserved : m.meanControlTrue) - baseCt,
  }));
  const meanCfPts = iv.meanByVisit.map((m) => ({
    x: m.yearsFromEntry,
    y: m.meanCounterfactualTrue - baseCf,
  }));

  const ys: number[] = [0];
  for (const c of courses) {
    const arr = showMeas ? c.obsDeltas : c.trueDeltas;
    for (const v of arr) {
      if (v !== null && Number.isFinite(v)) ys.push(v);
    }
  }
  for (const p of [...meanTrPts, ...meanCtPts, ...meanCfPts]) {
    if (Number.isFinite(p.y)) ys.push(p.y);
  }
  const maxX = Math.max(0.5, iv.years);
  const { lo: yMin, hi: yMax } = computeSpanBounds(ys);
  const toX = (yr: number): number => pad.l + (yr / maxX) * pw;
  const toY = (d: number): number => pad.t + (1 - (d - yMin) / Math.max(1e-6, yMax - yMin)) * ph;

  const doseUnit = iv.kind === "sleep" || iv.kind === "eng" ? " SD" : "%";
  const parts: string[] = [
    `<svg class="study-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Trial Change From Entry Courses">`,
    `<rect width="${width}" height="${height}" rx="10" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" />`,
    `<text x="24" y="28" font-family="system-ui, sans-serif" font-size="15.5" font-weight="700" fill="var(--svg-text, #0f172a)">${escXml(`Trial ${meta.label} Change From Entry (${iv.kind} @ ${iv.efficacy}${doseUnit})`)}</text>`,
    `<text x="24" y="45" font-family="system-ui, sans-serif" font-size="11" fill="var(--svg-muted, #475569)">${escXml(`${showMeas ? "Observed (error + practice)" : "True latent"} • Treated n=${iv.treatedCount} vs Control n=${iv.controlCount} • ${iv.years}y`)}</text>`,
  ];

  for (const yt of niceTicks(yMin, yMax, 5)) {
    const py = toY(yt);
    if (py < pad.t - 2 || py > pad.t + ph + 2) continue;
    parts.push(
      `<line x1="${pad.l}" y1="${fmtC(py)}" x2="${pad.l + pw}" y2="${fmtC(py)}" stroke="var(--svg-border, #cbd5e1)" stroke-width="0.65" opacity="0.55" />`,
      `<text x="${pad.l - 8}" y="${fmtC(py + 3)}" text-anchor="end" font-family="ui-monospace, monospace" font-size="10" fill="var(--svg-muted, #475569)">${yt >= 0 ? "+" : ""}${yt.toFixed(meta.digits)}</text>`,
    );
  }
  for (const m of iv.meanByVisit) {
    const px = toX(m.yearsFromEntry);
    parts.push(
      `<line x1="${fmtC(px)}" y1="${pad.t}" x2="${fmtC(px)}" y2="${pad.t + ph}" stroke="var(--svg-border, #cbd5e1)" stroke-width="0.5" opacity="0.4" />`,
      `<text x="${fmtC(px)}" y="${pad.t + ph + 15}" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10" fill="var(--svg-muted, #475569)">${m.yearsFromEntry.toFixed(1)}y</text>`,
    );
  }
  parts.push(
    `<rect x="${pad.l}" y="${pad.t}" width="${pw}" height="${ph}" fill="none" stroke="var(--svg-border, #94a3b8)" stroke-width="1.2" />`,
    `<line x1="${pad.l}" y1="${fmtC(toY(0))}" x2="${pad.l + pw}" y2="${fmtC(toY(0))}" stroke="var(--svg-muted, #64748b)" stroke-width="1.1" stroke-dasharray="3,3" />`,
  );

  for (const c of courses) {
    const arr = showMeas ? c.obsDeltas : c.trueDeltas;
    const pts: string[] = [];
    for (let v = 0; v < arr.length; v++) {
      const dv = arr[v];
      const yr = c.years[v];
      if (dv === null || dv === undefined || yr === undefined || !Number.isFinite(dv)) continue;
      pts.push(`${fmtC(toX(yr))},${fmtC(toY(dv))}`);
    }
    if (pts.length >= 2) {
      const sl = showMeas ? c.slopeObs : c.slopeTrue;
      parts.push(
        `<polyline class="study-trace" data-person-id="${c.personId}" data-entry-age="${c.entryAge.toFixed(1)}" data-tag="${c.arm === "treated" ? "Treated" : "Control"}" data-slope-meas="${sl !== null ? sl.toFixed(4) : "N/A"}" data-slope-true="${c.cfSlopeTrue !== null ? c.cfSlopeTrue.toFixed(4) : "N/A"}" fill="none" stroke="${c.arm === "treated" ? CB_CSS.blue : CB_CSS.slate}" stroke-width="1" opacity="0.22" points="${pts.join(" ")}" />`,
      );
    }
  }

  const lineOf = (pts: readonly { x: number; y: number }[]) =>
    pts
      .filter((p) => Number.isFinite(p.y))
      .map((p) => `${fmtC(toX(p.x))},${fmtC(toY(p.y))}`)
      .join(" ");

  if (showCf) {
    parts.push(
      `<polyline fill="none" stroke="${CB_CSS.teal}" stroke-width="2.6" stroke-dasharray="6,4" points="${lineOf(meanCfPts)}" />`,
    );
  }
  parts.push(
    `<polyline fill="none" stroke="${CB_CSS.vermilion}" stroke-width="2.8" points="${lineOf(meanCtPts)}" />`,
    `<polyline fill="none" stroke="${CB_CSS.blue}" stroke-width="3.2" points="${lineOf(meanTrPts)}" />`,
  );

  parts.push(
    `<line x1="${pad.l}" y1="${height - 12}" x2="${pad.l + 18}" y2="${height - 12}" stroke="${CB_CSS.blue}" stroke-width="3" />`,
    `<text x="${pad.l + 24}" y="${height - 8}" font-family="system-ui, sans-serif" font-size="10.5" fill="var(--svg-text, #0f172a)">Treated mean</text>`,
    `<line x1="${pad.l + 135}" y1="${height - 12}" x2="${pad.l + 153}" y2="${height - 12}" stroke="${CB_CSS.vermilion}" stroke-width="2.8" />`,
    `<text x="${pad.l + 159}" y="${height - 8}" font-family="system-ui, sans-serif" font-size="10.5" fill="var(--svg-text, #0f172a)">Control mean</text>`,
    `<line x1="${pad.l + 270}" y1="${height - 12}" x2="${pad.l + 288}" y2="${height - 12}" stroke="${CB_CSS.teal}" stroke-width="2.5" stroke-dasharray="6,4" />`,
    `<text x="${pad.l + 294}" y="${height - 8}" font-family="system-ui, sans-serif" font-size="10.5" fill="${CB_CSS.teal}">Counterfactual (untreated truth for treated arm)</text>`,
    "</svg>",
  );
  return parts.join("\n");
}

/**
 * Pure ES2024 SVG: Clinical Trial Change-per-Year Bars (Treated vs Control + Jitter + 95% CI + Counterfactual).
 */
export function renderInterventionSlopesBarSvg(
  pipeline: RunPipelinePayload,
  options?: { readonly showMeasured?: boolean; readonly showCounterfactual?: boolean },
): string {
  const iv = pipeline.intervention;
  const meta = getPhenoLabelUnit(iv.outcome);
  const showMeas = options?.showMeasured ?? iv.meas;
  const showCf = options?.showCounterfactual ?? iv.cf;

  const trStat = showMeas ? iv.armStats.treatedObs : iv.armStats.treatedTrue;
  const ctStat = showMeas ? iv.armStats.controlObs : iv.armStats.controlTrue;
  const cfStat = iv.armStats.counterfactualTrue;

  const width = 920;
  const height = 365;
  const pad = { l: 78, r: 32, t: 66, b: 56 };
  const pw = width - pad.l - pad.r;
  const ph = height - pad.t - pad.b;

  const allVals: number[] = [0];
  for (const st of [trStat, ctStat, cfStat]) {
    if (st.meanSlope !== null) allVals.push(st.meanSlope);
    if (st.ciLo !== null) allVals.push(st.ciLo);
    if (st.ciHi !== null) allVals.push(st.ciHi);
    for (const j of st.jitterSlopes) allVals.push(j);
  }
  const { lo: yMin, hi: yMax } = computeSpanBounds(allVals);
  const toY = (v: number): number => pad.t + (1 - (v - yMin) / Math.max(1e-6, yMax - yMin)) * ph;
  const zeroY = toY(0);

  const pVal = showMeas ? iv.treatmentEffect.welchP : iv.treatmentEffect.trueWelchP;
  const pTxt =
    pVal !== null && Number.isFinite(pVal)
      ? `Welch p = ${pVal < 0.001 ? pVal.toExponential(2) : pVal.toFixed(3)}`
      : "Welch p = N/A";

  const parts: string[] = [
    `<svg class="study-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="Trial Change Per Year Slopes">`,
    `<rect width="${width}" height="${height}" rx="10" fill="var(--svg-surface, #ffffff)" stroke="var(--svg-border, #cbd5e1)" />`,
    `<text x="24" y="28" font-family="system-ui, sans-serif" font-size="15.5" font-weight="700" fill="var(--svg-text, #0f172a)">${escXml(`${meta.label} Change per Year (/yr) by Trial Arm`)}</text>`,
    `<text x="24" y="45" font-family="system-ui, sans-serif" font-size="11" fill="var(--svg-muted, #475569)">${escXml(`${showMeas ? "Observed slopes" : "True slopes"} ± 95% CI • ${pTxt}${iv.treatmentEffect.pctSlowing !== null ? ` • ${iv.treatmentEffect.pctSlowing.toFixed(1)}% slowing` : ""}`)}</text>`,
  ];

  for (const yt of niceTicks(yMin, yMax, 5)) {
    const py = toY(yt);
    if (py < pad.t - 2 || py > pad.t + ph + 2) continue;
    parts.push(
      `<line x1="${pad.l}" y1="${fmtC(py)}" x2="${pad.l + pw}" y2="${fmtC(py)}" stroke="var(--svg-border, #cbd5e1)" stroke-width="0.65" opacity="0.55" />`,
      `<text x="${pad.l - 8}" y="${fmtC(py + 3)}" text-anchor="end" font-family="ui-monospace, monospace" font-size="10" fill="var(--svg-muted, #475569)">${yt.toFixed(3)}</text>`,
    );
  }
  parts.push(
    `<rect x="${pad.l}" y="${pad.t}" width="${pw}" height="${ph}" fill="none" stroke="var(--svg-border, #94a3b8)" stroke-width="1.2" />`,
    `<line x1="${pad.l}" y1="${fmtC(zeroY)}" x2="${pad.l + pw}" y2="${fmtC(zeroY)}" stroke="var(--svg-muted, #64748b)" stroke-width="1.1" stroke-dasharray="3,3" />`,
  );

  const arms = [
    {
      label: `Treated (n=${trStat.n})`,
      stat: trStat,
      cx: pad.l + pw * 0.34,
      color: CB_CSS.blue,
      showCfHere: showCf,
    },
    {
      label: `Control (n=${ctStat.n})`,
      stat: ctStat,
      cx: pad.l + pw * 0.66,
      color: CB_CSS.vermilion,
      showCfHere: false,
    },
  ];
  const barW = 148;

  for (const arm of arms) {
    const mean = arm.stat.meanSlope;
    if (mean !== null && Number.isFinite(mean)) {
      const my = toY(mean);
      const topY = Math.min(my, zeroY);
      const bh = Math.max(2, Math.abs(zeroY - my));
      parts.push(
        `<rect x="${fmtC(arm.cx - barW / 2)}" y="${fmtC(topY)}" width="${barW}" height="${fmtC(bh)}" rx="4" fill="${arm.color}" opacity="0.22" stroke="${arm.color}" stroke-width="1.8" />`,
      );
      for (let i = 0; i < arm.stat.jitterSlopes.length; i++) {
        const jv = arm.stat.jitterSlopes[i];
        if (jv === undefined || !Number.isFinite(jv)) continue;
        const hash = ((i * 2654435761) % 100) / 100 - 0.5;
        parts.push(
          `<circle cx="${fmtC(arm.cx + hash * (barW * 0.68))}" cy="${fmtC(toY(jv))}" r="2.3" fill="${arm.color}" opacity="0.45" />`,
        );
      }
      if (arm.stat.ciLo !== null && arm.stat.ciHi !== null) {
        const yLo = toY(arm.stat.ciLo);
        const yHi = toY(arm.stat.ciHi);
        parts.push(
          `<line x1="${fmtC(arm.cx)}" y1="${fmtC(yLo)}" x2="${fmtC(arm.cx)}" y2="${fmtC(yHi)}" stroke="var(--svg-text, #0f172a)" stroke-width="2" />`,
          `<line x1="${fmtC(arm.cx - 10)}" y1="${fmtC(yLo)}" x2="${fmtC(arm.cx + 10)}" y2="${fmtC(yLo)}" stroke="var(--svg-text, #0f172a)" stroke-width="2" />`,
          `<line x1="${fmtC(arm.cx - 10)}" y1="${fmtC(yHi)}" x2="${fmtC(arm.cx + 10)}" y2="${fmtC(yHi)}" stroke="var(--svg-text, #0f172a)" stroke-width="2" />`,
        );
      }
      parts.push(
        `<circle cx="${fmtC(arm.cx)}" cy="${fmtC(my)}" r="4.5" fill="${arm.color}" stroke="#ffffff" stroke-width="1.4" />`,
      );
    }

    if (arm.showCfHere && cfStat.meanSlope !== null && Number.isFinite(cfStat.meanSlope)) {
      const cfy = toY(cfStat.meanSlope);
      parts.push(
        `<line x1="${fmtC(arm.cx - barW * 0.62)}" y1="${fmtC(cfy)}" x2="${fmtC(arm.cx + barW * 0.62)}" y2="${fmtC(cfy)}" stroke="${CB_CSS.teal}" stroke-width="2.6" stroke-dasharray="6,3" />`,
        `<text x="${fmtC(arm.cx - barW * 0.65)}" y="${fmtC(cfy + 3)}" text-anchor="end" font-family="system-ui, sans-serif" font-size="10" font-weight="700" fill="${CB_CSS.teal}">${escXml(`CF ${cfStat.meanSlope.toFixed(4)}/yr`)}</text>`,
      );
    }
    parts.push(
      `<text x="${fmtC(arm.cx)}" y="${pad.t + ph + 20}" text-anchor="middle" font-family="system-ui, sans-serif" font-size="12" font-weight="700" fill="${arm.color}">${escXml(arm.label)}</text>`,
    );
  }

  parts.push(
    `<rect x="${width - 210}" y="14" width="184" height="24" rx="12" fill="var(--accent-soft, #dcebfd)" stroke="${CB_CSS.blue}" stroke-width="1" />`,
    `<text x="${width - 118}" y="30" text-anchor="middle" font-family="ui-monospace, monospace" font-size="10.5" font-weight="700" fill="${CB_CSS.blue}">${escXml(pTxt)}</text>`,
    "</svg>",
  );
  return parts.join("\n");
}
