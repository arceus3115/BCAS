import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createDefaultChainRegistry,
  createDefaultWorldConfig,
  defineCausalChain,
} from "@bcas/core";
import {
  type AnalysisStageOutput,
  createDefaultStageConfigs,
  createDefaultStageRegistry,
  defineImagineStage,
  type ExportStageOutput,
  type MeasurementStageOutput,
  registerImagineStage,
  runPipeline,
  StageCycleError,
  StageDependencyError,
  type StagePlugin,
  StageRegistry,
  StageValidationError,
} from "./index.ts";

function makeStubStage(
  id: string,
  dependsOn: readonly string[],
): StagePlugin<{ v: number }, number> {
  return {
    id,
    label: id,
    dependsOn,
    defaultConfig: { v: 1 },
    paramsSchema: [],
    validateConfig(cfg: unknown) {
      if (
        typeof cfg !== "object" ||
        cfg === null ||
        typeof (cfg as { v?: unknown }).v !== "number"
      ) {
        return [
          { path: "v", code: "INVALID_TYPE", message: "v must be number", severity: "error" },
        ];
      }
      return [];
    },
    execute(_ctx, config) {
      return config.v;
    },
  };
}

describe("@bcas/stages declarative StagePlugin registry & pipeline scheduler", () => {
  it("registers all canonical stages in valid topological order and supports targeted execution", () => {
    const registry = createDefaultStageRegistry();
    const allIds = registry.list().map((s) => s.id);
    for (const required of [
      "world",
      "enrollment",
      "selection",
      "measurement",
      "analysis",
      "followup",
      "intervention",
      "export",
      "imagine",
    ]) {
      assert.ok(allIds.includes(required), `Missing canonical stage "${required}"`);
    }
    assert.equal(allIds[0], "world");
    assert.equal(allIds[allIds.length - 1], "imagine");

    assert.equal(registry.detectCycles().length, 0);

    const fullOrder = registry.topologicalOrder().map((s) => s.id);
    assert.ok(fullOrder.indexOf("world") < fullOrder.indexOf("enrollment"));
    assert.ok(fullOrder.indexOf("enrollment") < fullOrder.indexOf("selection"));
    assert.ok(fullOrder.indexOf("selection") < fullOrder.indexOf("measurement"));
    assert.ok(fullOrder.indexOf("measurement") < fullOrder.indexOf("analysis"));
    assert.ok(fullOrder.indexOf("measurement") < fullOrder.indexOf("followup"));
    assert.ok(fullOrder.indexOf("measurement") < fullOrder.indexOf("intervention"));
    assert.ok(fullOrder.indexOf("followup") < fullOrder.indexOf("export"));

    // Targeted execution runs only the minimal dependency closure
    const configs = createDefaultStageConfigs();
    const worldCfg = createDefaultWorldConfig();
    worldCfg.p.N = 1_500;
    configs.world = worldCfg;

    const result = runPipeline(registry, configs, ["analysis"]);
    assert.deepEqual(result.order, ["world", "enrollment", "selection", "measurement", "analysis"]);
    assert.equal(result.results.followup, undefined);
    assert.equal(result.results.intervention, undefined);
    assert.equal(result.results.export, undefined);
    assert.ok(result.results.world !== undefined);
    assert.ok(result.results.analysis !== undefined);
  });

  it("detects cycles, self-loops, missing dependencies, duplicate IDs, and pre-execution config errors", () => {
    // Direct 2-node cycle
    const cycReg = new StageRegistry()
      .register(makeStubStage("a", ["b"]))
      .register(makeStubStage("b", ["a"]));
    assert.throws(() => cycReg.topologicalOrder(), StageCycleError);
    assert.ok(cycReg.detectCycles().length > 0);

    // 3-node cycle
    const cyc3 = new StageRegistry()
      .register(makeStubStage("x", ["z"]))
      .register(makeStubStage("y", ["x"]))
      .register(makeStubStage("z", ["y"]));
    assert.throws(() => cyc3.topologicalOrder(), StageCycleError);

    // Self-loop
    const selfLoop = new StageRegistry().register(makeStubStage("self", ["self"]));
    assert.throws(() => selfLoop.topologicalOrder(), StageCycleError);

    // Missing dependency
    const missingDep = new StageRegistry().register(makeStubStage("orphan", ["missing_parent"]));
    assert.throws(() => missingDep.topologicalOrder(), StageDependencyError);
    assert.throws(() => missingDep.topologicalOrder(["nonexistent"]), StageDependencyError);

    // Duplicate registration
    assert.throws(
      () =>
        new StageRegistry().register(makeStubStage("dup", [])).register(makeStubStage("dup", [])),
      StageDependencyError,
    );

    // Validation runs before ANY stage executes (world must NOT run when intervention config is invalid)
    let worldExecuted = false;
    const guardReg = new StageRegistry()
      .register({
        ...makeStubStage("world", []),
        execute() {
          worldExecuted = true;
          return 1;
        },
      })
      .register(makeStubStage("downstream", ["world"]));

    assert.throws(
      () =>
        runPipeline(guardReg, {
          world: { v: 1 },
          downstream: { v: "bad" },
        }),
      StageValidationError,
    );
    assert.equal(worldExecuted, false);
  });

  it("supports single-file custom imagine stage registration and slot replacement", () => {
    const registry = createDefaultStageRegistry();

    const customImagine = defineImagineStage<
      { readonly multiplier: number },
      {
        readonly combinedScore: number;
        readonly summary: Record<string, number | string | boolean>;
      }
    >({
      id: "imagine_custom_index",
      label: "Custom Composite Imagine Stage",
      dependsOn: ["analysis", "followup"],
      defaultConfig: { multiplier: 2 },
      paramsSchema: [
        {
          key: "multiplier",
          label: "Weight multiplier",
          type: "number",
          group: "imagine",
          default: 2,
          min: 0.1,
          max: 10,
          description: "Multiplier applied to longitudinal mean slope.",
        },
      ],
      execute(ctx, config) {
        const analysis = ctx.getData<{ summary: { sampleN: number } }>("analysis");
        const followup = ctx.getData<{ measuredSlopeStats: { mean: number } }>("followup");
        const combinedScore = followup.measuredSlopeStats.mean * config.multiplier;
        return {
          combinedScore,
          summary: {
            sampleN: analysis.summary.sampleN,
            combinedScore,
          },
        };
      },
    });

    registerImagineStage(registry, customImagine);

    // Replacing canonical "imagine" slot directly also succeeds
    const slotReplacement = defineImagineStage<
      { readonly tag: string },
      { readonly tag: string; readonly summary: Record<string, number | string | boolean> }
    >({
      id: "imagine",
      label: "Imagine Override",
      dependsOn: ["selection"],
      defaultConfig: { tag: "custom-override" },
      validateConfig(cfg) {
        if (
          typeof cfg !== "object" ||
          cfg === null ||
          typeof (cfg as { tag?: unknown }).tag !== "string"
        ) {
          return [
            { path: "tag", code: "INVALID_TYPE", message: "tag must be string", severity: "error" },
          ];
        }
        return [];
      },
      execute(ctx, config) {
        const sel = ctx.getData<{ selectedCount: number }>("selection");
        return {
          tag: config.tag,
          summary: { tag: config.tag, selectedCount: sel.selectedCount },
        };
      },
    });
    registerImagineStage(registry, slotReplacement);

    const configs = createDefaultStageConfigs();
    const worldCfg = createDefaultWorldConfig();
    worldCfg.p.N = 1_500;
    configs.world = worldCfg;
    configs.imagine_custom_index = { multiplier: 3 };
    configs.imagine = { tag: "custom-override" };

    const res = runPipeline(registry, configs, ["imagine_custom_index", "imagine"]);
    assert.ok(res.order.includes("imagine_custom_index"));
    assert.ok(res.order.includes("imagine"));
    assert.equal(res.getData<{ tag: string }>("imagine").tag, "custom-override");
    assert.ok(
      Number.isFinite(res.getData<{ combinedScore: number }>("imagine_custom_index").combinedScore),
    );
  });

  it("supports wrapStage, getDownstreamImpact, and extraChannels flowing to analysis and export", () => {
    const customChain = defineCausalChain({
      id: "lab_marker",
      label: "Lab Marker",
      dependsOn: ["aging"],
      paramsSchema: [],
      extraChannels: [
        {
          id: "labBurden",
          label: "Lab Burden",
          unit: "z",
          tier: "annual",
          basis: "exploratory",
          description: "Synthetic annual burden channel.",
        },
      ],
      hooks: {
        stepYear(state, delta) {
          delta.setExtraChannel("labBurden", (state.age - 40) * 0.05);
        },
      },
      describeEquations: () => ["labBurden = 0.05 * (age - 40)"],
    });
    const chainRegistry = createDefaultChainRegistry().register(customChain);
    const stageRegistry = createDefaultStageRegistry({ chainRegistry });

    const impact = stageRegistry.getDownstreamImpact("measurement");
    assert.deepEqual(impact, ["analysis", "followup", "intervention", "export"]);

    stageRegistry.wrapStage<unknown, MeasurementStageOutput>("measurement", {
      id: "shift_mem",
      label: "Shift measured memory +0.5 SD",
      execute(ctx, cfg, next) {
        const out = next(ctx, cfg);
        const memArr = out.measured.byPhenotype.mem;
        for (let i = 0; i < memArr.length; i++) {
          const val = memArr[i];
          if (val !== undefined && Number.isFinite(val)) {
            memArr[i] = val + 0.5;
          }
        }
        return out;
      },
    });

    const configs = createDefaultStageConfigs();
    const worldCfg = createDefaultWorldConfig();
    worldCfg.p.N = 1_500;
    configs.world = worldCfg;

    const baselineRes = runPipeline(createDefaultStageRegistry(), configs, ["analysis"]);
    const wrappedRes = runPipeline(stageRegistry, configs, ["export", "analysis"]);

    const baseAnalysis = baselineRes.getData<AnalysisStageOutput>("analysis");
    const wrappedAnalysis = wrappedRes.getData<AnalysisStageOutput>("analysis");
    assert.ok(
      Math.abs(wrappedAnalysis.measuredSample.meanY - baseAnalysis.measuredSample.meanY - 0.5) <
        1e-4,
    );
    assert.ok(wrappedAnalysis.extraChannelSummaries?.labBurden);
    assert.equal(wrappedAnalysis.extraChannelSummaries.labBurden.unit, "z");

    const exportOut = wrappedRes.getData<ExportStageOutput>("export");
    assert.ok(exportOut.columns.studyyear.includes("true_labBurden"));
    assert.ok(exportOut.columns.visits.includes("true_labBurden"));
    assert.ok(exportOut.dictionaryCsv.includes("true_labBurden"));
  });
});
