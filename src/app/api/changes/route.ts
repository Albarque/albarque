import { NextRequest, NextResponse } from "next/server";
import { isLocalDatabaseEnabled } from "@/lib/server/local-db/client";
import { subscribeLocalChanges, type LocalChange } from "@/lib/server/local-db/changes";
import { requireAuthenticatedUser } from "@/lib/server/supabase-server";
import { CHANGE_TABLES } from "@/lib/change-tables";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const HEARTBEAT_MS = 25_000;
/**
 * Live row changes for the signed-in user as server-sent events (Phase 4g).
 * In the desktop app this replaces Supabase Realtime: the browser names the
 * tables it watches and receives one `change` event per committed row change.
 */
// Auth: checks the caller with requireAuthenticatedUser.
// nosemgrep: albarque-api-route-without-route-auth
export async function GET(request: NextRequest) {
  if (!isLocalDatabaseEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404 });
  let user;
  try {
    user = await requireAuthenticatedUser();
  } catch {
    return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  }
  const requested = (request.nextUrl.searchParams.get("tables") ?? "").split(",").filter(Boolean);
  const tables = new Set(requested.filter((table) => (CHANGE_TABLES as readonly string[]).includes(table)));
  if (!tables.size) return NextResponse.json({ error: "Name at least one watched table." }, { status: 400 });

  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (text: string) => {
        try { controller.enqueue(encoder.encode(text)); } catch { cleanup(); }
      };
      const onChange = (change: LocalChange) => {
        if (change.user_id !== user.id || !tables.has(change.table)) return;
        send(`event: change\ndata: ${JSON.stringify({ table: change.table, eventType: change.type, new: change.new ?? undefined, old: change.old ?? undefined })}\n\n`);
      };
      let unsubscribe: () => void;
      try {
        unsubscribe = await subscribeLocalChanges(onChange);
      } catch {
        controller.error(new Error("Live updates are unavailable."));
        return;
      }
      const heartbeat = setInterval(() => send(": keep-alive\n\n"), HEARTBEAT_MS);
      cleanup = () => {
        clearInterval(heartbeat);
        unsubscribe();
        request.signal.removeEventListener("abort", onAbort);
        try { controller.close(); } catch { /* already closed */ }
        cleanup = () => {};
      };
      const onAbort = () => cleanup();
      request.signal.addEventListener("abort", onAbort);
      // Tell the browser it is connected before any change arrives.
      send("retry: 3000\nevent: ready\ndata: {}\n\n");
    },
    cancel() {
      cleanup();
    }
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      "Connection": "keep-alive",
      "X-Accel-Buffering": "no"
    }
  });
}
