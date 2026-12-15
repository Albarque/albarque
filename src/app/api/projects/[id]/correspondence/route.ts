import { isAppLocale } from "@/lib/preferences";
import { after, NextResponse } from "next/server";
import { foldLinkedConversationReplies, getProjectCorrespondence, linkedReplyFoldState, ProjectInputError, projectUuid, saveCorrespondenceProject } from "@/lib/server/project-correspondence";
import { projectReplyRefreshQueued } from "@/lib/server/project-reply-refresh";
import { refreshProjectOverview } from "@/lib/server/project-workspace";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { PROJECT_EMAIL_LIMIT } from "@/lib/project-correspondence";
export const maxDuration = 300;
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user, request, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  if (!projectUuid.test(id)) return NextResponse.json({ error: "Project unavailable." }, { status: 404 });
  const requested = new URL(request.url).searchParams.get("locale");
  const locale = isAppLocale(requested) ? requested : undefined;
  // New replies show at once with their excerpt; their summaries are written after this response.
  const summaries: Promise<void>[] = [];
  const correspondence = await getProjectCorrespondence(user.id, id, true, {
    summarizeLive: true, locale, includeAiPaused: true, deferSummaries: work => { summaries.push(work); }
  });
  for (const work of summaries) after(work);
  // New replies in linked conversations become part of the saved project after this response, so their
  // summaries stay stable and the milestones and status reflect them. The arrival normally queued a durable
  // refresh that the project-replies drain runs within seconds; this request folds only when none is queued.
  let fold = locale ? linkedReplyFoldState(user.id, id, correspondence) : null;
  if (fold !== "running" && correspondence?.emails.some(email => email.fromLinkedConversation && !email.aiPaused) &&
      await projectReplyRefreshQueued(user.id, id)) fold = "running";
  if (fold === "due") after(async () => {
    const result = await foldLinkedConversationReplies(user.id, id, locale!).catch(() => null);
    if (result === "saved_with_overview") await refreshProjectOverview(user.id, id, locale!);
  });
  const updating = Boolean(fold || summaries.length);
  return NextResponse.json({ correspondence: correspondence && updating ? { ...correspondence, updating: true } : correspondence });
}, { fallback: { message: "Project correspondence is unavailable. Try again." } });
export const PATCH = withRouteAuth(async (user, request, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  const input = await request.json().catch(() => null);
  if (!projectUuid.test(id) || !input || typeof input.expectedUpdatedAt !== "string" ||
      !Number.isFinite(Date.parse(input.expectedUpdatedAt)) ||
      !Array.isArray(input.ids) || !input.ids.length || input.ids.length > PROJECT_EMAIL_LIMIT ||
      input.ids.some((value: unknown) => typeof value !== "string" || !projectUuid.test(value)) ||
      !isAppLocale(input.locale)) {
    return NextResponse.json({ error: "Select at least one reviewed email." }, { status: 400 });
  }
  return NextResponse.json(await saveCorrespondenceProject(user.id, {
    id, ids: input.ids, locale: input.locale, expectedUpdatedAt: input.expectedUpdatedAt, signal: request.signal
  }));
}, {
  mappers: [error => error instanceof ProjectInputError ? { status: error.status, body: { error: error.message } } : undefined],
  fallback: { message: "Project could not be updated. Try again." }
});
