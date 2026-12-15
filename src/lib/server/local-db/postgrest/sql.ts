import { PostgrestRequestError, type Condition, type FieldRef, type Filter, type OrderTerm, type SelectItem } from "./parse";
import { resolveRelationship, type FunctionInfo, type SchemaCache } from "./schema-cache";
export function quoteIdent(name: string) {
  return `"${name.replace(/"/g, '""')}"`;
}
function quoteLiteral(value: string) {
  return `'${value.replace(/'/g, "''")}'`;
}
export class Params {
  readonly values: unknown[] = [];
  add(value: unknown) {
    this.values.push(value);
    return `$${this.values.length}`;
  }
}
/** Filters, ordering and paging for one level of the request (the root or an embed path). */
export type LevelOptions = {
  conditions: Condition[];
  order?: OrderTerm[];
  limit?: number;
  offset?: number;
};
export type BuildContext = {
  cache: SchemaCache;
  params: Params;
  /** Options per embed path, e.g. "candidate" or "a.b". The root is "". */
  levels: Map<string, LevelOptions>;
  aliasCounter: number;
};
export function newContext(cache: SchemaCache, levels: Map<string, LevelOptions>, params = new Params()): BuildContext {
  return { cache, params, levels, aliasCounter: 0 };
}
function nextAlias(ctx: BuildContext, prefix = "_t") {
  ctx.aliasCounter += 1;
  return `${prefix}${ctx.aliasCounter}`;
}
export function fieldSql(alias: string, field: FieldRef) {
  let sql = `${alias}.${quoteIdent(field.name)}`;
  for (const step of field.jsonPath) {
    const key = /^-?\d+$/.test(step.key) ? step.key : quoteLiteral(step.key);
    sql += `${step.op}${key}`;
  }
  return sql;
}
function defaultColumnName(field: FieldRef) {
  return field.jsonPath.length ? field.jsonPath[field.jsonPath.length - 1].key : field.name;
}
const COMPARISON: Record<string, string> = {
  eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=",
  like: "like", ilike: "ilike", match: "~", imatch: "~*",
  cs: "@>", cd: "<@", ov: "&&", sl: "<<", sr: ">>", nxr: "&<", nxl: "&>", adj: "-|-"
};
const FTS_FUNCTION: Record<string, string> = {
  fts: "to_tsquery", plfts: "plainto_tsquery", phfts: "phraseto_tsquery", wfts: "websearch_to_tsquery"
};
function filterSql(ctx: BuildContext, alias: string, filter: Filter): string {
  const column = fieldSql(alias, filter.field);
  let sql: string;
  if (filter.op === "is") {
    const value = String(filter.value).toLowerCase();
    const keyword = { null: "null", not_null: "not null", true: "true", false: "false", unknown: "unknown" }[value];
    if (!keyword) throw new PostgrestRequestError(`"failed to parse filter (is.${filter.value})"`);
    sql = `${column} is ${keyword}`;
  } else if (filter.op === "isdistinct") {
    sql = `${column} is distinct from ${ctx.params.add(filter.value)}`;
  } else if (filter.op === "in") {
    const list = filter.value as string[];
    sql = list.length ? `${column} in (${list.map((v) => ctx.params.add(v)).join(", ")})` : "false";
  } else if (filter.op in FTS_FUNCTION) {
    const config = filter.config ? `${quoteLiteral(filter.config)}::regconfig, ` : "";
    sql = `${column} @@ ${FTS_FUNCTION[filter.op]}(${config}${ctx.params.add(filter.value)})`;
  } else {
    let value = String(filter.value);
    if (filter.op === "like" || filter.op === "ilike") value = value.replace(/\*/g, "%");
    sql = `${column} ${COMPARISON[filter.op]} ${ctx.params.add(value)}`;
  }
  return filter.negate ? `not (${sql})` : sql;
}
export function conditionSql(ctx: BuildContext, alias: string, condition: Condition): string {
  if (condition.kind === "filter") return filterSql(ctx, alias, condition);
  const parts = condition.children.map((c) => conditionSql(ctx, alias, c));
  const joined = parts.length ? `(${parts.join(condition.op === "and" ? " and " : " or ")})` : condition.op === "and" ? "true" : "false";
  return condition.negate ? `not ${joined}` : joined;
}
function orderSql(alias: string, order: OrderTerm[]) {
  return order
    .map((term) => {
      if (term.relation) throw new PostgrestRequestError("Ordering by an embedded resource is not supported by the local database.", "PGRST100");
      let sql = `${fieldSql(alias, term.field)} ${term.direction}`;
      if (term.nulls) sql += ` nulls ${term.nulls}`;
      return sql;
    })
    .join(", ");
}
export type BuiltSelect = {
  /** `select <columns> from <source> <alias> where … order by … limit … offset …` */
  sql: string;
  /** The from/where part alone, for counting. */
  fromWhere: string;
};
type SelectSpec = {
  fromSql: string;
  alias: string;
  relation: string | null;
  items: SelectItem[];
  path: string;
  extraWhere?: string[];
  /** Skip ordering and paging (used when counting). */
  noPaging?: boolean;
};
export function buildSelect(ctx: BuildContext, spec: SelectSpec): BuiltSelect {
  const level = ctx.levels.get(spec.path) ?? { conditions: [] };
  const columns: string[] = [];
  const where: string[] = [...(spec.extraWhere ?? [])];

  for (const item of spec.items) {
    if (item.kind === "star") {
      columns.push(`${spec.alias}.*`);
      continue;
    }
    if (item.kind === "column") {
      let sql = fieldSql(spec.alias, item.field);
      if (item.cast) {
        if (!/^[A-Za-z_][A-Za-z0-9_]*(\[\])?$/.test(item.cast)) throw new PostgrestRequestError(`"invalid cast (${item.cast})"`);
        sql = `(${sql})::${item.cast}`;
      }
      columns.push(`${sql} as ${quoteIdent(item.alias ?? defaultColumnName(item.field))}`);
      continue;
    }
    if (!spec.relation) throw new PostgrestRequestError("Embedding is only supported on tables and views.", "PGRST100");
    if (item.spread) throw new PostgrestRequestError("Spread embeds are not supported by the local database.", "PGRST100");
    const relationship = resolveRelationship(ctx.cache, spec.relation, item.relation, item.hint);
    if ("error" in relationship) {
      const message = relationship.error === "none"
        ? `Could not find a relationship between '${spec.relation}' and '${item.relation}' in the schema cache`
        : `Could not embed because more than one relationship was found for '${spec.relation}' and '${item.relation}'`;
      throw new PostgrestRequestError(message, relationship.error === "none" ? "PGRST200" : "PGRST201", relationship.error === "none" ? 400 : 300, relationship.candidates.join(", ") || null);
    }
    const name = item.alias ?? item.relation;
    const childPath = spec.path ? `${spec.path}.${name}` : name;
    const childAlias = nextAlias(ctx);
    const join = relationship.join.map(([s, t]) => `${childAlias}.${quoteIdent(t)} = ${spec.alias}.${quoteIdent(s)}`);
    const child = buildSelect(ctx, {
      fromSql: quoteIdent(relationship.target),
      alias: childAlias,
      relation: relationship.target,
      items: item.select.length ? item.select : [{ kind: "star" }],
      path: childPath,
      extraWhere: join
    });
    const rowAlias = nextAlias(ctx, "_e");
    const asObject = relationship.cardinality !== "one-to-many";
    const embedSql = asObject
      ? `(select row_to_json(${rowAlias}) from (${child.sql}) ${rowAlias} limit 1)`
      : `(select coalesce(json_agg(${rowAlias}), '[]'::json) from (${child.sql}) ${rowAlias})`;
    columns.push(`${embedSql} as ${quoteIdent(name)}`);
    if (item.joinType === "inner") {
      where.push(`exists (select 1 ${child.fromWhere})`);
    }
  }

  for (const condition of level.conditions) where.push(conditionSql(ctx, spec.alias, condition));

  const fromWhere = `from ${spec.fromSql} ${spec.alias}${where.length ? ` where ${where.join(" and ")}` : ""}`;
  let sql = `select ${columns.length ? columns.join(", ") : "null"} ${fromWhere}`;
  if (!spec.noPaging) {
    if (level.order?.length) sql += ` order by ${orderSql(spec.alias, level.order)}`;
    if (level.limit !== undefined) sql += ` limit ${Math.max(0, Math.trunc(level.limit))}`;
    if (level.offset !== undefined) sql += ` offset ${Math.max(0, Math.trunc(level.offset))}`;
  }
  return { sql, fromWhere };
}
/** `select coalesce(json_agg(r), '[]')::text as body from (<select>) r` */
export function jsonArrayOf(selectSql: string) {
  return `select coalesce(json_agg(_r), '[]'::json)::text as body from (${selectSql}) _r`;
}
/* ------------------------------ RPC ------------------------------ */

