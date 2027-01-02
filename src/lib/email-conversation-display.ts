import { displayEmailSegments } from "./email-conversation-segments";
import type { EmailThreadItem } from "./types";
export type ConversationBody = {
  text: string;
  html?: string;
  historyHtml?: string;
  quotes: (ReturnType<typeof displayEmailSegments>[number] & { bodyHtml?: string })[];
};
const normalized = (text: string) => text.replace(/[\s\u200b-\u200d\ufeff\u00a0]+/g, " ").trim();
const stripQuoteDividers = (value: string) =>
  value
    .replace(
      /(?:^|\n)[ \t>]*(?:[_-]{5,}|Begin forwarded message:|[-]{2,}[ \t]*(?:Forwarded [Mm]essage|Original Message)[ \t]*[-]{2,})[ \t]*(?=\n|$)/gi,
      "\n",
    )
    .trim();
export const comparableEmailText = (text: string) =>
  stripQuoteDividers(text)
    .replace(/<(?:https?:\/\/|mailto:)[^>\s]+>|<[^<>\s]+@[^<>\s]+>/gi, "")
    .replace(/\[cid:[^\]]+\]/gi, "")
    .replace(/(?:^|\n)[ \t>]*(?:\*|-|\d+\.)[ \t]+/gm, " ")
    .replace(/[*`|]+|(?<![A-Za-z0-9])_+|_+(?![A-Za-z0-9])/g, "")
    .replace(/[\s\u200b-\u200d\ufeff\u00a0]+/g, " ")
    .trim();
const htmlText = (html: string) => html
  .replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "")
  .replace(/<[^>]*>/g, "").replace(/&(?:nbsp|#160|#x0*a0);/gi, " ")
  .replace(/&#(?:8203|8204|8205|65279);|&#x(?:200b|200c|200d|feff);/gi, "");
export function hasEmailHtmlContent(html: string) {
  return Boolean(normalized(htmlText(html))) || /<(?:img|video|audio|svg)\b/i.test(html);
}
function textOf(node: Node): string {
  if (node.nodeType === 3) return node.textContent || "";
  if (node.nodeType !== 1) return "";
  const el = node as Element;
  if (el.matches("script,style,[hidden],.om-email-inline-image-unavailable,.om-email-blocked-image")) return "";
  const text = Array.from(el.childNodes).map(textOf).join("");
  return /^(BR|DIV|P|LI|TR|BLOCKQUOTE|H[1-6])$/.test(el.tagName) ? `\n${text}\n` : text;
}
const quoteSelector = ".gmail_quote, .yahoo_quoted, blockquote";
function stripHeaderTexts(root: Element, headers: Set<string>) {
  if (!headers.size) return;
  for (const attr of Array.from(root.querySelectorAll(".gmail_attr, .moz-cite-prefix, .moz-email-headers-table"))) {
    const val = comparableEmailText(textOf(attr));
    if (headers.has(val) || attr.matches(".moz-cite-prefix, .moz-email-headers-table")) attr.remove();
  }
  const compHeaders = new Set([...headers, ...Array.from(headers).map(comparableEmailText)]);
  for (const el of Array.from(root.querySelectorAll("div, p, span, b, strong")).reverse()) {
    if (!el.isConnected || el.querySelector("img, video, audio, svg")) continue;
    const rawVal = normalized(textOf(el));
    const compVal = comparableEmailText(textOf(el));
    if (compHeaders.has(rawVal) || compHeaders.has(compVal)) {
      const prev = el.previousElementSibling;
      if (prev?.tagName === "HR") prev.remove();
      el.remove();
    }
  }
  const walker = root.ownerDocument.createTreeWalker(root, 4);
  const textNodes: Text[] = [];
  let current: Node | null;
  while ((current = walker.nextNode())) textNodes.push(current as Text);
  for (const node of textNodes) {
    const raw = node.textContent ?? "";
    const norm = normalized(raw);
    if (!norm) continue;
    if (compHeaders.has(norm) || compHeaders.has(comparableEmailText(raw))) {
      node.textContent = "";
      continue;
    }
    for (const h of headers) {
      if (h && norm.endsWith(h)) {
        const idx = raw.lastIndexOf(h.slice(0, Math.min(12, h.length)));
        if (idx >= 0 && normalized(raw.slice(idx)) === h) {
          node.textContent = raw.slice(0, idx);
        }
      }
    }
  }
}
function hasUniqueRichResources(root: Element, plainText: string) {
  if (root.querySelector("img, video, audio, svg")) return true;
  for (const link of root.querySelectorAll("a[href]")) {
    const href = link.getAttribute("href")?.trim() ?? "";
    if (!href || /^mailto:/i.test(href)) continue;
    if (!plainText.includes(href)) return true;
  }
  return false;
}
/** Prepare the displayed body after separately rendered files have been identified. */
export function displayHtmlWithAttachments(html: string, downloadUrls: string[]): { html?: string } {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const urls = new Set(downloadUrls.flatMap(url => url.startsWith("/") ? [url, window.location.origin + url] : [url]));
  let removedDuplicate = false;
  for (const link of doc.body.querySelectorAll("a[href]")) {
    const href = link.getAttribute("href");
    if (!href || !urls.has(href)) continue;
    const row = link.parentElement;
    // A standalone file link can be removed. Preserve any surrounding prose or media.
    if (row && row.matches("li, p, div") && row.childElementCount === 1 &&
        normalized(row.textContent ?? "") === normalized(link.textContent ?? "") &&
        !link.querySelector("img, video, audio, svg")) {
      const list = row.parentElement;
      row.remove();
      removedDuplicate = true;
      if (list?.matches("ul, ol") && !list.children.length) list.remove();
    }
  }
  const rendered = removedDuplicate ? doc.body.innerHTML : html;
  if (!hasEmailHtmlContent(rendered)) return {};
  return { html: rendered };
}
const blockTagPattern = /^(BR|DIV|P|LI|TR|BLOCKQUOTE|H[1-6])$/;
type TextPiece =
  | { kind: "text"; node: Text; raw: string }
  | { kind: "space" };
function collectVisiblePieces(node: Node, out: TextPiece[]) {
  if (node.nodeType === 3) {
    out.push({ kind: "text", node: node as Text, raw: node.textContent || "" });
    return;
  }
  if (node.nodeType !== 1) return;
  const el = node as Element;
  if (el.matches("script,style,[hidden],.om-email-inline-image-unavailable,.om-email-blocked-image")) return;
  const isBlock = blockTagPattern.test(el.tagName);
  if (isBlock) out.push({ kind: "space" });
  for (const child of Array.from(el.childNodes)) {
    collectVisiblePieces(child, out);
  }
  if (isBlock) out.push({ kind: "space" });
}
const outlookDomFromStart = /^(?:[-]{2,}\s*(?:Forwarded Message|Original Message)\s*[-]{2,}\s*|Begin forwarded message:\s*)?(?:From|差出人|发件人|寄件者)\s*[:：][\s\S]{1,600}?(?:Sent|Date|To|Cc|Subject|送信日時|宛先|件名|发送时间|收件人|主题)\s*[:：]/i;
const outlookDomBannerBlock = /^(?:[-]{2,}\s*(?:Forwarded Message|Original Message)\s*[-]{2,}|Begin forwarded message:)\s*(?:Subject|Date|Sent|To|Cc|From|送信日時|宛先|件名)\s*[:：][\s\S]{1,600}?\bFrom\s*[:：]/i;
const onWroteDomHeader = /^(?:On\s+.+\s+wrote|(?:在\s*)?\d{4}年\d{1,2}月\d{1,2}日.*?(?:wrote|さんは書きました|さんが書きました|写道|寫道))\s*[:：]\s*$/i;
const fromLineStart = /^(?:From|差出人|发件人|寄件者)\s*[:：]\s*\S/i;
const secondaryHeaderStart = /^(?:Sent|Date|To|Cc|Subject|送信日時|宛先|件名|发送时间|收件人|主题)\s*[:：]/i;
function isQuoteBoundaryEl(el: Element): boolean {
  if (el.matches(".gmail_quote, .yahoo_quoted, blockquote, .gmail_attr, .moz-cite-prefix, .moz-email-headers-table")) {
    return true;
  }
  if (!el.matches("div, p, span, table")) return false;
  const t = normalized(textOf(el));
  if (!t || t.length > 700) return false;
  if (outlookDomFromStart.test(t) || outlookDomBannerBlock.test(t) || onWroteDomHeader.test(t)) {
    return true;
  }
  if (fromLineStart.test(t) && t.length < 220) {
    let sib = el.nextElementSibling;
    while (sib && sib.tagName === "BR") sib = sib.nextElementSibling;
    if (sib && secondaryHeaderStart.test(normalized(textOf(sib)))) return true;
  }
  return false;
}
function hasExplicitQuoteBoundary(nodes: Node[]): boolean {
  return nodes.some((n) => {
    if (n.nodeType !== 1) return false;
    const el = n as Element;
    if (isQuoteBoundaryEl(el)) return true;
    return Array.from(el.querySelectorAll("*")).some(isQuoteBoundaryEl);
  });
}
function splitAtRange(range: Range, clone: HTMLElement) {
  range.setEnd(clone, clone.childNodes.length);
  const history = clone.ownerDocument.createElement("div");
  history.append(range.extractContents());
  while (clone.lastElementChild?.matches("hr, br")) {
    clone.lastElementChild.remove();
  }
  return {
    html: hasEmailHtmlContent(clone.innerHTML) ? clone.innerHTML : undefined,
    historyHtml: hasEmailHtmlContent(history.innerHTML) ? history.innerHTML : undefined,
  };
}
function truncateAtDomQuoteBoundary(
  docBody: HTMLElement,
  expectedCurrentText: string,
): Pick<ConversationBody, "html" | "historyHtml"> | undefined {
  const clone = docBody.cloneNode(true) as HTMLElement;
  const expected = comparableEmailText(expectedCurrentText.replace(/^[ \t]*>+[ \t]?/gm, ""));
  const range = clone.ownerDocument.createRange();
  for (const boundary of Array.from(clone.querySelectorAll("*")).filter(isQuoteBoundaryEl)) {
    range.setStart(clone, 0);
    range.setEndBefore(boundary);
    const current = clone.ownerDocument.createElement("div");
    current.append(range.cloneContents());
    const actual = comparableEmailText(textOf(current));
    if (actual !== expected) {
      // Gmail can wrap the plain part between adjacent HTML spans. Only relax
      // whitespace for an explicit, trailing quote, never a guessed text split.
      if (!expected || !boundary.matches(quoteSelector) ||
          actual.replaceAll(" ", "") !== expected.replaceAll(" ", "")) continue;
      range.setStartAfter(boundary);
      range.setEnd(clone, clone.childNodes.length);
      const tail = clone.ownerDocument.createElement("div");
      tail.append(range.cloneContents());
      if (hasEmailHtmlContent(tail.innerHTML)) return undefined;
    }
    // Leave the preceding reply in place, including any inline quote/answer pairs.
    range.setStartBefore(boundary);
    return splitAtRange(range, clone);
  }
}
function truncateDomAfterCurrentText(
  docBody: HTMLElement,
  currentText: string,
  quotes: ConversationBody["quotes"],
  plainText: string,
): Pick<ConversationBody, "html" | "historyHtml"> | undefined {
  const currentNorm = normalized(currentText);
  if (!currentNorm || !quotes.length) return undefined;
  const fullDomNorm = normalized(textOf(docBody));
  if (!fullDomNorm.startsWith(currentNorm) || fullDomNorm.length <= currentNorm.length) {
    return undefined;
  }
  const tailComp = comparableEmailText(fullDomNorm.slice(currentNorm.length));
  const hasQuotedContent = quotes.some((q) => {
    const bodyComp = comparableEmailText(q.bodyText);
    return bodyComp.length > 0 && tailComp.includes(bodyComp.slice(0, Math.min(24, bodyComp.length)));
  });
  if (!hasQuotedContent) return undefined;

  const clone = docBody.cloneNode(true) as HTMLElement;
  const pieces: TextPiece[] = [];
  collectVisiblePieces(clone, pieces);

  let matchedIndex = 0;
  let pendingSpace = false;
  let split: { node: Text; offset: number } | undefined;

  for (const piece of pieces) {
    if (piece.kind === "space") {
      if (matchedIndex > 0) pendingSpace = true;
      continue;
    }
    for (let i = 0; i < piece.raw.length; i++) {
      const ch = piece.raw[i];
      if (/[\s\u200b-\u200d\ufeff\u00a0]/.test(ch)) {
        if (matchedIndex > 0) pendingSpace = true;
        continue;
      }
      if (pendingSpace) {
        if (currentNorm[matchedIndex] !== " ") return undefined;
        matchedIndex++;
        pendingSpace = false;
      }
      if (currentNorm[matchedIndex] !== ch) return undefined;
      matchedIndex++;
      if (matchedIndex === currentNorm.length) {
        split = { node: piece.node, offset: i + 1 };
        break;
      }
    }
    if (split) break;
  }

  if (!split) return undefined;

  const toRemove: Node[] = [];
  let curr: Node | null = split.node;
  while (curr && curr !== clone) {
    let sib = curr.nextSibling;
    while (sib) {
      toRemove.push(sib);
      sib = sib.nextSibling;
    }
    curr = curr.parentNode;
  }

  if (
    !hasExplicitQuoteBoundary(toRemove) &&
    toRemove.some((n) => n.nodeType === 1 && hasUniqueRichResources(n as Element, plainText))
  ) {
    return undefined;
  }

  const range = clone.ownerDocument.createRange();
  range.setStart(split.node, split.offset);
  const result = splitAtRange(range, clone);
  if (normalized(textOf(clone)) !== currentNorm) return undefined;
  return result;
}
/** Projection only. Unknown rich-email quote boundaries remain in their source. */
export function conversationBody(message: Pick<EmailThreadItem, "bodyText" | "bodyHtml" | "attachments">, parseHtml = false): ConversationBody {
  const segments = displayEmailSegments(message.bodyText);
  const explicitCurrent = segments.find(s => s.id === "current");
  const text = explicitCurrent ? explicitCurrent.bodyText : "";
  const quotes = explicitCurrent
    ? segments.filter(s => s.id !== "current")
    : segments;
  const html = message.bodyHtml;
  if (!html || !hasEmailHtmlContent(html)) return { text, quotes };
  if (!parseHtml || typeof DOMParser === "undefined") return { text: message.bodyText, html, quotes: [] };
  const doc = new DOMParser().parseFromString(html, "text/html");
  const allNodes = Array.from(doc.body.querySelectorAll(quoteSelector));
  const topNodes = allNodes.filter(el => !el.parentElement?.closest(quoteSelector));

  if (!quotes.length) {
    // Some HTML-only messages omit attribution and the plain-text alternative.
    // Keep an authored blockquote when the plain-text alternative includes it.
    if (text.trim() || !topNodes.length) return { text: message.bodyText, html, quotes: [] };
    const range = doc.createRange();
    range.setStartAfter(topNodes[0]);
    range.setEnd(doc.body, doc.body.childNodes.length);
    const remainder = doc.createElement("div");
    remainder.append(range.cloneContents());
    for (const node of remainder.querySelectorAll(`${quoteSelector}, .gmail_attr, .moz-cite-prefix`)) node.remove();
    const links = message.attachments?.flatMap(a => a.downloadUrl ? [a.downloadUrl] : []) ?? [];
    const inlineReply = links.length
      ? displayHtmlWithAttachments(remainder.innerHTML, links).html
      : hasEmailHtmlContent(remainder.innerHTML);
    if (inlineReply) return { text: message.bodyText, html, quotes: [] };
    const htmlQuotes = allNodes.flatMap((node, index) => {
      const clone = node.cloneNode(true) as Element;
      clone.querySelectorAll(quoteSelector).forEach(nested => nested.remove());
      const bodyHtml = clone.innerHTML;
      return hasEmailHtmlContent(bodyHtml)
        ? [{ id: `quoted-${index + 1}`, bodyText: textOf(clone).trim(), bodyHtml }]
        : [];
    });
    topNodes.forEach(node => node.remove());
    const currentHtml = doc.body.innerHTML;
    return { text, html: hasEmailHtmlContent(currentHtml) ? currentHtml : undefined, quotes: htmlQuotes };
  }

  const allHeaders = new Set(
    quotes.flatMap(q => {
      const h = normalized(q.headerText || "");
      return h ? [h, normalized(h.replace(/^[>\s]+/gm, ""))] : [];
    }),
  );

  // Case 1: 1-to-1 matching across all quote nodes (including nested blockquotes)
  if (topNodes.length > 0 && allNodes.length === quotes.length) {
    const richQuotes = quotes.map((quote, i) => {
      const node = allNodes[i];
      const clone = node.cloneNode(true) as Element;
      for (const nested of Array.from(clone.querySelectorAll(quoteSelector))) nested.remove();
      const rawValue = normalized(textOf(clone));
      const body = normalized(quote.bodyText);
      const full = normalized(`${quote.headerText || ""} ${quote.bodyText}`);
      stripHeaderTexts(clone, allHeaders);
      const strippedValue = normalized(textOf(clone));
      if (rawValue !== body && rawValue !== full && strippedValue !== body) return undefined;
      if (rawValue === full && quote.headerText && strippedValue !== body) {
        const header = Array.from(clone.children).find(el => normalized(textOf(el)) === normalized(quote.headerText!));
        if (!header) return undefined;
        header.remove();
      }
      return { ...quote, bodyHtml: clone.innerHTML };
    });
    if (richQuotes.every(Boolean)) {
      const current = doc.body.cloneNode(true) as HTMLElement;
      for (const node of current.querySelectorAll(quoteSelector)) node.remove();
      stripHeaderTexts(current, allHeaders);
      if (normalized(textOf(current)) === normalized(text)) {
        const currentHtml = current.innerHTML;
        return {
          text,
          html: hasEmailHtmlContent(currentHtml) ? currentHtml : undefined,
          quotes: richQuotes.filter((q): q is NonNullable<typeof q> => q !== undefined),
        };
      }
    }
  }

  // A verified suffix preserves the HTML even when MIME alternatives format it differently.
  const split = truncateAtDomQuoteBoundary(doc.body, text)
    ?? truncateDomAfterCurrentText(doc.body, text, quotes, message.bodyText);
  if (split) return { text, ...split, quotes };

  return { text: message.bodyText, html, quotes: [] };
}
