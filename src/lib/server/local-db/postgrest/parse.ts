/**
 * Parsers for the PostgREST request grammar that supabase-js produces:
 * the `select` parameter, filter values, logic trees (`or`/`and`) and `order`.
 * See https://docs.postgrest.org/en/stable/references/api/tables_views.html
 */

export class PostgrestRequestError extends Error {
  constructor(
    message: string,
    readonly code = "PGRST100",
    readonly status = 400,
    readonly details: string | null = null,
    readonly hint: string | null = null
  ) {
    super(message);
    this.name = "PostgrestRequestError";
  }
}
/** A column reference with an optional JSON path, e.g. `metadata->a->>b`. */
export type FieldRef = {
  name: string;
  jsonPath: { op: "->" | "->>"; key: string }[];
};
export type SelectColumn = { kind: "column"; field: FieldRef; alias?: string; cast?: string };
export type SelectStar = { kind: "star" };
export type SelectEmbed = {
  kind: "embed";
  relation: string;
  alias?: string;
  hint?: string;
  joinType: "left" | "inner";
  spread: boolean;
  select: SelectItem[];
};
export type SelectItem = SelectColumn | SelectStar | SelectEmbed;
const IDENT = /[A-Za-z0-9_$À-￿-]/;
class Cursor {
  pos = 0;
  constructor(readonly text: string) {}
  peek(n = 0) {
    return this.text[this.pos + n];
  }
  startsWith(s: string) {
    return this.text.startsWith(s, this.pos);
  }
  eof() {
    return this.pos >= this.text.length;
  }
  fail(what: string): never {
    throw new PostgrestRequestError(
      `"failed to parse select parameter (${this.text})"`,
      "PGRST100",
      400,
      `unexpected "${this.peek() ?? "end of input"}" at ${this.pos}, expecting ${what}`
    );
  }
  ident(): string {
    if (this.peek() === '"') {
      const end = this.text.indexOf('"', this.pos + 1);
      if (end < 0) this.fail("closing quote");
      const value = this.text.slice(this.pos + 1, end);
      this.pos = end + 1;
      return value;
    }
    const start = this.pos;
    while (!this.eof() && IDENT.test(this.peek()) && !this.startsWith("->")) this.pos++;
    if (start === this.pos) this.fail("identifier");
    return this.text.slice(start, this.pos);
  }
}
function parseField(cursor: Cursor, firstName?: string): FieldRef {
  const name = firstName ?? cursor.ident();
  const jsonPath: FieldRef["jsonPath"] = [];
  while (cursor.startsWith("->")) {
    const op = cursor.startsWith("->>") ? "->>" : "->";
    cursor.pos += op.length;
    jsonPath.push({ op, key: cursor.ident() });
  }
  return { name, jsonPath };
}
function parseSelectList(cursor: Cursor, nested: boolean): SelectItem[] {
  const items: SelectItem[] = [];
  if (nested && cursor.peek() === ")") return items;
  for (;;) {
    items.push(parseSelectItem(cursor));
    if (cursor.peek() === ",") {
      cursor.pos++;
      continue;
    }
    break;
  }
  return items;
}
function parseSelectItem(cursor: Cursor): SelectItem {
  if (cursor.peek() === "*") {
    cursor.pos++;
    return { kind: "star" };
  }
  let spread = false;
  if (cursor.startsWith("...")) {
    spread = true;
    cursor.pos += 3;
  }
  let alias: string | undefined;
  let name = cursor.ident();
  if (cursor.peek() === ":" && cursor.peek(1) !== ":") {
    cursor.pos++;
    alias = name;
    if (cursor.startsWith("...")) {
      spread = true;
      cursor.pos += 3;
    }
    name = cursor.ident();
  }
  const hints: string[] = [];
  while (cursor.peek() === "!") {
    cursor.pos++;
    hints.push(cursor.ident());
  }
  if (cursor.peek() === "(") {
    cursor.pos++;
    const select = parseSelectList(cursor, true);
    if (cursor.peek() !== ")") cursor.fail('")"');
    cursor.pos++;
    let joinType: SelectEmbed["joinType"] = "left";
    let hint: string | undefined;
    for (const h of hints) {
      if (h === "inner" || h === "left") joinType = h;
      else hint = h;
    }
    return { kind: "embed", relation: name, alias, hint, joinType, spread, select };
  }
  if (hints.length) cursor.fail('"("');
  const field = parseField(cursor, name);
  let cast: string | undefined;
  if (cursor.startsWith("::")) {
    cursor.pos += 2;
    cast = cursor.ident();
  }
  return { kind: "column", field, alias, cast };
}
export function parseSelect(text: string | null | undefined): SelectItem[] {
  if (!text) return [{ kind: "star" }];
  const cursor = new Cursor(text);
  const items = parseSelectList(cursor, false);
  if (!cursor.eof()) cursor.fail('"," or end of input');
  return items;
}
export function parseFieldRef(text: string): FieldRef {
  const cursor = new Cursor(text);
  const field = parseField(cursor);
  if (!cursor.eof()) throw new PostgrestRequestError(`"failed to parse filter column (${text})"`);
  return field;
}
/* ----------------------------- filters ----------------------------- */

