/**
 * Reusable paired-world counterfactual comparator (`compareWorlds`) built strictly on
 * deterministic same-life simulation (`WorldState`). Quantifies subgroup deltas,
 * stratified divergences (birth cohorts, sex, APOE, age bands, or custom strata),
 * same-life status transitions, and full empirical reality-check scorecard diffs.
 * Zero runtime dependencies; browser/Web Worker safe.
 */

import { A_POS_CL, T_POS_SUVR } from "./baseline.ts";
import type { ChainRegistry } from "./chains/registry.ts";
import { ClinicalStageCode } from "./clinical.ts";
import {
  diffScorecards,
  evaluateRealityChecks,
  type RealityCheckRegistry,
  type RealityCheckScorecard,
  type ScorecardDiff,
} from "./reality-checks.ts";
import type { WorldConfig, WorldParams, WorldState } from "./types.ts";
import { runWorld } from "./world.ts";

export interface WorldSubgroupFilter {
  readonly ageMin?: number | undefined;
  readonly ageMax?: number | undefined;
  readonly birthYearMin?: number | undefined;
  readonly birthYearMax?: number | undefined;
  readonly sex?: "women" | "men" | undefined;
  readonly apoeE4Carrier?: boolean | undefined;
  readonly amyloidPos?: boolean | undefined;
  /** When true (default), restrict study-year snapshot metrics to individuals alive in `studyYear`. */
  readonly aliveOnly?: boolean | undefined;
  readonly dementiaOnly?: boolean | undefined;
  readonly excludeChildhoodDeaths?: boolean | undefined;
  readonly predicate?: ((world: WorldState, personId: number) => boolean) | undefined;
}

export interface WorldStratumSpec {
  readonly id: string;
  readonly label: string;
  readonly filter: WorldSubgroupFilter;
}

export type WorldStratumPreset = "cohorts" | "sex" | "apoe" | "age_bands";

export interface CompareWorldsOptions {
  readonly subgroup?: WorldSubgroupFilter | undefined;
  readonly strataPreset?: WorldStratumPreset | undefined;
  readonly strata?: readonly WorldStratumSpec[] | undefined;
  readonly includeScorecard?: boolean | undefined;
  readonly chainRegistry?: ChainRegistry<WorldParams> | undefined;
  readonly realityCheckRegistry?: RealityCheckRegistry | undefined;
}

export interface WorldSubgroupMetrics {
  readonly count: number;
  readonly shareOfPopulationPct: number;
  readonly dementiaPct: number | null;
  readonly mciPct: number | null;
  readonly amyloidPosPct: number | null;
  readonly tauPosPct: number | null;
  readonly vascularRiskPct: number | null;
  readonly vascularRiskBy60Pct: number | null;
  readonly meanAge: number | null;
  readonly meanDeathAge: number | null;
  readonly meanEpisodic: number | null;
  readonly meanHippocampusMl: number | null;
  readonly meanCdrSb: number | null;
  readonly meanMmse: number | null;
  readonly extraChannelMeans: Readonly<Record<string, number | null>>;
}

export interface WorldSubgroupDeltas {
  readonly count: number;
  readonly shareOfPopulationPct: number;
  readonly dementiaPct: number | null;
  readonly mciPct: number | null;
  readonly amyloidPosPct: number | null;
  readonly tauPosPct: number | null;
  readonly vascularRiskPct: number | null;
  readonly vascularRiskBy60Pct: number | null;
  readonly meanEpisodic: number | null;
  readonly meanHippocampusMl: number | null;
  readonly meanCdrSb: number | null;
  readonly meanMmse: number | null;
  readonly meanDeathAge: number | null;
  readonly extraChannelMeans: Readonly<Record<string, number | null>>;
}

export interface SameLifeTransitionSummary {
  readonly baselineMatchedCount: number;
  readonly alsoAliveInCandidateCount: number;
  readonly notAliveInCandidateCount: number;
  readonly diedInChildhoodInCandidateCount: number;
  readonly newlyDementedInCandidateCount: number;
  readonly avoidedDementiaInCandidateCount: number;
}

export interface WorldStratumComparison {
  readonly id: string;
  readonly label: string;
  readonly baseline: WorldSubgroupMetrics;
  readonly candidate: WorldSubgroupMetrics;
  readonly deltas: WorldSubgroupDeltas;
  readonly sameLifeTransition: SameLifeTransitionSummary;
}

