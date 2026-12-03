import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyMeasurement,
  applyMeasurementBounds,
  computeAttritionFactor,
  computeOccasionErrorSd,
  computePopulationPhenotypeMoments,
  computePracticeExposure,
  computePracticeGain,
  computeValidityScore,
  evaluateVisitAttritionStep,
  getPracticeDirection,
  getPracticeUpperBound,
  measureSnapshot,
  measureVisits,
  simulateCohortVisitAttendance,
  VisitAttendanceCode,
} from "./measurement.ts";
import {
  createDefaultDropoutConfig,
  createDefaultMeasurementConfig,
  createDefaultWorldConfig,
  PHENOTYPE_IDS,
} from "./schema.ts";
import { evaluateCohort, runWorld } from "./world.ts";

function pearsonCorrelation(xs: readonly number[], ys: readonly number[]): number {
  const n = xs.length;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i] ?? 0;
    const y = ys[i] ?? 0;
    sx += x;
    sy += y;
    sxx += x * x;
    syy += y * y;
    sxy += x * y;
  }
  const num = n * sxy - sx * sy;
  const den = Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy));
  return num / den;
}

describe("@bcas/core downstream measurement engine & selective attrition", () => {
  it("applies construct validity r with fixed person-variable noise and log scaling for ptau/wmh", () => {
    const cfg = createDefaultWorldConfig();
    cfg.p.N = 4_000;
    const world = runWorld(cfg);
    const moments = computePopulationPhenotypeMoments(world.snapshot);

    // 1. Cross-sectional validity r = 0.60 with zero occasion error preserves mean/SD & correlation
    const measCfg = createDefaultMeasurementConfig();
    measCfg.mem = { ...measCfg.mem, val: 0.6, err: 0 };
    measCfg.ptau = { ...measCfg.ptau, val: 0.7, err: 0 };

    const livingIds: number[] = [];
    for (let i = 0; i < world.count; i++) {
      if (world.snapshot.aliveAtStudyYear[i] === 1) livingIds.push(i);
    }

    const measuredSnap = measureSnapshot(world, livingIds, measCfg, { stageSeed: 11 });
    const trueMem: number[] = [];
    const measMem: number[] = [];
    const trueLogPtau: number[] = [];
    const measLogPtau: number[] = [];

    for (let k = 0; k < livingIds.length; k++) {
      const id = livingIds[k] ?? 0;
      trueMem.push(world.snapshot.episodic[id] ?? 0);
      measMem.push(measuredSnap.byPhenotype.mem[k] ?? 0);
      trueLogPtau.push(Math.log(Math.max(1e-9, world.snapshot.ptau217[id] ?? 0.25)));
      measLogPtau.push(Math.log(Math.max(1e-9, measuredSnap.byPhenotype.ptau[k] ?? 0.25)));
    }

    const rMem = pearsonCorrelation(trueMem, measMem);
    const rPtau = pearsonCorrelation(trueLogPtau, measLogPtau);
    assert.ok(Math.abs(rMem - 0.6) < 0.04, `Expected validity r~0.60 for mem, got ${rMem}`);
    assert.ok(
      Math.abs(rPtau - 0.7) < 0.04,
      `Expected log-scale validity r~0.70 for ptau, got ${rPtau}`,
    );

    // 2. Across visits with err = 0 & practice disabled, u_i validity residual is fixed per person/var
    const sampleIds = livingIds.slice(0, 20);
    const cohort = evaluateCohort(world, sampleIds, (id) => {
      const a0 = world.snapshot.ageAtStudyYear[id] ?? 60;
      return [a0, a0 + 2];
    });
    const visits = measureVisits(world, cohort, measCfg, createDefaultDropoutConfig(), {
      stageSeed: 11,
      applyPractice: false,
      moments,
    });

    for (let k = 0; k < sampleIds.length; k++) {
      const traj = cohort.trajectories[k];
      const mVisit = visits.byPerson[k];
      if (!traj || !mVisit || traj.alive[1] !== 1) continue;
      // With err=0, validity deviation (m - (mu + r*(t - mu))) must be identical at visit 0 and visit 1
      const mu = moments.mem.mean;
      const t0 = traj.episodic[0] ?? 0;
      const t1 = traj.episodic[1] ?? 0;
      const m0 = mVisit.byPhenotype.mem[0] ?? 0;
      const m1 = mVisit.byPhenotype.mem[1] ?? 0;
      const res0 = m0 - (mu + 0.6 * (t0 - mu));
      const res1 = m1 - (mu + 0.6 * (t1 - mu));
      assert.ok(
        Math.abs(res0 - res1) < 1e-4,
        `Expected fixed validity u_i across visits: ${res0} vs ${res1}`,
      );
    }

    // Also check direct scalar helper
    const s = computeValidityScore(1.5, "mem", measCfg.mem, moments.mem, -1.2);
    const expectedS =
      moments.mem.mean +
      0.6 * (1.5 - moments.mem.mean) +
      Math.sqrt(1 - 0.36) * moments.mem.sd * -1.2;
    assert.ok(Math.abs(s - expectedS) < 1e-12);
  });

  it("scales occasion error e70 by age, true CDR-SB, sex, and percentage error on ptau", () => {
    const ms = createDefaultMeasurementConfig();

    const memRule = { ...ms.mem, err: 0.4, age: 1.2, cdr: 1.1, sex: 1.25 };
    const baseSd = computeOccasionErrorSd(0.5, "mem", memRule, 70, 0, false);
    assert.ok(Math.abs(baseSd - 0.4) < 1e-12);

    const scaledSd = computeOccasionErrorSd(0.5, "mem", memRule, 80, 2.0, true);
    const expectedScaled = 0.4 * 1.2 * 1.1 * 1.1 * 1.25;
    assert.ok(Math.abs(scaledSd - expectedScaled) < 1e-12);

    // Percentage error on pTau217 (15% default)
    const ptauRule = { ...ms.ptau, err: 15, age: 1.1, cdr: 1.0, sex: 1.0 };
    const ptauSd = computeOccasionErrorSd(2.0, "ptau", ptauRule, 80, 0, false);
    assert.ok(Math.abs(ptauSd - 0.15 * 2.0 * 1.1) < 1e-12);
    assert.equal(computeOccasionErrorSd(-0.5, "ptau", ptauRule, 70, 0, false), 0);
  });

  it("computes saturating practice gains with half-life decay and MS_PRU bounds", () => {
    const ms = createDefaultMeasurementConfig();

    // First visit: 0 prior visits -> 0 exposure -> 0 practice gain
    assert.equal(computePracticeExposure(70, [], ms.mem.ph), 0);
    assert.equal(computePracticeGain("mem", ms.mem, 0), 0);

    // Immediate retest (dt = 0) after 1 visit -> E = 1 -> exact g1 (0.25 SD)
    const exp1 = computePracticeExposure(70, [70], ms.mem.ph);
    assert.ok(Math.abs(exp1 - 1) < 1e-12);
    const gain1 = computePracticeGain("mem", ms.mem, exp1);
    assert.ok(Math.abs(gain1 - ms.mem.p1) < 1e-12);

    // Retest after 1 half-life (h = 3y) -> E = 0.5
    const expHalf = computePracticeExposure(73, [70], ms.mem.ph);
    assert.ok(Math.abs(expHalf - 0.5) < 1e-12);
    const gainHalf = computePracticeGain("mem", ms.mem, expHalf);
    const expectedHalf = 0.45 * (1 - (1 - 0.25 / 0.45) ** 0.5);
    assert.ok(Math.abs(gainHalf - expectedHalf) < 1e-12);

    // Many closely spaced visits saturate monotonically toward G = 0.45 SD
    const manyVisits = Array.from({ length: 20 }, (_, idx) => 70 + idx * 0.1);
    const expMany = computePracticeExposure(72, manyVisits, ms.mem.ph);
    const gainMany = computePracticeGain("mem", ms.mem, expMany);
    assert.ok(gainMany > 0.44 && gainMany <= 0.45);

    // Direction sign (-1 for cdr/wmh/amy/ptau/tau, +1 for behavioral/structural)
    assert.equal(getPracticeDirection("mem"), 1);
    assert.equal(getPracticeDirection("mmse"), 1);
    assert.equal(getPracticeDirection("cdr"), -1);
    assert.equal(getPracticeDirection("amy"), -1);
    assert.equal(getPracticeDirection("tau"), -1);
    assert.equal(getPracticeDirection("ptau"), -1);
    assert.equal(getPracticeDirection("wmh"), -1);
    const cdrCustom = { ...ms.cdr, p1: 0.2, pc: 0.4, ph: 2 };
    assert.ok(computePracticeGain("cdr", cdrCustom, 1) < 0);

    // MS_PRU upper bounds match v104 specifications
    assert.equal(getPracticeUpperBound("mem"), 2);
    assert.equal(getPracticeUpperBound("mmse"), 6);
    assert.equal(getPracticeUpperBound("cdr"), 4);
    assert.equal(getPracticeUpperBound("ptau"), 0.5);
  });

  it("enforces instrument discretization and bounds (msBound)", () => {
    assert.equal(applyMeasurementBounds(29.6, "mmse"), 30);
    assert.equal(applyMeasurementBounds(35.2, "mmse"), 30);
    assert.equal(applyMeasurementBounds(-2.1, "mmse"), 0);
    assert.equal(applyMeasurementBounds(23.4, "mmse"), 23);

    assert.equal(applyMeasurementBounds(0.24, "cdr"), 0);
    assert.equal(applyMeasurementBounds(0.26, "cdr"), 0.5);
    assert.equal(applyMeasurementBounds(1.74, "cdr"), 1.5);
    assert.equal(applyMeasurementBounds(1.76, "cdr"), 2);
    assert.equal(applyMeasurementBounds(-1.2, "cdr"), 0);
    assert.equal(applyMeasurementBounds(21.3, "cdr"), 18);

    assert.equal(applyMeasurementBounds(-0.4, "ptau"), 0.01);
    assert.equal(applyMeasurementBounds(-1.0, "wmh"), 0.01);
    assert.equal(applyMeasurementBounds(-5, "hip"), 0.001);
    assert.equal(applyMeasurementBounds(-5, "tau"), 0.001);
    assert.equal(applyMeasurementBounds(-5, "ctx"), 0.001);
    assert.equal(applyMeasurementBounds(-14.2, "amy"), -14.2);
    assert.equal(applyMeasurementBounds(-4.5, "mem"), -4.5);

    const ms = createDefaultMeasurementConfig();
    const out = applyMeasurement({
      trueValue: 29.2,
      phenotype: "mmse",
      rule: ms.mmse,
      age: 70,
      trueCdrSb: 0,
      isFemale: false,
      occasionNormal: 0.5, // +0.6
      practiceExposure: 1, // +0.4 -> 30.2 -> clamped to 30
    });
    assert.equal(out, 30);
  });

  it("models selective missed visits & dropout monotonicity and never mutates WorldState", () => {
    const mx = {
      ...createDefaultDropoutConfig(),
      miss: 10,
      drop: 10,
    };

    // Monotonicity checks on attrition factors and probabilities
    const base = evaluateVisitAttritionStep({
      dropoutConfig: mx,
      dtYears: 1,
      age: 70,
      ses: 0,
      cogDeclineSinceEntry: 0,
      postEntryDementia: false,
    });
    const older = evaluateVisitAttritionStep({
      dropoutConfig: mx,
      dtYears: 1,
      age: 85,
      ses: 0,
      cogDeclineSinceEntry: 0,
      postEntryDementia: false,
    });
    const lowSes = evaluateVisitAttritionStep({
      dropoutConfig: mx,
      dtYears: 1,
      age: 70,
      ses: -1.5,
      cogDeclineSinceEntry: 0,
      postEntryDementia: false,
    });
    const declined = evaluateVisitAttritionStep({
      dropoutConfig: mx,
      dtYears: 1,
      age: 70,
      ses: 0,
      cogDeclineSinceEntry: 1.5,
      postEntryDementia: false,
    });
    const demented = evaluateVisitAttritionStep({
      dropoutConfig: mx,
      dtYears: 1,
      age: 70,
      ses: 0,
      cogDeclineSinceEntry: 0,
      postEntryDementia: true,
    });

    assert.ok(older.pDrop > base.pDrop && older.pMiss > base.pMiss);
    assert.ok(lowSes.pDrop > base.pDrop && lowSes.pMiss > base.pMiss);
    assert.ok(declined.pDrop > base.pDrop && declined.pMiss > base.pMiss);
    assert.ok(demented.pDrop > base.pDrop && demented.pMiss > base.pMiss);
    assert.ok(computeAttritionFactor(1.5, 1.3, 2, 3, 80, -1, 1, true) > 1);

    // Cohort visit simulation + strict immutability of true WorldState
    const cfg = createDefaultWorldConfig();
    cfg.p.N = 3_000;
    const world = runWorld(cfg);
    const snapshotMemBefore = Float32Array.from(world.snapshot.episodic);
    const snapshotCdrBefore = Float32Array.from(world.snapshot.cdrSb);

    const eligible: number[] = [];
    for (let i = 0; i < world.count; i++) {
      const a = world.snapshot.ageAtStudyYear[i] ?? -1;
      if (world.snapshot.aliveAtStudyYear[i] === 1 && a >= 65 && a <= 82) {
        eligible.push(i);
        if (eligible.length >= 400) break;
      }
    }

    const cohort = evaluateCohort(world, eligible, (id) => {
      const a0 = world.snapshot.ageAtStudyYear[id] ?? 70;
      return [a0, a0 + 1, a0 + 2, a0 + 3, a0 + 4];
    });
    const traj0MemBefore = Float32Array.from(cohort.trajectories[0]?.episodic ?? []);

    const ms = createDefaultMeasurementConfig();
    const visits = measureVisits(world, cohort, ms, mx, { stageSeed: 42 });
    const repeat = measureVisits(world, cohort, ms, mx, { stageSeed: 42 });
    const diffSeed = measureVisits(world, cohort, ms, mx, { stageSeed: 99 });

    // Deterministic reproducibility and stageSeed isolation
    for (let k = 0; k < visits.count; k++) {
      assert.deepEqual(visits.byPerson[k]?.statusCodes, repeat.byPerson[k]?.statusCodes);
      for (const pheno of PHENOTYPE_IDS) {
        assert.deepEqual(
          visits.byPerson[k]?.byPhenotype[pheno],
          repeat.byPerson[k]?.byPhenotype[pheno],
        );
      }
    }
    assert.notDeepEqual(visits.byPerson[0]?.byPhenotype.mem, diffSeed.byPerson[0]?.byPhenotype.mem);

    // Check dropped permanence, missed/dropped/dead NaN masking, and non-zero attrition
    let totalMissed = 0;
    let totalDropped = 0;
    let totalAttended = 0;
    for (let k = 0; k < visits.count; k++) {
      const pv = visits.byPerson[k];
      const att = visits.attendance.byPerson[k];
      if (!pv || !att) continue;
      totalMissed += att.missedCount;
      if (att.droppedOut) totalDropped++;
      totalAttended += pv.attendedCount;

      let seenDrop = false;
      for (let v = 0; v < pv.statusCodes.length; v++) {
        const statusCode: number = pv.statusCodes[v] ?? -1;
        if (statusCode === VisitAttendanceCode.DROPPED) seenDrop = true;
        if (seenDrop && statusCode !== VisitAttendanceCode.DEAD) {
          assert.equal(statusCode, VisitAttendanceCode.DROPPED);
        }
        const memVal = pv.byPhenotype.mem[v] ?? Number.NaN;
        if (statusCode === VisitAttendanceCode.ATTENDED) {
          assert.ok(Number.isFinite(memVal));
        } else {
          assert.ok(Number.isNaN(memVal));
        }
      }
    }
    assert.ok(totalMissed > 10 && totalDropped > 20 && totalAttended > 500);

    // True WorldState & cohort trajectories remain completely unmutated
    assert.deepEqual(world.snapshot.episodic, snapshotMemBefore);
    assert.deepEqual(world.snapshot.cdrSb, snapshotCdrBefore);
    assert.deepEqual(cohort.trajectories[0]?.episodic, traj0MemBefore);

    // Verify simulation attendance helper works standalone too
    const attOnly = simulateCohortVisitAttendance(world, cohort, mx, { stageSeed: 42 });
    assert.equal(attOnly.count, visits.attendance.count);
  });
});
