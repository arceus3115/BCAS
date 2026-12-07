/**
 * Empirical Reality Checks (all 12 v104 anchors) and automated scorecard regression auditing.
 * Matches exact birth cohorts, calendar windows, age bands, test reliabilities, measurement
 * error rules, and denominators from Buckner Lab v104 (`Blueprint.md` Table 1 & `v104-equations-reference.md`).
 * Strictly read-only on `WorldState`.
 */

import { A_POS_CL } from "./baseline.ts";
import { clamp } from "./math.ts";
import { computePeriodLifeTable } from "./mortality.ts";
import { normal01FromBase, prepareStreamPersonBase, StreamId } from "./prng.ts";
import { AGE_MAX, AGE_MIN, createDefaultMeasurementConfig } from "./schema.ts";
import type {
  MeasurementConfig,
  RealityCheckResult,
  RealityCheckStatus,
  ScientificBasis,
  WorldState,
} from "./types.ts";
import { replayCohortSlots, type SimulatedLifeSlots } from "./world.ts";

export type RealityCheckId =
  | "ab5059"
  | "ab8089"
  | "dem6569"
  | "dem90p"
  | "inc9094"
  | "childCog"
  | "hip3545"
  | "hip7079"
  | "med23"
  | "maint15"
  | "hmE4p"
  | "hmE4n";

export const SRC_WINDOWS = {
  hrs: 2016,
  mayo: [2008, 2017] as const,
  fraser: [1995, 2012] as const,
  life: 2023,
  betula: 1990,
  lifebrain: 2010,
} as const;

export const REALITY_CHECK_CONSTANTS = {
  earlyCohortSpan: 10,
  josSpanYears: 15,
  josWaveStepYears: 5,
  josErrSd: 0.4,
  josSidStride: 1 << 24,
  gorSpanYears: 4,
  gorHipErrMl: 0.15,
  childCogRelEarly: 0.85,
  childCogRelLate: 0.8,
} as const;

export interface RealityCheckSpec {
  readonly id: RealityCheckId;
  readonly label: string;
  readonly cohort: string;
  readonly target: string;
  readonly min: number;
  readonly max: number;
  readonly reference: number;
  readonly unit: string;
  readonly source: string;
  readonly knownPuzzle: boolean;
  readonly notes?: string;
}

export const REALITY_CHECK_SPECS: readonly RealityCheckSpec[] = [
  {
    id: "ab5059",
    label: "Amyloid+ & CU (Ages 50–59)",
    cohort: "Ages 50–59 in 2008–2017; Aβ PET >= 20 CL & CDR-SB = 0 among non-demented",
    target: "0.5% to 5.0%",
    min: 0.5,
    max: 5.0,
    reference: 2.7,
    unit: "%",
    source: "Roberts et al. (2018), MCSA",
    knownPuzzle: false,
  },
  {
    id: "ab8089",
    label: "Amyloid+ & CU (Ages 80–89)",
    cohort: "Ages 80–89 in 2008–2017; Aβ PET >= 20 CL & CDR-SB = 0 among non-demented",
    target: "33.0% to 50.0%",
    min: 33.0,
    max: 50.0,
    reference: 41.3,
    unit: "%",
    source: "Roberts et al. (2018), MCSA",
    knownPuzzle: false,
  },
  {
    id: "dem6569",
    label: "Dementia Prevalence (Ages 65–69)",
    cohort: "Ages 65–69 in 2016 (births 1947–1951); all alive",
    target: "1.0% to 4.0%",
    min: 1.0,
    max: 4.0,
    reference: 3.0,
    unit: "%",
    source: "Manly et al. (2022), HRS / HCAP",
    knownPuzzle: true,
    notes:
      "Underpredicted (~0.72%) under v104 defaults without clinical stroke, Lewy body, or early-onset non-AD chains; passes inside 1.0%–4.0% when those empirically anchored mechanisms are enabled in v105 (schema v20).",
  },
  {
    id: "dem90p",
    label: "Dementia Prevalence (Ages 90+)",
    cohort: "Ages 90+ in earliest 10 birth years (1926–1935); all alive",
    target: "28.0% to 43.0%",
    min: 28.0,
    max: 43.0,
    reference: 35.0,
    unit: "%",
    source: "Manly et al. (2022), HRS / HCAP",
    knownPuzzle: false,
  },
  {
    id: "inc9094",
    label: "New Dementia Incidence (Ages 90–94)",
    cohort: "Ages 90–94 in earliest 10 birth years (1926–1935); 1 - exp(-rate)",
    target: "9.0% to 17.0%/yr",
    min: 9.0,
    max: 17.0,
    reference: 11.9,
    unit: "%/yr",
    source: "Corrada et al. (2010), The 90+ Study",
    knownPuzzle: false,
  },
  {
    id: "childCog",
    label: "Childhood Ability -> Late-Life Cog (r)",
    cohort:
      "Ages 77–81 in earliest 10 birth years (1926–1935), non-demented; reliabilities 0.85 & 0.80",
    target: "0.55 to 0.75",
    min: 0.55,
    max: 0.75,
    reference: 0.66,
    unit: "r",
    source: "Gow et al. (2011), LBC1921",
    knownPuzzle: false,
  },
  {
    id: "hip3545",
    label: "Hippocampal Volume Loss (Ages 35–45)",
    cohort: "Non-demented, ages 35–45 in 1995–2012",
    target: "0.20% to 0.60%/yr",
    min: 0.2,
    max: 0.6,
    reference: 0.38,
    unit: "%/yr",
    source: "Fraser et al. (2015), Meta-analysis",
    knownPuzzle: false,
  },
  {
    id: "hip7079",
    label: "Hippocampal Volume Loss (Ages 70–79)",
    cohort: "Non-demented, ages 70–79 in 1995–2012",
    target: "0.80% to 1.50%/yr",
    min: 0.8,
    max: 1.5,
    reference: 1.12,
    unit: "%/yr",
    source: "Fraser et al. (2015), Meta-analysis",
    knownPuzzle: false,
  },
  {
    id: "med23",
    label: "Median Age at Death (Reaching 40)",
    cohort: "Calendar year 2023 period life table, survival from age 40",
    target: "80.0 to 86.0 yrs",
    min: 80.0,
    max: 86.0,
    reference: 83.0,
    unit: "yrs",
    source: "SSA (2026), 2023 Period Table",
    knownPuzzle: false,
  },
  {
    id: "maint15",
    label: "Memory Maintainers over 15 Years",
    cohort:
      "Ages 35–85 in 1990 (+ 1926–1935 stand-ins), 4 waves q5y, Josefsson rule with 0.4 SD error",
    target: "15.0% to 21.0%",
    min: 15.0,
    max: 21.0,
    reference: 18.0,
    unit: "%",
    source: "Josefsson et al. (2012), Betula",
    knownPuzzle: false,
  },
  {
    id: "hmE4p",
    label: "Delta Hippocampus vs Delta Memory (APOE e4+)",
    cohort: "Non-demented e4+, ages 55–84 in 2010 & 2014, partial r | age0, sex with error",
    target: "0.06 to 0.35",
    min: 0.06,
    max: 0.35,
    reference: 0.21,
    unit: "r",
    source: "Gorbach et al. (2020), Lifebrain",
    knownPuzzle: false,
  },
  {
    id: "hmE4n",
    label: "Delta Hippocampus vs Delta Memory (APOE e4-)",
    cohort: "Non-demented e4-, ages 55–84 in 2010 & 2014, partial r | age0, sex with error",
    target: "-0.02 to 0.16",
    min: -0.02,
    max: 0.16,
    reference: 0.07,
    unit: "r",
    source: "Gorbach et al. (2020), Lifebrain",
    knownPuzzle: false,
  },
];

