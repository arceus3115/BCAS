/**
 * Single Source of Truth Okabe–Ito / Paul Tol colorblind-safe palette
 * (deuteranopia, protanopia, and tritanopia distinguishable in both light & dark modes).
 *
 * All SVG renderers reference CSS custom properties (`CB_CSS.*`) with light-mode fallbacks
 * so standalone exported SVGs and live light/dark browser views stay 100% consistent.
 */

export const CB_LIGHT = {
  blue: "#005AB5",
  sky: "#0072B2",
  teal: "#00876C",
  amber: "#C47D00",
  vermilion: "#C84B00",
  purple: "#7A378B",
  magenta: "#AA3377",
  indigo: "#332288",
  olive: "#8C7A00",
  slate: "#475569",
  passBg: "#DFF5EE",
  passText: "#005E4B",
  warnBg: "#FEF2D2",
  warnText: "#7C4500",
  dangerBg: "#FDE7DA",
  dangerText: "#9E3400",
  band: "#E3F5F0",
  utilSoft: "#F3E8F6",
} as const;

export const CB_DARK = {
  blue: "#56B4E9",
  sky: "#7CC6F2",
  teal: "#4DD4AC",
  amber: "#F0B429",
  vermilion: "#FF8547",
  purple: "#D689B8",
  magenta: "#E08BB8",
  indigo: "#8F9BFF",
  olive: "#D8C858",
  slate: "#94A3B8",
  passBg: "#092D25",
  passText: "#6CE5C2",
  warnBg: "#3B2604",
  warnText: "#F9CE63",
  dangerBg: "#3E1705",
  dangerText: "#FFA06E",
  band: "#0B352D",
  utilSoft: "#2E1A36",
} as const;

/**
 * Live CSS variable tokens with concrete light-mode Okabe–Ito fallbacks for SVG strings.
 */
export const CB_CSS = {
  blue: "var(--cb-blue, #005AB5)",
  sky: "var(--cb-sky, #0072B2)",
  teal: "var(--cb-teal, #00876C)",
  amber: "var(--cb-amber, #C47D00)",
  vermilion: "var(--cb-vermilion, #C84B00)",
  purple: "var(--cb-purple, #7A378B)",
  magenta: "var(--cb-magenta, #AA3377)",
  indigo: "var(--cb-indigo, #332288)",
  olive: "var(--cb-olive, #8C7A00)",
  slate: "var(--cb-slate, #475569)",
  passBg: "var(--pass-bg, #DFF5EE)",
  passText: "var(--pass-text, #005E4B)",
  warnBg: "var(--warn-bg, #FEF2D2)",
  warnText: "var(--warn-text, #7C4500)",
  dangerBg: "var(--danger-bg, #FDE7DA)",
  dangerText: "var(--danger-text, #9E3400)",
} as const;

/**
 * Consistent colorblind-safe palette for the 16 Life in Detail / Aggregate tracks.
 * Paired with distinct line dash patterns (solid vs dashed) so overlapping curves
 * remain distinguishable without relying on hue alone.
 */
export const CB_TRACK_COLORS = {
  globalCog: CB_CSS.blue,
  mem: CB_CSS.sky,
  sem: CB_CSS.indigo,
  spd: CB_CSS.purple,
  exe: CB_CSS.teal,
  mot: CB_CSS.magenta,
  mmse: CB_CSS.blue,
  cdr: CB_CSS.vermilion,
  amy: CB_CSS.amber,
  tau: CB_CSS.vermilion,
  ptau: CB_CSS.magenta,
  hip: CB_CSS.teal,
  wba: CB_CSS.indigo,
  ctx: CB_CSS.sky,
  wmh: CB_CSS.olive,
  tiv: CB_CSS.slate,
} as const;
