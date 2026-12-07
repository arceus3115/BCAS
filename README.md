# BCAS — Brain & Cognitive Aging Simulator

A modular, zero-runtime-dependency TypeScript microsimulation engine and **Science Mockup** toolkit for brain and cognitive aging research, modernized from the [Buckner Lab Aging-Brain-Simulator](https://github.com/Buckner-Lab/Aging-Brain-Simulator) (`v104` baseline).

BCAS lets scientists and research labs turn a biological or study-design hypothesis into shareable, empirically grounded **interactive evidence** — like a wireframe or mockup for a scientific mechanism — without manually wiring boilerplate or editing the core simulator.

---

## 30-Second Start (For Scientists)

**Requirement:** Node.js `>= 22.0.0`

```bash
npm install
```

Choose whichever workflow fits your goal:

### Option A — Explore Interactively in the Browser (No Coding)
```bash
# Launch the interactive simulator (120,000 simulated lives in your browser)
npm start
```
Or launch a **personal lab workspace** (auto-initializes folders, builds the browser app, and opens it for you):
```bash
npx bcas start ./my-lab
```
From the browser UI, click **`Config ▾ → Download Detached HTML`** (or run `npx bcas bundle`) to export a single self-contained `.html` file you can email or host as a static link with zero installation.

### Option B — Work Through a Coding Agent (Plain English → Interactive Evidence)
Most scientists do not need to memorize parameter names or CLI flags. Run one command to initialize a plugin workspace and automatically configure your coding agent (Claude Code, Codex, OpenCode, Antigravity, etc.) with the BCAS skill, schema contracts, and MCP server:
```bash
# One-command setup: initializes workspace, links @bcas/*, configures agent & MCP, and opens browser UI
npx bcas plugin start ./my-lab --name "My Lab Study"
# Or from inside the monorepo:
npm run plugin:start -- ./my-lab --name "My Lab Study"
```
Then describe what you want to explore in plain English:
- *"Test what happens if APOE4 risk were stronger (HR = 4.0), stratify by APOE genotype, and open an Evidence Card."*
- *"Run a vascular risk sensitivity sweep and compare it side-by-side against the expanded AD cascade on the exact same 120,000 lives."*
- *"Model an alpha-synuclein pathway from published rates, verify it against the 12 empirical reality checks, and preview it live in the browser."*
- *"Package this lab and its custom alpha-synuclein chain as a single detached HTML file I can email to collaborators."*

Under the hood, the agent invokes deterministic BCAS primitives (`bcas experiment`, `bcas mockup --compare`, `bcas scaffold`, `bcas check`, `bcas dev`, `bcas bundle`) and hands back shareable HTML/SVG **Evidence Cards**, detached single-file simulators, side-by-side divergence reports, live browser sliders, and a reproducible run ledger.

> For full agent setup, MCP server configuration, and low-token operating instructions, see [For Agents: Setup & Usage](#for-agents-setup--usage) at the bottom of this README.

---

## Direct CLI & Lab Workspace Workflows (Under the Hood / Computational Users)

These are the deterministic commands your coding agent runs under the hood — and that computational researchers can invoke directly for reproducible scripts, sweeps, and custom lab plugins without modifying core BCAS.

### 1. Lab Workspace Structure & Live Browser Preview (`bcas dev`)
Running `npx bcas start ./my-lab` or `npx bcas init ./my-lab` creates a self-contained lab directory:
- `bcas.config.json` — workspace settings and baseline patch
- `chains/` — custom `CausalChainPlugin` hooks (`modifyOnsetHazards`, `initPerson`, `stepYear`, `extraChannels`)
- `stages/` — custom `StagePlugin` analyses or `defineStageWrapper` modules (with optional `renderMockupEvidence()`)
- `checks/` — custom empirical `RealityCheckPlugin` benchmarks
- `ledger/` — append-only `runs.jsonl`, saved run artifacts, `specs/`, `insights.json`, shareable HTML/SVG `mockups/`, and detached HTML `bundles/`

Preview custom lab plugins live in the browser:
```bash
npx bcas dev --workspace ./my-lab --open
```
- Compiles your TypeScript `chains/`, `stages/`, and `checks/` on-the-fly into browser-ready ESM (zero Vite/Webpack needed) and hydrates the Web Worker automatically.
- Auto-renders sliders/toggles for custom `world.ext.<chainId>` parameters with grounding badges (`EMPIRICAL` / `ASSUMPTION` / `EXPLORATORY`), mounts custom stages before the final `Imagine` slot, updates live equations, and appends custom checks to the Reality Checks HUD.
- Adding a full custom interactive Web UI stage requires only **2 files**: a `StagePlugin` in `stages/` and a `WebStagePlugin` registered via `registerWebStagePlugin()` (serialized automatically under `SettingsDocument.stages`).
- Click **`Config ▾ → Download Detached HTML`** in the live UI at any time to capture current slider/parameter settings plus transpiled lab plugins into a single offline `.html` file.

### 2. One-Shot Hypothesis Cards & Side-by-Side Comparisons
Execute a single parameter hypothesis (with optional offline sweep slider) or compare two saved runs on the **exact same simulated lives** to produce a self-contained HTML/SVG Evidence Card:
```bash
# Fast preview (N = 10,000, ~1s) with subgroup counterfactuals + browser preview
npx bcas experiment "What if APOE4 risk were stronger?" \
  --set e4HR=4.0 \
  --strata apoe \
  --falsifiable "APOE e4 carriers show higher dementia prevalence by age 80" \
  --open

# Add an interactive offline parameter-sweep slider right inside the HTML card
npx bcas experiment "Vascular risk sensitivity" \
  --set cv_rate=0.04 \
  --sweep cv_rate=0.01:0.06:5 \
  --strata cohorts \
  --open

# Publication-grade verification (N = 120,000 identical lives)
npx bcas experiment "Expanded AD cascade" --set adx=true --full --open

# Pit two saved hypotheses against each other on the exact same lives
npx bcas mockup --compare what-if-apoe4-risk-were-stronger expanded-ad-cascade \
  --strata age_bands \
  --open
```
> **Tip:** Typo a parameter name? BCAS automatically suggests close matches (or browse them with `npx bcas inspect params`). Setting `--set adx=true` automatically disables mutually exclusive `ad=true`.

### 3. Inspect Contracts & Scaffold Typed Plugins
Discover available hooks, parameters, units, and downstream impacts without reading core source files:
```bash
npx bcas inspect chains
npx bcas inspect params ad
npx bcas inspect units
npx bcas inspect impact ad
```
Generate grounded boilerplate (declaring `basis`, `unit`, and `citation`) + unit test stubs:
```bash
npx bcas scaffold chain synuclein --dir ./my-lab
npx bcas scaffold stage plasma_ptau --wrap measurement --dir ./my-lab
npx bcas scaffold check ukb_hipp_slope --dir ./my-lab
```

### 4. Two-Speed Verification, Counterfactuals & Insights
```bash
# Fast iteration (N = 10,000, <1s) with Snapshot-Replay Parity & low-denominator tail-noise warnings
npx bcas check --workspace ./my-lab --fast --compact

# Direct same-life counterfactual comparison across strata (cohorts, sex, apoe, age_bands)
npx bcas compare-worlds --candidate-patch '{"p":{"ad":false}}' --strata age_bands

# Full verification (N = 120,000) + save to ledger + open interactive Evidence Mockup
npx bcas check --workspace ./my-lab --save synuclein-v1 \
  --hypothesis "Alpha-synuclein accelerates decline independently of tau"
npx bcas mockup synuclein-v1 --workspace ./my-lab --strata age_bands --open

# Log calibration trade-offs or puzzles honestly in ledger/insights.json
npx bcas promote-insight synuclein-v1 \
  --title "Late-life cognitive floor trade-off" \
  --puzzle \
  --notes "Improves 85+ check but shifts dem6569"
```
> **Guardrail:** Saving a run with `--fast` or `N < 100,000` requires `--draft` (handled automatically by `bcas experiment`), and draft mockups are watermarked `DRAFT SMOKE RUN (Not Verified)` until re-run with `--full`.

### 5. Federated Patch Versioning, Stable Rollback & Cross-Lab Extensions (`bcas patch`)
Every verified release and scientist lab extension uses a globally unique, collision-free federated coordinate inspired by OCI/DOIs:

```text
<field>.<namespace>/<name>@<semver>[#<sha256-digest>]
```

- **Core releases** use the reserved `bcas` field with ergonomic short aliases: `bcas.core/world@104.0.0` (`v104`), `bcas.core/world@105.0.0` (`v105`), `bcas.core/world@106.0.0` (`v106`), stored hierarchically under `configs/patches/<field>/<namespace>/<name>@<version>.patch.json`.
- **Field-wide & inter-field collaboration**: Two labs testing identically named mechanisms—or researchers from different disciplines—never collide:
  - `neuro.buckner/synuclein@1.0.0` vs. `neuro.lcbc/synuclein@1.0.0` vs. `epi.hsph/synuclein@1.0.0`
- **Immutable provenance**: Every patch embeds a canonical SHA-256 `contentDigest` so papers and pipelines can pin exact versions (`neuro.buckner/synuclein@1.0.0#a3f9c21e`). Short names resolve automatically only when unambiguous; ambiguous short refs fail loudly with all candidate IDs.

```bash
# Inspect active patch, stable target, lineage, SHA-256 digests, and attached lab versions
npx bcas patch status
npx bcas patch list
npx bcas patch diff v104 v105

# Cut the next sequential core patch (bcas.core/world@106.0.0 / v106) and promote to stable
npx bcas patch create --from-run my-verified-run --title "Updated vascular calibration" --use
npx bcas patch promote v106 --verify

# Revert safely to the designated stable version (or a specific stable patch like v104)
npx bcas patch revert                  # Reverts to stablePatchId (e.g. bcas.core/world@105.0.0)
npx bcas patch revert v104             # Reverts to locked v104 baseline
npx bcas patch revert --detach-labs    # Reverts to stable and detaches all lab extensions

# Initialize a lab with federated identity and attach / upgrade / detach / remove cleanly
npx bcas init ./synuclein-lab --name synuclein --field neuro --namespace buckner
npx bcas patch attach ./synuclein-lab                      # Registers neuro.buckner/synuclein@1.0.0
npx bcas patch attach ./other-lab --field neuro --namespace lcbc --name synuclein --version 1.0.0
npx bcas patch detach neuro.buckner/synuclein@1.0.0        # Cleanly unhooks (preserves lab files)
npx bcas patch remove neuro.buckner/synuclein@1.0.0        # Unregisters (add --purge-files to delete dir)
```

### 6. Detached Standalone HTML Sharing (`bcas bundle` / `bcas patch export-html`)
Like the original single-file HTML simulator, BCAS lets any lab export a **single, detached `.html` file** that collaborators can open directly by double-clicking (`file://`) or via a static URL—no Node.js, local server, or repository checkout required:

- **What gets embedded**: the complete zero-bundler `@bcas/core` + `@bcas/stages` + `@bcas/web` interactive UI (running offline in a classic Blob Web Worker), resolved federated patch settings + SHA-256 `bundleDigest`, `insights.json`, and transpiled custom `chains/`, `stages/`, and `checks/`.
- **Recipients can re-export offline**: anyone viewing a detached HTML file can tweak parameters in the browser and click **`Config ▾ → Download Detached HTML`** again to save and pass along their updated snapshot.

```bash
# Bundle a lab workspace (settings + insights + custom plugins) into a single HTML file
npx bcas bundle --workspace ./my-lab --out ./share/my-lab.html --open

# Or via npm script inside the monorepo:
npm run bundle -- --workspace ./my-lab --out ./share/my-lab.html

# Bundle a specific saved ledger run or apply quick overrides on top
npx bcas bundle --workspace ./my-lab --run synuclein-v1 --out ./share/synuclein-v1.html
npx bcas bundle --workspace ./my-lab --set e4HR=4.0 --title "APOE4 HR=4.0 Exploration" --out ./share/apoe4.html

# Export a specific core release or federated lab patch version directly
npx bcas patch export-html v105 --out ./share/bcas-v105.html
npx bcas patch export-html neuro.buckner/synuclein@1.0.0 --out ./share/buckner-synuclein.html
```

---

## Core Scientific Principles

BCAS enforces six domain invariants derived from the Buckner Lab reference papers (see [`AGENTS.md`](./AGENTS.md)):

1. **Generative Emergence** — Study patterns (cross-sectional vs. longitudinal divergence, practice-masked decline, selection-induced attenuation, regression to the mean) emerge organically from simulation mechanics rather than hard-coded adjustments.
2. **Strict `true` vs. `measured` Separation** — The `World` engine computes error-free latent trajectories (`true`). Volunteerism, inclusion/exclusion rules, test validity/reliability, saturating practice gains, discretization (MMSE `0–30`, CDR-SB `0.5` steps), and attrition act strictly downstream (`measured`).
3. **Models Are Hypotheses** — Passing reality checks means assumptions can simultaneously accommodate current benchmarks—not that a mechanism is uniquely true.
4. **Empirical Grounding & Cohort-Matched Checks** — Every parameter, custom channel, and reality check declares its scientific basis (`empirical`, `assumption`, or `exploratory`), canonical unit, and citation (when empirical).
5. **Deterministic Reproducibility** — PRNG draws are keyed by `(worldSeed, stageSeed, personId, variableId, visitIndex)` with isolated plugin namespaces (`streamIdFor`), enabling bit-identical same-life counterfactual comparisons across 120,000 lives.
6. **Institutionalized Memory** — Calibration trade-offs and conflicts (e.g., known puzzle `dem6569`) are logged as dated entries in `insights.json` rather than hidden by local parameter fudging.

---

## Architecture & Packages

Zero runtime dependencies across the core stack (`@bcas/core`, `@bcas/stages`, and `@bcas/web` have zero `node:*` imports for browser Web Worker parity). Dependency direction is strictly `core <- stages <- {cli, mcp, web}`.

| Path | Package / Role | Description |
| :--- | :--- | :--- |
| `packages/core` | `@bcas/core` | SoA `TypedArray` `World` engine (`N = 120,000` in ~3–5s), deterministic PRNG, extensible `ChainRegistry` & `RealityCheckRegistry`, `compareWorlds` counterfactual engine, live equations, and embedded v104 baseline/insights. |
| `packages/stages` | `@bcas/stages` | Declarative `StagePlugin` pipeline (`World` → `Enrollment` → `Selection` → `Measurement` → `Analysis` → `Follow-up` → `Intervention` → `Export`) with `wrapStage`, `renderMockupEvidence`, and custom `extraChannels` export. |
| `packages/cli` | `@bcas/cli` | Headless `bcas` (alias: `aging-check`) CLI for `start`, `plugin start`, `experiment`, `dev`, `init`, `inspect`, `scaffold`, `check`, `compare-worlds`, `mockup [--compare]`, `patch`, `bundle`, and the 5-stage agent cycle. |
| `packages/mcp` | `@bcas/mcp` | Zero-dependency JSON-RPC 2.0 stdio MCP server (`bcas-mcp`) with 10 tools and `--workspace` plugin loading. |
| `packages/web` | `@bcas/web` | Zero-bundler interactive browser SPA running `@bcas/core` + `@bcas/stages` in a Web Worker, with 2-file `WebStagePlugin` mounting, live workspace hydration, and standalone `file://` Blob Worker HTML export. |
| `skills/bcas` | Portable Agent Skill | Concise `SKILL.md` + 3 focused reference guides generated directly from live schemas (`npm run sync:skills`). |
| `benchmarks/` | Agent Benchmarks | Blind fresh-agent prompts (`B1`–`B3`) and separate evaluator rubric. |
| `configs/` | Baseline Configs & Patches | Reference `v104-baseline.json`, `v105-default.json`, `insights.json`, and `patches/` (`registry.json` + `*.patch.json`). |

---

## CLI Command Reference

All commands accept `--json` for machine-readable output. Run `npx bcas --help` for complete options and exit codes.

| Command | Purpose |
| :--- | :--- |
| `bcas start [dir] [--name <lab>] [--port <n>] [--no-open]` | One-command setup: create workspace if missing, ensure web UI is built, start live local server, and open browser. |
| `bcas plugin start [dir] [--chain\|--stage\|--check <id>] [--hypothesis <text>] [--setup-only]` | Pre-defined turnkey plugin start: initializes workspace, links `@bcas/*` for external dirs, configures agent skill/MCP/rules, optionally scaffolds starter plugin + spec, validates loading, and opens browser UI. |
| `bcas experiment <hypothesis> [--set k=v ...] [--sweep ...] [--full] [--open]` | One-command hypothesis test: apply overrides (no JSON needed), verify, save to ledger, and render/open an Evidence Mockup card. |
| `bcas dev --workspace <dir> [--port <n>] [--open]` | Start local zero-dep server (`127.0.0.1`) serving `@bcas/web` hydrated with live on-the-fly transpiled workspace plugins. |
| `bcas mockup <run> [--strata ...] [--falsifiable ...] [--open]` | Render an evidence-first HTML/SVG Science Mockup card with counterfactual hero charts & offline sweep scrubber. |
| `bcas mockup --compare <runA> <runB> [--strata ...] [--open]` | Render a side-by-side competing-hypotheses comparison card with top subgroup divergences and equation diffs. |
| `bcas compare-worlds --candidate-patch <json> [--strata ...]` | Run a paired same-life counterfactual comparison across subgroup filters and strata. |
| `bcas patch <status\|list\|inspect\|diff\|create\|use\|promote\|revert\|attach\|detach\|remove\|export-html>` | Manage sequential patch versions (`v104`, `v105`, `v106`...), revert to stable, attach/detach/remove scientist lab versions, and export detached HTML. |
| `bcas bundle [--workspace <dir>] [--patch <ref>] [--run <slug>] [--out <file.html>]` | Package the full interactive browser simulator, resolved patch settings, insights, and custom lab plugins into a single detached HTML file shareable offline. |
| `bcas test [--config <path>] [--diff <path>] [--strict]` | Validate config, run `World` + 12 empirical reality checks, and optionally diff against a saved scorecard. |
| `bcas lint <config.json> [--workspace <dir>]` | Validate schemas and check causal-chain / stage DAGs for cycles. |
| `bcas evaluate-bias [--preset <name>] [--basis true\|measured]` | Quantify true vs. measured correlation attenuation and longitudinal Jaccard overlap across 18 built-in selection presets. |
| `bcas equations [--config <path>] [--workspace <dir>]` | Print live dynamically generated model equations for the active config and workspace plugins. |
| `bcas export --out <dir> [--preset <name>]` | Export `studyyear.csv`, `visits.csv`, and `dictionary.csv` (including custom `true_<channelId>` columns). |
| `bcas bench [--runs <k>] [--N <n>]` | Benchmark `runWorld()` + `evaluateRealityChecks()` latency, throughput, and RSS memory. |
| `bcas preview --out <dir>` | Render standalone diagnostic SVGs (`reality-checks.svg`, `trajectories.svg`). |

---

## Development Scripts & Packaging

```bash
npm start               # Launch the interactive web simulator (http://127.0.0.1:4173/web/)
npm run plugin:start    # Pre-defined turnkey plugin workspace + agent setup & launch
npm run bundle          # Package a detached standalone HTML simulator for offline sharing
npm run check           # Full pre-commit gate: lint + strict typecheck + unit tests
npm run lint            # Biome lint & format check
npm run format          # Biome auto-format
npm run typecheck       # Strict TypeScript check across root, @bcas/web, and Web Worker
npm test                # Run unit tests via Node's built-in test runner (node:test)
npm run sync            # Regenerate insights-data.ts and skills/bcas/ from single sources
npm run build:web       # Build zero-bundler static browser ESM bundle (packages/web/dist/)
npm run build:packages  # Build publishable npm packages (dist-packages/{core,stages,cli,mcp,bcas})
```

---

## Source Resources & License

- [Buckner Lab Aging-Brain-Simulator](https://github.com/Buckner-Lab/Aging-Brain-Simulator)
- [AgingBrain Simulator v104 Reference HTML](https://buckner-lab.github.io/Aging-Brain-Simulator/HistoricalSimulatorVersions/AgingBrain_Simulator_v104_261115.html)
- [Modern Web Guidance](https://developer.chrome.com/docs/modern-web-guidance)
- License: See [`LICENSE`](./LICENSE).

---

## For Agents: Setup & Usage

This section contains the setup, MCP configuration, and low-token operating instructions for AI coding agents working in BCAS or a scientist lab workspace.

### 1. Setup

1. **Prerequisites**: Node.js `>= 22.0.0`. Install dependencies and link local binaries (`bcas`, `bcas-mcp`) plus Git hooks:
   ```bash
   npm install
   ```
2. **Read the Core Guidance First**:
   - Read [`AGENTS.md`](./AGENTS.md) for engineering rules and scientific invariants.
   - Read [`skills/bcas/SKILL.md`](./skills/bcas/SKILL.md) for the low-token workflow.
   - Only read reference guides under `skills/bcas/references/` (`chains-and-hooks.md`, `stages-and-channels.md`, `checks-and-units.md`) when authoring that specific extension type.
3. **One-Command Turnkey Setup (`plugin start`)**:
   In the terminal, `bcas plugin start` (or `npm run plugin:start`) runs all setup in a single step — initializing the workspace, symlinking `@bcas/core` & `@bcas/stages` when outside the repo, installing agent skill/MCP/rules, optionally scaffolding a starter plugin + science spec, validating loading, and launching the live browser server:
   ```bash
   # Complete setup + scaffold starter plugin + spec + launch browser UI
   npx bcas plugin start ./my-lab --chain synuclein \
     --hypothesis "Alpha-synuclein accelerates cognitive decline independently of amyloid" \
     --citation "Spillantini et al. 1997"

   # Headless / agent setup-only mode (no server)
   npx bcas plugin start ./my-lab --chain synuclein --setup-only --json
   # Or via npm script inside the monorepo:
   npm run plugin:start -- ./my-lab --chain synuclein --setup-only --json
   ```
   (You can still configure parts individually via `npx bcas init` and `npx bcas init-agent --target <skill|mcp|rules|all> --dir ./my-lab --workspace ./my-lab`, which writes `.agents/skills/bcas/`, `.mcp.json`, and `AGENTS.md`.)

### 2. MCP Server (`bcas-mcp`)

Run the zero-dependency JSON-RPC 2.0 stdio MCP server directly against a workspace:
```bash
node packages/mcp/src/server.ts --workspace ./my-lab
# or via the linked binary:
npx bcas-mcp --workspace ./my-lab
```

It exposes **10 tools** (all supporting `detail: "compact" | "full"`):
- `plugin_start` — One-step turnkey plugin setup (workspace init, external `@bcas/*` linking, skill/MCP/rules config, optional starter plugin scaffold + spec brief, and load validation)
- `bundle_html` — Package a detached single-file interactive HTML simulator (resolved patch, insights, and transpiled workspace/lab plugins) shareable offline
- `get_invariants` — Scientific invariants, baseline metadata, and insights registry
- `run_simulation` — Run `World` + empirical reality checks (with core overrides and custom `ext` chain patches)
- `compare_worlds` — Paired same-life counterfactual comparison across subgroup filters and strata (`cohorts`, `sex`, `apoe`, `age_bands`)
- `test_selection_filter` — Evaluate selection presets (`superager`, `maintainer`, `a4_like`, etc.) comparing `true` vs. `measured` bias and Jaccard overlap
- `run_intervention_trial` — Counterfactual randomized trial comparison against untreated trajectories
- `mutate_causal_chain` — Test causal toggle/parameter mutations against the full reality-check scorecard
- `get_equations` — Live equations derived directly from active schemas and loaded plugins
- `manage_patches` — Inspect, diff, switch, revert to stable, or detach/remove version patches and lab extensions

### 3. How to Use BCAS (Low-Token Workflow)

Pass `--json` to any CLI command when machine-readable output is needed.

#### Quick Parameter Hypotheses & Comparisons
- Run a single parameter hypothesis (with optional offline sweep slider) and generate an Evidence Card:
  ```bash
  npx bcas experiment "<hypothesis>" --set <key=val> [--sweep <key=min:max:steps>] [--strata <strata>] [--full] [--open]
  ```
- Compare two saved runs side-by-side on the exact same simulated lives:
  ```bash
  npx bcas mockup --compare <runA> <runB> [--strata <strata>] [--open]
  ```

#### Custom Plugins (5-Stage Cycle)
1. **Spec**: Create a structured brief before writing plugin code (and optionally run an isolated worktree cycle):
   ```bash
   npx bcas spec <slug> --type <chain|stage|check> --hypothesis "..." --citation "..."
   # Optional isolated git-worktree build cycle:
   npx bcas run-spec ledger/specs/<slug>.md --worktree --harness claude
   ```
2. **Inspect Contracts (Do NOT read large core source files)**:
   ```bash
   npx bcas inspect chains
   npx bcas inspect stages
   npx bcas inspect checks
   npx bcas inspect params <group>
   npx bcas inspect units
   npx bcas inspect impact <id>
   ```
3. **Scaffold**: Generate typed boilerplate and unit test stubs instead of hand-writing plumbing:
   ```bash
   npx bcas scaffold <chain|stage|check> <id> --dir ./my-lab
   ```
4. **Verify (Two-Speed Gate) & Preview**:
   - Iterate fast (`N = 10,000`, `<1s`, draft/directionality only — watch `Low-denominator tail-noise warning`):
     ```bash
     npx bcas check --workspace ./my-lab --fast --compact
     ```
   - Finalize (`N = 120,000`), render an Evidence Card, and preview custom lab plugins live in the browser:
     ```bash
     npx bcas check --workspace ./my-lab --save <slug> --hypothesis "..."
     npx bcas mockup <slug> --workspace ./my-lab --strata age_bands
     npx bcas dev --workspace ./my-lab
     ```
5. **Record Puzzles & Manage Patches**:
   - Never fudge parameters to force conflicting reality checks to pass. Run `--sensitivity <checkId>` or `--sweep <param=min:max>` and log the conflict honestly:
     ```bash
     npx bcas promote-insight <slug> --title "..." --puzzle
     ```
   - Manage sequential patch versions, rollbacks, lab attachments, and detached HTML sharing:
     ```bash
     npx bcas patch status|list|diff|create|promote|revert|attach|detach|remove|export-html
     npx bcas bundle --workspace ./my-lab [--patch <ref>] [--run <slug>] --out ./share.html
     ```

#### Exporting a Detached Standalone HTML Simulator
When a scientist wants to share an interactive lab, patch version, or verified run with colleagues who will not clone the repository or install Node.js, package a single `file://`-openable `.html` file:
- **Via MCP (`bundle_html`)**: pass `workspace_dir`, optional `patch_ref` (e.g. `"v105"` or `"neuro.buckner/synuclein@1.0.0"`), `run_ref`, `sets`, `title`, and `out_path` (returns `outPath`, `sizeBytes`, `activePatchId`, `bundleDigest`, and `embeddedPlugins`).
- **Via CLI**:
  ```bash
  npx bcas bundle --workspace ./my-lab [--patch <ref>] [--run <slug>] [--set k=v] --out ./share.html --json
  npx bcas patch export-html v105 --out ./bcas-v105.html --json
  ```

### 4. Non-Negotiable Rules & Repo Maintenance

- **Strict `true` vs. `measured` Separation**: `World` hooks compute error-free latent trajectories (`true`). Volunteerism, selection rules, test validity/reliability, practice gains, discretization (MMSE `0–30`, CDR-SB `0.5` steps), and attrition act strictly downstream (`measured`).
- **Grounding Required**: Every custom parameter, `extraChannel`, and reality check must declare `basis: "empirical" | "assumption" | "exploratory"`, `unit`, and `citation` (when empirical).
- **PRNG Isolation**: Always draw plugin randomness via `ctx.streamId("var")` / `state.streamId("var")` (`streamIdFor`) so unrelated counterfactual draws stay bit-identical.
- **Repository Sync & Pre-Commit Gate**: When editing core chains, stages, checks, or `configs/insights.json` in this repository, run `npm run sync` and verify `npm run check` (`lint` + `typecheck` + `test`) passes before finishing.

### 5. Fresh-Agent Benchmarks (`benchmarks/`)

See [`benchmarks/README.md`](./benchmarks/README.md) for the clean-room benchmark suite (`B1` Biomarker Timelines stage, `B2` Smoking → Vascular causal mutation, `B3` Childhood Mortality selection filter) with isolated prompts (`benchmarks/prompts/`) and an evaluator-only acceptance rubric (`benchmarks/rubric.json`).
