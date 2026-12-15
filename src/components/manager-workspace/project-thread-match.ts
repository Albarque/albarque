import type { ProjectEmail } from "@/lib/project-correspondence";
import type { RealtimeMail } from "./inbox/use-inbox-realtime";
/**
 * Whether a realtime mail change may belong to one of a project's saved conversations, so the timeline re-reads.
 * The server (om_updates_email_thread_key) keys a thread by its Gmail thread id, else by walking In-Reply-To to the
 * root message. The browser sees one row, so it accepts every key that walk could produce: any referenced message,
 * the replied-to message or the message itself. An account-less legacy row is keyed by an account the browser
 * cannot see, so only its provider-scoped thread key is compared. Over-matching only costs one re-read; the server
 * decides what the timeline shows.
 */
export function matchesProjectThread(email: Pick<ProjectEmail, "accountKey" | "threadKey">, message: RealtimeMail) {
  const provider = message.provider;
  if (!provider) return false;
  if (message.account_id && email.accountKey !== message.account_id) return false;
  if (message.gmail_thread_id) return email.threadKey === `${provider}:g:${message.gmail_thread_id}`;
  const ids = [...(message.references_header ?? []), message.in_reply_to, message.message_id, message.id];
  return ids.some(value => value && email.threadKey === `${provider}:m:${value}`);
}
