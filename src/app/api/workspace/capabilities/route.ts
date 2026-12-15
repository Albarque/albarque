import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { getAiCapabilities } from "@/lib/server/ai-capabilities";
import { LLM_WORKFLOWS, type LlmWorkflow } from "@/lib/llm-admin";
/** AI readiness for the signed-in person, for one workflow when the page names it. */
export const GET = withRouteAuth(async (user, request) => {
  const asked = request.nextUrl.searchParams.get("workflow");
  const workflow = LLM_WORKFLOWS.includes(asked as LlmWorkflow) ? asked as LlmWorkflow : undefined;
  const { plan, ...ai } = workflow ? await getAiCapabilities(user.id, undefined, workflow) : await getAiCapabilities(user.id);
  return NextResponse.json({ ai, plan }, { headers: { "Cache-Control": "private, no-store" } });
});
