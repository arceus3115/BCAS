/**
 * Static Science Mockup HTML/SVG card generator (`bcas mockup <runId-or-slug>`).
 * Produces a zero-dependency, self-contained HTML artifact suitable for lab meetings,
 * documenting provenance, scientific basis badges, live equations, SVGs, and check diffs.
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  createDefaultSettings,
  diffScorecards,
  evaluateRealityChecks,
  runWorld,
  type WorldState,
} from "@bcas/core";
import { runPipeline } from "@bcas/stages";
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
  readonly workspace?: LoadedWorkspace | undefined;
}

export interface MockupCommandOutput {
  readonly ok: boolean;
  readonly runId: string;
  readonly slug: string;
  readonly verified: boolean;
  readonly htmlPath: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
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

function collectGroundingRows(
  artifact: LedgerRunArtifact,
  workspace?: LoadedWorkspace,
): readonly {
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
    for (const chain of workspace.chainRegistry.list()) {
      if (!chain.isCustom) continue;
      for (const def of chain.paramsSchema) {
        rows.push({
          sourceType: "Param",
          id: `${chain.id}.${def.key}`,
          label: def.label,
          basis: def.basis ?? "exploratory",
          citation:
            def.citation ?? (def.basis === "assumption" ? "Modeling assumption" : "Exploratory"),
        });
      }
      if (chain.extraChannels) {
        for (const ch of chain.extraChannels) {
          rows.push({
            sourceType: "Channel",
            id: ch.id,
            label: `${ch.label} (${ch.unit})`,
            basis: ch.basis,
            citation:
              ch.citation ?? (ch.basis === "assumption" ? "Modeling assumption" : "Exploratory"),
          });
        }
      }
    }
    for (const chk of workspace.realityCheckRegistry.list()) {
      if (!chk.isCustom) continue;
      rows.push({
        sourceType: "Check",
        id: chk.id,
        label: `${chk.label} [${chk.target}]`,
        basis: chk.basis,
        citation: chk.source,
      });
    }
  } else {
    for (const c of artifact.scorecard.checks) {
      if (c.isCustom) {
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

  const baselineSettings = createDefaultSettings();
  const baseWorld = runWorld({
    ...baselineSettings.world,
    p: { ...baselineSettings.world.p, N: Math.min(artifact.populationN, 10_000) },
  });
  const baseScorecard = evaluateRealityChecks(baseWorld, baselineSettings.measure.ms);

  // Reconstruct WorldState for trajectory plotting (cap replay plot world at 10,000 if huge or use artifact N when small)
  const plotSettings = applySettingsPatch(
    createDefaultSettings(),
    artifact.configPatch,
    Math.min(artifact.populationN, 10_000),
  );
  const plotWorld: WorldState = runWorld(
    plotSettings.world,
    plotSettings.world.cohort,
    plotSettings.world.mortality,
    ws ? { chainRegistry: ws.chainRegistry } : undefined,
  );

  // If custom stages exist in workspace, execute them cleanly for summary cards
  const customStageSummaries: { id: string; summary: Record<string, number | string | boolean> }[] =
    [];
  if (ws && ws.customStageIds.length > 0) {
    const pipeRes = runPipeline(
      ws.stageRegistry,
      {
        world: plotSettings.world,
        enrollment: plotSettings.enroll,
        selection: plotSettings.select,
        measurement: plotSettings.measure,
        analysis: plotSettings.analysis,
        followup: plotSettings.analysis,
        intervention: plotSettings.interv,
      },
      ws.customStageIds,
    );
    for (const sid of ws.customStageIds) {
      const sr = pipeRes.getResult(sid);
      if (sr) customStageSummaries.push({ id: sid, summary: sr.summary });
    }
  }

  const rcSvg = renderRealityChecksSvg(artifact.scorecard);
  const trajSvg = renderTrajectoriesSvg(plotWorld);
  const sweepSvg = renderSweepSvg(artifact);
  const diff = diffScorecards(baseScorecard, artifact.scorecard);
  const groundingRows = collectGroundingRows(artifact, ws);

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
<style>
  :root { color-scheme: light; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  body { margin: 0; background: #f8fafc; color: #0f172a; line-height: 1.5; }
  main { max-width: 1080px; margin: 24px auto; padding: 0 20px 48px; }
  .banner { padding: 12px 16px; border-radius: 8px; font-weight: 600; margin-bottom: 16px; }
  .banner-verified { background: #e0f2fe; border: 1px solid #0072B2; color: #004a75; }
  .banner-draft { background: #fef3c7; border: 1px solid #E69F00; color: #78350f; }
  .card { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px 20px; margin-bottom: 16px; }
  h1 { margin: 0 0 8px; font-size: 1.5rem; }
  h2 { margin: 0 0 10px; font-size: 1.1rem; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; }
  .meta { font-size: 0.9rem; color: #475569; display: flex; flex-wrap: wrap; gap: 12px; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 0.75rem; font-weight: 700; }
  .badge-empirical { background: #e0f2fe; color: #0072B2; border: 1px solid #0072B2; }
  .badge-assumption { background: #fef3c7; color: #92400e; border: 1px solid #E69F00; }
  .badge-exploratory { background: #fce7f3; color: #831843; border: 1px solid #CC79A7; }
  .badge-warn { background: #ffedd5; color: #9a3412; border: 1px solid #D55E00; }
  table { width: 100%; border-collapse: collapse; font-size: 0.88rem; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #e2e8f0; }
  th { background: #f1f5f9; }
  .svg-grid { display: grid; gap: 16px; }
  svg { max-width: 100%; height: auto; }
  pre { background: #0f172a; color: #f8fafc; padding: 12px; border-radius: 6px; overflow-x: auto; font-size: 0.82rem; }
</style>
</head>
<body>
<main>
  ${statusBanner}
  <section class="card">
    <h1>Science Mockup: ${escapeHtml(artifact.slug)}</h1>
    <p><strong>Hypothesis:</strong> ${escapeHtml(artifact.hypothesis ?? "(none recorded)")}</p>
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
            return `<tr><td><code>${escapeHtml(c.id)}</code> — ${escapeHtml(c.label)}</td><td>${sim}</td><td>${escapeHtml(c.target)}</td><td><strong>${escapeHtml(c.status.toUpperCase())}</strong></td><td>${c.sampleSize}</td><td>${escapeHtml(diffItem?.transition ?? "-")}</td></tr>`;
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
  };

  return {
    exitCode: 0,
    text: `Generated Science Mockup [${artifact.verified ? "VERIFIED" : "DRAFT"}] -> ${htmlPath}\n`,
    data,
  };
}

// Re-export existsSync cleanly if callers check path existence
export { existsSync };
