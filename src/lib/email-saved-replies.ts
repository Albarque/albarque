import { normalizeEmailLanguage } from "./email-language";
/**
 * Saved replies: reusable reply text the owner writes once and inserts wherever they write mail.
 * The body is plain text without the signature, and `{name}` (the token greetingTemplate uses) is
 * its only placeholder. Shared by the API, the Settings manager and the composers.
 */

export const SAVED_REPLY_LIMIT = 50;
export const SAVED_REPLY_NAME_MAX = 80;
export const SAVED_REPLY_BODY_MAX = 5000;
export const SAVED_REPLY_NAME_TOKEN = "{name}";
export type SavedReply = {
  id: string;
  accountId: string | null;
  language: string | null;
  name: string;
  body: string;
  position: number;
  updatedAt: string;
};
export type SavedReplyInput = { name: string; body: string; accountId: string | null; language: string | null; position?: number };
export type SavedReplyInputError = "name" | "body" | "account" | "language" | "position";
const LANGUAGE_TAG = /^[a-z]{2,3}(-[a-z0-9]{2,8}){0,2}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
export function isSavedReplyId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}
/** Checks and trims one saved reply from a request body. Line endings become \n. */
export function parseSavedReplyInput(raw: unknown): { ok: true; value: SavedReplyInput } | { ok: false; error: SavedReplyInputError } {
  const input = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name || name.length > SAVED_REPLY_NAME_MAX) return { ok: false, error: "name" };
  const body = typeof input.body === "string" ? input.body.replace(/\r\n?/gu, "\n").replace(/\s+$/u, "") : "";
  if (!body.trim() || body.length > SAVED_REPLY_BODY_MAX) return { ok: false, error: "body" };
  const accountId = input.accountId === null || input.accountId === undefined || input.accountId === "" ? null : input.accountId;
  if (accountId !== null && !isSavedReplyId(accountId)) return { ok: false, error: "account" };
  const languageRaw = typeof input.language === "string" ? normalizeEmailLanguage(input.language) : "";
  if (input.language !== undefined && input.language !== null && typeof input.language !== "string") return { ok: false, error: "language" };
  if (languageRaw && !LANGUAGE_TAG.test(languageRaw)) return { ok: false, error: "language" };
  const position = input.position;
  if (position !== undefined && (typeof position !== "number" || !Number.isInteger(position) || position < 0 || position > 1000)) return { ok: false, error: "position" };
  return { ok: true, value: { name, body, accountId, language: languageRaw || null, ...(position === undefined ? {} : { position }) } };
}
export function savedReplyFromRow(row: { id: string; account_id: string | null; language: string | null; name: string; body: string; position: number; updated_at: string }): SavedReply {
  return { id: row.id, accountId: row.account_id, language: row.language, name: row.name, body: row.body, position: row.position, updatedAt: row.updated_at };
}
/**
 * The replies a composer offers for a mailbox: shared ones and that mailbox's own, never another
 * mailbox's. Replies in the message's language come first; otherwise the saved order holds.
 */
export function savedRepliesForComposer(replies: readonly SavedReply[], context: { accountId?: string | null; language?: string | null }) {
  const language = normalizeEmailLanguage(context.language).split("-")[0];
  const matchesLanguage = (reply: SavedReply) => Boolean(language && reply.language?.split("-")[0] === language);
  return replies
    .filter(reply => reply.accountId === null || reply.accountId === (context.accountId ?? null))
    .map((reply, index) => ({ reply, index }))
    .sort((a, b) => Number(matchesLanguage(b.reply)) - Number(matchesLanguage(a.reply)) || a.reply.position - b.reply.position || a.index - b.index)
    .map(entry => entry.reply);
}
/** The replies one Settings scope manages: shared ones (null) or one mailbox's own, in saved order. */
export function savedRepliesForScope(replies: readonly SavedReply[], accountId: string | null) {
  return replies
    .map((reply, index) => ({ reply, index }))
    .filter(entry => entry.reply.accountId === accountId)
    .sort((a, b) => a.reply.position - b.reply.position || a.index - b.index)
    .map(entry => entry.reply);
}
/** The display name in an address header ("Dana Lee <dana@example.com>" → "Dana Lee"), or "". */
export function savedReplyRecipientName(header?: string | null) {
  const cleaned = (header ?? "").replace(/<[^>]*>/gu, "").replaceAll("\"", "").trim();
  return cleaned && !cleaned.includes("@") ? cleaned : "";
}
/**
 * Fills `{name}` with the recipient's name. With no name it stays as `{name}`, which the composer
 * flags and sending refuses, so a reply filled in for nobody cannot go out by mistake.
 */
export function fillSavedReplyBody(body: string, recipientName?: string | null) {
  const name = (recipientName ?? "").trim();
  return name ? body.replaceAll(SAVED_REPLY_NAME_TOKEN, name) : body;
}
export function hasSavedReplyPlaceholder(text: string) {
  return text.includes(SAVED_REPLY_NAME_TOKEN);
}
/**
 * Puts `inserted` at the caret (or over the selection) of a plain-text editor, adding a line break
 * where the text would otherwise run into the words around it. Returns the new text and where the
 * caret goes. Works on the textarea value and selection only, so any editor can use it.
 */
export function insertSavedReplyText(value: string, selection: { start: number; end: number } | null, inserted: string) {
  const start = Math.max(0, Math.min(selection?.start ?? value.length, value.length));
  const end = Math.max(start, Math.min(selection?.end ?? start, value.length));
  const before = value.slice(0, start);
  const after = value.slice(end);
  const lead = before && !/\n$/u.test(before) ? (/\s$/u.test(before) ? "\n" : "\n\n") : "";
  const trail = after && !/^\n/u.test(after) ? "\n" : "";
  const text = before + lead + inserted + trail + after;
  const caret = before.length + lead.length + inserted.length;
  return { text, selection: { start: caret, end: caret }, replaced: { start, end, inserted: lead + inserted + trail } };
}
/** A name for "Save as saved reply": the first words of the text. */
export function suggestedSavedReplyName(text: string) {
  const line = text.split("\n").map(part => part.trim()).find(Boolean) ?? "";
  if (line.length <= 40) return line;
  const cut = line.slice(0, 40);
  const space = cut.lastIndexOf(" ");
  return (space > 20 ? cut.slice(0, space) : cut).trimEnd() + "…";
}
