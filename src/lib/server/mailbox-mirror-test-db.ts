/**
 * Test support for the mailbox mirror: an in-memory stand-in for the Supabase admin client.
 * Rows live in plain arrays per table. Filters on columns a row has are honoured; filters on
 * columns it lacks pass, so a test only spells out the columns that matter. Writes change the
 * arrays and are recorded, so a test can read back what was queued, updated or deleted.
 * Imported only by tests.
 */
type Row = Record<string, unknown>;
type Filter = (row: Row) => boolean;
export type MemoryDbWrite = { table: string; kind: "update" | "upsert" | "insert" | "delete"; values?: unknown; filters: Array<[string, ...unknown[]]> };

function has(row: Row, column: string) {
  return Object.prototype.hasOwnProperty.call(row, column);
}

export function memoryDb(tables: Record<string, Row[]>, rpcs: Record<string, (args: unknown) => { data: unknown; error: unknown }> = {}) {
  const writes: MemoryDbWrite[] = [];
  let nextId = 1;
  const rpc = async (name: string, args?: unknown) => (rpcs[name] ? rpcs[name](args) : { data: null, error: null });
  const from = (table: string) => {
    const rowsOf = () => (tables[table] ??= []);
    const filters: Filter[] = [];
    const described: Array<[string, ...unknown[]]> = [];
    let write: MemoryDbWrite | undefined;
    let limit: number | undefined;
    const run = () => {
      const matched = rowsOf().filter((row) => filters.every((filter) => filter(row)));
      if (write?.kind === "upsert" || write?.kind === "insert") {
        const added = (Array.isArray(write.values) ? write.values : [write.values]) as Row[];
        for (const values of added) {
          const keys = write.kind === "upsert" ? ["account_id", "message_id", "action_group"] : [];
          const existing = keys.length ? rowsOf().find((row) => keys.every((key) => row[key] === values[key])) : undefined;
          if (existing) Object.assign(existing, values);
          else rowsOf().push({ id: `row-${nextId++}`, created_at: new Date(0).toISOString(), ...values });
        }
        return { data: added, error: null };
      }
      if (write?.kind === "update") {
        for (const row of matched) Object.assign(row, write.values as Row);
        return { data: matched, error: null };
      }
      if (write?.kind === "delete") {
        tables[table] = rowsOf().filter((row) => !matched.includes(row));
        return { data: matched, error: null };
      }
      return { data: limit === undefined ? matched : matched.slice(0, limit), error: null };
    };
    const chain: Record<string, unknown> = {
      select: () => chain,
      order: () => chain,
      range: () => chain,
      lte: () => chain,
      lt: () => chain,
      gt: () => chain,
      or: (...args: unknown[]) => { described.push(["or", ...args]); return chain; },
      limit: (count: number) => { limit = count; return chain; },
      eq: (column: string, value: unknown) => {
        described.push(["eq", column, value]);
        filters.push((row) => !has(row, column) || row[column] === value);
        return chain;
      },
      in: (column: string, values: unknown[]) => {
        described.push(["in", column, values]);
        filters.push((row) => !has(row, column) || values.includes(row[column]));
        return chain;
      },
      is: (column: string, value: unknown) => {
        described.push(["is", column, value]);
        filters.push((row) => !has(row, column) || row[column] === value);
        return chain;
      },
      not: (column: string, operator: string, value: unknown) => {
        described.push(["not", column, operator, value]);
        filters.push((row) => !has(row, column) || row[column] !== value);
        return chain;
      },
      update: (values: unknown) => { write = { table, kind: "update", values, filters: described }; writes.push(write); return chain; },
      upsert: (values: unknown) => { write = { table, kind: "upsert", values, filters: described }; writes.push(write); return chain; },
      insert: (values: unknown) => { write = { table, kind: "insert", values, filters: described }; writes.push(write); return chain; },
      delete: () => { write = { table, kind: "delete", filters: described }; writes.push(write); return chain; },
      maybeSingle: async () => {
        const result = run();
        return { data: Array.isArray(result.data) ? result.data[0] ?? null : result.data, error: null };
      },
      single: async () => {
        const result = run();
        return { data: Array.isArray(result.data) ? result.data[0] ?? null : result.data, error: null };
      },
      then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve().then(run).then(resolve, reject),
    };
    return chain;
  };
  return { from, rpc, tables, writes };
}
