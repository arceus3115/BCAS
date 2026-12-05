---
name: bcas
description: Build, verify, and mockup brain & cognitive aging hypotheses on BCAS using low-token schema inspection, deterministic plugins, and empirical reality checks.
---

# BCAS Science Mockup Skill

You are extending **BCAS** — a deterministic microsimulation toolkit for brain and cognitive aging research.

## Mandatory Low-Token Workflow (5-Stage Cycle)
1. **SPEC**: Before writing code for a new feature, create a brief via `bcas spec <slug> --type <chain|stage|check> --hypothesis "..."` (or read the user's spec).
2. **INSPECT CONTRACTS (Do NOT read large core source files)**:
   - `bcas inspect chains` / `bcas inspect stages` / `bcas inspect checks`
   - `bcas inspect params <group>` (groups: `pop, edu, gen, aging, dem, cv, sleep, engage, ad, adx, term, late, res, start, resil, surv, child, exc, stroke, lewy, ftld`)
   - `bcas inspect units` & `bcas inspect impact <id>`
3. **SCAFFOLD**: Generate typed boilerplate instead of writing plumbing by hand:
   - `bcas scaffold chain <id>` (biological hooks in `chains/`)
   - `bcas scaffold stage <id> [--wrap <stageId>]` (analyses/wrappers in `stages/`)
   - `bcas scaffold check <id>` (empirical checks in `checks/`)
4. **VERIFY (Two-Speed Gate)**:
   - Iterate fast: `bcas check --fast` (`N=10,000`, <1s, checks Snapshot-Replay Parity).
   - **Tail-Noise Rule**: Treat `N=10,000` as draft/directionality only (watch `Low-denominator tail-noise warning`). Never save a verified run on `--fast` without `--draft`.
   - Final verification: `bcas check --save <slug> --hypothesis "..."` (`N=120,000`) + `bcas mockup <slug> [--strata cohorts|age_bands] [--open]` (or compare two hypotheses with `bcas mockup --compare <runA> <runB>`).
   - Quick 1-command hypothesis card: `bcas experiment "<hypothesis>" --set <key=val> [--sweep ...] [--full] [--open]`.
   - Live interactive browser preview for custom lab plugins: `bcas start [dir]` or `bcas dev --workspace <dir> --open`.
5. **RECORD PUZZLES HONESTLY**:
   - If a new mechanism or check conflicts with existing checks, **do NOT fudge parameters** to force passes.
   - Run `bcas check --sensitivity <checkId>` or `--sweep <param=min:max>` and record the conflict with `bcas promote-insight <slug> --title "..." --puzzle`.
6. **PATCH VERSIONS, STABLE ROLLBACK & LAB EXTENSIONS**:
   - Cut a sequential patch after a verified run: `bcas patch create --from-run <slug> --title "..." [--use]` and promote to stable via `bcas patch promote <id> --verify`.
   - Revert to a stable version anytime: `bcas patch revert [v104|v105] [--detach-labs]` (or `bcas patch status` / `list` / `diff <A> <B>`).
   - Attach, detach, or remove a scientist's lab version as a patch extension: `bcas patch attach <labDir|labId>`, `bcas patch detach <labId>`, `bcas patch remove <labId> [--purge-files]`.

## Non-Negotiable Scientific Rules
- **True vs Measured Separation**: `World` hooks compute error-free latent trajectories (`true`). Test reliability, validity, practice gains, discretization (MMSE 0–30, CDR-SB 0.5 steps), and dropout live strictly downstream.
- **Grounding Required**: Every custom parameter, `extraChannel`, and reality check must declare `basis: "empirical" | "assumption" | "exploratory"`, `unit`, and `citation` (when empirical).
- **PRNG Isolation**: Always draw plugin randomness via `ctx.streamId("var")` / `state.streamId("var")` (`streamIdFor`) so unrelated counterfactual draws stay bit-identical.

## Reference Guides (Read Only When Authoring That Extension Type)
- Biological hooks & causal DAG: `references/chains-and-hooks.md`
- Pipeline stages, `wrapStage`, & `extraChannels`: `references/stages-and-channels.md`
- Empirical checks & canonical units: `references/checks-and-units.md`
