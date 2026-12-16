import { splitEmailThreadText } from "./email-thread-segments";
import { latestEmailText } from "./email-latest-text";
import { stripEmailHtml } from "./email-card-preview";
export type ProactiveSource = {
  id: string; sender: string; subject: string; text_body: string; html_body?: string | null;
  received_at: string; processed_at?: string; recipients?: string[]; cc?: string[];
  direction?: string; gmail_labels?: string[] | null; gmail_thread_id?: string | null; in_reply_to?: string | null; message_id?: string; references_header?: string[];
};
/** Sparse MIME alternatives need the owned full HTML before selecting evidence. */
export function emailTextNeedsAlternative(text: string) {
  const value = text.trim();
  const withoutLinks = value.replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim();
  return (text.length === 200 && !/[.!?。！？]$/.test(value))
    || /^\s*(?:<!doctype|<html|<head|<body)\b/i.test(value)
    || /^(?:メールがうまく表示されない方はこちらをご覧ください|(?:view|read) (?:this |the )?(?:email|message) (?:in (?:your |a )?browser|online)|trouble (?:viewing|reading) (?:this |the )?(?:email|message)\??)[.!?。]?[\s:：]*$/i.test(withoutLinks);
}
export function proactiveText(source: ProactiveSource) {
  const plain = source.text_body || "";
  const html = source.html_body ? stripEmailHtml(source.html_body) : "";
  // Replies and sent mail retain their authored-text boundary. A longer HTML
  // alternative must not revive a quoted request behind a short reply.
  const canUseAlternative = source.direction !== "outgoing" && !/^(?:re|返信|回复|回覆)\s*[:：]/i.test((source.subject ?? "").trim());
  const text = !plain || (canUseAlternative && html.trim() && emailTextNeedsAlternative(plain)) ? html || plain : plain;
  const current = latestEmailText(text);
  // An incoming forward intentionally carries a new source inside its first
  // quoted block. Ordinary replies and sent forwards retain current-text rules.
  if (source.direction === "outgoing" || !/^(?:fw|fwd|転送|转发|轉發|轉寄)\s*[:：]/i.test((source.subject ?? "").trim())) return current;
  const forwarded = splitEmailThreadText(text).find(segment => segment.id !== "current");
  if (!forwarded) return current;
  const body = latestEmailText(forwarded.bodyText.replace(/^\s*>[ ]?/gm, ""));
  if (!body) return current;
  // Keep the original date and attribution: forwarding does not renew a deadline.
  return [current.replace(/^\s*(?:[_-]{3,}|-+\s*Forwarded message\s*-+)\s*$/gim, "").trim(), forwarded.headerText, body].filter(Boolean).join("\n\n");
}
