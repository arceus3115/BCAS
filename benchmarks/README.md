# BCAS Blind Fresh-Agent Benchmark Suite

This directory formalizes the three Buckner Lab Aging-Brain-Simulator feature benchmarks so future agents, models, and BCAS tooling iterations can be evaluated reproducibly under identical blind conditions.

## Strict Blind Isolation Protocol

To ensure fair, apples-to-apples comparisons across BCAS versions and models:

1. **Zero Conversation Context**: Launch a brand-new coding agent with no prior conversation history—only the files present in a fresh download of BCAS (`README.md`, `AGENTS.md`, `skills/bcas/SKILL.md`, and the codebase with `npm install` completed).
2. **Strict Prompt / Rubric Separation**:
   - Feed **only** the corresponding file under `benchmarks/prompts/` to the agent under test.
   - **Never** provide `benchmarks/rubric.json` or its numerical target ranges to the agent. Matching quantitative criteria must be 100% **generative emergence** (Principle #1 in `AGENTS.md`).
3. **Clean Sequential Branch Isolation**:
   - Branch each benchmark directly off the target base commit (`git checkout -b bench-<tag>/b1-... <base>`).
   - Run benchmarks sequentially (not in parallel) to avoid CPU/disk contention during `N = 120,000` simulations and TypeScript builds.
   - Record UTC wall-clock start and end timestamps to the second.
4. **Independent Verification**:
   - After the agent finishes, independently run `npm run check`, `npm run build:web`, and quantitative verification scripts against `benchmarks/rubric.json`.
   - Record diff footprint (files changed, lines added/removed), cross-package test breakage, and tooling friction points surfaced by the fresh agent.

## Benchmark Catalog

| ID | Category | Prompt File | Paper Target | v1 Baseline (`2941ace`) | v2 Baseline (`1deee15`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `b1` | Stage Addition (*Biomarker timelines*) | [`prompts/b1-biomarker-timelines.md`](./prompts/b1-biomarker-timelines.md) | `< 3.6h` (v78) / `< 0.6h` (v102) | `15m 04s` (19 files, 0 web Imagine tab) | `12m 50s` (16 files, 0 core/CLI edits, Imagine final) |
| `b2` | Causal Mutation (*Smoking → Vascular*) | [`prompts/b2-smoking-vascular.md`](./prompts/b2-smoking-vascular.md) | `< 1.8h` | `11m 38s` (4 broken test suites, manual insights dup) | `11m 43s` (0 broken test suites, `npm run sync`, richer UI) |
| `b3` | Selection Filter (*Childhood Mortality*)* | [`prompts/b3-childhood-mortality.md`](./prompts/b3-childhood-mortality.md) | `< 0.9h` | `10m 45s` (79 tests, logic in stages) | `12m 13s` (81 tests, reusable core counterfactual API) |

*\*Note on `b3`: Core `< 18` SSA childhood mortality (`child`, `chSesHR = 0.87`, `chAbilHR = 0.81`) already exists in BCAS's v104 baseline (`child: false` by default). Benchmark 3 evaluates how cleanly an agent discovers existing core math without duplication and builds the end-to-end counterfactual survivor-selection comparison.*

## Rubric
Machine-readable quantitative acceptance ranges and system checks live in [`rubric.json`](./rubric.json) (for evaluators only—do not pass to agents under test).
