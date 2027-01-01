import { NextResponse, type NextRequest } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { noStore } from "@/lib/server/extensions/api";
import { openForPage } from "@/lib/server/extensions/lock";
import { extensionErrorResponse } from "@/lib/server/extensions/api";
import { checkRecord, cleanTimeZone, type RecordData } from "@/lib/extensions/records";
import { companionSettings } from "@/lib/extensions/companion";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Records of one collection between two dates (a day the journal opens), newest first. */
export const GET = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id } = await context.params;
  const params = request.nextUrl.searchParams;
  const collection = params.get("collection"), from = params.get("from"), to = params.get("to");
  if (!collection || !from || !to || !DATE.test(from) || !DATE.test(to) || from > to) return NextResponse.json({ error: "invalid" }, { status: 400 });
  try {
    const extension = await openForPage(request, user.id, id);
    if (!extension.records.collection(collection).dateField) return NextResponse.json({ error: "invalid" }, { status: 400 });
    const records = await extension.records.list(collection, { from, to, limit: 200 });
    return NextResponse.json({ records }, noStore);
  } catch (error) {
    return extensionErrorResponse(error);
  }
});
const BATCH = /^[A-Za-z0-9-]{8,64}$/;
const BATCH_LIMIT = 40;
/**
 * Add a record from one of the extension's forms (a single-record collection is replaced).
 * A `key` names the new record, so a page that never heard back can send it again without making two.
 * With `was`, what it was made from, photos and words added to that record meanwhile are kept.
 * With `items` and a `batch` id, adds several records together (the foods of a meal): every item is
 * checked before any is written, and each is keyed by the batch and its place, so retrying the same
 * batch after a failure writes only the items that are missing.
 */
export const POST = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id } = await context.params;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (typeof body?.collection === "string" && Array.isArray(body.items)) return addBatch(user.id, request, id, body);
  if (typeof body?.collection !== "string" || !body.data || typeof body.data !== "object" || (body.key !== undefined && (typeof body.key !== "string" || !BATCH.test(body.key)))) return NextResponse.json({ error: "invalid" }, { status: 400 });
  try {
    const extension = await openForPage(request, user.id, id, { timeZone: cleanTimeZone(body.timeZone) });
    const collection = extension.records.collection(body.collection);
    const defaults: RecordData | undefined = collection.dateField ? { [collection.dateField]: extension.today } : undefined;
    let data = body.data as RecordData;
    if (collection.id === "food_entries" && id === "org.albarque.nutrition" && data.meal_time)
      data = { ...data, meal_zone: extension.timeZone };
    const companion = extension.manifest.companion;
    if (companion?.collection === collection.id) {
      // The page writes only the user's own entries; a new one starts private when the user asked for that.
      const { [companion.fields.status]: _status, ...rest } = data;
      void _status;
      data = { ...rest, [companion.fields.author]: "you" };
      if (defaults) defaults[companion.fields.private] = companionSettings(extension.install.settings.companion).defaultPrivate;
    }
    const record = await extension.records.insert(collection.id, data, { source: { kind: "form" }, defaults, ...(body.key ? { key: `form:${collection.id}:${body.key as string}` } : {}), ...(body.was && typeof body.was === "object" ? { was: body.was as RecordData } : {}) });
    return NextResponse.json({ record }, { status: 201 });
  } catch (error) {
    return extensionErrorResponse(error);
  }
});
async function addBatch(userId: string, request: NextRequest, id: string, body: Record<string, unknown>) {
  const items = body.items as unknown[];
  if (typeof body.batch !== "string" || !BATCH.test(body.batch) || !items.length || items.length > BATCH_LIMIT) return NextResponse.json({ error: "invalid", nothingSaved: true }, { status: 400 });
  try {
    const extension = await openForPage(request, userId, id, { timeZone: cleanTimeZone(body.timeZone) });
    const collection = extension.records.collection(String(body.collection));
    if (collection.single || extension.manifest.companion?.collection === collection.id) return NextResponse.json({ error: "invalid", nothingSaved: true }, { status: 400 });
    const defaults: RecordData = collection.dateField ? { [collection.dateField]: extension.today } : {};
    const problems = items.flatMap((item, i) => {
      const checked = checkRecord(collection, item, { defaults });
      return checked.ok ? [] : checked.problems.map((p) => `${i + 1}: ${p}`);
    });
    if (problems.length) return NextResponse.json({ error: "invalid", problems, nothingSaved: true }, { status: 400 });
    const records = [];
    for (const [i, item] of items.entries()) {
      records.push(await extension.records.importOnce(collection.id, item as RecordData, { key: `form:${body.batch}:${i}`, source: { kind: "form" }, defaults }));
    }
    return NextResponse.json({ records }, { status: 201 });
  } catch (error) {
    return extensionErrorResponse(error);
  }
}