export interface RealityCheckEntry extends RealityCheckResult {
  readonly id: string;
  readonly min: number;
  readonly max: number;
  readonly reference: number;
  readonly cohort: string;
  readonly sampleSize: number;
  readonly knownPuzzle: boolean;
  readonly basis?: ScientificBasis | undefined;
  readonly isCustom?: boolean | undefined;
}

export type RealityCheckScorecardMap = Readonly<Record<RealityCheckId, RealityCheckEntry>> &
  Readonly<Record<string, RealityCheckEntry | undefined>>;

export interface RealityCheckScorecard {
  readonly seed: number;
  readonly count: number;
  readonly studyYear: number;
  readonly elapsedMs: number;
  readonly passCount: number;
  readonly totalCount: number;
  readonly checks: readonly RealityCheckEntry[];
  readonly byId: RealityCheckScorecardMap;
}

export interface RealityCheckObservation {
  readonly value: number | null;
  readonly sampleSize: number;
}

export interface RealityCheckPlugin {
  readonly id: string;
  readonly label: string;
  readonly cohort: string;
  readonly target: string;
  readonly min: number;
  readonly max: number;
  readonly reference: number;
  readonly unit: string;
  readonly source: string;
  readonly basis: ScientificBasis;
  readonly knownPuzzle?: boolean | undefined;
  readonly notes?: string | undefined;
  readonly isCustom?: boolean | undefined;
  evaluate(world: WorldState, measureConfig: MeasurementConfig): RealityCheckObservation;
}

export interface EvaluateRealityChecksOptions {
  readonly measureConfig?: MeasurementConfig | undefined;
  readonly registry?: RealityCheckRegistry | undefined;
  readonly extraChecks?: readonly RealityCheckPlugin[] | undefined;
}

export interface DiffScorecardsOptions {
  /** Optional absolute delta threshold above which a numeric shift is flagged as a value regression. */
  readonly maxDelta?: number;
  /** Optional per-check numeric delta overrides. */
  readonly maxDeltaById?: Partial<Record<string, number>>;
}

export type RealityCheckDiffTransition =
  | "unchanged_pass"
  | "unchanged_fail"
  | "improved"
  | "regressed"
  | "added_pass"
  | "added_fail";

export interface RealityCheckDiffItem {
  readonly id: string;
  readonly label: string;
  readonly baselineValue: number | null;
  readonly candidateValue: number | null;
  readonly delta: number | null;
  readonly absDelta: number | null;
  readonly baselineInRange: boolean;
  readonly candidateInRange: boolean;
  readonly transition: RealityCheckDiffTransition;
  readonly regressed: boolean;
  readonly improved: boolean;
  readonly reason: string | null;
}

const CORE_REALITY_CHECK_ID_SET: ReadonlySet<string> = new Set(
  REALITY_CHECK_SPECS.map((s) => s.id),
);

/**
 * Author a custom lab `RealityCheckPlugin` with explicit empirical/assumption grounding.
 */
export function defineRealityCheck(spec: Omit<RealityCheckPlugin, "isCustom">): RealityCheckPlugin {
  if (!spec.id || spec.id.trim().length === 0) {
    throw new RangeError("Reality check id must be a non-empty string.");
  }
  if (!spec.unit || spec.unit.trim().length === 0) {
    throw new RangeError(`Reality check "${spec.id}" must declare a non-empty unit.`);
  }
  if (!Number.isFinite(spec.min) || !Number.isFinite(spec.max) || spec.min > spec.max) {
    throw new RangeError(
      `Reality check "${spec.id}" must have finite min <= max (got [${spec.min}, ${spec.max}]).`,
    );
  }
  if (spec.basis === "empirical" && (!spec.source || spec.source.trim().length === 0)) {
    throw new RangeError(`Empirical reality check "${spec.id}" must provide a source citation.`);
  }
  return {
    ...spec,
    isCustom: true,
  };
}

/**
 * Registry of built-in and custom empirical Reality Check plugins.
 */
export class RealityCheckRegistry {
  private readonly plugins = new Map<string, RealityCheckPlugin>();

