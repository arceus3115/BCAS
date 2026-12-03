# BCAS Implementation Tasks & Branching Protocol

This file breaks down the [Blueprint.md](./Blueprint.md) architecture into sequential, verifiable implementation tasks.

---

## Branching, Verification & Merge Protocol

1. **One Branch per Task**: Branch off verified `main` using `feat/t<N>-<slug>`.
2. **Capable Model Execution**: Each implementation task is executed by a `pro`-tier coding agent following [AGENTS.md](../AGENTS.md) and [Blueprint.md](./Blueprint.md).
3. **Mandatory Verification Gate**:
   - Every commit must pass `.githooks/pre-commit` (`npm run check`: Biome lint/format + strict `tsc --noEmit` + `node:test`). Never use `--no-verify`.
   - Every task must pass its task-specific tests and acceptance criteria before merge.
4. **Merge Gate**:
   - After task verification passes, merge into `main` with `git merge --no-ff feat/t<N>-<slug>`, re-run `npm run check` on `main`, and delete the merged branch (`git branch -d`).

---

## Task Checklist

- [x] **Task 0 (`main`) — Baseline & Design Docs Commit**
  - **Deliverables**: Commit Phase 0 tooling (`package.json`, `tsconfig.json`, `biome.json`, `.githooks/pre-commit`, `.gitignore`, starter `@bcas/core`), `AGENTS.md`, `Resources/Blueprint.md`, `Resources/ImplementationTasks.md`, and existing `README.md` updates.
  - **Acceptance**: `npm run check` passes cleanly on `main`.

- [x] **Task 1 (`feat/t1-v104-reference-and-schemas`) — v104 Reference Extraction, Keyed PRNG & Schema System**
  - **Deliverables**:
    - Download `AgingBrain_Simulator_v104_261115.html` to a scratch directory (do **not** commit the raw HTML), and extract exact v104 baseline parameters, SSA 2023 mortality table, CDR mortality multipliers, all 10 sex-specific cohort curves, chain equations, stage defaults, and dated insights into `configs/v104-baseline.json`, `configs/insights.json`, and `Resources/v104-equations-reference.md`.
    - Implement `@bcas/core` foundation:
      - `packages/core/src/prng.ts`: Stateless keyed hash PRNG, `StreamId` enum, `hashU32`, `uniform01`, `normal01`, `exponential`.
      - `packages/core/src/types.ts`: Domain types (`Sex`, `PhenotypeId`, `WorldConfig`, `WorldState`, `StageResult`).
      - `packages/core/src/schema.ts`: Zero-dep `ParamDef` registry, config validation/linting, JSON Save/Load + version migration (`v` field compatible with v104 settings).
  - **Verification**: Unit tests for PRNG uniformity/normality/bit-exact stream isolation, config validation/bounds linting, and v104 config round-trip; `npm run check` passes.

- [x] **Task 2 (`feat/t2-core-population-and-baseline`) — SoA Population Buffers, Mortality, Cohort Curves & Baseline Determinants**
  - **Deliverables**:
    - `packages/core/src/population.ts`: Dual-tier SoA `PopulationStore` (`Float32Array` / `Int16Array` / `Uint8Array`) for `N = 120,000`.
    - `packages/core/src/mortality.ts`: SSA 2023 sex-specific period life table, childhood mortality module (off by default), and CDR-stage mortality multipliers.
    - `packages/core/src/cohort-effects.ts`: All 10 sex-specific cohort effect curves (`1926–2026`) with linear interpolation.
    - `packages/core/src/baseline.ts`: All 11 toggleable Baseline Determinant modules (birth year, sex, TIV, APOE, PRS, SES, childhood ability, schooling, reserve, resistance/maintenance/resilience, sleep/engagement traits, childhood mortality).
  - **Verification**: Statistical tests at `N = 120,000` confirming TIV means/SDs (`1413` / `1579 ± 132 mL`), education attainment shares, APOE allele frequencies, age-40 cognitive baselines, and conditional-on-40 median age at death (`~83.0` yrs; W `~85`, M `~81`); `npm run check` passes.

- [x] **Task 3 (`feat/t3-causal-chains-and-world-engine`) — Composable Causal Chains, Clinical Staging & World Engine**
  - **Deliverables**:
    - `packages/core/src/chains/registry.ts`: `CausalChainPlugin` registry + topological sort & cycle detection.
    - `packages/core/src/chains/`: Individual modular files for `aging` (+ personal drift & age-related tau), `cardiovascular`, `ad-cascade` (`ad_cascade_basic` & `ad_cascade_expanded`), `sleep`, `engagement`, `late`, `terminal-decline`, and `falling-resilience`.
    - `packages/core/src/clinical.ts`: `Global cognition`, `MMSE` (`0–30`), `CDR-SB` (`0–18`), `MCI`, `Dementia` (`<= -2.3 SD` and `>= 1.2 SD` decline), and CDR staging (`mild`, `moderate`, `severe`).
    - `packages/core/src/world.ts`: `runWorld(config)` generating `WorldState` + deterministic `evaluateLife()` and `evaluateCohort()` replay.
    - `packages/core/src/equations.ts`: Dynamic `describeWorldEquations(config)` generated strictly from active `ParamDef` & chain metadata.
  - **Verification**: DAG cycle detection tests, counterfactual stream-isolation tests (toggling `late` leaves baseline & AD onset draws unchanged), `ad_cascade_expanded` matches `ad_cascade_basic` identically at defaults, live equations reflect config toggles; `npm run check` passes.

