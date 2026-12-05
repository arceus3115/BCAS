You are working in a freshly downloaded copy of the BCAS (Brain & Cognitive Aging Simulator) repository (already installed with `npm install`). Start by orienting yourself using the repository's documentation (`README.md`, `AGENTS.md`, `skills/bcas/SKILL.md`, etc.) as a new user would.

Feature Request — Causal Mutation: Smoking Linked to Vascular Risk

User prompt:
"Link the curve of smoking prevalence among the simulator's cohort effects to vascular risk, so that people whose early adulthood fell in years of heavier smoking carry more vascular risk."

Functional requirements:
1. Compute each individual's early-adulthood smoking exposure as the mean of the historical smoking cohort curve during their ages 18–40 (expressed on a 0–1 proportion scale from the cohort curve's percentage values).
2. Multiply the individual's vascular risk onset hazard by `2^(exposure)` (with a clean toggle/parameter control as appropriate to the simulator's schema and settings, enabled by default so the link is active in the simulator).
3. Update the causal chain definitions, live equations/documentation, settings controls/serialization, and web UI (including the causal chain view/inspector) to reflect this smoking → vascular risk link.
4. Log this change in the Insights ledger under the title `"Smoking raises vascular risk"`.
5. Keep deterministic reproducibility intact and verify ALL empirical reality checks together without fudging unrelated parameters.
6. Add thorough unit tests and verify everything passes (`npm run check` and `npm run build:web`). Also run a verification check on the full `N = 120,000` simulation comparing baseline (without smoking link) vs active smoking link, reporting:
   - Overall population vascular risk prevalence by age 60 (baseline vs with smoking link)
   - Cohort divergence in age-60 vascular risk (1920s birth cohorts vs 2000s birth cohorts)
   - Full reality check scorecard comparison (including age 90+ dementia prevalence)

Do NOT run `git commit` — leave your verified changes in the working tree. When finished, return a concise report covering:
- Files added/modified
- Verification results (tests, typecheck, lint, web build, and emergent quantitative summary)
- Any friction points or gaps you noticed in the BCAS developer/agent tooling while building this feature.
