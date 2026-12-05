/**
 * World-level population curves, spaghetti quantile trajectories, and
 * aggregate causal-chain reference curves extracted from `worker-core.ts`.
 * Pure browser/Web Worker module (zero `node:*` imports).
 */

import {
  A_POS_CL,
  AGE_MIN,
  ClinicalStageCode,
  classifySuperAgersNwRule,
  createPopulationStore,
  createStudyYearSnapshot,
  DEFAULT_MORTALITY_TABLE,
  evaluateLife,
  PHENOTYPE_IDS,
  type PhenotypeId,
  prepareWorldDerivatives,
  replayCohortSlots,
  type SimulatedLifeSlots,
  T_POS_SUVR,
  type WorldConfig,
  type WorldState,
} from "@bcas/core";
import {
  type AggregateCausalPayload,
  type AggregateChainId,
  type AggregatePhenoKey,
  type PhenotypeAgeBinStats,
  SPAGHETTI_FLAG_BITS,
  type SurvivalAgePoint,
  type WorldAgeBinSummary,
  type WorldPopulationCurves,
  type WorldSpaghettiData,
  type WorldSpaghettiQuantiles,
} from "./protocol.ts";

const AGE_BIN_START = 20;
const AGE_BIN_WIDTH = 2;
const AGE_BIN_COUNT = 41; // 20..21 through 100..101
const HIST_BINS = 128;

interface PhenoHistSpec {
  readonly lo: number;
  readonly hi: number;
  readonly log: boolean;
}

export const PHENO_HIST_SPECS: Readonly<Record<PhenotypeId, PhenoHistSpec>> = {
  mem: { lo: -8, hi: 4, log: false },
  sem: { lo: -8, hi: 4, log: false },
  spd: { lo: -8, hi: 4, log: false },
  exe: { lo: -8, hi: 4, log: false },
  mot: { lo: -8, hi: 4, log: false },
  mmse: { lo: 0, hi: 30.5, log: false },
  cdr: { lo: 0, hi: 18.2, log: false },
  wba: { lo: 500, hi: 1700, log: false },
  tiv: { lo: 1000, hi: 2100, log: false },
  hip: { lo: 0.5, hi: 12.5, log: false },
  ctx: { lo: 1.6, hi: 3.6, log: false },
  wmh: { lo: Math.log(0.02), hi: Math.log(500), log: true },
  amy: { lo: -25, hi: 200, log: false },
  ptau: { lo: Math.log(0.03), hi: Math.log(12), log: true },
  tau: { lo: 0.85, hi: 3.6, log: false },
};

function histQuantile(
  hist: Uint32Array,
  offset: number,
  total: number,
  q: number,
  spec: PhenoHistSpec,
): number {
  if (total <= 0) return Number.NaN;
  const target = q * (total - 1);
  let cum = 0;
  for (let h = 0; h < HIST_BINS; h++) {
    const c = hist[offset + h] ?? 0;
    const nextCum = cum + c;
    if (nextCum > target || h === HIST_BINS - 1) {
      const frac = c > 0 ? Math.max(0, Math.min(1, (target - cum) / c)) : 0.5;
      const u = (h + frac) / HIST_BINS;
      const raw = spec.lo + u * (spec.hi - spec.lo);
      return spec.log ? Math.exp(raw) : raw;
    }
    cum = nextCum;
  }
  return Number.NaN;
}

