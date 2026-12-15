import { NextResponse } from "next/server";
import { listInboxCategorySettings } from "@/lib/server/email-triage-label-store";
import { emptyEmailLabelCounts, getEmailLabelCounts } from "@/lib/server/email-category-counts";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user) => {
  const labels = await listInboxCategorySettings(user.id);
  const visibleLabels = labels.filter((label) => !label.isHidden);
  const counts = await getEmailLabelCounts(user.id, visibleLabels);
  return NextResponse.json({
    labels: visibleLabels.map((label) => ({
      ...label,
      counts: counts.get(label.id) ?? emptyEmailLabelCounts()
    }))
  });
}, { mappers: [emailApiErrorResponse] });
