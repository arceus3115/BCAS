/**
 * Guided scientific scenarios (deterministic Buckner Lab research & teaching presets).
 * Each scenario starts cleanly from the locked v104 baseline, applies transparent parameter
 * perturbations, and routes the user to the stage where the emergent phenomenon appears.
 */

import type { SettingsDocument, WorldParams } from "@bcas/core";
import { computeSettingsDiff, setAdCascadeMode } from "./state.ts";

export type HypothesisLeverRef =
  | { readonly scope: "world"; readonly key: keyof WorldParams }
  | { readonly scope: "measure"; readonly key: string }
  | { readonly scope: "dropout"; readonly key: string }
  | {
      readonly scope: "stage";
      readonly stageId: "enrollment" | "selection" | "analysis" | "followup" | "intervention";
      readonly key: string;
    };

export interface GuidedScenarioSpec {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly description: string;
  readonly targetTabId: string;
  readonly targetPreset?: string;
  readonly requiresWorldRun: boolean;
  /** Companion levers relevant to probing/falsifying this hypothesis beyond the parameters directly changed by `apply()`. */
  readonly focusLevers?: readonly HypothesisLeverRef[];
  readonly apply: (baseline: SettingsDocument) => SettingsDocument;
}

export const GUIDED_SCENARIOS: readonly GuidedScenarioSpec[] = [
  {
    id: "v104_baseline",
    title: "v104 Baseline",
    subtitle: "Calibrated 11/12 checks",
    description:
      "Restore the locked v104 calibrated population (AD Basic, 120k lives, 11/12 empirical checks passing).",
    targetTabId: "tab-world",
    targetPreset: "random",
    requiresWorldRun: true,
    focusLevers: [],
    apply: (baseline) => structuredClone(baseline),
  },
  {
    id: "a4_anti_amyloid",
    title: "A4 Anti-Aβ Trial",
    subtitle: "AD Expanded · 10y trial",
    description:
      "Enable AD Cascade Expanded (plaque drives tau rise), select an A4-like preclinical Aβ+ cohort, and run a 10-year 100% plaque-clearance trial with paired counterfactual truth.",
    targetTabId: "tab-interv",
    targetPreset: "a4",
    requiresWorldRun: true,
    focusLevers: [
      { scope: "world", key: "xDrv" },
      { scope: "world", key: "xwL" },
      { scope: "world", key: "xwC" },
      { scope: "world", key: "xwA" },
      { scope: "stage", stageId: "intervention", key: "kind" },
      { scope: "stage", stageId: "intervention", key: "x" },
      { scope: "stage", stageId: "intervention", key: "yrs" },
      { scope: "stage", stageId: "intervention", key: "prac" },
      { scope: "stage", stageId: "intervention", key: "cf" },
    ],
    apply: (baseline) => {
      const next = structuredClone(baseline);
      setAdCascadeMode(next, "expanded");
      next.select.strat = "a4";
      next.interv.kind = "amy";
      next.interv.x = 100;
      next.interv.yrs = 10;
      next.interv.step = 12;
      next.interv.y = "mem";
      next.interv.meas = true;
      next.interv.prac = true;
      next.interv.cf = true;
      return next;
    },
  },
  {
    id: "superager_rtm",
    title: "SuperAger RTM",
    subtitle: "Noisy entry regression",
    description:
      "Select SuperAgers (age 80+) using single-visit measured memory to expose false positives and downward regression to the mean on retest.",
    targetTabId: "tab-select",
    targetPreset: "super",
    requiresWorldRun: false,
    focusLevers: [
      { scope: "stage", stageId: "selection", key: "strat" },
      { scope: "stage", stageId: "selection", key: "meas" },
      { scope: "measure", key: "mem.err" },
      { scope: "measure", key: "mem.val" },
    ],
    apply: (baseline) => {
      const next = structuredClone(baseline);
      next.select.strat = "super";
      next.select.meas = true;
      return next;
    },
  },
  {
    id: "practice_masking",
    title: "Practice Masking",
    subtitle: "Retest gain hides decline",
    description:
      "Follow cognitively unimpaired older adults over 6 annual visits with practice effects enabled to contrast measured vs. true biological slopes.",
    targetTabId: "tab-follow",
    targetPreset: "nondem",
    requiresWorldRun: false,
    focusLevers: [
      { scope: "stage", stageId: "followup", key: "ly" },
      { scope: "stage", stageId: "followup", key: "yrs" },
      { scope: "stage", stageId: "followup", key: "lmeas" },
      { scope: "stage", stageId: "followup", key: "lprac" },
      { scope: "measure", key: "mem.p1" },
      { scope: "dropout", key: "drop" },
    ],
    apply: (baseline) => {
      const next = structuredClone(baseline);
      next.select.strat = "nondem";
      next.analysis.ly = "mem";
      next.analysis.yrs = 6;
      next.analysis.step = 12;
      next.analysis.lmeas = true;
      next.analysis.lprac = true;
      return next;
    },
  },
  {
    id: "selection_attenuation",
    title: "Selection Attenuation",
    subtitle: "Hipp–Mem r under range restriction",
    description:
      "Compare population hippocampus–memory correlation against range-restricted SuperAger and noisy measured study estimates.",
    targetTabId: "tab-analysis",
    targetPreset: "super",
    requiresWorldRun: false,
    focusLevers: [
      { scope: "stage", stageId: "selection", key: "strat" },
      { scope: "stage", stageId: "analysis", key: "x" },
      { scope: "stage", stageId: "analysis", key: "y" },
      { scope: "stage", stageId: "analysis", key: "meas" },
      { scope: "measure", key: "hip.err" },
      { scope: "measure", key: "mem.err" },
    ],
    apply: (baseline) => {
      const next = structuredClone(baseline);
      next.select.strat = "super";
      next.analysis.x = "hip";
      next.analysis.y = "mem";
      next.analysis.meas = true;
      return next;
    },
  },
  {
    id: "falling_resilience",
    title: "Falling Resilience",
    subtitle: "Competing late-life hypothesis",
    description:
      "Replace late-rising aging acceleration (mem70/spd70/exe70 = 0) with late-life falling resilience (doubles every 5y after age 78) to inspect competing oldest-old predictions.",
    targetTabId: "tab-world",
    targetPreset: "random",
    requiresWorldRun: true,
    focusLevers: [
      { scope: "world", key: "resFallDbl" },
      { scope: "world", key: "resFallAge" },
      { scope: "world", key: "mem70" },
      { scope: "world", key: "spd70" },
      { scope: "world", key: "exe70" },
    ],
    apply: (baseline) => {
      const next = structuredClone(baseline);
      next.world.p.resFallDbl = 5;
      next.world.p.resFallAge = 78;
      next.world.p.mem70 = 0;
      next.world.p.spd70 = 0;
      next.world.p.exe70 = 0;
      return next;
    },
  },
];