export const FILTER_OPERATORS = [
  "eq", "neq", "gt", "gte", "lt", "lte", "like", "ilike", "match", "imatch", "is", "isdistinct",
  "in", "cs", "cd", "ov", "sl", "sr", "nxr", "nxl", "adj", "fts", "plfts", "phfts", "wfts"
] as const;
export type FilterOperator = (typeof FILTER_OPERATORS)[number];
export type Filter = {
  kind: "filter";
  field: FieldRef;
  negate: boolean;
  op: FilterOperator;
  /** Full-text search configuration, e.g. `fts(english)`. */
  config?: string;
  /** Raw value; for `in` the parsed list. */
  value: string | string[];
};
export type LogicTree = { kind: "logic"; op: "and" | "or"; negate: boolean; children: Condition[] };
export type Condition = Filter | LogicTree;
const OPERATOR_SET = new Set<string>(FILTER_OPERATORS);
/** Parse the right-hand side of `col=<value>`, e.g. `not.in.(a,b)`. */
export function parseFilterValue(field: FieldRef, raw: string): Filter {
  let rest = raw;
  let negate = false;
  if (rest.startsWith("not.")) {
    negate = true;
    rest = rest.slice(4);
  }
  const dot = rest.indexOf(".");
  if (dot < 0) throw new PostgrestRequestError(`"failed to parse filter (${raw})"`);
  let opText = rest.slice(0, dot);
  const value = rest.slice(dot + 1);
  let config: string | undefined;
  const configMatch = /^([a-z]+)\(([^)]+)\)$/.exec(opText);
  if (configMatch) {
    opText = configMatch[1];
    config = configMatch[2];
  }
  if (!OPERATOR_SET.has(opText)) throw new PostgrestRequestError(`"failed to parse filter (${raw})"`, "PGRST100", 400, `unknown operator "${opText}"`);
  const op = opText as FilterOperator;
  if (op === "in") return { kind: "filter", field, negate, op, value: parseList(value) };
  return { kind: "filter", field, negate, op, config, value };
}
/** Parse `(a,"b,c",d)` into its items, honouring double quotes and backslash escapes. */
export function parseList(text: string): string[] {
  if (!text.startsWith("(") || !text.endsWith(")")) throw new PostgrestRequestError(`"failed to parse list (${text})"`);
  return splitTopLevel(text.slice(1, -1)).map(unquote);
}
function unquote(value: string): string {
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1).replace(/\\(.)/g, "$1");
  }
  return value;
}
/** Split on commas that are outside parentheses, braces and double quotes. */
export function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === "(" || c === "{" || c === "[") depth++;
    else if (c === ")" || c === "}" || c === "]") depth--;
    else if (c === "," && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  if (start < text.length || text.length > 0) parts.push(text.slice(start));
  return parts.filter((p) => p.length > 0);
}
/** Parse a logic tree such as `(a.eq.1,and(b.is.null,c.gt.2))` for an `or`/`and` key. */
export function parseLogicTree(op: "and" | "or", negate: boolean, raw: string): LogicTree {
  if (!raw.startsWith("(") || !raw.endsWith(")")) throw new PostgrestRequestError(`"failed to parse logic tree (${raw})"`);
  const children = splitTopLevel(raw.slice(1, -1)).map(parseLogicItem);
  return { kind: "logic", op, negate, children };
}
function parseLogicItem(item: string): Condition {
  const nested = /^(not\.)?(and|or)(\([\s\S]*\))$/.exec(item);
  if (nested) return parseLogicTree(nested[2] as "and" | "or", Boolean(nested[1]), nested[3]);
  // `col.op.value` where col may contain a JSON path (`a->b`) but no dots.
  const cursor = new Cursor(item);
  const field = parseField(cursor);
  if (cursor.peek() !== ".") throw new PostgrestRequestError(`"failed to parse logic tree (${item})"`);
  return parseFilterValue(field, item.slice(cursor.pos + 1));
}
/* ------------------------------ order ------------------------------ */

export type OrderTerm = { field: FieldRef; relation?: string; direction: "asc" | "desc"; nulls?: "first" | "last" };
export function parseOrder(raw: string): OrderTerm[] {
  return splitTopLevel(raw).map((term) => {
    const cursor = new Cursor(term);
    let relation: string | undefined;
    let field = parseField(cursor);
    if (cursor.peek() === "(") {
      // relation(column) ordering on an embedded resource
      relation = field.name;
      cursor.pos++;
      field = parseField(cursor);
      if (cursor.peek() !== ")") throw new PostgrestRequestError(`"failed to parse order (${raw})"`);
      cursor.pos++;
    }
    const modifiers = cursor.eof() ? [] : term.slice(cursor.pos + 1).split(".");
    const result: OrderTerm = { field, relation, direction: "asc" };
    for (const m of modifiers) {
      if (m === "asc" || m === "desc") result.direction = m;
      else if (m === "nullsfirst") result.nulls = "first";
      else if (m === "nullslast") result.nulls = "last";
      else if (m) throw new PostgrestRequestError(`"failed to parse order (${raw})"`);
    }
    return result;
  });
}
/* ------------------------------ prefer ----------------------------- */

export type Preferences = {
  returnRepresentation: boolean;
  returnHeadersOnly: boolean;
  count?: "exact" | "planned" | "estimated";
  resolution?: "merge-duplicates" | "ignore-duplicates";
  missingDefault: boolean;
  txRollback: boolean;
};
export function parsePrefer(header: string | null): Preferences {
  const prefs: Preferences = { returnRepresentation: false, returnHeadersOnly: false, missingDefault: false, txRollback: false };
  if (!header) return prefs;
  for (const token of header.split(",").map((t) => t.trim())) {
    const [key, value] = token.split("=");
    if (key === "return") {
      prefs.returnRepresentation = value === "representation";
      prefs.returnHeadersOnly = value === "headers-only";
    } else if (key === "count" && (value === "exact" || value === "planned" || value === "estimated")) prefs.count = value;
    else if (key === "resolution" && (value === "merge-duplicates" || value === "ignore-duplicates")) prefs.resolution = value;
    else if (key === "missing") prefs.missingDefault = value === "default";
    else if (key === "tx") prefs.txRollback = value === "rollback";
  }
  return prefs;
}
