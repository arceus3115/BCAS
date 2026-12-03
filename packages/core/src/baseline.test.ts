import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ETIV_REF, initializeBaselinePopulation, prepareWorldDerivatives } from "./baseline.ts";
import { createPopulationStore, createStudyYearSnapshot } from "./population.ts";
import { createDefaultWorldConfig } from "./schema.ts";

function sampleMeanAndSd(values: readonly number[]): { mean: number; sd: number } {
  let sum = 0;
  let sumSq = 0;
  for (const v of values) {
    sum += v;
    sumSq += v * v;
  }
  const mean = sum / values.length;
  const variance = Math.max(0, sumSq / values.length - mean * mean);
  return { mean, sd: Math.sqrt(variance) };
}

function pearsonR(xs: readonly number[], ys: readonly number[]): number {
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
  const denom = Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy));
  return (n * sxy - sx * sy) / denom;
}

describe("@bcas/core SoA PopulationStore and baseline determinants (N = 120,000)", () => {
  it("validates SoA store allocation bounds and shared phenotype views", () => {
    assert.throws(() => createPopulationStore(-1), RangeError);
    assert.throws(() => createPopulationStore(12.5), RangeError);
    assert.throws(() => createStudyYearSnapshot(-3), RangeError);

    const store = createPopulationStore(10);
    assert.equal(store.count, 10);
    assert.ok(Number.isNaN(store.deathAge[0] ?? 0));
    assert.ok(Number.isNaN(store.dementiaOnsetAge[9] ?? 0));

    const snap = createStudyYearSnapshot(10);
    snap.episodic[3] = 1.25;
    assert.equal(snap.byPhenotype.mem[3], 1.25);
    assert.equal(snap.ageAtStudyYear[0], -1);
  });

  it("reproduces v104 baseline population statistics across N = 120,000 simulated lives", () => {
    const cfg = createDefaultWorldConfig();
    cfg.p.N = 120_000;
    const deriv = prepareWorldDerivatives(cfg.p, cfg.cohort);
    const pop = initializeBaselinePopulation(cfg, cfg.cohort, deriv);

    assert.equal(pop.count, 120_000);

    const womenTiv: number[] = [];
    const menTiv: number[] = [];
    const sesAll: number[] = [];
    const abilAll: number[] = [];
    const eduPropAll: number[] = [];
    const mem40Women: number[] = [];
    const mem40Men: number[] = [];
    const exe40All: number[] = [];
    const spd40All: number[] = [];
    const sem40All: number[] = [];
    const cohortsAll: number[] = [];
    const mem40All: number[] = [];
    const genoCounts = new Int32Array(6);

    let earlyBaCount = 0;
    let earlyTotal = 0;
    let lateBaCount = 0;
    let lateTotal = 0;

    for (let i = 0; i < pop.count; i++) {
      const b = pop.birthYear[i] ?? 0;
      const fem = pop.sex[i] === 1;
      const tiv = pop.tivMl[i] ?? 0;
      assert.ok(b >= 1926 && b <= 2008);
      assert.ok((pop.dayOfYear[i] ?? 999) >= 0 && (pop.dayOfYear[i] ?? 999) < 365);

      if (fem) {
        womenTiv.push(tiv);
        mem40Women.push(pop.episodic40[i] ?? 0);
      } else {
        menTiv.push(tiv);
        mem40Men.push(pop.episodic40[i] ?? 0);
      }

      sesAll.push(pop.familySes[i] ?? 0);
      abilAll.push(pop.childhoodAbility[i] ?? 0);
      eduPropAll.push(pop.educationPropensity[i] ?? 0);
      cohortsAll.push((b - 1950) / 10);
      mem40All.push(pop.episodic40[i] ?? 0);
      exe40All.push(pop.executive40[i] ?? 0);
      spd40All.push(pop.speed40[i] ?? 0);
      sem40All.push(pop.semantic40[i] ?? 0);

      const g = pop.apoeGenotype[i] ?? 0;
      genoCounts[g] = (genoCounts[g] ?? 0) + 1;

      if (b <= 1930) {
        earlyTotal++;
        if (pop.educationLevel[i] === 3) earlyBaCount++;
      }
      if (b >= 2004) {
        lateTotal++;
        if (pop.educationLevel[i] === 3) lateBaCount++;
      }

      // Exact age-20 brain proportions: 0.84 * TIV and hipShare% of WB
      const wb20 = pop.wb20Ml[i] ?? 0;
      const hip20 = pop.hipp20Ml[i] ?? 0;
      assert.ok(Math.abs(wb20 / tiv - 0.84) < 1e-6);
      assert.ok(Math.abs((hip20 / wb20) * 100 - cfg.p.hipShare) < 1e-5);
      assert.ok(
        Math.abs((pop.hipp40Ml[i] ?? 0) - (pop.hippRef40Ml[i] ?? 0) * (tiv / ETIV_REF)) < 1e-4,
      );
    }

    // Sex balance ~50%
    const pctFem = womenTiv.length / pop.count;
    assert.ok(Math.abs(pctFem - 0.5) < 0.005, `Unexpected sex split: ${pctFem}`);

    // TIV means (1413 women, 1579 men) and within-sex SD (132 mL)
    const wStats = sampleMeanAndSd(womenTiv);
    const mStats = sampleMeanAndSd(menTiv);
    assert.ok(Math.abs(wStats.mean - 1413) < 2.5, `Women TIV mean: ${wStats.mean}`);
    assert.ok(Math.abs(wStats.sd - 132) < 2.0, `Women TIV SD: ${wStats.sd}`);
    assert.ok(Math.abs(mStats.mean - 1579) < 2.5, `Men TIV mean: ${mStats.mean}`);
    assert.ok(Math.abs(mStats.sd - 132) < 2.0, `Men TIV SD: ${mStats.sd}`);

    // APOE genotype Hardy-Weinberg shares (e4=0.14, e2=0.08, e3=0.78)
    const expectedShares = [
      0.08 * 0.08, // e2/e2 = 0.0064
      2 * 0.08 * 0.78, // e2/e3 = 0.1248
      2 * 0.08 * 0.14, // e2/e4 = 0.0224
      0.78 * 0.78, // e3/e3 = 0.6084
      2 * 0.78 * 0.14, // e3/e4 = 0.2184
      0.14 * 0.14, // e4/e4 = 0.0196
    ];
    for (let g = 0; g < 6; g++) {
      const obs = (genoCounts[g] ?? 0) / pop.count;
      const exp = expectedShares[g] ?? 0;
      assert.ok(Math.abs(obs - exp) < 0.005, `APOE genotype ${g}: obs=${obs}, exp=${exp}`);
    }

    // SES - Childhood Ability correlation (~0.50) and Education propensity correlations
    const rSesAbil = pearsonR(sesAll, abilAll);
    assert.ok(Math.abs(rSesAbil - 0.5) < 0.01, `r(SES, ability) = ${rSesAbil}`);
    const rSesEdu = pearsonR(sesAll, eduPropAll);
    const rAbilEdu = pearsonR(abilAll, eduPropAll);
    // Theoretical Cov(SES, eduS) = 0.35 + 0.5*0.45 = 0.575; Cov(Abil, eduS) = 0.45 + 0.5*0.35 = 0.625
    assert.ok(Math.abs(rSesEdu - 0.575) < 0.01, `r(SES, eduS) = ${rSesEdu}`);
    assert.ok(Math.abs(rAbilEdu - 0.625) < 0.01, `r(Abil, eduS) = ${rAbilEdu}`);

    // Cohort increase in Bachelor's degree attainment
    const earlyBa = earlyBaCount / earlyTotal;
    const lateBa = lateBaCount / lateTotal;
    assert.ok(earlyBa > 0.08 && earlyBa < 0.14, `1926-1930 BA share: ${earlyBa}`);
    assert.ok(lateBa > 0.34 && lateBa < 0.42, `2004-2008 BA share: ${lateBa}`);

    // Age-40 cognitive baselines: sex advantage ~+0.24 SD, cohort gain ~0.15-0.17 SD/decade, residual SD ~1
    const wMem = sampleMeanAndSd(mem40Women);
    const mMem = sampleMeanAndSd(mem40Men);
    assert.ok(
      Math.abs(wMem.mean - mMem.mean - 0.24) < 0.02,
      `Sex mem diff: ${wMem.mean - mMem.mean}`,
    );

    const exeStats = sampleMeanAndSd(exe40All);
    const spdStats = sampleMeanAndSd(spd40All);
    const semStats = sampleMeanAndSd(sem40All);
    assert.ok(Math.abs(semStats.mean) < 0.02 && Math.abs(semStats.sd - 1) < 0.02);
    assert.ok(exeStats.sd > 1.0 && exeStats.sd < 1.15);
    assert.ok(spdStats.sd > 1.0 && spdStats.sd < 1.15);

    // Regression slope of baseline episodic memory on birth decade (~0.13 + schooling ~0.03 = ~0.16 SD/dec)
    const cohMean = sampleMeanAndSd(cohortsAll).mean;
    const memMean = sampleMeanAndSd(mem40All).mean;
    let sxy = 0;
    let sxx = 0;
    for (let i = 0; i < pop.count; i++) {
      const dx = (cohortsAll[i] ?? 0) - cohMean;
      sxy += dx * ((mem40All[i] ?? 0) - memMean);
      sxx += dx * dx;
    }
    const cohortSlope = sxy / sxx;
    assert.ok(
      cohortSlope > 0.14 && cohortSlope < 0.19,
      `Expected combined cohort+schooling gain ~0.16 SD/decade, got ${cohortSlope}`,
    );

    // Legacy v98 hipShare = 0.64 produces exact 0.64% of WB at age 20
    const cfg64 = createDefaultWorldConfig();
    cfg64.p.N = 1000;
    cfg64.p.hipShare = 0.64;
    const pop64 = initializeBaselinePopulation(cfg64, cfg64.cohort);
    assert.ok(Math.abs(((pop64.hipp20Ml[0] ?? 0) / (pop64.wb20Ml[0] ?? 1)) * 100 - 0.64) < 1e-5);
  });

  it("supports rare autosomal dominant variants and enforces bit-exact reproducibility & stream isolation", () => {
    const baseCfg = createDefaultWorldConfig();
    baseCfg.p.N = 4_000;

    const runA = initializeBaselinePopulation(baseCfg, baseCfg.cohort);
    const runB = initializeBaselinePopulation(baseCfg, baseCfg.cohort);

    // Bit-exact reproducibility across identical seeds
    assert.deepEqual(runA.birthYear, runB.birthYear);
    assert.deepEqual(runA.sex, runB.sex);
    assert.deepEqual(runA.tivMl, runB.tivMl);
    assert.deepEqual(runA.episodic40, runB.episodic40);
    assert.deepEqual(runA.amyloidOnsetAge, runB.amyloidOnsetAge);
    assert.deepEqual(runA.wmhOnsetAge, runB.wmhOnsetAge);

    // Stream isolation when toggling `edu` off: unrelated traits & educationLevel remain bit-identical
    const noEduCfg = createDefaultWorldConfig();
    noEduCfg.p.N = 4_000;
    noEduCfg.p.edu = false;
    const noEdu = initializeBaselinePopulation(noEduCfg, noEduCfg.cohort);
    assert.deepEqual(noEdu.birthYear, runA.birthYear);
    assert.deepEqual(noEdu.sex, runA.sex);
    assert.deepEqual(noEdu.familySes, runA.familySes);
    assert.deepEqual(noEdu.childhoodAbility, runA.childhoodAbility);
    assert.deepEqual(noEdu.tivMl, runA.tivMl);
    assert.deepEqual(noEdu.apoeGenotype, runA.apoeGenotype);
    assert.deepEqual(noEdu.educationLevel, runA.educationLevel);
    assert.deepEqual(noEdu.semantic40, runA.semantic40);
    // Episodic memory differs when edu is toggled off
    assert.notDeepEqual(noEdu.episodic40, runA.episodic40);

    // Stream isolation when toggling `child` on: SES, ability, APOE, TIV, and resistance draws do not shift
    const childCfg = createDefaultWorldConfig();
    childCfg.p.N = 4_000;
    childCfg.p.child = true;
    const withChild = initializeBaselinePopulation(childCfg, childCfg.cohort);
    assert.deepEqual(withChild.birthYear, runA.birthYear);
    assert.deepEqual(withChild.familySes, runA.familySes);
    assert.deepEqual(withChild.childhoodAbility, runA.childhoodAbility);
    assert.deepEqual(withChild.apoeGenotype, runA.apoeGenotype);
    assert.deepEqual(withChild.prs, runA.prs);
    assert.deepEqual(withChild.resistance, runA.resistance);

    // Rare variants active: preserves unrelated baseline draws and triggers early AD onset in carriers
    const rareCfg = createDefaultWorldConfig();
    rareCfg.p.N = 20_000;
    rareCfg.p.rare = true;
    rareCfg.p.rareRate = 200; // ~40 carriers expected in 20,000 births
    const withRare = initializeBaselinePopulation(rareCfg, rareCfg.cohort);
    let carriers = 0;
    for (let i = 0; i < withRare.count; i++) {
      const rv = withRare.rareVariant[i] ?? 0;
      if (rv > 0) {
        carriers++;
        assert.ok(rv >= 1 && rv <= 3);
        const rvOnset = withRare.rareVariantOnsetAge[i] ?? Number.NaN;
        const amyOn = withRare.amyloidOnsetAge[i] ?? Number.NaN;
        assert.ok(Number.isFinite(rvOnset) && Number.isFinite(amyOn));
        assert.ok(Math.abs(amyOn - Math.max(18, rvOnset - 25)) < 1e-4);
      } else {
        assert.ok(Number.isNaN(withRare.rareVariantOnsetAge[i] ?? 0));
      }
    }
    assert.ok(carriers >= 20 && carriers <= 65, `Unexpected rare carrier count: ${carriers}`);
  });
});
