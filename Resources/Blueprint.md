# System Design & Architectural Blueprint: BCAS (Brain & Cognitive Aging Simulator)

**Status:** Formalized Architecture Specification (v1.0)  
**Reference Baseline:** [Buckner-Lab/Aging-Brain-Simulator (v104)](https://github.com/Buckner-Lab/Aging-Brain-Simulator)  
**Steering Contract:** [AGENTS.md](../AGENTS.md)

This document specifies the target software architecture for **BCAS**, modernizing the 8,300-line single-file AgingBrain Simulator HTML prototype into a modular, zero-redundancy, agent-native TypeScript microsimulation engine and extensible stage platform.

---

## 1. Mission, Non-Goals & Scientific Invariants

### Mission
Preserve the Buckner Lab's scientific domain model, causal assumptions, and empirical anchors intact while redesigning the software engineering, memory layout, module boundaries, and agentic verification loop for:
- **Execution Speed**: Sub-5s (strictly <10s) simulation of `N = 120,000` lives using Structure-of-Arrays (SoA) `TypedArray` buffers and allocation-free inner loops.
- **Zero Redundancy & Single Source of Truth**: Parameter metadata, validation bounds, defaults, and dynamic equation documentation (`How the model works`) derive from one declarative schema registry—eliminating doc/code drift.
- **Fast Stage Iteration**: A declarative `StagePlugin` architecture so adding or modifying a research stage (including custom `Imagine` stages) takes one self-contained module without editing core math or unrelated stages.
- **Minimal Dependencies**: `@bcas/core` and `@bcas/stages` must have **zero runtime dependencies**; `@bcas/cli` and `@bcas/mcp` rely strictly on Node.js built-ins (`node:util`, `node:test`, `node:fs`, `node:path`).
- **Agent-Native Verification**: Headless CLI (`aging-check`) and JSON-RPC 2.0 MCP server (`@bcas/mcp`) enabling closed-loop hypothesis testing in <1,500 tokens per agent turn.

### Explicit Non-Goals
- **No hard-coded study artifacts**: Cross-sectional vs. longitudinal divergences, SuperAger regression to the mean, Maintainer noise attenuation, and practice-masked decline must emerge organically from simulation mechanics.
- **No third-party runtime dependency bloat**: No Zod, no heavy CLI frameworks, no ORM/state-management libraries, no heavyweight UI frameworks unless strictly justified.
- **No complex pipeline memoization/caching**: Full `World` execution takes <10s; keep stage execution straightforward and deterministic. If raw compute ever bottlenecks, hot loops can be selectively ported to Rust/WASM.

### Scientific Invariants & Empirical Reality Checks (v104 Anchor)
Every parameter traces to published studies, preprints, or SSA/Census tables. Checks match the exact birth cohorts, calendar years, age bands, test reliabilities, and denominators of their source studies:

| # | Invariant / Reality Check | Cohort / Calendar Years / Criteria | v104 Sim | Empirical Ref | Target Range | Cohort Source |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | **Amyloid+ & CU (Ages 50–59)** | Ages 50–59; Aβ PET $\ge 20$ CL ($\ge 0.09$ load) & `CDR-SB = 0`; denom = all non-demented | 4.9% | 2.7% (95% CI: 0.5–4.9%) | 0.5% to 5.0% | Roberts et al. (2018), MCSA |
| 2 | **Amyloid+ & CU (Ages 80–89)** | Ages 80–89; Aβ PET $\ge 20$ CL & `CDR-SB = 0`; denom = all non-demented | 35.9% | 41.3% (95% CI: 33.4–49.2%) | 33.0% to 50.0% | Roberts et al. (2018), MCSA |
| 3 | **Dementia Prevalence (Ages 65–69)** | Ages 65–69 in `2016` (births `1947–1951`); denom = all alive | 0.6% *(Known Puzzle)* | 3.0% (95% CI: 1.0–4.0%) | 1.0% to 4.0% | Manly et al. (2022), HRS / HCAP |
| 4 | **Dementia Prevalence (Ages 90+)** | Ages 90+ in `1926–1935` birth cohorts; denom = all alive | 34.9% | 35.0% | 28.0% to 43.0% | Manly et al. (2022), HRS / HCAP |
| 5 | **New Dementia Incidence (Ages 90–94)** | Ages 90–94 in `1926–1935` cohorts; $1 - e^{-\text{rate}}$ | 9.3%/yr | 12.7 / 100 PY (~11.9%/yr) | 9.0% to 17.0%/yr | Corrada et al. (2010), The 90+ Study |
| 6 | **Childhood Ability $\to$ Late-Life Cog ($r$)** | Ages 77–81 (`1926–1935` cohorts); global cog; reliabilities `0.85` & `0.80` | $r = 0.64$ | $r = 0.66$ (Age 11 to 79) | 0.55 to 0.75 | Gow et al. (2011), LBC1921 |
| 7 | **Hippocampal Volume Loss (Ages 35–45)** | Non-demented, ages 35–45 (mean ~40) | 0.38%/yr | 0.38%/yr | 0.20% to 0.60%/yr | Fraser et al. (2015), Meta-analysis |
| 8 | **Hippocampal Volume Loss (Ages 70–79)** | Non-demented, ages 70–79 (mean ~74) | 1.11%/yr | 1.12%/yr | 0.80% to 1.50%/yr | Fraser et al. (2015), Meta-analysis |
| 9 | **Median Age at Death (Reaching 40)** | Period life table of deaths in `2023`, survival from age 40 | 83.0 yrs | ~83.0 yrs (W: 85, M: 81) | 80.0 to 86.0 yrs | SSA (2026), 2023 Period Table |
| 10 | **Memory Maintainers over 15 Years** | Tested every 5y `1990–2005` **with measurement error**; Josefsson rule ($\ge +1\text{ SD}$) | 16.9% | 18.0% (Attrition-corr.) | 15.0% to 21.0% | Josefsson et al. (2012), Betula |
| 11 | **$\Delta$Hippocampus vs $\Delta$Memory ($APOE\ \varepsilon4+$)** | Non-demented, ages 55–84, 2 visits (`2010` & `2014`) **with error** | $r = 0.17$ | $r = 0.21$ | 0.06 to 0.35 | Gorbach et al. (2020), Lifebrain |
| 12 | **$\Delta$Hippocampus vs $\Delta$Memory ($APOE\ \varepsilon4-$)** | Non-demented, ages 55–84, 2 visits (`2010` & `2014`) **with error** | $r = 0.08$ | $r = 0.07$ | -0.02 to 0.16 | Gorbach et al. (2020), Lifebrain |

---

## 2. System Architecture & Workspace Topology

### Data Flow & Dependency Topology

```mermaid
flowchart TD
    Cfg["configs/v104-baseline.json + ParamDef Schemas"] --> Core["@bcas/core (0 runtime deps)"]
    subgraph CoreModules ["@bcas/core Modules"]
        PRNG["prng.ts (Keyed Stateless PRNG)"]
        Pop["population.ts (Dual-Tier SoA Buffers)"]
        Chains["chains/ (Composable Causal DAG)"]
        Meas["measurement.ts (True -> Measured)"]
        Checks["reality-checks.ts (12 Invariants)"]
    end
    Core --> Stages["@bcas/stages (8-Stage Plugin Registry)"]
    Stages --> CLI["@bcas/cli (aging-check binary)"]
    Stages --> MCP["@bcas/mcp (JSON-RPC 2.0 Stdio Server)"]
    Stages --> Web["@bcas/web (Web Worker + Thin SVG SPA)"]
```

### Monorepo Layout & Dependency Direction Invariant

```text
BCAS/
├── packages/
│   ├── core/          # Zero runtime deps. PRNG, schemas, SoA PopulationStore, mortality, cohort curves, causal chains, measurement, reality checks
│   ├── stages/        # Zero external deps (depends only on @bcas/core). Declarative 8-stage StagePlugin registry + CSV export
│   ├── cli/           # Zero external deps (depends on @bcas/core, @bcas/stages). `aging-check` CLI via node:util parseArgs
│   ├── mcp/           # Zero external deps (depends on @bcas/core, @bcas/stages). JSON-RPC 2.0 stdio MCP server
│   └── web/           # Thin browser SPA executing core + stages in a Web Worker; schema-driven UI + pure SVG plots
├── configs/
│   ├── v104-baseline.json   # Locked empirical parameters, cohort curves, mortality tables
│   └── insights.json        # Immutable dated "Insights & Puzzles" registry
├── .githooks/pre-commit     # Native Git pre-commit hook running `npm run check`
├── .github/workflows/ci.yml # CI running `npm run check` + `aging-check test`
├── AGENTS.md                # Development & scientific steering contract
└── Resources/               # Reference papers, Blueprint.md, ImplementationTasks.md, v104-equations-reference.md
```

**Dependency Invariant:** `core` $\leftarrow$ `stages` $\leftarrow$ `{cli, mcp, web}`. No package in `{cli, mcp, web}` may depend on another peer package, and `@bcas/core` never imports from `@bcas/stages` or Node-only APIs (ensuring identical execution in Node.js and browser Web Workers).

---

## 3. Dual-Tier SoA Memory & Trajectory Architecture

Storing a dense tensor of `120,000 × 88 ages × 15 phenotypes` in `Float32Array` would require ~633 MB and thrash CPU caches. Instead, BCAS uses a **Dual-Tier SoA layout (~22 MB total for N=120,000)** paired with exact deterministic on-demand replay:

### Tier 1 — Static & Life-Event SoA Buffers (`PopulationStore`, ~15 MB)
Allocated once per `World` run for `N` individuals (`default N = 120,000`):
- **Demographics & Genetics**: `birthYear: Int16Array`, `sex: Uint8Array` (`0 = male, 1 = female`), `apoeE4: Uint8Array` (`0..2`), `apoeE2: Uint8Array` (`0..2`), `prs: Float32Array`, `tivMl: Float32Array`.
- **Early-Life & Reserve/Resilience Traits**: `familySes: Float32Array`, `childhoodAbility: Float32Array`, `educationYears: Float32Array`, `educationLevel: Uint8Array` (`0..3`), `resistance: Float32Array`, `resilience: Float32Array`, `maintenance: Float32Array`, `sleepTrait: Float32Array`, `engagementTrait: Float32Array`.
- **Age-20 / Age-40 Baselines**: `hipp20Ml: Float32Array`, `wb20Ml: Float32Array`, `cortex40Mm: Float32Array`, `episodic40: Float32Array`, `semantic40: Float32Array`, `speed40: Float32Array`, `executive40: Float32Array`, `motivation40: Float32Array`, `globalCog40: Float32Array`.
- **Life-Course Event Ages** (`Float32Array`, `NaN` if never reached): `deathAge`, `terminalOnsetAge`, `amyloidOnsetAge`, `tauOnsetAge`, `lateOnsetAge`, `wmhOnsetAge`, `mciOnsetAge`, `dementiaOnsetAge`.

### Tier 2 — Study-Year Snapshot (~7 MB) + Exact Deterministic Replay
- **Study-Year Snapshot (`studyYear = 2026`)**: Contiguous `Float32Array` buffers for all 15 true phenotypes (`amyloidCl`, `ptau217`, `tauSuvr`, `hippocampusMl`, `wholeBrainMl`, `cortexMm`, `wmhMl`, `tivMl`, `episodic`, `semantic`, `speed`, `executive`, `motivation`, `mmse`, `cdrSb`) plus `globalCog: Float32Array`, `cdrStage: Uint8Array`, `dementiaFlag: Uint8Array`, `aliveAtStudyYear: Uint8Array`.
- **Exact Deterministic Replay (`evaluateLife` / `evaluateCohort`)**: Because every person's baseline traits, event ages, and annual drift draws are deterministically keyed by `(worldSeed, streamId, personId, age)`, `evaluateLife(world, personId, ages)` and `evaluateCohort(world, personIds, ages)` reconstruct bit-identical trajectories at any arbitrary age or historical calendar year (`1990–2023`, `2016`, `2010/2014`) in milliseconds—for `Life in detail` (1 life), `Follow-up` / `Intervention` (400–2,000 lives), or Reality Checks.

---

## 4. Deterministic Keyed PRNG Specification (`@bcas/core/prng`)

All stochasticity uses a **stateless counter-based hash PRNG** (e.g., Murmur3/SplitMix32-style 32-bit mixing) keyed by `(seed: number, streamId: StreamId, personId: number, index: number)`—with zero shared mutable RNG state across chains or stages.

- **Fixed `StreamId` Allocation**: Distinct non-overlapping stream IDs for:
  - Baseline traits (`SEX`, `BIRTH_YEAR`, `APOE`, `PRS`, `TIV`, `SES`, `CHILDHOOD_ABILITY`, `EDUCATION_NOISE`, `RESISTANCE`, `RESILIENCE`, `MAINTENANCE`, `SLEEP_TRAIT`, `ENGAGEMENT_TRAIT`)
  - Mortality & events (`CHILD_MORTALITY`, `ADULT_MORTALITY`, `TERMINAL_DECLINE`, `AMYLOID_ONSET`, `LATE_ONSET`, `WMH_ONSET`, `PERSONAL_DRIFT`, `AGE_TAU_SLOPE`)
  - Downstream study stages (`ENROLLMENT`, `SELECTION`, `MEASUREMENT_VALIDITY_U`, `MEASUREMENT_OCCASION_ERR`, `MEASUREMENT_DROPOUT`, `INTERVENTION_ARM`)
- **Primitives**: `hashU32(seed, streamId, personId, index)`, `uniform01(...)` in `[0, 1)`, `normal01(...)` (Box–Muller using two independent keyed draws so each call is stateless), and `exponential(rate, ...)`.
- **Counterfactual Guarantee**: Toggling a causal chain (e.g., disabling `LATE` or enabling `ad_cascade_expanded`) or editing a downstream `Selection` parameter leaves all unrelated random draws bit-for-bit identical across all 120,000 lives.

---

## 5. Single-Source-of-Truth Schema System (`@bcas/core/schema`)

To satisfy the Minimal Dependencies Policy without external schema libraries:
- **`ParamDef` Descriptor**: Each parameter declares `{ key, label, type: "number" | "boolean" | "enum", default, min?, max?, step?, unit?, options?, citation?, description }`.
- **Derived Outputs from One Source**:
  1. **Static Linting & Runtime Validation**: `validateWorldConfig(config)` checks ranges, probabilities in `[0, 1]`, integer constraints, and unknown keys before execution.
  2. **Dynamic Equations (`describeEquations()`)**: Generates live mathematical summaries directly from active parameter values and toggles (preserving the v104 *How the model works* invariant).
  3. **Versioned JSON Serialization (`kind: "settings"`, `v: number`)**: Compatible with v104 settings export/import, including pure migration helpers for older config versions.
  4. **Auto-Generated UI & MCP Metadata**: `@bcas/web` controls and `@bcas/mcp` tool schemas read directly from the `ParamDef` registry.

---

## 6. Composable Causal Chain Engine & DAG Semantics (`@bcas/core/chains`)

### `CausalChainPlugin` Interface
```ts
export interface CausalChainPlugin<TParams = Record<string, number | boolean | string>> {
  readonly id: string;
  readonly label: string;
  readonly version: number;
  readonly dependsOn: readonly string[];
  readonly paramsSchema: readonly ParamDef[];
  validate(params: TParams): ValidationIssue[];
  describeEquations(params: TParams, activeWorld: WorldConfig): string[];
}
```

### Explicit DAG Acyclicity (Variable-Level Separation)
In v104, `Sleep` and `AD cascade` interact bidirectionally at the module level. BCAS keeps the causal graph strictly **acyclic** by resolving to variable-level nodes:
- `sleepTrait` (static baseline) $\to$ `ad_cascade` (amyloid onset hazard $\times 1.25/\text{SD}$) $\to$ `tauSuvr` $\to$ `sleepDisruption` ($+0.5\text{ SD}/\text{SUVR}$).
- The chain registry runs a topological sort and cycle detector at lint time (`aging-check lint`), failing fast on any circular dependency.

### Registered Chains (Matching v104)
1. **`aging` (+ personal drift)**: Linear decline (Episodic & Executive `0.03 SD/yr` from age 60; Speed `0.018 SD/yr` from age 25), toggleable late-life acceleration (`0.0042 * 2^((t-70)/6) * exp(-0.30 * M_t)`), Tucker-Drob personal cognitive drift from age 40, age-related tau (`0.0022 SUVR/yr` from 50, log SD 0.6), and age-related brain atrophy calibrated to Fraser et al. (2015).
2. **`cardiovascular`**: WMH progression from age 40; `1.3×` risk multiplier after amyloid onset; minor atrophy and multi-domain cognitive effects.
3. **`ad_cascade_basic`** *(default ON)* & **`ad_cascade_expanded`** *(default OFF)*:
   - Amyloid onset hazard from age 50 ($h_{70} \cdot e^{(\ln 2 / 8)(a - 70)}$ calibrated to 24% of `APOE ε3/ε3` positive by age 70), multiplied by `APOE ε4` (`3.76` / `8.93`), `APOE ε2` (`0.6`), PRS (`1.25/SD`), Resistance (`e^(-0.4R)`), and `sleepTrait` (`1.25/SD`).
   - Amyloid S-curve (`0.13/yr`, shape `0.2`, load $= \max(0, (\text{CL}-12)/88)$), Tau PET logistic (`0.25/yr × 1.30^ε4 × 1.08_women × e^(-0.2R)`, reaching `1.30 SUVR` ~16y after amyloid onset), plasma `pTau217` (`0.25 × plaqueTerm × tauTerm`).
   - Tau-positive (`≥ 1.30 SUVR`) atrophy (`3.1%` hipp, `1.8%` cortex, `1.0%` whole brain per SUVR-yr, buffered by `Resilience`) and cognitive toll (`-w * 40 * (1 - e^(-D/40))` buffered by `Resilience` & `Reserve`).
   - `ad_cascade_expanded` matches `ad_cascade_basic` bit-for-bit at defaults while exposing `plaqueDrive` and `(tauLevelWeight, tauRiseWeight, amyloidWeight)` for plaque-clearing trial hypotheses.
4. **`sleep`**: Baseline `sleepTrait` + dynamic tau-driven sleep disruption; small cognitive/motivation effects.
5. **`engagement`**: Strong effect on `Motivation`, small effects on brain volumes and cognitive domains.
6. **`late`**: Onset from age 40 (~12% baseline by 85, `×2.0` after amyloid onset), driving hippocampal atrophy, episodic/semantic decline, and clinical worsening.
7. **`terminal_decline`**: Affects ~30% of post-40 deaths; max duration 3y (mean realized 2.4y); `0.45 SD/yr` mean cognitive fall; zero effect on pathology/brain structure.
8. **`falling_resilience`** *(optional/historical toggle, default OFF)*: Multiplies cognitive toll of AD, LATE, and WMH doubling every 5y from age 78.

### Clinical Staging Rules (`@bcas/core/clinical`)
- **Global cognition (`SD`)**: Composite of episodic memory, processing speed, and executive function.
- **Dementia**: Requires both `globalCog <= -2.3 SD` AND `(globalCog40 - globalCog) >= 1.2 SD`.
- **CDR-SB (`0–18`) & CDR Stage**: `0` = Cognitively Unimpaired (CU); `0.5–2.5` without dementia = MCI; dementia staged into mild, moderate, and severe CDR (Jack et al. 2024 stages 4–6), feeding adult mortality multipliers (Andersen et al. 2010).
- **MMSE (`0–30`)**: Mapped from latent cognition/decline (~24 at dementia cutoff).

---

## 7. Strict `true` vs. `measured` Separation (`@bcas/core/measurement`)

`World` produces **read-only latent `true` trajectories**. Measurement is a pure downstream transform `applyMeasurement(...)` that never mutates `true` state:
1. **Validity (`r`)**: $s = \mu + r(t - \mu) + \sqrt{1 - r^2}\,\sigma\,u_i$ where $u_i \sim \mathcal{N}(0,1)$ is fixed per `(personId, variableId)`.
2. **Occasion Error**: $\text{SD}_{\text{err}} = e_{70} \cdot a^{(\text{age}-70)/10} \cdot c^{\text{CDR-SB}} \cdot \text{womenFactor}$, using exact v104 default $e_{70}$ across all 15 measures (`Episodic 0.40`, `Semantic 0.30`, `Speed 0.35`, `Executive 0.40`, `Motivation 0.50`, `MMSE 1.2`, `CDR-SB 0.5`, `Hippocampus 0.15 mL`, `Whole brain 5 mL`, `TIV 8 mL`, `Cortex 0.02 mm`, `WMH 0.5 mL`, `Amyloid PET 4 CL`, `pTau217 15% of value`, `Tau PET 0.03 SUVR`).
3. **Saturating Practice Gains**: $\text{Gain} = G\left(1 - \left(1 - \frac{g_1}{G}\right)^E\right)$, $E = \sum_{\text{prior visits}} 2^{-\Delta t / h}$ (episodic default `g1 = 0.25 SD`, `G = 0.45 SD`, `h = 3 yrs`).
4. **Discretization & Bounds**: MMSE rounded to integer `[0, 30]`; CDR-SB rounded to `0.5` steps `[0, 18]`; MRI volumes, Tau PET, and pTau217 clamped $> 0$ (Amyloid CL may be negative).
5. **Selective Missed Visits & Dropout**: Baseline annual rates at age 70 / avg SES scaled by age/decade (`×1.3 / ×1.5`), lower SES/SD (`×1.2 / ×1.3`), cognitive decline since entry (`×1.5 / ×2.0`), and post-entry dementia onset (`×2.0 / ×3.0`).

---

## 8. Declarative Stage Plugin Architecture (`@bcas/stages`)

Every research stage implements a unified contract registered in `StageRegistry`:

```ts
export interface StagePlugin<TConfig, TOutput> {
  readonly id: string;
  readonly label: string;
  readonly dependsOn: readonly string[];
  readonly defaultConfig: TConfig;
  readonly paramsSchema: readonly ParamDef[];
  validateConfig(config: unknown): ValidationIssue[];
  execute(ctx: StageContext, config: TConfig): TOutput;
}
```

### The 8 Canonical Stages
1. **`world`**: Executes `runWorld(worldConfig)`, evaluates the 12 Reality Checks, and builds live equation summaries.
2. **`enrollment`**: Models volunteerism biases (SES, health, recruitment source: community vs. memory clinic) to compute enrollment probabilities/pools.
3. **`selection`**: Selects `N` participants (`default 400`, `1200` for A4-like) in `studyYear` with target age band, `% women` quota, `selectionSeed`, and explicit `criterionBasis: "true" | "measured"`. Presets: `random`, `nondemented`, `biomarker_negative`, `mci`, `superager`, `maintainer`, `slope_maintainer`, `a4_like`.
4. **`measurement`**: Applies validity, occasion error, practice, bounds/discretization, and attrition to the selected cohort.
5. **`analysis`**: Cross-sectional sample analysis, covariate adjustment (sex, TIV), subgroup splits, and true-population vs. measured-sample bias reporting.
6. **`followup`**: Multi-visit longitudinal schedules, OLS slope estimation, and practice/attrition bias vs. true slopes.
7. **`intervention`**: Randomized arm assignment (`allocationSeed`), pathway-targeted treatment simulation (`plaque clearance`, `cascade slowing`, `aging slowing`), exact counterfactual untreated trajectory comparison, attended-visit ($\ge 2$) OLS slopes, and two-sided Welch's *t*-test.
8. **`imagine` (+ built-in `export`)**: Open extensibility slot where new custom stages register via `StageRegistry.register(...)` in a single file; ships with the `export` stage emitting `studyyear.csv`, `visits.csv`, and `dictionary.csv`.

---

## 9. Verification CLI (`@bcas/cli`), MCP Server (`@bcas/mcp`), Web UI (`@bcas/web`) & CI

### `@bcas/cli` (`aging-check`)
Built strictly with `node:util` `parseArgs`:
- `aging-check test [--config path] [--diff baseline.json] [--json]`: Runs full 120k simulation and all 12 Reality Checks; exits non-zero on unexpected failure or regression relative to baseline.
- `aging-check lint <config.json>`: Static schema bounds + DAG acyclicity + stage dependency check.
- `aging-check evaluate-bias [--preset superager|nondemented|maintainer|a4_like]`: Outputs true vs. measured correlations/attenuation and selection Jaccard overlap.
- `aging-check equations [--config path]`: Prints live generated equations for active configuration.
- `aging-check export --out <dir>`: Writes study-year, longitudinal visits, and data dictionary CSVs.
- `aging-check bench`: Reports 120k simulation timing and peak RSS memory.
- `aging-check preview --out <dir>`: Generates headless pure-SVG diagnostic plots.

### `@bcas/mcp` (Zero-Dependency JSON-RPC 2.0 Stdio Server)
Implements MCP `initialize`, `tools/list`, and `tools/call` over stdin/stdout with six token-efficient tools:
1. `get_invariants` — Returns all 12 reality checks, citations, ranges, and current baseline status.
2. `run_simulation` — Applies optional `config_patch`, `seed`, `sample_size` and returns scorecard + summary stats.
3. `test_selection_filter` — Quantifies attenuation (`true` vs. `measured` correlation, qualifying N) for a selection preset & age range.
4. `run_intervention_trial` — Runs a randomized counterfactual trial and returns treated vs. untreated slopes & Welch *t*-test results.
5. `mutate_causal_chain` — Validates, runs, and diffs a proposed causal chain parameter/hook patch without mutating baseline files.
6. `get_equations` — Returns active live equations for a config or patch.

### `@bcas/web` & CI
- **Web UI**: Lightweight browser SPA executing `@bcas/core` + `@bcas/stages` inside a dedicated Web Worker (zero UI-thread freeze), auto-generated parameter controls from `ParamDef`, pure SVG charts (zero charting-library deps), *Life in detail*, *Reality checks*, *How the model works*, *Insights & Puzzles*, versioned JSON Save/Load, and CSV Export.
- **CI (`.github/workflows/ci.yml`)**: Runs `npm run check` (Biome + `tsc --noEmit` + `node:test`) and `aging-check test` on every push and PR.

---

## 10. Parity Strategy, Risks & Institutionalized Memory

- **v104 Reference Extraction**: Constants and equations omitted from the PDFs (SSA 2023 life table, CDR mortality multipliers, all 10 cohort curves, `Cortex`/`WMH`/`MMSE`/`CDR-SB` mappings, exact `LATE`/`Cardiovascular`/`Sleep`/`Engagement`/`Personal drift` rates, and stage dropdown defaults) are extracted directly from the published `AgingBrain_Simulator_v104_261115.html` source into `configs/v104-baseline.json` and `Resources/v104-equations-reference.md` during Task 1 (without committing the raw 800KB HTML file into the repository).
- **Institutionalized Memory (`configs/insights.json`)**: Modeling limits and unresolved empirical tensions (e.g., Reality Check #3 early dementia 65–69 at `0.6%` vs. `1–4%` target when amyloid lag is realistic) are recorded as immutable dated entries (`YYMMDD`) rather than silently tuned away.
- **Pre-Commit Enforcement**: `.githooks/pre-commit` enforces `npm run check` on every commit across every branch.
