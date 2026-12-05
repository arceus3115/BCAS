/**
 * Declarative Stage Plugin interface (`StagePlugin`), `StageRegistry` with topological
 * dependency scheduling & cycle detection, pre-execution config validation, and `runPipeline`.
 * Zero external runtime dependencies.
 */

import {
  type ParamDef,
  type StageResult,
  type ValidationIssue,
  validateParamDefValue,
} from "@bcas/core";

export interface StageContext {
  readonly configs: Readonly<Record<string, unknown>>;
  readonly results: ReadonlyMap<string, StageResult<unknown>>;
  has(stageId: string): boolean;
  getResult<TData = unknown>(stageId: string): StageResult<TData> | undefined;
  getData<TData = unknown>(stageId: string): TData;
}

export interface MockupEvidenceKpi {
  readonly label: string;
  readonly baseline: string;
  readonly candidate: string;
  readonly delta: string;
}

export interface MockupEvidenceTable {
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
}

export interface MockupEvidenceBlock {
  readonly id: string;
  readonly title: string;
  readonly headline: string;
  readonly basis: "empirical" | "assumption" | "exploratory";
  readonly svgMarkup?: string | undefined;
  readonly kpis?: readonly MockupEvidenceKpi[] | undefined;
  readonly table?: MockupEvidenceTable | undefined;
  readonly falsifiablePrediction?: string | undefined;
}

export interface StagePlugin<TConfig = unknown, TOutput = unknown> {
  readonly id: string;
  readonly label: string;
  readonly dependsOn: readonly string[];
  readonly defaultConfig: TConfig;
  readonly paramsSchema: readonly ParamDef[];
  validateConfig(config: unknown): ValidationIssue[];
  execute(ctx: StageContext, config: TConfig): TOutput;
  /** Optional hook emitting hypothesis-specific Hero Evidence blocks for `bcas mockup`. */
  renderMockupEvidence?(
    output: TOutput,
  ): MockupEvidenceBlock | readonly MockupEvidenceBlock[] | null;
}

export interface StageRegisterOptions {
  readonly replace?: boolean;
}

export interface StageWrapperOptions<TConfig = unknown, TOutput = unknown> {
  readonly id: string;
  readonly label?: string | undefined;
  readonly extraParamsSchema?: readonly ParamDef[] | undefined;
  execute(
    ctx: StageContext,
    config: TConfig,
    next: (ctx: StageContext, config: TConfig) => TOutput,
  ): TOutput;
}

export interface PipelineResult {
  readonly order: readonly string[];
  readonly results: Readonly<Record<string, StageResult<unknown>>>;
  readonly outputs: Readonly<Record<string, unknown>>;
  readonly elapsedMs: number;
  getResult<TData = unknown>(stageId: string): StageResult<TData> | undefined;
  getData<TData = unknown>(stageId: string): TData;
}

export class StageCycleError extends Error {
  readonly cycle: readonly string[];

  constructor(message: string, cycle: readonly string[]) {
    super(message);
    this.name = "StageCycleError";
    this.cycle = cycle;
  }
}

export class StageDependencyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StageDependencyError";
  }
}

export class StageValidationError extends Error {
  readonly issues: readonly ValidationIssue[];

  constructor(message: string, issues: readonly ValidationIssue[]) {
    super(message);
    this.name = "StageValidationError";
    this.issues = issues;
  }
}

/** Shared plain-object type guard for stage config validators. */
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Validate unknown keys on a plain stage config object. */
export function collectUnknownKeyIssues(
  obj: Record<string, unknown>,
  allowedKeys: ReadonlySet<string>,
  issues: ValidationIssue[],
  prefix = "",
): void {
  for (const key of Object.keys(obj)) {
    if (!allowedKeys.has(key)) {
      issues.push({
        path: prefix ? `${prefix}.${key}` : key,
        code: "UNKNOWN_KEY",
        message: `Unknown configuration key "${key}".`,
        severity: "error",
      });
    }
  }
}

/**
 * Validate a plain config object against a `ParamDef[]` schema, supporting both numeric/boolean
 * parameters and string-valued `select` options.
 */