export function computeWorldPopulationCurves(world: WorldState): WorldPopulationCurves {
  const snap = world.snapshot;
  const pop = world.population;
  const nPhenos = PHENOTYPE_IDS.length;
  const cells = AGE_BIN_COUNT * nPhenos;

  const binLiving = new Uint32Array(AGE_BIN_COUNT);
  const binCu = new Uint32Array(AGE_BIN_COUNT);
  const binMci = new Uint32Array(AGE_BIN_COUNT);
  const binDem = new Uint32Array(AGE_BIN_COUNT);
  const binAmyPos = new Uint32Array(AGE_BIN_COUNT);
  const binTauPos = new Uint32Array(AGE_BIN_COUNT);

  const countAll = new Uint32Array(cells);
  const sumAll = new Float64Array(cells);
  const sumSqAll = new Float64Array(cells);
  const countF = new Uint32Array(cells);
  const sumF = new Float64Array(cells);
  const countM = new Uint32Array(cells);
  const sumM = new Float64Array(cells);
  const countE4Pos = new Uint32Array(cells);
  const sumE4Pos = new Float64Array(cells);
  const countE4Neg = new Uint32Array(cells);
  const sumE4Neg = new Float64Array(cells);
  const countNonDem = new Uint32Array(cells);
  const sumNonDem = new Float64Array(cells);
  const countDem = new Uint32Array(cells);
  const sumDem = new Float64Array(cells);
  const hist = new Uint32Array(cells * HIST_BINS);

  // Survival accumulators over ages 0..106
  const deadAtAll = new Uint32Array(107);
  const deadAtF = new Uint32Array(107);
  const deadAtM = new Uint32Array(107);
  let totalAll = 0;
  let totalF = 0;
  let totalM = 0;

  const phenoArrays = PHENOTYPE_IDS.map((k) => snap.byPhenotype[k]);
  const phenoSpecs = PHENOTYPE_IDS.map((k) => PHENO_HIST_SPECS[k]);

  for (let i = 0; i < world.count; i++) {
    const isFemale = pop.sex[i] === 1;
    totalAll++;
    if (isFemale) totalF++;
    else totalM++;

    const rawDeath = pop.deathAge[i];
    if (pop.diedInChildhood[i] === 1) {
      deadAtAll[0] = (deadAtAll[0] ?? 0) + 1;
      if (isFemale) deadAtF[0] = (deadAtF[0] ?? 0) + 1;
      else deadAtM[0] = (deadAtM[0] ?? 0) + 1;
    } else if (rawDeath !== undefined && Number.isFinite(rawDeath)) {
      const bucket = rawDeath < 18 ? 0 : Math.min(106, Math.floor(rawDeath));
      deadAtAll[bucket] = (deadAtAll[bucket] ?? 0) + 1;
      if (isFemale) deadAtF[bucket] = (deadAtF[bucket] ?? 0) + 1;
      else deadAtM[bucket] = (deadAtM[bucket] ?? 0) + 1;
    }

    if (snap.aliveAtStudyYear[i] !== 1) continue;
    const age = snap.ageAtStudyYear[i] ?? -1;
    if (age < AGE_BIN_START) continue;
    const bIdx = Math.floor((age - AGE_BIN_START) / AGE_BIN_WIDTH);
    if (bIdx < 0 || bIdx >= AGE_BIN_COUNT) continue;

    binLiving[bIdx] = (binLiving[bIdx] ?? 0) + 1;
    const stage = snap.clinicalStage[i] ?? 0;
    if (stage === ClinicalStageCode.DEMENTIA) {
      binDem[bIdx] = (binDem[bIdx] ?? 0) + 1;
    } else if (stage === ClinicalStageCode.MCI) {
      binMci[bIdx] = (binMci[bIdx] ?? 0) + 1;
    } else {
      binCu[bIdx] = (binCu[bIdx] ?? 0) + 1;
    }
    if ((snap.amyloidCl[i] ?? Number.NEGATIVE_INFINITY) >= A_POS_CL) {
      binAmyPos[bIdx] = (binAmyPos[bIdx] ?? 0) + 1;
    }
    if ((snap.tauSuvr[i] ?? 0) >= T_POS_SUVR) {
      binTauPos[bIdx] = (binTauPos[bIdx] ?? 0) + 1;
    }

    const isE4 = (pop.apoeE4[i] ?? 0) > 0;
    const isDem = snap.dementiaFlag[i] === 1;

    for (let pIdx = 0; pIdx < nPhenos; pIdx++) {
      const val = phenoArrays[pIdx]?.[i];
      if (val === undefined || !Number.isFinite(val)) continue;
      const cell = bIdx * nPhenos + pIdx;

      countAll[cell] = (countAll[cell] ?? 0) + 1;
      sumAll[cell] = (sumAll[cell] ?? 0) + val;
      sumSqAll[cell] = (sumSqAll[cell] ?? 0) + val * val;

      if (isFemale) {
        countF[cell] = (countF[cell] ?? 0) + 1;
        sumF[cell] = (sumF[cell] ?? 0) + val;
      } else {
        countM[cell] = (countM[cell] ?? 0) + 1;
        sumM[cell] = (sumM[cell] ?? 0) + val;
      }

      if (isE4) {
        countE4Pos[cell] = (countE4Pos[cell] ?? 0) + 1;
        sumE4Pos[cell] = (sumE4Pos[cell] ?? 0) + val;
      } else {
        countE4Neg[cell] = (countE4Neg[cell] ?? 0) + 1;
        sumE4Neg[cell] = (sumE4Neg[cell] ?? 0) + val;
      }

      if (isDem) {
        countDem[cell] = (countDem[cell] ?? 0) + 1;
        sumDem[cell] = (sumDem[cell] ?? 0) + val;
      } else {
        countNonDem[cell] = (countNonDem[cell] ?? 0) + 1;
        sumNonDem[cell] = (sumNonDem[cell] ?? 0) + val;
      }

      const spec = phenoSpecs[pIdx];
      if (spec) {
        const mapped = spec.log ? Math.log(Math.max(1e-6, val)) : val;
        const frac = (mapped - spec.lo) / (spec.hi - spec.lo);
        const hIdx = Math.max(0, Math.min(HIST_BINS - 1, Math.floor(frac * HIST_BINS)));
        const slot = cell * HIST_BINS + hIdx;
        hist[slot] = (hist[slot] ?? 0) + 1;
      }
    }
  }

  const bins: WorldAgeBinSummary[] = [];
  for (let b = 0; b < AGE_BIN_COUNT; b++) {
    const nLiv = binLiving[b] ?? 0;
    const ageMin = AGE_BIN_START + b * AGE_BIN_WIDTH;
    const ageMax = ageMin + AGE_BIN_WIDTH - 1;
    const denom = nLiv > 0 ? nLiv : 1;
    bins.push({
      ageMin,
      ageMax,
      ageMid: ageMin + (AGE_BIN_WIDTH - 1) * 0.5,
      nLiving: nLiv,
      cuPct: nLiv > 0 ? (100 * (binCu[b] ?? 0)) / denom : 0,
      mciPct: nLiv > 0 ? (100 * (binMci[b] ?? 0)) / denom : 0,
      demPct: nLiv > 0 ? (100 * (binDem[b] ?? 0)) / denom : 0,
      amyPosPct: nLiv > 0 ? (100 * (binAmyPos[b] ?? 0)) / denom : 0,
      tauPosPct: nLiv > 0 ? (100 * (binTauPos[b] ?? 0)) / denom : 0,
    });
  }

  const byPhenotypeObj: Record<string, PhenotypeAgeBinStats[]> = {};
  for (let pIdx = 0; pIdx < nPhenos; pIdx++) {
    const pheno = PHENOTYPE_IDS[pIdx];
    const spec = phenoSpecs[pIdx];
    if (!pheno || !spec) continue;
    const series: PhenotypeAgeBinStats[] = [];
    for (let b = 0; b < AGE_BIN_COUNT; b++) {
      const cell = b * nPhenos + pIdx;
      const n = countAll[cell] ?? 0;
      const sum = sumAll[cell] ?? 0;
      const sumSq = sumSqAll[cell] ?? 0;
      const mean = n > 0 ? sum / n : Number.NaN;
      const variance = n >= 2 ? Math.max(0, (sumSq - (sum * sum) / n) / (n - 1)) : 0;
      const nF = countF[cell] ?? 0;
      const nM = countM[cell] ?? 0;
      const nE4P = countE4Pos[cell] ?? 0;
      const nE4N = countE4Neg[cell] ?? 0;
      const nND = countNonDem[cell] ?? 0;
      const nD = countDem[cell] ?? 0;
      series.push({
        ageMid: AGE_BIN_START + b * AGE_BIN_WIDTH + (AGE_BIN_WIDTH - 1) * 0.5,
        n,
        mean,
        sd: n >= 2 ? Math.sqrt(variance) : Number.NaN,
        p10: histQuantile(hist, cell * HIST_BINS, n, 0.1, spec),
        p50: histQuantile(hist, cell * HIST_BINS, n, 0.5, spec),
        p90: histQuantile(hist, cell * HIST_BINS, n, 0.9, spec),
        meanFemale: nF > 0 ? (sumF[cell] ?? 0) / nF : Number.NaN,
        meanMale: nM > 0 ? (sumM[cell] ?? 0) / nM : Number.NaN,
        meanE4Pos: nE4P > 0 ? (sumE4Pos[cell] ?? 0) / nE4P : Number.NaN,
        meanE4Neg: nE4N > 0 ? (sumE4Neg[cell] ?? 0) / nE4N : Number.NaN,
        meanNonDem: nND > 0 ? (sumNonDem[cell] ?? 0) / nND : Number.NaN,
        meanDem: nD > 0 ? (sumDem[cell] ?? 0) / nD : Number.NaN,
      });
    }
    byPhenotypeObj[pheno] = series;
  }

  const survival: SurvivalAgePoint[] = [];
  let cumDeadAll = deadAtAll[0] ?? 0;
  let cumDeadF = deadAtF[0] ?? 0;
  let cumDeadM = deadAtM[0] ?? 0;
  for (let age = 18; age <= 105; age++) {
    survival.push({
      age,
      allPct: totalAll > 0 ? (100 * (totalAll - cumDeadAll)) / totalAll : 0,
      femalePct: totalF > 0 ? (100 * (totalF - cumDeadF)) / totalF : 0,
      malePct: totalM > 0 ? (100 * (totalM - cumDeadM)) / totalM : 0,
    });
    cumDeadAll += deadAtAll[age] ?? 0;
    cumDeadF += deadAtF[age] ?? 0;
    cumDeadM += deadAtM[age] ?? 0;
  }

  return {
    bins,
    byPhenotype: byPhenotypeObj as unknown as Readonly<
      Record<PhenotypeId, readonly PhenotypeAgeBinStats[]>
    >,
    survival,
  };
}

