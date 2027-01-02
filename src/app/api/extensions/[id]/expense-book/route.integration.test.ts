// @vitest-environment node
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { EXPENSE_BOOK } from "@/lib/extensions/bills";
import { expensesExtension } from "@/lib/extensions/bundled/expenses";
import { STATEMENT_ROWS } from "@/lib/extensions/statement";
import { openExtension } from "@/lib/server/extensions/runtime";
import { installExtension } from "@/lib/server/extensions/store";
import { createLocalSupabaseClient } from "@/lib/server/local-db/client";
import { openLocalDatabase, type LocalDatabase } from "@/lib/server/local-db/database";

const ANA = "00000000-0000-4000-8000-0000000000e1";
const at = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/server/route-envelope", () => ({ withRouteAuth: (handler: (...args: unknown[]) => unknown) => (...args: unknown[]) => handler({ id: ANA }, ...args) }));
vi.mock("@/lib/server/extensions/lock", () => ({ openForPage: (_request: unknown, user: string, id: string, options: { timeZone: string }) => openExtension(user, id, options, at.db as SupabaseClient) }));

import { POST } from "./route";

let database: LocalDatabase;
beforeAll(async () => {
  database = await openLocalDatabase({ migrationsDir: path.join(process.cwd(), "db/migrations") });
  at.db = createLocalSupabaseClient("service_role", async () => database);
  await database.pg.query("insert into auth.users(id, email) values ($1, 'ana@example.test')", [ANA]);
  await installExtension(ANA, expensesExtension, {}, at.db as SupabaseClient);
}, 120_000);
afterAll(async () => { await database?.close(); });

const send = async (body: object) => {
  const request = new NextRequest(`http://localhost/api/extensions/${EXPENSE_BOOK}/expense-book`, { method: "POST", body: JSON.stringify({ timeZone: "UTC", ...body }) });
  const response = await POST(request, { params: Promise.resolve({ id: EXPENSE_BOOK }) });
  return { status: response.status, body: await response.json() as { count?: number; ids?: string[] } };
};

it("takes back a conversion of more entries than one statement holds", async () => {
  const book = await openExtension(ANA, EXPENSE_BOOK, { timeZone: "UTC" }, at.db as SupabaseClient);
  await book.records.insert("settings", { currency: "USD" });
  const count = STATEMENT_ROWS + 1, now = "2026-12-01T00:00:00.000Z";
  await book.records.restore(Array.from({ length: count }, (_, i) => ({ id: `rec_many_${i}`, collection: "expenses", source: null, createdAt: now, updatedAt: now,
    data: { date: "2026-12-10", amount: 1, merchant: "Shop", currency: "EUR" } })));
  const inEuros = async () => Number((await database.pg.query<{ n: number }>("select count(*)::int as n from public.extension_records where data->>'currency' = 'EUR' and data->>'original_currency' is null")).rows[0].n);

  const converted = await send({ action: "convert", from: "EUR", rate: 1.1 });
  expect(converted).toMatchObject({ status: 200, body: { count } });
  expect(await inEuros()).toBe(0);
  expect(await send({ action: "undo-convert", ids: converted.body.ids })).toMatchObject({ status: 200, body: { count } });
  expect(await inEuros()).toBe(count);
}, 60_000);
