/**
 * Pure zero-dependency helpers for rendering rich whiteboard elements:
 * - Markdown tables (`parseMarkdownTable`)
 * - Readable math equations (`formatMathText`)
 * - Syntax-highlighted code tokens (`tokenizeCodeLine`)
 * Shared by Canvas2D renderer and publication-grade SVG exporter.
 */

export function parseMarkdownTable(text: string): { headers: string[]; rows: string[][] } {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((l) => !/^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(l));
  if (lines.length === 0) return { headers: [], rows: [] };
  const splitRow = (line: string) => {
    const trimmed = line.replace(/^\|/, "").replace(/\|$/, "");
    return trimmed.split("|").map((c) => c.trim());
  };
  const parsed = lines.map(splitRow);
  const colCount = Math.max(1, ...parsed.map((r) => r.length));
  const normalize = (r: string[]) => Array.from({ length: colCount }, (_, i) => r[i] ?? "");
  return {
    headers: normalize(parsed[0]!),
    rows: parsed.slice(1).map(normalize)
  };
}

const SUPERSCRIPTS: Record<string, string> = {
  "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴",
  "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹",
  "+": "⁺", "-": "⁻", "=": "⁼", "(": "⁽", ")": "⁾",
  "n": "ⁿ", "i": "ⁱ", "x": "ˣ", "y": "ʸ"
};

const SUBSCRIPTS: Record<string, string> = {
  "0": "₀", "1": "₁", "2": "₂", "3": "₃", "4": "₄",
  "5": "₅", "6": "₆", "7": "₇", "8": "₈", "9": "₉",
  "+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎",
  "a": "ₐ", "e": "ₑ", "h": "ₕ", "i": "ᵢ", "j": "ⱼ",
  "k": "ₖ", "l": "ₗ", "m": "ₘ", "n": "ₙ", "o": "ₒ",
  "p": "ₚ", "r": "ᵣ", "s": "ₛ", "t": "ₜ", "u": "ᵤ",
  "v": "ᵥ", "x": "ₓ"
};

const LATEX_SYMBOLS: Array<[RegExp, string]> = [
  [/\\text\{([^}]*)\}/g, "$1"],
  [/\\mathrm\{([^}]*)\}/g, "$1"],
  [/\\mathbf\{([^}]*)\}/g, "$1"],
  [/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "($1)/($2)"],
  [/\\sqrt\{([^{}]+)\}/g, "√($1)"],
  [/\\rightarrow|\\to\b/g, "→"],
  [/\\leftarrow\b/g, "←"],
  [/\\leftrightarrow\b/g, "↔"],
  [/\\Rightarrow\b/g, "⇒"],
  [/\\neq|\\ne\b/g, "≠"],
  [/\\leq|\\le\b/g, "≤"],
  [/\\geq|\\ge\b/g, "≥"],
  [/\\approx\b/g, "≈"],
  [/\\equiv\b/g, "≡"],
  [/\\times\b/g, "×"],
  [/\\cdot\b/g, "·"],
  [/\\div\b/g, "÷"],
  [/\\pm\b/g, "±"],
  [/\\infty\b/g, "∞"],
  [/\\sum\b/g, "∑"],
  [/\\prod\b/g, "∏"],
  [/\\int\b/g, "∫"],
  [/\\partial\b/g, "∂"],
  [/\\nabla\b/g, "∇"],
  [/\\in\b/g, "∈"],
  [/\\notin\b/g, "∉"],
  [/\\subset\b/g, "⊂"],
  [/\\cup\b/g, "∪"],
  [/\\cap\b/g, "∩"],
  [/\\forall\b/g, "∀"],
  [/\\exists\b/g, "∃"],
  [/\\alpha\b/g, "α"],
  [/\\beta\b/g, "β"],
  [/\\gamma\b/g, "γ"],
  [/\\delta\b/g, "δ"],
  [/\\Delta\b/g, "Δ"],
  [/\\epsilon|\\varepsilon\b/g, "ε"],
  [/\\theta\b/g, "θ"],
  [/\\lambda\b/g, "λ"],
  [/\\mu\b/g, "μ"],
  [/\\pi\b/g, "π"],
  [/\\sigma\b/g, "σ"],
  [/\\Sigma\b/g, "Σ"],
  [/\\phi|\\varphi\b/g, "φ"],
  [/\\omega\b/g, "ω"],
  [/\\Omega\b/g, "Ω"],
  [/\\left|\\right/g, ""]
];

function toScript(raw: string, map: Record<string, string>, fallbackPrefix: string): string {
  const chars = Array.from(raw);
  if (chars.every((c) => map[c] !== undefined)) {
    return chars.map((c) => map[c]!).join("");
  }
  return `${fallbackPrefix}(${raw})`;
}

/**
 * Converts common LaTeX expressions into crisp, universally legible mathematical Unicode text
 * that renders identically at any zoom in Canvas2D, PNG exports, SVG exports, and vision snapshots.
 */
