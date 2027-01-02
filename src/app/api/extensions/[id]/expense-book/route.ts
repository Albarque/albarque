import { NextResponse, type NextRequest } from "next/server";
import { EXPENSE_BOOK } from "@/lib/extensions/bills";
import { EXPENSE_SCREENS, MAX_AMOUNT, type EntryKind } from "@/lib/extensions/expense-book";
import { cleanTimeZone, type RecordData } from "@/lib/extensions/records";
import { STATEMENT_ROWS } from "@/lib/extensions/statement";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { extensionErrorResponse, noStore } from "@/lib/server/extensions/api";
import {
  addEntry, changeHome, checkStatement, convertEntries, deleteEntries, expenseScreen, findEntries, saveStatement, setLimit, undoConversion, undoDelete, undoImport,
  type StatementEntry,
} from "@/lib/server/extensions/expense-book";
import { openForPage } from "@/lib/server/extensions/lock";
import { ExtensionError, RECORD_LIMIT } from "@/lib/server/extensions/store";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const KEY = /^[A-Za-z0-9-]{8,64}$/;
const CODE = /^[A-Z]{3}$/;
/** Lines saved in one request. The page sends a long statement in parts so it can show progress. */
const SAVE_LIMIT = 100;
/** Entries deleted in one request. They go in one statement, so none is lost without an undo. */
const DELETE_LIMIT = 100;
const KINDS: EntryKind[] = ["spend", "income", "transfer"];

function oneOf<T extends string>(value: string | null, allowed: readonly T[]): T | undefined {
  return allowed.find(option => option === value);
}

/** One screen, or the entries behind a figure (`find`), for the device's local day. */
export const GET = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id } = await context.params;
  const params = request.nextUrl.searchParams;
  const date = (name: string) => DATE.test(params.get(name) ?? "") ? params.get(name)! : undefined;
  const screen = oneOf(params.get("screen"), EXPENSE_SCREENS);
  const locale = oneOf(params.get("locale"), ["en", "zh-CN", "ja"]) ?? "en";
  if (id !== EXPENSE_BOOK || (!screen && !params.has("find"))) return NextResponse.json({ error: "invalid" }, { status: 400 });
  try {
    const extension = await openForPage(request, user.id, id, { timeZone: cleanTimeZone(params.get("tz")) });
    const result = screen ? await expenseScreen(extension, screen, date("at"), locale) : await findEntries(extension, {
      q: params.get("q")?.slice(0, 200) || undefined, from: date("from"), to: date("to"), offset: Number.parseInt(params.get("offset") ?? "0", 10) || 0,
      group: oneOf(params.get("group"), ["category", "shop", "card"]), key: params.get("key") ?? "", kind: oneOf(params.get("kind"), KINDS),
    }, locale);
    return NextResponse.json(result, noStore);
  } catch (error) {
    return extensionErrorResponse(error);
  }
});

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const ids = (value: unknown, limit: number) => Array.isArray(value) && value.length > 0 && value.length <= limit && value.every(v => typeof v === "string" && v.length <= 64) ? value as string[] : undefined;

function statementRows(value: unknown, limit: number) {
  if (!Array.isArray(value) || value.length > limit) return;
  const rows: (StatementEntry & { line: number })[] = [];
  for (const row of value) {
    if (!isObject(row) || !DATE.test(String(row.date)) || typeof row.amount !== "number" || !Number.isFinite(row.amount) || Math.abs(row.amount) > MAX_AMOUNT
      || typeof row.merchant !== "string" || !row.merchant.trim() || row.merchant.length > 120 || !KINDS.includes(row.kind as EntryKind)
      || (row.kind === "income" && row.amount < 0) || !Number.isInteger(row.line) || !(row.currency == null || CODE.test(String(row.currency))) || !(row.category == null || typeof row.category === "string")) return;
    rows.push({ line: row.line as number, date: String(row.date), amount: row.amount, merchant: row.merchant, kind: row.kind as EntryKind,
      currency: row.currency as string | null, category: row.category as string | null, unsure: row.unsure === true });
  }
  return rows;
}

/** Changes the page makes that a single record write can't: undoable, repeatable or over many entries. */
export const POST = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id } = await context.params;
  const body = await request.json().catch(() => null) as unknown;
  if (id !== EXPENSE_BOOK || !isObject(body)) return NextResponse.json({ error: "invalid" }, { status: 400 });
  try {
    const extension = await openForPage(request, user.id, id, { timeZone: cleanTimeZone(body.timeZone) });
    const run = async (): Promise<unknown> => {
      const text = (name: string, pattern: RegExp) => {
        const value = body[name];
        if (typeof value !== "string" || !pattern.test(value)) throw new ExtensionError("invalid", [name]);
        return value;
      };
      // A conversion covers every waiting entry, so its undo has to take as many as a book can hold.
      const list = (limit = RECORD_LIMIT) => { const found = ids(body.ids, limit); if (!found) throw new ExtensionError("invalid", ["ids"]); return found; };
      switch (body.action) {
        case "add":
          if (!isObject(body.data)) throw new ExtensionError("invalid", ["data"]);
          return { entry: await addEntry(extension, text("batch", KEY), body.data as RecordData) };
        case "delete": return deleteEntries(extension, list(DELETE_LIMIT));
        case "restore": return undoDelete(extension, text("undo", KEY));
        case "limit": {
          const { monthly } = body;
          if (monthly !== null && (typeof monthly !== "number" || !(monthly > 0))) throw new ExtensionError("invalid", ["monthly"]);
          await setLimit(extension, text("category", /^.{1,40}$/u), monthly);
          return { ok: true };
        }
        case "check": {
          const rows = statementRows(body.rows, STATEMENT_ROWS);
          if (!rows) throw new ExtensionError("invalid", ["rows"]);
          return { rows: await checkStatement(extension, rows) };
        }
        case "import": {
          const rows = statementRows(body.rows, SAVE_LIMIT);
          if (!rows?.length || typeof body.file !== "string" || Number.isNaN(Date.parse(String(body.at)))) throw new ExtensionError("invalid", ["rows"]);
          return saveStatement(extension, { import: text("import", KEY), file: body.file.slice(0, 120), at: new Date(String(body.at)).toISOString(), rows });
        }
        case "undo-import": return undoImport(extension, text("import", KEY));
        case "convert": return convertEntries(extension, text("from", CODE), Number(body.rate), body.ids === undefined ? undefined : list());
        case "undo-convert": return undoConversion(extension, list());
        case "currency":
          await changeHome(extension, text("to", CODE), body.mode === "convert" ? { mode: "convert", rate: Number(body.rate) } : { mode: "relabel" });
          return { ok: true };
        default: throw new ExtensionError("invalid", ["action"]);
      }
    };
    return NextResponse.json(await run(), noStore);
  } catch (error) {
    return extensionErrorResponse(error);
  }
});
