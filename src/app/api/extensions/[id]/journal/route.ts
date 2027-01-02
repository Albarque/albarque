import { NextResponse, type NextRequest } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { extensionErrorResponse, noStore } from "@/lib/server/extensions/api";
import { journalMonth, journalPage } from "@/lib/server/extensions/journal";
import { openForPage } from "@/lib/server/extensions/lock";
import { cleanTimeZone } from "@/lib/extensions/records";
import { searchTerms } from "@/lib/extensions/journal-search";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
const invalid = () => NextResponse.json({ error: "invalid" }, { status: 400 });
const isDate = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 50_000;
const MAX_QUERY = 200;
/** The days of one month: ?month=2026-12. */
export const GET = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id } = await context.params;
  const month = request.nextUrl.searchParams.get("month");
  if (!month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return invalid();
  try {
    return NextResponse.json(await journalMonth(await openForPage(request, user.id, id), month), noStore);
  } catch (error) {
    return extensionErrorResponse(error);
  }
});
/**
 * Entries in full, newest first, a page at a time. It changes nothing: it is a
 * POST so that what someone searches their diary for stays out of addresses and logs.
 */
export const POST = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id } = await context.params;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return invalid();
  const { from, to, skip, limit, query, mark, photos } = body;
  if ((from !== undefined && !isDate(from)) || (to !== undefined && !isDate(to)) || (skip !== undefined && !isCount(skip)) || (limit !== undefined && !isCount(limit))
    || (query !== undefined && (typeof query !== "string" || query.length > MAX_QUERY)) || (mark !== undefined && typeof mark !== "string")) return invalid();
  try {
    const extension = await openForPage(request, user.id, id, { timeZone: cleanTimeZone(body.timeZone) });
    const page = await journalPage(extension, { from, to, skip, limit, mark, photos: photos === true, terms: query ? searchTerms(query) : undefined });
    return NextResponse.json(page, noStore);
  } catch (error) {
    return extensionErrorResponse(error);
  }
});