- [x] **Task 4 (`feat/t4-measurement-and-reality-checks`) — Downstream Measurement Engine & 12 Empirical Reality Checks *(Milestone Gate)***
  - **Deliverables**:
    - `packages/core/src/measurement.ts`: Pure downstream `applyMeasurement(...)` implementing validity `r`, age/CDR/sex-scaled occasion error `e70`, saturating practice gains `(g1, G, h)`, MMSE/CDR-SB/biomarker bounds & discretization, and selective missed visits/dropout.
    - `packages/core/src/reality-checks.ts`: All 12 Empirical Reality Checks matched to exact cohorts, calendar years, age bands, reliabilities, and denominators + `diffScorecards()` regression auditor.
  - **Verification (Milestone Gate)**:
    - Unit tests for validity attenuation, practice saturation, discretization, and selective dropout.
    - Full `N = 120,000` v104 baseline simulation completes in `< 10s` (target `< 5s`).
    - **11/12 Reality Checks pass** within published Table 1 target ranges (Check #3 early dementia 65–69 matches v104 behavior ~0.6% and is documented in `configs/insights.json`); `npm run check` passes.

- [x] **Task 5 (`feat/t5-stage-plugin-pipeline`) — Declarative 8-Stage Plugin Pipeline (`@bcas/stages`)**
  - **Deliverables**:
    - `packages/stages/` workspace package (`@bcas/stages`, zero external deps, depends only on `@bcas/core`).
    - `StagePlugin` interface & `StageRegistry` with topological ordering and config validation.
    - All 8 stages: `world`, `enrollment`, `selection` (all presets: `random`, `nondemented`, `biomarker_negative`, `mci`, `superager`, `maintainer`, `slope_maintainer`, `a4_like`), `measurement`, `analysis`, `followup`, `intervention` (counterfactual untreated vs. treated + attended-visit OLS slopes + Welch's *t*-test), and `imagine` extensibility slot + built-in `export` stage (`studyyear.csv`, `visits.csv`, `dictionary.csv`).
  - **Verification**: Tests verifying emergent phenomena from the Buckner Lab papers (SuperAger regression to the mean, Maintainer noise Jaccard attenuation, hippocampus–memory attenuation under selection, practice-masked longitudinal decline, intervention counterfactual detection, CSV export schema); `npm run check` passes.

- [x] **Task 6 (`feat/t6-invariant-cli`) — Invariant CLI (`@bcas/cli` — `aging-check`)**
  - **Deliverables**:
    - `packages/cli/` workspace package (`@bcas/cli`, zero external deps, `node:util` `parseArgs`, `bin: { "aging-check": ... }`).
    - Subcommands: `test [--config] [--diff] [--json]`, `lint`, `evaluate-bias`, `equations`, `export`, `bench`, and `preview` (headless pure-SVG trajectory/reality-check charts).
  - **Verification**: End-to-end CLI tests covering every subcommand, including non-zero exit codes on regression diff or invalid config lint; `npm run check` passes.

- [ ] **Task 7 (`feat/t7-mcp-server`) — Model Context Protocol Server (`@bcas/mcp`)**
  - **Deliverables**:
    - `packages/mcp/` workspace package (`@bcas/mcp`, zero external deps, JSON-RPC 2.0 over stdio).
    - Exposed tools: `get_invariants`, `run_simulation`, `test_selection_filter`, `run_intervention_trial`, `mutate_causal_chain`, `get_equations`.
  - **Verification**: Integration tests spawning the MCP server over stdio, completing `initialize` $\to$ `tools/list` $\to$ `tools/call` for all 6 tools, asserting compact valid JSON payloads; `npm run check` passes.

- [ ] **Task 8 (`feat/t8-web-ui-and-ci`) — Thin Web UI (`@bcas/web`) & GitHub Actions CI**
  - **Deliverables**:
    - `packages/web/` workspace package (`@bcas/web`, minimal/zero runtime framework bloat) executing `@bcas/core` + `@bcas/stages` in a Web Worker, schema-driven parameter controls, pure SVG diagnostic plots, *Life in detail*, *Reality checks*, *How the model works*, *Insights & Puzzles*, versioned JSON Save/Load, and CSV Export.
    - `.github/workflows/ci.yml` running `npm run check` and `aging-check test`.
  - **Verification**: Unit tests for SVG chart generators, UI state/settings migration, and Web Worker message protocol; local static serve smoke verification; `npm run check` passes.
