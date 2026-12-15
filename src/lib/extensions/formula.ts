/**
 * Formulas for extension compute tools: numbers, named inputs, + - * /,
 * parentheses and min, max, round, abs, and when(test, then, otherwise), which
 * picks `then` when test is above zero. A small recursive-descent parser that
 * never evaluates JavaScript, with bounded length, depth and steps.
 */
const FUNCTIONS = new Set(["min", "max", "round", "abs", "when"]);
const MAX_LENGTH = 400;
const MAX_DEPTH = 24;
type Node =
  | { kind: "num"; value: number }
  | { kind: "var"; name: string }
  | { kind: "neg"; arg: Node }
  | { kind: "bin"; op: "+" | "-" | "*" | "/"; left: Node; right: Node }
  | { kind: "call"; name: string; args: Node[] };
class FormulaSyntaxError extends Error {}
function parse(text: string): Node {
  if (typeof text !== "string" || !text.trim() || text.length > MAX_LENGTH) throw new FormulaSyntaxError(`must be 1-${MAX_LENGTH} characters`);
  let offset = 0;
  let steps = 0;
  const skip = () => { while (offset < text.length && /\s/.test(text[offset])) offset++; };
  const fail = (what: string): never => { throw new FormulaSyntaxError(`${what} at position ${offset + 1}`); };
  function atom(depth: number): Node {
    if (depth > MAX_DEPTH || ++steps > 400) fail("too complex");
    skip();
    const ch = text[offset];
    if (ch === "-" || ch === "+") { offset++; const arg = atom(depth + 1); return ch === "-" ? { kind: "neg", arg } : arg; }
    if (ch === "(") { offset++; const inner = sum(depth + 1); skip(); if (text[offset++] !== ")") fail("missing )"); return inner; }
    const num = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(text.slice(offset));
    if (num) { offset += num[0].length; return { kind: "num", value: Number(num[0]) }; }
    const name = /^[a-z][a-z0-9_]*/.exec(text.slice(offset));
    if (!name) return fail("expected a number or name");
    offset += name[0].length;
    skip();
    if (text[offset] !== "(") return { kind: "var", name: name[0] };
    if (!FUNCTIONS.has(name[0])) fail(`unknown function ${name[0]}`);
    offset++;
    const args: Node[] = [];
    skip();
    if (text[offset] !== ")") {
      for (;;) {
        args.push(sum(depth + 1));
        skip();
        if (text[offset] === ",") { offset++; continue; }
        break;
      }
    }
    if (text[offset++] !== ")") fail("missing )");
    if (!args.length || args.length > 8 || (name[0] === "abs" && args.length !== 1) || (name[0] === "round" && args.length > 2) || (name[0] === "when" && args.length !== 3)) fail(`wrong number of arguments for ${name[0]}`);
    return { kind: "call", name: name[0], args };
  }
  function product(depth: number): Node {
    let left = atom(depth);
    for (;;) { skip(); const op = text[offset]; if (op !== "*" && op !== "/") return left; offset++; left = { kind: "bin", op, left, right: atom(depth) }; }
  }
  function sum(depth: number): Node {
    let left = product(depth);
    for (;;) { skip(); const op = text[offset]; if (op !== "+" && op !== "-") return left; offset++; left = { kind: "bin", op, left, right: product(depth) }; }
  }
  const tree = sum(0);
  skip();
  if (offset !== text.length) fail("unexpected text");
  return tree;
}
function names(node: Node, into = new Set<string>()): Set<string> {
  if (node.kind === "var") into.add(node.name);
  else if (node.kind === "neg") names(node.arg, into);
  else if (node.kind === "bin") { names(node.left, into); names(node.right, into); }
  else if (node.kind === "call") node.args.forEach((a) => names(a, into));
  return into;
}
/** Why a formula is not usable with these names, or undefined when it is. */
export function checkFormula(formula: string, known: ReadonlySet<string>): string | undefined {
  try {
    const unknown = [...names(parse(formula))].filter((n) => !known.has(n));
    return unknown.length ? `unknown name ${unknown.join(", ")}` : undefined;
  } catch (error) {
    return error instanceof FormulaSyntaxError ? error.message : "invalid formula";
  }
}
export class FormulaInputMissing extends Error {
  constructor(readonly input: string) { super(`FORMULA_INPUT_MISSING:${input}`); }
}
function evaluate(node: Node, vars: Readonly<Record<string, number | undefined>>): number {
  const checked = (value: number) => { if (!Number.isFinite(value)) throw new Error("FORMULA_NOT_FINITE"); return value; };
  switch (node.kind) {
    case "num": return node.value;
    case "var": {
      const value = vars[node.name];
      if (typeof value !== "number" || !Number.isFinite(value)) throw new FormulaInputMissing(node.name);
      return value;
    }
    case "neg": return -evaluate(node.arg, vars);
    case "bin": {
      const a = evaluate(node.left, vars), b = evaluate(node.right, vars);
      return checked(node.op === "+" ? a + b : node.op === "-" ? a - b : node.op === "*" ? a * b : a / b);
    }
    case "call": {
      // Only the chosen branch is evaluated, so the other may use inputs that are missing.
      if (node.name === "when") return evaluate(node.args[0], vars) > 0 ? evaluate(node.args[1], vars) : evaluate(node.args[2], vars);
      const args = node.args.map((a) => evaluate(a, vars));
      if (node.name === "min") return Math.min(...args);
      if (node.name === "max") return Math.max(...args);
      if (node.name === "abs") return Math.abs(args[0]);
      const factor = 10 ** Math.max(0, Math.min(6, Math.trunc(args[1] ?? 0)));
      return Math.round(args[0] * factor) / factor;
    }
  }
}
/** Evaluate a formula. Throws FormulaInputMissing when a needed input has no value. */
export function evaluateFormula(formula: string, vars: Readonly<Record<string, number | undefined>>): number {
  const result = evaluate(parse(formula), vars);
  return Object.is(result, -0) ? 0 : result;
}