  register(plugin: RealityCheckPlugin, options?: { readonly replace?: boolean }): this {
    if (!plugin.id || plugin.id.trim().length === 0) {
      throw new RangeError("Reality check id must be a non-empty string.");
    }
    if (this.plugins.has(plugin.id) && options?.replace !== true) {
      throw new Error(`Reality check "${plugin.id}" is already registered.`);
    }
    this.plugins.set(plugin.id, plugin);
    return this;
  }

  has(id: string): boolean {
    return this.plugins.has(id);
  }

  get(id: string): RealityCheckPlugin | undefined {
    return this.plugins.get(id);
  }

  list(): readonly RealityCheckPlugin[] {
    return [...this.plugins.values()];
  }
}

export function createDefaultRealityCheckRegistry(): RealityCheckRegistry {
  const registry = new RealityCheckRegistry();
  for (const spec of REALITY_CHECK_SPECS) {
    registry.register({
      ...spec,
      basis: "empirical",
      isCustom: false,
      evaluate(world: WorldState, measureConfig: MeasurementConfig): RealityCheckObservation {
        return evaluateCoreRealityChecks(world, measureConfig)[spec.id];
      },
    });
  }
  return registry;
}

export interface ScorecardDiff {
  readonly hasRegressions: boolean;
  readonly baselinePassCount: number;
  readonly candidatePassCount: number;
  readonly regressions: readonly RealityCheckDiffItem[];
  readonly improvements: readonly RealityCheckDiffItem[];
  readonly items: readonly RealityCheckDiffItem[];
  readonly summary: string;
}

interface PearsonAccumulator {
  n: number;
  sumX: number;
  sumY: number;
  sumXX: number;
  sumYY: number;
  sumXY: number;
}

function createPearsonAcc(): PearsonAccumulator {
  return { n: 0, sumX: 0, sumY: 0, sumXX: 0, sumYY: 0, sumXY: 0 };
}

function addPearson(acc: PearsonAccumulator, x: number, y: number): void {
  acc.n++;
  acc.sumX += x;
  acc.sumY += y;
  acc.sumXX += x * x;
  acc.sumYY += y * y;
  acc.sumXY += x * y;
}

function finalizePearson(acc: PearsonAccumulator): number | null {
  if (acc.n < 3) return null;
  const n = acc.n;
  const num = n * acc.sumXY - acc.sumX * acc.sumY;
  const denX = n * acc.sumXX - acc.sumX * acc.sumX;
  const denY = n * acc.sumYY - acc.sumY * acc.sumY;
  if (denX <= 0 || denY <= 0) return null;
  return num / Math.sqrt(denX * denY);
}

interface PartialCorrAccumulator {
  readonly dMem: number[];
  readonly dHip: number[];
  readonly age0: number[];
  readonly sex: number[];
}

function createPartialCorrAcc(): PartialCorrAccumulator {
  return { dMem: [], dHip: [], age0: [], sex: [] };
}

function addPartialObs(
  acc: PartialCorrAccumulator,
  dMem: number,
  dHip: number,
  age0: number,
  sex: number,
): void {
  acc.dMem.push(dMem);
  acc.dHip.push(dHip);
  acc.age0.push(age0);
  acc.sex.push(sex);
}

/** Compute partial Pearson correlation `r(dMem, dHip | age0, sex)` via 2-covariate OLS residualization. */
function finalizePartialCorr(acc: PartialCorrAccumulator): number | null {
  const n = acc.dMem.length;
  if (n < 5) return null;

  let mX = 0;
  let mY = 0;
  let mA = 0;
  let mS = 0;
  for (let i = 0; i < n; i++) {
    mX += acc.dMem[i] ?? 0;
    mY += acc.dHip[i] ?? 0;
    mA += acc.age0[i] ?? 0;
    mS += acc.sex[i] ?? 0;
  }
  mX /= n;
  mY /= n;
  mA /= n;
  mS /= n;

  let sAA = 0;
  let sAS = 0;
  let sSS = 0;
  let sAX = 0;
  let sSX = 0;
  let sAY = 0;
  let sSY = 0;

  for (let i = 0; i < n; i++) {
    const a = (acc.age0[i] ?? 0) - mA;
    const s = (acc.sex[i] ?? 0) - mS;
    const x = (acc.dMem[i] ?? 0) - mX;
    const y = (acc.dHip[i] ?? 0) - mY;
    sAA += a * a;
    sAS += a * s;
    sSS += s * s;
    sAX += a * x;
    sSX += s * x;
    sAY += a * y;
    sSY += s * y;
  }

  let bxA = 0;
  let bxS = 0;
  let byA = 0;
  let byS = 0;
  const det = sAA * sSS - sAS * sAS;
  if (det > 1e-12) {
    bxA = (sSS * sAX - sAS * sSX) / det;
    bxS = (sAA * sSX - sAS * sAX) / det;
    byA = (sSS * sAY - sAS * sSY) / det;
    byS = (sAA * sSY - sAS * sAY) / det;
  } else if (sAA > 1e-12) {
    bxA = sAX / sAA;
    byA = sAY / sAA;
  } else if (sSS > 1e-12) {
    bxS = sSX / sSS;
    byS = sSY / sSS;
  }

  let sumRR = 0;
  let sumXX = 0;
  let sumYY = 0;
  for (let i = 0; i < n; i++) {
    const a = (acc.age0[i] ?? 0) - mA;
    const s = (acc.sex[i] ?? 0) - mS;
    const x = (acc.dMem[i] ?? 0) - mX;
    const y = (acc.dHip[i] ?? 0) - mY;
    const rx = x - bxA * a - bxS * s;
    const ry = y - byA * a - byS * s;
    sumRR += rx * ry;
    sumXX += rx * rx;
    sumYY += ry * ry;
  }

  if (sumXX <= 0 || sumYY <= 0) return null;
  return sumRR / Math.sqrt(sumXX * sumYY);
}

interface JosefssonCohortBucket {
  y0SumAll: number;
  nAll: number;
  slopeSumGe2: number;
  nGe2: number;
  readonly fsByPattern: readonly [number[], number[], number[]];
}

