import { NextResponse, type NextRequest } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { openForPage } from "@/lib/server/extensions/lock";
import { extensionErrorResponse } from "@/lib/server/extensions/api";
import type { RecordData } from "@/lib/extensions/records";
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string; recordId: string }> };
/**
 * Change one record from the composer: only the fields sent, checked like a new record. `was` holds the
 * photos and words the change was made from, so that what another window did to them meanwhile is kept.
 */
export const PATCH = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id, recordId } = await context.params;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (typeof body?.collection !== "string" || !body.data || typeof body.data !== "object") return NextResponse.json({ error: "invalid" }, { status: 400 });
  try {
    const extension = await openForPage(request, user.id, id);
    const record = await extension.records.update(body.collection, recordId, body.data, body.was && typeof body.was === "object" ? { was: body.was as RecordData } : {});
    return NextResponse.json({ record });
  } catch (error) {
    return extensionErrorResponse(error);
  }
});
/**
 * Delete one record, from a list in the extension's views. A journal entry's
 * chips go with it, when the record is removed.
 */
export const DELETE = withRouteAuth(async (user, request: NextRequest, context: Context) => {
  const { id, recordId } = await context.params;
  const collection = request.nextUrl.searchParams.get("collection");
  if (!collection) return NextResponse.json({ error: "invalid" }, { status: 400 });
  try {
    const extension = await openForPage(request, user.id, id, { allowDisabled: true });
    extension.records.collection(collection);
    await extension.records.remove(collection, recordId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return extensionErrorResponse(error);
  }
});
