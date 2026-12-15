import { PostgrestRequestError, parseFieldRef, parseFilterValue, parseLogicTree, parseOrder, parsePrefer, parseSelect, type Condition, type Preferences } from "./parse";
import { buildSelect, chooseFunction, conditionSql, functionCallSql, jsonArrayOf, newContext, quoteIdent, type LevelOptions } from "./sql";
import type { SchemaCache } from "./schema-cache";
import type { Queryable, RequestRole } from "./types";
export type PostgrestDatabase = {
  /** Run `work` in one transaction. */
  transaction<T>(work: (tx: Queryable) => Promise<T>): Promise<T>;
  schemaCache(): Promise<SchemaCache>;
};
const RESERVED_PARAMS = new Set(["select", "order", "limit", "offset", "columns", "on_conflict"]);
const OBJECT_MEDIA_TYPE = "application/vnd.pgrst.object+json";
type ParsedQuery = {
  levels: Map<string, LevelOptions>;
  select: string | null;
  columns: string[] | null;
  onConflict: string[] | null;
};
function level(levels: Map<string, LevelOptions>, path: string) {
  let entry = levels.get(path);
  if (!entry) {
    entry = { conditions: [] };
    levels.set(path, entry);
  }
  return entry;
}
function parseQuery(url: URL, skip: Set<string> = new Set()): ParsedQuery {
  const levels = new Map<string, LevelOptions>();
  level(levels, "");
  let select: string | null = null;
  let columns: string[] | null = null;
  let onConflict: string[] | null = null;
  for (const [key, value] of url.searchParams) {
    if (skip.has(key)) continue;
    if (key === "select") {
      select = value;
      continue;
    }
    if (key === "columns") {
      columns = value.split(",").map((c) => c.trim().replace(/^"(.*)"$/, "$1")).filter(Boolean);
      continue;
    }
    if (key === "on_conflict") {
      onConflict = value.split(",").map((c) => c.trim()).filter(Boolean);
      continue;
    }
    // Split `a.b.order` / `a.b.col` / `not.or` into an embed path and the final key.
    const parts = key.split(".");
    let last = parts.pop()!;
    let negate = false;
    if ((last === "or" || last === "and") && parts[parts.length - 1] === "not") {
      parts.pop();
      negate = true;
    }
    const path = parts.join(".");
    const target = level(levels, path);
    if (last === "order") target.order = parseOrder(value);
    else if (last === "limit") target.limit = Number(value);
    else if (last === "offset") target.offset = Number(value);
    else if (last === "or" || last === "and") target.conditions.push(parseLogicTree(last, negate, value));
    else {
      if (RESERVED_PARAMS.has(last)) continue;
      target.conditions.push(parseFilterValue(parseFieldRef(last), value) as Condition);
    }
  }
  return { levels, select, columns, onConflict };
}
function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    return JSON.parse(Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
  } catch {
    return null;
  }
}
/**
 * Decide the database role from the bearer token. The adapter is only reachable
 * in-process, so the token is read, not verified; sign-in is checked before a
 * user token ever reaches here.
 */
