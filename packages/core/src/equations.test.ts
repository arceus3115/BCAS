import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeWorldEquations } from "./equations.ts";
import { createDefaultWorldConfig } from "./schema.ts";

describe("@bcas/core dynamic equation descriptions", () => {
  it("derives live equations from default v104 parameters and reflects toggles & edits", () => {
    const cfg = createDefaultWorldConfig();
    const baseEq = describeWorldEquations(cfg);

    assert.equal(baseEq.populationSize, 120_000);
    assert.equal(baseEq.studyYear, 2026);
    assert.equal(baseEq.seed, 7);
    assert.ok(baseEq.baseline.some((l) => l.includes("120,000")));
    assert.ok(baseEq.clinical.some((l) => l.includes("-2.3 SD") && l.includes("1.2 SD")));
    assert.ok(baseEq.mortality.some((l) => l.includes("1.8%/y") && l.includes("0.7x")));

    const adBasicSec = baseEq.chains.find((c) => c.id === "ad_cascade_basic");
    const adExpSec = baseEq.chains.find((c) => c.id === "ad_cascade_expanded");
    const lateSec = baseEq.chains.find((c) => c.id === "late");
    const strokeSec = baseEq.chains.find((c) => c.id === "stroke");
    const lewySec = baseEq.chains.find((c) => c.id === "lewy_body");
    const ftldSec = baseEq.chains.find((c) => c.id === "early_non_ad");
    const resilSec = baseEq.chains.find((c) => c.id === "falling_resilience");

    assert.equal(adBasicSec?.active, true);
    assert.equal(adExpSec?.active, false);
    assert.equal(lateSec?.active, true);
    assert.equal(strokeSec?.active, true);
    assert.equal(lewySec?.active, true);
    assert.equal(ftldSec?.active, true);
    assert.ok(strokeSec?.lines.some((l) => l.includes("Clinical stroke onset")));
    assert.ok(lewySec?.lines.some((l) => l.includes("Lewy body onset")));
    assert.ok(ftldSec?.lines.some((l) => l.includes("Midlife-peaking FTLD")));
    assert.ok(resilSec?.lines.some((l) => l.includes("Falling resilience OFF")));

    // Toggle LATE off, enable Falling Resilience, switch to AD expanded with custom weights, edit rate
    const mod = createDefaultWorldConfig();
    mod.p.late = false;
    mod.p.resFallDbl = 5;
    mod.p.resFallAge = 78;
    mod.p.ad = false;
    mod.p.adx = true;
    mod.p.xwL = 0.4;
    mod.p.xwC = 0.35;
    mod.p.xwA = 0.25;
    mod.p.xDrv = 80;
    mod.p.memLin = 0.045;
    mod.p.term = false;

    const modEq = describeWorldEquations(mod);
    const modLate = modEq.chains.find((c) => c.id === "late");
    const modResil = modEq.chains.find((c) => c.id === "falling_resilience");
    const modAdBasic = modEq.chains.find((c) => c.id === "ad_cascade_basic");
    const modAdExp = modEq.chains.find((c) => c.id === "ad_cascade_expanded");
    const modAging = modEq.chains.find((c) => c.id === "aging");
    const modTerm = modEq.chains.find((c) => c.id === "terminal_decline");

    assert.equal(modLate?.active, false);
    assert.ok(modLate?.lines[0]?.includes("disabled (late = false)"));
    assert.ok(
      modResil?.lines.some((l) => l.includes("Falling resilience ACTIVE") && l.includes("78")),
    );
    assert.equal(modAdBasic?.active, false);
    assert.equal(modAdExp?.active, true);
    assert.ok(
      modAdExp?.lines.some(
        (l) =>
          l.includes("tauLevel=0.4") &&
          l.includes("tauRise=0.35") &&
          l.includes("amyloid=0.25") &&
          l.includes("plaqueDrive=80%"),
      ),
    );
    assert.ok(modAging?.lines.some((l) => l.includes("mem=0.045 SD/y")));
    assert.equal(modTerm?.active, false);
    assert.ok(modTerm?.lines[0]?.includes("disabled (term = false)"));

    // Verify structured standard LaTeX equations & full LaTeX document update dynamically
    assert.ok(baseEq.baselineStructured.length >= 6);
    assert.ok(baseEq.clinicalStructured.some((e) => e.latex.includes("\\frac{30}{1 + \\exp")));
    assert.ok(baseEq.mortalityStructured.some((e) => e.latex.includes("h_{\\mathrm{mort}}(a)")));
    assert.ok(baseEq.latexDocument.includes("\\section*{Baseline Determinants}"));
    assert.ok(baseEq.latexDocument.includes("\\["));
    assert.ok(
      modAdExp?.structured.some(
        (e) =>
          e.latex.includes("w_{\\tau,\\mathrm{lvl}} = 0.4") &&
          e.latex.includes("w_{\\tau,\\mathrm{rise}} = 0.35") &&
          e.latex.includes("w_{A\\beta} = 0.25") &&
          e.latex.includes("80\\%"),
      ),
    );
    assert.ok(
      modResil?.structured.some(
        (e) =>
          e.latex.includes("2^{\\frac{a - 78}{5}}") && e.params.some((r) => r.key === "resFallDbl"),
      ),
    );
  });
});
