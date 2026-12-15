import type { EmailToolsTransport } from "@/lib/email-tools-client";
import { localizedCopy } from "@/lib/preferences";
import type { InboxMessageListItem } from "@/lib/types";
/**
 * Saves a follow-up task for an email, titled after its subject (or sender), and returns it for the
 * workspace to hold. Shared by the Inbox list and the Email reader.
 */
export async function saveEmailFollowUp(options: {
  emailTools: Pick<EmailToolsTransport, "followUpTask">;
  message: Pick<InboxMessageListItem, "id" | "subject" | "sender">;
  deadlineDate: string;
  locale: string;
  ownerId: string;
}) {
  const { emailTools, message, deadlineDate, locale, ownerId } = options;
  const subject = message.subject || message.sender;
  const title = localizedCopy(locale, "Follow up: " + subject, "跟进：" + subject, "フォローアップ：" + subject);
  const { task } = await emailTools.followUpTask(message.id, { title: title.slice(0, 240).replace(/[\uD800-\uDBFF]$/, ""), deadlineDate, expectedOwnerId: ownerId });
  return task;
}