export function roleFromRequest(headers: Headers): RequestRole {
  const authorization = headers.get("authorization") ?? "";
  const token = /^Bearer\s+(.+)$/i.exec(authorization)?.[1] ?? headers.get("apikey") ?? "";
  const claims = decodeJwtPayload(token) ?? {};
  if (claims.role === "service_role") return { role: "service_role", claims };
  if (claims.role === "authenticated" && typeof claims.sub === "string") return { role: "authenticated", claims: claims as RequestRole["claims"] & { sub: string } };
  return { role: "anon", claims: { ...claims, role: "anon" } };
}
async function applyRole(tx: Queryable, who: RequestRole) {
  // Role names come from a fixed set, so they are safe to inline.
  // Reviewed: who.role is one of three fixed role names.
  // nosemgrep: albarque-sql-built-from-template
  await tx.exec(`set local role ${who.role}`);
  await tx.query(
    `select set_config('request.jwt.claims', $1, true),
            set_config('request.jwt.claim.sub', $2, true),
            set_config('request.jwt.claim.role', $3, true),
            set_config('search_path', 'public, extensions', true)`,
    [JSON.stringify(who.claims), typeof who.claims.sub === "string" ? who.claims.sub : "", who.role]
  );
}
type Result = { status: number; body: string | null; headers: Record<string, string> };
function json(status: number, body: string | null, extra: Record<string, string> = {}): Result {
  return { status, body, headers: { "Content-Type": "application/json; charset=utf-8", ...extra } };
}
function contentRange(offset: number, rowCount: number, total: number | null) {
  const range = rowCount > 0 ? `${offset}-${offset + rowCount - 1}` : "*";
  return `${range}/${total ?? "*"}`;
}
/** Apply `Accept: application/vnd.pgrst.object+json` to an array body. */
function singular(body: string, wantsObject: boolean): Result | string {
  if (!wantsObject) return body;
  const rows = JSON.parse(body) as unknown[];
  if (rows.length !== 1) {
    return json(406, JSON.stringify({
      code: "PGRST116",
      details: `The result contains ${rows.length} rows`,
      hint: null,
      message: "JSON object requested, multiple (or no) rows returned"
    }));
  }
  return JSON.stringify(rows[0]);
}
async function readRows(db: PostgrestDatabase, who: RequestRole, sql: string, params: unknown[], countSql?: string) {
  return db.transaction(async (tx) => {
    await applyRole(tx, who);
    const result = await tx.query<{ body: string }>(sql, params);
    let total: number | null = null;
    if (countSql) {
      const count = await tx.query<{ n: number }>(countSql, params);
      total = Number(count.rows[0]?.n ?? 0);
    }
    return { body: result.rows[0]?.body ?? "[]", total };
  });
}
async function handleRead(db: PostgrestDatabase, cache: SchemaCache, who: RequestRole, relation: string, url: URL, prefs: Preferences, wantsObject: boolean, head: boolean): Promise<Result> {
  if (!cache.relations.has(relation)) throw new PostgrestRequestError(`Could not find the table 'public.${relation}' in the schema cache`, "PGRST205", 404);
  const query = parseQuery(url);
  const ctx = newContext(cache, query.levels);
  const built = buildSelect(ctx, { fromSql: quoteIdent(relation), alias: "_t0", relation, items: parseSelect(query.select), path: "" });
  const countSql = prefs.count ? `select count(*)::int as n ${built.fromWhere}` : undefined;
  const { body, total } = await readRows(db, who, jsonArrayOf(built.sql), ctx.params.values, countSql);
  const rowCount = (JSON.parse(body) as unknown[]).length;
  const headers = { "Content-Range": contentRange(query.levels.get("")?.offset ?? 0, rowCount, total) };
  if (head) return json(200, null, headers);
  const shaped = singular(body, wantsObject);
  if (typeof shaped !== "string") return shaped;
  return json(200, shaped, headers);
}
function payloadRows(body: unknown): Record<string, unknown>[] {
  if (Array.isArray(body)) return body as Record<string, unknown>[];
  if (body && typeof body === "object") return [body as Record<string, unknown>];
  throw new PostgrestRequestError("Empty or invalid json", "PGRST102", 400);
}
async function handleWrite(db: PostgrestDatabase, cache: SchemaCache, who: RequestRole, relation: string, method: string, url: URL, prefs: Preferences, wantsObject: boolean, body: unknown): Promise<Result> {
  const info = cache.relations.get(relation);
  if (!info) throw new PostgrestRequestError(`Could not find the table 'public.${relation}' in the schema cache`, "PGRST205", 404);
  const query = parseQuery(url);
  const table = quoteIdent(relation);
  const root = query.levels.get("")!;
  type Ctx = ReturnType<typeof newContext>;
  const whereSql = (ctx: Ctx) => {
    // Filters on writes apply to the target table, aliased _t0.
    const parts = root.conditions.map((c) => conditionSql(ctx, "_t0", c));
    return parts.length ? ` where ${parts.join(" and ")}` : "";
  };
  // Each statement is built with its own parameter list when it runs.
  const statements: ((ctx: Ctx) => string)[] = [];

  if (method === "POST") {
    const rows = payloadRows(body);
    const allColumns = query.columns ?? [...new Set(rows.flatMap((r) => Object.keys(r)))];
    const unknown = allColumns.filter((c) => !info.columns.has(c));
    if (unknown.length) throw new PostgrestRequestError(`Could not find the '${unknown[0]}' column of '${relation}' in the schema cache`, "PGRST204", 400);
    // With missing=default, consecutive rows that carry the same keys go in together,
    // so rows are still inserted in request order.
    const groups: { columns: string[]; rows: Record<string, unknown>[] }[] = [];
    if (prefs.missingDefault) {
      for (const row of rows) {
        const columns = allColumns.filter((c) => c in row);
        const last = groups[groups.length - 1];
        if (last && last.columns.join(",") === columns.join(",")) last.rows.push(row);
        else groups.push({ columns, rows: [row] });
      }
    } else {
      groups.push({ columns: allColumns, rows });
    }
    for (const group of groups) {
      const conflict = prefs.resolution ? (query.onConflict ?? info.primaryKey) : null;
      if (prefs.resolution && !conflict?.length) throw new PostgrestRequestError(`'${relation}' has no primary key for an upsert`, "PGRST100", 400);
      let onConflictSql = "";
      if (conflict) {
        const target = `(${conflict.map(quoteIdent).join(", ")})`;
        const updates = group.columns.filter((c) => !conflict.includes(c));
        onConflictSql = prefs.resolution === "ignore-duplicates" || updates.length === 0
          ? ` on conflict ${target} do nothing`
          : ` on conflict ${target} do update set ${updates.map((c) => `${quoteIdent(c)} = excluded.${quoteIdent(c)}`).join(", ")}`;
      }
      if (group.columns.length === 0) {
        for (let i = 0; i < group.rows.length; i++) statements.push(() => `insert into ${table} as _t0 default values${onConflictSql} returning _t0.*`);
        continue;
      }
      const cols = group.columns.map(quoteIdent).join(", ");
      statements.push((ctx) => `insert into ${table} as _t0 (${cols}) select ${cols} from json_populate_recordset(null::${table}, ${ctx.params.add(JSON.stringify(group.rows))}::json)${onConflictSql} returning _t0.*`);
    }
  } else if (method === "PATCH") {
    const values = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
    if (!values) throw new PostgrestRequestError("Empty or invalid json", "PGRST102", 400);
    const columns = Object.keys(values);
    const unknown = columns.filter((c) => !info.columns.has(c));
    if (unknown.length) throw new PostgrestRequestError(`Could not find the '${unknown[0]}' column of '${relation}' in the schema cache`, "PGRST204", 400);
    if (columns.length === 0) {
      statements.push((ctx) => `select _t0.* from ${table} _t0${whereSql(ctx)}`);
    } else {
      statements.push((ctx) => {
        const payload = ctx.params.add(JSON.stringify(values));
        return `update ${table} as _t0 set ${columns.map((c) => `${quoteIdent(c)} = _p.${quoteIdent(c)}`).join(", ")} from json_populate_record(null::${table}, ${payload}::json) _p${whereSql(ctx)} returning _t0.*`;
      });
    }
  } else if (method === "DELETE") {
    statements.push((ctx) => `delete from ${table} as _t0${whereSql(ctx)} returning _t0.*`);
  } else {
    throw new PostgrestRequestError(`Unsupported method ${method}`, "PGRST117", 405);
  }

  const representation = prefs.returnRepresentation;
  const selectItems = parseSelect(query.select);
  const result = await db.transaction(async (tx) => {
    await applyRole(tx, who);
    let affected = 0;
    const bodies: unknown[] = [];
    for (const build of statements) {
      const ctx = newContext(cache, query.levels);
      const statement = build(ctx);
      if (representation) {
        // Shape the returned rows with the requested select (including embeds).
        const shapeCtx = newContext(cache, new Map([["", { conditions: [] }], ...[...query.levels].filter(([p]) => p !== "")]), ctx.params);
        const shaped = buildSelect(shapeCtx, { fromSql: "_m", alias: "_s0", relation, items: selectItems, path: "" });
        const sql = `with _m as (${statement}) select coalesce(json_agg(_r), '[]'::json)::text as body, (select count(*) from _m)::int as n from (${shaped.sql}) _r`;
        const r = await tx.query<{ body: string; n: number }>(sql, ctx.params.values);
        affected += Number(r.rows[0]?.n ?? 0);
        bodies.push(...(JSON.parse(r.rows[0]?.body ?? "[]") as unknown[]));
      } else {
        const r = await tx.query<{ n: number }>(`with _m as (${statement}) select count(*)::int as n from _m`, ctx.params.values);
        affected += Number(r.rows[0]?.n ?? 0);
      }
    }
    return { affected, body: representation ? JSON.stringify(bodies) : null };
  });

  const status = method === "POST" ? 201 : representation ? 200 : 204;
  const headers: Record<string, string> = { "Content-Range": `*/${prefs.count ? result.affected : "*"}` };
  if (!representation) {
    if (wantsObject && result.affected !== 1) {
      return json(406, JSON.stringify({ code: "PGRST116", details: `The result contains ${result.affected} rows`, hint: null, message: "JSON object requested, multiple (or no) rows returned" }));
    }
    return json(status, null, headers);
  }
  const shaped = singular(result.body!, wantsObject);
  if (typeof shaped !== "string") return shaped;
  return json(status, shaped, headers);
}
async function handleRpc(db: PostgrestDatabase, cache: SchemaCache, who: RequestRole, name: string, method: string, url: URL, prefs: Preferences, wantsObject: boolean, body: unknown): Promise<Result> {
  const fromQueryString = method === "GET" || method === "HEAD";
  let args: Record<string, unknown> = {};
  const candidates = cache.functions.get(name);
  const knownArgNames = new Set((candidates ?? []).flatMap((fn) => fn.args.map((a) => a.name)));
  if (fromQueryString) {
    for (const [key, value] of url.searchParams) if (knownArgNames.has(key)) args[key] = value;
  } else if (body && typeof body === "object" && !Array.isArray(body)) {
    args = body as Record<string, unknown>;
  } else if (body !== undefined && body !== null) {
    args = { "": body };
  }
  const fn = chooseFunction(candidates, name, Object.keys(args).filter((k) => args[k] !== undefined));
  const query = parseQuery(url, fromQueryString ? new Set(Object.keys(args)) : new Set());
  const ctx = newContext(cache, query.levels);
  const call = functionCallSql(ctx.params, fn, args, fromQueryString);
  const head = method === "HEAD";

  let sql: string;
  let countSql: string | undefined;
  let unwrapObject = false;
  if (fn.returnKind === "void") {
    sql = `select null::text as body from (select ${call}) _v`;
  } else if (fn.returnKind === "scalar" && !fn.returnsSet) {
    sql = `select to_json(${call})::text as body`;
  } else if (fn.returnKind === "scalar") {
    sql = `select coalesce(json_agg(_t0), '[]'::json)::text as body from ${call} _t0`;
  } else {
    const built = buildSelect(ctx, { fromSql: call, alias: "_t0", relation: null, items: parseSelect(query.select), path: "" });
    sql = jsonArrayOf(built.sql);
    if (prefs.count) countSql = `select count(*)::int as n ${built.fromWhere}`;
    unwrapObject = !fn.returnsSet;
  }

  const { body: resultBody, total } = await db.transaction(async (tx) => {
    await applyRole(tx, who);
    const r = await tx.query<{ body: string | null }>(sql, ctx.params.values);
    let n: number | null = null;
    if (countSql) n = Number((await tx.query<{ n: number }>(countSql, ctx.params.values)).rows[0]?.n ?? 0);
    return { body: r.rows[0]?.body ?? null, total: n };
  });

  if (fn.returnKind === "void") return json(head ? 200 : 204, null);
  let out = resultBody ?? "null";
  if (unwrapObject) {
    const rows = JSON.parse(out) as unknown[];
    out = rows.length ? JSON.stringify(rows[0]) : "null";
  } else if (wantsObject && out.startsWith("[")) {
    const shaped = singular(out, true);
    if (typeof shaped !== "string") return shaped;
    out = shaped;
  }
  const headers: Record<string, string> = {};
  if (prefs.count) {
    const rows = out.startsWith("[") ? (JSON.parse(out) as unknown[]).length : 1;
    headers["Content-Range"] = contentRange(0, rows, total ?? rows);
  }
  if (head) return json(200, null, headers);
  return json(200, out, headers);
}
/* ------------------------------ errors ------------------------------ */

