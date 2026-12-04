/**
 * Generate `packages/core/src/insights-data.ts` directly from `configs/insights.json`
 * (single source of truth for the Insights & Puzzles ledger while keeping `@bcas/core`
 * zero-`node:fs` and browser/Web Worker compatible).
 */

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { InsightsDocument } from "../packages/core/src/types.ts";

const DEFAULT_REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function formatProperty(indent: string, key: string, value: string | number | null): string {
  const serialized = JSON.stringify(value);
  const singleLine = `${indent}${key}: ${serialized},`;
  if (typeof value === "string" && singleLine.length > 100 && key === "description") {
    return `${indent}${key}:\n${indent}  ${serialized},`;
  }
  return singleLine;
}

/**
 * Deterministically render `packages/core/src/insights-data.ts` from a parsed `InsightsDocument`.
 * Output matches Biome's formatting rules (2-space indent, double quotes, trailing commas).
 */
export function formatInsightsDataModule(doc: InsightsDocument): string {
  if (
    typeof doc !== "object" ||
    doc === null ||
    typeof doc.version !== "number" ||
    typeof doc.sourceVersion !== "string" ||
    typeof doc.sourceDate !== "string" ||
    typeof doc.description !== "string" ||
    !Array.isArray(doc.entries)
  ) {
    throw new Error("Invalid configs/insights.json document structure.");
  }

  const lines: string[] = [
    "/**",
    " * AUTO-GENERATED from `configs/insights.json` — do not edit manually.",
    " * Edit `configs/insights.json` and run `npm run sync:insights`.",
    " *",
    " * Embedded Insights & Puzzles dataset so `@bcas/core`, `@bcas/cli`, `@bcas/mcp`,",
    " * and `@bcas/web` work identically in browser Web Workers and installed npm packages",
    " * without reading monorepo-relative filesystem paths.",
    " */",
    "",
    'import type { InsightsDocument } from "./types.ts";',
    "",
    "export const RAW_V104_INSIGHTS: InsightsDocument = {",
    formatProperty("  ", "version", doc.version),
    formatProperty("  ", "sourceVersion", doc.sourceVersion),
    formatProperty("  ", "sourceDate", doc.sourceDate),
    formatProperty("  ", "description", doc.description),
    "  entries: [",
  ];

  for (const entry of doc.entries) {
    if (
      typeof entry.id !== "string" ||
      entry.id.length === 0 ||
      typeof entry.title !== "string" ||
      entry.title.length === 0 ||
      !Array.isArray(entry.paragraphs) ||
      entry.paragraphs.length === 0
    ) {
      throw new Error(`Invalid insight entry in configs/insights.json: ${JSON.stringify(entry)}`);
    }
    lines.push("    {");
    lines.push(formatProperty("      ", "id", entry.id));
    lines.push(formatProperty("      ", "title", entry.title));
    lines.push(formatProperty("      ", "capturedDate", entry.capturedDate ?? null));
    lines.push("      paragraphs: [");
    for (const para of entry.paragraphs) {
      if (typeof para === "string") {
        lines.push(`        ${JSON.stringify(para)},`);
      } else {
        lines.push("        {");
        lines.push(formatProperty("          ", "updateDate", para.updateDate ?? null));
        lines.push(formatProperty("          ", "text", para.text));
        lines.push("        },");
      }
    }
    lines.push("      ],");
    lines.push("    },");
  }

  lines.push("  ],");
  lines.push("};");
  lines.push("");
  lines.push("export function createDefaultInsightsDocument(): InsightsDocument {");
  lines.push("  return structuredClone(RAW_V104_INSIGHTS);");
  lines.push("}");
  lines.push("");

  return lines.join("\n");
}

export function syncInsightsData(repoRoot: string = DEFAULT_REPO_ROOT): {
  readonly written: boolean;
  readonly entryCount: number;
  readonly outPath: string;
} {
  const jsonPath = join(repoRoot, "configs", "insights.json");
  const outPath = join(repoRoot, "packages", "core", "src", "insights-data.ts");
  const doc = JSON.parse(readFileSync(jsonPath, "utf8")) as InsightsDocument;
  const rendered = formatInsightsDataModule(doc);
  let prev = "";
  try {
    prev = readFileSync(outPath, "utf8");
  } catch {
    prev = "";
  }
  const written = prev !== rendered;
  if (written) {
    writeFileSync(outPath, rendered, "utf8");
  }
  return { written, entryCount: doc.entries.length, outPath };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const checkOnly = process.argv.includes("--check");
  const jsonPath = join(DEFAULT_REPO_ROOT, "configs", "insights.json");
  const outPath = join(DEFAULT_REPO_ROOT, "packages", "core", "src", "insights-data.ts");
  const doc = JSON.parse(readFileSync(jsonPath, "utf8")) as InsightsDocument;
  const expected = formatInsightsDataModule(doc);
  if (checkOnly) {
    const actual = readFileSync(outPath, "utf8");
    if (actual !== expected) {
      process.stderr.write(
        "packages/core/src/insights-data.ts is out of sync with configs/insights.json. Run 'npm run sync:insights'.\n",
      );
      process.exit(1);
    }
    process.stdout.write(`insights-data.ts is in sync (${doc.entries.length} entries).\n`);
  } else {
    const res = syncInsightsData();
    process.stdout.write(
      `${res.written ? "Updated" : "Already in sync:"} ${res.outPath} (${res.entryCount} entries)\n`,
    );
  }
}
