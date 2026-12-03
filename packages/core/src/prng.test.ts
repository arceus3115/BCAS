import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  exponential,
  hashU32,
  normal01,
  normal01FromBase,
  prepareStreamPersonBase,
  StreamId,
  uniform01,
} from "./prng.ts";

describe("@bcas/core stateless counter-based PRNG", () => {
  it("defines unique StreamId values", () => {
    const values = Object.values(StreamId);
    assert.equal(new Set(values).size, values.length);
    for (const v of values) {
      assert.ok(Number.isInteger(v) && v >= 0);
    }
  });

  it("hashU32 is deterministic and isolates streams, persons, seeds, and indices", () => {
    assert.equal(hashU32(7, StreamId.SEX, 42, 0), hashU32(7, StreamId.SEX, 42, 0));
    assert.equal(hashU32(7, StreamId.SEX, 42), hashU32(7, StreamId.SEX, 42, 0));

    const tuples: readonly [number, number, number, number][] = [
      [7, StreamId.SEX, 42, 0],
      [7, StreamId.SEX, 42, 1],
      [7, StreamId.SEX, 43, 0],
      [7, StreamId.EDU, 42, 0],
      [8, StreamId.SEX, 42, 0],
      [7, 1, 2, 0],
      [7, 2, 1, 0],
      [7, 0, 1, 2],
      [7, 1, 0, 2],
    ];
    const hashes = tuples.map(([s, st, p, idx]) => hashU32(s, st, p, idx));
    assert.equal(new Set(hashes).size, hashes.length);

    for (const p of [-1, 0, 1, 119_999, 0xffffffff]) {
      const h = hashU32(7, StreamId.APOE, p, 3);
      assert.ok(Number.isInteger(h) && h >= 0 && h <= 0xffffffff);
    }
  });

  it("uniform01 satisfies U(0, 1) uniformity across 50,000 draws", () => {
    const n = 50_000;
    const bins = new Int32Array(10);
    let sum = 0;
    let sumSq = 0;

    for (let i = 0; i < n; i++) {
      const u = uniform01(7, StreamId.BASELINE_COG, i, 0);
      assert.ok(u >= 0 && u < 1, `Out-of-range uniform draw: ${u}`);
      sum += u;
      sumSq += u * u;
      const bin = Math.min(9, Math.floor(u * 10));
      bins[bin] = (bins[bin] ?? 0) + 1;
    }

    const mean = sum / n;
    const variance = sumSq / n - mean * mean;
    assert.ok(Math.abs(mean - 0.5) < 0.01, `Mean ${mean} deviated from 0.5`);
    assert.ok(Math.abs(variance - 1 / 12) < 0.01, `Variance ${variance} deviated from 1/12`);

    const expected = n / 10;
    let chiSq = 0;
    for (let b = 0; b < 10; b++) {
      const diff = (bins[b] ?? 0) - expected;
      chiSq += (diff * diff) / expected;
    }
    // Critical value for chi-square(df=9) at alpha=0.001 is 27.877
    assert.ok(chiSq < 27.877, `Uniform chi-square too large: ${chiSq}`);
  });

  it("normal01 produces independent N(0, 1) draws without NaN or Infinity", () => {
    const n = 50_000;
    let sum = 0;
    let sumSq = 0;
    let within1Sd = 0;
    let within2Sd = 0;

    for (let i = 0; i < n; i++) {
      const z = normal01(7, StreamId.RESERVE, i, 0);
      assert.ok(Number.isFinite(z), `Expected finite normal draw, got ${z}`);
      sum += z;
      sumSq += z * z;
      const absZ = Math.abs(z);
      if (absZ <= 1) within1Sd++;
      if (absZ <= 2) within2Sd++;
    }

    const mean = sum / n;
    const std = Math.sqrt(sumSq / n - mean * mean);
    assert.ok(Math.abs(mean) < 0.02, `Expected mean ~0, got ${mean}`);
    assert.ok(Math.abs(std - 1) < 0.02, `Expected std ~1, got ${std}`);
    assert.ok(Math.abs(within1Sd / n - 0.6827) < 0.015);
    assert.ok(Math.abs(within2Sd / n - 0.9545) < 0.01);

    // Adjacent indices for the same person must remain independent (disjoint Box-Muller channels)
    let crossSum = 0;
    const m = 10_000;
    for (let i = 0; i < m; i++) {
      crossSum += normal01(7, StreamId.AGING_RATE, i, 0) * normal01(7, StreamId.AGING_RATE, i, 1);
    }
    const lag1Corr = crossSum / m;
    assert.ok(Math.abs(lag1Corr) < 0.03, `Adjacent index correlation too high: ${lag1Corr}`);

    // Precomputed stream-person base matches normal01 bit-for-bit
    const base = prepareStreamPersonBase(7, StreamId.PERSONAL_DRIFT, 12345);
    for (const idx of [140, 340, 540, 740, 940]) {
      assert.equal(normal01FromBase(base, idx), normal01(7, StreamId.PERSONAL_DRIFT, 12345, idx));
    }
  });

  it("exponential matches Exp(rate) mean/std and validates rate > 0", () => {
    const rate = 2.5;
    const expectedMean = 1 / rate;
    const n = 20_000;
    let sum = 0;
    let sumSq = 0;

    for (let i = 0; i < n; i++) {
      const x = exponential(rate, 7, StreamId.AMYLOID_SEED, i, 0);
      assert.ok(Number.isFinite(x) && x > 0, `Expected finite positive value, got ${x}`);
      sum += x;
      sumSq += x * x;
    }

    const mean = sum / n;
    const std = Math.sqrt(sumSq / n - mean * mean);
    assert.ok(Math.abs(mean - expectedMean) < 0.015, `Mean ${mean} != ${expectedMean}`);
    assert.ok(Math.abs(std - expectedMean) < 0.02, `Std ${std} != ${expectedMean}`);

    // Rate-scaling equivalence using identical uniform draw
    assert.ok(
      Math.abs(
        exponential(2 * rate, 11, StreamId.TAU_RATE, 5, 2) * 2 -
          exponential(rate, 11, StreamId.TAU_RATE, 5, 2),
      ) < 1e-12,
    );

    assert.throws(() => exponential(0, 7, StreamId.APOE, 0), RangeError);
    assert.throws(() => exponential(-1, 7, StreamId.APOE, 0), RangeError);
    assert.throws(() => exponential(Number.NaN, 7, StreamId.APOE, 0), RangeError);
    assert.throws(() => exponential(Number.POSITIVE_INFINITY, 7, StreamId.APOE, 0), RangeError);
  });
});
