import type { EmailTriagePriority, InboxMessageListItem, MailStatus } from "@/lib/types";
export function isCompactInboxViewport() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(max-width: 900px)").matches
  );
}
export const emailTriagePriorities: EmailTriagePriority[] = ["high", "medium", "low"];
export const inboxWorkflowViews: Array<{ id: MailStatus; label: string }> = [
  { id: "suggestions", label: "Suggestions" },
  { id: "important", label: "Important" },
  { id: "fyi", label: "FYI" },
  { id: "done", label: "Done" },
  { id: "spam", label: "Spam" },
  { id: "trash", label: "Trash" },
];
export const pinEligibleInboxViews = new Set<MailStatus>([
  "suggestions",
  "important",
  "waiting",
  "fyi",
]);
export function canPinInboxMessage(
  message: Pick<InboxMessageListItem, "workflowState">,
) {
  return pinEligibleInboxViews.has(message.workflowState);
}
export function formatTriageLabel(label: string) {
  if (label === "fyi") return "FYI";
  if (label === "vip") return "VIP";
  return label
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}
export function priorityClassName(priority: EmailTriagePriority) {
  return `priority-${priority}`;
}
export function formatShortDate(value?: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
  }).format(date);
}
export function formatAttachmentSize(size: number) {
  if (size >= 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  if (size >= 1024) return `${Math.round(size / 1024)} KB`;
  return `${size} B`;
}
/** Use the stored From display name; never infer a name from an address. */
/** Mail the owner sent was not received by the mailbox; say which account sent it. */
export function inboxAccountBadgeLabel(message: Pick<InboxMessageListItem, "accountEmail" | "direction">) {
  return `${message.direction === "outgoing" ? "Sent from" : "Received by"} ${message.accountEmail}`;
}
export function formatInboxSender(message: Pick<InboxMessageListItem, "sender" | "fromEmail">, nameOnly = false) {
  const address = message.fromEmail.trim();
  const sender = message.sender?.trim() ?? "";
  const mailbox = sender.match(/^(.*?)\s*<[^<>]+>\s*$/);
  let name = (mailbox ? mailbox[1] : sender).trim();
  if (name.startsWith('"') && name.endsWith('"')) {
    name = name.slice(1, -1).replace(/\\(["\\])/g, "$1").trim();
  }
  if (!name || name.toLowerCase() === address.toLowerCase()) return address;
  return address && !nameOnly ? `${name} (${address})` : name;
}