export function chooseFunction(candidates: FunctionInfo[] | undefined, name: string, argNames: string[]): FunctionInfo {
  if (!candidates?.length) {
    throw new PostgrestRequestError(`Could not find the function public.${name} in the schema cache`, "PGRST202", 404);
  }
  const fits = candidates.filter((fn) => {
    const names = new Set(fn.args.map((a) => a.name));
    return argNames.every((n) => names.has(n)) && fn.args.every((a) => a.hasDefault || argNames.includes(a.name));
  });
  if (fits.length === 1) return fits[0];
  // A function with one unnamed json/jsonb parameter takes the whole body.
  const singleJson = candidates.find((fn) => fn.args.length === 1 && !fn.args[0].name && /^jsonb?$/.test(fn.args[0].type));
  if (singleJson) return singleJson;
  if (fits.length > 1) {
    const exact = fits.filter((fn) => fn.args.length === argNames.length);
    if (exact.length === 1) return exact[0];
    throw new PostgrestRequestError(`Could not choose the best candidate function between: ${fits.map((f) => `public.${name}(${f.args.map((a) => `${a.name} => ${a.type}`).join(", ")})`).join(", ")}`, "PGRST203", 300);
  }
  throw new PostgrestRequestError(
    `Could not find the function public.${name}(${argNames.join(", ")}) in the schema cache`,
    "PGRST202",
    404,
    `Searched for the function public.${name} with parameters ${argNames.join(", ") || "none"}`
  );
}
/** SQL for one RPC argument, converting the JSON value to the parameter's type. */
export function argumentSql(params: Params, type: string, value: unknown, fromQueryString: boolean): string {
  if (value === null || value === undefined) return `null::${type}`;
  if (/^jsonb?$/.test(type)) {
    return `${params.add(fromQueryString ? String(value) : JSON.stringify(value))}::${type}`;
  }
  if (type.endsWith("[]")) {
    if (Array.isArray(value)) {
      const element = type.slice(0, -2);
      const source = /^jsonb?$/.test(element)
        ? `select e::${element} from json_array_elements(${params.add(JSON.stringify(value))}::json) e`
        : `select e from json_array_elements_text(${params.add(JSON.stringify(value))}::json) e`;
      return `array(${source})::${type}`;
    }
    return `${params.add(String(value))}::${type}`;
  }
  if (typeof value === "object") {
    return `json_populate_record(null::${type}, ${params.add(JSON.stringify(value))}::json)`;
  }
  return `${params.add(String(value))}::${type}`;
}
export function functionCallSql(params: Params, fn: FunctionInfo, args: Record<string, unknown>, fromQueryString: boolean) {
  if (fn.args.length === 1 && !fn.args[0].name) {
    return `${quoteIdent(fn.name)}(${argumentSql(params, fn.args[0].type, args, false)})`;
  }
  const parts = fn.args
    .filter((a) => Object.prototype.hasOwnProperty.call(args, a.name) && args[a.name] !== undefined)
    .map((a) => `${quoteIdent(a.name)} => ${a.variadic ? "variadic " : ""}${argumentSql(params, a.type, args[a.name], fromQueryString)}`);
  return `${quoteIdent(fn.name)}(${parts.join(", ")})`;
}
