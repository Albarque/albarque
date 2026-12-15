import type { PendingEmailDraft } from "./types";
import { appendEmailDraftSignature } from "./manual-email-drafting-preferences";
export type ChatEmailFields = { to: string; cc: string; bcc: string; subject: string; body: string };
export function parseChatEmail(text: string): ChatEmailFields {
  const fields: ChatEmailFields = { to: "", cc: "", bcc: "", subject: "", body: "" };
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let index = 0;
  const names: Record<string, keyof ChatEmailFields> = { to: "to", 宛先: "to", cc: "cc", bcc: "bcc", subject: "subject", 件名: "subject", 主题: "subject" };
  while (index < lines.length) {
    const match = lines[index].match(/^(To|Cc|Bcc|Subject|宛先|件名|主题)[:：][ \t]*(.*)$/i);
    if (!match) break;
    const key = names[match[1].toLowerCase()];
    fields[key] = match[2];
    index++;
    // Generated drafts sometimes separate their headers with blank lines.
    if (!lines[index]?.trim() && /^(To|Cc|Bcc|Subject|宛先|件名|主题)[:：]/i.test(lines[index + 1] ?? "")) index++;
  }
  fields.body = lines.slice(index).join("\n").replace(/^\n+/, "");
  return fields;
}
export function serializeChatEmail(fields: ChatEmailFields) {
  const headers = [["To", fields.to], ["Cc", fields.cc], ["Bcc", fields.bcc], ["Subject", fields.subject]]
    .filter(([, value]) => value.trim()).map(([name, value]) => `${name}: ${value}`);
  return headers.length ? headers.join("\n") + "\n\n" + fields.body : fields.body;
}
export function fieldsFromSavedChatDraft(draft: PendingEmailDraft): ChatEmailFields {
  return { to: (draft.toEmails ?? [draft.toEmail]).filter(Boolean).join(", "), cc: (draft.ccEmails ?? []).join(", "), bcc: (draft.bccEmails ?? []).join(", "), subject: draft.subject, body: ["sent", "delivered", "delivery_unknown"].includes(draft.state) ? draft.suggestedReply : appendEmailDraftSignature(draft.suggestedReply, draft.composeSignature) };
}
/** Stable across reloads/devices; database ownership and unique IDs fence replay. */
export async function chatEmailDraftId(ownerId: string, sourceKey: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`albarque:chat-email:${ownerId}:${sourceKey}`));
  const bytes = new Uint8Array(digest).slice(0, 16);
  bytes[6] = (bytes[6] & 15) | 80; bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}
