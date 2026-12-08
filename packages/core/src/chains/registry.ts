/**
 * Composable causal chain plugin interface, variable-level DAG cycle detector,
 * topological scheduler, and shared schema-backed validation helpers.
 * Strictly zero runtime dependencies.
 */

import type { StructuredEquation } from "../equations-latex.ts";
import type { PopulationStore } from "../population.ts";
import { streamIdFor } from "../prng.ts";
import { validateParamDefValue, WORLD_PARAM_MAP } from "../schema.ts";
import type {
  CustomChainParamValues,
  ExtraChannelSpec,
  ParamDef,
  ValidationIssue,
  WorldConfig,
  WorldParams,
} from "../types.ts";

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

export interface ChainBaselineContext {
  readonly personId: number;
  readonly seed: number;
  readonly store: PopulationStore;
  readonly config: WorldConfig;
  readonly extParams: CustomChainParamValues;
  streamId(varName: string): number;
}

export interface ChainOnsetHazardContext {
  readonly personId: number;
  readonly seed: number;
  readonly birthYear: number;
  readonly female: boolean;
  readonly ses: number;
  readonly childhoodAbility: number;
  readonly educationYears: number;
  readonly apoeE4: number;
  readonly apoeE2: number;
  readonly prs: number;
  readonly resistance: number;
  readonly resilience: number;
  readonly maintenance: number;
  readonly sleepTrait: number;
  readonly engagementTrait: number;
  readonly store: PopulationStore;
  readonly config: WorldConfig;
  readonly extParams: CustomChainParamValues;
  streamId(varName: string): number;
}

export interface MutableOnsetHazardMultipliers {
  amyloidHrMult: number;
  lateHrMult: number;
  cvRiskHrMult: number;
  wmhHrMult: number;
}

export interface ChainAnnualState {
  readonly personId: number;
  readonly age: number;
  readonly seed: number;
  readonly female: boolean;
  readonly store: PopulationStore;
  readonly config: WorldConfig;
  readonly extParams: CustomChainParamValues;
  readonly amyloidCl: number;
  readonly amyloidLoad: number;
  readonly tauSuvr: number;
  readonly wmhMl: number;
  readonly hippocampusMl: number;
  readonly cortexMm: number;
  readonly wholeBrainFraction: number;
  readonly vascularRisk: boolean;
  readonly lateActive: boolean;
  readonly dementia: boolean;
  getExtraChannel(channelId: string): number;
  streamId(varName: string): number;
}

export interface MutableChainAnnualDelta {
  dMem: number;
  dSpd: number;
  dExe: number;
  dMot: number;
  dSem: number;
  dHippPct: number;
  dCtxPct: number;
  dWbPct: number;
  dWmhMl: number;
  dAmyloidCl: number;
  dTauSuvr: number;
  mortalityHrMult: number;
  setExtraChannel(channelId: string, value: number): void;
}

