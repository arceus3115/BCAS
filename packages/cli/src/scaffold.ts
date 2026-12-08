/**
 * Strictly typed plugin code generators (`bcas scaffold chain|stage|check <id>`)
 * producing lint-clean TypeScript modules + unit tests with scientific grounding fields.
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { CliConfigError } from "./config.ts";
import type { LoadedWorkspace } from "./workspace.ts";

export type ScaffoldKind = "chain" | "stage" | "check";

export interface ScaffoldOptions {
  readonly kind: string;
  readonly id: string;
  readonly dir?: string | undefined;
  readonly wrapStageId?: string | undefined;
  readonly force?: boolean | undefined;
}

export interface ScaffoldResult {
  readonly ok: boolean;
  readonly kind: ScaffoldKind;
  readonly id: string;
  readonly filePath: string;
  readonly testPath: string;
}

function capitalize(text: string): string {
  return text.length === 0 ? "" : text.charAt(0).toUpperCase() + text.slice(1);
}

function toCamelCase(slug: string): string {
  return slug
    .split(/[^a-zA-Z0-9]+/)
    .filter((s) => s.length > 0)
    .map((part, idx) => (idx === 0 ? part.toLowerCase() : capitalize(part.toLowerCase())))
    .join("");
}

function toTitleLabel(slug: string): string {
  return slug
    .split(/[^a-zA-Z0-9]+/)
    .filter((s) => s.length > 0)
    .map((part) => capitalize(part.toLowerCase()))
    .join(" ");
}

export function normalizePluginId(raw: string): string {
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!clean || !/^[a-z]/.test(clean)) {
    throw new CliConfigError(
      `Invalid plugin id "${raw}". Must start with a letter and contain [a-z0-9_-].`,
      2,
    );
  }
  return clean;
}

function generateChainFiles(
  id: string,
  camel: string,
  title: string,
): { readonly code: string; readonly testCode: string } {
  const code = `import {
  type CausalChainPlugin,
  defineCausalChain,
  normal01,
  type WorldParams,
} from "@bcas/core";

/**
 * Custom causal chain: ${title}
 * Replace exploratory defaults with empirical values & citations before promoting a verified mockup.
 *
 * UI Integration Contract:
 * - The boolean \`enabled\` param places this chain as a native pill inside the Web UI
 *   "Causal Chains & Determinants" card and counts toward "X / N chains ON".
 * - Tag high-leverage hypothesis controls \`tier: "essential"\` (shown inline when ON) and
 *   deep kinetics/thresholds \`tier: "calibration"\` (shown in "All (412)" and via search/⌘K).
 */
