/**
 * Model & Notes panel renderers (Insights & Puzzles changelog + Live Equations
 * with interactive parameter-jump chips) extracted from `app.ts`.
 */

import type { StructuredEquation, WorldEquationsSummary, WorldParams } from "@bcas/core";
import { MATHML_NS, type MathMlNode, parseLatexToMathMlAst } from "./latex-mathml.ts";
import type { NormalizedInsightsDocument } from "./state.ts";

export type InsightsCategoryFilter = "all" | "puzzle" | "calibration" | "mechanic";
export type InsightsSortOrder = "latest" | "chronological";
export type EquationsCategoryFilter =
  | "all"
  | "active"
  | "baseline"
  | "chains"
  | "clinical"
  | "mortality";
export type EquationsRenderMode = "rendered" | "latex";

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required DOM element #${id}`);
  }
  return el as T;
}

function clearElement(el: Element): void {
  el.replaceChildren();
}

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

export function formatYyMmDd(raw: string | null): string {
  if (!raw || !/^\d{6}$/.test(raw)) return raw ?? "";
  const yr = 2000 + Number(raw.slice(0, 2));
  const mo = Number(raw.slice(2, 4)) - 1;
  const dy = Number(raw.slice(4, 6));
  const dt = new Date(Date.UTC(yr, mo, dy));
  if (Number.isNaN(dt.getTime())) return raw;
  return dt.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export interface RenderInsightsPanelOptions {
  readonly doc: NormalizedInsightsDocument;
  readonly category: InsightsCategoryFilter;
  readonly sort: InsightsSortOrder;
}

export function renderInsightsPanel(opts: RenderInsightsPanelOptions): void {
  const { doc, category: selectedCategory, sort } = opts;
  byId<HTMLElement>("insights-build-pill").textContent = `Build ${doc.sourceVersion}`;
  byId<HTMLElement>("insights-release-date").textContent =
    `Released ${formatYyMmDd(doc.sourceDate)} (${doc.sourceDate})`;
  byId<HTMLElement>("insights-description").textContent = doc.description;

  type InsCat = "puzzle" | "calibration" | "mechanic";
  const classifyEntry = (
    entry: NormalizedInsightsDocument["entries"][number],
  ): {
    readonly category: InsCat;
    readonly versions: readonly string[];
    readonly latestDate: string;
  } => {
    const joined = `${entry.title} ${entry.paragraphs.map((p) => p.text).join(" ")}`;
    const lower = joined.toLowerCase();
    const category: InsCat =
      lower.includes("puzzle") ||
      lower.includes("out of range") ||
      lower.includes("cannot choose") ||
      entry.title.endsWith("?")
        ? "puzzle"
        : lower.includes("calibration") ||
            lower.includes("cohort") ||
            lower.includes("reality check") ||
            lower.includes("passes too quickly")
          ? "calibration"
          : "mechanic";
    const verSet = new Set<string>();
    for (const m of joined.matchAll(/\bversion\s+(\d+)\b/gi)) {
      if (m[1]) verSet.add(`v${m[1]}`);
    }
    const versions = Array.from(verSet).toSorted((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
    let latestDate = entry.capturedDate ?? "000000";
    for (const p of entry.paragraphs) {
      if (p.updateDate && p.updateDate > latestDate) latestDate = p.updateDate;
    }
    return { category, versions, latestDate };
  };

  const annotated = doc.entries.map((entry) => ({
    entry,
    ...classifyEntry(entry),
  }));

  const countsEl = byId<HTMLElement>("insights-summary-counts");
  clearElement(countsEl);
  const nPuzzle = annotated.filter((a) => a.category === "puzzle").length;
  const nCal = annotated.filter((a) => a.category === "calibration").length;
  const nMech = annotated.filter((a) => a.category === "mechanic").length;
  countsEl.textContent = `${annotated.length} entries • ${nPuzzle} Open Puzzles • ${nCal} Calibration Decisions • ${nMech} Mechanics Changes`;

  const query = byId<HTMLInputElement>("insights-filter").value.trim().toLowerCase();
  const visible = annotated
    .filter((item) => {
      if (selectedCategory !== "all" && item.category !== selectedCategory) return false;
      if (!query) return true;
      const hay =
        `${item.entry.title} ${item.versions.join(" ")} ${item.entry.paragraphs.map((p) => p.text).join(" ")}`.toLowerCase();
      return hay.includes(query);
    })
    .toSorted((a, b) => {
      if (sort === "chronological") {
        return (a.entry.capturedDate ?? "").localeCompare(b.entry.capturedDate ?? "");
      }
      return b.latestDate.localeCompare(a.latestDate);
    });

  const titleTargets = doc.entries.map((e) => ({ id: e.id, title: e.title }));
  const appendRichTextWithXrefs = (parent: HTMLElement, text: string, selfId: string): void => {
    const others = titleTargets.filter((t) => t.id !== selfId && text.includes(t.title));
    if (others.length === 0) {
      parent.appendChild(document.createTextNode(text));
      return;
    }
    let cursor = 0;
    while (cursor < text.length) {
      let bestIdx = -1;
      let bestTarget: { id: string; title: string } | null = null;
      for (const t of others) {
        const idx = text.indexOf(t.title, cursor);
        if (idx >= 0 && (bestIdx < 0 || idx < bestIdx)) {
          bestIdx = idx;
          bestTarget = t;
        }
      }
      if (bestIdx < 0 || !bestTarget) {
        parent.appendChild(document.createTextNode(text.slice(cursor)));
        break;
      }
      if (bestIdx > cursor) {
        parent.appendChild(document.createTextNode(text.slice(cursor, bestIdx)));
      }
      const xrefBtn = createEl("button", "changelog-xref", bestTarget.title);
      xrefBtn.type = "button";
      const targetId = `insight-${bestTarget.id}`;
      xrefBtn.addEventListener("click", () => {
        const el = document.getElementById(targetId);
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          el.classList.add("is-highlighted");
          window.setTimeout(() => el.classList.remove("is-highlighted"), 1800);
        }
      });
      parent.appendChild(xrefBtn);
      cursor = bestIdx + bestTarget.title.length;
    }
  };

  const root = byId<HTMLElement>("insights-root");
  clearElement(root);
  if (visible.length === 0) {
    root.appendChild(createEl("p", "placeholder-note", "No patch notes match the current filter."));
    return;
  }

  const catLabel: Readonly<Record<InsCat, string>> = {
    puzzle: "Open Puzzle",
    calibration: "Calibration",
    mechanic: "Mechanic",
  };

  for (const item of visible) {
    const { entry, category, versions } = item;
    const card = createEl("article", "changelog-entry");
    card.id = `insight-${entry.id}`;

    const hdrRow = createEl("div", "changelog-entry-header");
    hdrRow.appendChild(
      createEl("span", `changelog-tag changelog-tag-${category}`, catLabel[category]),
    );
    if (entry.capturedDate) {
      hdrRow.appendChild(createEl("span", "changelog-date-pill", formatYyMmDd(entry.capturedDate)));
    }
    for (const ver of versions) {
      hdrRow.appendChild(createEl("span", "changelog-ver-pill", ver));
    }
    card.appendChild(hdrRow);
    card.appendChild(createEl("h3", undefined, entry.title));

    const baseParas = entry.paragraphs.filter((p) => p.updateDate === null);
    const updateParas = entry.paragraphs.filter((p) => p.updateDate !== null);

    const firstPara = baseParas[0] ?? entry.paragraphs[0];
    if (firstPara) {
      const leadP = createEl("p", "changelog-lead");
      appendRichTextWithXrefs(leadP, firstPara.text, entry.id);
      card.appendChild(leadP);
    }

    const extraBaseParas = baseParas.slice(1);
    if (extraBaseParas.length > 0 || updateParas.length > 0) {
      const details = createEl("details", "changelog-details");
      if (query.length > 0) details.open = true;
      const summary = createEl("summary", "changelog-details-summary");
      const partsSummary: string[] = [];
      if (extraBaseParas.length > 0) {
        partsSummary.push(
          `${extraBaseParas.length} more note${extraBaseParas.length > 1 ? "s" : ""}`,
        );
      }
      if (updateParas.length > 0) {
        partsSummary.push(`${updateParas.length} patch update${updateParas.length > 1 ? "s" : ""}`);
      }
      summary.textContent = `Full rationale & patch timeline (${partsSummary.join(", ")})`;
      details.appendChild(summary);

      const body = createEl("div", "changelog-body");
      for (const ep of extraBaseParas) {
        const pEl = createEl("p");
        appendRichTextWithXrefs(pEl, ep.text, entry.id);
        body.appendChild(pEl);
      }

      if (updateParas.length > 0) {
        const tl = createEl("ol", "changelog-timeline");
        for (const up of updateParas) {
          const li = createEl("li", "changelog-timeline-item");
          const cleanText = up.text.replace(/^\d{6}[:\s]+/, "").trim();
          const upVers = Array.from(
            new Set(
              Array.from(cleanText.matchAll(/\bversion\s+(\d+)\b/gi))
                .map((m) => (m[1] ? `v${m[1]}` : ""))
                .filter(Boolean),
            ),
          );
          const meta = createEl("div", "changelog-update-meta");
          meta.appendChild(createEl("span", undefined, `Update · ${formatYyMmDd(up.updateDate)}`));
          for (const uv of upVers) {
            meta.appendChild(createEl("span", "changelog-ver-pill", uv));
          }
          li.appendChild(meta);
          const pEl = createEl("p");
          appendRichTextWithXrefs(pEl, cleanText, entry.id);
          li.appendChild(pEl);
          tl.appendChild(li);
        }
        body.appendChild(tl);
      }

      details.appendChild(body);
      card.appendChild(details);
    }

    root.appendChild(card);
  }
}

function buildMathMlDomNode(node: MathMlNode): Element {
  const el = document.createElementNS(MATHML_NS, node.tag);
  if (node.attrs) {
    for (const [k, v] of Object.entries(node.attrs)) {
      if (k === "xmlns") continue;
      el.setAttribute(k, v);
    }
  }
  if (node.text !== undefined) {
    el.textContent = node.text;
  }
  if (node.children) {
    for (const child of node.children) {
      el.appendChild(buildMathMlDomNode(child));
    }
  }
  return el;
}

function createMathMlElement(latex: string): Element {
  return buildMathMlDomNode(parseLatexToMathMlAst(latex));
}

export interface RenderEquationsPanelOptions {
  readonly summary: WorldEquationsSummary;
  readonly eqCategory: EquationsCategoryFilter;
  readonly eqRenderMode?: EquationsRenderMode;
  readonly currentWorldParams: WorldParams;
  readonly baselineWorldParams: WorldParams;
  readonly onJumpToWorldParam: (keyName: string) => void;
}

export function renderEquationsPanel(opts: RenderEquationsPanelOptions): void {
  const {
    summary,
    eqCategory,
    eqRenderMode = "rendered",
    currentWorldParams,
    baselineWorldParams,
    onJumpToWorldParam,
  } = opts;
  const root = byId<HTMLElement>("equations-root");
  clearElement(root);
  byId<HTMLElement>("equations-copy-source").textContent = summary.latexDocument;
  const filterText = byId<HTMLInputElement>("eq-filter").value.trim().toLowerCase();

  const modifiedKeys = new Set<string>();
  for (const k of Object.keys(currentWorldParams) as (keyof WorldParams)[]) {
    if (currentWorldParams[k] !== baselineWorldParams[k]) modifiedKeys.add(k);
  }

  let formulaUid = 0;

  const makeModule = (
    cat: "baseline" | "chains" | "clinical" | "mortality",
    title: string,
    items: readonly StructuredEquation[],
    badgeText?: string,
    badgeActive?: boolean,
  ): void => {
    if (eqCategory === "active" && badgeActive === false) return;
    if (eqCategory !== "all" && eqCategory !== "active" && eqCategory !== cat) {
      return;
    }

    const visibleItems = filterText
      ? items.filter((item) => {
          const paramKeys = item.params.map((r) => `${r.key}=${r.value}`).join(" ");
          return `${title} ${item.subject} ${item.latex} ${item.plain} ${item.note ?? ""} ${paramKeys}`
            .toLowerCase()
            .includes(filterText);
        })
      : items;
    if (visibleItems.length === 0) return;

    const details = createEl("details", "eq-module");
    details.open = badgeActive !== false || filterText.length > 0;

    const summaryEl = createEl("summary", "eq-module-summary");
    summaryEl.appendChild(createEl("span", "eq-summary-title", title));
    if (badgeText !== undefined) {
      summaryEl.appendChild(
        createEl("span", badgeActive ? "badge badge-pass" : "badge badge-warn", badgeText),
      );
    }
    summaryEl.appendChild(
      createEl(
        "span",
        "eq-module-count",
        `${visibleItems.length} rule${visibleItems.length === 1 ? "" : "s"}`,
      ),
    );
    details.appendChild(summaryEl);

    const body = createEl("div", "eq-module-body");
    for (const item of visibleItems) {
      const row = createEl("div", "eq-row");
      row.appendChild(createEl("div", "eq-subject", item.subject));

      const cell = createEl("div", "eq-formula-cell copyable");
      const copyId = `eq-code-${++formulaUid}`;

      // Hidden canonical LaTeX source target for the accessible copy button
      const copySrc = createEl("pre", "visually-hidden", item.latex);
      copySrc.id = copyId;

      const copyWrap = createEl("span", "copy");
      const copyBtn = createEl("button", "copy-button", "Copy LaTeX");
      copyBtn.type = "button";
      copyBtn.setAttribute("command", "--copy");
      copyBtn.setAttribute("commandfor", copyId);
      copyBtn.setAttribute("aria-label", `Copy ${item.subject} LaTeX formula`);
      const copyTip = createEl("span", "copy-tip");
      copyTip.setAttribute("role", "status");
      copyWrap.append(copyBtn, copyTip);

      cell.append(copyWrap, copySrc);

      if (eqRenderMode === "latex") {
        const rawCode = createEl("code", "eq-formula-code eq-latex-raw", item.latex);
        cell.appendChild(rawCode);
      } else {
        const mathWrap = createEl("div", "eq-math-display");
        mathWrap.setAttribute("aria-label", item.plain || item.subject);
        mathWrap.appendChild(createMathMlElement(item.latex));
        cell.appendChild(mathWrap);
      }

      if (item.note) {
        cell.appendChild(createEl("p", "eq-note", item.note));
      }

      if (item.params.length > 0) {
        const paramBar = createEl("div", "eq-param-bar");
        for (const pRef of item.params) {
          const isMod = modifiedKeys.has(pRef.key);
          const tok = createEl(
            "button",
            `eq-token${isMod ? " eq-token-modified" : ""}`,
            `${pRef.key} = ${pRef.value}`,
          );
          tok.type = "button";
          tok.title = isMod
            ? `Modified from v104 baseline (${String(baselineWorldParams[pRef.key])}) — click to locate in Settings`
            : "Click to locate parameter in Settings inspector";
          tok.addEventListener("click", () => {
            onJumpToWorldParam(pRef.key);
          });
          paramBar.appendChild(tok);
        }
        cell.appendChild(paramBar);
      }

      row.appendChild(cell);
      body.appendChild(row);
    }

    details.appendChild(body);
    root.appendChild(details);
  };

  makeModule("baseline", "Baseline & Demographics", summary.baselineStructured, undefined, true);
  for (const chain of summary.chains) {
    makeModule(
      "chains",
      `Causal Chain — ${chain.label}`,
      chain.structured,
      chain.active ? "ACTIVE" : "INACTIVE",
      chain.active,
    );
  }
  makeModule(
    "clinical",
    "Clinical Staging & Diagnostic Rules",
    summary.clinicalStructured,
    undefined,
    true,
  );
  makeModule(
    "mortality",
    "Mortality & Hazard Multipliers",
    summary.mortalityStructured,
    undefined,
    true,
  );

  if (root.childElementCount === 0) {
    root.appendChild(createEl("p", "placeholder-note", "No equations match the current filter."));
  }
}
