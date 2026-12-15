import type { InboxMessageListItem } from "./types";
export function emailUpdateNoteText(email: InboxMessageListItem) {
  return [email.triage.summary, email.triage.suggestedAction].filter(Boolean).join(" ");
}
export function emailUpdateNoteFiles(email: InboxMessageListItem, text: string, allowImplicitDocument: boolean) {
  const attachments = email.attachments ?? [];
  const mentioned = attachments.filter(file => file.filename.length > 4 && text.includes(file.filename));
  const documents = attachments.filter(file => !file.contentId && !/^inline\b/i.test(file.disposition ?? "") &&
    /\.(?:pdf|docx?|xlsx?|pptx?|csv|od[stp]|rtf)$/i.test(file.filename));
  if (allowImplicitDocument && documents.length === 1 && /attach(?:ment|ed)|添付|附件|附上/i.test(text) &&
    !mentioned.some(file => file.id === documents[0].id)) mentioned.push(documents[0]);
  return mentioned.map(file => ({ messageId: email.id, attachmentId: file.id, filename: file.filename }));
}