export function validateObjectAgainstSchema(
  raw: unknown,
  paramsSchema: readonly ParamDef[],
  stageLabel: string,
  allowedExtraKeys: ReadonlySet<string> = new Set(),
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isPlainRecord(raw)) {
    issues.push({
      path: "",
      code: "INVALID_TYPE",
      message: `${stageLabel} config must be a plain object.`,
      severity: "error",
    });
    return issues;
  }

  const allowed = new Set<string>([...paramsSchema.map((d) => d.key), ...allowedExtraKeys]);
  collectUnknownKeyIssues(raw, allowed, issues);

  for (const def of paramsSchema) {
    const val = raw[def.key];
    if (def.type === "select" && typeof def.default === "string") {
      if (val === undefined) {
        issues.push({
          path: def.key,
          code: "MISSING_KEY",
          message: `Missing required parameter "${def.key}".`,
          severity: "error",
        });
      } else if (typeof val !== "string") {
        issues.push({
          path: def.key,
          code: "INVALID_TYPE",
          message: `Expected string option for "${def.key}".`,
          severity: "error",
        });
      } else if (def.options && !def.options.some((opt) => opt.value === val)) {
        issues.push({
          path: def.key,
          code: "INVALID_OPTION",
          message: `Parameter "${def.key}" must be one of [${def.options.map((o) => o.value).join(", ")}], got "${val}".`,
          severity: "error",
        });
      }
      continue;
    }
    validateParamDefValue(val, def, def.key, issues);
  }

  return issues;
}

