export type EmailCardPreview = {
  preview: string;
  flags: string[];
  unicodeBoundaryAdjusted?: boolean;
};
const URL_PATTERN = /https?:\/\/[^\s<>"']+/gi;
// Limit synchronous preview and confirmation work independently of message storage.
export const EMAIL_BODY_SCAN_LIMIT = 64 * 1024;
function replaceDelimited(
  input: string,
  open: RegExp,
  close: RegExp,
  { finishTag = false, omitUnclosed = false, minContent = 0, replacement = " " } = {}
) {
  const parts: string[] = [];
  let copied = 0;
  // Each search resumes at the end of the last pair. If a closer is missing,
  // no later opener can match it either; never search that suffix again.
  for (let start = open.exec(input); start; start = open.exec(input)) {
    close.lastIndex = open.lastIndex;
    const end = close.exec(input);
    const next = finishTag && end ? input.indexOf(">", close.lastIndex) + 1 : close.lastIndex;
    if (!end || !next) {
      if (omitUnclosed) return parts.join("") + input.slice(copied, start.index);
      break;
    }
    if (end.index - open.lastIndex >= minContent) {
      parts.push(input.slice(copied, start.index), replacement);
      copied = next;
    }
    open.lastIndex = next;
  }
  return parts.join("") + input.slice(copied);
}
export function stripEmailHtml(html: string, omitUnclosed = false) {
  // On a clipped prefix, only real tag names can begin a hidden section.
  // Keep the historical matching behavior for complete inputs.
  html = replaceDelimited(html, /<!doctype/gi, />/g);
  html = replaceDelimited(html, omitUnclosed ? /<head(?=[\s/>]|$)/gi : /<head/gi, /<\/head>/gi, { omitUnclosed });
  html = replaceDelimited(html, omitUnclosed ? /<title(?=[\s/>]|$)/gi : /<title/gi, /<\/title>/gi, { omitUnclosed });
  html = replaceDelimited(html, /<meta/gi, />/g);
  html = replaceDelimited(html, /<link/gi, />/g);
  html = replaceDelimited(html, omitUnclosed ? /<style(?=[\s/>]|$)/gi : /<style/gi, /<\/style\b/gi, { finishTag: true, omitUnclosed });
  html = replaceDelimited(html, omitUnclosed ? /<script(?=[\s/>]|$)/gi : /<script/gi, /<\/script\b/gi, { finishTag: true, omitUnclosed });
  html = replaceDelimited(html, omitUnclosed ? /<noscript(?=[\s/>]|$)/gi : /<noscript/gi, /<\/noscript>/gi, { omitUnclosed });
  return replaceDelimited(html, /<(?=[^>])/g, />/g, { omitUnclosed });
}
function previewPrefix(value: string) {
  return value.length > EMAIL_BODY_SCAN_LIMIT
    ? value.slice(0, EMAIL_BODY_SCAN_LIMIT).replace(/[\uD800-\uDBFF]$/, "")
    : value;
}
function stripPreviewMarkup(source: string, omitUnclosed = false) {
  source = replaceDelimited(source, /<!doctype\s+html/gi, />/g, { omitUnclosed });
  source = replaceDelimited(source, omitUnclosed ? /<head(?=[\s/>]|$)/gi : /<head\b/gi, /<\/head>/gi, { omitUnclosed });
  source = replaceDelimited(source, omitUnclosed ? /<script(?=[\s/>]|$)/gi : /<script\b/gi, /<\/script\b/gi, { finishTag: true, omitUnclosed });
  source = replaceDelimited(source, omitUnclosed ? /<style(?=[\s/>]|$)/gi : /<style\b/gi, /<\/style\b/gi, { finishTag: true, omitUnclosed });
  source = replaceDelimited(source, /<\/?(html|body|table|tbody|tr|td|div|span)\b/gi, />/g, { omitUnclosed });
  return replaceDelimited(source, /<(?=[^>])/g, />/g, { omitUnclosed });
}
export function buildEmailCardPreview(input: {
  subject?: string | null;
  textBody?: string | null;
  htmlBody?: string | null;
  maxLength?: number;
}): EmailCardPreview {
  const flags = new Set<string>();
  const text = input.textBody ?? "";
  const html = input.htmlBody ?? "";
  const rawSubject = input.subject ?? "";
  const subject = previewPrefix(rawSubject).trim();
  const rawBody = [
    stripPreviewMarkup(previewPrefix(text), text.length > EMAIL_BODY_SCAN_LIMIT),
    stripEmailHtml(previewPrefix(html), html.length > EMAIL_BODY_SCAN_LIMIT)
  ].join(" ");
  const source =
    rawBody.trim() || stripPreviewMarkup(subject, rawSubject.length > EMAIL_BODY_SCAN_LIMIT) || "Routed email";

  const linksHidden = source
    .replace(URL_PATTERN, (url) => {
      flags.add(isLikelyTrackingUrl(url) ? "tracking_links_hidden" : "links_hidden");
      return "[link hidden]";
    });
  const cleaned = replaceDelimited(linksHidden, /\[/g, /\]/g, {
    minContent: 120, replacement: "[long content hidden]"
  })
    .replace(/\s+/g, " ")
    .trim();

  const maxLength = input.maxLength ?? 360;
  const prefix = cleaned.slice(0, Math.max(0, maxLength - 1));
  // A UTF-16 slice can end between an emoji's surrogate pair. Never emit that
  // unmatched high surrogate: PostgREST rejects it when parsing the insert JSON.
  const safePrefix = prefix.replace(/[\uD800-\uDBFF]$/, "");
  const truncated = cleaned.length > maxLength;
  const preview = truncated ? `${safePrefix.trimEnd()}…` : cleaned;

  return {
    preview: preview || subject || "Routed email",
    flags: Array.from(flags),
    ...(truncated && prefix !== safePrefix ? { unicodeBoundaryAdjusted: true } : {})
  };
}
function isLikelyTrackingUrl(url: string) {
  return /(?:exponea|utm_|click|track|tracking|redirect|pixel|analytics)/i.test(url);
}
