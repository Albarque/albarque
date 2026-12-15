import type { Queryable } from "./types";
export type RelationInfo = {
  name: string;
  kind: "table" | "view";
  columns: Map<string, { type: string }>;
  primaryKey: string[];
  /** Column sets that are unique (primary key included), for one-to-one detection. */
  uniqueKeys: string[][];
};
export type ForeignKey = {
  name: string;
  fromTable: string;
  fromColumns: string[];
  toTable: string;
  toColumns: string[];
};
export type FunctionArg = { name: string; type: string; hasDefault: boolean; variadic: boolean };
export type FunctionInfo = {
  name: string;
  args: FunctionArg[];
  returnsSet: boolean;
  /** "composite": a row type or RETURNS TABLE; "scalar": a base type; "void": no result. */
  returnKind: "composite" | "scalar" | "void";
  returnType: string;
};
export type SchemaCache = {
  relations: Map<string, RelationInfo>;
  foreignKeys: ForeignKey[];
  functions: Map<string, FunctionInfo[]>;
};
const SCHEMA = "public";
export async function loadSchemaCache(db: Queryable): Promise<SchemaCache> {
  const relations = new Map<string, RelationInfo>();
  const rels = await db.query<{ name: string; kind: string }>(
    `select c.relname as name, c.relkind as kind
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = $1 and c.relkind in ('r','p','v','m','f')`,
    [SCHEMA]
  );
  for (const r of rels.rows) {
    relations.set(r.name, {
      name: r.name,
      kind: r.kind === "v" || r.kind === "m" ? "view" : "table",
      columns: new Map(),
      primaryKey: [],
      uniqueKeys: []
    });
  }
  const cols = await db.query<{ rel: string; col: string; type: string }>(
    `select c.relname as rel, a.attname as col, format_type(a.atttypid, a.atttypmod) as type
       from pg_attribute a
       join pg_class c on c.oid = a.attrelid
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = $1 and a.attnum > 0 and not a.attisdropped and c.relkind in ('r','p','v','m','f')
      order by c.relname, a.attnum`,
    [SCHEMA]
  );
  for (const c of cols.rows) relations.get(c.rel)?.columns.set(c.col, { type: c.type });

  const keys = await db.query<{ rel: string; kind: string; cols: string[] }>(
    `select c.relname as rel, k.contype as kind,
            array(select a.attname from unnest(k.conkey) with ordinality u(attnum, ord)
                    join pg_attribute a on a.attrelid = k.conrelid and a.attnum = u.attnum order by u.ord) as cols
       from pg_constraint k
       join pg_class c on c.oid = k.conrelid
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = $1 and k.contype in ('p','u')
     union all
     select c.relname, 'i', array(select a.attname from unnest(i.indkey::int2[]) with ordinality u(attnum, ord)
                    join pg_attribute a on a.attrelid = i.indrelid and a.attnum = u.attnum order by u.ord)
       from pg_index i
       join pg_class c on c.oid = i.indrelid
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = $1 and i.indisunique and i.indpred is null and i.indexprs is null`,
    [SCHEMA]
  );
  for (const k of keys.rows) {
    const rel = relations.get(k.rel);
    if (!rel) continue;
    if (k.kind === "p") rel.primaryKey = k.cols;
    rel.uniqueKeys.push(k.cols);
  }

  const fks = await db.query<{ name: string; from_table: string; from_cols: string[]; to_table: string; to_cols: string[] }>(
    `select k.conname as name, fc.relname as from_table, tc.relname as to_table,
            array(select a.attname from unnest(k.conkey) with ordinality u(attnum, ord)
                    join pg_attribute a on a.attrelid = k.conrelid and a.attnum = u.attnum order by u.ord) as from_cols,
            array(select a.attname from unnest(k.confkey) with ordinality u(attnum, ord)
                    join pg_attribute a on a.attrelid = k.confrelid and a.attnum = u.attnum order by u.ord) as to_cols
       from pg_constraint k
       join pg_class fc on fc.oid = k.conrelid
       join pg_namespace fn on fn.oid = fc.relnamespace
       join pg_class tc on tc.oid = k.confrelid
       join pg_namespace tn on tn.oid = tc.relnamespace
      where k.contype = 'f' and fn.nspname = $1 and tn.nspname = $1`,
    [SCHEMA]
  );
  const foreignKeys = fks.rows.map((f) => ({
    name: f.name,
    fromTable: f.from_table,
    fromColumns: f.from_cols,
    toTable: f.to_table,
    toColumns: f.to_cols
  }));

  const functions = new Map<string, FunctionInfo[]>();
  const procs = await db.query<{
    name: string;
    arg_names: string[] | null;
    arg_modes: string[] | null;
    arg_types: string[];
    n_defaults: number;
    returns_set: boolean;
    return_type: string;
    return_typtype: string;
    has_table_args: boolean;
  }>(
    `select p.proname as name,
            p.proargnames as arg_names,
            p.proargmodes::text[] as arg_modes,
            array(select format_type(t, null) from unnest(coalesce(p.proallargtypes, p.proargtypes::oid[])) t) as arg_types,
            p.pronargdefaults::int as n_defaults,
            p.proretset as returns_set,
            format_type(p.prorettype, null) as return_type,
            rt.typtype as return_typtype,
            coalesce('t' = any(p.proargmodes::text[]), false) as has_table_args
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
       join pg_type rt on rt.oid = p.prorettype
      where n.nspname = $1 and p.prokind = 'f'`,
    [SCHEMA]
  );
  for (const p of procs.rows) {
    const modes = p.arg_modes ?? p.arg_types.map(() => "i");
    const inputs: FunctionArg[] = [];
    p.arg_types.forEach((type, i) => {
      const mode = modes[i];
      if (mode === "o" || mode === "t") return;
      inputs.push({ name: p.arg_names?.[i] ?? "", type, hasDefault: false, variadic: mode === "v" });
    });
    for (let i = inputs.length - p.n_defaults; i < inputs.length; i++) if (i >= 0) inputs[i].hasDefault = true;
    const returnKind: FunctionInfo["returnKind"] =
      p.return_type === "void" ? "void"
        : p.has_table_args || p.return_typtype === "c" || p.return_type === "record" ? "composite"
          : "scalar";
    const info: FunctionInfo = { name: p.name, args: inputs, returnsSet: p.returns_set, returnKind, returnType: p.return_type };
    const list = functions.get(p.name) ?? [];
    list.push(info);
    functions.set(p.name, list);
  }

  return { relations, foreignKeys, functions };
}
export type Relationship = {
  /** The embedded table. */
  target: string;
  /** `many-to-one` gives an object, `one-to-many` an array, `one-to-one` an object. */
  cardinality: "many-to-one" | "one-to-many" | "one-to-one";
  /** Pairs of [source column, target column] to join on. */
  join: [string, string][];
  constraint: string;
};
/**
 * Find the relationship from `source` to an embed named `name` with an optional hint,
 * following PostgREST's rules: the name is a table (or an FK column / constraint name),
 * and the hint picks a foreign key by constraint or column name when there are several.
 */