export interface CompareWorldsResult {
  readonly populationSize: number;
  readonly seed: number;
  readonly studyYear: number;
  readonly overall: WorldStratumComparison;
  readonly strata: readonly WorldStratumComparison[];
  readonly baselineScorecard: RealityCheckScorecard | null;
  readonly candidateScorecard: RealityCheckScorecard | null;
  readonly scorecardDiff: ScorecardDiff | null;
}

function isWorldState(input: WorldState | WorldConfig): input is WorldState {
  return "population" in input && "snapshot" in input;
}

function safeDelta(cand: number | null, base: number | null): number | null {
  if (cand === null || base === null || !Number.isFinite(cand) || !Number.isFinite(base)) {
    return null;
  }
  return cand - base;
}

function buildPresetStrata(preset: WorldStratumPreset): readonly WorldStratumSpec[] {
  switch (preset) {
    case "cohorts":
      return [
        {
          id: "cohort_1920s",
          label: "1920s births (1926-1929)",
          filter: { birthYearMin: 1926, birthYearMax: 1929 },
        },
        {
          id: "cohort_1940s",
          label: "1940s births (1940-1949)",
          filter: { birthYearMin: 1940, birthYearMax: 1949 },
        },
        {
          id: "cohort_1960s",
          label: "1960s births (1960-1969)",
          filter: { birthYearMin: 1960, birthYearMax: 1969 },
        },
        {
          id: "cohort_1980s",
          label: "1980s births (1980-1989)",
          filter: { birthYearMin: 1980, birthYearMax: 1989 },
        },
        {
          id: "cohort_2000s",
          label: "2000s births (2000-2008)",
          filter: { birthYearMin: 2000, birthYearMax: 2008 },
        },
      ];
    case "sex":
      return [
        { id: "sex_women", label: "Women", filter: { sex: "women" } },
        { id: "sex_men", label: "Men", filter: { sex: "men" } },
      ];
    case "apoe":
      return [
        { id: "apoe_e4_pos", label: "APOE e4+", filter: { apoeE4Carrier: true } },
        { id: "apoe_e4_neg", label: "APOE e4-", filter: { apoeE4Carrier: false } },
      ];
    case "age_bands":
      return [
        { id: "age_50_64", label: "Ages 50-64", filter: { ageMin: 50, ageMax: 64 } },
        { id: "age_65_79", label: "Ages 65-79", filter: { ageMin: 65, ageMax: 79 } },
        { id: "age_80_90", label: "Ages 80-90", filter: { ageMin: 80, ageMax: 90 } },
        { id: "age_90_plus", label: "Ages 90+", filter: { ageMin: 90, ageMax: 110 } },
      ];
  }
}

function mergeFilters(
  base: WorldSubgroupFilter | undefined,
  extra: WorldSubgroupFilter | undefined,
): WorldSubgroupFilter {
  if (!base && !extra) return {};
  if (!base) return extra ?? {};
  if (!extra) return base;
  const predA = base.predicate;
  const predB = extra.predicate;
  return {
    ageMin: extra.ageMin ?? base.ageMin,
    ageMax: extra.ageMax ?? base.ageMax,
    birthYearMin: extra.birthYearMin ?? base.birthYearMin,
    birthYearMax: extra.birthYearMax ?? base.birthYearMax,
    sex: extra.sex ?? base.sex,
    apoeE4Carrier: extra.apoeE4Carrier ?? base.apoeE4Carrier,
    amyloidPos: extra.amyloidPos ?? base.amyloidPos,
    aliveOnly: extra.aliveOnly ?? base.aliveOnly,
    dementiaOnly: extra.dementiaOnly ?? base.dementiaOnly,
    excludeChildhoodDeaths: extra.excludeChildhoodDeaths ?? base.excludeChildhoodDeaths,
    predicate: predA && predB ? (w, i) => predA(w, i) && predB(w, i) : (predB ?? predA),
  };
}

