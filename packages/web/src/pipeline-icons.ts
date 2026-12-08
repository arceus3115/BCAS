/**
 * Declarative metadata and miniature schematic SVGs (v104-inspired) for the
 * horizontal Clinical-Trial Study-Flow Pipeline Rail across the top of BCAS.
 */

export type PipelineStageId =
  | "world"
  | "enroll"
  | "select"
  | "measure"
  | "analysis"
  | "follow"
  | "interv"
  | "imagine";

export interface PipelineStageMeta {
  readonly id: PipelineStageId;
  readonly stepNumber: number;
  readonly tabId: string;
  readonly panelId: string;
  readonly badgeId: string;
  readonly title: string;
  readonly subtitle: string;
  readonly iconInnerMarkup: string;
}

const WORLD_ICON = `<g fill="none" stroke-linecap="round">
  <path class="ic-ctx" stroke-width="1.8" d="M10 26 Q 104 29 186 54"/>
  <path class="ic-ctx" stroke-width="2.6" d="M10 40 Q 104 43 186 56"/>
  <path class="ic-ctx" stroke-width="1.8" d="M10 47 Q 104 51 186 61"/>
  <path class="ic-ctx" stroke-width="1.8" d="M10 62 Q 104 64 186 71"/>
  <path class="ic-ctx" stroke-width="1.8" d="M10 72 Q 104 75 186 83"/>
  <path class="ic-ctx" stroke-width="3" d="M10 78 Q 104 81 186 97"/>
  <path class="ic-acc" stroke-width="3.8" d="M10 21 Q 98 23 186 30"/>
</g>`;

const ENROLL_DOTS_IN = [
  [45.5, 18.5],
  [54.5, 13.8],
  [58.5, 14.8],
  [61.5, 16.2],
  [68, 28.5],
  [71, 30.3],
  [74, 31.8],
  [82.5, 27.5],
  [85.5, 30.8],
  [91.5, 21.5],
  [104.5, 28.5],
  [107.3, 22.3],
  [122.8, 23],
  [135.5, 28.5],
]
  .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.8"/>`)
  .join("");

const ENROLL_DOTS_OUT = [
  [84.3, 77.3],
  [96.5, 72.5],
  [84.5, 86.8],
  [100.5, 86.8],
]
  .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.2"/>`)
  .join("");

const ENROLL_ICON = `<path class="ic-funnel" stroke-width="2" d="M24 9 H160 L110 61 V99 H75 V61 Z"/>
  <g class="ic-grayf">${ENROLL_DOTS_IN}</g>
  <g class="ic-darkf">${ENROLL_DOTS_OUT}</g>`;

const SELECT_CURVE = (() => {
  const mu = 97;
  const sig = 21;
  const x0 = 12;
  const x1 = 182.5;
  const base = 100.8;
  const h = 86.5;
  const pts: string[] = [];
  const tail: string[] = [];
  for (let x = x0; x <= x1 + 0.01; x += 2.5) {
    const z = (x - mu) / sig;
    const y = base - h * Math.exp(-0.5 * z * z);
    pts.push(`${pts.length === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(2)}`);
    if (x >= 122) {
      tail.push(`${tail.length === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(2)}`);
    }
  }
  tail.push(`L${x1.toFixed(1)} ${base.toFixed(1)} L122.0 ${base.toFixed(1)} Z`);
  return { bellPath: pts.join(" "), tailPath: tail.join(" ") };
})();

const SELECT_ICON = `<path class="ic-tail" d="${SELECT_CURVE.tailPath}"/>
  <path class="ic-dark" fill="none" stroke-width="3" stroke-linejoin="round" d="${SELECT_CURVE.bellPath}"/>
  <line class="ic-base" x1="12" y1="100.8" x2="182.5" y2="100.8" stroke-width="1.6"/>
  <line class="ic-ink" x1="122" y1="8" x2="122" y2="100.8" stroke-width="2.6"/>`;

const MEASURE_DOTS = [
  [39.5, 20],
  [37.5, 33.5],
  [31, 39.3],
  [44.5, 62.3],
  [38, 74.5],
  [94.5, 55.8],
  [87.5, 62],
  [89, 66],
  [99, 67.3],
  [93.3, 82.3],
  [152, 20.8],
  [142.5, 34.5],
  [151, 40],
  [136.8, 47.3],
  [149, 51.5],
]
  .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.8"/>`)
  .join("");

const MEASURE_ICON = `<g class="ic-ink" stroke-width="4.5" stroke-linecap="round">
    <line x1="22" y1="41.3" x2="55" y2="41.3"/>
    <line x1="75" y1="59" x2="107" y2="59"/>
    <line x1="128" y1="30.5" x2="160" y2="30.5"/>
  </g>
  <g class="ic-blue">${MEASURE_DOTS}</g>`;

const ANALYSIS_DOTS = [
  [17.5, 95],
  [23, 86],
  [27.8, 75],
  [42, 57.3],
  [43.5, 82.3],
  [47.5, 71.3],
  [51, 75.3],
  [56, 70.5],
  [77.8, 55.8],
  [85.3, 75],
  [102.8, 46.5],
  [110.5, 65.8],
  [127.3, 30.8],
  [129.3, 18.5],
  [140, 12],
  [153, 11],
  [153.5, 19.5],
  [166.5, 14.3],
  [170.8, 28.3],
  [171, 36],
  [168, 53.5],
]
  .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3"/>`)
  .join("");

