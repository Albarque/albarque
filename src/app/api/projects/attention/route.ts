import { NextResponse } from "next/server";
import { listTodayProjects } from "@/lib/server/workspace-domain-store";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user) => {
  return NextResponse.json({ projects: await listTodayProjects(user.id) });
}, { fallback: { message: "Project attention is unavailable. Try again." } });
