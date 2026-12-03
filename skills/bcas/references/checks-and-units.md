# Empirical Reality Checks & Canonical Units

Core Reality Checks (12):
- `ab5059`: Amyloid+ & CU (Ages 50–59) | target `0.5% to 5.0%` | ref 2.7 (%) — Roberts et al. (2018), MCSA
- `ab8089`: Amyloid+ & CU (Ages 80–89) | target `33.0% to 50.0%` | ref 41.3 (%) — Roberts et al. (2018), MCSA
- `dem6569`: Dementia Prevalence (Ages 65–69) | target `1.0% to 4.0%` | ref 3 (%) **[Known Puzzle]** — Manly et al. (2022), HRS / HCAP
- `dem90p`: Dementia Prevalence (Ages 90+) | target `28.0% to 43.0%` | ref 35 (%) — Manly et al. (2022), HRS / HCAP
- `inc9094`: New Dementia Incidence (Ages 90–94) | target `9.0% to 17.0%/yr` | ref 11.9 (%/yr) — Corrada et al. (2010), The 90+ Study
- `childCog`: Childhood Ability -> Late-Life Cog (r) | target `0.55 to 0.75` | ref 0.66 (r) — Gow et al. (2011), LBC1921
- `hip3545`: Hippocampal Volume Loss (Ages 35–45) | target `0.20% to 0.60%/yr` | ref 0.38 (%/yr) — Fraser et al. (2015), Meta-analysis
- `hip7079`: Hippocampal Volume Loss (Ages 70–79) | target `0.80% to 1.50%/yr` | ref 1.12 (%/yr) — Fraser et al. (2015), Meta-analysis
- `med23`: Median Age at Death (Reaching 40) | target `80.0 to 86.0 yrs` | ref 83 (yrs) — SSA (2026), 2023 Period Table
- `maint15`: Memory Maintainers over 15 Years | target `15.0% to 21.0%` | ref 18 (%) — Josefsson et al. (2012), Betula
- `hmE4p`: Delta Hippocampus vs Delta Memory (APOE e4+) | target `0.06 to 0.35` | ref 0.21 (r) — Gorbach et al. (2020), Lifebrain
- `hmE4n`: Delta Hippocampus vs Delta Memory (APOE e4-) | target `-0.02 to 0.16` | ref 0.07 (r) — Gorbach et al. (2020), Lifebrain

## Authoring a Custom Check (`checks/<id>.ts`)
Use `defineRealityCheck({ id, label, cohort, target, min, max, reference, unit, source, basis, evaluate })`.
Always evaluate `bcas check` across ALL checks together (core + lab) and inspect cross-check trade-offs via `bcas check --sensitivity <checkId>`.

## Canonical Internal Scales
- Ages simulated: `18..110` (adult life-course chains start at 40, amyloid at 50).
- Amyloid PET: Centiloid (CL); positivity `>= 20 CL`; load `= max(0, (CL - 12) / 88)`.
- Tau PET: temporal ROI SUVR; positivity `>= 1.3 SUVR`.
- Cognition (`mem`, `sem`, `spd`, `exe`, `mot`): SD units anchored to dementia-free ages 50–65.
- Clinical scales: `mmse` integer `[0..30]`, `cdrSb` half-point steps `[0..18]` (`0` CU, `0.5..2.5` MCI, `>= 3.0` Dementia).
