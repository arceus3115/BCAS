/**
 * Guided scientific scenarios (deterministic Buckner Lab research & teaching presets).
 * Each scenario starts cleanly from the locked v104 baseline, applies transparent parameter
 * perturbations, and routes the user to the stage where the emergent phenomenon appears.
 */

import type { SettingsDocument } from "@bcas/core";
import { setAdCascadeMode } from "./state.ts";

export interface GuidedScenarioSpec {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly description: string;
  readonly targetTabId: string;
  readonly targetPreset?: string;
  readonly requiresWorldRun: boolean;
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