export function formatMathText(input: string): string {
  let out = input.replace(/^\$\$|\$\$$/g, "").replace(/^\$|\$$/g, "");
  for (let pass = 0; pass < 2; pass++) {
    for (const [re, rep] of LATEX_SYMBOLS) {
      out = out.replace(re, rep);
    }
  }
  // Convert ^{...} and ^x superscripts
  out = out.replace(/\^\{([^{}]+)\}/g, (_, g: string) => toScript(g, SUPERSCRIPTS, "^"));
  out = out.replace(/\^([0-9nixy+\-])/g, (_, g: string) => SUPERSCRIPTS[g] ?? `^${g}`);
  // Convert _{...} and _x subscripts
  out = out.replace(/_\{([^{}]+)\}/g, (_, g: string) => toScript(g, SUBSCRIPTS, "_"));
  out = out.replace(/_([0-9a-eh-npr-vx+\-])/g, (_, g: string) => SUBSCRIPTS[g] ?? `_${g}`);
  // Clean single-atom fraction parens like (1)/(2) -> 1/2
  out = out.replace(/\(([a-zA-Z0-9π]+)\)\/\(([a-zA-Z0-9π]+)\)/g, "$1/$2");
  return out.replace(/[{}]/g, "").replace(/\s{2,}/g, " ").trim();
}

export type CodeTokenKind = "plain" | "keyword" | "string" | "number" | "comment" | "type";

export interface CodeToken {
  kind: CodeTokenKind;
  text: string;
}

const CODE_KEYWORDS = new Set([
  "const", "let", "var", "function", "return", "if", "else", "for", "while", "switch", "case", "break",
  "continue", "try", "catch", "finally", "throw", "new", "class", "extends", "import", "from", "export",
  "default", "async", "await", "interface", "type", "enum", "true", "false", "null", "undefined",
  "def", "elif", "lambda", "pass", "with", "as", "in", "not", "and", "or", "None", "True", "False",
  "SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES", "UPDATE", "DELETE", "JOIN", "ON", "GROUP", "BY",
  "ORDER", "LIMIT", "CREATE", "TABLE", "INDEX", "fn", "pub", "mut", "impl", "struct", "match", "func", "go"
]);

/**
 * Lightweight single-line syntax tokenizer for code_block elements.
 */
export function tokenizeCodeLine(line: string, _language?: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  let i = 0;
  while (i < line.length) {
    // Line comments
    if ((line[i] === "/" && line[i + 1] === "/") || (line[i] === "#" && (i === 0 || line[i - 1] === " ")) || (line[i] === "-" && line[i + 1] === "-")) {
      tokens.push({ kind: "comment", text: line.slice(i) });
      break;
    }
    // Strings
    const q = line[i];
    if (q === '"' || q === "'" || q === "`") {
      let j = i + 1;
      while (j < line.length && (line[j] !== q || line[j - 1] === "\\")) j++;
      tokens.push({ kind: "string", text: line.slice(i, Math.min(line.length, j + 1)) });
      i = j + 1;
      continue;
    }
    // Numbers
    if (/[0-9]/.test(line[i]!) && (i === 0 || !/[A-Za-z_]/.test(line[i - 1]!))) {
      let j = i + 1;
      while (j < line.length && /[0-9._xXa-fA-F]/.test(line[j]!)) j++;
      tokens.push({ kind: "number", text: line.slice(i, j) });
      i = j;
      continue;
    }
    // Identifiers / keywords / PascalCase types
    if (/[A-Za-z_$]/.test(line[i]!)) {
      let j = i + 1;
      while (j < line.length && /[A-Za-z0-9_$]/.test(line[j]!)) j++;
      const word = line.slice(i, j);
      if (CODE_KEYWORDS.has(word) || CODE_KEYWORDS.has(word.toUpperCase())) {
        tokens.push({ kind: "keyword", text: word });
      } else if (/^[A-Z][A-Za-z0-9_]*$/.test(word)) {
        tokens.push({ kind: "type", text: word });
      } else {
        tokens.push({ kind: "plain", text: word });
      }
      i = j;
      continue;
    }
    // Punctuation / whitespace
    let j = i + 1;
    while (j < line.length && !/[A-Za-z0-9_$"'`/#-]/.test(line[j]!)) j++;
    tokens.push({ kind: "plain", text: line.slice(i, j) });
    i = j;
  }
  return tokens;
}

export function getCodeTokenColor(kind: CodeTokenKind, dark: boolean): string {
  if (dark) {
    switch (kind) {
      case "keyword": return "#FF9E8A";
      case "string": return "#8CE0A9";
      case "number": return "#FFD08A";
      case "comment": return "#8B9188";
      case "type": return "#6AD5DA";
      default: return "#EAE8E3";
    }
  }
  switch (kind) {
    case "keyword": return "#8C2D19";
    case "string": return "#1B6B3A";
    case "number": return "#8A5300";
    case "comment": return "#6E6761";
    case "type": return "#00696D";
    default: return "#1B1C1A";
  }
}
