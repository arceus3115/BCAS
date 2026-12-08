---
name: bcas
description: Build, verify, and mockup brain & cognitive aging hypotheses on BCAS using low-token schema inspection, deterministic plugins, and empirical reality checks.
---

# BCAS Science Mockup Skill

You are extending **BCAS** — a deterministic microsimulation toolkit for brain and cognitive aging research.

## Turnkey Plugin Start (All Setup in One Step)
- When starting a new plugin or lab workspace (or when asked to `plugin start`), run:
  - Terminal: `npx bcas plugin start [dir] [--chain|--stage|--check <id>] [--hypothesis "..."] --setup-only --json` (or `npm run plugin:start -- ...` inside the monorepo)
  - MCP tool: `plugin_start`
- This automatically initializes the workspace, links `@bcas/*` for external folders, installs `.agents/skills/bcas/`, `.mcp.json`, and `AGENTS.md`, scaffolds the starter plugin + science spec, and validates loading.

## Mandatory Low-Token Workflow (5-Stage Cycle)
1. **SPEC**: Before writing code for a new feature, create a brief via `bcas spec <slug> --type <chain|stage|check> --hypothesis "..."` (or read the user's spec).
2. **INSPECT CONTRACTS (Do NOT read large core source files)**:
   - `bcas inspect chains` / `bcas inspect stages` / `bcas inspect checks`
   - `bcas inspect params <group>` (groups: `pop, edu, gen, aging, dem, cv, sleep, engage, ad, adx, term, late, res, start, resil, surv, child, exc, stroke, lewy, ftld`)
   - `bcas inspect units` & `bcas inspect impact <id>`
3. **SCAFFOLD**: Generate typed boilerplate instead of writing plumbing by hand:
   - `bcas scaffold chain <id>` (biological hooks in `chains/`)
   - `bcas scaffold stage <id> [--wrap <stageId>]` (analyses/wrappers in `stages/`)
   - `bcas scaffold check <id>` (empirical checks in `checks/`)
4. **VERIFY (Two-Speed Gate)**:
   - Iterate fast: `bcas check --fast` (`N=10,000`, <1s, checks Snapshot-Replay Parity).
   - **Tail-Noise Rule**: Treat `N=10,000` as draft/directionality only (watch `Low-denominator tail-noise warning`). Never save a verified run on `--fast` without `--draft`.
   - Final verification: `bcas check --save <slug> --hypothesis "..."` (`N=120,000`) + `bcas mockup <slug> [--strata cohorts|age_bands] [--open]` (or compare two hypotheses with `bcas mockup --compare <runA> <runB>`).
   - Quick 1-command hypothesis card: `bcas experiment "<hypothesis>" --set <key=val> [--sweep ...] [--full] [--open]`.
   - Live interactive browser preview for custom lab plugins: `bcas start [dir]` or `bcas dev --workspace <dir> --open`.
5. **RECORD PUZZLES HONESTLY**:
   - If a new mechanism or check conflicts with existing checks, **do NOT fudge parameters** to force passes.
   - Run `bcas check --sensitivity <checkId>` or `--sweep <param=min:max>` and record the conflict with `bcas promote-insight <slug> --title "..." --puzzle`.
6. **FEDERATED PATCH VERSIONS, STABLE ROLLBACK & LAB EXTENSIONS**:
   - Canonical collision-free IDs: `<field>.<namespace>/<name>@<semver>[#<digest>]` (e.g. `bcas.core/world@105.0.0` [alias `v105`], `neuro.buckner/synuclein@1.0.0`, `neuro.lcbc/synuclein@1.0.0`, `epi.hsph/air-pollution@0.2.0`).
   - Cut a sequential core patch after a verified run: `bcas patch create --from-run <slug> --title "..." [--use]` and promote to stable via `bcas patch promote <ref> --verify`.
   - Revert to a stable version anytime: `bcas patch revert [v104|v105] [--detach-labs]` (or `bcas patch status` / `list` / `diff <A> <B>`).
   - Attach, upgrade, detach, or remove a scientist's lab version: `bcas patch attach <labDir|ref> --field <field> --namespace <lab> [--version <semver>]`, `bcas patch detach <ref>`, `bcas patch remove <ref> [--purge-files]`.
   - Export a single-file detached HTML simulator (with resolved patch, insights, and transpiled plugins) for offline sharing: `bcas bundle --workspace <dir> [--patch <ref>] [--run <slug>] --out <file.html>`, `bcas patch export-html [patchRef] --out <file.html>`, or MCP `bundle_html`.

## Detached Standalone HTML Sharing (Zero-Install Handoff)
- When the user wants a colleague to inspect an interactive lab, patch version, or verified run without cloning the repo or installing Node.js, package a single `file://`-openable `.html` file:
  - **MCP tool**: `bundle_html` (`workspace_dir`, optional `patch_ref`, `run_ref`, `sets`, `title`, `out_path`).
  - **CLI**: `npx bcas bundle --workspace <dir> [--patch <ref>] [--run <slug>] [--set k=v] --out <file.html> --json` or `npx bcas patch export-html [patchRef] --out <file.html> --json`.
- Embeds `@bcas/core` + `@bcas/stages` + `@bcas/web` in a classic Blob Web Worker, resolved patch settings + SHA-256 `bundleDigest`, `insights.json`, and transpiled workspace/attached-lab plugins.

## Non-Negotiable Scientific & UI Integration Rules
- **True vs Measured Separation**: `World` hooks compute error-free latent trajectories (`true`). Test reliability, validity, practice gains, discretization (MMSE 0–30, CDR-SB 0.5 steps), and dropout live strictly downstream.
- **Grounding & Tier Contract**: Every custom `ParamDef` must declare `tier: "essential" | "calibration"`, `basis: "empirical" | "assumption" | "exploratory"`, `unit`, and `citation` (when empirical). Every `extraChannel` and reality check must declare `basis` and `unit`.
- **PRNG Isolation**: Always draw plugin randomness via `ctx.streamId("var")` / `state.streamId("var")` (`streamIdFor`) so unrelated counterfactual draws stay bit-identical.
- **Seamless UI Placement (Single Locus of Control)**:
  - **Causal Chains & Determinants**: Every biological pathway/determinant (`defineCausalChain`) MUST live as a single unified group (never split one pathway into separate mode vs. kinetics cards) and expose a boolean `enabled` toggle (`tier: "essential"`). It auto-integrates as a native pill inside the **Causal Chains & Determinants** card (`X / N chains ON`), expands its `essential` params inline (deep `calibration` params live in `All (412)`), and wires into `⌘K` search, Settings Diff/Revert (`world.ext`), and Live Equations — never create detached extra sidebar cards or duplicate toolbar toggles.
  - **Hypothesis-Driven Essential Cockpit**: The `Essential` view dynamically exposes ONLY the parameters varied or probed by the active hypothesis (Guided Scenario diff + `focusLevers`, user edits, and `⌘K` pins), plus Causal Chains & Determinants and a compact Simulation Run block.
  - **Study Stages & Tools**: Every custom stage (`defineImagineStage` / `WebStagePlugin`) auto-renders its `paramsSchema` in the Left Inspector Study Pipeline (respecting `tier`) and indexes into `⌘K` + Diff/Revert (`stages.<id>`). Return a flat `summary` metric map in stage output so the Web UI renders native KPI cards automatically.
  - **Safe Primitives & Zero Dead Code**: When authoring or refactoring Web UI visuals, use `ui-kit.ts` (`createEl`, `createSegmentedSwitch`, `parseSvgSafe`, `mountSvgSafe`), include `xmlns` + `role="img"` + `aria-label` on SVGs, never use `innerHTML`, and immediately delete any orphaned CSS classes, dead DOM elements, or unused helpers.

## Reference Guides (Read Only When Authoring That Extension Type)
- Biological hooks & causal DAG: `references/chains-and-hooks.md`
- Pipeline stages, `wrapStage`, & `extraChannels`: `references/stages-and-channels.md`
- Empirical checks & canonical units: `references/checks-and-units.md`
