import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { reviewCalendarScheme, validateCalendarScheme, type CalendarSchemeEvent } from "@/lib/calendar-scheme";
import { loadCalendarScheme } from "@/lib/server/calendar-scheme-store";
import { DEFAULT_GOOGLE_EVENT_COLORS, validGoogleColor, type GoogleCalendarColorOption } from "@/lib/google-calendar-colors";
const response = (value: unknown, status = 200) => NextResponse.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
const isVersion = (value: unknown) => value === null || typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export const GET = withRouteAuth(async (user) => response(await loadCalendarScheme(user.id)));
export const POST = withRouteAuth(async (user, request) => {
  let body;
  try {
    const text = await request.text();
    if (text.length > 262144) return response({ error: "The scheme review request is too large." }, 413);
    body = JSON.parse(text);
  } catch { return response({ error: "Invalid JSON." }, 400); }
  if (!body || typeof body !== "object" || !["review", "confirm"].includes(body.action)) return response({ error: "Invalid scheme action." }, 400);
  let scheme, events: CalendarSchemeEvent[] = [], palette: GoogleCalendarColorOption[] = DEFAULT_GOOGLE_EVENT_COLORS;
  try {
    scheme = validateCalendarScheme(body.scheme);
    if (body.events !== undefined) {
      if (!Array.isArray(body.events) || body.events.length > 201) throw new Error("Review at most 200 events plus a truncation marker.");
      events = body.events.map((event: unknown) => {
        if (!event || typeof event !== "object") throw new Error("Invalid preview event.");
        const item = event as Record<string, unknown>;
        if (typeof item.id !== "string" || item.id.length > 200 || typeof item.title !== "string" || item.title.length > 500) throw new Error("Invalid preview event.");
        if (item.sourceColor !== undefined && (typeof item.sourceColor !== "string" || !validGoogleColor(item.sourceColor))) throw new Error("Invalid source color.");
        if (item.explicitColorId !== undefined && !DEFAULT_GOOGLE_EVENT_COLORS.some((color) => color.id === item.explicitColorId)) throw new Error("Invalid manual color.");
        return { id: item.id, title: item.title, sourceColor: item.sourceColor as string | undefined, explicitColorId: item.explicitColorId as string | undefined };
      });
    }
    if (body.palette !== undefined) {
      if (!Array.isArray(body.palette) || body.palette.length > 24) throw new Error("Invalid color palette.");
      palette = body.palette.map((item: GoogleCalendarColorOption) => {
        const original = DEFAULT_GOOGLE_EVENT_COLORS.find((color) => color.id === item?.id);
        if (!original || typeof item.background !== "string" || !validGoogleColor(item.background)) throw new Error("Invalid color palette.");
        return { ...original, background: item.background };
      });
    }
  } catch (error) { return response({ error: error instanceof Error ? error.message : "Invalid scheme." }, 400); }
  const previous = await loadCalendarScheme(user.id);
  if (!isVersion(body.expectedVersion) || !isVersion(body.expectedLegacyVersion)) return response({ error: "Reload the saved scheme before review." }, 400);
  if (previous.version !== body.expectedVersion || previous.legacyVersion !== body.expectedLegacyVersion) return response({ error: "The scheme changed in another session. Reload it while retaining your draft, then review again." }, 409);
  let review;
  try { review = reviewCalendarScheme(scheme, previous.scheme, events, body.resolutions ?? {}, palette, typeof body.locale === "string" ? body.locale : undefined); }
  catch (error) { return response({ error: error instanceof Error ? error.message : "Invalid review." }, 400); }
  if (body.action === "review") {
    if (Number.isInteger(body.totalEvents) && body.totalEvents >= events.length && body.totalEvents <= 100000) { review.totalEvents = body.totalEvents; review.truncated = body.totalEvents > 200; }
    return response(review);
  }
  if (body.confirmed !== true) return response({ error: "Review and explicitly confirm the final scheme." }, 400);
  if (JSON.stringify(review.scheme) !== JSON.stringify(body.scheme)) return response({ error: "The final scheme changed during validation. Review it again before saving." }, 409);
  const { data, error } = await createSupabaseAdmin().rpc("om_confirm_calendar_scheme_v2", {
    p_user_id: user.id, p_scheme: review.scheme, p_expected_version: body.expectedVersion, p_expected_legacy_version: body.expectedLegacyVersion
  });
  if (error?.message.includes("calendar_scheme_conflict")) return response({ error: "The scheme changed in another session. Reload it while retaining your draft, then review again." }, 409);
  if (error) throw new Error(error.message);
  const saved = (data as unknown as Array<{ scheme_json: unknown; version: string }>)?.[0];
  if (!saved) throw new Error("No saved color scheme returned.");
  return response({ scheme: validateCalendarScheme(saved.scheme_json), version: saved.version, legacyVersion: null, source: "saved" });
});
