import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { mailAccountError } from "@/lib/server/mail-accounts";
import { listMailFolders } from "@/lib/server/mail-folders";
export const runtime = "nodejs";
/** The provider's own folders and Gmail labels, for browsing and Move to. */
export const GET = withRouteAuth(async (user) => NextResponse.json({ folders: await listMailFolders(user.id) }), {
  mappers: [mailAccountError],
  fallback: { message: "Folders are unavailable. Try again." },
});
