/* Comprueba respuestas numéricas y algebraicas sin gastar cuota de IA. */
(() => {
  "use strict";

  const FUNCS = {
    sqrt: Math.sqrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log: Math.log10,
    sin: Math.sin, sen: Math.sin, cos: Math.cos, tan: Math.tan,
  };
  const CONSTS = { pi: Math.PI, e: Math.E };
  const SAMPLES = [0.37, 1.13, 1.91, 2.71, 3.9, 5.2, -0.6, -1.7, -3.3];

  function normalize(text) {
    return String(text).toLowerCase().trim()
      .replace(/\$/g, "")
      .replace(/²/g, "^2").replace(/³/g, "^3")
      .replace(/√/g, " sqrt ").replace(/π/g, " pi ")
      .replace(/[·×]/g, "*").replace(/÷/g, "/").replace(/[−–]/g, "-")
      .replace(/(\d),(\d)/g, "$1.$2")
      // Se acepta un encabezado como "x =", "y =" o "f'(x) =".
      .replace(/^[a-z]'{0,2}\s*(\([a-z]\))?\s*=/, "")
      .replace(/\.$/, "");
  }

  // Convierte el texto en una función (vars) => número. Lanza error si no se entiende.
  function compile(text) {
    const src = normalize(text);
    const tokens = src.match(/\d+(\.\d+)?|[a-z]+|\S/g);
    if (!tokens || src.length > 200) throw new Error("vacío");
    // "xy" son dos variables; los nombres de función y constantes se respetan.
    const list = tokens.flatMap((t) => (/^[a-z]+$/.test(t) && !FUNCS[t] && !CONSTS[t] ? t.split("") : [t]));
    const vars = new Set();
    let i = 0;
    const peek = () => list[i];
    const startsPrimary = () => peek() !== undefined && /^(\d|[a-z]|\()/.test(peek());

    function sum() {
      let left = product();
      while (peek() === "+" || peek() === "-") {
        const op = list[i++], a = left, b = product();
        left = op === "+" ? (v) => a(v) + b(v) : (v) => a(v) - b(v);
      }
      return left;
    }
    function product() {
      let left = unary();
      for (;;) {
        if (peek() === "*" || peek() === "/") {
          const op = list[i++], a = left, b = unary();
          left = op === "*" ? (v) => a(v) * b(v) : (v) => a(v) / b(v);
        } else if (startsPrimary()) { // multiplicación implícita: 2x, 3(x+1)
          const a = left, b = power();
          left = (v) => a(v) * b(v);
        } else return left;
      }
    }
    function unary() {
      if (peek() === "-") { i++; const a = unary(); return (v) => -a(v); }
      if (peek() === "+") { i++; return unary(); }
      return power();
    }
    function power() {
      const base = primary();
      if (peek() !== "^") return base;
      i++;
      const exp = unary();
      return (v) => Math.pow(base(v), exp(v));
    }
    function primary() {
      const t = list[i++];
      if (t === undefined) throw new Error("incompleto");
      if (/^\d/.test(t)) { const n = Number(t); return () => n; }
      if (t === "(") {
        const inner = sum();
        if (list[i++] !== ")") throw new Error("falta )");
        return inner;
      }
      if (FUNCS[t]) { const f = FUNCS[t], a = power(); return (v) => f(a(v)); }
      if (t in CONSTS) { const n = CONSTS[t]; return () => n; }
      if (/^[a-z]$/.test(t)) { vars.add(t); return (v) => v[t]; }
      throw new Error("símbolo " + t);
    }

    const fn = sum();
    if (i < list.length) throw new Error("sobra " + list[i]);
    return { fn, vars };
  }

  const close = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));

  /** true: equivalentes · false: distintas · null: no se puede saber aquí. */
  function equivalent(answer, expected) {
    let a, b;
    try { a = compile(answer); b = compile(expected); } catch (_) { return null; }
    const names = [...new Set([...a.vars, ...b.vars])];
    let checked = 0;
    for (let s = 0; s < (names.length ? SAMPLES.length : 1); s++) {
      const values = {};
      names.forEach((n, k) => (values[n] = SAMPLES[(s + k * 2) % SAMPLES.length]));
      const x = a.fn(values), y = b.fn(values);
      if (!Number.isFinite(x) && !Number.isFinite(y)) continue;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !close(x, y)) return false;
      checked++;
    }
    return checked >= (names.length ? 3 : 1) ? true : null;
  }

  /** Función de x para graficar, o null si no se entiende. */
  function curve(text) {
    try {
      const { fn, vars } = compile(text);
      if ([...vars].some((v) => v !== "x")) return null;
      return (x) => fn({ x });
    } catch (_) { return null; }
  }

  const api = { equivalent, curve };
  if (typeof module !== "undefined") module.exports = api;
  else window.TritonMath = api;
})();