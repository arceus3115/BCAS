/**
 * Zero-dependency standard LaTeX-to-MathML Core parser and renderer for BCAS Live Equations.
 * Produces clean, standards-compliant MathML Core (`<math display="block">`) natively supported
 * across Chrome, Safari, Firefox, and Edge with zero external runtime dependencies or webfonts.
 */

export const MATHML_NS = "http://www.w3.org/1998/Math/MathML";

export interface MathMlNode {
  readonly tag: string;
  readonly attrs?: Readonly<Record<string, string>>;
  readonly text?: string;
  readonly children?: readonly MathMlNode[];
}

const GREEK_AND_SYMBOLS: Readonly<
  Record<string, { readonly tag: "mi" | "mo"; readonly ch: string }>
> = {
  alpha: { tag: "mi", ch: "α" },
  beta: { tag: "mi", ch: "β" },
  gamma: { tag: "mi", ch: "γ" },
  delta: { tag: "mi", ch: "δ" },
  epsilon: { tag: "mi", ch: "ϵ" },
  varepsilon: { tag: "mi", ch: "ε" },
  zeta: { tag: "mi", ch: "ζ" },
  eta: { tag: "mi", ch: "η" },
  theta: { tag: "mi", ch: "θ" },
  iota: { tag: "mi", ch: "ι" },
  kappa: { tag: "mi", ch: "κ" },
  lambda: { tag: "mi", ch: "λ" },
  mu: { tag: "mi", ch: "μ" },
  nu: { tag: "mi", ch: "ν" },
  xi: { tag: "mi", ch: "ξ" },
  pi: { tag: "mi", ch: "π" },
  rho: { tag: "mi", ch: "ρ" },
  sigma: { tag: "mi", ch: "σ" },
  tau: { tag: "mi", ch: "τ" },
  phi: { tag: "mi", ch: "ϕ" },
  varphi: { tag: "mi", ch: "φ" },
  chi: { tag: "mi", ch: "χ" },
  psi: { tag: "mi", ch: "ψ" },
  omega: { tag: "mi", ch: "ω" },
  Gamma: { tag: "mi", ch: "Γ" },
  Delta: { tag: "mi", ch: "Δ" },
  Theta: { tag: "mi", ch: "Θ" },
  Lambda: { tag: "mi", ch: "Λ" },
  Xi: { tag: "mi", ch: "Ξ" },
  Pi: { tag: "mi", ch: "Π" },
  Sigma: { tag: "mi", ch: "Σ" },
  Phi: { tag: "mi", ch: "Φ" },
  Psi: { tag: "mi", ch: "Ψ" },
  Omega: { tag: "mi", ch: "Ω" },
  infty: { tag: "mi", ch: "∞" },
  cdot: { tag: "mo", ch: "·" },
  times: { tag: "mo", ch: "×" },
  pm: { tag: "mo", ch: "±" },
  mp: { tag: "mo", ch: "∓" },
  le: { tag: "mo", ch: "≤" },
  leq: { tag: "mo", ch: "≤" },
  ge: { tag: "mo", ch: "≥" },
  geq: { tag: "mo", ch: "≥" },
  ne: { tag: "mo", ch: "≠" },
  neq: { tag: "mo", ch: "≠" },
  approx: { tag: "mo", ch: "≈" },
  sim: { tag: "mo", ch: "∼" },
  propto: { tag: "mo", ch: "∝" },
  iff: { tag: "mo", ch: "⟺" },
  implies: { tag: "mo", ch: "⟹" },
  to: { tag: "mo", ch: "→" },
  rightarrow: { tag: "mo", ch: "→" },
  leftarrow: { tag: "mo", ch: "←" },
  in: { tag: "mo", ch: "∈" },
  notin: { tag: "mo", ch: "∉" },
  land: { tag: "mo", ch: "∧" },
  lor: { tag: "mo", ch: "∨" },
  neg: { tag: "mo", ch: "¬" },
  forall: { tag: "mo", ch: "∀" },
  exists: { tag: "mo", ch: "∃" },
  ldots: { tag: "mo", ch: "…" },
  dots: { tag: "mo", ch: "…" },
  cdots: { tag: "mo", ch: "⋯" },
  mid: { tag: "mo", ch: "|" },
  circ: { tag: "mo", ch: "∘" },
};

const UPRIGHT_FUNCTIONS = new Set<string>([
  "exp",
  "ln",
  "log",
  "max",
  "min",
  "sin",
  "cos",
  "tan",
  "lim",
  "sup",
  "inf",
  "arg",
  "det",
  "Pr",
]);