const SPAG_AGE_MIN = 18;
const SPAG_AGE_MAX = 104;
const SPAG_N_AGES = SPAG_AGE_MAX - SPAG_AGE_MIN + 1;

function readSlotPhenotype(
  slots: SimulatedLifeSlots,
  tivMl: number,
  pheno: PhenotypeId,
  slotIdx: number,
): number {
  switch (pheno) {
    case "mem":
      return slots.episodicOut[slotIdx] ?? Number.NaN;
    case "sem":
      return slots.semanticOut[slotIdx] ?? Number.NaN;
    case "spd":
      return slots.speedOut[slotIdx] ?? Number.NaN;
    case "exe":
      return slots.executiveOut[slotIdx] ?? Number.NaN;
    case "mot":
      return slots.motivationOut[slotIdx] ?? Number.NaN;
    case "mmse":
      return slots.mmse[slotIdx] ?? Number.NaN;
    case "cdr":
      return slots.cdrSb[slotIdx] ?? Number.NaN;
    case "wba":
      return slots.wholeBrainMl[slotIdx] ?? Number.NaN;
    case "tiv":
      return tivMl;
    case "hip":
      return slots.hippocampusMl[slotIdx] ?? Number.NaN;
    case "ctx":
      return slots.cortexMm[slotIdx] ?? Number.NaN;
    case "wmh":
      return slots.wmhMl[slotIdx] ?? Number.NaN;
    case "amy":
      return slots.amyloidCl[slotIdx] ?? Number.NaN;
    case "ptau":
      return slots.ptau217[slotIdx] ?? Number.NaN;
    case "tau":
      return slots.tauSuvr[slotIdx] ?? Number.NaN;
  }
}

