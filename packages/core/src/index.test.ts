import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hashSeed, uniform01 } from "./index.ts";

describe("@bcas/core deterministic PRNG", () => {
  it("produces identical values for identical keys", () => {
    assert.equal(hashSeed(7, 42, 1), hashSeed(7, 42, 1));
    assert.equal(uniform01(7, 42, 1), uniform01(7, 42, 1));
  });

  it("maps uniform01 strictly into [0, 1)", () => {
    for (let i = 0; i < 1000; i++) {
      const value = uniform01(7, i, 3);
      assert.ok(value >= 0 && value < 1, `Expected [0, 1), got ${value}`);
    }
  });
});