export function resolveRelationship(cache: SchemaCache, source: string, name: string, hint?: string): Relationship | { error: "none" | "ambiguous"; candidates: string[] } {
  const candidates: Relationship[] = [];
  const isUnique = (table: string, columns: string[]) =>
    cache.relations.get(table)?.uniqueKeys.some((k) => k.length === columns.length && k.every((c) => columns.includes(c))) ?? false;
  const addManyToOne = (fk: ForeignKey) =>
    candidates.push({ target: fk.toTable, cardinality: "many-to-one", join: fk.fromColumns.map((c, i) => [c, fk.toColumns[i]]), constraint: fk.name });
  const addOneToMany = (fk: ForeignKey) =>
    candidates.push({
      target: fk.fromTable,
      cardinality: isUnique(fk.fromTable, fk.fromColumns) ? "one-to-one" : "one-to-many",
      join: fk.toColumns.map((c, i) => [c, fk.fromColumns[i]]),
      constraint: fk.name
    });

  if (cache.relations.has(name)) {
    for (const fk of cache.foreignKeys) {
      if (fk.fromTable === source && fk.toTable === name) addManyToOne(fk);
      if (fk.toTable === source && fk.fromTable === name && !(fk.fromTable === fk.toTable && candidates.some((c) => c.constraint === fk.name))) addOneToMany(fk);
    }
  } else {
    // Embedding by foreign-key column or constraint name: `author_id(*)`, `posts_author_fkey(*)`.
    for (const fk of cache.foreignKeys) {
      if (fk.fromTable === source && (fk.name === name || (fk.fromColumns.length === 1 && fk.fromColumns[0] === name))) addManyToOne(fk);
    }
  }

  let matches = candidates;
  if (hint) {
    matches = candidates.filter((c) => {
      if (c.constraint === hint) return true;
      // A column hint names the FK column on either side.
      return c.join.some(([s, t]) => (c.cardinality === "many-to-one" ? s === hint : t === hint));
    });
  }
  if (matches.length === 1) return matches[0];
  return { error: matches.length === 0 ? "none" : "ambiguous", candidates: matches.map((c) => c.constraint) };
}