export function computeWorldSpaghettiAndSd85(
  world: WorldState,
  requestedSampleSize = 500,
): {
  readonly spaghetti: WorldSpaghettiData;
  readonly sdAt85: Readonly<Record<PhenotypeId, number>>;
} {
  const pop = world.population;
  const snap = world.snapshot;
  const nPhenos = PHENOTYPE_IDS.length;
  const clampedSampleReq = Math.max(50, Math.min(2000, Math.round(requestedSampleSize)));

  // Collect strided non-childhood-death adult IDs for fast 1-year quantiles & spaghetti lines
  const adultIds: number[] = [];
  for (let i = 0; i < world.count; i++) {
    if (pop.diedInChildhood[i] !== 1) {
      adultIds.push(i);
    }
  }
  const poolTarget = Math.min(adultIds.length, Math.max(2000, clampedSampleReq));
  const poolIds = new Int32Array(poolTarget);
  const poolStride = poolTarget > 0 ? adultIds.length / poolTarget : 1;
  for (let k = 0; k < poolTarget; k++) {
    poolIds[k] = adultIds[Math.min(adultIds.length - 1, Math.floor(k * poolStride))] ?? 0;
  }

  const sampleCount = Math.min(clampedSampleReq, poolTarget);
  const sampleIndicesByPid = new Map<number, number>();
  const sampleStride = sampleCount > 0 ? poolTarget / sampleCount : 1;
  const samplePersonIds = new Int32Array(sampleCount);
  const sampleDeathAge = new Float32Array(sampleCount);
  const sampleDementiaAge = new Float32Array(sampleCount);
  const sampleStudyAge = new Int16Array(sampleCount);
  const sampleFlags = new Uint16Array(sampleCount);
  const sampleFinalScores = new Float64Array(sampleCount);
  sampleFinalScores.fill(Number.NaN);
  const values = new Float32Array(sampleCount * nPhenos * SPAG_N_AGES);
  values.fill(Number.NaN);

  for (let s = 0; s < sampleCount; s++) {
    const poolPos = Math.min(poolTarget - 1, Math.floor(s * sampleStride));
    const pid = poolIds[poolPos] ?? 0;
    samplePersonIds[s] = pid;
    sampleIndicesByPid.set(pid, s);
  }

  const superResult = classifySuperAgersNwRule(
    {
      count: world.count,
      alive: snap.aliveAtStudyYear,
      age: snap.ageAtStudyYear,
      dementia: snap.dementiaFlag,
      mem: snap.episodic,
      exe: snap.executive,
      sem: snap.semantic,
    },
    world.config.p.saThr,
  );

  const cells = SPAG_N_AGES * nPhenos;
  const aliveCount = new Uint32Array(SPAG_N_AGES);
  const countCell = new Uint32Array(cells);
  const sumCell = new Float64Array(cells);
  const sumSqCell = new Float64Array(cells);
  const sumLogCell = new Float64Array(nPhenos);
  const sumSqLogCell = new Float64Array(nPhenos);
  const countLogCell = new Uint32Array(nPhenos);
  const hist = new Uint32Array(cells * HIST_BINS);
  const phenoSpecs = PHENOTYPE_IDS.map((k) => PHENO_HIST_SPECS[k]);
  const maintScoresForCohort: number[] = [];

  replayCohortSlots(
    world,
    poolIds,
    (pid) => Math.min(SPAG_AGE_MAX, Math.ceil(pop.deathAge[pid] ?? SPAG_AGE_MAX)),
    (slots) => {
      const pid = slots.personId;
      const tiv = pop.tivMl[pid] ?? 1450;
      const deathAge = Number.isFinite(slots.deathAge) ? slots.deathAge : SPAG_AGE_MAX + 1;
      const demAge = Number.isFinite(slots.dementiaOnsetAge)
        ? slots.dementiaOnsetAge
        : Number.POSITIVE_INFINITY;
      const sIdx = sampleIndicesByPid.get(pid);

      if (sIdx !== undefined) {
        sampleDeathAge[sIdx] = Number.isFinite(slots.deathAge) ? slots.deathAge : 999;
        sampleDementiaAge[sIdx] = Number.isFinite(slots.dementiaOnsetAge)
          ? slots.dementiaOnsetAge
          : 999;
        sampleStudyAge[sIdx] =
          snap.aliveAtStudyYear[pid] === 1 ? (snap.ageAtStudyYear[pid] ?? -1) : -1;

        let flags = 0;
        const isSuper = superResult.isSuperAger[pid] === 1;
        if (isSuper) flags |= SPAGHETTI_FLAG_BITS.SUPER_AGER;
        if (
          isSuper &&
          (snap.amyloidCl[pid] ?? Number.POSITIVE_INFINITY) < A_POS_CL &&
          (snap.tauSuvr[pid] ?? 0) < T_POS_SUVR
        ) {
          flags |= SPAGHETTI_FLAG_BITS.SUPER_NO_AD;
        }
        if ((pop.apoeE4[pid] ?? 0) > 0) flags |= SPAGHETTI_FLAG_BITS.APOE_E4;
        if ((pop.amyloidOnsetAge[pid] ?? Number.POSITIVE_INFINITY) < 75) {
          flags |= SPAGHETTI_FLAG_BITS.AMY_EARLY_75;
        }
        if (demAge <= 80) flags |= SPAGHETTI_FLAG_BITS.DEM_BY_80;
        const cvOn = pop.cvRiskOnsetAge[pid] ?? Number.POSITIVE_INFINITY;
        if (cvOn <= 60 && cvOn < deathAge) flags |= SPAGHETTI_FLAG_BITS.VASC_BY_60;
        sampleFlags[sIdx] = flags;
      }

      // Check Josefsson 70..85 Maintainer qualification cleanly on simulated slots
      const s70 = 70 - AGE_MIN;
      const s75 = 75 - AGE_MIN;
      const s80 = 80 - AGE_MIN;
      const s85 = 85 - AGE_MIN;
      if (slots.slotValid[s85] === 1 && 85 <= deathAge && demAge > 85) {
        const m70 = slots.episodicOut[s70] ?? Number.NaN;
        const m75 = slots.episodicOut[s75] ?? Number.NaN;
        const m80 = slots.episodicOut[s80] ?? Number.NaN;
        const m85 = slots.episodicOut[s85] ?? Number.NaN;
        if (
          Number.isFinite(m70) &&
          Number.isFinite(m75) &&
          Number.isFinite(m80) &&
          Number.isFinite(m85)
        ) {
          const slope = (-7.5 * m70 - 2.5 * m75 + 2.5 * m80 + 7.5 * m85) / 125;
          const fs = m70 + 15 * slope;
          maintScoresForCohort.push(fs);
          if (sIdx !== undefined) {
            sampleFinalScores[sIdx] = fs;
          }
        }
      }

      for (let ai = 0; ai < SPAG_N_AGES; ai++) {
        const age = SPAG_AGE_MIN + ai;
        const slot = age - AGE_MIN;
        if (slots.slotValid[slot] !== 1 || age > deathAge) break;

        aliveCount[ai] = (aliveCount[ai] ?? 0) + 1;
        for (let pIdx = 0; pIdx < nPhenos; pIdx++) {
          const pheno = PHENOTYPE_IDS[pIdx];
          const spec = phenoSpecs[pIdx];
          if (!pheno || !spec) continue;
          const val = readSlotPhenotype(slots, tiv, pheno, slot);
          if (!Number.isFinite(val)) continue;

          if (sIdx !== undefined) {
            values[sIdx * (nPhenos * SPAG_N_AGES) + pIdx * SPAG_N_AGES + ai] = val;
          }

          const cell = ai * nPhenos + pIdx;
          countCell[cell] = (countCell[cell] ?? 0) + 1;
          sumCell[cell] = (sumCell[cell] ?? 0) + val;
          sumSqCell[cell] = (sumSqCell[cell] ?? 0) + val * val;

          if (spec.log && age >= 83 && age <= 87) {
            const lv = Math.log(Math.max(1e-6, val));
            sumLogCell[pIdx] = (sumLogCell[pIdx] ?? 0) + lv;
            sumSqLogCell[pIdx] = (sumSqLogCell[pIdx] ?? 0) + lv * lv;
            countLogCell[pIdx] = (countLogCell[pIdx] ?? 0) + 1;
          }

          const mapped = spec.log ? Math.log(Math.max(1e-6, val)) : val;
          const frac = (mapped - spec.lo) / (spec.hi - spec.lo);
          const hIdx = Math.max(0, Math.min(HIST_BINS - 1, Math.floor(frac * HIST_BINS)));
          const hSlot = cell * HIST_BINS + hIdx;
          hist[hSlot] = (hist[hSlot] ?? 0) + 1;
        }
      }
    },
  );

  // Set Josefsson Maintainer & SuperAger+Maintainer bits on sampled lives
  if (maintScoresForCohort.length >= 2) {
    let mSum = 0;
    for (const v of maintScoresForCohort) mSum += v;
    const mMean = mSum / maintScoresForCohort.length;
    let mSs = 0;
    for (const v of maintScoresForCohort) mSs += (v - mMean) * (v - mMean);
    const mSd = Math.sqrt(mSs / (maintScoresForCohort.length - 1));
    const cut = mMean + world.config.p.mtSD * mSd;
    for (let s = 0; s < sampleCount; s++) {
      const fs = sampleFinalScores[s] ?? Number.NaN;
      if (Number.isFinite(fs) && fs >= cut) {
        const cur = sampleFlags[s] ?? 0;
        let next = cur | SPAGHETTI_FLAG_BITS.MAINTAINER;
        if ((cur & SPAGHETTI_FLAG_BITS.SUPER_AGER) !== 0) {
          next |= SPAGHETTI_FLAG_BITS.SUPER_MAINT;
        }
        sampleFlags[s] = next;
      }
    }
  }

  const quantilesObj: Record<string, WorldSpaghettiQuantiles> = {};
  const sdAt85Obj: Record<string, number> = {};
  const target85Ai = 85 - SPAG_AGE_MIN;

  for (let pIdx = 0; pIdx < nPhenos; pIdx++) {
    const pheno = PHENOTYPE_IDS[pIdx];
    const spec = phenoSpecs[pIdx];
    if (!pheno || !spec) continue;

    const q02: number[] = [];
    const q10: number[] = [];
    const q50: number[] = [];
    const q90: number[] = [];
    const q98: number[] = [];
    const meanArr: number[] = [];

    for (let ai = 0; ai < SPAG_N_AGES; ai++) {
      const cell = ai * nPhenos + pIdx;
      const n = countCell[cell] ?? 0;
      const sum = sumCell[cell] ?? 0;
      meanArr.push(n > 0 ? sum / n : Number.NaN);
      q02.push(histQuantile(hist, cell * HIST_BINS, n, 0.02, spec));
      q10.push(histQuantile(hist, cell * HIST_BINS, n, 0.1, spec));
      q50.push(histQuantile(hist, cell * HIST_BINS, n, 0.5, spec));
      q90.push(histQuantile(hist, cell * HIST_BINS, n, 0.9, spec));
      q98.push(histQuantile(hist, cell * HIST_BINS, n, 0.98, spec));
    }

    quantilesObj[pheno] = { q02, q10, q50, q90, q98, mean: meanArr };

    if (spec.log) {
      const nLog = countLogCell[pIdx] ?? 0;
      const sLog = sumLogCell[pIdx] ?? 0;
      const ssLog = sumSqLogCell[pIdx] ?? 0;
      const vLog = nLog >= 2 ? Math.max(1e-6, (ssLog - (sLog * sLog) / nLog) / (nLog - 1)) : 0.25;
      sdAt85Obj[pheno] = Math.sqrt(vLog);
    } else {
      let nAcc = 0;
      let sAcc = 0;
      let ssAcc = 0;
      const exactCell = target85Ai * nPhenos + pIdx;
      const n85 = countCell[exactCell] ?? 0;
      if (n85 >= 20) {
        nAcc = n85;
        sAcc = sumCell[exactCell] ?? 0;
        ssAcc = sumSqCell[exactCell] ?? 0;
      } else {
        for (let da = -2; da <= 2; da++) {
          const c = (target85Ai + da) * nPhenos + pIdx;
          nAcc += countCell[c] ?? 0;
          sAcc += sumCell[c] ?? 0;
          ssAcc += sumSqCell[c] ?? 0;
        }
      }
      const v = nAcc >= 2 ? Math.max(1e-6, (ssAcc - (sAcc * sAcc) / nAcc) / (nAcc - 1)) : 1;
      sdAt85Obj[pheno] = Math.sqrt(v);
    }
  }

  return {
    spaghetti: {
      ageMin: SPAG_AGE_MIN,
      ageMax: SPAG_AGE_MAX,
      nAges: SPAG_N_AGES,
      phenotypes: PHENOTYPE_IDS,
      aliveCount: Array.from(aliveCount),
      quantiles: quantilesObj as unknown as Readonly<Record<PhenotypeId, WorldSpaghettiQuantiles>>,
      sampleCount,
      requestedSampleSize: clampedSampleReq,
      samplePersonIds,
      sampleDeathAge,
      sampleDementiaAge,
      sampleStudyAge,
      sampleFlags,
      values,
    },
    sdAt85: sdAt85Obj as unknown as Readonly<Record<PhenotypeId, number>>,
  };
}