export interface CausalChainHooks {
  modifyOnsetHazards?(ctx: ChainOnsetHazardContext, mults: MutableOnsetHazardMultipliers): void;
  initPerson?(ctx: ChainBaselineContext): void;
  stepYear?(state: ChainAnnualState, delta: MutableChainAnnualDelta): void;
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
  readonly isCustom?: boolean | undefined;
  readonly extraChannels?: readonly ExtraChannelSpec[] | undefined;
  readonly hooks?: CausalChainHooks | undefined;
  validate(params: TParams, config?: WorldConfig): ValidationIssue[];
  describeEquations(params: TParams, activeWorld: WorldConfig): string[];
  describeLatexEquations?(params: TParams, activeWorld: WorldConfig): StructuredEquation[];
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

export interface DefineCausalChainOptions<TParams = WorldParams> {
  readonly id: string;
  readonly label: string;
  readonly version?: number;
  readonly dependsOn: readonly string[];
  readonly paramsSchema: readonly ParamDef[];
  readonly variableNodes?: readonly CausalVariableNode[];
  readonly variableEdges?: readonly CausalVariableEdge[];
  readonly extraChannels?: readonly ExtraChannelSpec[];
  readonly hooks?: CausalChainHooks;
  readonly validate?: (params: TParams, config?: WorldConfig) => ValidationIssue[];
  readonly describeEquations: (params: TParams, activeWorld: WorldConfig) => string[];
  readonly describeLatexEquations?: (
    params: TParams,
    activeWorld: WorldConfig,
  ) => StructuredEquation[];
}

/**
 * Author a custom lab `CausalChainPlugin` with grounding validation (`basis`, `citation`,
 * and channel `unit`) and automatic `WorldConfig.ext[id]` schema validation.
 */
export function defineCausalChain<TParams = WorldParams>(
  spec: DefineCausalChainOptions<TParams>,
): CausalChainPlugin<TParams> {
  if (!spec.id || spec.id.trim().length === 0) {
    throw new ChainDependencyError("Custom causal chain id must be non-empty.");
  }
  for (const def of spec.paramsSchema) {
    if (!def.basis) {
      throw new ChainDependencyError(
        `Custom chain "${spec.id}" parameter "${def.key}" must specify scientific basis ("empirical" | "assumption" | "exploratory").`,
      );
    }
    if (def.basis === "empirical" && (!def.citation || def.citation.trim().length === 0)) {
      throw new ChainDependencyError(
        `Custom chain "${spec.id}" empirical parameter "${def.key}" must include a citation.`,
      );
    }
  }
  if (spec.extraChannels) {
    for (const ch of spec.extraChannels) {
      if (!ch.id || ch.id.trim().length === 0) {
        throw new ChainDependencyError(
          `Custom chain "${spec.id}" extraChannel id must be non-empty.`,
        );
      }
      if (!ch.unit || ch.unit.trim().length === 0) {
        throw new ChainDependencyError(
          `Custom chain "${spec.id}" extraChannel "${ch.id}" must declare a non-empty unit.`,
        );
      }
      if (ch.basis === "empirical" && (!ch.citation || ch.citation.trim().length === 0)) {
        throw new ChainDependencyError(
          `Custom chain "${spec.id}" empirical extraChannel "${ch.id}" must include a citation.`,
        );
      }
    }
  }

  return {
    id: spec.id,
    label: spec.label,
    version: spec.version ?? 1,
    dependsOn: spec.dependsOn,
    paramsSchema: spec.paramsSchema,
    ...(spec.variableNodes !== undefined ? { variableNodes: spec.variableNodes } : {}),
    ...(spec.variableEdges !== undefined ? { variableEdges: spec.variableEdges } : {}),
    isCustom: true,
    ...(spec.extraChannels !== undefined ? { extraChannels: spec.extraChannels } : {}),
    ...(spec.hooks !== undefined ? { hooks: spec.hooks } : {}),
    validate(params: TParams, config?: WorldConfig): ValidationIssue[] {
      const issues: ValidationIssue[] = [];
      const extRecord = config?.ext?.[spec.id];
      if (extRecord !== undefined) {
        const allowed = new Set(spec.paramsSchema.map((d) => d.key));
        for (const key of Object.keys(extRecord)) {
          if (!allowed.has(key)) {
            issues.push({
              path: `ext.${spec.id}.${key}`,
              code: "UNKNOWN_KEY",
              message: `Unknown parameter "${key}" for custom causal chain "${spec.id}".`,
              severity: "error",
            });
          }
        }
        for (const def of spec.paramsSchema) {
          const val = keyValue(extRecord, def);
          validateParamDefValue(val, def, `ext.${spec.id}.${def.key}`, issues);
        }
      }
      if (spec.validate) {
        issues.push(...spec.validate(params, config));
      }
      return issues;
    },
    describeEquations: spec.describeEquations,
    ...(spec.describeLatexEquations !== undefined
      ? { describeLatexEquations: spec.describeLatexEquations }
      : {}),
  };
}

function keyValue(
  extRecord: CustomChainParamValues,
  def: ParamDef,
): number | boolean | string | undefined {
  return Object.hasOwn(extRecord, def.key) ? extRecord[def.key] : def.default;
}

/** Resolve active custom parameter defaults + `config.ext[chainId]` overrides for a chain plugin. */
export function resolveCustomChainParams<TParams>(
  plugin: CausalChainPlugin<TParams>,
  config: WorldConfig,
): CustomChainParamValues {
  const out: Record<string, number | boolean | string> = {};
  for (const def of plugin.paramsSchema) {
    out[def.key] = def.default;
  }
  const overrides = config.ext?.[plugin.id];
  if (overrides) {
    for (const [k, v] of Object.entries(overrides)) {
      if (v !== undefined) out[k] = v;
    }
  }
  return out;
}

/**
 * Registry managing composable `CausalChainPlugin` modules with DAG verification.
 */
export class ChainRegistry<TParams = WorldParams> {
  private readonly plugins = new Map<string, CausalChainPlugin<TParams>>();

  register(plugin: CausalChainPlugin<TParams>, options?: { readonly replace?: boolean }): this {
    if (this.plugins.has(plugin.id) && options?.replace !== true) {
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

  /** Return all registered chain IDs that transitively depend on `chainId` in topological order. */
  getDownstreamImpact(chainId: string): readonly string[] {
    if (!this.plugins.has(chainId)) {
      throw new ChainDependencyError(`Unknown causal chain "${chainId}".`);
    }
    const ordered = this.getOrdered();
    const impacted = new Set<string>([chainId]);
    const downstream: string[] = [];
    for (const plugin of ordered) {
      if (plugin.id === chainId) continue;
      if (plugin.dependsOn.some((dep) => impacted.has(dep))) {
        impacted.add(plugin.id);
        downstream.push(plugin.id);
      }
    }
    return downstream;
  }

  /** Collect all declared `ExtraChannelSpec` descriptors across ordered chains. */
  getExtraChannelSpecs(): Readonly<Record<string, ExtraChannelSpec>> {
    const specs: Record<string, ExtraChannelSpec> = {};
    for (const plugin of this.getOrdered()) {
      if (!plugin.extraChannels) continue;
      for (const ch of plugin.extraChannels) {
        if (specs[ch.id] !== undefined) {
          throw new ChainDependencyError(
            `Duplicate extraChannel id "${ch.id}" declared by chain "${plugin.id}".`,
          );
        }
        specs[ch.id] = ch;
      }
    }
    return specs;
  }

  /** Return ordered chain plugins that implement runtime hooks (`modifyOnsetHazards`, `initPerson`, or `stepYear`). */
  getHookedChains(): readonly CausalChainPlugin<TParams>[] {
    return this.getOrdered().filter((p) => p.hooks !== undefined);
  }

  /** Deterministic PRNG stream ID helper scoped to `"lab:<pluginId>:<varName>"`. */
  static streamIdFor(pluginId: string, varName: string): number {
    return streamIdFor(`lab:${pluginId}:${varName}`);
  }

  validateAll(params: TParams, config?: WorldConfig): ValidationIssue[] {
    const issues: ValidationIssue[] = [];
    for (const plugin of this.getOrdered()) {
      issues.push(...plugin.validate(params, config));
    }
    return issues;
  }
}