type PgError = Error & { code?: string; detail?: string; hint?: string };
/** HTTP status for a Postgres error code, following PostgREST's table. */
export function statusForSqlState(code: string | undefined, role: RequestRole["role"]): number {
  if (!code) return 500;
  if (/^PT\d{3}$/.test(code)) return Number(code.slice(2));
  if (code === "23503" || code === "23505") return 409;
  if (code === "42883" || code === "42P01") return 404;
  if (code === "42501") return role === "anon" ? 401 : 403;
  if (code === "P0001") return 400;
  if (code === "25006") return 405;
  if (code === "57014") return 500;
  const cls = code.slice(0, 2);
  if (cls === "08" || cls === "53") return 503;
  if (["09", "25", "2D", "38", "39", "3B", "40", "54", "55", "57", "58", "F0", "HV", "P0", "XX"].includes(cls)) return 500;
  if (cls === "0L" || cls === "0P" || cls === "28") return 403;
  return 400;
}
function errorResult(error: unknown, role: RequestRole["role"]): Result {
  if (error instanceof PostgrestRequestError) {
    return json(error.status, JSON.stringify({ code: error.code, details: error.details, hint: error.hint, message: error.message }));
  }
  const pg = error as PgError;
  return json(
    statusForSqlState(pg.code, role),
    JSON.stringify({ code: pg.code ?? "PGRST000", details: pg.detail ?? null, hint: pg.hint ?? null, message: pg.message ?? String(error) })
  );
}
/* ------------------------------ entry ------------------------------ */

