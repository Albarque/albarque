import type { ExtensionContext } from "./runtime";
import type { StoredRecord } from "./store";

const PAGE = 1000;
type ListOptions = NonNullable<Parameters<ExtensionContext["records"]["list"]>[1]>;

/** Every matching record, however many there are. A single read stops at a limit, which would make a total wrong. */
export async function readAll(c: ExtensionContext, options: Omit<ListOptions, "limit" | "offset"> = {}, collection = "expenses") {
  const rows: StoredRecord[] = [];
  for (;;) {
    const page = await c.records.list(collection, { ...options, limit: PAGE, offset: rows.length });
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}
