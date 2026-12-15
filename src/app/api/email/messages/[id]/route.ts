import { NextRequest, NextResponse } from "next/server";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { getInboxMessageBody, getInboxMessageDetail } from "@/lib/server/email-inbox-projection";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { remoteImagePolicyFromQuery } from "@/lib/server/email-remote-images";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user, _request: NextRequest, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  const allowRemoteImages = remoteImagePolicyFromQuery(_request.nextUrl.searchParams.get("images"));
  if (_request.nextUrl.searchParams.get("view") === "body") {
    return NextResponse.json(
      { message: await getInboxMessageBody(user.id, id, { allowRemoteImages }) },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  const offset = Number(_request.nextUrl.searchParams.get("thread_offset") ?? "0");
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000) return NextResponse.json({error:"Invalid conversation position"},{status:400});
  return NextResponse.json(
    { message: await getInboxMessageDetail(user.id, id, { allowRemoteImages, ...(offset ? {threadOffset:offset} : {}) }) },
    { headers: { "Cache-Control": "no-store" } }
  );
}, { mappers: [emailApiErrorResponse] });
