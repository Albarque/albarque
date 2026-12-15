import { NextResponse, type NextRequest } from "next/server";
import { EXPENSE_BOOK } from "@/lib/extensions/bills";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { extensionErrorResponse, noStore } from "@/lib/server/extensions/api";
import { billOverview, setBillPreference } from "@/lib/server/extensions/bills";
import { openForPage } from "@/lib/server/extensions/lock";
export const runtime = "nodejs";
export const POST = withRouteAuth(async (user, request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  if (id !== EXPENSE_BOOK) return NextResponse.json({ error: "invalid" }, { status: 400 });
  const body = await request.json().catch(() => null);
  try {
    const ext = await openForPage(request, user.id, id);
    if (body?.action === "find") {
      await billOverview(ext, true);
    } else if (body?.action === "preference" && ["mail", "online", "desktop"].includes(body.key) && typeof body.enabled === "boolean") {
      await setBillPreference(ext, body.key, body.enabled);
    } else {
      return NextResponse.json({ error: "invalid" }, { status: 400 });
    }
    return NextResponse.json({ ok: true }, noStore);
  } catch (error) {
    return extensionErrorResponse(error);
  }
});
