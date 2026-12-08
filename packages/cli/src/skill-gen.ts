/**
 * Zero-drift portable Skill bundle generator (`skills/bcas/SKILL.md` + schema-derived
 * `references/`), plus `bcas init-agent` multi-agent installer (`skill` | `mcp` | `rules`).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  A_POS_CL,
  AGE_MAX,
  AGE_MIN,
  DEFAULT_CHAIN_REGISTRY,
  REALITY_CHECK_SPECS,
  T_POS_SUVR,
  WORLD_PARAM_DEFS,
} from "@bcas/core";
import { createDefaultStageRegistry } from "@bcas/stages";
import { CliConfigError, isPlainObject } from "./config.ts";

export interface SkillBundleFiles {
  readonly "SKILL.md": string;
  readonly "references/chains-and-hooks.md": string;
  readonly "references/stages-and-channels.md": string;
  readonly "references/checks-and-units.md": string;
}

const RULES_START_MARKER = "<!-- bcas:start -->";
const RULES_END_MARKER = "<!-- bcas:end -->";

/**
 * Deterministically generate the complete portable `skills/bcas/` documentation bundle
 * directly from `@bcas/core` and `@bcas/stages` registries (zero drift by construction).
 */
export function generateSkillBundle(): SkillBundleFiles {
  const orderedChains = DEFAULT_CHAIN_REGISTRY.getOrdered();
  const stageReg = createDefaultStageRegistry();
  const orderedStages = stageReg.topologicalOrder();
  const groups = [...new Set(WORLD_PARAM_DEFS.map((d) => d.group))];

  const skillMd = [
    "---",
    "name: bcas",
    "description: Build, verify, and mockup brain & cognitive aging hypotheses on BCAS using low-token schema inspection, deterministic plugins, and empirical reality checks.",
    "---",
    "",
    "# BCAS Science Mockup Skill",
    "",
    "You are extending **BCAS** — a deterministic microsimulation toolkit for brain and cognitive aging research.",
    "",
    "## Turnkey Plugin Start (All Setup in One Step)",
    "- When starting a new plugin or lab workspace (or when asked to `plugin start`), run:",
    '  - Terminal: `npx bcas plugin start [dir] [--chain|--stage|--check <id>] [--hypothesis "..."] --setup-only --json` (or `npm run plugin:start -- ...` inside the monorepo)',
    "  - MCP tool: `plugin_start`",
    "- This automatically initializes the workspace, links `@bcas/*` for external folders, installs `.agents/skills/bcas/`, `.mcp.json`, and `AGENTS.md`, scaffolds the starter plugin + science spec, and validates loading.",
    "",
    "## Mandatory Low-Token Workflow (5-Stage Cycle)",
    '1. **SPEC**: Before writing code for a new feature, create a brief via `bcas spec <slug> --type <chain|stage|check> --hypothesis "..."` (or read the user\'s spec).',
    "2. **INSPECT CONTRACTS (Do NOT read large core source files)**:",
    "   - `bcas inspect chains` / `bcas inspect stages` / `bcas inspect checks`",
    `   - \`bcas inspect params <group>\` (groups: \`${groups.join(", ")}\`)`,
    "   - `bcas inspect units` & `bcas inspect impact <id>`",
    "3. **SCAFFOLD**: Generate typed boilerplate instead of writing plumbing by hand:",
    "   - `bcas scaffold chain <id>` (biological hooks in `chains/`)",
    "   - `bcas scaffold stage <id> [--wrap <stageId>]` (analyses/wrappers in `stages/`)",
    "   - `bcas scaffold check <id>` (empirical checks in `checks/`)",
    "4. **VERIFY (Two-Speed Gate)**:",
    "   - Iterate fast: `bcas check --fast` (`N=10,000`, <1s, checks Snapshot-Replay Parity).",
    "   - **Tail-Noise Rule**: Treat `N=10,000` as draft/directionality only (watch `Low-denominator tail-noise warning`). Never save a verified run on `--fast` without `--draft`.",
    '   - Final verification: `bcas check --save <slug> --hypothesis "..."` (`N=120,000`) + `bcas mockup <slug> [--strata cohorts|age_bands] [--open]` (or compare two hypotheses with `bcas mockup --compare <runA> <runB>`).',
    '   - Quick 1-command hypothesis card: `bcas experiment "<hypothesis>" --set <key=val> [--sweep ...] [--full] [--open]`.',
    "   - Live interactive browser preview for custom lab plugins: `bcas start [dir]` or `bcas dev --workspace <dir> --open`.",
    "5. **RECORD PUZZLES HONESTLY**:",
    "   - If a new mechanism or check conflicts with existing checks, **do NOT fudge parameters** to force passes.",
    '   - Run `bcas check --sensitivity <checkId>` or `--sweep <param=min:max>` and record the conflict with `bcas promote-insight <slug> --title "..." --puzzle`.',
    "6. **FEDERATED PATCH VERSIONS, STABLE ROLLBACK & LAB EXTENSIONS**:",
    "   - Canonical collision-free IDs: `<field>.<namespace>/<name>@<semver>[#<digest>]` (e.g. `bcas.core/world@105.0.0` [alias `v105`], `neuro.buckner/synuclein@1.0.0`, `neuro.lcbc/synuclein@1.0.0`, `epi.hsph/air-pollution@0.2.0`).",
    '   - Cut a sequential core patch after a verified run: `bcas patch create --from-run <slug> --title "..." [--use]` and promote to stable via `bcas patch promote <ref> --verify`.',
    "   - Revert to a stable version anytime: `bcas patch revert [v104|v105] [--detach-labs]` (or `bcas patch status` / `list` / `diff <A> <B>`).",
    "   - Attach, upgrade, detach, or remove a scientist's lab version: `bcas patch attach <labDir|ref> --field <field> --namespace <lab> [--version <semver>]`, `bcas patch detach <ref>`, `bcas patch remove <ref> [--purge-files]`.",
    "   - Export a single-file detached HTML simulator (with resolved patch, insights, and transpiled plugins) for offline sharing: `bcas bundle --workspace <dir> [--patch <ref>] [--run <slug>] --out <file.html>`, `bcas patch export-html [patchRef] --out <file.html>`, or MCP `bundle_html`.",
    "",
    "## Detached Standalone HTML Sharing (Zero-Install Handoff)",
    "- When the user wants a colleague to inspect an interactive lab, patch version, or verified run without cloning the repo or installing Node.js, package a single `file://`-openable `.html` file:",
    "  - **MCP tool**: `bundle_html` (`workspace_dir`, optional `patch_ref`, `run_ref`, `sets`, `title`, `out_path`).",
    "  - **CLI**: `npx bcas bundle --workspace <dir> [--patch <ref>] [--run <slug>] [--set k=v] --out <file.html> --json` or `npx bcas patch export-html [patchRef] --out <file.html> --json`.",
    "- Embeds `@bcas/core` + `@bcas/stages` + `@bcas/web` in a classic Blob Web Worker, resolved patch settings + SHA-256 `bundleDigest`, `insights.json`, and transpiled workspace/attached-lab plugins.",
    "",
    "## Non-Negotiable Scientific & UI Integration Rules",
    "- **True vs Measured Separation**: `World` hooks compute error-free latent trajectories (`true`). Test reliability, validity, practice gains, discretization (MMSE 0–30, CDR-SB 0.5 steps), and dropout live strictly downstream.",
    '- **Grounding & Tier Contract**: Every custom `ParamDef` must declare `tier: "essential" | "calibration"`, `basis: "empirical" | "assumption" | "exploratory"`, `unit`, and `citation` (when empirical). Every `extraChannel` and reality check must declare `basis` and `unit`.',
    '- **PRNG Isolation**: Always draw plugin randomness via `ctx.streamId("var")` / `state.streamId("var")` (`streamIdFor`) so unrelated counterfactual draws stay bit-identical.',
    "- **Seamless UI Placement (Single Locus of Control)**:",
    '  - **Causal Chains & Determinants**: Every biological pathway/determinant (`defineCausalChain`) MUST live as a single unified group (never split one pathway into separate mode vs. kinetics cards) and expose a boolean `enabled` toggle (`tier: "essential"`). It auto-integrates as a native pill inside the **Causal Chains & Determinants** card (`X / N chains ON`), expands its `essential` params inline (deep `calibration` params live in `All (412)`), and wires into `⌘K` search, Settings Diff/Revert (`world.ext`), and Live Equations — never create detached extra sidebar cards or duplicate toolbar toggles.',
    "  - **Hypothesis-Driven Essential Cockpit**: The `Essential` view dynamically exposes ONLY the parameters varied or probed by the active hypothesis (Guided Scenario diff + `focusLevers`, user edits, and `⌘K` pins), plus Causal Chains & Determinants and a compact Simulation Run block.",
    "  - **Study Stages & Tools**: Every custom stage (`defineImagineStage` / `WebStagePlugin`) auto-renders its `paramsSchema` in the Left Inspector Study Pipeline (respecting `tier`) and indexes into `⌘K` + Diff/Revert (`stages.<id>`). Return a flat `summary` metric map in stage output so the Web UI renders native KPI cards automatically.",
    '  - **Safe Primitives & Zero Dead Code**: When authoring or refactoring Web UI visuals, use `ui-kit.ts` (`createEl`, `createSegmentedSwitch`, `parseSvgSafe`, `mountSvgSafe`), include `xmlns` + `role="img"` + `aria-label` on SVGs, never use `innerHTML`, and immediately delete any orphaned CSS classes, dead DOM elements, or unused helpers.',
    "",
    "## Reference Guides (Read Only When Authoring That Extension Type)",
    "- Biological hooks & causal DAG: `references/chains-and-hooks.md`",
    "- Pipeline stages, `wrapStage`, & `extraChannels`: `references/stages-and-channels.md`",
    "- Empirical checks & canonical units: `references/checks-and-units.md`",
    "",
  ].join("\n");

  const chainsDoc = [
    "# Causal Chains & Runtime Hook Contract",
    "",
    `Registered built-in chains (${orderedChains.length}, topological order):`,
    ...orderedChains.map(
      (c) =>
        `- \`${c.id}\` (${c.label}) — dependsOn: [${c.dependsOn.join(", ") || "none"}], params: ${c.paramsSchema.length}`,
    ),
    "",
    "## Authoring a Custom Chain (`chains/<id>.ts`)",
    "Use `defineCausalChain` from `@bcas/core`:",
    '- `paramsSchema`: array of `ParamDef` with mandatory `basis` (`"empirical" | "assumption" | "exploratory"`), `citation` (when `empirical`), and `tier` (`"essential"` for the `enabled` toggle + 1–4 primary hypothesis levers; `"calibration"` for deep kinetics/thresholds). Always include a boolean `enabled` toggle so the chain integrates seamlessly as a native pill inside the Web UI **Causal Chains & Determinants** card (contributing to `X / N chains ON`, `⌘K` search, and `world.ext` diff/revert — never a detached card).',
    '- `extraChannels`: optional `ExtraChannelSpec[]` (`tier: "baseline" | "annual"`, `unit`, `basis`).',
    '- `hooks.modifyOnsetHazards(ctx, mults)`: optional pre-onset hook running once per life before pathway onset sampling. Multiply `mults.amyloidHrMult`, `mults.lateHrMult`, `mults.cvRiskHrMult`, or `mults.wmhHrMult` using `ctx` traits (`birthYear`, `female`, `ses`, `config.cohort`, etc.) and `ctx.streamId("var")`.',
    '- `hooks.initPerson(ctx)`: runs once per life `0..N-1` after baseline initialization. Write baseline channels to `ctx.store.extraChannels[id][ctx.personId]`. Use `ctx.streamId("var")` for PRNG draws.',
    "- `hooks.stepYear(state, delta)`: runs at adult ages `40..maxAge` inside BOTH `runWorld()` and `evaluateLife()`/`replayCohortSlots()`. Add to `delta.dMem`, `delta.dSpd`, `delta.dExe`, `delta.dMot`, `delta.dSem`, `delta.dHippPct`, `delta.dCtxPct`, `delta.dWbPct`, `delta.dWmhMl`, `delta.dAmyloidCl`, `delta.dTauSuvr`, `delta.mortalityHrMult`, or call `delta.setExtraChannel(id, val)`.",
    "",
    "## Snapshot-Replay Parity Invariant",
    "Never hold hidden mutable closures between years inside `stepYear` unless strictly derived from `state` and `extraChannels`—`bcas check` enforces bit-identical `runWorld()` snapshot vs. `evaluateLife()` replay.",
    "",
    "## Running Worlds & Paired Counterfactuals",
    "- Preferred signature: `runWorld(config, { chainRegistry, cohort, mortality })` (legacy positional form remains supported).",
    "- Paired same-life counterfactuals across subgroups & strata (`cohorts | sex | apoe | age_bands`): `compareWorlds(baseWorldOrConfig, candWorldOrConfig, { subgroup, strataPreset, chainRegistry })` (or CLI `bcas compare-worlds` / MCP `compare_worlds`).",
    "",
  ].join("\n");

  const stagesDoc = [
    "# Pipeline Stages, Wrappers & Extra Channels",
    "",
    `Canonical stages (${orderedStages.length}, topological order):`,
    ...orderedStages.map(
      (s) => `- \`${s.id}\` (${s.label}) — dependsOn: [${s.dependsOn.join(", ") || "none"}]`,
    ),
    "",
    "## Two Ways to Extend Stages (`stages/<id>.ts`)",
    "1. **Leaf / Imagine Stage**: `defineImagineStage({ id, label, dependsOn, defaultConfig, paramsSchema, execute })`.",
    '   - Reads upstream results via `ctx.getData<WorldStageOutput>("world")`, `selection`, `measurement`, `analysis`, etc.',
    '2. **Wrap an Upstream Stage**: `defineStageWrapper({ stageId: "measurement", id: "...", execute(ctx, cfg, next) { ... } })`.',
    "   - Preserves upstream stage ID & output contract so all downstream stages (`analysis`, `followup`, `intervention`, `export`) inherit your behavior automatically.",
    "",
    "## Open `extraChannels` & Extensible Stage Config Flow",
    "- Any channel declared on a `CausalChainPlugin` is automatically allocated in `PopulationStore`/`StudyYearSnapshot`, included in `AnalysisStageOutput.extraChannelSummaries`, and exported in `studyyear.csv`, `visits.csv`, and `dictionary.csv`.",
    "- Custom stage settings serialize cleanly under optional `SettingsDocument.stages[stageId]` (automatically forwarded by `settingsToStageConfigs()`, linted by `bcas lint`, indexed in `⌘K`, rendered in the Left Inspector Study Pipeline honoring `ParamDef.tier`, and tracked by Web UI diff/revert).",
    "- Return a flat `summary: Record<string, number | string | boolean>` object on custom stage output so the Web UI automatically displays native KPI metric cards without custom panel boilerplate.",
    "",
  ].join("\n");

  const checksDoc = [
    "# Empirical Reality Checks & Canonical Units",
    "",
    `Core Reality Checks (${REALITY_CHECK_SPECS.length}):`,
    ...REALITY_CHECK_SPECS.map(
      (c) =>
        `- \`${c.id}\`: ${c.label} | target \`${c.target}\` | ref ${c.reference} (${c.unit})${c.knownPuzzle ? " **[Known Puzzle]**" : ""} — ${c.source}`,
    ),
    "",
    "## Authoring a Custom Check (`checks/<id>.ts`)",
    "Use `defineRealityCheck({ id, label, cohort, target, min, max, reference, unit, source, basis, evaluate })`.",
    "Always evaluate `bcas check` across ALL checks together (core + lab) and inspect cross-check trade-offs via `bcas check --sensitivity <checkId>`.",
    "",
    "## Canonical Internal Scales",
    `- Ages simulated: \`${AGE_MIN}..${AGE_MAX}\` (adult life-course chains start at 40, amyloid at 50).`,
    `- Amyloid PET: Centiloid (CL); positivity \`>= ${A_POS_CL} CL\`; load \`= max(0, (CL - 12) / 88)\`.`,
    `- Tau PET: temporal ROI SUVR; positivity \`>= ${T_POS_SUVR} SUVR\`.`,
    "- Cognition (`mem`, `sem`, `spd`, `exe`, `mot`): SD units anchored to dementia-free ages 50–65.",
    "- Clinical scales: `mmse` integer `[0..30]`, `cdrSb` half-point steps `[0..18]` (`0` CU, `0.5..2.5` MCI, `>= 3.0` Dementia).",
    "",
  ].join("\n");

  return {
    "SKILL.md": skillMd,
    "references/chains-and-hooks.md": chainsDoc,
    "references/stages-and-channels.md": stagesDoc,
    "references/checks-and-units.md": checksDoc,
  };
}