/**
 * Derive the complete, deduplicated list of World & Study parameters modified or probed by a
 * Guided Scenario by combining `computeSettingsDiff(scenario.apply(baseline), baseline)` with
 * its declared `focusLevers`.
 */
export function deriveScenarioHypothesisLevers(
  scenario: GuidedScenarioSpec,
  baseline: SettingsDocument,
): readonly HypothesisLeverRef[] {
  const out: HypothesisLeverRef[] = [];
  const seen = new Set<string>();
  const push = (ref: HypothesisLeverRef): void => {
    const id =
      ref.scope === "stage" ? `stage:${ref.stageId}:${ref.key}` : `${ref.scope}:${String(ref.key)}`;
    if (seen.has(id)) return;
    seen.add(id);
    out.push(ref);
  };

  const diff = computeSettingsDiff(scenario.apply(baseline), baseline);
  for (const e of diff.entries) {
    switch (e.revertKind) {
      case "worldParam":
        push({ scope: "world", key: e.revertTarget as keyof WorldParams });
        break;
      case "measureRule":
        push({ scope: "measure", key: e.revertTarget });
        break;
      case "dropout":
        push({ scope: "dropout", key: e.revertTarget });
        break;
      case "enroll":
        push({ scope: "stage", stageId: "enrollment", key: e.revertTarget });
        break;
      case "selectTop":
        push({ scope: "stage", stageId: "selection", key: e.revertTarget });
        break;
      case "analysis":
        push({ scope: "stage", stageId: "analysis", key: e.revertTarget });
        break;
      case "followup":
        push({ scope: "stage", stageId: "followup", key: e.revertTarget });
        break;
      case "intervention":
        push({ scope: "stage", stageId: "intervention", key: e.revertTarget });
        break;
      default:
        break;
    }
  }

  for (const ref of scenario.focusLevers ?? []) {
    push(ref);
  }
  return out;
}
