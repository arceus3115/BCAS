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

### Option B — Work Through a Coding Agent (Plain English → Interactive Evidence)
Most scientists do not need to memorize parameter names or CLI flags. Connect BCAS once to your coding agent (Claude Code, Codex, OpenCode, Antigravity, etc.) so it gets the BCAS skill, schema contracts, and MCP config:
```bash
# Initialize a workspace and configure your coding agent
npx bcas init ./my-lab --name "My Lab Study"
npx bcas init-agent --target all --dir ./my-lab --workspace ./my-lab
```
Then describe what you want to explore in plain English:
- *"Test what happens if APOE4 risk were stronger (HR = 4.0), stratify by APOE genotype, and open an Evidence Card."*
- *"Run a vascular risk sensitivity sweep and compare it side-by-side against the expanded AD cascade on the exact same 120,000 lives."*
- *"Model an alpha-synuclein pathway from published rates, verify it against the 12 empirical reality checks, and preview it live in the browser."*

Under the hood, the agent invokes deterministic BCAS primitives (`bcas experiment`, `bcas mockup --compare`, `bcas scaffold`, `bcas check`, `bcas dev`) and hands back shareable HTML/SVG **Evidence Cards**, side-by-side divergence reports, live browser sliders, and a reproducible run ledger.

---

## AI Coding Agents, MCP Server & Benchmarks

BCAS is designed to pair seamlessly with AI coding agents at minimal token cost.

### Portable Skill & 5-Stage Spec Cycle
The portable skill lives in [`skills/bcas/SKILL.md`](./skills/bcas/SKILL.md) (kept byte-identical to live registries via `npm run sync:skills`). For larger custom-biology extensions, you can also author a structured science brief and run an isolated git-worktree build cycle:
```bash
npx bcas spec vascular-wmh --type chain \
  --hypothesis "WMH burden reduces cognitive reserve independently of amyloid" \
  --citation "DeCarli et al. 2019"
npx bcas run-spec ledger/specs/vascular-wmh.md --worktree --harness claude
```

### Stdio MCP Server (`bcas-mcp`)
```bash
node packages/mcp/src/server.ts --workspace ./my-lab
```
Exposes **8 zero-dependency JSON-RPC 2.0 tools** (all supporting `detail: "compact" | "full"`):
- `get_invariants` — Scientific invariants, baseline metadata, and insights registry
- `run_simulation` — Run `World` + empirical reality checks (with core overrides and custom `ext` chain patches)
- `compare_worlds` — Paired same-life counterfactual comparison across subgroup filters and strata (`cohorts`, `sex`, `apoe`, `age_bands`)
- `test_selection_filter` — Evaluate selection presets (`superager`, `maintainer`, `a4_like`, etc.) comparing `true` vs. `measured` bias and Jaccard overlap
- `run_intervention_trial` — Counterfactual randomized trial comparison against untreated trajectories
- `mutate_causal_chain` — Test causal toggle/parameter mutations against the full reality-check scorecard
- `get_equations` — Live equations derived directly from active schemas and loaded plugins
- `manage_patches` — Inspect, diff, switch, revert to stable, or detach/remove version patches and lab extensions

### Formalized Fresh-Agent Benchmarks (`benchmarks/`)
See [`benchmarks/README.md`](./benchmarks/README.md) for the clean-room benchmark suite (`B1` Biomarker Timelines stage, `B2` Smoking → Vascular causal mutation, `B3` Childhood Mortality selection filter) with isolated prompts (`benchmarks/prompts/`) and an evaluator-only acceptance rubric (`benchmarks/rubric.json`).

---

## Direct CLI & Lab Workspace Workflows (Under the Hood / Computational Users)

These are the deterministic commands your coding agent runs under the hood — and that computational researchers can invoke directly for reproducible scripts, sweeps, and custom lab plugins without modifying core BCAS.

