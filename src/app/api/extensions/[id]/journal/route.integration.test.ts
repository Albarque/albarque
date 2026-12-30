// @vitest-environment node
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { diaryExtension } from "@/lib/extensions/bundled/diary";
import { LOCAL_USER_ID } from "@/lib/local-user";
import { createLocalSupabaseClient } from "@/lib/server/local-db/client";
import { openLocalDatabase, type LocalDatabase } from "@/lib/server/local-db/database";
import type { JournalPage } from "@/lib/server/extensions/journal";
import { lockCookieName, newLock, unlockToken } from "@/lib/server/extensions/lock";
import { resolveView, openExtension } from "@/lib/server/extensions/runtime";
import { getInstall, installExtension, updateLock } from "@/lib/server/extensions/store";
import { POST as addRecord } from "../records/route";
import { GET, POST } from "./route";

const DIARY = diaryExtension.id;
const OTHER = "0df93e0b-6d47-44c0-9beb-dd0b02094225";
let database: LocalDatabase;
let principal: string = LOCAL_USER_ID;
vi.mock("@/lib/server/supabase-admin", () => ({
  createSupabaseAdmin: () => createLocalSupabaseClient("service_role", async () => database),
}));
vi.mock("@/lib/server/supabase-server", () => ({
  requireAuthenticatedUser: async () => ({ id: principal }),
  authApiErrorResponse: () => null,
}));

const context = { params: Promise.resolve({ id: DIARY }) };
const url = `http://localhost/api/extensions/${DIARY}/journal`;
const request = (address: string, body?: unknown, cookie?: string) => new NextRequest(address, {
  ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }), headers: cookie ? { cookie } : {},
});
const read = (body: unknown = {}, cookie?: string) => POST(request(url, body, cookie), context);
const page = async (body: unknown = {}) => await (await read(body)).json() as JournalPage;
const add = (data: Record<string, unknown>, key?: string) => addRecord(request(url.replace("/journal", "/records"), { collection: "entries", data, ...(key ? { key } : {}) }), context);
const words = (...text: string[]) => JSON.stringify({ v: 1, blocks: text.map((t) => ({ t: "p", text: t })) });
/** Many entries at once, one a day going back from `last`. */
const fill = (count: number, last: string) => database.pg.query(
  `insert into public.extension_records (id, user_id, extension_id, collection, data, record_date)
   select 'rec_fill_' || n, $1, $2, 'entries', jsonb_build_object('date', to_char($3::date - n, 'YYYY-MM-DD'), 'author', 'you', 'body', $4::text), $3::date - n from generate_series(0, $5::int - 1) n`,
  [LOCAL_USER_ID, DIARY, last, words("An ordinary day"), count]);