function findDirectedCycles(
  nodes: readonly string[],
  adjacency: ReadonlyMap<string, readonly string[]>,
): string[][] {
  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const seen = new Set<string>();

  const dfs = (u: string): void => {
    color.set(u, 1);
    stack.push(u);
    const nexts = adjacency.get(u) ?? [];
    for (let i = 0; i < nexts.length; i++) {
      const v = nexts[i];
      if (v === undefined) continue;
      const state = color.get(v) ?? 0;
      if (state === 1) {
        const idx = stack.indexOf(v);
        if (idx >= 0) {
          const cycle = [...stack.slice(idx), v];
          const key = cycle.join("->");
          if (!seen.has(key)) {
            seen.add(key);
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

  for (let i = 0; i < nodes.length; i++) {
    const id = nodes[i];
    if (id !== undefined && (color.get(id) ?? 0) === 0) {
      dfs(id);
    }
  }
  return cycles;
}

function extractSummaryRecord(output: unknown): Record<string, number | string | boolean> {
  if (!isPlainRecord(output) || !isPlainRecord(output.summary)) {
    return {};
  }
  const summary: Record<string, number | string | boolean> = {};
  for (const [k, v] of Object.entries(output.summary)) {
    if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") {
      summary[k] = v;
    }
  }
  return summary;
}

function extractSeed(config: unknown, fallbackSeed: number): number {
  if (isPlainRecord(config)) {
    if (typeof config.seed === "number" && Number.isFinite(config.seed)) {
      return config.seed;
    }
    if (
      isPlainRecord(config.p) &&
      typeof config.p.seed === "number" &&
      Number.isFinite(config.p.seed)
    ) {
      return config.p.seed;
    }
  }
  return fallbackSeed;
}

/**
 * Registry managing declarative `StagePlugin` modules with dependency validation,
 * cycle detection, and topological pipeline scheduling.
 */
export class StageRegistry {
  private readonly plugins = new Map<string, StagePlugin<unknown, unknown>>();
  private readonly registrationOrder = new Map<string, number>();
  private nextOrderIndex = 0;

  register<TConfig, TOutput>(
    plugin: StagePlugin<TConfig, TOutput>,
    options?: StageRegisterOptions,
  ): this {
    if (!plugin.id || plugin.id.trim().length === 0) {
      throw new StageDependencyError("Stage plugin id must be a non-empty string.");
    }
    const exists = this.plugins.has(plugin.id);
    if (exists && options?.replace !== true) {
      throw new StageDependencyError(`Stage "${plugin.id}" is already registered.`);
    }
    this.plugins.set(plugin.id, plugin as unknown as StagePlugin<unknown, unknown>);
    if (!exists) {
      this.registrationOrder.set(plugin.id, this.nextOrderIndex++);
    }
    return this;
  }

  /**
   * Wrap an existing registered stage's `execute` handler while preserving its ID,
   * dependencies, and output contract so downstream stages receive modified data transparently.
   */
  wrapStage<TConfig = unknown, TOutput = unknown>(
    stageId: string,
    wrapper: StageWrapperOptions<TConfig, TOutput>,
  ): this {
    const existing = this.plugins.get(stageId) as StagePlugin<TConfig, TOutput> | undefined;
    if (!existing) {
      throw new StageDependencyError(`Cannot wrap unknown stage "${stageId}".`);
    }
    if (!wrapper.id || wrapper.id.trim().length === 0) {
      throw new StageDependencyError("Stage wrapper id must be a non-empty string.");
    }
    const extraSchema = wrapper.extraParamsSchema ?? [];
    const mergedSchema =
      extraSchema.length > 0 ? [...existing.paramsSchema, ...extraSchema] : existing.paramsSchema;
    const wrapped: StagePlugin<TConfig, TOutput> = {
      id: existing.id,
      label: wrapper.label ? `${existing.label} (${wrapper.label})` : existing.label,
      dependsOn: existing.dependsOn,
      defaultConfig: existing.defaultConfig,
      paramsSchema: mergedSchema,
      validateConfig(config: unknown): ValidationIssue[] {
        return existing.validateConfig(config);
      },
      execute(ctx: StageContext, config: TConfig): TOutput {
        return wrapper.execute(ctx, config, (nextCtx, nextCfg) =>
          existing.execute(nextCtx, nextCfg),
        );
      },
    };
    this.plugins.set(stageId, wrapped as unknown as StagePlugin<unknown, unknown>);
    return this;
  }

  /**
   * Return all registered downstream stage IDs (in topological order) that directly or
   * transitively depend on `stageId`.
   */
  getDownstreamImpact(stageId: string): readonly string[] {
    if (!this.plugins.has(stageId)) {
      throw new StageDependencyError(`Unknown stage "${stageId}".`);
    }
    const ordered = this.topologicalOrder();
    const impacted = new Set<string>([stageId]);
    const downstream: string[] = [];
    for (const plugin of ordered) {
      if (plugin.id === stageId) continue;
      if (plugin.dependsOn.some((dep) => impacted.has(dep))) {
        impacted.add(plugin.id);
        downstream.push(plugin.id);
      }
    }
    return downstream;
  }

  has(id: string): boolean {
    return this.plugins.has(id);
  }

  get<TConfig = unknown, TOutput = unknown>(id: string): StagePlugin<TConfig, TOutput> | undefined {
    return this.plugins.get(id) as StagePlugin<TConfig, TOutput> | undefined;
  }

  list(): readonly StagePlugin<unknown, unknown>[] {
    return [...this.plugins.values()];
  }

  detectCycles(): readonly (readonly string[])[] {
    const ids = [...this.plugins.keys()];
    const adj = new Map<string, string[]>();
    for (const id of ids) adj.set(id, []);
    for (const plugin of this.plugins.values()) {
      for (const dep of plugin.dependsOn) {
        if (this.plugins.has(dep)) {
          adj.get(dep)?.push(plugin.id);
        }
      }
    }
    return findDirectedCycles(ids, adj);
  }

  /**
   * Compute topological execution order for all registered stages (when `targetStageIds` is omitted)
   * or the minimal dependency closure required by `targetStageIds`.
   */
  topologicalOrder(targetStageIds?: readonly string[]): readonly StagePlugin<unknown, unknown>[] {
    let subsetIds: Set<string>;
    if (targetStageIds === undefined) {
      subsetIds = new Set(this.plugins.keys());
    } else {
      if (targetStageIds.length === 0) return [];
      subsetIds = new Set<string>();
      const queue = [...targetStageIds];
      while (queue.length > 0) {
        const id = queue.shift();
        if (id === undefined) continue;
        const plugin = this.plugins.get(id);
        if (!plugin) {
          throw new StageDependencyError(`Unknown target or dependency stage "${id}".`);
        }
        if (subsetIds.has(id)) continue;
        subsetIds.add(id);
        for (const dep of plugin.dependsOn) {
          if (!this.plugins.has(dep)) {
            throw new StageDependencyError(
              `Stage "${plugin.id}" depends on unregistered stage "${dep}".`,
            );
          }
          if (!subsetIds.has(dep)) {
            queue.push(dep);
          }
        }
      }
    }

    const subsetList = [...subsetIds].sort(
      (a, b) => (this.registrationOrder.get(a) ?? 0) - (this.registrationOrder.get(b) ?? 0),
    );

    for (const id of subsetList) {
      const plugin = this.plugins.get(id);
      if (!plugin) continue;
      for (const dep of plugin.dependsOn) {
        if (!this.plugins.has(dep)) {
          throw new StageDependencyError(
            `Stage "${plugin.id}" depends on unregistered stage "${dep}".`,
          );
        }
      }
    }

    const adj = new Map<string, string[]>();
    const inDegree = new Map<string, number>();
    for (const id of subsetList) {
      adj.set(id, []);
      inDegree.set(id, 0);
    }

    for (const id of subsetList) {
      const plugin = this.plugins.get(id);
      if (!plugin) continue;
      const uniqueDeps = new Set(plugin.dependsOn);
      inDegree.set(id, uniqueDeps.size);
      for (const dep of uniqueDeps) {
        adj.get(dep)?.push(id);
      }
    }

    const cycles = findDirectedCycles(subsetList, adj);
    if (cycles.length > 0) {
      const first = cycles[0] ?? [];
      throw new StageCycleError(
        `Circular stage dependency detected: ${first.join(" -> ")}.`,
        first,
      );
    }

    const ready: string[] = [];
    for (const id of subsetList) {
      if ((inDegree.get(id) ?? 0) === 0) {
        ready.push(id);
      }
    }

    const ordered: StagePlugin<unknown, unknown>[] = [];
    while (ready.length > 0) {
      ready.sort(
        (a, b) => (this.registrationOrder.get(a) ?? 0) - (this.registrationOrder.get(b) ?? 0),
      );
      const nextId = ready.shift();
      if (nextId === undefined) break;
      const plugin = this.plugins.get(nextId);
      if (plugin) ordered.push(plugin);
      for (const childId of adj.get(nextId) ?? []) {
        const nextDeg = (inDegree.get(childId) ?? 0) - 1;
        inDegree.set(childId, nextDeg);
        if (nextDeg === 0) {
          ready.push(childId);
        }
      }
    }

    return ordered;
  }

  runPipeline(
    stageConfigs: Readonly<Record<string, unknown>> = {},
    targetStageIds?: readonly string[],
  ): PipelineResult {
    return runPipeline(this, stageConfigs, targetStageIds);
  }
}

/**
 * Execute a pipeline of registered stages in topological order after validating every
 * scheduled stage configuration before running any stage.
 */
export function runPipeline(
  registry: StageRegistry,
  stageConfigs: Readonly<Record<string, unknown>> = {},
  targetStageIds?: readonly string[],
): PipelineResult {
  const tPipelineStart = performance.now();
  const ordered = registry.topologicalOrder(targetStageIds);

  const resolvedConfigs = new Map<string, unknown>();
  const validationIssues: ValidationIssue[] = [];

  for (let i = 0; i < ordered.length; i++) {
    const stage = ordered[i];
    if (!stage) continue;
    const rawConfig =
      stageConfigs[stage.id] !== undefined
        ? stageConfigs[stage.id]
        : structuredClone(stage.defaultConfig);
    resolvedConfigs.set(stage.id, rawConfig);

    const issues = stage.validateConfig(rawConfig);
    for (let j = 0; j < issues.length; j++) {
      const issue = issues[j];
      if (!issue) continue;
      const fullPath =
        issue.path === ""
          ? stage.id
          : issue.path === stage.id || issue.path.startsWith(`${stage.id}.`)
            ? issue.path
            : `${stage.id}.${issue.path}`;
      validationIssues.push({
        ...issue,
        path: fullPath,
      });
    }
  }

  const errors = validationIssues.filter((issue) => issue.severity === "error");
  if (errors.length > 0) {
    throw new StageValidationError(
      `Pipeline validation failed with ${errors.length} error(s): ${errors[0]?.path} — ${errors[0]?.message}`,
      validationIssues,
    );
  }

  const resultsMap = new Map<string, StageResult<unknown>>();
  const resultsObj: Record<string, StageResult<unknown>> = {};
  const outputsObj: Record<string, unknown> = {};
  const order: string[] = [];

  const ctx: StageContext = {
    configs: stageConfigs,
    results: resultsMap,
    has(stageId: string): boolean {
      return resultsMap.has(stageId);
    },
    getResult<TData = unknown>(stageId: string): StageResult<TData> | undefined {
      return resultsMap.get(stageId) as StageResult<TData> | undefined;
    },
    getData<TData = unknown>(stageId: string): TData {
      const res = resultsMap.get(stageId);
      if (!res) {
        throw new StageDependencyError(
          `Stage output "${stageId}" is not available in current pipeline context.`,
        );
      }
      return res.data as TData;
    },
  };

  let fallbackSeed = 0;

  for (let i = 0; i < ordered.length; i++) {
    const stage = ordered[i];
    if (!stage) continue;
    const cfg = resolvedConfigs.get(stage.id);
    const t0 = performance.now();
    const data = stage.execute(ctx, cfg);
    const elapsedMs = performance.now() - t0;

    const seed = extractSeed(cfg, fallbackSeed);
    if (stage.id === "world") {
      fallbackSeed = seed;
    }

    const result: StageResult<unknown> = {
      stageId: stage.id,
      seed,
      elapsedMs,
      summary: extractSummaryRecord(data),
      data,
    };

    resultsMap.set(stage.id, result);
    resultsObj[stage.id] = result;
    outputsObj[stage.id] = data;
    order.push(stage.id);
  }

  return {
    order,
    results: resultsObj,
    outputs: outputsObj,
    elapsedMs: performance.now() - tPipelineStart,
    getResult<TData = unknown>(stageId: string): StageResult<TData> | undefined {
      return resultsObj[stageId] as StageResult<TData> | undefined;
    },
    getData<TData = unknown>(stageId: string): TData {
      const res = resultsObj[stageId];
      if (!res) {
        throw new StageDependencyError(`Stage "${stageId}" did not execute in this pipeline run.`);
      }
      return res.data as TData;
    },
  };
}
