import { NextRequest, NextResponse } from "next/server";
import { createLocalFetch, isLocalDatabaseEnabled, LOCAL_SUPABASE_URL } from "@/lib/server/local-db/client";
import { requireAuthenticatedUser } from "@/lib/server/supabase-server";
export const runtime = "nodejs";
/**
 * Serves signed links to local files, such as an attachment opened in the
 * app. The link's token is the permission: it names one file and expires.
 * The window's user must also be signed in, as for every other route.
 */
// Auth: checks the caller with requireAuthenticatedUser.
// nosemgrep: albarque-api-route-without-route-auth
export async function GET(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  if (!isLocalDatabaseEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    await requireAuthenticatedUser();
  } catch {
    return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  }
  const { path } = await context.params;
  const target = new URL(`${LOCAL_SUPABASE_URL}/storage/v1/object/sign/${path.map(encodeURIComponent).join("/")}`);
  target.search = request.nextUrl.search;
  const response = await createLocalFetch()(target.toString(), { signal: request.signal });
  if (!response.ok) return NextResponse.json({ error: "This file link is invalid or has expired." }, { status: response.status === 404 ? 404 : 403 });
  return response;
}
