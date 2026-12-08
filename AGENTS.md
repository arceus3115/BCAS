# AGENTS.md — BCAS Development & Scientific Steering Guide

This repository (**BCAS — Brain & Cognitive Aging Simulator**) is a ground-up software engineering modernization of the [Buckner-Lab/Aging-Brain-Simulator](https://github.com/Buckner-Lab/Aging-Brain-Simulator). We trust the Buckner Lab's scientific domain model and empirical anchors; our job is to re-engineer the math execution, architecture, modularity, and agentic development workflows so the tool is faster, cleaner, less redundant, and easier to extend.

---

## 1. Core Engineering Rules

### Minimal Dependencies Policy (Strict)
- **Do NOT add third-party libraries unless they greatly improve something or are strictly necessary.**
- Prefer Node.js built-ins (`node:test`, `node:assert`, `node:fs`, `node:path`), native Web APIs, and zero-dependency TypeScript modules.
- `@bcas/core` MUST remain **zero runtime dependencies**.
- Before adding any dependency to `package.json`, justify why a small, focused local implementation or built-in API is insufficient.

### Modularity, Low Redundancy & Fast Stage Iteration
- **Single Source of Truth**: Parameters, equations, reality-check targets, and stage metadata must live in one place. Never duplicate formulas between code and documentation; derive human-readable equation summaries dynamically from active parameter schemas.
- **Stage Plugin Architecture**: Every research stage (`World`, `Enrollment`, `Selection`, `Measurement`, `Analysis`, `Follow-up`, `Intervention`, and future `Imagine` extensions) must implement the declarative `StagePlugin` interface. Adding a new stage must not require modifying unrelated stages or rebuilding core math.
- **Clean Data Layout**: Use Structure-of-Arrays (SoA) `TypedArray` buffers (`Float32Array`, `Float64Array`, `Uint8Array`) for population state rather than arrays of 120,000 JS objects. Keep inner loops clean and allocation-free; do not over-engineer complex caching/memoization for the ~10s world run (if raw compute ever becomes a bottleneck, partial Rust/WASM rewrites are the escape hatch).

### Code Quality & Pre-Commit Gates
- **Strict TypeScript**: `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, and `noImplicitOverride` are enforced. Never use `any` or `@ts-ignore` to silence type errors.
- **Pre-Commit Hook**: A native Git pre-commit hook (`.githooks/pre-commit`) runs `npm run check` (Biome lint/format check, TypeScript typecheck, and `node:test` unit tests). Do not bypass it (`--no-verify`).
- **Verification Before Completion**: Every change to simulation math, causal chains, or reality checks must be verified against the full suite of reality checks and compared against the locked baseline.

---

## 2. Scientific Principles & Domain Invariants (From Buckner Lab Papers)

The reference papers in `Resources/` (`2026.11.24.769018v1.full.pdf` and `media-1.pdf`) define the scientific philosophy that MUST steer all development:

### 1. Generative Emergence — Never Hard-Code Study Artifacts
- All population and study patterns (cross-sectional vs. longitudinal divergences, practice-masked decline, attenuated brain–cognition correlations under selection, regression to the mean) must **emerge organically** from the underlying simulation mechanics. Never hard-code or fudge an observed artifact.

### 2. Strict Separation of Ground Truth (`true`) vs. Observed Data (`measured`)
- The `World` engine computes exact, error-free latent trajectories (`true` values) for every simulated life.
- Study imperfections (`Enrollment` volunteerism bias, `Selection` inclusion/exclusion rules, `Measurement` validity `r`, occasion-specific error `e70`, saturating practice gains, instrument discretization/bounds like whole-point MMSE 0–30 and half-point CDR-SB 0–18, and visit-level dropout/attrition) act **strictly downstream** to produce `measured` values.
- Always preserve counterfactual truth (e.g., an individual's untreated trajectory in `Intervention`) and be explicit about whether a selection rule operates on `true` or `measured` values (e.g., noisy slope-based maintainer selection drops to ~35% Jaccard overlap; single-visit SuperAger labeling induces regression to the mean).

### 3. Models Are Hypotheses, Not Empirical Results
- Passing reality checks (e.g., 11/12 in v104) means a set of assumptions can *simultaneously accommodate* existing benchmarks—not that the mechanism is uniquely true.
- Competing mechanisms (e.g., *falling resilience* vs. *late-rising aging* vs. *terminal decline*) can satisfy the same prevalence checks while predicting different outcomes in pathology-free oldest-old adults.
- Keep placeholder modules (like `Aging`) clearly framed as unmodeled processes rather than a literal single biological clock.
- Do not treat simplified default cascades as biological limits (e.g., in `AD cascade basic`, amyloid triggers tau without directly driving decline, so anti-amyloid plaque clearance requires contrasting/expanded cascades).

### 4. Empirical Anchoring & Cohort-Matched Reality Checks
- Every probability, rate constant, hazard ratio, and threshold must trace to published studies, preprints, or actuarial/census tables with explicit unit/scale mappings (e.g., Centiloid ↔ amyloid load `(CL - 12)/88`; temporal ROI tau PET SUVR; cognitive SD units anchored to ages 50–65; CDR-SB staging).
- Reality checks must match the **exact birth cohorts, calendar years, age bands, test reliabilities, and denominators** of their source studies (e.g., population-based Mayo Clinic Study of Aging rather than APOE ε4-enriched research cohorts).
- **Beware local tuning that breaks global constraints**: Never tweak a parameter to force one reality check into range without inspecting all 12+ checks together.

### 5. Deterministic Reproducibility
- PRNG draws must be deterministically keyed by `(worldSeed, stageSeed, personId, variableId, visitIndex)` so altering one assumption compares cleanly across the *exact same* 120,000 simulated lives.
- Preserve existing defaults and toggles unless explicitly instructed to change them.

### 6. Institutionalized Memory ("Insights & Puzzles")
- When a modeling trade-off, calibration limit, or failure is discovered (such as underpredicted early-onset dementia at ages 65–69 when amyloid lag is realistic), record it as a dated entry in the insights registry rather than silently hiding it.

---

## 3. Repository Commands

```bash
npm run lint          # Biome lint & format check
npm run format        # Biome auto-format
npm run typecheck     # Strict TypeScript check across all workspaces
npm test              # Run unit tests via Node built-in test runner
npm run check         # Full pre-commit gate: lint + typecheck + test
npm run sync:insights # Regenerate packages/core/src/insights-data.ts from configs/insights.json
npm run sync:skills   # Regenerate skills/bcas/ from live chain/stage/check registries
npm run sync          # Run both sync:insights and sync:skills (required after editing insights, core chains, or stages)
npx bcas <command>    # Invoke the BCAS CLI directly inside the monorepo
```

---

## 4. Orchestration & Branching Workflow

Whenever an orchestrator is run or a design is decomposed into smaller tasks, follow this workflow:
1. **Make the larger system design**: Define the overall architecture, interfaces, and integration points first.
2. **Break it up into smaller tasks**: Split the system design into discrete, well-scoped tasks.
3. **Branch per task and merge back**: Create a dedicated branch for each smaller task, implement and verify it on that branch, and merge it back into the original working branch.

---

## 5. Frontend Architecture, Extension Plumbing & Bug-Prevention Rules

BCAS is designed so researchers and engineers can add new causal chains, study stages, and charts without fighting UI plumbing or introducing subtle DOM/SVG/accessibility regressions. Every frontend feature or extension MUST follow these rules (enforced automatically by `packages/web/src/web.test.ts`):

1. **Single Locus of Control (Never Duplicate Controls)**
   - **Left Inspector** owns all model & study-design parameters (`WorldParams`, `EnrollmentConfig`, `SelectionConfig`, `MeasurementConfig`, `AnalysisConfig`, `InterventionConfig`, and custom `WebStagePlugin` schemas).
   - **Right Viewport** owns ONLY non-duplicated **Plot Lens** controls (chart view mode, plot stratification/overlays) and stage actions (`Randomize again`, `Export CSVs`). Never duplicate an inspector parameter into a top stage toolbar.
2. **Mandatory Safe SVG & UI Kit Primitives (`packages/web/src/ui-kit.ts`)**
   - Every `<svg>` string emitted anywhere in `packages/web/src/` MUST include `xmlns="http://www.w3.org/2000/svg"` and `role="img"` + `aria-label` (or `aria-hidden="true"` for decorative icons).
   - Never call `new DOMParser()` directly outside `ui-kit.ts`; always use `parseSvgSafe()`, `mountSvgSafe()`, and `readDataAttr()` so `.dataset` null-namespace crashes (`Cannot read properties of undefined`) are structurally impossible.
   - Never use `innerHTML` for dynamic content; build DOM via `createEl()` / `createMathMlElement()` / `parseSvgSafe()`.
3. **Zero-Plumbing Feature Extensions & Seamless Inspector Placement**
   - **Causal Chains & Determinants Placement (Mandatory)**: Every new biological pathway, causal chain, or baseline determinant—whether a built-in `WORLD_PARAM_DEFS` group (with a `toggleKey` under `chains` or `baseline`) or a custom workspace `CausalChainPlugin` (`defineCausalChain`)—MUST be placed inside the **Causal Chains & Determinants** card in the `Essential` cockpit (and under `Causal Chains` / `Baseline` in `All (412)`), never as a separate detached sidebar card, ad-hoc top toolbar control, or standalone toggle box.
   - Include a boolean master toggle (`enabled` for `CausalChainPlugin`, or `toggleKey` for built-in groups) so new chains automatically render as native toggle pills inside **Causal Chains & Determinants**, contribute to the live `X / N chains ON` counter, and expand their parameters inline when enabled.
   - New study stages/tools implement `WebStagePlugin` (`registerWebStagePlugin`) rather than hard-coding new panels or listeners in `app.ts`, so their parameters integrate directly into the Left Inspector Study Pipeline without duplicating UI.
   - New `ParamDef` entries should classify whether they belong in the **Essential** hypothesis tier or deep **Calibration** tier so the default cockpit stays scannable.
4. **WCAG 2.2 AA/AAA Accessibility & OS-Scale Invariants**
   - Never hard-code root `px` font sizes on `body` (use `rem` so OS/browser text scaling works).
   - Every `<button>` must have a real accessible name (visible text or `aria-label`; never bare emoji/arrow glyphs with only `title`).
   - Every `<input>` and `<select>` must have a linked `<label for>` / wrapping `<label>` / `aria-label`.
   - Interactive pills, tokens, and toolbar controls must enforce `min-block-size >= 32px` (`>= 44px` on coarse pointers) and explicit `@media (forced-colors: active)` styles.
   - Maintain full keyboard parity (`⌘K` command/parameter palette, `[` inspector toggle, arrow-key trajectory scrubbing, native `<dialog>` and `popover`).

