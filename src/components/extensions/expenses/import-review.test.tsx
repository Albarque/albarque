import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ManagerWorkspaceContext } from "@/components/manager-workspace/manager-workspace-context";
import { expensesExtension } from "@/lib/extensions/bundled/expenses";
import type { ImportData } from "@/lib/server/extensions/expense-book";
import type { Ctx } from "./client";
import { ImportScreen } from "./ImportScreen";
import { holdReview } from "./import-review";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/en/extensions/expenses", useSearchParams: () => new URLSearchParams() }));

type Row = { line: number; date: string; amount: number; merchant: string; kind: string; currency: string | null; category?: string | null };
type Sent = { action: string; rows?: Row[] };
const ctx: Ctx = { manifest: expensesExtension, locale: "en", copy: en => en, reload: vi.fn() };
const data = { screen: "import", home: "USD", today: "2026-12-16", digits: 2, imports: [], categories: [{ key: "shopping", label: "Shopping", color: "#336699", hidden: false }] } as unknown as ImportData;
let sent: Sent[] = [], home = "USD";
/** What each check finds already recorded, by shop. */
let recorded: string[] = [];
let held: Promise<void> | null = null;
beforeEach(() => {
  sent = []; home = "USD"; recorded = []; held = null;
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json({ ...data, home });
    const body = JSON.parse(String(init.body)) as Sent;
    sent.push(body);
    await held;
    if (body.rows!.some(r => !r.merchant.trim() || (r.kind === "income" && r.amount < 0))) return Response.json({ error: "invalid" }, { status: 400 });
    if (body.action === "check") return Response.json({ rows: body.rows!.map(r => ({ kind: r.kind, category: null, repeat: recorded.includes(r.merchant) ? { id: "rec_1", date: r.date, merchant: r.merchant, sure: true } : null })) });
    return Response.json({ saved: body.rows!.length });
  }));
});
afterEach(() => { act(() => holdReview("", null)); cleanup(); vi.unstubAllGlobals(); });

const as = (userId: string, initial = data) => <ManagerWorkspaceContext.Provider value={{ userId } as never}><ImportScreen ctx={ctx} initial={initial} /></ManagerWorkspaceContext.Provider>;
const show = (initial = data) => render(<ImportScreen ctx={ctx} initial={initial} />);
const choose = (container: HTMLElement, ...rows: string[]) => act(async () => {
  fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [new File([rows.join("\n")], "december.csv", { type: "text/csv" })] } });
});
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const press = (name: string | RegExp) => act(async () => { fireEvent.click(button(name)); });
const pick = (label: string, value: string) => act(async () => { fireEvent.change(screen.getByLabelText(label), { target: { value } }); });
const field = (label: string) => screen.getByLabelText(label) as HTMLSelectElement;
const saved = () => sent.filter(s => s.action === "import").flatMap(s => s.rows!.map(r => [r.merchant, r.amount, r.kind]));

