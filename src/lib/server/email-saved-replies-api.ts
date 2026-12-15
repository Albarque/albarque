import { NextResponse } from "next/server";
import { SAVED_REPLY_BODY_MAX, SAVED_REPLY_LIMIT, SAVED_REPLY_NAME_MAX, type SavedReplyInputError } from "@/lib/email-saved-replies";
export const savedReplyColumns = "id,account_id,language,name,body,position,updated_at";
type DbError = { code?: string; message?: string } | null | undefined;
/** The table is not there yet (the application deployed before its migration). */
export function savedRepliesMissing(error: DbError) {
  return error?.code === "42P01" || error?.code === "PGRST205";
}
export function savedRepliesUnavailable() {
  return NextResponse.json({ error: "Saved replies are temporarily unavailable." }, { status: 503 });
}
const inputMessages: Record<SavedReplyInputError, string> = {
  name: `Enter a name of 1–${SAVED_REPLY_NAME_MAX} characters.`,
  body: `Enter reply text of up to ${SAVED_REPLY_BODY_MAX.toLocaleString("en")} characters.`,
  account: "Choose one of your mail accounts or Shared.",
  language: "Choose a valid language.",
  position: "Invalid order.",
};
export function savedReplyInputError(error: SavedReplyInputError) {
  return NextResponse.json({ error: inputMessages[error], field: error }, { status: 400 });
}
export function savedReplyWriteError(error: DbError) {
  const message = error?.message ?? "";
  if (error?.code === "P0001" && message.includes("[saved_reply_limit]")) {
    return NextResponse.json({ error: `You can keep up to ${SAVED_REPLY_LIMIT} saved replies. Delete one before adding another.`, code: "limit" }, { status: 409 });
  }
  if (error?.code === "23503" || message.includes("[account_not_found]")) return savedReplyInputError("account");
  if (error?.code === "23514") return NextResponse.json({ error: "Check the name and text, then save again." }, { status: 400 });
  if (error?.code === "PGRST116") return NextResponse.json({ error: "Saved reply not found." }, { status: 404 });
  return savedRepliesUnavailable();
}
