/**
 * Schema-derived, zero-drift inspection commands (`bcas inspect <topic>`) designed
 * for low-token agent orientation without reading internal TypeScript source files.
 */

import {
  A_POS_CL,
  AGE_MAX,
  AGE_MIN,
  createDefaultWorldParams,
  DROPOUT_PARAM_DEFS,
  MEASUREMENT_PARAM_DEFS,
  PHENOTYPE_IDS,
  T_POS_SUVR,
  WORLD_PARAM_DEFS,
} from "@bcas/core";
import { CliConfigError } from "./config.ts";
import type { LoadedWorkspace } from "./workspace.ts";

export type InspectTopic = "chains" | "stages" | "checks" | "params" | "store" | "units" | "impact";

export interface InspectCommandOptions {
  readonly topic: string;
  readonly target?: string | undefined;
  readonly verbose?: boolean | undefined;
}

export interface InspectCommandOutput {
  readonly ok: boolean;
  readonly topic: InspectTopic;
  readonly target: string | null;
  readonly data: unknown;
}

const VALID_TOPICS = new Set<InspectTopic>([
  "chains",
  "stages",
  "checks",
  "params",
  "store",
  "units",
  "impact",
]);

const STORE_FIELDS = {
  demographics: [
    "birthYear",
    "dayOfYear",
    "sex",
    "apoeGenotype",
    "apoeE4",
    "apoeE2",
    "prs",
    "rareVariant",
    "tivMl",
  ],
  traits: [
    "familySes",
    "childhoodAbility",
    "educationLevel",
    "educationYears",
    "resistance",
    "resilience",
    "maintenance",
    "reserveZ",
    "sleepTrait",
    "engagementTrait",
  ],
  baselines: [
    "hipp20Ml",
    "hipp40Ml",
    "wb20Ml",
    "wb40Fraction",
    "cortex40Mm",
    "wmh50Ml",
    "amyloidBaseCl",
    "tauBaseSuvr",
    "episodic40",
    "semantic40",
    "speed40",
    "executive40",
    "motivation40",
    "globalCog40",
  ],
  events: [
    "deathAge",
    "terminalOnsetAge",
    "amyloidOnsetAge",
    "tauOnsetAge",
    "atrophyOnsetAge",
    "cogTollOnsetAge",
    "lateOnsetAge",
    "cvRiskOnsetAge",
    "wmhOnsetAge",
    "strokeOnsetAge",
    "strokeSeverity",
    "lewyOnsetAge",
    "earlyNonAdOnsetAge",
    "mciOnsetAge",
    "dementiaOnsetAge",
  ],
  snapshotPhenotypes: [...PHENOTYPE_IDS],
} as const;

const UNIT_CONVERSIONS = [
  {
    metric: "amyloid (amy)",
    internalUnit: "Centiloid (CL)",
    thresholdOrFormula: `A+ >= ${A_POS_CL} CL; load = max(0, (CL - 12) / 88)`,
  },
  {
    metric: "tau PET (tau)",
    internalUnit: "temporal ROI SUVR",
    thresholdOrFormula: `T+ >= ${T_POS_SUVR} SUVR; baseline ~1.12 SUVR`,
  },
  {
    metric: "pTau217 (ptau)",
    internalUnit: "pg/mL",
    thresholdOrFormula: "log-scaled occasion error; baseline ~0.25 pg/mL",
  },
  {
    metric: "cognition (mem, sem, spd, exe, mot)",
    internalUnit: "SD units",
    thresholdOrFormula: "anchored to dementia-free ages 50-65 (mean 0, SD 1)",
  },
  {
    metric: "MMSE (mmse)",
    internalUnit: "points [0..30]",
    thresholdOrFormula: "discretized whole-point integer, bounded [0, 30]",
  },
  {
    metric: "CDR-SB (cdr)",
    internalUnit: "points [0..18]",
    thresholdOrFormula: "discretized 0.5-point steps; MCI > 0..2.5; Dem >= 3.0",
  },
  {
    metric: "volumes (hip, wba, wmh, tiv)",
    internalUnit: "mL",
    thresholdOrFormula: "hipp40 ~7.9 mL, TIV ~1490 mL, wmh50 ~1.6 mL (log-scaled error)",
  },
  {
    metric: "cortex (ctx)",
    internalUnit: "mm",
    thresholdOrFormula: "mean cortical thickness ~2.9 mm at age 40",
  },
  {
    metric: "mortality / incidence",
    internalUnit: "annual hazard / %",
    thresholdOrFormula: "annual hazard h -> 1y prob = 1 - exp(-h); ages [18..110]",
  },
] as const;

