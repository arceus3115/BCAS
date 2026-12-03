/**
 * Composable causal chain plugin interface, variable-level DAG cycle detector,
 * topological scheduler, and shared schema-backed validation helpers.
 * Strictly zero runtime dependencies.
 */

import { validateParamDefValue, WORLD_PARAM_MAP } from "../schema.ts";
import type { ParamDef, ValidationIssue, WorldConfig, WorldParams } from "../types.ts";

export type CausalPhase = "baseline" | "annual";

export interface CausalVariableNode {
  readonly id: string;
  readonly phase: CausalPhase;
  readonly description?: string;
}

export interface CausalVariableEdge {
  readonly from: string;
  readonly to: string;
  readonly description?: string;
}

/** Declarative contract implemented by every biological causal chain module. */
export interface CausalChainPlugin<TParams = WorldParams> {
  readonly id: string;
  readonly label: string;
  readonly version: number;
  readonly dependsOn: readonly string[];
  readonly paramsSchema: readonly ParamDef[];
  readonly variableNodes?: readonly CausalVariableNode[];
  readonly variableEdges?: readonly CausalVariableEdge[];
  validate(params: TParams): ValidationIssue[];
  describeEquations(params: TParams, activeWorld: WorldConfig): string[];
}

export interface ChainCycleReport {
  readonly hasCycle: boolean;
  readonly chainCycles: readonly (readonly string[])[];
  readonly variableCycles: readonly (readonly string[])[];
}

export class ChainCycleError extends Error {
  readonly report: ChainCycleReport;

  constructor(message: string, report: ChainCycleReport) {
    super(message);
    this.name = "ChainCycleError";
    this.report = report;
  }
}

export class ChainDependencyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChainDependencyError";
  }
}

/**
 * Derive a chain's `paramsSchema` directly from the single-source `WORLD_PARAM_MAP`.
 */
export function selectChainParamDefs(keys: readonly (keyof WorldParams)[]): readonly ParamDef[] {
  const defs: ParamDef[] = [];
  for (const key of keys) {
    const def = WORLD_PARAM_MAP.get(key);
    if (!def) {
      throw new Error(`Unknown WorldParams key "${key}" referenced by causal chain schema.`);
    }
    defs.push(def);
  }
  return defs;
}

/**
 * Validate a chain's subset of parameters directly against its `ParamDef` descriptors.
 */
export function validateChainParams(
  params: WorldParams,
  paramsSchema: readonly ParamDef[],
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const record = params as unknown as Record<string, unknown>;
  for (const def of paramsSchema) {
    validateParamDefValue(record[def.key], def, `p.${def.key}`, issues);
  }
  return issues;
}

function findDirectedCycles(
  nodes: readonly string[],
  adjacency: ReadonlyMap<string, readonly string[]>,
): string[][] {
  const color = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=visited
  const stack: string[] = [];
  const cycles: string[][] = [];
  const seenKeys = new Set<string>();

  const dfs = (u: string): void => {
    color.set(u, 1);
    stack.push(u);
    const neighbors = adjacency.get(u) ?? [];
    for (const v of neighbors) {
      const state = color.get(v) ?? 0;
      if (state === 1) {
        const startIdx = stack.indexOf(v);
        if (startIdx >= 0) {
          const cycle = [...stack.slice(startIdx), v];
          const key = cycle.join("->");
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            cycles.push(cycle);
          }
        }
      } else if (state === 0) {
        dfs(v);
      }
    }
    stack.pop();
    color.set(u, 2);
  };

  for (const node of nodes) {
    if ((color.get(node) ?? 0) === 0) {
      dfs(node);
    }
  }
  return cycles;
}

/**
 * Detect circular dependencies at both the chain `dependsOn` level and the
 * variable-level causal graph (`variableEdges`) across a set of plugins.
 */
export function detectChainCycles<TParams>(
  plugins: readonly CausalChainPlugin<TParams>[],
): ChainCycleReport {
  const chainIds: string[] = [];
  const chainIdSet = new Set<string>();
  for (const plugin of plugins) {
    if (!chainIdSet.has(plugin.id)) {
      chainIdSet.add(plugin.id);
      chainIds.push(plugin.id);
    }
  }

  // Chain-level edges: dep -> consumer
  const chainAdj = new Map<string, string[]>();
  for (const id of chainIds) chainAdj.set(id, []);
  for (const plugin of plugins) {
    for (const dep of plugin.dependsOn) {
      if (chainIdSet.has(dep)) {
        chainAdj.get(dep)?.push(plugin.id);
      }
    }
  }
  const chainCycles = findDirectedCycles(chainIds, chainAdj);

  // Variable-level edges: fromVar -> toVar
  const varNodes: string[] = [];
  const varSet = new Set<string>();
  const varAdj = new Map<string, string[]>();
  const ensureVar = (v: string): void => {
    if (!varSet.has(v)) {
      varSet.add(v);
      varNodes.push(v);
      varAdj.set(v, []);
    }
  };
  for (const plugin of plugins) {
    if (plugin.variableNodes) {
      for (const node of plugin.variableNodes) ensureVar(node.id);
    }
    if (plugin.variableEdges) {
      for (const edge of plugin.variableEdges) {
        ensureVar(edge.from);
        ensureVar(edge.to);
        varAdj.get(edge.from)?.push(edge.to);
      }
    }
  }
  const variableCycles = findDirectedCycles(varNodes, varAdj);

  return {
    hasCycle: chainCycles.length > 0 || variableCycles.length > 0,
    chainCycles,
    variableCycles,
  };
}

