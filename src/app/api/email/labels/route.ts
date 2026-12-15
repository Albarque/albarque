import { NextResponse, type NextRequest } from "next/server";
import { createEmailLabel } from "@/lib/server/email-triage-label-policy";
import { listEmailLabels, listInboxCategorySettings } from "@/lib/server/email-triage-label-store";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import type { EmailLabelStatus } from "@/lib/types";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
const statuses = new Set<EmailLabelStatus>(["proposed", "active", "archived"]);
export const GET = withRouteAuth(async (user, request) => {
  const startedAt = performance.now();
  const status = request.nextUrl.searchParams.get("status");
  return NextResponse.json({
    labels: request.nextUrl.searchParams.get("view") === "inbox-settings"
      ? await listInboxCategorySettings(user.id)
      : await listEmailLabels(user.id, {
          status: status && statuses.has(status as EmailLabelStatus) ? status as EmailLabelStatus : undefined
        })
  }, { headers: {
    "Cache-Control": "private, max-age=30, stale-while-revalidate=60",
    Vary: "Cookie",
    "Server-Timing": "category-labels;dur=" + Math.round((performance.now() - startedAt) * 10) / 10
  } });
}, { mappers: [emailApiErrorResponse] });
export const POST = withRouteAuth(async (user, request: NextRequest) => {
  const payload = (await request.json()) as {
    name?: string;
    description?: string;
    routingInstructions?: string;
    status?: unknown;
    applicationMode?: unknown;
  };
  if (!payload.name?.trim()) {
    return NextResponse.json({ error: "Label name is required." }, { status: 400 });
  }
  if (payload.applicationMode !== undefined && payload.applicationMode !== "auto" && payload.applicationMode !== "manual") {
    return NextResponse.json({ error: "Unsupported category application mode." }, { status: 400 });
  }
  const manual = payload.applicationMode === "manual";
  const definition = payload.routingInstructions?.trim() || payload.description?.trim() || "";
  if (!manual && !definition) return NextResponse.json({ error: "Category definition is required." }, { status: 400 });
  if (payload.status !== undefined && payload.status !== "proposed" && payload.status !== "active") {
    return NextResponse.json({ error: "Unsupported category status." }, { status: 400 });
  }
  return NextResponse.json({
    label: await createEmailLabel(user.id, {
      name: payload.name,
      description: definition,
      routingInstructions: definition,
      counterexamples: "",
      applicationMode: manual ? "manual" : "auto",
      defaultPriority: null,
      isPinned: false,
      isHidden: false,
      status: !manual && payload.status === "proposed" ? "proposed" : "active"
    })
  }, { status: 201 });
}, { mappers: [emailApiErrorResponse] });