export function runInspect(
  workspace: LoadedWorkspace,
  options: InspectCommandOptions,
): { readonly text: string; readonly output: InspectCommandOutput } {
  const topicRaw = options.topic.trim().toLowerCase();
  if (!VALID_TOPICS.has(topicRaw as InspectTopic)) {
    throw new CliConfigError(
      `Unknown inspect topic "${options.topic}". Expected one of: ${[...VALID_TOPICS].join(", ")}.`,
      2,
    );
  }
  const topic = topicRaw as InspectTopic;
  const verbose = Boolean(options.verbose);
  const target = options.target?.trim() || null;

  switch (topic) {
    case "chains": {
      const ordered = workspace.chainRegistry.getOrdered();
      const extraSpecs = workspace.chainRegistry.getExtraChannelSpecs();
      const items = ordered.map((c) => ({
        id: c.id,
        label: c.label,
        dependsOn: c.dependsOn,
        isCustom: Boolean(c.isCustom),
        hasHooks: Boolean(c.hooks),
        paramCount: c.paramsSchema.length,
        extraChannels: (c.extraChannels ?? []).map((e) => `${e.id}(${e.unit})`),
      }));
      const lines = [
        `Causal Chains (${ordered.length}, custom=${workspace.customChainIds.length}):`,
        ...items.map(
          (it) =>
            `  ${it.id} [${it.isCustom ? "CUSTOM" : "CORE"}${it.hasHooks ? "+HOOKS" : ""}] deps=[${it.dependsOn.join(",")}] params=${it.paramCount}${it.extraChannels.length ? ` channels=[${it.extraChannels.join(",")}]` : ""}`,
        ),
      ];
      if (verbose) {
        lines.push(
          "Hook contract: modifyOnsetHazards(ctx, mults) scales amyloidHrMult/lateHrMult/cvRiskHrMult/wmhHrMult before onset sampling; initPerson(ctx) sets store.extraChannels / streamId(var); stepYear(state, delta) adds dMem..dSem, dHippPct/dCtxPct/dWbPct, dWmhMl/dAmyloidCl/dTauSuvr, mortalityHrMult, setExtraChannel(id, val).",
        );
      }
      return {
        text: `${lines.join("\n")}\n`,
        output: { ok: true, topic, target, data: { chains: items, extraChannels: extraSpecs } },
      };
    }

    case "stages": {
      const ordered = workspace.stageRegistry.topologicalOrder();
      const items = ordered.map((s) => ({
        id: s.id,
        label: s.label,
        dependsOn: s.dependsOn,
        paramsCount: s.paramsSchema.length,
        wrapped: workspace.wrappedStageIds.includes(s.id),
      }));
      const lines = [
        `Pipeline Stages (${ordered.length}, custom=${workspace.customStageIds.length}, wrapped=${workspace.wrappedStageIds.length}):`,
        ...items.map(
          (it) =>
            `  ${it.id}${it.wrapped ? " [WRAPPED]" : ""} <- [${it.dependsOn.join(", ")}] (params=${it.paramsCount})`,
        ),
        "Hooks: defineImagineStage(...) for new stages | defineStageWrapper({ stageId, ... }) to wrap upstream stages.",
      ];
      return {
        text: `${lines.join("\n")}\n`,
        output: { ok: true, topic, target, data: { stages: items } },
      };
    }

    case "checks": {
      const list = workspace.realityCheckRegistry.list();
      const items = list.map((c) => ({
        id: c.id,
        label: c.label,
        target: c.target,
        unit: c.unit,
        basis: c.basis,
        knownPuzzle: Boolean(c.knownPuzzle),
        isCustom: Boolean(c.isCustom),
        source: c.source,
      }));
      const lines = [
        `Reality Checks (${list.length}, custom=${workspace.customCheckIds.length}):`,
        ...items.map(
          (c) =>
            `  ${c.id.padEnd(14)} ${c.target.padEnd(20)} [${c.isCustom ? "CUSTOM" : "CORE"}${c.knownPuzzle ? ",PUZZLE" : ""}] ${c.source}`,
        ),
      ];
      return {
        text: `${lines.join("\n")}\n`,
        output: { ok: true, topic, target, data: { checks: items } },
      };
    }

    case "params": {
      const groupFilter = target?.toLowerCase() ?? null;
      const customDefs = workspace.chainRegistry
        .list()
        .filter((c) => c.isCustom)
        .flatMap((c) => c.paramsSchema.map((d) => ({ ...d, group: `ext.${c.id}` })));
      const allDefs = [
        ...WORLD_PARAM_DEFS,
        ...customDefs,
        ...(groupFilter === "measure" || groupFilter === "dropout"
          ? [...MEASUREMENT_PARAM_DEFS, ...DROPOUT_PARAM_DEFS]
          : []),
      ];
      const filtered = groupFilter
        ? allDefs.filter(
            (d) =>
              d.group.toLowerCase().includes(groupFilter) ||
              d.key.toLowerCase().includes(groupFilter),
          )
        : allDefs;
      const groups = [...new Set(allDefs.map((d) => d.group))];
      const limit = verbose ? filtered.length : 30;
      const shown = filtered.slice(0, limit);
      const lines = [
        groupFilter
          ? `Parameters matching "${groupFilter}" (${filtered.length}, showing ${shown.length}):`
          : `World Parameter Groups (${groups.length}): ${groups.join(", ")}`,
        ...shown.map(
          (d) =>
            `  ${d.key.padEnd(16)} [${d.group}] default=${JSON.stringify(d.default)}${d.min !== undefined ? ` [${d.min}..${d.max}]` : ""}${d.unit ? ` (${d.unit})` : ""} — ${d.label}`,
        ),
      ];
      if (filtered.length > shown.length) {
        lines.push(
          `  ... ${filtered.length - shown.length} more (pass --verbose or a group filter, e.g. 'bcas inspect params ad').`,
        );
      }
      return {
        text: `${lines.join("\n")}\n`,
        output: {
          ok: true,
          topic,
          target,
          data: {
            groups,
            totalCount: filtered.length,
            params: shown.map((d) => ({
              key: d.key,
              group: d.group,
              type: d.type,
              default: d.default,
              min: d.min,
              max: d.max,
              unit: d.unit,
              basis: d.basis,
              citation: d.citation,
            })),
          },
        },
      };
    }

    case "store": {
      const extraChannels = Object.values(workspace.chainRegistry.getExtraChannelSpecs());
      const lines = [
        `Dual-Tier SoA Store (ages ${AGE_MIN}..${AGE_MAX}, default N=${createDefaultWorldParams().N.toLocaleString("en-US")}):`,
        `  Demographics (${STORE_FIELDS.demographics.length}): ${STORE_FIELDS.demographics.join(", ")}`,
        `  Traits (${STORE_FIELDS.traits.length}): ${STORE_FIELDS.traits.join(", ")}`,
        `  Baselines (${STORE_FIELDS.baselines.length}): ${STORE_FIELDS.baselines.join(", ")}`,
        `  Events (${STORE_FIELDS.events.length}): ${STORE_FIELDS.events.join(", ")}`,
        `  Snapshot Phenotypes (${STORE_FIELDS.snapshotPhenotypes.length}): ${STORE_FIELDS.snapshotPhenotypes.join(", ")}`,
        `  Extra Channels (${extraChannels.length}): ${extraChannels.length ? extraChannels.map((c) => `${c.id}[${c.tier},${c.unit}]`).join(", ") : "(none)"}`,
      ];
      return {
        text: `${lines.join("\n")}\n`,
        output: { ok: true, topic, target, data: { ...STORE_FIELDS, extraChannels } },
      };
    }

    case "units": {
      const lines = [
        "Canonical BCAS Units & Scale Conversions:",
        ...UNIT_CONVERSIONS.map(
          (u) => `  ${u.metric.padEnd(36)} ${u.internalUnit.padEnd(20)} | ${u.thresholdOrFormula}`,
        ),
      ];
      return {
        text: `${lines.join("\n")}\n`,
        output: { ok: true, topic, target, data: { units: UNIT_CONVERSIONS } },
      };
    }

    case "impact": {
      if (!target) {
        throw new CliConfigError("Usage: bcas inspect impact <chainId|stageId|paramGroup>", 2);
      }
      const isChain = workspace.chainRegistry.has(target);
      const isStage = workspace.stageRegistry.has(target);
      const groupKey = target.toLowerCase();
      const groupParams = WORLD_PARAM_DEFS.filter((d) => d.group.toLowerCase() === groupKey);
      const isParamGroup = !isChain && !isStage && groupParams.length > 0;
      if (!isChain && !isStage && !isParamGroup) {
        throw new CliConfigError(
          `Unknown chain, stage, or parameter group "${target}". Run "bcas inspect chains", "bcas inspect stages", or "bcas inspect params".`,
          1,
        );
      }
      const allChecks = workspace.realityCheckRegistry.list().map((c) => c.id);
      if (isParamGroup) {
        const baselineGroups = new Set([
          "pop",
          "edu",
          "gen",
          "res",
          "start",
          "resil",
          "surv",
          "child",
          "exc",
        ]);
        const phase = baselineGroups.has(groupKey) ? "baseline" : "annual";
        const groupKeySet = new Set(groupParams.map((d) => d.key));
        const coupledChains = workspace.chainRegistry
          .getOrdered()
          .filter((c) => c.paramsSchema.some((p) => groupKeySet.has(p.key)))
          .map((c) => c.id);
        const stageDownstream = ["world", ...workspace.stageRegistry.getDownstreamImpact("world")];
        const paramKeys = groupParams.map((d) => d.key);
        const lines = [
          `Downstream Impact Analysis for "${groupKey}" (WorldParamGroup, phase=${phase}, ${paramKeys.length} params):`,
          `  Parameters        : ${paramKeys.join(", ")}`,
          `  Coupled Chains    : ${coupledChains.length ? coupledChains.join(", ") : "(baseline/world core determinant)"}`,
          `  Downstream Stages : ${stageDownstream.join(" -> ")}`,
          `  Coupled Checks    : ${allChecks.join(", ")}`,
          "  Guardrails        : Verify PRNG isolation + Snapshot-Replay Parity + run all checks together via 'bcas check'.",
        ];
        return {
          text: `${lines.join("\n")}\n`,
          output: {
            ok: true,
            topic,
            target: groupKey,
            data: {
              kind: "param_group",
              phase,
              params: paramKeys,
              coupledChains,
              stageDownstream,
              coupledChecks: allChecks,
            },
          },
        };
      }
      const chainDownstream = isChain ? workspace.chainRegistry.getDownstreamImpact(target) : [];
      const stageDownstream = isStage
        ? workspace.stageRegistry.getDownstreamImpact(target)
        : isChain
          ? ["world", ...workspace.stageRegistry.getDownstreamImpact("world")]
          : [];
      const lines = [
        `Downstream Impact Analysis for "${target}" (${isChain ? "CausalChain" : "Stage"}):`,
        ...(isChain
          ? [
              `  Downstream Chains : ${chainDownstream.length ? chainDownstream.join(" -> ") : "(leaf chain)"}`,
            ]
          : []),
        `  Downstream Stages : ${stageDownstream.length ? stageDownstream.join(" -> ") : "(leaf stage)"}`,
        `  Coupled Checks    : ${allChecks.join(", ")}`,
        "  Guardrails        : Verify Snapshot-Replay Parity (runWorld == evaluateLife) + run all checks together via 'bcas check'.",
      ];
      return {
        text: `${lines.join("\n")}\n`,
        output: {
          ok: true,
          topic,
          target,
          data: {
            kind: isChain ? "chain" : "stage",
            chainDownstream,
            stageDownstream,
            coupledChecks: allChecks,
          },
        },
      };
    }
  }
}
