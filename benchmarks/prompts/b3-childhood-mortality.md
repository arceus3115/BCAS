You are working in a freshly downloaded copy of the BCAS (Brain & Cognitive Aging Simulator) repository (already installed with `npm install`). Start by orienting yourself using the repository's documentation (`README.md`, `AGENTS.md`, `skills/bcas/SKILL.md`, etc.) as a new user would.

Feature Request — Selection Filter: Childhood Mortality Worlds

User prompt:
"Link infant and child mortality curves to family SES and childhood ability, filtering out individuals who die before age 18."

Functional requirements:
1. Ensure historical SSA/Census infant and child mortality curves (deaths before age 18) are linked to family SES (HR = 0.87 per SD) and childhood ability (HR = 0.81 per SD), deterministically filtering out individuals who die before age 18 while keeping all unrelated PRNG draws isolated across the exact same 120,000 simulated lives.
2. Provide a clean, reusable counterfactual survivor-selection comparison (in the simulator pipeline/CLI/web as appropriate, without duplicating existing core simulation math if any part already exists) that compares the identical population with childhood mortality off vs. on and quantifies:
   - What share of adults aged 80–90 (alive in the no-childhood-mortality world) would have died in childhood under historical rates.
   - Late-life dementia prevalence among those counterfactual childhood decedents vs. childhood survivors (and the excess dementia risk attributable to early-life selective survival).
3. Keep default settings and existing empirical reality checks intact (do not break baseline tests), add thorough unit tests, and verify everything passes (`npm run check` and `npm run build:web`).
4. Run a full `N = 120,000` counterfactual verification check reporting the exact numbers for adults aged 80–90 (percentage who would have died in childhood, dementia prevalence in childhood decedents vs. survivors, excess risk, and reality check scorecard impact when childhood mortality is enabled).

Do NOT run `git commit` — leave your verified changes in the working tree. When finished, return a concise report covering:
- What already existed in the repo vs. what you added/modified
- Verification results (tests, typecheck, lint, web build, and emergent quantitative summary)
- Any friction points or gaps you noticed in the BCAS developer/agent tooling while building this feature.
