// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { expensesExtension } from "@/lib/extensions/bundled/expenses";
import { nutritionExtension } from "@/lib/extensions/bundled/nutrition";
import { workoutExtension } from "@/lib/extensions/bundled/workout";
import type { ExtensionManifest } from "@/lib/extensions/manifest";
import type { RecordData } from "@/lib/extensions/records";
import { resolveView, type ExtensionContext, type ResolvedBlock } from "./runtime";
import { ExtensionRecords, type StoredRecord } from "./store";

vi.mock("@/lib/server/supabase-admin", () => ({ createSupabaseAdmin: () => ({}) }));

const today = "2026-12-26";

function context(manifest: ExtensionManifest, rows: Record<string, RecordData[]>): ExtensionContext {
  const stored = (collection: string) => (rows[collection] ?? []).map((data, i): StoredRecord =>
    ({ id: String(i), data, collection, source: null, createdAt: "", updatedAt: "" }));
  const records = {
    collection: (id: string) => manifest.collections.find((c) => c.id === id)!,
    single: async (id: string) => stored(id)[0],
    list: async (id: string, { from, to }: { from?: string; to?: string } = {}) =>
      stored(id).filter(({ data }) => (!from || String(data.date) >= from) && (!to || String(data.date) <= to)),
  };
  return {
    manifest, today, timeZone: "Asia/Tokyo", records: records as ExtensionContext["records"],
    install: { extensionId: manifest.id, version: manifest.version, schemaVersion: 1, enabled: true, pinned: false, pinOrder: 0, grantedPermissions: manifest.permissions, settings: {}, installedAt: "" },
  };
}

const stats = (blocks: ResolvedBlock[]) => blocks.flatMap(b => b.type === "row" ? b.blocks : [b]).filter(b => b.type === "stat");
const dates = (blocks: ResolvedBlock[], label: string) => blocks.flatMap(b =>
  b.type === "list" && b.label === label ? b.rows.map(r => r.data.date) : []);

describe("extension dates and exercise scope", () => {
  it("bounds direct store queries for frequent merchants before applying the read limit", async () => {
    const query = {
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(), lte: vi.fn().mockReturnThis(), limit: vi.fn().mockResolvedValue({ data: [] }),
    };
    const store = new ExtensionRecords("user", expensesExtension, { from: () => query } as never);
    await store.list("expenses", { range: "90d", today });
    expect(query.gte).toHaveBeenCalledWith("record_date", "2026-09-28");
    expect(query.lte).toHaveBeenCalledWith("record_date", today);
    await store.list("expenses", { range: "all", today });
    expect(query.lte).toHaveBeenCalledTimes(1);
  });

  it("excludes later days from monthly spending, projections, rolling totals and charts", async () => {
    const ctx = context(expensesExtension, { settings: [{ currency: "USD" }], expenses: [
      { date: "2026-11-30", amount: 10, merchant: "A" },
      { date: today, amount: 26, merchant: "B" },
      { date: "2026-12-31", amount: 50, merchant: "C" },
      { date: "2027-10-01", amount: 5000, merchant: "D" },
    ] });
    const month = await resolveView(ctx, "month", "en");
    expect(stats(month.blocks)).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: "Spent this month", value: 26 }),
      expect.objectContaining({ label: "Heading for", value: 31 }),
    ]));
    expect(dates(month.blocks, "This month")).toEqual([today]);
    expect(dates(month.blocks, "Future entries")).toEqual(["2026-12-31", "2027-10-01"]);
    const report = await resolveView({ ...ctx, period: "month" }, "report", "en");
    const totals = Object.fromEntries(stats(report.blocks).map(b => [b.label, b.value]));
    expect(totals).toMatchObject({ Spent: 26, "Last 30 days": 36, "Last 90 days": 36 });
    for (const b of report.blocks) if (b.type === "chart") expect(b.points.every(p => p.date <= today)).toBe(true);
    const previous = await resolveView({ ...ctx, period: "last_month" }, "report", "en");
    expect(stats(previous.blocks).find(b => b.label === "Spent")?.value).toBe(10);
  });

  it("keeps upcoming plans and future corrections out of Workout history", async () => {
    const view = await resolveView(context(workoutExtension, { sessions: [
      { date: "2026-11-26", status: "completed" },
      { date: "2026-11-27", status: "completed" },
      { date: today, status: "completed" },
      { date: "2026-12-27", status: "planned" },
      { date: "2026-12-28", status: "cancelled" },
      { date: "2027-10-01", status: "completed" },
    ] }), "sessions", "en");
    expect(dates(view.blocks, "Last 30 days")).toEqual(["2026-11-27", today]);
    expect(dates(view.blocks, "Plans")).toEqual(["2026-12-27"]);
    expect(dates(view.blocks, "Future entries")).toEqual(["2026-12-28", "2027-10-01"]);
  });

  it("labels the Nutrition exercise card and empty state with their own data source", async () => {
    const { blocks } = await resolveView(context(nutritionExtension, { exercise: [{ date: "2026-12-27", minutes: 25 }] }), "today", "en");
    expect(stats(blocks).find(b => b.label === "Exercise logged, 7 days")).toMatchObject({ value: 0, caption: expect.stringContaining("Nutrition") });
    expect(blocks.find(b => b.type === "list" && b.collection === "exercise")).toMatchObject({ rows: [], empty: expect.stringContaining("Nutrition") });
  });
  it.each(["en", "zh-CN", "ja"] as const)("does not advertise an unavailable Workout extension in Nutrition (%s)", async (locale) => {
    const { blocks } = await resolveView(context(nutritionExtension, {}), "today", locale);
    const exercise = blocks.find(b => b.type === "list" && b.collection === "exercise");
    expect(exercise).toMatchObject({ rows: [], empty: expect.stringMatching(/Nutrition|营养|栄養/) });
    expect(exercise).toMatchObject({ empty: expect.not.stringMatching(/Workout|运动训练|ワークアウト/) });
  });
});
