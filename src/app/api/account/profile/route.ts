import { NextResponse } from "next/server";
import { getUserDisplayName, updateUserDisplayName } from "@/lib/server/workspace-store";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
const MAX_DISPLAY_NAME_LENGTH = 100;
function validatedDisplayName(value: unknown) {
  if (typeof value !== "string") {
    throw new Error("Display name is required.");
  }

  const displayName = value.trim();
  if (!displayName) {
    throw new Error("Display name is required.");
  }
  if (displayName.length > MAX_DISPLAY_NAME_LENGTH) {
    throw new Error(`Display name must be ${MAX_DISPLAY_NAME_LENGTH} characters or fewer.`);
  }
  return displayName;
}
export const GET = withRouteAuth(async (user) => {
  return NextResponse.json({ displayName: await getUserDisplayName(user.id) });
});
export const PATCH = withRouteAuth(async (user, request) => {
  const payload = await request.json().catch(() => null) as { displayName?: unknown } | null;
  const displayName = validatedDisplayName(payload?.displayName);
  return NextResponse.json({ displayName: await updateUserDisplayName(user.id, displayName) });
}, {
  bearer: true,
  mappers: [
    (error) => error instanceof Error && /Display name/.test(error.message)
      ? { status: 400, body: { error: error.message } }
      : undefined
  ]
});