const SPACING_COMMANDS: Readonly<Record<string, string>> = {
  ",": "0.167em",
  ";": "0.278em",
  ":": "0.222em",
  " ": "0.25em",
  quad: "1em",
  qquad: "2em",
};

const BLACKBOARD_MAP: Readonly<Record<string, string>> = {
  I: "𝕀",
  E: "𝔼",
  P: "ℙ",
  R: "ℝ",
  N: "ℕ",
  Z: "ℤ",
  Q: "ℚ",
};

const CALLIGRAPHIC_MAP: Readonly<Record<string, string>> = {
  N: "𝒩",
  L: "ℒ",
  O: "𝒪",
  U: "𝒰",
  P: "𝒫",
};

const SIZE_PREFIX_COMMANDS = new Set<string>([
  "bigl",
  "bigr",
  "bigm",
  "big",
  "Bigl",
  "Bigr",
  "Bigm",
  "Big",
  "biggl",
  "biggr",
  "Biggl",
  "Biggr",
]);

function mrow(children: readonly MathMlNode[]): MathMlNode {
  if (children.length === 1 && children[0]) return children[0];
  return { tag: "mrow", children };
}

function mo(ch: string, attrs?: Readonly<Record<string, string>>): MathMlNode {
  return attrs ? { tag: "mo", attrs, text: ch } : { tag: "mo", text: ch };
}

function mi(ch: string, attrs?: Readonly<Record<string, string>>): MathMlNode {
  return attrs ? { tag: "mi", attrs, text: ch } : { tag: "mi", text: ch };
}

function mn(ch: string): MathMlNode {
  return { tag: "mn", text: ch };
}

function mtext(ch: string): MathMlNode {
  return { tag: "mtext", text: ch };
}

class LatexParser {
  private readonly src: string;
  private pos = 0;

  constructor(src: string) {
    this.src = src;
  }

  private eof(): boolean {
    return this.pos >= this.src.length;
  }

  private peek(): string {
    return this.src[this.pos] ?? "";
  }

  private skipSpaces(): void {
    while (!this.eof() && /\s/.test(this.peek())) {
      this.pos++;
    }
  }

  private readCommandName(): string {
    if (this.peek() !== "\\") return "";
    this.pos++;
    if (this.eof()) return "";
    const ch = this.peek();
    if (!/[a-zA-Z]/.test(ch)) {
      this.pos++;
      return ch;
    }
    const start = this.pos;
    while (!this.eof() && /[a-zA-Z]/.test(this.peek())) {
      this.pos++;
    }
    return this.src.slice(start, this.pos);
  }

  private readBracedRaw(): string {
    this.skipSpaces();
    if (this.peek() !== "{") {
      if (this.eof()) return "";
      const ch = this.peek();
      this.pos++;
      return ch;
    }
    this.pos++; // consume '{'
    let depth = 1;
    const start = this.pos;
    while (!this.eof() && depth > 0) {
      const ch = this.peek();
      if (ch === "\\" && this.pos + 1 < this.src.length) {
        this.pos += 2;
        continue;
      }
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      this.pos++;
    }
    return this.src.slice(start, Math.max(start, this.pos - 1));
  }

  private readBracketRaw(): string | null {
    this.skipSpaces();
    if (this.peek() !== "[") return null;
    this.pos++;
    const start = this.pos;
    while (!this.eof() && this.peek() !== "]") {
      this.pos++;
    }
    const val = this.src.slice(start, this.pos);
    if (this.peek() === "]") this.pos++;
    return val;
  }

  private readDelimiter(): string {
    this.skipSpaces();
    if (this.eof()) return "";
    if (this.peek() === ".") {
      this.pos++;
      return "";
    }
    if (this.peek() === "\\") {
      const cmd = this.readCommandName();
      if (cmd === "{") return "{";
      if (cmd === "}") return "}";
      if (cmd === "lvert" || cmd === "rvert" || cmd === "|") return "|";
      if (cmd === "lfloor") return "⌊";
      if (cmd === "rfloor") return "⌋";
      if (cmd === "lceil") return "⌈";
      if (cmd === "rceil") return "⌉";
      if (cmd === "langle") return "⟨";
      if (cmd === "rangle") return "⟩";
      return cmd;
    }
    const ch = this.peek();
    this.pos++;
    return ch;
  }

  private formatTextRaw(raw: string): string {
    return raw
      .replaceAll("\\text{-}", "-")
      .replaceAll("--", "–")
      .replaceAll("\\%", "%")
      .replaceAll("\\&", "&")
      .replaceAll("\\_", "_")
      .replaceAll("\\{", "{")
      .replaceAll("\\}", "}")
      .replaceAll("\\,", "\u2009")
      .replaceAll("\\;", "\u2005")
      .replaceAll("\\ ", " ");
  }

