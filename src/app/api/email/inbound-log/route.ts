import { NextResponse } from "next/server";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user) => {
  const supabase = createSupabaseAdmin();

  // Get the user's route
  const { data: route, error: routeError } = await supabase
    .from("email_routes")
    .select("route_key")
    .eq("user_id", user.id)
    .maybeSingle();

  if (routeError) {
    throw new Error(routeError.message);
  }

  if (!route) {
    return NextResponse.json({ messages: [], routeKey: null });
  }

  // Get recent messages for this route
  const { data: messages, error: messagesError } = await supabase
    .from("email_messages")
    .select("id, sender, subject, received_at, resend_email_id")
    .eq("user_id", user.id)
    .eq("route_key", route.route_key)
    .order("received_at", { ascending: false })
    .limit(10);

  if (messagesError) {
    throw new Error(messagesError.message);
  }

  return NextResponse.json({
    messages: messages ?? [],
    routeKey: route.route_key
  });
}, { fallback: { status: 500, message: (error) => error instanceof Error ? error.message : "Failed to fetch inbound emails" } });
