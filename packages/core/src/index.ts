/**
 * Deterministic keyed hash/PRNG foundation for @bcas/core.
 * Ensures every simulated life and downstream stage draw is reproducible.
 */
export function hashSeed(a: number, b: number, c: number): number {
  let h = (a ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (b >>> 0), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (c >>> 0), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

export function uniform01(seed: number, personId: number, streamId: number): number {
  return hashSeed(seed, personId, streamId) / 0x100000000;
}