  public parseSequence(stopTokens: readonly string[] = []): MathMlNode[] {
    const out: MathMlNode[] = [];
    while (!this.eof()) {
      this.skipSpaces();
      if (this.eof()) break;

      if (stopTokens.length > 0) {
        let hitStop = false;
        for (const tok of stopTokens) {
          if (this.src.startsWith(tok, this.pos)) {
            hitStop = true;
            break;
          }
        }
        if (hitStop) break;
      }

      if (this.peek() === "}") break;

      const atom = this.parseAtomWithScripts();
      if (atom) out.push(atom);
    }
    return out;
  }

  private parseAtomWithScripts(): MathMlNode | null {
    const base = this.parsePrimary();
    if (!base) return null;

    let sub: MathMlNode | null = null;
    let sup: MathMlNode | null = null;

    while (!this.eof()) {
      this.skipSpaces();
      const ch = this.peek();
      if (ch === "_" && sub === null) {
        this.pos++;
        sub = this.parseScriptArg();
      } else if (ch === "^" && sup === null) {
        this.pos++;
        sup = this.parseScriptArg();
      } else {
        break;
      }
    }

    if (sub && sup) {
      return { tag: "msubsup", children: [base, sub, sup] };
    }
    if (sub) {
      return { tag: "msub", children: [base, sub] };
    }
    if (sup) {
      return { tag: "msup", children: [base, sup] };
    }
    return base;
  }

  private parseScriptArg(): MathMlNode {
    this.skipSpaces();
    if (this.peek() === "{") {
      return this.parseGroup();
    }
    return this.parsePrimary() ?? mrow([]);
  }

  private parseGroup(): MathMlNode {
    this.skipSpaces();
    if (this.peek() !== "{") {
      return this.parsePrimary() ?? mrow([]);
    }
    this.pos++; // consume '{'
    const inner = this.parseSequence();
    if (this.peek() === "}") this.pos++;
    return mrow(inner);
  }

  private parsePrimary(): MathMlNode | null {
    this.skipSpaces();
    if (this.eof()) return null;

    const ch = this.peek();

    if (ch === "{") {
      return this.parseGroup();
    }

    if (ch === "\\") {
      return this.parseCommand();
    }

    // Number literal (supports thousands commas like 120,000 and decimals like 0.02888)
    if (/[0-9]/.test(ch)) {
      const start = this.pos;
      while (!this.eof() && /[0-9.]/.test(this.peek())) {
        this.pos++;
      }
      // Include thousands grouping `,ddd` only when followed by 3 digits
      while (
        this.peek() === "," &&
        /[0-9]{3}/.test(this.src.slice(this.pos + 1, this.pos + 4)) &&
        !/[0-9]/.test(this.src[this.pos + 4] ?? "")
      ) {
        this.pos += 4;
      }
      return mn(this.src.slice(start, this.pos));
    }

    // Single Latin letter identifier
    if (/[a-zA-Z]/.test(ch)) {
      this.pos++;
      return mi(ch);
    }

    // Operators and punctuation
    this.pos++;
    if (ch === "-") return mo("−");
    if (ch === "'") return mo("′");
    return mo(ch);
  }