export function writeSkillBundleToDir(outDir: string): readonly string[] {
  const bundle = generateSkillBundle();
  const resolvedOut = resolve(outDir);
  const written: string[] = [];
  for (const [relPath, content] of Object.entries(bundle)) {
    const abs = join(resolvedOut, relPath);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, "utf8");
    written.push(abs);
  }
  return written;
}

export function resolveRepoSkillSourceDir(): string | null {
  const candidates = [
    fileURLToPath(new URL("./skills/bcas", import.meta.url)),
    fileURLToPath(new URL("../skills/bcas", import.meta.url)),
    fileURLToPath(new URL("../../skills/bcas", import.meta.url)),
    fileURLToPath(new URL("../../../skills/bcas", import.meta.url)),
  ];
  for (const c of candidates) {
    if (existsSync(join(c, "SKILL.md"))) return c;
  }
  return null;
}

export interface GenerateSkillDocsOutput {
  readonly ok: boolean;
  readonly outDir: string;
  readonly files: readonly string[];
}

export function runGenerateSkillDocsCommand(outDir?: string): {
  readonly exitCode: number;
  readonly text: string;
  readonly data: GenerateSkillDocsOutput;
} {
  const targetDir = outDir
    ? resolve(outDir)
    : resolve(fileURLToPath(new URL("../../../skills/bcas", import.meta.url)));
  const files = writeSkillBundleToDir(targetDir);
  return {
    exitCode: 0,
    text: `Generated BCAS skill bundle (${files.length} files) in ${targetDir}\n`,
    data: { ok: true, outDir: targetDir, files },
  };
}