beforeAll(async () => {
  vi.stubEnv("ALBARQUE_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
  database = await openLocalDatabase({ migrationsDir: path.join(process.cwd(), "db/migrations") });
  await installExtension(LOCAL_USER_ID, diaryExtension, { timeZone: "UTC" });
}, 120_000);
afterAll(async () => { vi.unstubAllEnvs(); await database?.close(); });
beforeEach(async () => {
  principal = LOCAL_USER_ID;
  await database.pg.query("delete from public.extension_records");
  await updateLock(LOCAL_USER_ID, (await getInstall(LOCAL_USER_ID, DIARY))!, () => null);
});

describe("reading a diary", () => {
  it("returns whole entries newest first, a page at a time, without empty ones", async () => {
    for (const [date, text] of [["2026-12-01", "One"], ["2026-12-02", "Two"], ["2026-12-02", "Two again"], ["2026-12-03", "Three"]]) expect((await add({ date, body: words(text) })).status).toBe(201);
    await add({ date: "2026-12-04", body: null });
    const seen: string[] = [];
    let next: JournalPage["next"] = { to: "2026-12-31", skip: 0 };
    for (let i = 0; next && i < 10; i++) {
      const got: JournalPage = await page({ ...next, limit: 1 });
      seen.push(...got.entries.map((e) => `${e.date} ${e.excerpt}`));
      next = got.next;
    }
    expect(seen).toHaveLength(4);
    expect(new Set(seen).size).toBe(4);
    expect(seen.map((s) => s.slice(0, 10))).toEqual(["2026-12-03", "2026-12-02", "2026-12-02", "2026-12-01"]);
    const month = await (await GET(request(`${url}?month=2026-12`), context)).json() as { days: { date: string; count: number }[] };
    expect(month.days.map((d) => [d.date, d.count])).toEqual(expect.arrayContaining([["2026-12-02", 2], ["2026-12-03", 1]]));
    expect(month.days.some((d) => d.date === "2026-12-04")).toBe(false);
  });

  it("finds words anywhere in a long entry, and filters by mood and photos", async () => {
    await add({ date: "2026-11-01", mood: "good", body: words("Nothing much. ".repeat(200), "Made marmalade with Mara") });
    await add({ date: "2026-11-02", mood: "bad", body: words("Rain") });
    expect((await page({ query: "mara MARMALADE" })).entries.map((e) => e.date)).toEqual(["2026-11-01"]);
    expect((await page({ query: "marmalade rain" })).entries).toEqual([]);
    expect((await page({ mark: "bad" })).entries.map((e) => e.date)).toEqual(["2026-11-02"]);
    expect((await page({ photos: true })).entries).toEqual([]);
  });

  it("reaches entries past the size of one read, in search, On this day and the book's years", async () => {
    await fill(2500, "2026-12-29");
    await add({ date: "2015-12-30", body: words("The first page of the first notebook") });
    expect((await page({ query: "first notebook" })).entries.map((e) => e.date)).toEqual(["2015-12-30"]);
    const diary = await openExtension(LOCAL_USER_ID, DIARY, { now: new Date("2026-12-30T12:00:00Z") } as never);
    const today = await resolveView({ ...diary, today: "2026-12-30" }, "today", "en");
    const memories = today.blocks.find((b) => b.type === "onthisday");
    expect(memories?.type === "onthisday" && memories.entries.map((e) => e.date)).toContain("2015-12-30");
    const book = (await resolveView({ ...diary, today: "2026-12-30" }, "book", "en")).blocks[0];
    expect(book.type === "book" && book.years.map((y) => y.year)).toContain("2015");
    expect(book.type === "book" && book.years.reduce((n, y) => n + y.entries, 0)).toBe(2501);
  });

  it("opens Today on 29 February, with only the years that had one", async () => {
    for (const date of ["2024-02-29", "2027-02-28", "2027-03-01", "2028-01-29"]) await add({ date, body: words(`Written on ${date}`) });
    const diary = await openExtension(LOCAL_USER_ID, DIARY, { now: new Date("2028-02-29T12:00:00Z") } as never);
    for (const [today, expected] of [["2028-02-28", ["2027-02-28"]], ["2028-02-29", ["2028-01-29", "2024-02-29"]], ["2028-03-01", ["2027-03-01"]]] as const) {
      const view = await resolveView({ ...diary, today }, "today", "en");
      const memories = view.blocks.find((b) => b.type === "onthisday");
      expect(memories?.type === "onthisday" && memories.entries.map((e) => e.date)).toEqual(expected);
    }
  });

  it("shows nobody else's entries", async () => {
    await add({ date: "2026-12-01", body: words("Mine") });
    principal = OTHER;
    expect((await read()).status).toBe(404);
    await installExtension(OTHER, diaryExtension, { timeZone: "UTC" });
    expect((await page()).entries).toEqual([]);
    expect((await page({ query: "mine" })).entries).toEqual([]);
  });

  it("answers nothing while the diary is locked, and refuses an old unlock", async () => {
    await add({ date: "2026-12-01", body: words("Private") });
    const install = (await getInstall(LOCAL_USER_ID, DIARY))!;
    const { lock } = await newLock("4711");
    await updateLock(LOCAL_USER_ID, install, () => lock);
    for (const response of [await read(), await read({ query: "private" }), await GET(request(`${url}?month=2026-12`), context)]) {
      expect(response.status).toBe(423);
      expect(await response.text()).not.toContain("Private");
    }
    const cookie = `${lockCookieName(DIARY)}=${unlockToken(LOCAL_USER_ID, DIARY, lock).value}`;
    expect((await read({}, cookie)).status).toBe(200);
    await updateLock(LOCAL_USER_ID, (await getInstall(LOCAL_USER_ID, DIARY))!, (current) => ({ ...current!, epoch: current!.epoch + 1 }));
    expect((await read({}, cookie)).status).toBe(423);
  });

  it.each([{ from: "yesterday" }, { limit: -1 }, { skip: 1.5 }, { query: "a".repeat(201) }, { mark: 3 }])("refuses %j", async (body) => {
    expect((await read(body)).status).toBe(400);
  });
});

describe("adding an entry with a key", () => {
  it("keeps one entry, with the newer words, when it is sent twice", async () => {
    const key = crypto.randomUUID();
    const first = await (await add({ date: "2026-12-01", body: words("Hel") }, key)).json() as { record: { id: string } };
    const second = await (await add({ date: "2026-12-01", body: words("Hello") }, key)).json() as { record: { id: string } };
    expect(second.record.id).toBe(first.record.id);
    expect((await page()).entries.map((e) => e.excerpt)).toEqual(["Hello"]);
    expect((await add({ date: "2026-12-01", body: words("x") }, "no")).status).toBe(400);
  });
});