export const ${camel}Chain: CausalChainPlugin<WorldParams> = defineCausalChain({
  id: "${id}",
  label: "${title}",
  dependsOn: ["aging"],
  paramsSchema: [
    {
      key: "enabled",
      label: "Enable ${title}",
      type: "boolean",
      group: "${id}",
      tier: "essential",
      default: true,
      basis: "assumption",
      description: "Enable or disable ${title} causal effects.",
    },
    {
      key: "memEffectPerYr",
      label: "Annual episodic memory shift",
      type: "number",
      group: "${id}",
      tier: "essential",
      default: -0.005,
      min: -0.2,
      max: 0.2,
      step: 0.001,
      unit: "SD/yr",
      basis: "exploratory",
      description: "Annual episodic memory slope shift for exposed adults aged >= 50.",
    },
    // Add deep kinetics/threshold knobs with \`tier: "calibration"\` so the Essential cockpit stays scannable.
  ],
  extraChannels: [
    {
      id: "${camel}_exposure",
      label: "${title} Exposure",
      unit: "z",
      tier: "baseline",
      basis: "exploratory",
      description: "Baseline standardized exposure trait for ${title}.",
    },
  ],
  hooks: {
    // Optional pre-onset hook: scale built-in pathway onset hazards before sampling:
    // modifyOnsetHazards(ctx, mults) {
    //   if (ctx.extParams.enabled === false) return;
    //   mults.cvRiskHrMult *= 1.0; // also supports amyloidHrMult, lateHrMult, wmhHrMult
    // },
    initPerson(ctx) {
      const z = normal01(ctx.seed, ctx.streamId("exposure"), ctx.personId, 0);
      const buf = ctx.store.extraChannels.${camel}_exposure;
      if (buf) buf[ctx.personId] = z;
    },
    stepYear(state, delta) {
      if (state.extParams.enabled === false) return;
      const exp = state.getExtraChannel("${camel}_exposure");
      const rate = Number(state.extParams.memEffectPerYr ?? -0.005);
      if (state.age >= 50 && Number.isFinite(exp) && exp > 0) {
        delta.dMem = rate * exp;
      }
    },
  },
  describeEquations(_params, activeWorld) {
    const ext = activeWorld.ext?.${id};
    const rate = ext?.memEffectPerYr ?? -0.005;
    return [
      "Baseline trait: ${camel}_exposure ~ N(0, 1) (keyed PRNG stream).",
      \`Annual effect (age >= 50, exposure > 0): dMem/yr = \${rate} * exposure.\`,
    ];
  },
});

export default ${camel}Chain;
`;

  const testCode = `import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createDefaultChainRegistry,
  createDefaultWorldConfig,
  evaluateLife,
  runWorld,
} from "@bcas/core";
import { ${camel}Chain } from "./${id}.ts";

describe("chain:${id}", () => {
  it("runs cleanly and preserves Snapshot-Replay Parity", () => {
    const registry = createDefaultChainRegistry().register(${camel}Chain);
    const config = createDefaultWorldConfig();
    config.p.N = 500;
    const world = runWorld(config, config.cohort, config.mortality, { chainRegistry: registry });

    for (let i = 0; i < world.count; i++) {
      if (world.snapshot.aliveAtStudyYear[i] !== 1) continue;
      const age = world.snapshot.ageAtStudyYear[i] ?? 40;
      const traj = evaluateLife(world, i, [age]);
      assert.equal(traj.episodic[0], world.snapshot.episodic[i]);
      assert.equal(
        traj.extraChannels.${camel}_exposure?.[0],
        world.snapshot.extraChannels.${camel}_exposure?.[i],
      );
      break;
    }
  });
});
`;

  return { code, testCode };
}

function generateStageFiles(
  id: string,
  camel: string,
  title: string,
  wrapStageId?: string,
): { readonly code: string; readonly testCode: string } {
  if (wrapStageId) {
    const code = `import type { StageContext } from "@bcas/stages";

/**
 * Stage wrapper modifying "${wrapStageId}" while preserving downstream contract.
 */
export const ${camel}Wrapper = {
  kind: "stage-wrapper" as const,
  stageId: "${wrapStageId}",
  id: "${id}",
  label: "${title}",
  execute<TConfig, TOutput>(
    ctx: StageContext,
    config: TConfig,
    next: (nextCtx: StageContext, nextConfig: TConfig) => TOutput,
  ): TOutput {
    return next(ctx, config);
  },
};

export default ${camel}Wrapper;
`;
    const testCode = `import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createDefaultStageConfigs, createDefaultStageRegistry, runPipeline } from "@bcas/stages";
import { createDefaultWorldConfig } from "@bcas/core";
import { ${camel}Wrapper } from "./${id}.ts";

describe("stage-wrapper:${id}", () => {
  it("wraps ${wrapStageId} cleanly inside the stage pipeline", () => {
    const registry = createDefaultStageRegistry().wrapStage("${wrapStageId}", ${camel}Wrapper);
    const configs = createDefaultStageConfigs();
    const wc = createDefaultWorldConfig();
    wc.p.N = 500;
    configs.world = wc;
    const res = runPipeline(registry, configs, ["${wrapStageId}"]);
    assert.ok(res.order.includes("${wrapStageId}"));
  });
});
`;
    return { code, testCode };
  }

  const pascal = capitalize(camel);
  const code = `import type { WorldStageOutput } from "@bcas/stages";
import { defineImagineStage } from "@bcas/stages";

export interface ${pascal}Config {
  readonly enabled: boolean;
}

export interface ${pascal}Output {
  readonly livingCount: number;
  readonly summary: Record<string, number | string | boolean>;
}

/**
 * Custom study stage: ${title}
 *
 * UI Integration Contract:
 * - \`paramsSchema\` auto-renders in the Left Inspector Study Pipeline (tag core levers
 *   \`tier: "essential"\` and deep knobs \`tier: "calibration"\`) and indexes into ⌘K search.
 * - Return a flat \`summary\` record of key metrics so the Web UI renders native KPI cards.
 */
export const ${camel}Stage = defineImagineStage<
  ${pascal}Config,
  ${pascal}Output
>({
  id: "${id}",
  label: "${title}",
  dependsOn: ["world"],
  defaultConfig: { enabled: true },
  paramsSchema: [
    {
      key: "enabled",
      label: "Enable ${title}",
      type: "boolean",
      group: "${id}",
      tier: "essential",
      default: true,
      basis: "exploratory",
      description: "Toggle execution of custom stage ${id}.",
    },
  ],
  execute(ctx, config) {
    const { world } = ctx.getData<WorldStageOutput>("world");
    let livingCount = 0;
    if (config.enabled) {
      for (let i = 0; i < world.count; i++) {
        if (world.snapshot.aliveAtStudyYear[i] === 1) livingCount++;
      }
    }
    return {
      livingCount,
      summary: { enabled: config.enabled, livingCount },
    };
  },
});

export default ${camel}Stage;
`;

  const testCode = `import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createDefaultWorldConfig } from "@bcas/core";
import { createDefaultStageConfigs, createDefaultStageRegistry, runPipeline } from "@bcas/stages";
import { ${camel}Stage } from "./${id}.ts";

describe("stage:${id}", () => {
  it("executes inside StageRegistry", () => {
    const registry = createDefaultStageRegistry().register(${camel}Stage);
    const configs = createDefaultStageConfigs();
    const wc = createDefaultWorldConfig();
    wc.p.N = 500;
    configs.world = wc;
    const res = runPipeline(registry, configs, ["${id}"]);
    const out = res.getData<{ livingCount: number }>("${id}");
    assert.ok(out.livingCount > 0);
  });
});
`;

  return { code, testCode };
}

function generateCheckFiles(
  id: string,
  camel: string,
  title: string,
): { readonly code: string; readonly testCode: string } {
  const code = `import { defineRealityCheck, type RealityCheckPlugin } from "@bcas/core";

/**
 * Custom Empirical Sanity Check: ${title}
 */
export const ${camel}Check: RealityCheckPlugin = defineRealityCheck({
  id: "${id}",
  label: "${title}",
  cohort: "Living adults aged >= 65 at study year",
  target: "5.0% to 25.0%",
  min: 5.0,
  max: 25.0,
  reference: 12.0,
  unit: "%",
  source: "Custom Lab Anchor (update citation)",
  basis: "assumption",
  evaluate(world) {
    const snap = world.snapshot;
    let num = 0;
    let den = 0;
    for (let i = 0; i < world.count; i++) {
      if (snap.aliveAtStudyYear[i] !== 1) continue;
      const age = snap.ageAtStudyYear[i] ?? -1;
      if (age < 65) continue;
      den++;
      if (snap.dementiaFlag[i] === 1) num++;
    }
    return {
      value: den > 0 ? (100 * num) / den : null,
      sampleSize: den,
    };
  },
});

export default ${camel}Check;
`;

  const testCode = `import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createDefaultRealityCheckRegistry,
  createDefaultWorldConfig,
  evaluateRealityChecks,
  runWorld,
} from "@bcas/core";
import { ${camel}Check } from "./${id}.ts";

describe("check:${id}", () => {
  it("evaluates against simulated WorldState", () => {
    const config = createDefaultWorldConfig();
    config.p.N = 1_000;
    const world = runWorld(config);
    const reg = createDefaultRealityCheckRegistry().register(${camel}Check);
    const scorecard = evaluateRealityChecks(world, { registry: reg });
    assert.ok(scorecard.byId.${id});
  });
});
`;

  return { code, testCode };
}

export function runScaffold(workspace: LoadedWorkspace, options: ScaffoldOptions): ScaffoldResult {
  const kindRaw = options.kind.trim().toLowerCase();
  if (kindRaw !== "chain" && kindRaw !== "stage" && kindRaw !== "check") {
    throw new CliConfigError(
      `Invalid scaffold kind "${options.kind}". Expected "chain", "stage", or "check".`,
      2,
    );
  }
  const kind = kindRaw as ScaffoldKind;
  const id = normalizePluginId(options.id);
  const camel = toCamelCase(id);
  const title = toTitleLabel(id);

  const baseDir = options.dir ? resolve(options.dir) : (workspace.rootDir ?? process.cwd());
  const relDir =
    kind === "chain"
      ? workspace.config.pluginDirs.chains
      : kind === "stage"
        ? workspace.config.pluginDirs.stages
        : workspace.config.pluginDirs.checks;
  const outDir = resolve(baseDir, relDir);
  mkdirSync(outDir, { recursive: true });

  const filePath = join(outDir, `${id}.ts`);
  const testPath = join(outDir, `${id}.test.ts`);

  if (!options.force && (existsSync(filePath) || existsSync(testPath))) {
    throw new CliConfigError(
      `Scaffold target already exists (${filePath}). Pass --force to overwrite.`,
      1,
    );
  }

  const generated =
    kind === "chain"
      ? generateChainFiles(id, camel, title)
      : kind === "stage"
        ? generateStageFiles(id, camel, title, options.wrapStageId)
        : generateCheckFiles(id, camel, title);

  writeFileSync(filePath, generated.code, "utf8");
  writeFileSync(testPath, generated.testCode, "utf8");

  return {
    ok: true,
    kind,
    id,
    filePath,
    testPath,
  };
}

export function formatScaffoldText(res: ScaffoldResult): string {
  return `${[
    `Scaffolded ${res.kind} "${res.id}":`,
    `  Plugin : ${res.filePath}`,
    `  Test   : ${res.testPath}`,
    "Next: edit the plugin logic, then run 'bcas check --fast'.",
  ].join("\n")}\n`;
}