### 1. Lab Workspace Structure & Live Browser Preview (`bcas dev`)
Running `npx bcas start ./my-lab` or `npx bcas init ./my-lab` creates a self-contained lab directory:
- `bcas.config.json` — workspace settings and baseline patch
- `chains/` — custom `CausalChainPlugin` hooks (`modifyOnsetHazards`, `initPerson`, `stepYear`, `extraChannels`)
- `stages/` — custom `StagePlugin` analyses or `defineStageWrapper` modules (with optional `renderMockupEvidence()`)
- `checks/` — custom empirical `RealityCheckPlugin` benchmarks
- `ledger/` — append-only `runs.jsonl`, saved run artifacts, `specs/`, `insights.json`, and shareable HTML/SVG `mockups/`

Preview custom lab plugins live in the browser:
```bash
npx bcas dev --workspace ./my-lab --open
```
- Compiles your TypeScript `chains/`, `stages/`, and `checks/` on-the-fly into browser-ready ESM (zero Vite/Webpack needed) and hydrates the Web Worker automatically.
- Auto-renders sliders/toggles for custom `world.ext.<chainId>` parameters with grounding badges (`EMPIRICAL` / `ASSUMPTION` / `EXPLORATORY`), mounts custom stages before the final `Imagine` slot, updates live equations, and appends custom checks to the Reality Checks HUD.
- Adding a full custom interactive Web UI stage requires only **2 files**: a `StagePlugin` in `stages/` and a `WebStagePlugin` registered via `registerWebStagePlugin()` (serialized automatically under `SettingsDocument.stages`).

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
| `packages/cli` | `@bcas/cli` | Headless `bcas` (alias: `aging-check`) CLI for `start`, `experiment`, `dev`, `init`, `inspect`, `scaffold`, `check`, `compare-worlds`, `mockup [--compare]`, and the 5-stage agent cycle. |
| `packages/mcp` | `@bcas/mcp` | Zero-dependency JSON-RPC 2.0 stdio MCP server (`bcas-mcp`) with 8 tools and `--workspace` plugin loading. |
| `packages/web` | `@bcas/web` | Zero-bundler interactive browser SPA running `@bcas/core` + `@bcas/stages` in a Web Worker, with 2-file `WebStagePlugin` mounting and live workspace hydration. |
| `skills/bcas` | Portable Agent Skill | Concise `SKILL.md` + 3 focused reference guides generated directly from live schemas (`npm run sync:skills`). |
| `benchmarks/` | Agent Benchmarks | Blind fresh-agent prompts (`B1`–`B3`) and separate evaluator rubric. |
| `configs/` | Baseline Configs & Patches | Reference `v104-baseline.json`, `v105-default.json`, `insights.json`, and `patches/` (`registry.json` + `*.patch.json`). |

---

## CLI Command Reference

All commands accept `--json` for machine-readable output. Run `npx bcas --help` for complete options and exit codes.

| Command | Purpose |
| :--- | :--- |
| `bcas start [dir] [--name <lab>] [--port <n>] [--no-open]` | One-command setup: create workspace if missing, ensure web UI is built, start live local server, and open browser. |
| `bcas experiment <hypothesis> [--set k=v ...] [--sweep ...] [--full] [--open]` | One-command hypothesis test: apply overrides (no JSON needed), verify, save to ledger, and render/open an Evidence Mockup card. |
| `bcas dev --workspace <dir> [--port <n>] [--open]` | Start local zero-dep server (`127.0.0.1`) serving `@bcas/web` hydrated with live on-the-fly transpiled workspace plugins. |
| `bcas mockup <run> [--strata ...] [--falsifiable ...] [--open]` | Render an evidence-first HTML/SVG Science Mockup card with counterfactual hero charts & offline sweep scrubber. |
| `bcas mockup --compare <runA> <runB> [--strata ...] [--open]` | Render a side-by-side competing-hypotheses comparison card with top subgroup divergences and equation diffs. |
| `bcas compare-worlds --candidate-patch <json> [--strata ...]` | Run a paired same-life counterfactual comparison across subgroup filters and strata. |
| `bcas patch <status\|list\|inspect\|diff\|create\|use\|promote\|revert\|attach\|detach\|remove>` | Manage sequential patch versions (`v104`, `v105`, `v106`...), revert to stable, and attach/detach/remove scientist lab versions. |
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
