import { after, NextResponse } from "next/server";
import { getWorkOverview } from "@/lib/server/workspace-domain-store";
import { processCalendarDeleteOutbox, reconcileLinkedGoogleTasks } from "@/lib/server/task-integrations";
import { claimUserTaskReconcile } from "@/lib/server/task-reconcile-throttle";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user) => {
  const overview = await getWorkOverview(user.id);
  // Activity-triggered reconcile: picking up Google-side task changes happens
  // when the user actually looks at Work, throttled per user. Runs after the
  // response so a slow or failing reconcile never delays the page load.
  after(async () => {
    try {
      if (!(await claimUserTaskReconcile(user.id))) return;
      await reconcileLinkedGoogleTasks(25, user.id);
      await processCalendarDeleteOutbox(25, user.id);
    } catch (error) {
      console.error("[work] task reconcile after() failed", error);
    }
  });
  return NextResponse.json({ overview });
});
