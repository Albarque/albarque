import { readPublicHttps } from "@/lib/server/public-https";
import { withRouteAuth } from "@/lib/server/route-envelope";
export const runtime = "nodejs";
const rasterImages = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"]);
export const GET = withRouteAuth(async (_user, request) => {
  const url = request.nextUrl.searchParams.get("url");
  if (!url || url.length > 8192) return new Response(null, { status: 400 });

  try {
    const image = await readPublicHttps(url, { maxBytes: 5 * 1024 * 1024, accept: "image/*" });
    const type = image.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
    if (!image.ok || !rasterImages.has(type)) return new Response(null, { status: 415 });

    return new Response(image.body, {
      headers: {
        "Content-Type": type,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch {
    return new Response(null, { status: 502 });
  }
});
