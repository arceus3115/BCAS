# BCAS — Brain & Cognitive Aging Simulator

A modular, zero-runtime-dependency TypeScript microsimulation engine and **Science Mockup** toolkit for brain and cognitive aging research, modernized from the [Buckner Lab Aging-Brain-Simulator](https://github.com/Buckner-Lab/Aging-Brain-Simulator) (`v104` baseline).

BCAS lets research labs and AI coding agents prototype new biological hypotheses, causal cascades, study designs, and empirical sanity checks as deterministic, empirically grounded "science mockups" — keeping local lab extensions, run ledgers, and shareable HTML/SVG mockup cards cleanly separated from the core simulator.

---

## Core Scientific Principles

BCAS enforces six domain invariants derived from the Buckner Lab reference papers (see [`AGENTS.md`](./AGENTS.md) for full details):

1. **Generative Emergence** — Study patterns (cross-sectional vs. longitudinal divergence, practice-masked decline, selection-induced attenuation, regression to the mean) emerge organically from simulation mechanics rather than hard-coded adjustments.
2. **Strict `true` vs. `measured` Separation** — The `World` engine computes error-free latent trajectories (`true`). Volunteerism, inclusion/exclusion rules, test validity/reliability, saturating practice gains, discretization (MMSE `0–30`, CDR-SB `0.5` steps), and attrition act strictly downstream (`measured`).
3. **Models Are Hypotheses** — Passing reality checks means a hypothesis set can accommodate current benchmarks, not that it is uniquely true.
4. **Empirical Grounding & Cohort-Matched Checks** — Every parameter, custom channel, and reality check declares its scientific basis (`empirical`, `assumption`, or `exploratory`), canonical unit, and citation (when empirical).
5. **Deterministic Reproducibility** — PRNG draws are deterministically keyed by `(worldSeed, stageSeed, personId, variableId, visitIndex)` with isolated plugin namespaces (`streamIdFor`), enabling bit-identical counterfactual comparisons across 120,000 simulated lives.
6. **Institutionalized Memory** — Calibration trade-offs and conflicts (e.g., known puzzle `dem6569`) are logged as dated entries in `insights.json` rather than hidden by local parameter fudging.

---

## Architecture & Packages

Zero runtime dependencies across the core stack (`@bcas/core` and `@bcas/stages` have zero `node:*` imports for browser Web Worker parity). Dependency direction is strictly `core <- stages <- {cli, mcp, web}`.

| Path | Package / Role | Description |
| :--- | :--- | :--- |
| `packages/core` | `@bcas/core` | SoA `TypedArray` `World` engine (`N = 120,000` in ~3–5s), deterministic PRNG, extensible `ChainRegistry` & `RealityCheckRegistry`, live equation summaries, and embedded v104 baseline/insights. |
| `packages/stages` | `@bcas/stages` | Declarative `StagePlugin` pipeline (`World` → `Enrollment` → `Selection` → `Measurement` → `Analysis` → `Intervention` → `Export`) with `wrapStage` support and custom `extraChannels` export. |
| `packages/cli` | `@bcas/cli` | Headless `bcas` (alias: `aging-check`) CLI for lab workspaces, low-token inspection, scaffolding, verification, sweeps, ledgers, HTML/SVG mockups, and the 5-stage agent cycle. |
| `packages/mcp` | `@bcas/mcp` | Zero-dependency JSON-RPC 2.0 stdio MCP server (`bcas-mcp`) with 6 tools and `--workspace` plugin loading. |
| `packages/web` | `@bcas/web` | Interactive browser SPA running `@bcas/core` + `@bcas/stages` inside a Web Worker. |
| `skills/bcas` | Portable Agent Skill | Concise `SKILL.md` + 3 focused reference guides generated directly from live schemas (`bcas generate-skill-docs`). |
| `configs/` | Baseline Configs | Reference `v104-baseline.json` and `insights.json`. |

---

## Quick Start

**Requirements:** Node.js `>= 22.0.0` (uses native TypeScript execution in local dev; no build step required for local commands).

```bash
# 1. Install dev tooling (Biome + TypeScript) and configure .githooks/pre-commit
npm install

# 2. Run the full verification gate (lint + strict typecheck + unit tests)
npm run check

# 3. Run the v104 baseline against all 12 empirical reality checks (N = 120,000)
npx bcas test --config configs/v104-baseline.json

# 4. Launch the interactive web simulator
npm run dev:web
```

> **Note:** Inside the monorepo you can invoke the CLI with either `npx bcas <command>` or `node packages/cli/src/cli.ts <command>`. The legacy alias `aging-check` works identically.

---

## Lab Workspace ("Science Mockup Kit") Workflow

Each lab can initialize its own workspace to author custom causal chains, pipeline stage wrappers, and empirical reality checks while keeping a tracked local ledger of hypotheses, runs, and shareable mockups.

### 1. Initialize a Lab Workspace

```bash
npx bcas init ./my-lab-study --name "My Lab Study"
```

Creates:
- `bcas.config.json` — workspace manifest and baseline settings patch
- `chains/` — custom `CausalChainPlugin` modules (`initPerson` / `stepYear` hooks + `extraChannels`)
- `stages/` — custom `StagePlugin` or `defineStageWrapper` modules
- `checks/` — custom `RealityCheckPlugin` modules
- `ledger/` — append-only `runs.jsonl`, per-run snapshots, `specs/`, `insights.json`, and rendered `mockups/`

### 2. Inspect Contracts (Low-Token Discovery)

Inspect live registries, parameter groups, canonical units, and downstream impact graphs without reading core source files:

```bash
npx bcas inspect chains
npx bcas inspect stages
npx bcas inspect checks
npx bcas inspect params ad
npx bcas inspect units
npx bcas inspect impact ad
```

### 3. Scaffold Typed Plugins

Generate grounded boilerplate (declaring `basis`, `unit`, and `citation`) plus a matching unit test stub:

```bash
npx bcas scaffold chain synuclein --dir ./my-lab-study
npx bcas scaffold stage plasma_ptau --wrap measurement --dir ./my-lab-study
npx bcas scaffold check ukb_hipp_slope --dir ./my-lab-study
```

### 4. Verify with the Two-Speed Gate

```bash
# Fast iteration (N = 10,000, <1s) — verifies Snapshot–Replay Parity & flags low-denominator tail noise
npx bcas check --workspace ./my-lab-study --fast --compact

# Explore parameter trade-offs or check sensitivities
npx bcas check --workspace ./my-lab-study --fast --sweep ad.tau_rate=0.05:0.15:5
npx bcas check --workspace ./my-lab-study --fast --sensitivity dem6569

# Full verification (N = 120,000) and save to the lab ledger
npx bcas check --workspace ./my-lab-study --save synuclein-v1 --hypothesis "Alpha-synuclein accelerates decline independently of tau"
```

> **Guardrail:** Saving a run with `--fast` or `N < 100,000` is blocked unless `--draft` is passed explicitly, and draft runs are watermarked as `DRAFT SMOKE RUN` in mockups.

### 5. Compare, Record Puzzles & Render Mockups

```bash
# Compare a saved run against the v104 baseline (or another saved run)
npx bcas compare baseline synuclein-v1 --workspace ./my-lab-study

# Record a scientific finding or calibration puzzle in ledger/insights.json
npx bcas promote-insight synuclein-v1 --title "Late-life cognitive floor trade-off" --puzzle --notes "Improves 85+ check but shifts dem6569"

# Render a self-contained HTML/SVG Science Mockup card (with grounding badges, live equations, & scorecard diff)
npx bcas mockup synuclein-v1 --workspace ./my-lab-study
```

---

## Agent Integration (Portable Skill, 5-Stage Cycle & MCP)

BCAS is designed to plug cleanly into any coding agent (Claude Code, Codex, OpenCode, Antigravity, or custom harnesses) with minimal context overhead.

### Configure Your Agent (`init-agent`)

```bash
# Install portable SKILL.md + references, MCP config snippet, and/or AGENTS.md pointer
npx bcas init-agent --target all --dir ./my-lab-study --workspace ./my-lab-study
```

The portable skill lives in [`skills/bcas/SKILL.md`](./skills/bcas/SKILL.md) with lazy-loaded reference sheets in `skills/bcas/references/`.

### 5-Stage Structured Agent Build Cycle (`spec` & `run-spec`)

```bash
# 1. Author a structured science brief in ledger/specs/vascular-wmh.md
npx bcas spec vascular-wmh --type chain --hypothesis "WMH burden reduces cognitive reserve independently of amyloid" --citation "DeCarli et al. 2019"

# 2. Preview the isolated execution plan (dry run)
npx bcas run-spec ledger/specs/vascular-wmh.md --dry-run

# 3. Execute in an isolated git worktree with your preferred agent harness, followed by automated check + mockup gates
npx bcas run-spec ledger/specs/vascular-wmh.md --worktree --harness claude
```

Supported `--harness` providers: `claude`, `codex`, `opencode`, `agy`, or `custom` (with `--harness-cmd <cmd>`). Session logs and JSONL traces are saved under `ledger/sessions/<slug>/`.

### Stdio MCP Server (`bcas-mcp`)

Run the zero-dependency JSON-RPC 2.0 MCP server directly or pointed at a lab workspace:

```bash
node packages/mcp/src/server.ts --workspace ./my-lab-study
```

Exposed tools (each supporting `detail: "compact" | "full"` to minimize token usage):
- `get_invariants` — Scientific invariants, v104 baseline metadata, and insights registry
- `run_simulation` — Run `World` + empirical reality checks (supports core overrides and custom `ext` chain patches)
- `test_selection_filter` — Evaluate selection presets (`superager`, `maintainer`, `a4_like`, etc.) comparing `true` vs. `measured` bias and Jaccard overlap
- `run_intervention_trial` — Counterfactual randomized trial comparison against untreated trajectories
- `mutate_causal_chain` — Test causal toggle/parameter mutations against the full reality-check scorecard
- `get_equations` — Live equations derived directly from active schemas and loaded plugins

---

## Additional CLI Commands

| Command | Purpose |
| :--- | :--- |
| `bcas test [--config <path>] [--diff <path>] [--strict]` | Validate config, run `World` + 12 empirical reality checks, and optionally diff against a saved scorecard. |
| `bcas lint <config.json> [--workspace <dir>]` | Validate schemas (bounds, types, unknown keys) and check causal-chain / stage DAGs for cycles. |
| `bcas evaluate-bias [--preset <name>] [--basis true\|measured]` | Quantify true vs. measured sample correlation attenuation and longitudinal Jaccard overlap across 18 built-in selection presets. |
| `bcas equations [--config <path>] [--workspace <dir>]` | Print dynamically generated model equations for the active config and workspace plugins. |
| `bcas export --out <dir> [--preset <name>]` | Export `studyyear.csv`, `visits.csv`, and `dictionary.csv` (including custom `true_<channelId>` columns). |
| `bcas bench [--runs <k>] [--N <n>]` | Benchmark `runWorld()` + `evaluateRealityChecks()` latency, throughput, and RSS memory. |
| `bcas preview --out <dir>` | Render standalone diagnostic SVGs (`reality-checks.svg`, `trajectories.svg`) with zero external charting libraries. |

All commands accept `--json` for machine-readable output. Run `npx bcas --help` for full options and exit codes.

---

## Packaging & Builds

- **Local development** runs TypeScript directly from `packages/*/src/*.ts` on Node `>= 22`.
- **Publishable npm packages** compile cleanly to ESM `.js` + `.d.ts` (avoiding Node's restriction on native `.ts` inside `node_modules/`):

```bash
# Build publishable packages into dist-packages/{core,stages,cli,mcp,bcas}
# (includes the umbrella `bcas` package with bundled skills/bcas/)
npm run build:packages

# Build static web SPA into packages/web/dist/
npm run build:web
```

---

## Development Scripts

| Script | Description |
| :--- | :--- |
| `npm run lint` | Biome lint & format check |
| `npm run format` | Biome auto-format |
| `npm run typecheck` | Strict TypeScript check across root, `packages/web`, and `packages/web` Web Worker |
| `npm test` | Run unit tests via Node's built-in test runner (`node:test`) |
| `npm run check` | Full pre-commit gate (`lint` + `typecheck` + `test`) |
| `npm run dev:web` | Local dev server for the interactive web SPA |
| `npm run build:web` | Build static web bundle (`packages/web/dist/`) |
| `npm run build:packages` | Build publishable npm packages (`dist-packages/`) |

---

## Source Resources & License

- [Buckner Lab Aging-Brain-Simulator](https://github.com/Buckner-Lab/Aging-Brain-Simulator)
- [AgingBrain Simulator v104 Reference HTML](https://buckner-lab.github.io/Aging-Brain-Simulator/HistoricalSimulatorVersions/AgingBrain_Simulator_v104_261115.html)
- [Modern Web Guidance](https://developer.chrome.com/docs/modern-web-guidance)
- License: See [`LICENSE`](./LICENSE).
