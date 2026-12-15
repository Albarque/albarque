import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { mailAccountError } from "@/lib/server/mail-accounts";
import { searchMailAccountMailbox } from "@/lib/server/mail-search";
export const runtime = "nodejs";
export const maxDuration = 60;
/** Search all of one connected mailbox, beyond the import window. Runs only when the user asks. */
export const POST = withRouteAuth(
  async (
    user,
    request: Request,
    context: { params: Promise<{ accountId: string }> },
  ) => {
    const id = (await context.params).accountId;
    const body = await request.json().catch(() => null) as { query?: unknown } | null;
    const query = typeof body?.query === "string" ? body.query : "";
    return NextResponse.json(await searchMailAccountMailbox(user.id, id, query));
  },
  {
    mappers: [mailAccountError],
    fallback: { message: "Mailbox search failed. Try again in a moment." },
  },
);
