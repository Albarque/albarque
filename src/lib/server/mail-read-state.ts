/**
 * Gmail marks unread mail with the UNREAD label. A message fetched without
 * labels says nothing about read state, so it returns undefined, not "read".
 */
export function gmailLabelsRead(labelIds: unknown): boolean | undefined {
  return Array.isArray(labelIds) ? !labelIds.includes("UNREAD") : undefined;
}