function matchesFilter(world: WorldState, personId: number, filter: WorldSubgroupFilter): boolean {
  const pop = world.population;
  const snap = world.snapshot;
  const aliveOnly = filter.aliveOnly ?? true;
  if (aliveOnly && snap.aliveAtStudyYear[personId] !== 1) return false;
  if (filter.excludeChildhoodDeaths && pop.diedInChildhood[personId] === 1) return false;

  const age = snap.ageAtStudyYear[personId] ?? Number.NaN;
  if (filter.ageMin !== undefined && !(age >= filter.ageMin)) return false;
  if (filter.ageMax !== undefined && !(age <= filter.ageMax)) return false;

  const by = pop.birthYear[personId] ?? 0;
  if (filter.birthYearMin !== undefined && by < filter.birthYearMin) return false;
  if (filter.birthYearMax !== undefined && by > filter.birthYearMax) return false;

  if (filter.sex !== undefined) {
    const isFemale = pop.sex[personId] === 1;
    if (filter.sex === "women" && !isFemale) return false;
    if (filter.sex === "men" && isFemale) return false;
  }

  if (filter.apoeE4Carrier !== undefined) {
    const hasE4 = (pop.apoeE4[personId] ?? 0) > 0;
    if (hasE4 !== filter.apoeE4Carrier) return false;
  }

  if (filter.amyloidPos !== undefined) {
    const isAmyPos = (snap.amyloidCl[personId] ?? Number.NaN) >= A_POS_CL;
    if (isAmyPos !== filter.amyloidPos) return false;
  }

  if (filter.dementiaOnly && snap.dementiaFlag[personId] !== 1) return false;
  if (filter.predicate && !filter.predicate(world, personId)) return false;

  return true;
}

function summarizeSubgroup(
  world: WorldState,
  filter: WorldSubgroupFilter,
  extraIds: readonly string[],
): { readonly metrics: WorldSubgroupMetrics; readonly matchedIds: Int32Array } {
  const pop = world.population;
  const snap = world.snapshot;
  const n = world.count;
  const matched: number[] = [];

  let count = 0;
  let demCount = 0;
  let mciCount = 0;
  let amyPosCount = 0;
  let tauPosCount = 0;
  let vascCount = 0;
  let aliveSnapCount = 0;
  let alive60Count = 0;
  let vascBy60Count = 0;

  let sumAge = 0;
  let sumDeathAge = 0;
  let deathAgeCount = 0;
  let sumMem = 0;
  let memCount = 0;
  let sumHip = 0;
  let hipCount = 0;
  let sumCdr = 0;
  let cdrCount = 0;
  let sumMmse = 0;
  let mmseCount = 0;

  const extraSums = new Float64Array(extraIds.length);
  const extraCounts = new Uint32Array(extraIds.length);

  for (let i = 0; i < n; i++) {
    if (!matchesFilter(world, i, filter)) continue;
    matched.push(i);
    count++;

    const age = snap.ageAtStudyYear[i] ?? 0;
    sumAge += age;

    const dAge = pop.deathAge[i] ?? Number.NaN;
    if (Number.isFinite(dAge)) {
      sumDeathAge += dAge;
      deathAgeCount++;
      if (dAge > 60) {
        alive60Count++;
        const cvOn = pop.cvRiskOnsetAge[i] ?? Number.NaN;
        if (Number.isFinite(cvOn) && cvOn <= 60) {
          vascBy60Count++;
        }
      }
    }

    if (snap.aliveAtStudyYear[i] === 1) {
      aliveSnapCount++;
      if (snap.dementiaFlag[i] === 1) demCount++;
      if (snap.clinicalStage[i] === ClinicalStageCode.MCI) mciCount++;
      if ((snap.amyloidCl[i] ?? Number.NaN) >= A_POS_CL) amyPosCount++;
      if ((snap.tauSuvr[i] ?? Number.NaN) >= T_POS_SUVR) tauPosCount++;
      if (snap.vascularRiskFlag[i] === 1) vascCount++;

      const mem = snap.episodic[i] ?? Number.NaN;
      if (Number.isFinite(mem)) {
        sumMem += mem;
        memCount++;
      }
      const hip = snap.hippocampusMl[i] ?? Number.NaN;
      if (Number.isFinite(hip)) {
        sumHip += hip;
        hipCount++;
      }
      const cdr = snap.cdrSb[i] ?? Number.NaN;
      if (Number.isFinite(cdr)) {
        sumCdr += cdr;
        cdrCount++;
      }
      const mmse = snap.mmse[i] ?? Number.NaN;
      if (Number.isFinite(mmse)) {
        sumMmse += mmse;
        mmseCount++;
      }
    }

    for (let c = 0; c < extraIds.length; c++) {
      const chId = extraIds[c];
      if (!chId) continue;
      const snapVal = snap.extraChannels[chId]?.[i] ?? Number.NaN;
      const popVal = pop.extraChannels[chId]?.[i] ?? Number.NaN;
      const val = Number.isFinite(snapVal) ? snapVal : popVal;
      if (Number.isFinite(val)) {
        extraSums[c] = (extraSums[c] ?? 0) + val;
        extraCounts[c] = (extraCounts[c] ?? 0) + 1;
      }
    }
  }

  const extraChannelMeans: Record<string, number | null> = {};
  for (let c = 0; c < extraIds.length; c++) {
    const chId = extraIds[c];
    if (!chId) continue;
    const cnt = extraCounts[c] ?? 0;
    extraChannelMeans[chId] = cnt > 0 ? (extraSums[c] ?? 0) / cnt : null;
  }

  return {
    matchedIds: Int32Array.from(matched),
    metrics: {
      count,
      shareOfPopulationPct: n > 0 ? (100 * count) / n : 0,
      dementiaPct: aliveSnapCount > 0 ? (100 * demCount) / aliveSnapCount : null,
      mciPct: aliveSnapCount > 0 ? (100 * mciCount) / aliveSnapCount : null,
      amyloidPosPct: aliveSnapCount > 0 ? (100 * amyPosCount) / aliveSnapCount : null,
      tauPosPct: aliveSnapCount > 0 ? (100 * tauPosCount) / aliveSnapCount : null,
      vascularRiskPct: aliveSnapCount > 0 ? (100 * vascCount) / aliveSnapCount : null,
      vascularRiskBy60Pct: alive60Count > 0 ? (100 * vascBy60Count) / alive60Count : null,
      meanAge: count > 0 ? sumAge / count : null,
      meanDeathAge: deathAgeCount > 0 ? sumDeathAge / deathAgeCount : null,
      meanEpisodic: memCount > 0 ? sumMem / memCount : null,
      meanHippocampusMl: hipCount > 0 ? sumHip / hipCount : null,
      meanCdrSb: cdrCount > 0 ? sumCdr / cdrCount : null,
      meanMmse: mmseCount > 0 ? sumMmse / mmseCount : null,
      extraChannelMeans,
    },
  };
}