it("asks which column is the amount, with the settings open, before anything can be checked", async () => {
  const { container } = show();
  await choose(container, "Date,Description,Alpha,Beta", "2026-12-01,Cafe,-4.50,19.20", "2026-12-02,Shoes,-60.00,7.30");
  expect(container.querySelector("details")!.open).toBe(true);
  expect(screen.getByText(/doesn't say clearly which column is the amount/)).toBeTruthy();
  expect(field("Amount").getAttribute("aria-invalid")).toBe("true");
  expect(button("Check the entries").disabled).toBe(true);
  await pick("Amount", "2");
  expect(screen.queryByText(/which column is the amount/)).toBeNull();
  expect(container.querySelector("details")!.open).toBe(true);
  await press("Check the entries"); await press("Add 2 entries");
  expect(saved()).toEqual([["Cafe", 4.5, "spend"], ["Shoes", 60, "spend"]]);
});

it("leaves an unclear sign unset until the user chooses it", async () => {
  const { container } = show();
  await choose(container, "Date,Description,Amount", "2026-12-01,Alpha,40.00", "2026-12-02,Beta,60.00", "2026-12-03,Gamma,-10.00");
  expect(field("Purchases are").value).toBe("");
  expect(button("Check the entries").disabled).toBe(true);
  await pick("Purchases are", "positive");
  await press("Check the entries");
  expect(screen.getByText("Money back, taken off your spending")).toBeTruthy();
  await press("Add 3 entries");
  expect(saved()).toEqual([["Alpha", 40, "spend"], ["Beta", 60, "spend"], ["Gamma", -10, "spend"]]);
});

it("works out the sign again when another column becomes the amount", async () => {
  const { container } = show();
  await choose(container, "Date,Description,Amount,Other", "2026-12-01,Cafe,4.50,-1.00", "2026-12-02,Shoes,60.00,-2.00");
  await pick("Amount", "3");
  expect(field("Purchases are").value).toBe("negative");
});

it("imports a line without a description under a stand-in, and names the line", async () => {
  const { container } = show();
  await choose(container, "Date,Description,Amount", "2026-12-01,Cafe,-4.50", "2026-12-02,,-3.00", "2026-12-03,,-2.00");
  await press("Check the entries");
  expect(screen.getByText("Line 3 of the file has no description")).toBeTruthy();
  // Lines without a name have nothing in common, so filing one leaves the other.
  await act(async () => { fireEvent.change(screen.getAllByLabelText("Category of No description")[0], { target: { value: "spend:shopping" } }); });
  expect((screen.getAllByLabelText("Category of No description") as HTMLSelectElement[]).map(s => s.value)).toEqual(["spend:shopping", "spend:"]);
  await press("Add 3 entries");
  expect(saved()).toEqual([["Cafe", 4.5, "spend"], ["No description", 3, "spend"], ["No description", 2, "spend"]]);
});

it("turns a refund into income and back without a wrong sign", async () => {
  const { container } = show();
  await choose(container, "Date,Description,Amount", "2026-12-01,Cafe,4.50", "2026-12-02,Shoes,60.00", "2026-12-03,Cashback reward,-25.00", "2026-12-04,PAYMENT THANK YOU,-90.00");
  await press("Check the entries");
  await pick("Category of Cashback reward", "income");
  expect(screen.getByLabelText("Add Cashback reward, $25.00")).toBeTruthy();
  await pick("Category of Cashback reward", "spend:shopping");
  expect(screen.getByLabelText(/^Add Cashback reward, [-−]\$25\.00$/)).toBeTruthy();
  await pick("Category of Cashback reward", "income");
  await press("Add 4 entries");
  expect(saved()).toEqual([["Cafe", 4.5, "spend"], ["Shoes", 60, "spend"], ["Cashback reward", 25, "income"], ["PAYMENT THANK YOU", 90, "transfer"]]);
});

it("files money that came in as a refund when it gets a category, not as a second purchase", async () => {
  const { container } = show();
  await choose(container, "Date,Description,Debit,Credit,Balance", "2026-12-01,Shoe store,45.00,,955.00", "2026-12-04,Shoe store till 4,,45.00,1000.00", "2026-12-05,Work,,900.00,1900.00");
  await press("Check the entries");
  expect(field("Category of Shoe store till 4").value).toBe("income");
  await pick("Category of Shoe store till 4", "spend:shopping");
  await press("Add 3 entries");
  expect(saved()).toEqual([["Shoe store", 45, "spend"], ["Shoe store till 4", -45, "spend"], ["Work", 900, "income"]]);
});

it("holds back saving until a line without a direction gets one", async () => {
  const { container } = show();
  await choose(container, "Date,Description,Amount,Balance", "2026-12-01,J Smith,900.00,2031.00", "2026-12-02,City water,31.00,2000.00", "2026-12-03,Corner cafe,4.50,1995.50");
  await press("Check the entries");
  expect(screen.getByText("Spent or received? 1")).toBeTruthy();
  expect(button("Add 3 entries").disabled).toBe(true);
  await pick("Category of J Smith", "income");
  await press("Add 3 entries");
  expect(saved()).toEqual([["J Smith", 900, "income"], ["City water", 31, "spend"], ["Corner cafe", 4.5, "spend"]]);
});

it("keeps the review while another tab is open", async () => {
  const first = show();
  await choose(first.container, "Date,Description,Amount", "2026-12-01,Cafe,-4.50", "2026-12-02,Shoes,-60.00");
  await press("Check the entries");
  await pick("Category of Shoes", "spend:shopping");
  first.unmount();
  recorded = ["Cafe"];
  show();
  expect(field("Category of Shoes").value).toBe("spend:shopping");
  // Recorded by hand in the meantime, so it isn't added a second time.
  await waitFor(() => expect(screen.getByText("Already recorded: 1")).toBeTruthy());
  await press("Add 1 entry");
  expect(saved()).toEqual([["Shoes", 60, "spend"]]);
  await waitFor(() => expect(button("Choose a file")).toBeTruthy());
});

it("finishes saving while another tab is open, and shows how far it is on the way back", async () => {
  let reply = () => {};
  const first = show();
  await choose(first.container, "Date,Description,Amount", "2026-12-01,Cafe,-4.50");
  await press("Check the entries");
  held = new Promise(resolve => { reply = resolve; });
  await press("Add 1 entry");
  first.unmount();
  show();
  expect(screen.getByText("Saving 0 of 1…")).toBeTruthy();
  await act(async () => { reply(); });
  await waitFor(() => expect(button("Choose a file")).toBeTruthy());
  expect(sent.filter(s => s.action === "import")).toHaveLength(1);
});

it("never shows one person's review to another", async () => {
  const first = render(as("ana"));
  await choose(first.container, "Date,Description,Amount", "2026-12-01,Cafe,-4.50");
  expect(screen.getByRole("heading", { name: "december.csv" })).toBeTruthy();
  first.unmount();
  render(as("lee"));
  expect(screen.queryByRole("heading", { name: "december.csv" })).toBeNull();
  cleanup();
  render(as("ana"));
  expect(screen.getByRole("heading", { name: "december.csv" })).toBeTruthy();
});

it("keeps a line in its own currency when the home currency changes before it is saved", async () => {
  const first = show();
  await choose(first.container, "Date,Description,Amount", "2026-12-01,Cafe,-4.50");
  await press("Check the entries");
  first.unmount();
  home = "JPY";
  show({ ...data, home: "JPY" });
  await press("Add 1 entry");
  expect(sent.at(-1)!.rows![0].currency).toBe("USD");
});

it("keeps the lines still to be saved in their own currency when the home currency changes meanwhile", async () => {
  let reply = () => {};
  const first = show();
  await choose(first.container, "Date,Description,Amount", ...Array.from({ length: 150 }, (_, i) => `2026-12-01,Cafe ${i},-4.50`));
  await press("Check the entries");
  held = new Promise(resolve => { reply = resolve; });
  await press("Add 150 entries");
  first.unmount();
  home = "JPY";
  show({ ...data, home: "JPY" });
  await act(async () => { reply(); });
  await waitFor(() => expect(button("Choose a file")).toBeTruthy());
  const parts = sent.filter(s => s.action === "import").map(s => s.rows!);
  expect(parts.map(part => part.length)).toEqual([100, 50]);
  // The server leaves it out where it is the home currency by then.
  expect(new Set(parts.flat().map(r => r.currency))).toEqual(new Set(["USD"]));
});

it("asks which currency a shared sign stands for where the home currency doesn't use it", async () => {
  const { container } = show();
  await choose(container, "利用日,利用店名,利用金額", '2026/12/14,ローソン,"¥540"', '2026/12/15,ヨドバシ,"¥12,800"');
  const unit = field("Statement currency");
  expect([unit.value, unit.getAttribute("aria-invalid"), document.getElementById(unit.getAttribute("aria-describedby")!)!.textContent]).toEqual(["", "true", "The file doesn't say clearly which currency its amounts are in. Choose it."]);
  expect(container.querySelector("details")!.open).toBe(false);
  expect(button("Check the entries").disabled).toBe(true);
  await pick("Statement currency", "JPY");
  expect(field("Statement currency").getAttribute("aria-invalid")).toBeNull();
  await press("Check the entries"); await press("Add 2 entries");
  expect(sent.at(-1)!.rows!.map(r => [r.merchant, r.amount, r.currency])).toEqual([["ローソン", 540, "JPY"], ["ヨドバシ", 12800, "JPY"]]);
});

it("doesn't ask about a sign the home currency uses, and takes the home currency when it is chosen", async () => {
  const { container } = show();
  await choose(container, "Date,Description,Amount", "2026-12-01,Cafe,-$4.50", "2026-12-02,Bar,-$3.00");
  expect([field("Statement currency").value, button("Check the entries").disabled]).toEqual(["USD", false]);
  // The home currency changes while the review is open.
  cleanup(); home = "GBP"; show({ ...data, home: "GBP" });
  expect([field("Statement currency").value, button("Check the entries").disabled]).toEqual(["", true]);
  await pick("Statement currency", "GBP");
  expect([field("Statement currency").value, button("Check the entries").disabled]).toEqual(["GBP", false]);
});

it("takes the currency from the heading of the amount chosen last, unless the user set it", async () => {
  home = "JPY";
  const { container } = show({ ...data, home: "JPY" });
  const file = ["Date,Description,Amount One (EUR),Amount Two (GBP),Amount Three", "2026-12-01,Hotel,120.00,104.00,99.00", "2026-12-02,Cafe,8.00,6.90,5.00"];
  await choose(container, ...file);
  await pick("Amount", "2");
  expect(field("Statement currency").value).toBe("EUR");
  await pick("Amount", "3");
  expect(field("Statement currency").value).toBe("GBP");
  await pick("Amount", "4");
  expect(field("Statement currency").value).toBe("JPY");
  await press("Check the entries");
  await pick("Amount", "3");
  await press("Check the entries"); await press("Add 2 entries");
  expect(sent.at(-1)!.rows!.map(r => [r.amount, r.currency])).toEqual([[104, "GBP"], [6.9, "GBP"]]);
  await waitFor(() => expect(button("Choose a file")).toBeTruthy());
  await choose(container, ...file);
  await pick("Statement currency", "CHF");
  await pick("Amount", "2");
  expect(field("Statement currency").value).toBe("CHF");
});

it("keeps the currency the file names when the home currency changes, and asks again when other amounts have another sign", async () => {
  const { container } = show();
  await choose(container, "Date,Description,Amount One (USD),Amount Two", "2026-12-01,Hotel,120.00,¥17000", "2026-12-02,Cafe,8.00,¥1100");
  await pick("Amount", "2");
  cleanup(); home = "GBP"; show({ ...data, home: "GBP" });
  expect(field("Statement currency").value).toBe("USD");
  await press("Check the entries");
  await pick("Amount", "3");
  expect([field("Statement currency").value, button("Check the entries").disabled]).toEqual(["", true]);
});

it("looks for the currency of the amount chosen, and leaves a column the user picked", async () => {
  const { container } = show();
  const file = ["Date,Description,Transaction Currency,Transaction Amount,Settled Amount,Billing Amount", "2026-12-01,Hotel,JPY,12000.00,81.00,82.10", "2026-12-02,Cafe,JPY,800.00,5.40,5.50"];
  await choose(container, ...file);
  await pick("Amount", "5");
  expect(field("Currency").value).toBe("-1");
  await pick("Amount", "3");
  expect(field("Currency").value).toBe("2");
  await pick("Currency", "-1");
  await pick("Amount", "4"); await pick("Amount", "3");
  expect(field("Currency").value).toBe("-1");
});

it("says when a line has no direction, and when its currency isn't known", async () => {
  const { container } = show();
  await choose(container, "Date,Description,Currency,Amount,Balance", "2026-12-01,J Smith,USD,900.00,2031.00", "2026-12-02,City water,USD,31.00,2000.00", "2026-12-03,Corner cafe,USD,4.50,1995.50", "2026-12-04,Kiosk,Doubloons,5.00,1990.50");
  await press("Check the entries");
  expect((sent.at(-1)!.rows as (Row & { unsure?: boolean })[]).map(r => r.unsure ?? false)).toEqual([true, false, false]);
  expect(screen.getByText("its currency isn't known", { exact: false })).toBeTruthy();
});

it("drops an answer about settings that changed while it was on its way", async () => {
  let reply = () => {};
  const { container } = show();
  await choose(container, "Date,Description,Amount", "2026-12-01,Cafe,-4.50");
  held = new Promise(resolve => { reply = resolve; });
  await press("Check the entries");
  await pick("Statement currency", "EUR");
  await act(async () => { reply(); });
  expect(screen.queryByText("New: 1")).toBeNull();
  await press("Check the entries");
  await press("Add 1 entry");
  expect(sent.at(-1)!.rows![0].currency).toBe("EUR");
});

it("asks bank or card where only money out was found, with the question on the page", async () => {
  const { container } = show();
  await choose(container, "Date,Description,Debit", "2026-12-01,Cafe,4.50", "2026-12-02,Shoes,60.00", "2026-12-03,Shop,-9.00");
  expect(field("This statement is from").value).toBe("");
  await pick("This statement is from", "card");
  await press("Check the entries"); await press("Add 3 entries");
  expect(saved()).toEqual([["Cafe", 4.5, "spend"], ["Shoes", 60, "spend"], ["Shop", -9, "spend"]]);
});

it("keeps a refund a wallet leaves out apart from the purchase at the same shop", async () => {
  const { container } = show();
  await choose(container, "交易时间,交易对方,商品说明,收/支,金额,交易状态", "2026-12-14 10:00:00,Uniqlo,外套,支出,299.00,交易成功", "2026-12-15 10:00:00,Uniqlo,退款-外套,不计收支,100.00,退款成功");
  await press("Check the entries");
  const [purchase, refund] = screen.getAllByLabelText("Category of Uniqlo") as HTMLSelectElement[];
  expect([purchase.value, refund.value]).toEqual(["spend:", "transfer"]);
  await act(async () => { fireEvent.change(purchase, { target: { value: "spend:shopping" } }); });
  expect(refund.value).toBe("transfer");
  await act(async () => { fireEvent.change(refund, { target: { value: "spend:shopping" } }); });
  await press("Add 2 entries");
  expect(saved()).toEqual([["Uniqlo", 299, "spend"], ["Uniqlo", -100, "spend"]]);
});

it("offers a line again when the entry it matched was deleted meanwhile", async () => {
  recorded = ["Cafe"];
  const first = show();
  await choose(first.container, "Date,Description,Amount", "2026-12-01,Cafe,-4.50", "2026-12-02,Shoes,-60.00");
  await press("Check the entries");
  expect(screen.getByText("Already recorded: 1")).toBeTruthy();
  first.unmount();
  recorded = [];
  show();
  await waitFor(() => expect(screen.queryByText("Already recorded: 1")).toBeNull());
  await press("Add 2 entries");
  expect(saved()).toEqual([["Cafe", 4.5, "spend"], ["Shoes", 60, "spend"]]);
});

it("takes the currency from the file, and shows the one the lines were checked in", async () => {
  const first = show();
  await choose(first.container, "Date,Description,Amount (EUR)", "2026-12-01,Cafe,-4.50");
  expect((screen.getByLabelText("Statement currency") as HTMLInputElement).value).toBe("EUR");
  await press("Check the entries"); await press("Add 1 entry");
  expect(sent.at(-1)!.rows![0].currency).toBe("EUR");
  await waitFor(() => expect(button("Choose a file")).toBeTruthy());
  await choose(first.container, "Date,Description,Amount", "2026-12-02,Bar,-4.50");
  await press("Check the entries");
  first.unmount();
  home = "JPY";
  show({ ...data, home: "JPY" });
  expect((screen.getByLabelText("Statement currency") as HTMLInputElement).value).toBe("USD");
});

it("reads a sign several currencies share as the statement's own, in a file with more than one", async () => {
  const { container } = show();
  await choose(container, "Date;Description;Amount", "2026-12-01;Cafe;-£12.50", "2026-12-02;Hotel;-€100.00", "2026-12-03;App;-$10.00");
  await pick("Statement currency", "CAD");
  await press("Check the entries"); await press("Add 3 entries");
  expect(sent.at(-1)!.rows!.map(r => [r.merchant, r.currency])).toEqual([["Cafe", "GBP"], ["Hotel", "EUR"], ["App", "CAD"]]);
});

it("keeps the settings open when only the encoding changes", async () => {
  const { container } = show();
  await choose(container, "Date,Description,Amount", "2026-12-01,Cafe,-4.50");
  const settings = container.querySelector("details")!;
  await act(async () => { settings.open = true; fireEvent(settings, new Event("toggle")); });
  await pick("Text encoding", "windows-1252");
  expect(container.querySelector("details")!.open).toBe(true);
  await press("Check the entries");
  expect(screen.getByText("New: 1")).toBeTruthy();
});

it("says why a line the bank reversed was left out", async () => {
  const { container } = show();
  await choose(container, "Date,Description,Amount,State", "2026-12-01,Cafe,-4.50,COMPLETED", "2026-12-02,Hotel,-90.00,REVERTED");
  await press("Check the entries");
  expect(screen.getByText("the bank says it didn't go through", { exact: false })).toBeTruthy();
  expect(button("Add 1 entry")).toBeTruthy();
});

it("says that a balance line was left out, and what is moved without counting", async () => {
  const { container } = show();
  await choose(container, "Date,Description,Money Out,Money In,Balance", "2026-12-01,Opening balance,,900.00,900.00", "2026-12-02,Cafe,4.50,,895.50", "2026-12-03,TRANSFER TO SAVINGS,200.00,,695.50", "2026-12-04,Salary,,2000.00,2695.50");
  await press("Check the entries");
  expect(screen.getByText(/a balance, not a payment/)).toBeTruthy();
  expect(screen.getByText(/\$4\.50 spending · \$2,000\.00 income · \$200\.00 transfers, not counted/)).toBeTruthy();
});