export async function handlePostgrestRequest(db: PostgrestDatabase, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const who = roleFromRequest(request.headers);
  const method = request.method.toUpperCase();
  let result: Result;
  try {
    const match = /\/rest\/v1\/(rpc\/)?([^/]+)\/?$/.exec(url.pathname);
    if (!match) throw new PostgrestRequestError(`Unknown path ${url.pathname}`, "PGRST125", 404);
    const name = decodeURIComponent(match[2]);
    const prefs = parsePrefer(request.headers.get("prefer"));
    const wantsObject = (request.headers.get("accept") ?? "").startsWith(OBJECT_MEDIA_TYPE);
    const text = method === "GET" || method === "HEAD" ? "" : await request.text();
    let body: unknown;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        throw new PostgrestRequestError("Empty or invalid json", "PGRST102", 400);
      }
    }
    const cache = await db.schemaCache();
    if (match[1]) result = await handleRpc(db, cache, who, name, method, url, prefs, wantsObject, body);
    else if (method === "GET" || method === "HEAD") result = await handleRead(db, cache, who, name, url, prefs, wantsObject, method === "HEAD");
    else result = await handleWrite(db, cache, who, name, method, url, prefs, wantsObject, body);
  } catch (error) {
    result = errorResult(error, who.role);
  }
  return new Response(result.body, { status: result.status, headers: result.headers });
}
