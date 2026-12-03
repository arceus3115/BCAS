import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { initializeBaselinePopulation } from "./baseline.ts";
import {
  buildGompertzTable,
  computeChildhoodMortalityCalibration,
  computePeriodLifeTable,
  DEFAULT_BACKGROUND_HAZARD,
  DEFAULT_RARE_VARIANT_MORTALITY,
  evaluateChildhoodMortality,
  getCdrMortalityMultiplier,
  prepareMortalityDerivatives,
  simulateBaselineAdultMortality,
  stepAdultYearMortality,
  TERM_GAMMA,
  TERM_K,
} from "./mortality.ts";
import { createDefaultWorldConfig } from "./schema.ts";

describe("@bcas/core mortality, childhood mortality, and 2023 period life table", () => {
  it("computes Gompertz hazards, Odense CDR multipliers, and rare-variant surcharges accurately", () => {
    const gomp = buildGompertzTable(1.8);
    assert.ok(Math.abs((gomp[70] ?? 0) - 0.018) < 1e-12);
    // Doubles every 7.5 years -> 2x every 7.5y, 4x every 15y
    assert.ok(Math.abs((gomp[85] ?? 0) / (gomp[70] ?? 1) - 4) < 1e-12);

    const cfg = createDefaultWorldConfig();
    assert.equal(getCdrMortalityMultiplier(0.5, cfg.p), 1.82);
    assert.equal(getCdrMortalityMultiplier(4.0, cfg.p), 1.82);
    assert.equal(getCdrMortalityMultiplier(4.5, cfg.p), 2.92);
    assert.equal(getCdrMortalityMultiplier(9.0, cfg.p), 2.92);
    assert.equal(getCdrMortalityMultiplier(9.5, cfg.p), 3.85);
    assert.equal(getCdrMortalityMultiplier(15.5, cfg.p), 3.85);
    assert.equal(getCdrMortalityMultiplier(16.0, cfg.p), 9.52);

    const deriv = prepareMortalityDerivatives(cfg.p);
    const baseStep = stepAdultYearMortality({
      age: 70,
      fixedHr: 1,
      hasVascularRisk: false,
      hasDementia: false,
      cdrSb: 0,
      hasRareVariant: false,
      derivatives: deriv,
    });
    assert.ok(Math.abs(baseStep.baseHazard - (0.018 + DEFAULT_BACKGROUND_HAZARD)) < 1e-12);

    const rvDemStep = stepAdultYearMortality({
      age: 70,
      fixedHr: 1,
      hasVascularRisk: false,
      hasDementia: true,
      cdrSb: 5,
      hasRareVariant: true,
      derivatives: deriv,
    });
    assert.ok(
      Math.abs(
        rvDemStep.baseHazard -
          (0.018 * 2.92 + DEFAULT_BACKGROUND_HAZARD + DEFAULT_RARE_VARIANT_MORTALITY),
      ) < 1e-12,
    );

    // Weibull TERM_K = 3 terminal decline hazard scaling
    assert.equal(TERM_K, 3);
    assert.ok(Math.abs(deriv.tScl - 3 / TERM_GAMMA) < 1e-12);
    const enterStep = stepAdultYearMortality({
      age: 80,
      fixedHr: 1,
      hasVascularRisk: false,
      hasDementia: false,
      cdrSb: 0,
      hasRareVariant: false,
      derivatives: deriv,
      terminalCumulativeHazard: 0.99,
      eTerm: 1.0,
    });
    assert.equal(enterStep.enteredTerminalPhase, true);
    assert.ok(enterStep.terminalOnsetAge >= 80 && enterStep.terminalOnsetAge <= 81);
    const s1 = (81 - enterStep.terminalOnsetAge) / deriv.tScl;
    assert.ok(
      Math.abs(enterStep.hazard - (enterStep.baseHazard * (1 - deriv.tShare) + s1 * s1 * s1)) <
        1e-12,
    );
  });

  it("models childhood mortality gradient by SES and ability while preserving pctFemale at 18", () => {
    const cfg = createDefaultWorldConfig();
    cfg.p.child = true;
    cfg.p.N = 120_000;
    const cal = computeChildhoodMortalityCalibration(cfg.p, cfg.cohort);

    // Girl birth probability is < 0.5 because boys have higher <18 mortality, keeping age-18 pctFemale = 50%
    const pBirthF1926 = cal.chPF[0] ?? 1;
    assert.ok(pBirthF1926 > 0.48 && pBirthF1926 < 0.5, `Unexpected chPF[0]: ${pBirthF1926}`);
    const survW1926 = 1 - 0.0944;
    const survM1926 = 1 - 0.1159;
    const age18Share =
      (pBirthF1926 * survW1926) / (pBirthF1926 * survW1926 + (1 - pBirthF1926) * survM1926);
    assert.ok(Math.abs(age18Share - 0.5) < 1e-12);

    // Check individual evaluation uses SES (x0.87) and ability (x0.81) gradients
    let lowDied = 0;
    let highDied = 0;
    for (let i = 0; i < 10_000; i++) {
      if (evaluateChildhoodMortality(0, -1, -1, 1930, cal, 7, i).died) lowDied++;
      if (evaluateChildhoodMortality(0, 1, 1, 1930, cal, 7, i).died) highDied++;
    }
    assert.ok(
      lowDied > highDied * 1.8,
      `Expected steep SES/ability gradient: ${lowDied} vs ${highDied}`,
    );

    const pop = initializeBaselinePopulation(cfg, cfg.cohort);
    let diedTotal = 0;
    let female18 = 0;
    let total18 = 0;
    for (let i = 0; i < pop.count; i++) {
      if (pop.diedInChildhood[i] === 1) {
        diedTotal++;
        assert.ok((pop.deathAge[i] ?? 99) < 18);
      } else {
        total18++;
        if (pop.sex[i] === 1) female18++;
        assert.ok(Number.isNaN(pop.deathAge[i] ?? Number.NaN));
      }
    }
    assert.ok(diedTotal > 2500 && diedTotal < 5500, `Unexpected childhood deaths: ${diedTotal}`);
    const pctFem18 = female18 / total18;
    assert.ok(Math.abs(pctFem18 - 0.5) < 0.005, `Age-18 female share shifted: ${pctFem18}`);
  });

  it("matches SSA 2023 period median age at death conditional on reaching 40 across N=120,000", () => {
    const cfg = createDefaultWorldConfig();
    cfg.p.N = 120_000;
    const pop = initializeBaselinePopulation(cfg, cfg.cohort);

    // 1. Pure baseline adult mortality (Gompertz + background + SES + cohort improvement, no CV/dem)
    const pureCfg = createDefaultWorldConfig();
    pureCfg.p.N = 120_000;
    pureCfg.p.mets = false;
    const purePop = initializeBaselinePopulation(pureCfg, pureCfg.cohort);
    simulateBaselineAdultMortality(purePop, pureCfg.p);
    const pureLt = computePeriodLifeTable(purePop, { referenceYear: 2023, anchorAge: 40 });
    assert.ok(
      pureLt.medianAgeAtDeathAll >= 80 && pureLt.medianAgeAtDeathAll <= 86,
      `Pure baseline med23 out of [80, 86]: ${pureLt.medianAgeAtDeathAll}`,
    );
    assert.ok(
      pureLt.medianAgeAtDeathFemale > pureLt.medianAgeAtDeathMale + 2,
      `Expected female survival advantage: W=${pureLt.medianAgeAtDeathFemale}, M=${pureLt.medianAgeAtDeathMale}`,
    );

    // 2. Baseline adult mortality with baseline vascular risk onset (`msOn` from `initializeBaselinePopulation`)
    simulateBaselineAdultMortality(pop, cfg.p);
    const lt = computePeriodLifeTable(pop, { referenceYear: 2023, anchorAge: 40 });
    assert.ok(
      lt.medianAgeAtDeathAll >= 82.0 && lt.medianAgeAtDeathAll <= 85.0,
      `2023 med23 out of range (~83.0-84.0): ${lt.medianAgeAtDeathAll}`,
    );
    assert.ok(
      lt.medianAgeAtDeathFemale >= 84.0 && lt.medianAgeAtDeathFemale <= 87.0,
      `2023 women med23 out of range (~85): ${lt.medianAgeAtDeathFemale}`,
    );
    assert.ok(
      lt.medianAgeAtDeathMale >= 80.5 && lt.medianAgeAtDeathMale <= 83.5,
      `2023 men med23 out of range (~81-82): ${lt.medianAgeAtDeathMale}`,
    );
    assert.ok(lt.rowsAll.length > 50);

    // Verify terminal decline phase share (~25-33% of post-40 deaths) and mean duration (~2.4y)
    let died40 = 0;
    let termDeaths = 0;
    let termDurSum = 0;
    for (let i = 0; i < pop.count; i++) {
      const dAge = pop.deathAge[i] ?? Number.NaN;
      const tOn = pop.terminalOnsetAge[i] ?? Number.NaN;
      if (dAge >= 40) {
        died40++;
        if (Number.isFinite(tOn) && tOn < dAge) {
          termDeaths++;
          termDurSum += dAge - tOn;
        }
      }
    }
    const termShare = termDeaths / died40;
    const meanTermDur = termDurSum / termDeaths;
    assert.ok(termShare > 0.25 && termShare < 0.36, `Unexpected terminal share: ${termShare}`);
    assert.ok(
      meanTermDur > 2.1 && meanTermDur < 2.7,
      `Unexpected mean terminal duration: ${meanTermDur}`,
    );
  });
});