const AGG_PHENO_KEYS: readonly AggregatePhenoKey[] = [
  "mem",
  "sem",
  "spd",
  "exe",
  "mot",
  "mmse",
  "cdr",
  "hip",
  "wba",
  "ctx",
  "wmh",
  "amy",
  "tau",
  "ptau",
];

const AGG_CHAIN_ORDER: readonly AggregateChainId[] = [
  "aging",
  "mets",
  "stroke",
  "ad",
  "adx",
  "late",
  "lewy",
  "ftld",
  "part",
  "sleep",
  "engage",
];

export function evaluateReferenceWomanCurves(
  world: WorldState,
  disabledChains: ReadonlySet<AggregateChainId>,
  ages: readonly number[],
): Readonly<Record<AggregatePhenoKey, readonly number[]>> {
  const baseP = world.config.p;
  const p = {
    ...baseP,
    cogFloor: 0,
    term: false,
    memDrift: 0,
    spdDrift: 0,
    exeDrift: 0,
    semDrift: 0,
    gDrift: 0,
    nLagSD: 0,
    cLagSD: 0,
    aging: disabledChains.has("aging") ? false : baseP.aging,
    mets: disabledChains.has("mets") ? false : baseP.mets,
    stroke: disabledChains.has("stroke") ? false : baseP.stroke,
    ad: disabledChains.has("ad") ? false : baseP.ad,
    adx: disabledChains.has("adx") ? false : baseP.adx,
    late: disabledChains.has("late") ? false : baseP.late,
    lewy: disabledChains.has("lewy") ? false : baseP.lewy,
    ftld: disabledChains.has("ftld") ? false : baseP.ftld,
    partRate: disabledChains.has("part") ? 0 : baseP.partRate,
    sleep: disabledChains.has("sleep") ? false : baseP.sleep,
    engage: disabledChains.has("engage") ? false : baseP.engage,
  };

  const synthConfig: WorldConfig = { ...world.config, p };
  const k = prepareWorldDerivatives(
    p,
    synthConfig.cohort,
    synthConfig.mortality ?? DEFAULT_MORTALITY_TABLE,
  );
  const store = createPopulationStore(1);
  const snap = createStudyYearSnapshot(1);

  const etiv = p.etivF;
  const hs = etiv / 1409;
  const hipRate = k.agingOn * p.hipLoss;
  const hipRef40 = Math.max(0.5, k.hip20 * Math.exp((-20 * hipRate) / 100));
  const wbSlope = Math.max(0, k.agingOn * (p.wbAge * p.sexAging));
  const bpf0 = Math.max(0.4, Math.min(0.95, p.bpf20 * (1 - (20 * wbSlope) / 100)));

  store.birthYear[0] = 1955;
  store.dayOfYear[0] = 180;
  store.sex[0] = 1;
  store.apoeGenotype[0] = 3;
  store.apoeE4[0] = 0;
  store.apoeE2[0] = 0;
  store.prs[0] = 0;
  store.rareVariant[0] = 0;
  store.rareVariantOnsetAge[0] = Number.NaN;
  store.tivMl[0] = etiv;
  store.familySes[0] = 0;
  store.childhoodAbility[0] = 0;
  store.educationLevel[0] = 2;
  store.educationYears[0] = 14;
  store.educationPropensity[0] = 0;
  store.resistance[0] = 0;
  store.resilience[0] = 0;
  store.maintenance[0] = 0;
  store.reserveZ[0] = 0;
  store.sleepTrait[0] = 0;
  store.engagementTrait[0] = 0;
  store.diedInChildhood[0] = 0;

  store.maintenanceFactor[0] = 1;
  store.resilienceBrainFactor[0] = 1;
  store.resilienceCogFactor[0] = 1;
  store.mortalityFixHr[0] = 0;
  store.wmhGrowthRate[0] = p.wmhGrow / 100;
  store.wmhTopMl[0] = Math.max(2 * p.wmhSeed, p.wmhCap);
  store.terminalPace[0] = 0;

  store.hipp20Ml[0] = k.hip20 * hs;
  store.hipp40Ml[0] = hipRef40 * hs;
  store.hippRef40Ml[0] = hipRef40;
  store.hippLossRatePct[0] = hipRate;
  store.hippKneeAge[0] = p.hipKnee;
  store.wb20Ml[0] = p.bpf20 * etiv;
  store.wb40Fraction[0] = bpf0;
  store.wb40Ml[0] = bpf0 * etiv;
  store.wbLossRatePct[0] = wbSlope;
  store.cortex40Mm[0] = p.ctxMean;
  store.wmh50Ml[0] = p.wmh50;
  store.amyloidBaseCl[0] = p.amyBase;
  store.amyloidMaxCl[0] = p.amyMax;
  store.tauBaseSuvr[0] = p.tauBase;
  store.partRateSuvr[0] = p.partRate;
  store.ptauBasePgMl[0] = p.ptauBase;
  store.episodic40[0] = 0;
  store.semantic40[0] = 0;
  store.speed40[0] = 0;
  store.executive40[0] = 0;
  store.motivation40[0] = 0;
  store.globalCog40[0] = 0;

  store.cvRiskOnsetAge[0] = p.mets ? 55 : Number.NaN;
  store.wmhOnsetAge[0] = p.mets ? 55 : Number.NaN;
  store.strokeOnsetAge[0] = p.stroke ? 68 : Number.NaN;
  store.strokeSeverity[0] = 1;
  store.lateOnsetAge[0] = p.late ? 80 : Number.NaN;
  store.lewyOnsetAge[0] = p.lewy ? 72 : Number.NaN;
  store.earlyNonAdOnsetAge[0] = p.ftld ? 62 : Number.NaN;

  if (p.ad || p.adx) {
    const aOn = 65;
    const f0 = Math.max(0.02, Math.min(0.9, (A_POS_CL - p.amyBase) / p.amyMax));
    const aMid = aOn + Math.log((f0 ** -k.aNu - 1) / k.aNuE) / p.amyK;
    const dA = Math.max(-30, Math.min(40, aOn - 70));
    const tOn = aOn + p.lag * Math.exp(-(p.lagAge / 100) * dA);
    const kT = p.tauK * p.tauFem;
    const tmax = p.tauMax;
    const tMid = tOn + Math.log(Math.max(1.0001, tmax / k.tLag) - 1) / kT;
    store.amyloidOnsetAge[0] = aOn;
    store.amyloidMidAge[0] = aMid;
    store.tauCurveOnsetAge[0] = tOn;
    store.tauRate[0] = kT;
    store.tauMaxDeltaSuvr[0] = tmax;
    store.tauMidAge[0] = tMid;
  }

  const synthWorld: WorldState = {
    ...world,
    config: synthConfig,
    count: 1,
    population: store,
    snapshot: snap,
  };
  const traj = evaluateLife(synthWorld, 0, ages, { precomputed: k });
  const out = {} as Record<AggregatePhenoKey, readonly number[]>;
  for (const key of AGG_PHENO_KEYS) {
    out[key] = Array.from(traj.byPhenotype[key]);
  }
  return out;
}