const ANALYSIS_ICON = `<g class="ic-grayf">${ANALYSIS_DOTS}</g>
  <line class="ic-ink" stroke-width="3.2" stroke-linecap="round" x1="14.3" y1="90.8" x2="176.3" y2="18"/>`;

const FOLLOW_ICON = `<g stroke-linecap="round">
  <line class="ic-acc" stroke-width="3" x1="26" y1="23.8" x2="163" y2="33.6"/>
  <path class="ic-accf" d="M160.5 26.6 L177 34.4 L159.4 40.6 Z"/>
  <line class="ic-acc" stroke-width="3" x1="26" y1="52.3" x2="100" y2="65.3"/>
  <g class="ic-dark" stroke-width="2.8"><line x1="99" y1="60.5" x2="111" y2="72.5"/><line x1="99" y1="72.5" x2="111" y2="60.5"/></g>
  <line class="ic-acc" stroke-width="3" x1="26" y1="80.8" x2="126" y2="93.6"/>
  <circle class="ic-ring" cx="132" cy="95.2" r="6" stroke-width="2.6"/>
  <g class="ic-accf"><circle cx="25.8" cy="23.8" r="3.4"/><circle cx="25.8" cy="52.3" r="3.4"/><circle cx="25.8" cy="80.8" r="3.4"/></g>
</g>`;

const INTERV_ICON = `<g fill="none" stroke-linecap="round">
  <line class="ic-ink" stroke-width="1.8" stroke-dasharray="3 4" x1="84" y1="12" x2="84" y2="98"/>
  <path class="ic-dark" stroke-width="3" d="M24 30 Q 56 33 84 42"/>
  <path class="ic-dark" stroke-width="3" stroke-dasharray="7 5" d="M84 42 Q 128 58 170 92"/>
  <path class="ic-acc" stroke-width="3.4" d="M84 42 Q 122 47 159 50"/>
</g>
<path class="ic-accf" d="M157.5 43.4 L174 50.4 L157.6 57 Z"/>
<circle class="ic-accf" cx="84" cy="42" r="4.6"/>`;

const IMAGINE_ICON = `<g fill="none" stroke-linecap="round">
  <rect class="ic-funnel" x="28" y="16" width="140" height="76" rx="12" stroke-width="2.4" stroke-dasharray="7 5"/>
  <line class="ic-acc" x1="98" y1="34" x2="98" y2="74" stroke-width="3.6"/>
  <line class="ic-acc" x1="78" y1="54" x2="118" y2="54" stroke-width="3.6"/>
</g>`;

export const PIPELINE_STAGES: readonly PipelineStageMeta[] = [
  {
    id: "world",
    stepNumber: 1,
    tabId: "tab-world",
    panelId: "panel-world",
    badgeId: "rail-badge-world",
    title: "World",
    subtitle: "Latent lives & truth",
    iconInnerMarkup: WORLD_ICON,
  },
  {
    id: "enroll",
    stepNumber: 2,
    tabId: "tab-enroll",
    panelId: "panel-enroll",
    badgeId: "rail-badge-enroll",
    title: "Enrollment",
    subtitle: "Volunteer bias funnel",
    iconInnerMarkup: ENROLL_ICON,
  },
  {
    id: "select",
    stepNumber: 3,
    tabId: "tab-select",
    panelId: "panel-select",
    badgeId: "rail-badge-select",
    title: "Selection",
    subtitle: "Cohort inclusion cut",
    iconInnerMarkup: SELECT_ICON,
  },
  {
    id: "measure",
    stepNumber: 4,
    tabId: "tab-measure",
    panelId: "panel-measure",
    badgeId: "rail-badge-measure",
    title: "Measurement",
    subtitle: "Error & missingness",
    iconInnerMarkup: MEASURE_ICON,
  },
  {
    id: "analysis",
    stepNumber: 5,
    tabId: "tab-analysis",
    panelId: "panel-analysis",
    badgeId: "rail-badge-analysis",
    title: "Analysis",
    subtitle: "Cross-sectional bias",
    iconInnerMarkup: ANALYSIS_ICON,
  },
  {
    id: "follow",
    stepNumber: 6,
    tabId: "tab-follow",
    panelId: "panel-follow",
    badgeId: "rail-badge-follow",
    title: "Follow-up",
    subtitle: "Practice & attrition",
    iconInnerMarkup: FOLLOW_ICON,
  },
  {
    id: "interv",
    stepNumber: 7,
    tabId: "tab-interv",
    panelId: "panel-interv",
    badgeId: "rail-badge-interv",
    title: "Intervention",
    subtitle: "Trial & counterfactual",
    iconInnerMarkup: INTERV_ICON,
  },
  {
    id: "imagine",
    stepNumber: 8,
    tabId: "tab-imagine",
    panelId: "panel-imagine",
    badgeId: "rail-badge-imagine",
    title: "Imagine",
    subtitle: "Extensible stage slot",
    iconInnerMarkup: IMAGINE_ICON,
  },
];

/** Render a v104-inspired miniature schematic SVG for a given pipeline stage ID. */
export function renderPipelineStageIconSvg(stageId: PipelineStageId): string {
  const stage = PIPELINE_STAGES.find((s) => s.id === stageId);
  const inner = stage?.iconInnerMarkup ?? WORLD_ICON;
  return `<svg class="rail-icon" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 196 108" width="64" height="36" aria-hidden="true">${inner}</svg>`;
}