/**
 * Topologically sort causal chains using `dependsOn` edges, failing cleanly on duplicate IDs,
 * missing dependencies, or circular dependencies (chain-level or variable-level).
 */
export function topologicalSortChains<TParams>(
  plugins: readonly CausalChainPlugin<TParams>[],
): CausalChainPlugin<TParams>[] {
  const byId = new Map<string, CausalChainPlugin<TParams>>();
  const orderIndex = new Map<string, number>();

  for (let i = 0; i < plugins.length; i++) {
    const plugin = plugins[i];
    if (!plugin) continue;
    if (byId.has(plugin.id)) {
      throw new ChainDependencyError(`Duplicate causal chain id "${plugin.id}".`);
    }
    byId.set(plugin.id, plugin);
    orderIndex.set(plugin.id, i);
  }

  for (const plugin of plugins) {
    for (const dep of plugin.dependsOn) {
      if (!byId.has(dep)) {
        throw new ChainDependencyError(
          `Causal chain "${plugin.id}" depends on unknown chain "${dep}".`,
        );
      }
    }
  }

  const cycleReport = detectChainCycles(plugins);
  if (cycleReport.hasCycle) {
    const firstChain = cycleReport.chainCycles[0];
    const firstVar = cycleReport.variableCycles[0];
    const detail = firstChain
      ? `chain cycle: ${firstChain.join(" -> ")}`
      : `variable cycle: ${firstVar?.join(" -> ") ?? "unknown"}`;
    throw new ChainCycleError(
      `Circular dependency detected in causal chains (${detail}).`,
      cycleReport,
    );
  }

  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const plugin of plugins) {
    inDegree.set(plugin.id, 0);
    dependents.set(plugin.id, []);
  }

  for (const plugin of plugins) {
    const uniqueDeps = new Set(plugin.dependsOn);
    inDegree.set(plugin.id, uniqueDeps.size);
    for (const dep of uniqueDeps) {
      dependents.get(dep)?.push(plugin.id);
    }
  }

  const ready: string[] = [];
  for (const plugin of plugins) {
    if ((inDegree.get(plugin.id) ?? 0) === 0) {
      ready.push(plugin.id);
    }
  }

  const ordered: CausalChainPlugin<TParams>[] = [];
  while (ready.length > 0) {
    ready.sort((a, b) => (orderIndex.get(a) ?? 0) - (orderIndex.get(b) ?? 0));
    const nextId = ready.shift();
    if (nextId === undefined) break;
    const plugin = byId.get(nextId);
    if (plugin) ordered.push(plugin);
    for (const childId of dependents.get(nextId) ?? []) {
      const nextDeg = (inDegree.get(childId) ?? 0) - 1;
      inDegree.set(childId, nextDeg);
      if (nextDeg === 0) {
        ready.push(childId);
      }
    }
  }

  return ordered;
}

/**
 * Registry managing composable `CausalChainPlugin` modules with DAG verification.
 */
export class ChainRegistry<TParams = WorldParams> {
  private readonly plugins = new Map<string, CausalChainPlugin<TParams>>();

  register(plugin: CausalChainPlugin<TParams>): this {
    if (this.plugins.has(plugin.id)) {
      throw new ChainDependencyError(`Causal chain "${plugin.id}" is already registered.`);
    }
    this.plugins.set(plugin.id, plugin);
    return this;
  }

  has(id: string): boolean {
    return this.plugins.has(id);
  }

  get(id: string): CausalChainPlugin<TParams> | undefined {
    return this.plugins.get(id);
  }

  list(): readonly CausalChainPlugin<TParams>[] {
    return [...this.plugins.values()];
  }

  detectCycles(): ChainCycleReport {
    return detectChainCycles(this.list());
  }

  getOrdered(): readonly CausalChainPlugin<TParams>[] {
    return topologicalSortChains(this.list());
  }

  validateAll(params: TParams): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    for (const plugin of this.getOrdered()) {
      issues.push(...plugin.validate(params));
    }
    return issues;
  }
}
