import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createDefaultChainRegistry } from "./chains/index.ts";
import {
  applyBehavioralFloor,
  CdrStageCode,
  ClinicalStageCode,
  classifySuperAgersNwRule,
  computeCdrSb,
  computeGlobalCognition,
  computeMmse,
  getCdrGlobalScore,
  getCdrStageCode,
  getClinicalStage,
  isDementiaTriggered,
  isMci,
} from "./clinical.ts";
import { computePeriodLifeTable } from "./mortality.ts";
import { createDefaultWorldConfig } from "./schema.ts";
import { evaluateCohort, evaluateLife, runWorld } from "./world.ts";

describe("@bcas/core clinical staging, causal chains, world engine & replay", () => {
  it("implements exact v104 clinical staging, behavioral floor, and nwRule SuperAgers", () => {
    const p = createDefaultWorldConfig().p;

    assert.equal(computeGlobalCognition(-1.5, -2.0, -2.5), -2.0);

    // Dementia requires BOTH g <= -2.3 AND (g0 - g) >= 1.2, and stays persistent
    assert.equal(isDementiaTriggered(-2.4, -2.0, p.demThresh, p.demDecline, false), false); // decline 0.4 < 1.2
    assert.equal(isDementiaTriggered(-2.2, 0.0, p.demThresh, p.demDecline, false), false); // level > -2.3
    assert.equal(isDementiaTriggered(-2.3, -1.0, p.demThresh, p.demDecline, false), true);
    assert.equal(isDementiaTriggered(-1.5, -1.0, p.demThresh, p.demDecline, true), true); // persistent

    // MMSE & CDR-SB mappings
    assert.equal(computeMmse(-3.4, p.mmseMid), 15);
    assert.equal(computeMmse(-2.3, p.mmseMid), 24);
    assert.equal(computeCdrSb(0, 0, false, p), 0);
    // At g = -1.5 (0.8 SD above -2.3) and g0 = 0 (decline 1.5 >= 1.2), sv = -0.8 -> CDR-SB = 0.5
    assert.equal(computeCdrSb(-1.5, 0, false, p), 0.5);
    assert.equal(isMci(0.5, false), true);
    assert.equal(getClinicalStage(0.5, false), ClinicalStageCode.MCI);
    // At dementia boundary g = -2.3, g0 = 0 -> linear CDR-SB = 3.0; 0.9 SD below -> 9.0
    assert.equal(computeCdrSb(-2.3, 0, true, p), 3);
    assert.equal(computeCdrSb(-3.2, 0, true, p), 9);
    assert.equal(getCdrGlobalScore(0), 0);
    assert.equal(getCdrGlobalScore(0.5), 0.5);
    assert.equal(getCdrGlobalScore(4.0), 0.5);
    assert.equal(getCdrGlobalScore(4.5), 1);
    assert.equal(getCdrGlobalScore(9.5), 2);
    assert.equal(getCdrGlobalScore(16.0), 3);
    assert.equal(getCdrStageCode(0), CdrStageCode.UNIMPAIRED);
    assert.equal(getCdrStageCode(16.0), CdrStageCode.SEVERE);

    // Behavioral floor levels off decline beyond cogFloor / 2 = 3 SD
    assert.equal(applyBehavioralFloor(0, -2.5, 6), -2.5);
    const floored = applyBehavioralFloor(0, -9.0, 6);
    assert.ok(floored > -6.0 && floored < -5.5, `Expected soft floor near -5.6, got ${floored}`);

    // SuperAger nwRule tail-band merging (< 40 people in 85-89 merges into 80-84)
    const count = 60;
    const alive = new Uint8Array(count).fill(1);
    const age = new Int16Array(count);
    const dementia = new Uint8Array(count);
    const mem = new Float32Array(count);
    const exe = new Float32Array(count);
    const sem = new Float32Array(count);
    for (let i = 0; i < 15; i++) {
      age[i] = 60;
      mem[i] = 0;
    }
    for (let i = 15; i < 55; i++) {
      age[i] = 82;
      mem[i] = i < 25 ? 0.5 : -0.5;
      exe[i] = 0;
      sem[i] = 0;
    }
    for (let i = 55; i < 60; i++) {
      age[i] = 87;
      mem[i] = 0.5;
      exe[i] = 0;
      sem[i] = 0;
    }
    const nw = classifySuperAgersNwRule({ count, alive, age, dementia, mem, exe, sem }, 0);
    assert.equal(nw.bands.length, 1);
    assert.equal(nw.bands[0]?.minAge, 80);
    assert.equal(nw.bands[0]?.maxAge, 89);
    assert.equal(nw.bands[0]?.count, 45);
    assert.equal(nw.superAgerCount, 15);
  });

  it("isolates causal toggles, matches basic vs expanded AD at defaults, and diverges under plaque trial", () => {
    const baseCfg = createDefaultWorldConfig();
    baseCfg.p.N = 4_000;
    const baseWorld = runWorld(baseCfg);

    // 1. Disabling `late` preserves baseline traits and amyloidOnsetAge bit-for-bit
    const noLateCfg = createDefaultWorldConfig();
    noLateCfg.p.N = 4_000;
    noLateCfg.p.late = false;
    const noLateWorld = runWorld(noLateCfg);

    assert.deepEqual(noLateWorld.population.birthYear, baseWorld.population.birthYear);
    assert.deepEqual(noLateWorld.population.sex, baseWorld.population.sex);
    assert.deepEqual(noLateWorld.population.episodic40, baseWorld.population.episodic40);
    assert.deepEqual(noLateWorld.population.amyloidOnsetAge, baseWorld.population.amyloidOnsetAge);
    assert.ok(noLateWorld.population.lateOnsetAge.every((v) => Number.isNaN(v)));
    assert.ok(noLateWorld.snapshot.lateFlag.every((v) => v === 0));

    // 1b. Disabling stroke, lewy, and ftld preserves all baseline traits & amyloidOnsetAge bit-for-bit
    const noEarlyCfg = createDefaultWorldConfig();
    noEarlyCfg.p.N = 4_000;
    noEarlyCfg.p.stroke = false;
    noEarlyCfg.p.lewy = false;
    noEarlyCfg.p.ftld = false;
    const noEarlyWorld = runWorld(noEarlyCfg);
    assert.deepEqual(noEarlyWorld.population.birthYear, baseWorld.population.birthYear);
    assert.deepEqual(noEarlyWorld.population.episodic40, baseWorld.population.episodic40);
    assert.deepEqual(noEarlyWorld.population.amyloidOnsetAge, baseWorld.population.amyloidOnsetAge);
    assert.ok(noEarlyWorld.population.strokeOnsetAge.every((v) => Number.isNaN(v)));
    assert.ok(noEarlyWorld.population.lewyOnsetAge.every((v) => Number.isNaN(v)));
    assert.ok(noEarlyWorld.population.earlyNonAdOnsetAge.every((v) => Number.isNaN(v)));
    assert.ok(noEarlyWorld.snapshot.strokeFlag.every((v) => v === 0));
    assert.ok(noEarlyWorld.snapshot.lewyFlag.every((v) => v === 0));
    assert.ok(noEarlyWorld.snapshot.earlyNonAdFlag.every((v) => v === 0));

    // 1c. Cardiovascular intervention (`kind: "cv"`) attenuates post-intervention stroke cognitive loss
    let strokePersonId = -1;
    for (let i = 0; i < baseWorld.count; i++) {
      const sOn = baseWorld.population.strokeOnsetAge[i] ?? Number.NaN;
      const dAge = baseWorld.population.deathAge[i] ?? 0;
      if (Number.isFinite(sOn) && sOn >= 55 && sOn <= 72 && dAge > sOn + 5) {
        strokePersonId = i;
        break;
      }
    }
    assert.ok(
      strokePersonId >= 0,
      "Expected at least one simulated individual with midlife stroke",
    );
    const stOn = Math.floor(baseWorld.population.strokeOnsetAge[strokePersonId] ?? 65);
    const stUntreated = evaluateLife(baseWorld, strokePersonId, [stOn - 2, stOn + 2]);
    const stCvTreated = evaluateLife(baseWorld, strokePersonId, [stOn - 2, stOn + 2], {
      intervention: { a0: stOn - 2, kind: "cv", x: 0.5 },
    });
    assert.ok(
      (stCvTreated.executive[1] ?? -99) > (stUntreated.executive[1] ?? 99),
      "Expected cv intervention to attenuate post-stroke executive decline",
    );

    // 2. Expanded AD (`adx = true, ad = false`) at default weights matches basic AD identically
    const adxCfg = createDefaultWorldConfig();
    adxCfg.p.N = 4_000;
    adxCfg.p.ad = false;
    adxCfg.p.adx = true;
    const adxWorld = runWorld(adxCfg);

    assert.deepEqual(adxWorld.population.amyloidOnsetAge, baseWorld.population.amyloidOnsetAge);
    assert.deepEqual(adxWorld.population.tauOnsetAge, baseWorld.population.tauOnsetAge);
    assert.deepEqual(adxWorld.population.dementiaOnsetAge, baseWorld.population.dementiaOnsetAge);
    assert.deepEqual(adxWorld.population.deathAge, baseWorld.population.deathAge);
    assert.deepEqual(adxWorld.snapshot.episodic, baseWorld.snapshot.episodic);
    assert.deepEqual(adxWorld.snapshot.tauSuvr, baseWorld.snapshot.tauSuvr);
    assert.deepEqual(adxWorld.snapshot.ptau217, baseWorld.snapshot.ptau217);
    assert.deepEqual(adxWorld.snapshot.cdrSb, baseWorld.snapshot.cdrSb);

    // 3. Under anti-amyloid plaque clearance (`kind: "amy", x: 1.0`), `adx` stops tau accumulation
    // whereas `ad` leaves tau trajectory unchanged
    let amyPosId = -1;
    for (let i = 0; i < baseWorld.count; i++) {
      const aOn = baseWorld.population.amyloidOnsetAge[i] ?? Number.NaN;
      const dAge = baseWorld.population.deathAge[i] ?? 0;
      const age26 = baseWorld.snapshot.ageAtStudyYear[i] ?? -1;
      if (
        baseWorld.snapshot.aliveAtStudyYear[i] === 1 &&
        Number.isFinite(aOn) &&
        age26 >= aOn &&
        age26 <= 75 &&
        dAge > age26 + 10
      ) {
        amyPosId = i;
        break;
      }
    }
    assert.ok(amyPosId >= 0, "Expected at least one living A+ individual aged <= 75");
    const entryAge = baseWorld.snapshot.ageAtStudyYear[amyPosId] ?? 70;
    const checkAges = [entryAge, entryAge + 5, entryAge + 10];
    const iv = { a0: entryAge, kind: "amy" as const, x: 1.0 };

    const basicTreated = evaluateLife(baseWorld, amyPosId, checkAges, { intervention: iv });
    const adxTreated = evaluateLife(adxWorld, amyPosId, checkAges, { intervention: iv });
    const basicUntreated = evaluateLife(baseWorld, amyPosId, checkAges);

    // Both clear amyloid plaque
    assert.ok((basicTreated.amyloidCl[2] ?? 99) < (basicUntreated.amyloidCl[2] ?? 0) - 20);
    assert.ok((adxTreated.amyloidCl[2] ?? 99) < (basicUntreated.amyloidCl[2] ?? 0) - 20);
    // In `adx`, plaque drives tau (`xDrv = 100`), so tau at +10y is markedly lower than `ad` basic
    assert.ok(
      (adxTreated.tauSuvr[2] ?? 99) < (basicTreated.tauSuvr[2] ?? 0),
      `Expected adx plaque clearance to slow tau (${adxTreated.tauSuvr[2]} < ${basicTreated.tauSuvr[2]})`,
    );

    // 4. Split pathway weights summing to 1 (0.4, 0.3, 0.3) also match untreated basic identically
    const splitAdxCfg = createDefaultWorldConfig();
    splitAdxCfg.p.N = 4_000;
    splitAdxCfg.p.ad = false;
    splitAdxCfg.p.adx = true;
    splitAdxCfg.p.xwL = 0.4;
    splitAdxCfg.p.xwC = 0.3;
    splitAdxCfg.p.xwA = 0.3;
    const splitUntreated = evaluateLife(runWorld(splitAdxCfg), amyPosId, checkAges);
    for (let k = 0; k < checkAges.length; k++) {
      assert.ok(
        Math.abs((splitUntreated.episodic[k] ?? 0) - (basicUntreated.episodic[k] ?? 0)) < 1e-5,
      );
      assert.ok(
        Math.abs((splitUntreated.tauSuvr[k] ?? 0) - (basicUntreated.tauSuvr[k] ?? 0)) < 1e-5,
      );
    }

    // 5. Additional counterfactual interventions (`aging`, `tau`, `eng`, `sleep`) leave ground truth untouched
    const snapMemBefore = baseWorld.snapshot.episodic[amyPosId];
    const agingTreated = evaluateLife(baseWorld, amyPosId, checkAges, {
      intervention: { a0: entryAge, kind: "aging", x: 0.5 },
    });
    const engTreated = evaluateLife(baseWorld, amyPosId, checkAges, {
      intervention: { a0: entryAge, kind: "eng", x: 1.5 },
    });
    const sleepTreated = evaluateLife(baseWorld, amyPosId, checkAges, {
      intervention: { a0: entryAge, kind: "sleep", x: 1.5 },
    });
    assert.ok((agingTreated.hippocampusMl[2] ?? 0) > (basicUntreated.hippocampusMl[2] ?? 99));
    assert.ok((engTreated.motivation[2] ?? -99) > (basicUntreated.motivation[2] ?? 99));
    assert.ok((sleepTreated.motivation[2] ?? -99) > (basicUntreated.motivation[2] ?? 99));
    assert.equal(baseWorld.snapshot.episodic[amyPosId], snapMemBefore);

    // 6. Bit-exact reproducibility across independent runWorld() calls
    const repeatWorld = runWorld(baseCfg);
    assert.deepEqual(repeatWorld.population.deathAge, baseWorld.population.deathAge);
    assert.deepEqual(repeatWorld.snapshot.episodic, baseWorld.snapshot.episodic);
    assert.deepEqual(repeatWorld.snapshot.cdrSb, baseWorld.snapshot.cdrSb);
  });

  it("evaluateLife and evaluateCohort match Tier 2 StudyYearSnapshot bit-for-bit across ages", () => {
    const cfg = createDefaultWorldConfig();
    cfg.p.N = 2_000;
    const world = runWorld(cfg);

    // Pick living individuals spanning young (< 40), midlife (40-75), oldest-old (80+), and demented
    const chosen: number[] = [];
    let gotYoung = false;
    let gotMid = false;
    let gotOld = false;
    let gotDem = false;
    for (let i = 0; i < world.count; i++) {
      if (world.snapshot.aliveAtStudyYear[i] !== 1) continue;
      const age = world.snapshot.ageAtStudyYear[i] ?? -1;
      const dem = world.snapshot.dementiaFlag[i] === 1;
      if (!gotYoung && age >= 18 && age < 40) {
        chosen.push(i);
        gotYoung = true;
      } else if (!gotMid && age >= 50 && age < 75 && !dem) {
        chosen.push(i);
        gotMid = true;
      } else if (!gotOld && age >= 82 && !dem) {
        chosen.push(i);
        gotOld = true;
      } else if (!gotDem && dem) {
        chosen.push(i);
        gotDem = true;
      }
      if (gotYoung && gotMid && gotOld && gotDem) break;
    }
    assert.ok(gotYoung && gotMid && gotOld && gotDem);

    for (const id of chosen) {
      const age26 = world.snapshot.ageAtStudyYear[id] ?? -1;
      const traj = evaluateLife(world, id, [age26, age26 + 0.5]);
      assert.equal(traj.alive[0], 1);
      assert.equal(traj.episodic[0], world.snapshot.episodic[id]);
      assert.equal(traj.semantic[0], world.snapshot.semantic[id]);
      assert.equal(traj.speed[0], world.snapshot.speed[id]);
      assert.equal(traj.executive[0], world.snapshot.executive[id]);
      assert.equal(traj.motivation[0], world.snapshot.motivation[id]);
      assert.equal(traj.globalCog[0], world.snapshot.globalCog[id]);
      assert.equal(traj.mmse[0], world.snapshot.mmse[id]);
      assert.equal(traj.cdrSb[0], world.snapshot.cdrSb[id]);
      assert.equal(traj.amyloidCl[0], world.snapshot.amyloidCl[id]);
      assert.equal(traj.ptau217[0], world.snapshot.ptau217[id]);
      assert.equal(traj.tauSuvr[0], world.snapshot.tauSuvr[id]);
      assert.equal(traj.hippocampusMl[0], world.snapshot.hippocampusMl[id]);
      assert.equal(traj.wholeBrainMl[0], world.snapshot.wholeBrainMl[id]);
      assert.equal(traj.cortexMm[0], world.snapshot.cortexMm[id]);
      assert.equal(traj.wmhMl[0], world.snapshot.wmhMl[id]);
      assert.equal(traj.tivMl[0], world.snapshot.tivMl[id]);
      assert.equal(traj.clinicalStage[0], world.snapshot.clinicalStage[id]);
      assert.equal(traj.cdrStage[0], world.snapshot.cdrStage[id]);
      assert.equal(traj.dementiaFlag[0], world.snapshot.dementiaFlag[id]);
      assert.equal(traj.vascularRiskFlag[0], world.snapshot.vascularRiskFlag[id]);
      assert.equal(traj.lateFlag[0], world.snapshot.lateFlag[id]);

      // Post-death age reports alive = 0 and NaN phenotypes; out-of-range id throws
      const dAge = world.population.deathAge[id] ?? 100;
      if (dAge < 109) {
        const postDeath = evaluateLife(world, id, [dAge + 0.5]);
        assert.equal(postDeath.alive[0], 0);
        assert.ok(Number.isNaN(postDeath.episodic[0] ?? 0));
      }
    }
    assert.throws(() => evaluateLife(world, -1, [40]), RangeError);
    assert.throws(() => evaluateLife(world, world.count, [40]), RangeError);

    const batch = evaluateCohort(world, chosen, (id) => [world.snapshot.ageAtStudyYear[id] ?? 40]);
    assert.equal(batch.count, chosen.length);
    for (let k = 0; k < chosen.length; k++) {
      const id = chosen[k] ?? 0;
      assert.equal(batch.trajectories[k]?.episodic[0], world.snapshot.episodic[id]);
      assert.equal(batch.trajectories[k]?.hippocampusMl[0], world.snapshot.hippocampusMl[id]);
    }
  });

  it("benchmarks full runWorld() at N = 120,000 well under 10s with valid life-course metrics", () => {
    const cfg = createDefaultWorldConfig();
    cfg.p.N = 120_000;

    const t0 = performance.now();
    const world = runWorld(cfg);
    const elapsedMs = performance.now() - t0;

    assert.ok(
      elapsedMs < 10_000,
      `Expected N=120,000 runWorld < 10s, took ${elapsedMs.toFixed(1)} ms`,
    );

    const snap = world.snapshot;
    const pop = world.population;
    let living2026 = 0;
    let amyPosLiving = 0;
    let tauPosLiving = 0;
    let demLiving = 0;
    let mciLiving = 0;
    let lateLiving = 0;
    let termDeaths = 0;
    let post40Deaths = 0;

    for (let i = 0; i < world.count; i++) {
      const dAge = pop.deathAge[i] ?? Number.NaN;
      assert.ok(Number.isFinite(dAge) && dAge >= 18 && dAge <= 111);
      if (dAge >= 40 && dAge <= 110) {
        post40Deaths++;
        const tm = pop.terminalOnsetAge[i] ?? Number.NaN;
        if (Number.isFinite(tm) && tm < dAge) termDeaths++;
      }

      if (snap.aliveAtStudyYear[i] === 1) {
        living2026++;
        assert.ok(Number.isFinite(snap.episodic[i]));
        assert.ok(Number.isFinite(snap.mmse[i]));
        assert.ok(Number.isFinite(snap.cdrSb[i]));
        assert.ok(Number.isFinite(snap.hippocampusMl[i]));
        assert.ok(Number.isFinite(snap.ptau217[i]));
        if ((snap.amyloidCl[i] ?? -99) >= 20) amyPosLiving++;
        if ((snap.tauSuvr[i] ?? 0) >= 1.3) tauPosLiving++;
        if (snap.dementiaFlag[i] === 1) demLiving++;
        if (snap.clinicalStage[i] === ClinicalStageCode.MCI) mciLiving++;
        if (snap.lateFlag[i] === 1) lateLiving++;
      }
    }

    const lt = computePeriodLifeTable(pop, { referenceYear: 2023, anchorAge: 40 });
    const termShare = termDeaths / post40Deaths;

    assert.ok(living2026 > 85_000 && living2026 < 95_000, `living2026=${living2026}`);
    assert.ok(
      lt.medianAgeAtDeathAll >= 80 && lt.medianAgeAtDeathAll <= 86,
      `med23=${lt.medianAgeAtDeathAll}`,
    );
    assert.ok(termShare > 0.25 && termShare < 0.36, `termShare=${termShare}`);
    assert.ok(amyPosLiving > 5_000 && tauPosLiving > 1_000 && demLiving > 1_000);
    assert.ok(mciLiving > 1_000 && lateLiving > 500);
  });

  it("accepts runWorld(config, options?) identically to legacy positional signature", () => {
    const cfg = createDefaultWorldConfig();
    cfg.p.N = 1_000;
    const reg = createDefaultChainRegistry();
    const wNew = runWorld(cfg, { chainRegistry: reg });
    const wLegacy = runWorld(cfg, cfg.cohort, cfg.mortality, { chainRegistry: reg });
    assert.deepEqual(wNew.snapshot.episodic, wLegacy.snapshot.episodic);
    assert.deepEqual(wNew.population.deathAge, wLegacy.population.deathAge);
  });
});