export type InitAgentTarget = "skill" | "mcp" | "rules" | "all";

export interface InitAgentOutput {
  readonly ok: boolean;
  readonly dir: string;
  readonly target: InitAgentTarget;
  readonly updatedFiles: readonly string[];
}

export function runInitAgentCommand(options: {
  readonly target?: string | undefined;
  readonly dir?: string | undefined;
  readonly workspaceDir?: string | undefined;
}): { readonly exitCode: number; readonly text: string; readonly data: InitAgentOutput } {
  const targetRaw = (options.target ?? "skill").trim().toLowerCase();
  if (
    targetRaw !== "skill" &&
    targetRaw !== "mcp" &&
    targetRaw !== "rules" &&
    targetRaw !== "all"
  ) {
    throw new CliConfigError(
      `Invalid --target "${options.target}". Expected "skill", "mcp", "rules", or "all".`,
      2,
    );
  }
  const target = targetRaw as InitAgentTarget;
  const dir = resolve(options.dir ?? ".");
  const updatedFiles: string[] = [];

  if (target === "skill" || target === "all") {
    const destSkillDir = join(dir, ".agents/skills/bcas");
    const srcSkillDir = resolveRepoSkillSourceDir();
    if (srcSkillDir) {
      const bundle = generateSkillBundle();
      for (const relPath of Object.keys(bundle)) {
        const srcFile = join(srcSkillDir, relPath);
        const destFile = join(destSkillDir, relPath);
        mkdirSync(dirname(destFile), { recursive: true });
        writeFileSync(
          destFile,
          existsSync(srcFile)
            ? readFileSync(srcFile, "utf8")
            : bundle[relPath as keyof SkillBundleFiles],
          "utf8",
        );
        updatedFiles.push(destFile);
      }
    } else {
      updatedFiles.push(...writeSkillBundleToDir(destSkillDir));
    }
  }

  if (target === "mcp" || target === "all") {
    const mcpPath = join(dir, ".mcp.json");
    let mcpObj: Record<string, unknown> = {};
    if (existsSync(mcpPath)) {
      const parsed = JSON.parse(readFileSync(mcpPath, "utf8")) as unknown;
      if (isPlainObject(parsed)) mcpObj = { ...parsed };
    }
    const existingServers = isPlainObject(mcpObj.mcpServers) ? { ...mcpObj.mcpServers } : {};
    const wsArgs = options.workspaceDir
      ? ["--workspace", resolve(options.workspaceDir)]
      : existsSync(join(dir, "bcas.config.json"))
        ? ["--workspace", dir]
        : [];
    existingServers.bcas = {
      command: "bcas-mcp",
      args: wsArgs,
    };
    mcpObj.mcpServers = existingServers;
    mkdirSync(dirname(mcpPath), { recursive: true });
    writeFileSync(mcpPath, `${JSON.stringify(mcpObj, null, 2)}\n`, "utf8");
    updatedFiles.push(mcpPath);
  }

  if (target === "rules" || target === "all") {
    const agentsPath = join(dir, "AGENTS.md");
    const block = [
      RULES_START_MARKER,
      "## BCAS Science Mockup & Extension Consistency Rules",
      '- Start a new plugin workspace in one step via MCP `plugin_start` or `bcas plugin start [dir] [--chain|--stage|--check <id>] [--hypothesis "..."] --setup-only --json`.',
      '- Start new features with `bcas spec <slug> --type <chain|stage|check> --hypothesis "..."` and use `bcas inspect <chains|stages|checks|params|store|units|impact>` instead of reading core source files.',
      '- Scaffold plugins via `bcas scaffold <chain|stage|check> <id>`; declare `tier: "essential" | "calibration"`, `basis`, `unit`, and `citation` (when empirical) on every `ParamDef`.',
      '- Seamless UI placement: every custom `CausalChainPlugin` MUST include a boolean `enabled` toggle (`tier: "essential"`) so it integrates natively inside the Web UI **Causal Chains & Determinants** card (`X / N chains ON`, `⌘K`, `world.ext` diff/revert) rather than a detached card.',
      "- Custom stages (`defineImagineStage` / `WebStagePlugin`) auto-render parameters in the Left Inspector Study Pipeline (never duplicate controls into toolbars) and render native KPI cards when returning a flat `output.summary` record.",
      "- Keep one unified group per pathway, let the `Essential` panel stay hypothesis-driven (exposing only varied/probed levers + chains), and remove any dead/legacy fragments, orphaned CSS, or unused helpers when refactoring.",
      "- Preserve True vs. Measured separation, Snapshot-Replay Parity, and keyed PRNG streams (`ctx.streamId` / `state.streamId`).",
      "- Verify fast with `bcas check --fast` (`N=10,000` draft only), and finalize with `bcas check --save <slug>` (`N=120,000`) + `bcas mockup <slug>` (or `--compare <runA> <runB>`).",
      "- When handing off interactive results for zero-install viewing, export a detached standalone HTML via MCP `bundle_html` or `bcas bundle --workspace <dir> --out <file.html>`.",
      '- If reality checks conflict, record a Puzzle via `bcas promote-insight <slug> --title "..." --puzzle` instead of tuning parameters arbitrarily.',
      RULES_END_MARKER,
    ].join("\n");

    let nextContent = `${block}\n`;
    if (existsSync(agentsPath)) {
      const existing = readFileSync(agentsPath, "utf8");
      const startIdx = existing.indexOf(RULES_START_MARKER);
      const endIdx = existing.indexOf(RULES_END_MARKER);
      if (startIdx >= 0 && endIdx > startIdx) {
        nextContent = `${existing.slice(0, startIdx)}${block}${existing.slice(endIdx + RULES_END_MARKER.length)}`;
      } else {
        nextContent = `${existing.trimEnd()}\n\n${block}\n`;
      }
    }
    mkdirSync(dirname(agentsPath), { recursive: true });
    writeFileSync(agentsPath, nextContent, "utf8");
    updatedFiles.push(agentsPath);
  }

  const data: InitAgentOutput = {
    ok: true,
    dir,
    target,
    updatedFiles,
  };
  return {
    exitCode: 0,
    text: `Configured BCAS agent target "${target}" in ${dir}:\n${updatedFiles.map((f) => `  - ${f}`).join("\n")}\n`,
    data,
  };
}