function createJosefssonBucket(): JosefssonCohortBucket {
  return {
    y0SumAll: 0,
    nAll: 0,
    slopeSumGe2: 0,
    nGe2: 0,
    fsByPattern: [[], [], []],
  };
}

function isAliveAtIntegerAge(slots: SimulatedLifeSlots, age: number): boolean {
  if (age < slots.ageMin || age > slots.maxAgeSimulated) return false;
  const slot = age - slots.ageMin;
  return slots.slotValid[slot] === 1 && age <= slots.deathAge;
}

function evaluateCoreRealityChecks(
  world: WorldState,
  measureConfig: MeasurementConfig,
): Record<RealityCheckId, RealityCheckObservation> {
  const p = world.config.p;
  const pop = world.population;
  const count = world.count;
  const seed = world.seed;

  const earlyMin = p.birthMin;
  const earlyMax = Math.min(p.birthMax, p.birthMin + REALITY_CHECK_CONSTANTS.earlyCohortSpan - 1);
  const earlyCount = Math.max(1, earlyMax - earlyMin + 1);

  const memErr = measureConfig.mem.err;
  const hipErr = measureConfig.hip.err;

  // Build union of personIds that need historical replay + per-person [minAge, maxAge] required
  const replayIds: number[] = [];
  const maxAgeByPerson = new Uint8Array(count);
  const minAgeByPerson = new Uint8Array(count);

  const betulaYear = SRC_WINDOWS.betula;
  const betulaMinRealBirth = betulaYear - 85;
  const betulaMaxRealBirth = betulaYear - 35;
  const firstMissingBaseAge = betulaYear - earlyMin + 1;
  const earlyMinNeed = Math.min(
    77,
    firstMissingBaseAge >= 35 && firstMissingBaseAge <= 85 ? firstMissingBaseAge : 77,
  );

  for (let i = 0; i < count; i++) {
    if (pop.diedInChildhood[i] === 1) continue;
    const b = pop.birthYear[i] ?? 2000;
    let maxNeed = 0;
    let minNeed = AGE_MAX;

    // #1 ab5059: 2008..2017 ages 50..59
    if (b >= SRC_WINDOWS.mayo[0] - 59 && b <= SRC_WINDOWS.mayo[1] - 50) {
      maxNeed = Math.max(maxNeed, Math.min(59, SRC_WINDOWS.mayo[1] - b));
      minNeed = Math.min(minNeed, Math.max(50, SRC_WINDOWS.mayo[0] - b));
    }
    // #2 ab8089: 2008..2017 ages 80..89
    if (b >= SRC_WINDOWS.mayo[0] - 89 && b <= SRC_WINDOWS.mayo[1] - 80) {
      maxNeed = Math.max(maxNeed, Math.min(89, SRC_WINDOWS.mayo[1] - b));
      minNeed = Math.min(minNeed, Math.max(80, SRC_WINDOWS.mayo[0] - b));
    }
    // #3 dem6569: 2016 ages 65..69 (1947..1951)
    if (b >= SRC_WINDOWS.hrs - 69 && b <= SRC_WINDOWS.hrs - 65) {
      maxNeed = Math.max(maxNeed, SRC_WINDOWS.hrs - b);
      minNeed = Math.min(minNeed, SRC_WINDOWS.hrs - b);
    }
    // #4, #5, #6: earliest 10 birth years (`1926..1935`) up to 110
    if (b >= earlyMin && b <= earlyMax) {
      maxNeed = Math.max(maxNeed, AGE_MAX);
      minNeed = Math.min(minNeed, earlyMinNeed);
    }
    // #7 hip3545: 1995..2012 ages 35..45 (reads a - 1)
    if (b >= SRC_WINDOWS.fraser[0] - 45 && b <= SRC_WINDOWS.fraser[1] - 35) {
      maxNeed = Math.max(maxNeed, Math.min(45, SRC_WINDOWS.fraser[1] - b));
      minNeed = Math.min(minNeed, Math.max(35, SRC_WINDOWS.fraser[0] - b) - 1);
    }
    // #8 hip7079: 1995..2012 ages 70..79 (reads a - 1)
    if (b >= SRC_WINDOWS.fraser[0] - 79 && b <= SRC_WINDOWS.fraser[1] - 70) {
      maxNeed = Math.max(maxNeed, Math.min(79, SRC_WINDOWS.fraser[1] - b));
      minNeed = Math.min(minNeed, Math.max(70, SRC_WINDOWS.fraser[0] - b) - 1);
    }
    // #10 maint15: 1990 ages 35..85 (+ early stand-ins already covered up to AGE_MAX above)
    if (b >= betulaMinRealBirth && b <= betulaMaxRealBirth) {
      maxNeed = Math.max(
        maxNeed,
        Math.min(AGE_MAX, betulaYear - b + REALITY_CHECK_CONSTANTS.josSpanYears),
      );
      minNeed = Math.min(minNeed, betulaYear - b);
    }
    // #11 & #12 hmE4p / hmE4n: 2010 & 2014, ages 55..90 in 2010
    if (b >= SRC_WINDOWS.lifebrain - 90 && b <= SRC_WINDOWS.lifebrain - 55) {
      maxNeed = Math.max(
        maxNeed,
        Math.min(AGE_MAX, SRC_WINDOWS.lifebrain - b + REALITY_CHECK_CONSTANTS.gorSpanYears),
      );
      minNeed = Math.min(minNeed, SRC_WINDOWS.lifebrain - b);
    }

    if (maxNeed >= AGE_MIN) {
      const clampedMax = Math.min(AGE_MAX, maxNeed);
      maxAgeByPerson[i] = clampedMax;
      minAgeByPerson[i] = clamp(minNeed, AGE_MIN, clampedMax);
      replayIds.push(i);
    }
  }

  // Accumulators for Checks 1..12
  let ab5059Num = 0;
  let ab5059Den = 0;
  let ab8089Num = 0;
  let ab8089Den = 0;
  let dem6569Num = 0;
  let dem6569Den = 0;
  let dem90Num = 0;
  let dem90Den = 0;
  let inc9094New = 0;
  let inc9094Py = 0;
  const childCogAcc = createPearsonAcc();
  let hip3545Sum = 0;
  let hip3545Den = 0;
  let hip7079Sum = 0;
  let hip7079Den = 0;

  // Check #10 Josefsson 15-year cohorts (10 5-year cohorts: 35-39 .. 80-85)
  const josBuckets: JosefssonCohortBucket[] = Array.from({ length: 10 }, () =>
    createJosefssonBucket(),
  );
  // Precompute which baseline ages each birth year in `earlyMin..earlyMax` stands in for
  const josStandInAgesByOffset: number[][] = Array.from({ length: earlyCount }, () => []);
  for (let a0 = firstMissingBaseAge; a0 <= 85; a0++) {
    if (a0 < 35) continue;
    const offset = (a0 - firstMissingBaseAge) % earlyCount;
    josStandInAgesByOffset[offset]?.push(a0);
  }

  // Checks #11 & #12 Gorbach partial correlations
  const gorE4Pos = createPartialCorrAcc();
  const gorE4Neg = createPartialCorrAcc();

  const recordJosefssonEntry = (
    slots: SimulatedLifeSlots,
    personId: number,
    a0: number,
    standInSlot: number,
  ): void => {
    if (!isAliveAtIntegerAge(slots, a0)) return;
    const s0 = a0 - AGE_MIN;
    if (slots.dementiaFlag[s0] === 1) return;

    const cohortIdx = Math.min(9, Math.floor((a0 - 35) / 5));
    const bucket = josBuckets[cohortIdx];
    if (!bucket) return;

    const sid = personId + standInSlot * REALITY_CHECK_CONSTANTS.josSidStride;
    const sidBase = memErr > 0 ? prepareStreamPersonBase(seed, StreamId.REALITY_CHECKS, sid) : 0;
    const y0 =
      (slots.episodicOut[s0] ?? 0) + (memErr > 0 ? memErr * normal01FromBase(sidBase, 0) : 0);

    bucket.y0SumAll += y0;
    bucket.nAll++;

    let nw = 1;
    let y1 = y0;
    let y2 = y0;
    let y3 = y0;
    for (let w = 1; w <= 3; w++) {
      const aw = a0 + w * REALITY_CHECK_CONSTANTS.josWaveStepYears;
      if (!isAliveAtIntegerAge(slots, aw)) break;
      const sw = aw - AGE_MIN;
      const yw =
        (slots.episodicOut[sw] ?? 0) + (memErr > 0 ? memErr * normal01FromBase(sidBase, w) : 0);
      if (w === 1) y1 = yw;
      else if (w === 2) y2 = yw;
      else y3 = yw;
      nw++;
    }

    if (nw < 2) return;

    let slope = 0;
    if (nw === 2) {
      slope = (y1 - y0) / 5;
    } else if (nw === 3) {
      slope = (y2 - y0) / 10;
    } else {
      slope = (-7.5 * y0 - 2.5 * y1 + 2.5 * y2 + 7.5 * y3) / 125;
    }

    const fs = y0 + REALITY_CHECK_CONSTANTS.josSpanYears * slope;
    const patIdx = nw - 2;
    bucket.slopeSumGe2 += slope;
    bucket.nGe2++;
    bucket.fsByPattern[patIdx]?.push(fs);
  };

  replayCohortSlots(
    world,
    replayIds,
    (id) => maxAgeByPerson[id] ?? AGE_MIN,
    (slots) => {
      const i = slots.personId;
      const b = pop.birthYear[i] ?? 2000;
      const isEarly = b >= earlyMin && b <= earlyMax;

      // #1 ab5059: 2008..2017 ages 50..59, !dem
      const may50Lo = Math.max(50, SRC_WINDOWS.mayo[0] - b);
      const may50Hi = Math.min(59, SRC_WINDOWS.mayo[1] - b);
      for (let a = may50Lo; a <= may50Hi; a++) {
        if (!isAliveAtIntegerAge(slots, a)) break;
        const s = a - AGE_MIN;
        if (slots.dementiaFlag[s] === 1) continue;
        ab5059Den++;
        if ((slots.amyloidCl[s] ?? -999) >= A_POS_CL && (slots.cdrSb[s] ?? 99) === 0) {
          ab5059Num++;
        }
      }

      // #2 ab8089: 2008..2017 ages 80..89, !dem
      const may80Lo = Math.max(80, SRC_WINDOWS.mayo[0] - b);
      const may80Hi = Math.min(89, SRC_WINDOWS.mayo[1] - b);
      for (let a = may80Lo; a <= may80Hi; a++) {
        if (!isAliveAtIntegerAge(slots, a)) break;
        const s = a - AGE_MIN;
        if (slots.dementiaFlag[s] === 1) continue;
        ab8089Den++;
        if ((slots.amyloidCl[s] ?? -999) >= A_POS_CL && (slots.cdrSb[s] ?? 99) === 0) {
          ab8089Num++;
        }
      }

      // #3 dem6569: 2016 ages 65..69
      const age2016 = SRC_WINDOWS.hrs - b;
      if (age2016 >= 65 && age2016 <= 69 && isAliveAtIntegerAge(slots, age2016)) {
        dem6569Den++;
        if (slots.dementiaFlag[age2016 - AGE_MIN] === 1) {
          dem6569Num++;
        }
      }

      // #4 dem90p, #5 inc9094, #6 childCog (earliest 10 birth years)
      if (isEarly) {
        // #4 dem90p: ages 90+ across alive person-years
        for (let a = 90; a <= AGE_MAX; a++) {
          if (!isAliveAtIntegerAge(slots, a)) break;
          dem90Den++;
          if (slots.dementiaFlag[a - AGE_MIN] === 1) {
            dem90Num++;
          }
        }

        // #5 inc9094: ages 90..94 new dementia among !pDem at risk
        for (let a = 90; a <= 94; a++) {
          if (!isAliveAtIntegerAge(slots, a - 1)) break;
          if (slots.dementiaFlag[a - 1 - AGE_MIN] === 1) break;
          if (isAliveAtIntegerAge(slots, a)) {
            inc9094Py += 1;
            if (slots.dementiaFlag[a - AGE_MIN] === 1) {
              inc9094New++;
            }
          } else {
            const fracPy = Math.max(0, slots.deathAge - (a - 1));
            inc9094Py += fracPy;
            break;
          }
        }

        // #6 childCog: ages 77..81, !dem
        const abil = pop.childhoodAbility[i] ?? 0;
        for (let a = 77; a <= 81; a++) {
          if (!isAliveAtIntegerAge(slots, a)) break;
          const s = a - AGE_MIN;
          if (slots.dementiaFlag[s] === 1) continue;
          addPearson(childCogAcc, abil, slots.globalCog[s] ?? 0);
        }
      }

      // #7 hip3545: 1995..2012 ages 35..45, !pDem
      const fr35Lo = Math.max(35, SRC_WINDOWS.fraser[0] - b);
      const fr35Hi = Math.min(45, SRC_WINDOWS.fraser[1] - b);
      for (let a = fr35Lo; a <= fr35Hi; a++) {
        if (!isAliveAtIntegerAge(slots, a - 1) || !isAliveAtIntegerAge(slots, a)) break;
        const sPrev = a - 1 - AGE_MIN;
        const sCurr = a - AGE_MIN;
        if (slots.dementiaFlag[sPrev] === 1) break;
        const hPrev = slots.hippocampusMl[sPrev] ?? 0;
        const hCurr = slots.hippocampusMl[sCurr] ?? 0;
        if (hPrev > 0) {
          hip3545Sum += (100 * (hPrev - hCurr)) / hPrev;
          hip3545Den++;
        }
      }

      // #8 hip7079: 1995..2012 ages 70..79, !pDem
      const fr70Lo = Math.max(70, SRC_WINDOWS.fraser[0] - b);
      const fr70Hi = Math.min(79, SRC_WINDOWS.fraser[1] - b);
      for (let a = fr70Lo; a <= fr70Hi; a++) {
        if (!isAliveAtIntegerAge(slots, a - 1) || !isAliveAtIntegerAge(slots, a)) break;
        const sPrev = a - 1 - AGE_MIN;
        const sCurr = a - AGE_MIN;
        if (slots.dementiaFlag[sPrev] === 1) break;
        const hPrev = slots.hippocampusMl[sPrev] ?? 0;
        const hCurr = slots.hippocampusMl[sCurr] ?? 0;
        if (hPrev > 0) {
          hip7079Sum += (100 * (hPrev - hCurr)) / hPrev;
          hip7079Den++;
        }
      }

      // #10 maint15: 1990 ages 35..85 (+ early stand-ins)
      const realAge1990 = betulaYear - b;
      if (realAge1990 >= 35 && realAge1990 <= 85) {
        recordJosefssonEntry(slots, i, realAge1990, 0);
      }
      if (isEarly) {
        const standInAges = josStandInAgesByOffset[b - earlyMin];
        if (standInAges) {
          for (let k = 0; k < standInAges.length; k++) {
            const standAge = standInAges[k];
            if (standAge !== undefined) {
              recordJosefssonEntry(slots, i, standAge, k + 1);
            }
          }
        }
      }

      // #11 & #12 hmE4p / hmE4n: 2010 & 2014, ages 55..90 in 2010, !dem at both
      const age2010 = SRC_WINDOWS.lifebrain - b;
      const age2014 = age2010 + REALITY_CHECK_CONSTANTS.gorSpanYears;
      if (
        age2010 >= 55 &&
        age2010 <= 90 &&
        isAliveAtIntegerAge(slots, age2010) &&
        isAliveAtIntegerAge(slots, age2014)
      ) {
        const s0 = age2010 - AGE_MIN;
        const s1 = age2014 - AGE_MIN;
        if (slots.dementiaFlag[s0] !== 1 && slots.dementiaFlag[s1] !== 1) {
          const rcBase =
            memErr > 0 || hipErr > 0
              ? prepareStreamPersonBase(seed, StreamId.REALITY_CHECKS, i)
              : 0;
          const m0 =
            (slots.episodicOut[s0] ?? 0) + (memErr > 0 ? memErr * normal01FromBase(rcBase, 10) : 0);
          const m1 =
            (slots.episodicOut[s1] ?? 0) + (memErr > 0 ? memErr * normal01FromBase(rcBase, 11) : 0);
          const h0 =
            (slots.hippocampusMl[s0] ?? 0) +
            (hipErr > 0 ? hipErr * normal01FromBase(rcBase, 12) : 0);
          const h1 =
            (slots.hippocampusMl[s1] ?? 0) +
            (hipErr > 0 ? hipErr * normal01FromBase(rcBase, 13) : 0);
          const dMem = (m1 - m0) / REALITY_CHECK_CONSTANTS.gorSpanYears;
          const dHip = (h1 - h0) / REALITY_CHECK_CONSTANTS.gorSpanYears;
          const targetAcc = (pop.apoeE4[i] ?? 0) > 0 ? gorE4Pos : gorE4Neg;
          addPartialObs(targetAcc, dMem, dHip, age2010, pop.sex[i] ?? 0);
        }
      }
    },
    {
      minAgeFn: (id) => minAgeByPerson[id] ?? AGE_MIN,
      realityChecksFastPath: true,
    },
  );

  // Check #9 med23 (2023 SSA period life table from age 40)
  const lt23 = computePeriodLifeTable(pop, {
    referenceYear: SRC_WINDOWS.life,
    anchorAge: 40,
  });

  // Finalize Check #10 Josefsson maintainers:
  // Pool within-pattern variance across age cohorts for each dropout pattern `p in {2, 3, 4}`,
  // matching `insights.json` ("estimates the SD within each dropout pattern") and v104 `josClass`.
  let josMaintCount = 0;
  let josGe2Total = 0;
  const patSs = [0, 0, 0];
  const patDf = [0, 0, 0];
  for (let c = 0; c < josBuckets.length; c++) {
    const bucket = josBuckets[c];
    if (!bucket || bucket.nGe2 === 0) continue;
    for (let pat = 0; pat < 3; pat++) {
      const fsArr = bucket.fsByPattern[pat];
      if (!fsArr || fsArr.length < 2) continue;
      let sum = 0;
      for (let j = 0; j < fsArr.length; j++) sum += fsArr[j] ?? 0;
      const mean = sum / fsArr.length;
      let ss = 0;
      for (let j = 0; j < fsArr.length; j++) {
        const d = (fsArr[j] ?? 0) - mean;
        ss += d * d;
      }
      patSs[pat] = (patSs[pat] ?? 0) + ss;
      patDf[pat] = (patDf[pat] ?? 0) + (fsArr.length - 1);
    }
  }
  const patSd = [
    (patDf[0] ?? 0) > 0 ? Math.sqrt((patSs[0] ?? 0) / (patDf[0] ?? 1)) : 0,
    (patDf[1] ?? 0) > 0 ? Math.sqrt((patSs[1] ?? 0) / (patDf[1] ?? 1)) : 0,
    (patDf[2] ?? 0) > 0 ? Math.sqrt((patSs[2] ?? 0) / (patDf[2] ?? 1)) : 0,
  ] as const;

  for (let c = 0; c < josBuckets.length; c++) {
    const bucket = josBuckets[c];
    if (!bucket || bucket.nAll === 0 || bucket.nGe2 === 0) continue;

    const y0BarAll = bucket.y0SumAll / bucket.nAll;
    const slopeBarGe2 = bucket.slopeSumGe2 / bucket.nGe2;
    const afs = y0BarAll + REALITY_CHECK_CONSTANTS.josSpanYears * slopeBarGe2;
    josGe2Total += bucket.nGe2;

    for (let pat = 0; pat < 3; pat++) {
      const fsArr = bucket.fsByPattern[pat];
      const sd = patSd[pat] ?? 0;
      if (!fsArr || sd <= 0) continue;
      const cut = p.mtSD * sd;
      for (let j = 0; j < fsArr.length; j++) {
        if ((fsArr[j] ?? Number.NEGATIVE_INFINITY) - afs >= cut) {
          josMaintCount++;
        }
      }
    }
  }

  const rawChildCog = finalizePearson(childCogAcc);
  const relAtten = Math.sqrt(
    REALITY_CHECK_CONSTANTS.childCogRelEarly * REALITY_CHECK_CONSTANTS.childCogRelLate,
  );

  const values: Record<RealityCheckId, { value: number | null; sampleSize: number }> = {
    ab5059: {
      value: ab5059Den > 0 ? (100 * ab5059Num) / ab5059Den : null,
      sampleSize: ab5059Den,
    },
    ab8089: {
      value: ab8089Den > 0 ? (100 * ab8089Num) / ab8089Den : null,
      sampleSize: ab8089Den,
    },
    dem6569: {
      value: dem6569Den > 0 ? (100 * dem6569Num) / dem6569Den : null,
      sampleSize: dem6569Den,
    },
    dem90p: {
      value: dem90Den > 0 ? (100 * dem90Num) / dem90Den : null,
      sampleSize: dem90Den,
    },
    inc9094: {
      value: inc9094Py > 0 ? 100 * (1 - Math.exp(-inc9094New / inc9094Py)) : null,
      sampleSize: Math.round(inc9094Py),
    },
    childCog: {
      value: rawChildCog !== null ? rawChildCog * relAtten : null,
      sampleSize: childCogAcc.n,
    },
    hip3545: {
      value: hip3545Den > 0 ? hip3545Sum / hip3545Den : null,
      sampleSize: hip3545Den,
    },
    hip7079: {
      value: hip7079Den > 0 ? hip7079Sum / hip7079Den : null,
      sampleSize: hip7079Den,
    },
    med23: {
      value: Number.isFinite(lt23.medianAgeAtDeathAll) ? lt23.medianAgeAtDeathAll : null,
      sampleSize: lt23.rowsAll.reduce((acc, row) => acc + row.nAtRisk, 0),
    },
    maint15: {
      value: josGe2Total > 0 ? (100 * josMaintCount) / josGe2Total : null,
      sampleSize: josGe2Total,
    },
    hmE4p: {
      value: finalizePartialCorr(gorE4Pos),
      sampleSize: gorE4Pos.dMem.length,
    },
    hmE4n: {
      value: finalizePartialCorr(gorE4Neg),
      sampleSize: gorE4Neg.dMem.length,
    },
  };

  return values;
}

