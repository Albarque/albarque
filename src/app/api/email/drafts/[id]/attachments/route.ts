import { NextRequest, NextResponse } from "next/server";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { uploadEmailDraftAttachment } from "@/lib/server/email-drafts";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
export const POST = withRouteAuth(async (user, request: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "A file is required." }, { status: 400 });
  const attachment = await uploadEmailDraftAttachment({
    userId: user.id,
    draftId: id,
    filename: file.name,
    contentType: file.type,
    bytes: Buffer.from(await file.arrayBuffer())
  });
  return NextResponse.json({ attachment }, { status: 201 });
}, { mappers: [emailApiErrorResponse] });
