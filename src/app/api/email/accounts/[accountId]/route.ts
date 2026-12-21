import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { disconnectMailAccount, mailAccountError, requireMailAccounts, updateMailAccountSettings } from "@/lib/server/mail-accounts";
export const runtime = "nodejs";
type Context = { params: Promise<{ accountId: string }> };
export const DELETE = withRouteAuth(
  async (user, request, context: Context) => {
    requireMailAccounts();
    const purgeData = request.nextUrl.searchParams.get("purge") === "true";
    const revocation = await disconnectMailAccount(user.id, (await context.params).accountId, { purgeData });
    return NextResponse.json({ ok: true, purged: purgeData, ...revocation });
  },
  {
    mappers: [mailAccountError],
    fallback: { message: "Unable to disconnect email account." },
  },
);
export const PATCH = withRouteAuth(
  async (user, request, context: Context) => {
    requireMailAccounts();
    const id = (await context.params).accountId;
    return NextResponse.json(await updateMailAccountSettings(user.id, id, () => request.json()));
  },
  {
    mappers: [mailAccountError],
    fallback: { message: "Unable to update email account." },
  },
);
