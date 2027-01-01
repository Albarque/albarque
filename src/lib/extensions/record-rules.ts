import { billProblems, EXPENSE_BOOK, paymentLinkProblem } from "./bills";
import { NUTRITION } from "./access";
import { transactionCurrency } from "./ledger";
import { measureProblems, MEASURES, READINGS } from "./nutrition/measures";
import type { RecordData } from "./records";
type Lookup = (collection: string, id: string) => Promise<{ id: string; data: RecordData } | undefined>;
/**
 * Rules an Official extension adds to its own records, beyond what its manifest
 * declares. The record store looks them up by extension id, so the shared
 * engine itself has no extension-specific checks.
 */
export type RecordRules = {
  /** The record as stored, such as without empty fields an older app version doesn't know. */
  prepare?(collection: string, data: RecordData): RecordData;
  /** Problems with a full record about to be written. */
  check?(collection: string, data: RecordData): string[];
  /** Problems with a patch, given the current record and a way to read others. */
  checkPatch?(collection: string, current: RecordData, patch: RecordData, get: Lookup): Promise<string[]>;
  /** Records that go when the one they belong to is deleted. Their `field` holds its `key`. */
  owns?: Record<string, { collection: string; field: string; key: string }>;
};
/** Fields added after 0.1.7, per Expense book collection. */
const NEWER_FIELDS: Record<string, string[]> = {
  expenses: ["bill_id", "bill_due", "kind", "paid", "owed", "settled", "income_source", "currency", "original_amount", "original_paid", "original_currency"],
  settings: ["limit_alerts"],
  bills: ["skipped"],
  category_rules: ["field"],
};
const rules: Record<string, RecordRules> = {
  [NUTRITION]: { check: measureProblems, owns: { [MEASURES]: { collection: READINGS, field: "measure", key: "key" } } },
  [EXPENSE_BOOK]: {
    // A limit was set for its own category. Moved to Other with the entries, it would replace the limit there.
    owns: { categories: { collection: "budgets", field: "category", key: "key" } },
    // Older versions reject an edit to a record that holds a field they don't know, so empty
    // newer fields (an unlinked payment's bill_id, an entry that isn't income or shared) are
    // left out and the record stays editable after a downgrade.
    prepare: (collection, data) => {
      if (collection === "expenses") {
        if (data.kind === "income" || data.kind === "transfer") data = { ...data, category: null, tag: null };
        if (data.kind !== "income") data = { ...data, income_source: null };
        // The date a payment settled means nothing without its bill.
        if (data.bill_due != null && !data.bill_id) data = { ...data, bill_due: null };
      }
      const newer = NEWER_FIELDS[collection];
      if (!newer?.some((f) => f in data && data[f] == null)) return data;
      return Object.fromEntries(Object.entries(data).filter(([k, v]) => !(newer.includes(k) && v == null)));
    },
    check(collection, data) {
      if (collection === "expenses" && data.kind === "income" && Number(data.amount) < 0) return ["Income cannot be negative"];
      if ((collection === "categories" || collection === "income_categories") && data.color && !/^#[0-9a-f]{6}$/i.test(String(data.color))) return ["Invalid color"];
      return billProblems(collection, data);
    },
    async checkPatch(collection, current, patch, get) {
      if (collection !== "expenses") return [];
      // Check the payment as it will be saved: a new link, or an amount change on a linked payment.
      const next = { ...current, ...patch };
      if (patch.original_paid != null) return ["Only conversion can set the original paid total."];
      if (patch.original_amount != null || patch.original_currency != null) {
        if (patch.original_amount !== current.amount || !patch.currency || patch.original_currency !== transactionCurrency(current)
          || patch.currency === patch.original_currency || typeof patch.amount !== "number"
          || Math.sign(patch.amount) !== Math.sign(Number(current.amount))) return ["Check the original amount and currency."];
      }
      if (next.kind === "income" || next.kind === "transfer") {
        if (next.owed || next.paid) return ["Remove the split before changing the transaction type."];
      }
      if (typeof patch.bill_id !== "string") {
        // An amount edit on a linked payment (whose bill may have ended since) only has to stay a
        // payment. A split payment counts by what was paid in total, even with a share of 0.
        const total = typeof next.paid === "number" ? next.paid : Number(next.amount);
        // Reclassifying a linked payment as income or a transfer would leave a link nothing reads.
        if (next.bill_id && "kind" in patch && (next.kind === "income" || next.kind === "transfer")) return ["Unlink the bill payment before marking it as income or a transfer."];
        return next.bill_id && ("amount" in patch || "paid" in patch) && !(total > 0) ? ["A linked payment must stay positive."] : [];
      }
      const problem = paymentLinkProblem(next, current.bill_id, await get("bills", patch.bill_id));
      return problem ? [problem] : [];
    },
  },
};
export function recordRules(extensionId: string): RecordRules | undefined {
  return Object.hasOwn(rules, extensionId) ? rules[extensionId] : undefined;
}
