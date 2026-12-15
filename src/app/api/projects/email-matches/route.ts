import { isAppLocale } from "@/lib/preferences";
import { NextResponse } from "next/server";
import { ProjectInputError, projectUuid, searchProjectEmail } from "@/lib/server/project-correspondence";
import { withRouteAuth } from "@/lib/server/route-envelope";

export const runtime = "nodejs";
export const maxDuration = 60;

export const POST = withRouteAuth(async (user, request) => {
  const input = await request.json().catch(() => null);
  const since = input?.since || null;
  if (!input || typeof input.query !== "string" || input.query.length > 1600 ||
    !Array.isArray(input.seeds) || input.seeds.length > 20 || input.seeds.some((id: unknown) => typeof id !== "string" || !projectUuid.test(id)) ||
    (input.projectId !== undefined && (typeof input.projectId !== "string" || !projectUuid.test(input.projectId))) ||
    (input.locale !== undefined && !isAppLocale(input.locale)) ||
    (input.terms !== undefined && (!Array.isArray(input.terms) || input.terms.length > 6 ||
      input.terms.some((term: unknown) => typeof term !== "string" || term.length < 2 || term.length > 100 || !input.query.toLowerCase().includes(term.toLowerCase())))) ||
    !Number.isInteger(input.offset) || input.offset < 0 || input.offset > 2_147_483_647 ||
    (since !== null && (typeof since !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(since) || !Number.isFinite(Date.parse(since))))) {
    return NextResponse.json({ error: "Check the search description, examples, and start date." }, { status: 400 });
  }
  return NextResponse.json(await searchProjectEmail(user.id, { query: input.query, seeds: input.seeds, since, offset: input.offset, projectId: input.projectId, terms: input.terms, locale: input.locale, signal: request.signal }));
}, {
  mappers: [error => error instanceof ProjectInputError ? { status: error.status, body: { error: error.message } } : undefined],
  fallback: { message: "Project email search is unavailable. Try again." }
});
