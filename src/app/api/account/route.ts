import { NextRequest, NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { deleteUserAccount } from "@/lib/server/account-erasure";
export const runtime = "nodejs";
function isExactAccountDeleteConfirmation(payload: unknown): payload is { confirm: "DELETE ACCOUNT" } {
  return (
    payload !== null &&
    typeof payload === "object" &&
    !Array.isArray(payload) &&
    "confirm" in payload &&
    payload.confirm === "DELETE ACCOUNT" &&
    Object.keys(payload).length === 1
  );
}
export const DELETE = withRouteAuth(async (user, request: NextRequest) => {
  const payload = (await request.json().catch(() => ({}))) as unknown;
  if (!isExactAccountDeleteConfirmation(payload)) {
    return NextResponse.json(
      { error: "Type DELETE ACCOUNT to permanently delete this account." },
      { status: 400 },
    );
  }

  await deleteUserAccount(user.id);
  return NextResponse.json({ ok: true });
});