export function executeEvaluateAggregateChains(
  world: WorldState,
  requestedChains: readonly AggregateChainId[],
  sdAt85Override?: Readonly<Record<PhenotypeId, number>>,
): AggregateCausalPayload {
  const p = world.config.p;
  const worldActiveChains = AGG_CHAIN_ORDER.filter((id) => {
    switch (id) {
      case "aging":
        return p.aging;
      case "mets":
        return p.mets;
      case "stroke":
        return p.stroke;
      case "ad":
        return p.ad;
      case "adx":
        return p.adx && !p.ad;
      case "late":
        return p.late;
      case "lewy":
        return p.lewy;
      case "ftld":
        return p.ftld;
      case "part":
        return p.partRate > 0;
      case "sleep":
        return p.sleep;
      case "engage":
        return p.engage;
      default:
        return false;
    }
  });
  const activeSet = new Set(worldActiveChains);
  const selectedChains = requestedChains.filter((id) => activeSet.has(id));
  const ages: number[] = [];
  for (let a = 40; a <= 100; a++) ages.push(a);

  const withChains = evaluateReferenceWomanCurves(world, new Set(), ages);
  const withoutChains =
    selectedChains.length > 0
      ? evaluateReferenceWomanCurves(world, new Set(selectedChains), ages)
      : withChains;

  const sdAt85 = sdAt85Override ?? computeWorldSpaghettiAndSd85(world, 200).sdAt85;
  return {
    ages,
    selectedChains,
    worldActiveChains,
    cogFloor: p.cogFloor,
    sdAt85,
    withChains,
    withoutChains,
  };
}
