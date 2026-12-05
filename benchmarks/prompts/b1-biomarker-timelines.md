You are working in a freshly downloaded copy of the BCAS (Brain & Cognitive Aging Simulator) repository (already installed with `npm install`). Start by orienting yourself using the repository's documentation (`README.md`, `AGENTS.md`, `skills/bcas/SKILL.md`, etc.) as a new user would.

Feature Request — New Stage: "Biomarker timelines"

User prompt:
"The new stage, called Biomarker timelines: take 30 participants in the current sample who became amyloid positive, line up their lives on the age they did, and draw amyloid PET, tau PET, hippocampal volume, episodic memory and CDR-SB over the 20 years before and after, with the average course of each."

Functional requirements:
1. Add a new stage called "Biomarker timelines" to the simulator pipeline and web application, inserted before the "Imagine" slot (so "Imagine" remains the final slot).
2. In this stage, select participants in the current sample who became amyloid positive (Centiloids >= 20), sample 30 participants deterministically, and align/normalize each participant's life trajectory so their amyloid positivity conversion age is t = 0.
3. Compute and plot 5 multi-panel trajectories from t = -20 to t = +20 years relative to amyloid positivity onset:
   - Amyloid PET (Centiloids)
   - Tau PET (SUVR)
   - Hippocampal volume
   - Episodic memory (SD)
   - CDR-SB
4. Render both individual participant trajectories and a bold population/sample mean curve across t = -20 to t = +20 wherever N >= 5 participants contribute data at that relative time point.
5. Preserve existing UI themes, responsive viewports, settings serialization/deserialization, and all existing stages/reality checks. Ensure "Imagine" remains the final slot.
6. Add thorough unit tests and verify everything passes (`npm run check` and `npm run build:web`). Also run a verification check on the default simulation to report the emergent mean values at key timepoints (t = 0, tau 1.30 SUVR crossing time, t = +20 for amyloid/hippocampus/episodic memory, and CDR-SB climb onset).

Do NOT run `git commit` — leave your verified changes in the working tree. When finished, return a concise report covering:
- Files added/modified
- Verification results (tests, typecheck, lint, web build, and emergent quantitative summary)
- Any friction points or gaps you noticed in the BCAS developer/agent tooling while building this feature.
