import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { loadMailAccount, mailAccountError } from "@/lib/server/mail-accounts";
import { syncMailAccount } from "@/lib/server/mail-sync";
export const runtime = "nodejs";
export const maxDuration = 60;
export const POST = withRouteAuth(
  async (
    user,
    _request,
    context: { params: Promise<{ accountId: string }> },
  ) => {
    const id = (await context.params).accountId;
    await loadMailAccount(user.id, id);
    return NextResponse.json(await syncMailAccount(user.id, id));
  },
  {
    mappers: [mailAccountError],
    fallback: { message: "Email synchronization failed. Retry later." },
  },
);
