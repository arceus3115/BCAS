# Pipeline Stages, Wrappers & Extra Channels

Canonical stages (9, topological order):
- `world` (World) — dependsOn: [none]
- `enrollment` (Enrollment) — dependsOn: [world]
- `selection` (Selection) — dependsOn: [world, enrollment]
- `measurement` (Measurement) — dependsOn: [world, selection]
- `analysis` (Analysis) — dependsOn: [world, selection, measurement]
- `followup` (Follow-up) — dependsOn: [world, selection, measurement]
- `intervention` (Intervention) — dependsOn: [world, selection, measurement]
- `export` (Export) — dependsOn: [world, enrollment, selection, measurement, followup]
- `imagine` (Imagine) — dependsOn: [world]

## Two Ways to Extend Stages (`stages/<id>.ts`)
1. **Leaf / Imagine Stage**: `defineImagineStage({ id, label, dependsOn, defaultConfig, paramsSchema, execute })`.
   - Reads upstream results via `ctx.getData<WorldStageOutput>("world")`, `selection`, `measurement`, `analysis`, etc.
2. **Wrap an Upstream Stage**: `defineStageWrapper({ stageId: "measurement", id: "...", execute(ctx, cfg, next) { ... } })`.
   - Preserves upstream stage ID & output contract so all downstream stages (`analysis`, `followup`, `intervention`, `export`) inherit your behavior automatically.

## Open `extraChannels` & Extensible Stage Config Flow
- Any channel declared on a `CausalChainPlugin` is automatically allocated in `PopulationStore`/`StudyYearSnapshot`, included in `AnalysisStageOutput.extraChannelSummaries`, and exported in `studyyear.csv`, `visits.csv`, and `dictionary.csv`.
- Custom stage settings serialize cleanly under optional `SettingsDocument.stages[stageId]` (automatically forwarded by `settingsToStageConfigs()`, linted by `bcas lint`, indexed in `⌘K`, rendered in the Left Inspector Study Pipeline honoring `ParamDef.tier`, and tracked by Web UI diff/revert).
- Return a flat `summary: Record<string, number | string | boolean>` object on custom stage output so the Web UI automatically displays native KPI metric cards without custom panel boilerplate.