function isMeasurementConfigArg(
  val: MeasurementConfig | EvaluateRealityChecksOptions | undefined,
): val is MeasurementConfig {
  return val !== undefined && "mem" in val;
}

/**
 * Evaluate all empirical v104 Reality Checks (plus any registered or custom lab checks)
 * against a simulated `WorldState`.
 * Replays only required historical birth cohorts in a single allocation-free pass.
 */
export function evaluateRealityChecks(
  world: WorldState,
  measureConfigOrOptions?: MeasurementConfig | EvaluateRealityChecksOptions,
  maybeOptions?: EvaluateRealityChecksOptions,
): RealityCheckScorecard {
  const t0 = performance.now();
  const opts = isMeasurementConfigArg(measureConfigOrOptions)
    ? maybeOptions
    : measureConfigOrOptions;
  const measureConfig = isMeasurementConfigArg(measureConfigOrOptions)
    ? measureConfigOrOptions
    : (opts?.measureConfig ?? createDefaultMeasurementConfig());

  const registryPlugins = opts?.registry ? opts.registry.list() : null;
  const extraPlugins = opts?.extraChecks ?? [];
  const activePlugins: RealityCheckPlugin[] = registryPlugins
    ? [...registryPlugins]
    : REALITY_CHECK_SPECS.map((spec) => ({
        ...spec,
        basis: "empirical" as const,
        isCustom: false,
        evaluate(_w: WorldState, _mc: MeasurementConfig): RealityCheckObservation {
          return { value: null, sampleSize: 0 };
        },
      }));
  for (const extra of extraPlugins) {
    if (!activePlugins.some((p) => p.id === extra.id)) {
      activePlugins.push(extra);
    }
  }

  const needsCorePass = activePlugins.some((plugin) => CORE_REALITY_CHECK_ID_SET.has(plugin.id));
  const coreValues = needsCorePass ? evaluateCoreRealityChecks(world, measureConfig) : null;

  const checks: RealityCheckEntry[] = [];
  const byId: Record<string, RealityCheckEntry> = {};
  let passCount = 0;

  for (const plugin of activePlugins) {
    const obs =
      coreValues && CORE_REALITY_CHECK_ID_SET.has(plugin.id) && plugin.isCustom !== true
        ? coreValues[plugin.id as RealityCheckId]
        : plugin.evaluate(world, measureConfig);
    const simulated = obs.value;
    const inRange =
      simulated !== null &&
      Number.isFinite(simulated) &&
      simulated >= plugin.min &&
      simulated <= plugin.max;
    if (inRange) passCount++;
    const knownPuzzle = plugin.knownPuzzle === true;
    const status: RealityCheckStatus = inRange ? "pass" : knownPuzzle ? "warn" : "fail";

    const entry: RealityCheckEntry = {
      id: plugin.id,
      label: plugin.label,
      simulated,
      target: plugin.target,
      inRange,
      status,
      unit: plugin.unit,
      source: plugin.source,
      min: plugin.min,
      max: plugin.max,
      reference: plugin.reference,
      cohort: plugin.cohort,
      sampleSize: obs.sampleSize,
      knownPuzzle,
      basis: plugin.basis,
      isCustom: plugin.isCustom === true,
      ...(plugin.notes !== undefined ? { notes: plugin.notes } : {}),
    };
    checks.push(entry);
    byId[plugin.id] = entry;
  }

  return {
    seed: world.seed,
    count: world.count,
    studyYear: world.studyYear,
    elapsedMs: performance.now() - t0,
    passCount,
    totalCount: checks.length,
    checks,
    byId: byId as RealityCheckScorecardMap,
  };
}

