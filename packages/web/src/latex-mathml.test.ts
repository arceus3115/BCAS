import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createDefaultWorldConfig, describeWorldEquations } from "@bcas/core";
import { parseLatexToMathMlAst, renderLatexToMathMlString } from "./latex-mathml.ts";

describe("@bcas/web zero-dependency LaTeX-to-MathML renderer", () => {
  it("renders fractions, exponents, subscripts, Greek letters, operators, and piecewise cases", () => {
    const mmse = renderLatexToMathMlString(
      "\\mathrm{MMSE}(g) = \\mathrm{round}\\!\\left(30 - \\frac{30}{1 + \\exp\\!\\left(\\frac{3.4 + g}{0.75}\\right)}\\right)",
    );
    assert.ok(mmse.startsWith('<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">'));
    assert.ok(mmse.includes("<mfrac>"));
    assert.ok(mmse.includes('<mi mathvariant="normal">exp</mi>'));
    assert.ok(!mmse.includes("\\frac"));
    assert.ok(!mmse.includes("\\left"));

    const cases = renderLatexToMathMlString(
      "v_{m}(a) = \\begin{cases} 1 & a \\le 78 \\\\ 2^{\\frac{a - 78}{5}} & a > 78 \\end{cases}",
    );
    assert.ok(cases.includes("<mtable"));
    assert.ok(cases.includes("<msup>"));
    assert.ok(cases.includes("<msub>"));
    assert.ok(cases.includes("≤"));

    const greek = renderLatexToMathMlString(
      "\\Delta\\mathrm{SUVR}_{\\tau} = \\frac{\\tau_{\\max}}{1 + e^{-k_{\\tau}(a - t_{\\mathrm{mid}})}}",
    );
    assert.ok(greek.includes("Δ"));
    assert.ok(greek.includes("τ"));
    assert.ok(greek.includes("−"));

    const rootAst = parseLatexToMathMlAst("\\sqrt[3]{D^{3} + 10^{3}}");
    assert.equal(rootAst.tag, "math");
    assert.equal(rootAst.children?.[0]?.tag, "mroot");
  });

  it("renders every live structured equation across default and expanded/modified world configs cleanly", () => {
    const configs = [
      createDefaultWorldConfig(),
      (() => {
        const c = createDefaultWorldConfig();
        c.p.ad = false;
        c.p.adx = true;
        c.p.xwL = 0.5;
        c.p.xwC = 0.3;
        c.p.xwA = 0.2;
        c.p.resFallDbl = 5;
        c.p.cdrLin = false;
        c.p.cogTY = 12;
        c.p.rare = true;
        c.p.child = true;
        return c;
      })(),
      (() => {
        const c = createDefaultWorldConfig();
        c.p.aging = false;
        c.p.ad = false;
        c.p.adx = false;
        c.p.late = false;
        c.p.mets = false;
        c.p.stroke = false;
        c.p.lewy = false;
        c.p.ftld = false;
        c.p.sleep = false;
        c.p.engage = false;
        c.p.term = false;
        c.p.edu = false;
        c.p.gen = false;
        c.p.reserve = false;
        c.p.resil = false;
        c.p.cogFloor = 0;
        return c;
      })(),
    ];

    for (const cfg of configs) {
      const summary = describeWorldEquations(cfg);
      const all = [
        ...summary.baselineStructured,
        ...summary.chains.flatMap((ch) => ch.structured),
        ...summary.clinicalStructured,
        ...summary.mortalityStructured,
      ];
      assert.ok(all.length >= 20);
      for (const eq of all) {
        const ml = renderLatexToMathMlString(eq.latex);
        assert.ok(ml.startsWith("<math "), `Expected <math> for ${eq.subject}`);
        assert.ok(ml.endsWith("</math>"), `Expected </math> for ${eq.subject}`);
        assert.equal(
          /\\[a-zA-Z]+/.test(ml),
          false,
          `Unrendered LaTeX command in MathML for "${eq.subject}": ${ml}`,
        );
      }
    }
  });
});
