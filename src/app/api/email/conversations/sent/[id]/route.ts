import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { buildEmailTriageFromRow } from "@/lib/server/manual-email-triage-classification";
import type { EmailMessageTriageRow } from "@/lib/server/email-triage-types";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user, _request, context: { params: Promise<{ id: string }> }) => {
 const { id } = await context.params;
 const result = await createSupabaseAdmin().rpc("om_sent_conversation_head", { p_user: user.id, p_draft: id });
 if (result.error) return NextResponse.json({ error: "Conversation status is updating." }, { status: 503 });
 const row = Array.isArray(result.data) ? result.data[0] as EmailMessageTriageRow | undefined : undefined;
 return NextResponse.json({ triage: row?.triage_reason ? buildEmailTriageFromRow(row, []) : null }, { headers: { "Cache-Control": "private, no-store" } });
});
