/**
 * Amount fields accept simple sums: "24.99+3.50", "3x4.25", "120/3". Parsed by hand (no eval).
 * Thousands commas are dropped ("1,200.50"); a lone comma with 1–2 decimals reads as a decimal point ("12,50").
 */

const OPS = /[+\-*/x×÷]/;

/** True when the text has an operator after its first character (a leading minus isn't math). */
export function isMathExpr(text: string): boolean {
  return OPS.test(text.trim().slice(1));
}

function normalizeNumber(raw: string): string {
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw)) return raw.replace(/,/g, "");
  if (/^\d+,\d{1,2}$/.test(raw)) return raw.replace(",", ".");
  return raw;
}

/** The value of an amount expression rounded to cents, or null when it isn't one. */
export function evalAmount(text: string): number | null {
  const src = text.replace(/[\s$€£₹¥]/g, "").replace(/[x×]/gi, "*").replace(/÷/g, "/");
  if (!src) return null;
  const found = src.match(/\d[\d,]*(?:\.\d*)?|\.\d+|[+\-*/()]/g);
  if (!found || found.join("") !== src) return null;
  const tokens: string[] = found;
  let i = 0;
  const peek = () => tokens[i];
  const num = (): number => {
    const t = tokens[i++];
    if (t === "(") {
      const v = expr();
      if (tokens[i++] !== ")") throw new Error("paren");
      return v;
    }
    if (t === "-") return -num();
    if (t === undefined || /[+\-*/()]/.test(t)) throw new Error("number");
    const n = Number(normalizeNumber(t));
    if (!Number.isFinite(n)) throw new Error("number");
    return n;
  };
  const term = (): number => {
    let v = num();
    while (peek() === "*" || peek() === "/") {
      const op = tokens[i++];
      const r = num();
      v = op === "*" ? v * r : v / r;
    }
    return v;
  };
  function expr(): number {
    let v = term();
    while (peek() === "+" || peek() === "-") {
      const op = tokens[i++];
      const r = term();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  }
  try {
    const v = expr();
    if (i !== tokens.length || !Number.isFinite(v)) return null;
    return Math.round(v * 100) / 100;
  } catch {
    return null;
  }
}
