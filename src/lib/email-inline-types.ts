/**
 * Attachment types the app shows inline from its own origin: raster images, and PDF in the
 * browser's own viewer. Anything else (HTML, SVG, scripts) could run as the app if opened
 * inline, so it is only ever downloaded.
 */
const INLINE_IMAGE_TYPES = new Set(["image/avif", "image/gif", "image/jpeg", "image/png", "image/webp", "image/bmp"]);
function mediaType(contentType: string | null | undefined) {
  return (contentType ?? "").toLowerCase().split(";", 1)[0]?.trim() ?? "";
}
export function isInlineImageType(contentType: string | null | undefined) {
  return INLINE_IMAGE_TYPES.has(mediaType(contentType));
}
export function isInlineViewableType(contentType: string | null | undefined) {
  return isInlineImageType(contentType) || mediaType(contentType) === "application/pdf";
}
