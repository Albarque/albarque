import type { ProductTransport } from "@/lib/product-transport/types";
import type { EmailMessageCommand, InboxMessageListItem } from "@/lib/types";
/** Sends one command on an Inbox message and returns the message as the server saved it. */
export async function runInboxCommand(
  mailMessages: Pick<ProductTransport["mailMessages"], "runEmailMessageCommand">,
  message: InboxMessageListItem,
  command: EmailMessageCommand,
  statusSource = message,
) {
  const payload = await mailMessages.runEmailMessageCommand<InboxMessageListItem>(
    message.id,
    command,
    statusSource.triage.updatedAt ?? statusSource.updatedAt,
    "Could not update Inbox message.",
    statusSource.conversationHeadId,
  );
  if (!payload.message) {
    throw new Error(payload.error ?? "Could not update Inbox message.");
  }
  return payload.message;
}