function compareOneStratum(
  id: string,
  label: string,
  baseWorld: WorldState,
  candWorld: WorldState,
  filter: WorldSubgroupFilter,
  extraIds: readonly string[],
): WorldStratumComparison {
  const baseRes = summarizeSubgroup(baseWorld, filter, extraIds);
  const candRes = summarizeSubgroup(candWorld, filter, extraIds);

  let alsoAlive = 0;
  let notAlive = 0;
  let diedChild = 0;
  let newlyDem = 0;
  let avoidedDem = 0;

  for (let idx = 0; idx < baseRes.matchedIds.length; idx++) {
    const pid = baseRes.matchedIds[idx];
    if (pid === undefined) continue;
    const candAlive = candWorld.snapshot.aliveAtStudyYear[pid] === 1;
    if (candAlive) {
      alsoAlive++;
      const baseDem = baseWorld.snapshot.dementiaFlag[pid] === 1;
      const candDem = candWorld.snapshot.dementiaFlag[pid] === 1;
      if (!baseDem && candDem) newlyDem++;
      if (baseDem && !candDem) avoidedDem++;
    } else {
      notAlive++;
      if (candWorld.population.diedInChildhood[pid] === 1) diedChild++;
    }
  }

  const extraDeltas: Record<string, number | null> = {};
  for (const chId of extraIds) {
    extraDeltas[chId] = safeDelta(
      candRes.metrics.extraChannelMeans[chId] ?? null,
      baseRes.metrics.extraChannelMeans[chId] ?? null,
    );
  }

  return {
    id,
    label,
    baseline: baseRes.metrics,
    candidate: candRes.metrics,
    deltas: {
      count: candRes.metrics.count - baseRes.metrics.count,
      shareOfPopulationPct:
        candRes.metrics.shareOfPopulationPct - baseRes.metrics.shareOfPopulationPct,
      dementiaPct: safeDelta(candRes.metrics.dementiaPct, baseRes.metrics.dementiaPct),
      mciPct: safeDelta(candRes.metrics.mciPct, baseRes.metrics.mciPct),
      amyloidPosPct: safeDelta(candRes.metrics.amyloidPosPct, baseRes.metrics.amyloidPosPct),
      tauPosPct: safeDelta(candRes.metrics.tauPosPct, baseRes.metrics.tauPosPct),
      vascularRiskPct: safeDelta(candRes.metrics.vascularRiskPct, baseRes.metrics.vascularRiskPct),
      vascularRiskBy60Pct: safeDelta(
        candRes.metrics.vascularRiskBy60Pct,
        baseRes.metrics.vascularRiskBy60Pct,
      ),
      meanEpisodic: safeDelta(candRes.metrics.meanEpisodic, baseRes.metrics.meanEpisodic),
      meanHippocampusMl: safeDelta(
        candRes.metrics.meanHippocampusMl,
        baseRes.metrics.meanHippocampusMl,
      ),
      meanCdrSb: safeDelta(candRes.metrics.meanCdrSb, baseRes.metrics.meanCdrSb),
      meanMmse: safeDelta(candRes.metrics.meanMmse, baseRes.metrics.meanMmse),
      meanDeathAge: safeDelta(candRes.metrics.meanDeathAge, baseRes.metrics.meanDeathAge),
      extraChannelMeans: extraDeltas,
    },
    sameLifeTransition: {
      baselineMatchedCount: baseRes.matchedIds.length,
      alsoAliveInCandidateCount: alsoAlive,
      notAliveInCandidateCount: notAlive,
      diedInChildhoodInCandidateCount: diedChild,
      newlyDementedInCandidateCount: newlyDem,
      avoidedDementiaInCandidateCount: avoidedDem,
    },
  };
}

