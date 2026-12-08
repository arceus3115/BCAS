# Causal Chains & Runtime Hook Contract

Registered built-in chains (12, topological order):
- `aging` (Aging & personal cognitive drift) — dependsOn: [none], params: 34
- `falling_resilience` (Resistance, resilience & falling resilience) — dependsOn: [none], params: 6
- `ad_cascade_basic` (AD cascade (basic)) — dependsOn: [aging, falling_resilience], params: 47
- `ad_cascade_expanded` (AD cascade (expanded)) — dependsOn: [aging, falling_resilience], params: 51
- `late` (LATE (TDP-43)) — dependsOn: [falling_resilience], params: 10
- `cardiovascular` (Cardiovascular & WMH) — dependsOn: [aging, falling_resilience], params: 20
- `stroke` (Clinical stroke) — dependsOn: [cardiovascular, falling_resilience], params: 11
- `lewy_body` (Lewy body (α-synuclein)) — dependsOn: [falling_resilience], params: 10
- `early_non_ad` (FTLD & early-onset non-AD) — dependsOn: [falling_resilience], params: 10
- `sleep` (Sleep disruption) — dependsOn: [aging, cardiovascular], params: 10
- `engagement` (Cognitive & social engagement) — dependsOn: [aging, cardiovascular], params: 12
- `terminal_decline` (Terminal decline) — dependsOn: [cardiovascular], params: 5

## Authoring a Custom Chain (`chains/<id>.ts`)
Use `defineCausalChain` from `@bcas/core`:
- `paramsSchema`: array of `ParamDef` with mandatory `basis` (`"empirical" | "assumption" | "exploratory"`), `citation` (when `empirical`), and `tier` (`"essential"` for the `enabled` toggle + 1–4 primary hypothesis levers; `"calibration"` for deep kinetics/thresholds). Always include a boolean `enabled` toggle so the chain integrates seamlessly as a native pill inside the Web UI **Causal Chains & Determinants** card (contributing to `X / N chains ON`, `⌘K` search, and `world.ext` diff/revert — never a detached card).
- `extraChannels`: optional `ExtraChannelSpec[]` (`tier: "baseline" | "annual"`, `unit`, `basis`).
- `hooks.modifyOnsetHazards(ctx, mults)`: optional pre-onset hook running once per life before pathway onset sampling. Multiply `mults.amyloidHrMult`, `mults.lateHrMult`, `mults.cvRiskHrMult`, or `mults.wmhHrMult` using `ctx` traits (`birthYear`, `female`, `ses`, `config.cohort`, etc.) and `ctx.streamId("var")`.
- `hooks.initPerson(ctx)`: runs once per life `0..N-1` after baseline initialization. Write baseline channels to `ctx.store.extraChannels[id][ctx.personId]`. Use `ctx.streamId("var")` for PRNG draws.
- `hooks.stepYear(state, delta)`: runs at adult ages `40..maxAge` inside BOTH `runWorld()` and `evaluateLife()`/`replayCohortSlots()`. Add to `delta.dMem`, `delta.dSpd`, `delta.dExe`, `delta.dMot`, `delta.dSem`, `delta.dHippPct`, `delta.dCtxPct`, `delta.dWbPct`, `delta.dWmhMl`, `delta.dAmyloidCl`, `delta.dTauSuvr`, `delta.mortalityHrMult`, or call `delta.setExtraChannel(id, val)`.

## Snapshot-Replay Parity Invariant
Never hold hidden mutable closures between years inside `stepYear` unless strictly derived from `state` and `extraChannels`—`bcas check` enforces bit-identical `runWorld()` snapshot vs. `evaluateLife()` replay.

## Running Worlds & Paired Counterfactuals
- Preferred signature: `runWorld(config, { chainRegistry, cohort, mortality })` (legacy positional form remains supported).
- Paired same-life counterfactuals across subgroups & strata (`cohorts | sex | apoe | age_bands`): `compareWorlds(baseWorldOrConfig, candWorldOrConfig, { subgroup, strataPreset, chainRegistry })` (or CLI `bcas compare-worlds` / MCP `compare_worlds`).
