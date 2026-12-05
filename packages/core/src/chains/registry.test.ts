import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createDefaultWorldParams } from "../schema.ts";
import type { WorldParams } from "../types.ts";
import {
  type CausalChainPlugin,
  ChainCycleError,
  ChainDependencyError,
  ChainRegistry,
  CORE_CAUSAL_CHAINS,
  createDefaultChainRegistry,
  DEFAULT_CHAIN_REGISTRY,
  detectChainCycles,
  topologicalSortChains,
} from "./index.ts";

function makeDummyChain(
  id: string,
  dependsOn: readonly string[],
  variableEdges?: CausalChainPlugin<WorldParams>["variableEdges"],
): CausalChainPlugin<WorldParams> {
  return {
    id,
    label: id,
    version: 1,
    dependsOn,
    paramsSchema: [],
    ...(variableEdges ? { variableEdges } : {}),
    validate() {
      return [];
    },
    describeEquations() {
      return [];
    },
  };
}

describe("@bcas/core causal chain registry & DAG validation", () => {
  it("registers all core biological causal chains with zero cycles and valid topological order", () => {
    const ordered = DEFAULT_CHAIN_REGISTRY.getOrdered();
    assert.equal(ordered.length, CORE_CAUSAL_CHAINS.length);
    assert.equal(ordered.length, 12);

    const cycleReport = DEFAULT_CHAIN_REGISTRY.detectCycles();
    assert.equal(cycleReport.hasCycle, false);
    assert.equal(cycleReport.chainCycles.length, 0);
    assert.equal(cycleReport.variableCycles.length, 0);

    const idx = new Map(ordered.map((c, pos) => [c.id, pos]));
    // Aging and falling_resilience must precede AD cascades and cardiovascular
    assert.ok((idx.get("aging") ?? 99) < (idx.get("ad_cascade_basic") ?? -1));
    assert.ok((idx.get("aging") ?? 99) < (idx.get("ad_cascade_expanded") ?? -1));
    assert.ok((idx.get("falling_resilience") ?? 99) < (idx.get("ad_cascade_basic") ?? -1));
    assert.ok((idx.get("falling_resilience") ?? 99) < (idx.get("late") ?? -1));
    assert.ok((idx.get("aging") ?? 99) < (idx.get("cardiovascular") ?? -1));
    assert.ok((idx.get("cardiovascular") ?? 99) < (idx.get("sleep") ?? -1));
    assert.ok((idx.get("cardiovascular") ?? 99) < (idx.get("engagement") ?? -1));
    assert.ok((idx.get("cardiovascular") ?? 99) < (idx.get("terminal_decline") ?? -1));
    assert.ok((idx.get("cardiovascular") ?? 99) < (idx.get("stroke") ?? -1));
    assert.ok((idx.get("falling_resilience") ?? 99) < (idx.get("stroke") ?? -1));
    assert.ok((idx.get("falling_resilience") ?? 99) < (idx.get("lewy_body") ?? -1));
    assert.ok((idx.get("falling_resilience") ?? 99) < (idx.get("early_non_ad") ?? -1));

    // Variable-level separation keeps sleep.trait -> ad -> sleep.disruption strictly acyclic
    const sleepPlugin = DEFAULT_CHAIN_REGISTRY.get("sleep");
    const adPlugin = DEFAULT_CHAIN_REGISTRY.get("ad_cascade_basic");
    assert.ok(
      sleepPlugin?.variableNodes?.some((n) => n.id === "sleep.trait" && n.phase === "baseline"),
    );
    assert.ok(
      sleepPlugin?.variableNodes?.some((n) => n.id === "sleep.disruption" && n.phase === "annual"),
    );
    assert.ok(
      adPlugin?.variableEdges?.some(
        (e) => e.from === "sleep.trait" && e.to === "ad.amyloidOnsetAge",
      ),
    );
    assert.ok(
      sleepPlugin?.variableEdges?.some((e) => e.from === "ad.tadW" && e.to === "sleep.disruption"),
    );
  });

  it("validates default parameters cleanly and catches ad/adx mutual exclusion & range errors", () => {
    const params = createDefaultWorldParams();
    const okIssues = DEFAULT_CHAIN_REGISTRY.validateAll(params);
    assert.equal(okIssues.length, 0);

    const badParams: WorldParams = { ...params, ad: true, adx: true, late85: 99 };
    const badIssues = DEFAULT_CHAIN_REGISTRY.validateAll(badParams);
    assert.ok(badIssues.some((i) => i.code === "AD_CASCADES_MUTUALLY_EXCLUSIVE"));
    assert.ok(badIssues.some((i) => i.path === "p.late85" && i.code === "OUT_OF_RANGE"));
  });

  it("detects chain-level cycles, self-loops, variable-level cycles, missing deps, and duplicates", () => {
    // 2-node chain cycle
    const twoCycle = [makeDummyChain("a", ["b"]), makeDummyChain("b", ["a"])];
    const r2 = detectChainCycles(twoCycle);
    assert.equal(r2.hasCycle, true);
    assert.ok(r2.chainCycles.length > 0);
    assert.throws(() => topologicalSortChains(twoCycle), ChainCycleError);

    // 3-node chain cycle
    const threeCycle = [
      makeDummyChain("x", ["z"]),
      makeDummyChain("y", ["x"]),
      makeDummyChain("z", ["y"]),
    ];
    assert.throws(() => topologicalSortChains(threeCycle), ChainCycleError);

    // Self-loop
    const selfCycle = [makeDummyChain("self", ["self"])];
    assert.throws(() => topologicalSortChains(selfCycle), ChainCycleError);

    // Variable-level cycle even when chain dependsOn is empty
    const varCycle = [
      makeDummyChain("p1", [], [{ from: "v1", to: "v2" }]),
      makeDummyChain("p2", [], [{ from: "v2", to: "v1" }]),
    ];
    const rVar = detectChainCycles(varCycle);
    assert.equal(rVar.hasCycle, true);
    assert.ok(rVar.variableCycles.length > 0);
    assert.throws(() => topologicalSortChains(varCycle), ChainCycleError);

    // Missing dependency
    assert.throws(
      () => topologicalSortChains([makeDummyChain("orphan", ["nonexistent"])]),
      ChainDependencyError,
    );

    // Duplicate registration / duplicate sort input
    const reg = createDefaultChainRegistry();
    assert.throws(() => reg.register(makeDummyChain("aging", [])), ChainDependencyError);
    const smallReg = new ChainRegistry<WorldParams>();
    smallReg.register(makeDummyChain("alpha", []));
    smallReg.register(makeDummyChain("beta", ["alpha"]));
    assert.deepEqual(
      smallReg.getOrdered().map((c) => c.id),
      ["alpha", "beta"],
    );
  });
});
