/**
 * Stateless counter-based hash PRNG for deterministic, reproducible life histories.
 * Every random draw is uniquely addressed by `(seed, streamId, personId, index)` so
 * modifying one stage, biological process, or parameter preserves all unrelated draws
 * across the exact same simulated population.
 */

/**
 * Fixed numeric stream identifiers separating baseline traits, causal chain processes,
 * and downstream study stages. Uses a plain `const` object + type union for compatibility
 * with TypeScript's `erasableSyntaxOnly`.
 */
export const StreamId = {
  SEX: 0,
  BIRTH_YEAR: 1,
  EDU: 2,
  EDU_NOISE: 3,
  APOE: 4,
  RARE_VARIANT: 5,
  RARE_VARIANT_MORT: 6,
  AMYLOID_SUSCEPTIBILITY: 7,
  TAU_SUSCEPTIBILITY: 8,
  VASCULAR_RISK: 9,
  BASELINE_COG: 10,
  RESERVE: 11,
  RESILIENCE: 12,
  SLEEP_TRAIT: 13,
  ENGAGEMENT_TRAIT: 14,
  PERSONAL_DRIFT: 15,
  EARLY_WMH: 16,
  CHILDHOOD_INFECTION: 17,
  CHILDHOOD_ADVERSITY: 18,
  DEV_COG_BOOST: 19,
  DEV_RESERVE_BOOST: 20,
  MORTALITY_CHILD: 21,
  MORTALITY_ADULT: 22,
  DEMENTIA_CONVERSION: 23,
  AGING_RATE: 24,
  AMYLOID_SEED: 25,
  AMYLOID_RATE: 26,
  TAU_RATE: 27,
  CVD_ONSET: 28,
  CVD_TRAJECTORY: 29,
  LATE_ONSET: 30,
  LATE_RATE: 31,
  FALLING_RESILIENCE: 32,
  SLEEP_NOISE: 33,
  ENGAGEMENT_NOISE: 34,
  TERMINAL_ONSET: 35,
  TERMINAL_DECLINE: 36,
  EXCESS_DRIFT: 37,
  ENROLLMENT: 38,
  SELECTION: 39,
  MEASUREMENT_ERROR: 40,
  MEASUREMENT_OCCASION: 41,
  DROPOUT: 42,
  FOLLOWUP: 43,
  INTERVENTION: 44,
  REALITY_CHECKS: 45,
  STROKE_ONSET: 46,
  STROKE_SEVERITY: 47,
  LEWY_ONSET: 48,
  LEWY_TRAJECTORY: 49,
  EARLY_NON_AD_ONSET: 50,
  EARLY_NON_AD_TRAJECTORY: 51,
} as const;

export type StreamId = (typeof StreamId)[keyof typeof StreamId];

/** Reserved high bit isolating lab/plugin PRNG streams from core `StreamId` constants (`0..45`). */
export const LAB_STREAM_NAMESPACE_BIT = 0x80000000;

const U32_RANGE = 0x100000000;
const TWO_PI = 2 * Math.PI;

/** Bijective 32-bit Murmur3-style avalanche mixer. */
function mix32(value: number): number {
  let h = value | 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Derive a deterministic, collision-resistant PRNG stream ID in the reserved
 * high-bit namespace (`>= 0x80000000`) for a custom plugin or lab variable key
 * (e.g., `"lab:smoking_vascular:packYears"`).
 */
export function streamIdFor(namespaceKey: string): number {
  if (typeof namespaceKey !== "string" || namespaceKey.trim().length === 0) {
    throw new RangeError("streamIdFor namespaceKey must be a non-empty string.");
  }
  let hash = 0x811c9dc5;
  for (let i = 0; i < namespaceKey.length; i++) {
    hash ^= namespaceKey.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (mix32(hash) | LAB_STREAM_NAMESPACE_BIT) >>> 0;
}

/**
 * Legacy 3-argument deterministic hash kept for compatibility with early tests.
 * Prefer `hashU32` for new code.
 */
export function hashSeed(a: number, b: number, c: number): number {
  let h = ((a >>> 0) ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (b >>> 0), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (c >>> 0), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Precompute the `(seed, streamId, personId)` hash prefix so hot loops stepping across
 * `index` avoid re-mixing the first three coordinates while remaining bit-identical to `hashU32`.
 */
export function prepareStreamPersonBase(seed: number, streamId: number, personId: number): number {
  let h = mix32((seed | 0) ^ 0x9e3779b9);
  h = mix32(h ^ (((streamId | 0) + 0x85ebca6b) | 0));
  return mix32(h ^ (((personId | 0) + 0xc2b2ae35) | 0));
}

/**
 * Compute a stateless, uniformly distributed 32-bit unsigned integer from a
 * `(seed, streamId, personId, index)` coordinate tuple.
 */
export function hashU32(seed: number, streamId: number, personId: number, index = 0): number {
  const h = prepareStreamPersonBase(seed, streamId, personId);
  return mix32(h ^ (((index | 0) + 0x27d4eb2f) | 0));
}

/**
 * Deterministic uniform variate strictly in `[0, 1)`.
 */
export function uniform01(seed: number, streamId: number, personId: number, index = 0): number {
  return hashU32(seed, streamId, personId, index) / U32_RANGE;
}

/**
 * Deterministic standard normal `N(0, 1)` variate from a precomputed `prepareStreamPersonBase`
 * prefix, bit-identical to `normal01(seed, streamId, personId, index)`.
 */
export function normal01FromBase(personBase: number, index = 0): number {
  const base = mix32(personBase ^ (((index | 0) + 0x27d4eb2f) | 0));
  const u1 = (mix32(base ^ 0x517cc1b7) + 0.5) / U32_RANGE;
  const u2 = (mix32(base ^ 0x94d049bb) + 0.5) / U32_RANGE;
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(TWO_PI * u2);
}

/**
 * Deterministic standard normal `N(0, 1)` variate via Box-Muller using two
 * independent domain-separated draws mapped to `(0, 1)` so `u === 0` never produces `-Infinity`.
 */
export function normal01(seed: number, streamId: number, personId: number, index = 0): number {
  const base = hashU32(seed, streamId, personId, index);
  const u1 = (mix32(base ^ 0x517cc1b7) + 0.5) / U32_RANGE;
  const u2 = (mix32(base ^ 0x94d049bb) + 0.5) / U32_RANGE;
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(TWO_PI * u2);
}

/**
 * Deterministic `Exponential(rate)` variate from a precomputed `prepareStreamPersonBase`
 * prefix, bit-identical to `exponential(rate, seed, streamId, personId, index)`.
 */
export function exponentialFromBase(rate: number, personBase: number, index = 0): number {
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new RangeError(`exponential rate must be finite and > 0, got ${rate}`);
  }
  const h = mix32(personBase ^ (((index | 0) + 0x27d4eb2f) | 0));
  return -Math.log((h + 0.5) / U32_RANGE) / rate;
}

/**
 * Deterministic `Exponential(rate)` variate with mean `1 / rate`.
 * Throws `RangeError` if `rate` is non-finite or `<= 0`.
 */
export function exponential(
  rate: number,
  seed: number,
  streamId: number,
  personId: number,
  index = 0,
): number {
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new RangeError(`exponential rate must be finite and > 0, got ${rate}`);
  }
  const u = (hashU32(seed, streamId, personId, index) + 0.5) / U32_RANGE;
  return -Math.log(u) / rate;
}