/**
 * Compare two deterministic worlds (`baseline` vs. `candidate`) across the exact same
 * simulated lives, computing overall subgroup metrics, optional stratified contrasts,
 * same-life status transitions, and full empirical reality-check scorecard diffs.
 */
export function compareWorlds(
  baseline: WorldState | WorldConfig,
  candidate: WorldState | WorldConfig,
  options: CompareWorldsOptions = {},
): CompareWorldsResult {
  const baseWorld = isWorldState(baseline)
    ? baseline
    : runWorld(
        baseline,
        options.chainRegistry ? { chainRegistry: options.chainRegistry } : undefined,
      );
  const candWorld = isWorldState(candidate)
    ? candidate
    : runWorld(
        candidate,
        options.chainRegistry ? { chainRegistry: options.chainRegistry } : undefined,
      );

  if (baseWorld.count !== candWorld.count) {
    throw new RangeError(
      `Cannot compare worlds with differing population sizes (${baseWorld.count} vs ${candWorld.count}).`,
    );
  }

  const extraIdSet = new Set<string>([
    ...Object.keys(baseWorld.snapshot.extraChannels),
    ...Object.keys(candWorld.snapshot.extraChannels),
    ...Object.keys(baseWorld.population.extraChannels),
    ...Object.keys(candWorld.population.extraChannels),
  ]);
  const extraIds = [...extraIdSet].sort();

  const rootFilter = options.subgroup ?? {};
  const overall = compareOneStratum(
    "overall",
    "Overall Target Subgroup",
    baseWorld,
    candWorld,
    rootFilter,
    extraIds,
  );

  const strataSpecs: readonly WorldStratumSpec[] =
    options.strata ?? (options.strataPreset ? buildPresetStrata(options.strataPreset) : []);
  const strata = strataSpecs.map((spec) =>
    compareOneStratum(
      spec.id,
      spec.label,
      baseWorld,
      candWorld,
      mergeFilters(rootFilter, spec.filter),
      extraIds,
    ),
  );

  const includeScorecard = options.includeScorecard !== false;
  const rcOpts = options.realityCheckRegistry
    ? { registry: options.realityCheckRegistry }
    : undefined;
  const baselineScorecard = includeScorecard ? evaluateRealityChecks(baseWorld, rcOpts) : null;
  const candidateScorecard = includeScorecard ? evaluateRealityChecks(candWorld, rcOpts) : null;
  const scorecardDiff =
    baselineScorecard && candidateScorecard
      ? diffScorecards(baselineScorecard, candidateScorecard)
      : null;

  return {
    populationSize: baseWorld.count,
    seed: baseWorld.seed,
    studyYear: baseWorld.studyYear,
    overall,
    strata,
    baselineScorecard,
    candidateScorecard,
    scorecardDiff,
  };
}
