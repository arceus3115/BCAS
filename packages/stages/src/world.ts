/**
 * Stage 1: World — Executes `runWorld(worldConfig)`, evaluates all 12 empirical
 * Reality Checks (`evaluateRealityChecks`), and generates live parameter-derived
 * equation documentation (`describeWorldEquations`).
 */

import {
  A_POS_CL,
  type ChainRegistry,
  createDefaultWorldConfig,
  DEFAULT_MORTALITY_TABLE,
  describeWorldEquations,
  evaluateRealityChecks,
  type RealityCheckRegistry,
  type RealityCheckScorecard,
  runWorld,
  T_POS_SUVR,
  type ValidationIssue,
  validateWorldConfig,
  WORLD_PARAM_DEFS,
  type WorldConfig,
  type WorldEquationsSummary,
  type WorldParams,
  type WorldState,
} from "@bcas/core";
import type { StageContext, StagePlugin } from "./registry.ts";

export interface WorldStageOptions {
  readonly chainRegistry?: ChainRegistry<WorldParams> | undefined;
  readonly realityCheckRegistry?: RealityCheckRegistry | undefined;
}

export interface WorldStageOutput {
  readonly world: WorldState;
  readonly realityChecks: RealityCheckScorecard;
  readonly equations: WorldEquationsSummary;
  readonly summary: Record<string, number | string | boolean>;
}

function summarizeWorldState(
  world: WorldState,
  scorecard: RealityCheckScorecard,
): Record<string, number | string | boolean> {
  const snap = world.snapshot;
  let livingCount = 0;
  let dementiaCount = 0;
  let amyPosCount = 0;
  let tauPosCount = 0;

  for (let i = 0; i < world.count; i++) {
    if (snap.aliveAtStudyYear[i] !== 1) continue;
    livingCount++;
    if (snap.dementiaFlag[i] === 1) dementiaCount++;
    if ((snap.amyloidCl[i] ?? Number.NEGATIVE_INFINITY) >= A_POS_CL) amyPosCount++;
    if ((snap.tauSuvr[i] ?? 0) >= T_POS_SUVR) tauPosCount++;
  }

  return {
    seed: world.seed,
    count: world.count,
    studyYear: world.studyYear,
    livingCount,
    dementiaCount,
    dementiaPrevalencePct: livingCount > 0 ? (100 * dementiaCount) / livingCount : 0,
    amyloidPositivePct: livingCount > 0 ? (100 * amyPosCount) / livingCount : 0,
    tauPositivePct: livingCount > 0 ? (100 * tauPosCount) / livingCount : 0,
    realityChecksPassing: scorecard.passCount,
    realityChecksTotal: scorecard.totalCount,
  };
}

/**
 * Create a `world` stage plugin bound to optional custom `ChainRegistry` and
 * `RealityCheckRegistry` instances.
 */
export function createWorldStage(
  options?: WorldStageOptions,
): StagePlugin<WorldConfig, WorldStageOutput> {
  const chainRegistry = options?.chainRegistry;
  const realityCheckRegistry = options?.realityCheckRegistry;
  return {
    id: "world",
    label: "World",
    dependsOn: [],
    defaultConfig: createDefaultWorldConfig(),
    paramsSchema: WORLD_PARAM_DEFS,
    validateConfig(config: unknown): ValidationIssue[] {
      return validateWorldConfig(config, chainRegistry).issues;
    },
    execute(_ctx: StageContext, config: WorldConfig): WorldStageOutput {
      const world = runWorld(
        config,
        config.cohort,
        config.mortality ?? DEFAULT_MORTALITY_TABLE,
        chainRegistry ? { chainRegistry } : undefined,
      );
      const realityChecks = evaluateRealityChecks(
        world,
        realityCheckRegistry ? { registry: realityCheckRegistry } : undefined,
      );
      const equations = describeWorldEquations(config, chainRegistry);
      return {
        world,
        realityChecks,
        equations,
        summary: summarizeWorldState(world, realityChecks),
      };
    },
  };
}

export const worldStage: StagePlugin<WorldConfig, WorldStageOutput> = createWorldStage();