  private parseCommand(): MathMlNode | null {
    const cmd = this.readCommandName();
    if (!cmd) return null;

    if (cmd === "!") {
      // Negative thin space — omit in MathML Core
      return null;
    }

    if (cmd in SPACING_COMMANDS) {
      const width = SPACING_COMMANDS[cmd] ?? "0.25em";
      return { tag: "mspace", attrs: { width } };
    }

    if (cmd === "%" || cmd === "&" || cmd === "_" || cmd === "{" || cmd === "}" || cmd === "#") {
      return mo(cmd);
    }

    if (SIZE_PREFIX_COMMANDS.has(cmd)) {
      const delim = this.readDelimiter();
      return delim ? mo(delim, { stretchy: "true" }) : null;
    }

    if (cmd === "frac" || cmd === "tfrac" || cmd === "dfrac") {
      const num = this.parseGroup();
      const den = this.parseGroup();
      return { tag: "mfrac", children: [num, den] };
    }

    if (cmd === "sqrt") {
      const idxRaw = this.readBracketRaw();
      const body = this.parseGroup();
      if (idxRaw !== null && idxRaw.trim().length > 0) {
        const idxNodes = new LatexParser(idxRaw).parseSequence();
        return { tag: "mroot", children: [body, mrow(idxNodes)] };
      }
      return { tag: "msqrt", children: [body] };
    }

    if (cmd === "left") {
      const open = this.readDelimiter();
      const inner = this.parseSequence(["\\right"]);
      let close = "";
      if (this.src.startsWith("\\right", this.pos)) {
        this.readCommandName(); // consume \right
        close = this.readDelimiter();
      }
      const children: MathMlNode[] = [];
      if (open) children.push(mo(open, { stretchy: "true", fence: "true" }));
      children.push(...inner);
      if (close) children.push(mo(close, { stretchy: "true", fence: "true" }));
      return mrow(children);
    }

    if (cmd === "begin") {
      const env = this.readBracedRaw().trim();
      return this.parseEnvironment(env);
    }

    if (cmd === "text" || cmd === "textrm") {
      const raw = this.readBracedRaw();
      return mtext(this.formatTextRaw(raw));
    }

    if (cmd === "mathrm" || cmd === "operatorname") {
      const raw = this.readBracedRaw();
      return mi(this.formatTextRaw(raw), { mathvariant: "normal" });
    }

    if (cmd === "mathbf") {
      const raw = this.readBracedRaw();
      return mi(this.formatTextRaw(raw), { mathvariant: "bold" });
    }

    if (cmd === "mathbb") {
      const raw = this.readBracedRaw().trim();
      const mapped = Array.from(raw)
        .map((c) => BLACKBOARD_MAP[c] ?? c)
        .join("");
      return mi(mapped, { mathvariant: "normal" });
    }

    if (cmd === "mathcal") {
      const raw = this.readBracedRaw().trim();
      const mapped = Array.from(raw)
        .map((c) => CALLIGRAPHIC_MAP[c] ?? c)
        .join("");
      return mi(mapped, { mathvariant: "normal" });
    }

    if (UPRIGHT_FUNCTIONS.has(cmd)) {
      return mi(cmd, { mathvariant: "normal" });
    }

    const sym = GREEK_AND_SYMBOLS[cmd];
    if (sym) {
      return sym.tag === "mi" ? mi(sym.ch) : mo(sym.ch);
    }

    // Safe fallback for any unrecognized command
    return mtext(cmd);
  }

  private parseEnvironment(env: string): MathMlNode {
    const endToken = `\\end{${env}}`;
    const rows: MathMlNode[] = [];
    while (!this.eof()) {
      this.skipSpaces();
      if (this.src.startsWith(endToken, this.pos)) {
        this.pos += endToken.length;
        break;
      }

      const cells: MathMlNode[] = [];
      while (!this.eof()) {
        const cellNodes = this.parseSequence(["&", "\\\\", endToken]);
        cells.push({ tag: "mtd", children: cellNodes.length > 0 ? cellNodes : [mrow([])] });
        if (this.src.startsWith("&", this.pos)) {
          this.pos++;
          continue;
        }
        break;
      }
      rows.push({ tag: "mtr", children: cells });
      if (this.src.startsWith("\\\\", this.pos)) {
        this.pos += 2;
      }
    }

    const table: MathMlNode = {
      tag: "mtable",
      attrs: { columnalign: "left left" },
      children: rows,
    };

    if (env === "cases") {
      return mrow([mo("{", { stretchy: "true", fence: "true" }), table]);
    }
    return table;
  }
}

/** Parse a standard LaTeX math expression into a pure `MathMlNode` AST. */
export function parseLatexToMathMlAst(latex: string): MathMlNode {
  try {
    const parser = new LatexParser(latex);
    const nodes = parser.parseSequence();
    return {
      tag: "math",
      attrs: { xmlns: MATHML_NS, display: "block" },
      children: nodes.length > 0 ? nodes : [mtext(latex)],
    };
  } catch {
    return {
      tag: "math",
      attrs: { xmlns: MATHML_NS, display: "block" },
      children: [mtext(latex)],
    };
  }
}

function escapeXmlText(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function serializeMathMlNode(node: MathMlNode): string {
  const attrStr = node.attrs
    ? Object.entries(node.attrs)
        .map(([k, v]) => ` ${k}="${escapeXmlText(v)}"`)
        .join("")
    : "";
  if (node.text !== undefined) {
    return `<${node.tag}${attrStr}>${escapeXmlText(node.text)}</${node.tag}>`;
  }
  const inner = (node.children ?? []).map((c) => serializeMathMlNode(c)).join("");
  return `<${node.tag}${attrStr}>${inner}</${node.tag}>`;
}

/** Render a standard LaTeX math expression to a MathML Core HTML/XML string. */
export function renderLatexToMathMlString(latex: string): string {
  return serializeMathMlNode(parseLatexToMathMlAst(latex));
}
