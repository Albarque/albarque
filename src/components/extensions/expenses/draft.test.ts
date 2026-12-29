import { describe, expect, it } from "vitest";
import { blankDraft, changeDraft, changedFields, draftData, draftOf, knownShop, newEntry, type Draft } from "./draft";

const typed = (change: Partial<Draft>): Draft => ({ ...blankDraft("2026-12-16"), amount: "12.50", merchant: "Corner Cafe", ...change });
const data = (draft: Draft, home: string | null = "USD") => { const result = draftData(draft, home); if (!result.ok) throw new Error(JSON.stringify(result.problem)); return result.data; };
const problem = (draft: Draft, home: string | null = "USD") => { const result = draftData(draft, home); return result.ok ? null : `${result.problem.field}: ${result.problem.problem}`; };

describe("what a draft saves", () => {
  it("keeps only what was filled in", () => {
    expect(newEntry(data(typed({})))).toEqual({ date: "2026-12-16", amount: 12.5, merchant: "Corner Cafe" });
    expect(newEntry(data(typed({ kind: "income", income: "salary", category: "dining", tag: "x" })))).toMatchObject({ kind: "income", income_source: "salary" });
    expect(data(typed({ kind: "income", category: "dining" })).category).toBeNull();
  });

  it("records money back as a negative amount, however it was typed", () => {
    expect(data(typed({ kind: "refund" })).amount).toBe(-12.5);
    expect(data(typed({ kind: "refund", amount: "-12.50" })).amount).toBe(-12.5);
    expect(data(typed({ amount: "-12.50" })).amount).toBe(-12.5);
    expect(data(typed({ kind: "income", amount: "-12.50" })).amount).toBe(12.5);
  });

  it("counts only the user's share of a shared cost", () => {
    expect(data(typed({ shared: true, share: "4.17" }))).toMatchObject({ amount: 4.17, paid: 12.5, owed: 8.33, settled: null });
    expect(data(typed({ shared: true, share: "0", settled: true }))).toMatchObject({ amount: 0, paid: 12.5, owed: 12.5, settled: true });
    expect(problem(typed({ shared: true, share: "12.51" }))).toBe("share: over");
    expect(problem(typed({ shared: true, share: "" }))).toBe("share: empty");
  });

  it("says which field is wrong", () => {
    expect(problem(typed({ amount: "0" }))).toBe("amount: zero");
    expect(problem(typed({ merchant: "  " }))).toBe("merchant: missing");
    expect(problem(typed({ date: "" }))).toBe("date: missing");
    expect(problem(typed({ currency: "euro" }))).toBe("currency: code");
    expect(problem(typed({ currency: "JPY" }))).toBe("amount: decimals");
    expect(data(typed({ amount: "1250" }), "JPY").amount).toBe(1250);
  });
});

describe("an even split", () => {
  const shared = changeDraft(typed({ amount: "90" }), { shared: true }, "USD");
  it("follows the amount, the people and the currency", () => {
    expect(shared.share).toBe("45");
    expect(changeDraft(shared, { amount: "120" }, "USD").share).toBe("60");
    const three = changeDraft(changeDraft(shared, { people: "3" }, "USD"), { amount: "100" }, "USD");
    expect(three.share).toBe("33.34");
    expect(data(three)).toMatchObject({ amount: 33.34, owed: 66.66, paid: 100 });
    expect(changeDraft(three, { currency: "JPY" }, "USD").share).toBe("34");
  });

  it("leaves a share someone wrote alone", () => {
    const own = changeDraft(shared, { share: "20" }, "USD");
    expect(changeDraft(own, { amount: "120" }, "USD").share).toBe("20");
    expect(changeDraft(draftOf({ date: "2026-12-16", amount: 20, paid: 90, owed: 70, merchant: "A" }, "USD"), { amount: "120" }, "USD").share).toBe("20");
    expect(changeDraft(own, { people: "3" }, "USD").share).toBe("30");
  });
});

describe("editing a saved entry", () => {
  const saved = { date: "2026-12-16", amount: 10.005, merchant: "A", category: "dining", note: null };
  const change = (row: Record<string, unknown>, edit: Partial<Draft>, home = "USD") => {
    const opened = draftOf(row as never, home);
    return changedFields(data(opened, home), data({ ...opened, ...edit }, home), row as never);
  };
  it("writes back only what changed, so an old amount with extra decimals keeps them", () => {
    expect(change(saved, {})).toEqual({});
    expect(change(saved, { note: "Lunch" })).toEqual({ note: "Lunch" });
    expect(change(saved, { amount: "11" })).toMatchObject({ amount: 11, paid: null, owed: null, currency: null });
  });

  it("reads a refund and a shared cost back as they were typed", () => {
    expect(draftOf({ date: "2026-12-16", amount: -5, merchant: "A" }, "USD")).toMatchObject({ kind: "refund", amount: "5" });
    expect(draftOf({ date: "2026-12-16", amount: 30, paid: 90, owed: 60, settled: true, merchant: "A" }, "USD")).toMatchObject({ amount: "90", shared: true, share: "30", settled: true });
    expect(draftOf({ date: "2026-12-16", amount: 30, owed: 60, merchant: "A" }, "USD").amount).toBe("90");
  });

  it("lets go of a bill when the entry no longer pays one", () => {
    const payment = { ...saved, amount: 10, bill_id: "rec_bill" };
    expect(change(payment, { kind: "transfer" }).bill_id).toBeNull();
    expect(change(payment, { kind: "refund" }).bill_id).toBeNull();
    expect("bill_id" in change(payment, { amount: "12" })).toBe(false);
  });
});

it("remembers a shop however it is written", () => {
  const shops = [{ name: "Corner Cafe", category: "dining" }] as never;
  expect(knownShop(shops, "corner  CAFE")).toMatchObject({ category: "dining" });
  expect(knownShop(shops, "")).toBeUndefined();
});
