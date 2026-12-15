import { NextRequest, NextResponse } from "next/server";
import { emailApiErrorResponse } from "@/lib/server/email-api-error";
import { getEmailAttachmentDownloadUrl } from "@/lib/server/email-inbox-projection";
import { browserUrlForSignedFile, fetchSignedFile } from "@/lib/server/local-db/client";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { isInlineViewableType } from "@/lib/email-inline-types";
export const runtime = "nodejs";
export const GET = withRouteAuth(async (user, request: NextRequest,
  context: { params: Promise<{ id: string; attachmentId: string }> }) => {
  const { id, attachmentId } = await context.params;
  const askedInline = request.nextUrl.searchParams.get("disposition") === "inline";
  const download = await getEmailAttachmentDownloadUrl(user.id, id, attachmentId, { inline: askedInline });
  // Only images and PDF open inline; anything else from a sender (HTML, SVG) is downloaded so it
  // can never run as the app.
  if (askedInline && isInlineViewableType(download.contentType))
    return NextResponse.redirect(new URL(browserUrlForSignedFile(download.url), request.url));

  // Storage's download header can corrupt Unicode names. Stream the owned file
  // through this route so the browser receives an explicit RFC 5987 filename.
  const upstream = await fetchSignedFile(download.url, { cache: "no-store", signal: request.signal });
  if (!upstream.ok || !upstream.body) {
    await upstream.body?.cancel();
    return NextResponse.json({ error: "Attachment content is unavailable. Please try again." }, { status: 502 });
  }
  const filename = download.filename.replace(/[\x00-\x1f\x7f/\\]/g, "_") || "attachment";
  const fallback = filename.replace(/[^\x20-\x7e]|[";]/g, "_");
  const encoded = encodeURIComponent(filename).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  return new NextResponse(upstream.body, {
    headers: {
      ...(upstream.headers.get("Content-Length") && !upstream.headers.get("Content-Encoding") ? { "Content-Length": upstream.headers.get("Content-Length")! } : {}),
      "Content-Type": download.contentType,
      "Content-Disposition": `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox; default-src 'none'"
    }
  });
}, { mappers: [emailApiErrorResponse] });
