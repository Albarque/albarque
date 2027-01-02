import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { BillDates, BillOverview } from "@/lib/extensions/bills";
import { expensesExtension } from "@/lib/extensions/bundled/expenses";
import { RecurringBills } from "../RecurringBills";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/en/extensions/expenses", useSearchParams: () => new URLSearchParams() }));

let sent: unknown[] = [];
beforeEach(() => {
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => { sent.push(JSON.parse(String(init?.body ?? "null"))); return Response.json({ record: {} }); }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const bill = (id: string, service: string, status: string, due: string | null, data = {}) => ({ id, due, data: { service, status, amount: 60, cycle: "monthly", anchor: "2026-01-28", ...data } });
const view = (dates: Record<string, Partial<BillDates>>, rows: BillOverview["rows"]): BillOverview => ({ today: "2026-12-30", currency: "USD", rows, dates: Object.fromEntries(Object.entries(dates).map(([id, d]) => [id, { open: [], earlier: [], paid: [], ...d }])), preferences: { mail: false, online: false, desktop: false }, charges: [] });
const show = (value: BillOverview) => render(<RecurringBills view={value} manifest={expensesExtension} locale="en" copy={en => en} reload={vi.fn()} />);
const press = (name: string | RegExp) => act(async () => { fireEvent.click(screen.getByRole("button", { name })); });

it("shows a payment whose date has passed, counts it, and skips that one first", async () => {
  show(view({ a: { open: ["2026-12-28"] } }, [bill("a", "Internet", "active", "2027-01-28"), bill("b", "Water", "active", "2027-01-05")]));
  expect(screen.getByText("Still to pay this month: $60.00")).toBeTruthy();
  expect(screen.getByText("Dec 28, 2026: not recorded yet")).toBeTruthy();
  await press(/^Internet/);
  expect(screen.getByText("Dec 28, 2026: not recorded yet")).toBeTruthy();
  await press("Skip Dec 28, 2026");
  expect(sent).toContainEqual(expect.objectContaining({ data: { skipped: "2026-12-28" } }));
});

it("starts a bill that had ended again from today, so nothing earlier is owed", async () => {
  show(view({}, [bill("a", "Gym", "ended", null)]));
  await press(/^Ended/); await press(/^Gym/); await press("Track again");
  expect(sent).toContainEqual(expect.objectContaining({ data: { status: "active", skipped: "2026-12-29" } }));
});

const day = () => screen.getByLabelText("Paid on") as HTMLInputElement;
const setDay = (value: string) => act(async () => { fireEvent.change(day(), { target: { value } }); });

it("presets a payment to the date that is waiting, and says which date another day counts for", async () => {
  show(view({ a: { open: ["2026-12-05"], paid: ["2026-11-05"] } }, [bill("a", "Rent", "active", "2027-01-05", { anchor: "2026-01-05" })]));
  await press(/^Rent/);
  expect(day().value).toBe("2026-12-05");
  expect(screen.getByText("Counts for the payment due Dec 5, 2026.")).toBeTruthy();
  await setDay("2026-12-30");
  expect(screen.getByText("Counts for the payment due Jan 5, 2027. The payment due Dec 5, 2026 stays open.")).toBeTruthy();
  await setDay("2026-11-10");
  expect(screen.getByText("Counts for the payment due Nov 5, 2026, which is already paid. The payment due Dec 5, 2026 stays open.")).toBeTruthy();
  await setDay("2026-12-05"); await press("Record payment");
  expect(sent).toContainEqual(expect.objectContaining({ action: "add", data: expect.objectContaining({ date: "2026-12-05", bill_id: "a" }) }));
});

it("counts an early payment for the first date of a bill added since", async () => {
  show(view({ a: { added: "2026-12-29" } }, [bill("a", "Rent", "active", "2027-01-28", { anchor: "2027-01-28" })]));
  await press(/^Rent/);
  expect(screen.getByText("Counts for the payment due Jan 28, 2027.")).toBeTruthy();
  await setDay("2026-12-20");
  expect(screen.getByText(/too early to count/)).toBeTruthy();
});

it("records which date a payment was for, once, however often the button is pressed", async () => {
  show(view({ a: { open: ["2026-12-05"] } }, [bill("a", "Rent", "active", "2027-01-05", { anchor: "2026-01-05" })]));
  await press(/^Rent/);
  await setDay("2026-12-22");
  expect(screen.getByText("Counts for the payment due Dec 5, 2026.")).toBeTruthy();
  await act(async () => { const button = screen.getByRole("button", { name: "Record payment" }); fireEvent.click(button, { detail: 1 }); fireEvent.click(button, { detail: 2 }); });
  expect(sent.filter(s => (s as { action?: string })?.action === "add")).toEqual([expect.objectContaining({ data: expect.objectContaining({ date: "2026-12-22", bill_due: "2026-12-05" }) })]);
});

it("says which date an entry would be linked for", async () => {
  const value = view({ a: { open: ["2026-12-05"] } }, [bill("a", "Rent", "active", "2027-01-05", { anchor: "2026-01-05" })]);
  show({ ...value, charges: [{ id: "n", title: "Transfer", date: "2026-11-05", amount: 60 }, { id: "d", title: "Transfer", date: "2026-12-20", amount: 60 }] as never });
  await press(/^Rent/);
  document.querySelectorAll("details").forEach(fold => { fold.open = true; });
  expect(screen.getByText("For the payment due Nov 5, 2026")).toBeTruthy();
  expect(screen.getByText("For the payment due Dec 5, 2026")).toBeTruthy();
});

it("sends the user to the month of an earlier payment that an entry may have settled", async () => {
  show(view({ a: { asked: "2026-11-28", open: ["2026-12-28"] } }, [bill("a", "Internet", "active", "2027-01-28")]));
  await press(/^Internet/);
  expect(screen.getAllByText(/^Nov 28, 2026: one of your entries may be this payment\. Say so under This month, one month back\./).length).toBeGreaterThan(0);
});

it("shows what last month left open, without counting it for this month", async () => {
  show(view({ a: { earlier: ["2026-11-28"], open: ["2026-12-28"] } }, [bill("a", "Internet", "active", "2027-01-28")]));
  expect(screen.getByText("Still to pay this month: $60.00")).toBeTruthy();
  await press(/^Internet/);
  expect(screen.getByRole("button", { name: "Skip Nov 28, 2026" })).toBeTruthy();
});

it("doesn't offer to skip past a date that an entry may have paid", async () => {
  show(view({ a: { asked: "2026-12-05" } }, [bill("a", "Internet", "active", "2027-01-05", { anchor: "2026-01-05" })]));
  await press(/^Internet/);
  expect(screen.getByText(/^Dec 5, 2026: one of your entries may be this payment/)).toBeTruthy();
  expect(screen.queryByRole("button", { name: /^Skip/ })).toBeNull();
});

it("saves another day as another payment after a lost reply", async () => {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => { sent.push(JSON.parse(String(init?.body ?? "null"))); return Response.json({ error: "x" }, { status: 500 }); }));
  show(view({ a: { open: ["2026-12-05"] } }, [bill("a", "Lessons", "active", "2027-01-05", { anchor: "2026-01-05" })]));
  await press(/^Lessons/); await press("Record payment"); await press("Record payment");
  await setDay("2026-12-12"); await press("Record payment");
  const keys = (sent as { action?: string; batch?: string }[]).filter(s => s?.action === "add").map(s => s.batch);
  expect(keys).toHaveLength(3);
  expect(keys[0]).toBe(keys[1]);
  expect(keys[2]).not.toBe(keys[0]);
});
