import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { expensesExtension } from "@/lib/extensions/bundled/expenses";
import type { ComingBill, MonthData } from "@/lib/server/extensions/expense-book";
import type { Ctx } from "./client";
import { Coming } from "./Coming";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/en/extensions/expenses", useSearchParams: () => new URLSearchParams() }));

type Sent = { action?: string; batch?: string; data?: Record<string, unknown> };
const ctx: Ctx = { manifest: expensesExtension, locale: "en", copy: en => en, reload: vi.fn() };
let sent: Sent[] = [];
beforeEach(() => {
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => { sent.push(JSON.parse(String(init?.body ?? "null")) as Sent); return Response.json({ record: {}, entry: { id: "e", data: {} } }); }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const bill = (more: Partial<ComingBill> = {}) => ({ bill: "b1", name: "Internet", due: "2026-12-05", state: "open", amount: 60, currency: "USD", estimated: false, payable: true, earlier: null, earlierAsked: false, ...more }) as unknown as ComingBill;
const show = (value: ComingBill) => render(<Coming ctx={ctx} data={{ screen: "month", home: "USD", digits: 2, today: "2026-12-16", month: "2026-12-01", rows: [], owed: [], coming: [value] } as unknown as MonthData} />);
const maybe = { id: "e1", data: { date: "2026-12-06", merchant: "NORTHWIND", amount: 61 } };

it("records a payment for its own date, once, however quickly it is pressed", async () => {
  show(bill());
  const paid = screen.getByRole("button", { name: /Paid|paid/ });
  await act(async () => { fireEvent.click(paid, { detail: 1 }); });
  await act(async () => { fireEvent.click(paid, { detail: 2 }); });
  await act(async () => { fireEvent.click(paid, { detail: 1 }); });
  const added = sent.filter(s => s?.action === "add");
  expect(added[0].data).toMatchObject({ bill_id: "b1", bill_due: "2026-12-05" });
  // A later press sends the same entry again, which the server saves once.
  expect(new Set(added.map(s => s.batch)).size).toBe(1);
});

it("lets a payment be skipped while it asks about an entry", () => {
  show(bill({ maybe } as never));
  expect(screen.getByRole("button", { name: "Skip Internet this time" })).toBeTruthy();
});

it("asks what was paid when the bill says 0", async () => {
  show(bill({ amount: 0 }));
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Paid|paid/ })); });
  expect(sent).toHaveLength(0);
  expect(screen.getByRole("textbox")).toHaveProperty("value", "");
});

it("sends the user back a month for an earlier payment that an entry may have settled", () => {
  show(bill({ earlier: "2026-11-05", earlierAsked: true }));
  expect(screen.getByText(/An entry may have paid Nov 5\. Go back a month to say so\./)).toBeTruthy();
});
