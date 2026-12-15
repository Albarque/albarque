const blockElementPattern =
  /<\/?(address|article|aside|blockquote|br|dd|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|tbody|td|tfoot|th|thead|tr|ul)/gi;
const entityMap: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: " ",
  quot: "\""
};
export function normalizeFullEmailBody(input: { textBody?: string | null; htmlBody?: string | null }) {
  const text = input.textBody?.trim();
  if (text) {
    return normalizePlainText(stripPlainTextEmailChrome(text));
  }

  const html = input.htmlBody?.trim();
  if (!html) {
    return "";
  }

  return htmlToPlainText(html);
}
// Search for each delimiter separately. If either end is missing, stop
// rather than retrying the same suffix from every possible opening position.
function stripDelimited(value: string, open: RegExp, close: RegExp, replacement: string, section = false) {
  open.lastIndex = 0;
  const parts: string[] = [];
  let cursor = 0;
  for (let start = open.exec(value); start; start = open.exec(value)) {
    const contentStart = section ? value.indexOf(">", open.lastIndex) + 1 : open.lastIndex;
    if (contentStart === 0) break;
    close.lastIndex = contentStart;
    if (!close.exec(value)) break;
    parts.push(value.slice(cursor, start.index), replacement);
    cursor = open.lastIndex = close.lastIndex;
  }
  if (cursor === 0) return value;
  parts.push(value.slice(cursor));
  return parts.join("");
}
// Prefix patterns stop before the attributes; searching for the next ">" once
// keeps even a long unterminated tag linear.
export function stripHtmlTags(html: string, prefix: RegExp, replacement: string) {
  return stripDelimited(html, prefix, />/g, replacement);
}
/** Remove complete elements and their contents from HTML. Tag names are fixed by callers. */
export function stripHtmlSections(html: string, names: readonly string[], replacement: string) {
  for (const name of names) {
    const suffix = name === "script" || name === "style" ? "\\b[^<>]*>" : "\\s*>";
    html = stripDelimited(html, new RegExp(`<${name}\\b`, "gi"), new RegExp(`</${name}${suffix}`, "gi"), replacement, true);
  }
  return html;
}
function findCommentEnd(html: string, contentStart: number): [number, number] | null {
  if (html.startsWith(">", contentStart)) return [contentStart, 1];
  if (html.startsWith("->", contentStart)) return [contentStart, 2];
  const endNormal = html.indexOf("-->", contentStart);
  const endBang = html.indexOf("--!>", contentStart);
  if (endNormal === -1 && endBang === -1) return null;
  if (endNormal !== -1 && (endBang === -1 || endNormal < endBang)) return [endNormal, 3];
  return [endBang, 4];
}
// Strip HTML comments with linear indexOf scans (supports -->, --!>, and abrupt <!--> / <!--->).
function stripHtmlComments(html: string) {
  const parts: string[] = [];
  let cursor = 0;
  for (let start = html.indexOf("<!--", cursor); start !== -1; start = html.indexOf("<!--", cursor)) {
    const end = findCommentEnd(html, start + 4);
    if (!end) break;
    parts.push(html.slice(cursor, start));
    cursor = end[0] + end[1];
  }
  if (cursor === 0) return html;
  parts.push(html.slice(cursor));
  return parts.join("");
}
function htmlToPlainText(html: string) {
  const withoutComments = stripHtmlComments(html);
  const withoutDoctype = stripHtmlTags(withoutComments, /<!doctype/gi, "");
  const body = stripHtmlSections(withoutDoctype, ["head", "title", "script", "style", "noscript"], "");
  const withoutMetadata = stripHtmlTags(body, /<(meta|link)\b/gi, "");
  const withBreaks = stripHtmlTags(withoutMetadata, blockElementPattern, "\n");
  return normalizePlainText(decodeHtmlEntities(stripHtmlTags(withBreaks, /<[^>]/g, " ")));
}
function normalizePlainText(text: string) {
  return decodeHtmlEntities(text)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
function stripPlainTextEmailChrome(text: string) {
  const withoutDoctype = stripHtmlTags(text, /<!doctype\s+html/gi, " ");
  const body = stripHtmlSections(withoutDoctype, ["head", "script", "style", "noscript"], " ");
  return stripHtmlTags(body, /<\/?(html|body|table|tbody|tr|td|div|span|p|br|ul|ol|li)\b/gi, "\n");
}
function decodeHtmlEntities(value: string) {
  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
    const normalized = entity.toLowerCase();
    if (normalized.startsWith("#x")) {
      const codePoint = Number.parseInt(normalized.slice(2), 16);
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match;
    }
    if (normalized.startsWith("#")) {
      const codePoint = Number.parseInt(normalized.slice(1), 10);
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match;
    }
    return entityMap[normalized] ?? match;
  });
}
