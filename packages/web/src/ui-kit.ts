/**
 * @bcas/web UI Kit — Zero-dependency, WCAG 2.2-compliant DOM & SVG primitives.
 *
 * Shared by built-in views (`app.ts`, `app-notes.ts`, `charts-interactive.ts`) and custom
 * `WebStagePlugin` extensions so new features avoid raw `DOMParser` / `innerHTML` plumbing
 * and inherit namespace-safe SVG mounting, accessible disclosures, and focus/target invariants.
 */

export const SVG_NS = "http://www.w3.org/2000/svg";

export function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required DOM element #${id}`);
  }
  return el as T;
}

export function clearElement(el: Element): void {
  el.replaceChildren();
}

export function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

/**
 * Parse an SVG string safely into a properly namespaced `SVGElement` (never null-namespace XML
 * `Element` where `.dataset` is undefined). Rejects malformed markup with `<parsererror>`.
 */
export function parseSvgSafe(markup: string): SVGElement | null {
  const normalized =
    markup.includes("<svg") && !markup.includes(`xmlns="${SVG_NS}"`)
      ? markup.replace("<svg", `<svg xmlns="${SVG_NS}"`)
      : markup;
  const parser = new DOMParser();
  const doc = parser.parseFromString(normalized, "image/svg+xml");
  if (doc.querySelector("parsererror")) {
    return null;
  }
  const root = doc.documentElement;
  if (root && root.tagName.toLowerCase() === "svg") {
    return document.importNode(root, true) as unknown as SVGElement;
  }
  return null;
}

/**
 * Safely mount an SVG markup string into `host`, falling back to a polite placeholder note
 * if parsing fails.
 */
export function mountSvgSafe(
  host: HTMLElement,
  svgMarkup: string,
  fallbackText = "Unable to render SVG chart.",
): SVGElement | null {
  clearElement(host);
  const svgNode = parseSvgSafe(svgMarkup);
  if (svgNode) {
    host.appendChild(svgNode);
    return svgNode;
  }
  host.appendChild(createEl("p", "placeholder-note", fallbackText));
  return null;
}

/**
 * Read a `data-*` attribute safely on both HTML and SVG elements without assuming `.dataset`
 * exists on every Element subclass.
 */
export function readDataAttr(el: Element, camelName: string): string | undefined {
  const ds = (el as Partial<HTMLElement>).dataset;
  if (ds && ds[camelName] !== undefined) return ds[camelName];
  const kebab = camelName.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
  return el.getAttribute(`data-${kebab}`) ?? undefined;
}

export interface KpiCardItem {
  readonly label: string;
  readonly value: string;
  readonly subtext?: string;
}

export function renderKpiCards(host: HTMLElement, cards: readonly KpiCardItem[]): void {
  clearElement(host);
  for (const item of cards) {
    const card = createEl("div", "kpi-card");
    card.appendChild(createEl("div", "kpi-label", item.label));
    card.appendChild(createEl("div", "kpi-value", item.value));
    if (item.subtext) {
      card.appendChild(createEl("div", "kpi-subtext", item.subtext));
    }
    host.appendChild(card);
  }
}

export interface SegmentedOption<T extends string> {
  readonly id: T;
  readonly label: string;
  readonly title?: string;
}

export interface SegmentedSwitchOptions<T extends string> {
  readonly legend: string;
  readonly options: readonly SegmentedOption<T>[];
  readonly value: T;
  readonly className?: string;
  readonly onChange: (next: T) => void;
}

/**
 * Create an accessible segmented switch (`<fieldset>` + `<legend>` + `<button aria-pressed>`).
 */
export function createSegmentedSwitch<T extends string>(
  opts: SegmentedSwitchOptions<T>,
): HTMLFieldSetElement {
  const fs = createEl("fieldset", `scope-switch${opts.className ? ` ${opts.className}` : ""}`);
  fs.appendChild(createEl("legend", "visually-hidden", opts.legend));

  const buttons: { readonly id: T; readonly btn: HTMLButtonElement }[] = [];
  for (const item of opts.options) {
    const btn = createEl("button", "scope-btn", item.label);
    btn.type = "button";
    btn.setAttribute("aria-pressed", opts.value === item.id ? "true" : "false");
    if (item.title) btn.title = item.title;
    btn.addEventListener("click", () => {
      for (const b of buttons) {
        b.btn.setAttribute("aria-pressed", b.id === item.id ? "true" : "false");
      }
      opts.onChange(item.id);
    });
    buttons.push({ id: item.id, btn });
    fs.appendChild(btn);
  }

  return fs;
}