/**
 * Compare a candidate `RealityCheckScorecard` against a locked `baseline` scorecard,
 * detecting range regressions (`pass -> fail`) and optional numeric drift exceeding `maxDelta`.
 */
export function diffScorecards(
  baseline: RealityCheckScorecard,
  candidate: RealityCheckScorecard,
  options?: DiffScorecardsOptions,
): ScorecardDiff {
  const items: RealityCheckDiffItem[] = [];
  const regressions: RealityCheckDiffItem[] = [];
  const improvements: RealityCheckDiffItem[] = [];

  for (const base of baseline.checks) {
    const cand = candidate.byId[base.id];
    const candVal = cand?.simulated ?? null;
    const candInRange = cand?.inRange ?? false;
    const baseVal = base.simulated;
    const delta = baseVal !== null && candVal !== null ? candVal - baseVal : null;
    const absDelta = delta !== null ? Math.abs(delta) : null;

    let transition: RealityCheckDiffTransition;
    if (base.inRange && !candInRange) {
      transition = "regressed";
    } else if (!base.inRange && candInRange) {
      transition = "improved";
    } else if (candInRange) {
      transition = "unchanged_pass";
    } else {
      transition = "unchanged_fail";
    }

    const maxDelta = options?.maxDeltaById?.[base.id] ?? options?.maxDelta;
    const deltaExceeded = maxDelta !== undefined && absDelta !== null && absDelta > maxDelta;
    const regressed = transition === "regressed" || deltaExceeded;
    const improved = transition === "improved" && !deltaExceeded;

    let reason: string | null = null;
    if (transition === "regressed") {
      reason = `moved out of target range [${base.target}] (baseline=${baseVal}, candidate=${candVal})`;
    } else if (deltaExceeded) {
      reason = `numeric shift |delta|=${absDelta?.toFixed(4)} exceeded maxDelta=${maxDelta}`;
    }

    const item: RealityCheckDiffItem = {
      id: base.id,
      label: base.label,
      baselineValue: baseVal,
      candidateValue: candVal,
      delta,
      absDelta,
      baselineInRange: base.inRange,
      candidateInRange: candInRange,
      transition,
      regressed,
      improved,
      reason,
    };

    items.push(item);
    if (regressed) regressions.push(item);
    if (improved) improvements.push(item);
  }

  for (const cand of candidate.checks) {
    if (baseline.byId[cand.id] !== undefined) continue;
    const transition: RealityCheckDiffTransition = cand.inRange ? "added_pass" : "added_fail";
    const item: RealityCheckDiffItem = {
      id: cand.id,
      label: cand.label,
      baselineValue: null,
      candidateValue: cand.simulated,
      delta: null,
      absDelta: null,
      baselineInRange: false,
      candidateInRange: cand.inRange,
      transition,
      regressed: false,
      improved: cand.inRange,
      reason: cand.inRange
        ? null
        : `newly added check failed [${cand.target}] (simulated=${cand.simulated})`,
    };
    items.push(item);
    if (cand.inRange) improvements.push(item);
  }

  const hasRegressions = regressions.length > 0;
  const summary = hasRegressions
    ? `REGRESSION: ${regressions.length} check(s) regressed (${regressions.map((r) => r.id).join(", ")}); pass=${candidate.passCount}/${candidate.totalCount}`
    : `OK: 0 regressions (${baseline.passCount}/${baseline.totalCount} -> ${candidate.passCount}/${candidate.totalCount} passing)`;

  return {
    hasRegressions,
    baselinePassCount: baseline.passCount,
    candidatePassCount: candidate.passCount,
    regressions,
    improvements,
    items,
    summary,
  };
}
