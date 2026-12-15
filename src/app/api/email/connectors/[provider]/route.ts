import { NextResponse } from "next/server";
import type { EmailProvider } from "@/lib/types";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { deleteEmailConnector } from "@/lib/server/email-connectors";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const DELETE = withRouteAuth(async (user, _request: Request, { params }: { params: Promise<{ provider: string }> }) => {
  const { provider } = await params;

  if (!isEmailProvider(provider)) {
    return NextResponse.json({ error: "Unsupported email provider." }, { status: 400 });
  }

  await deleteEmailConnector(user.id, provider);
  return NextResponse.json({ ok: true });
}, { mappers: [emailApiErrorResponse] });
function isEmailProvider(value: string): value is EmailProvider {
  return value === "gmail" || value === "outlook";
}
