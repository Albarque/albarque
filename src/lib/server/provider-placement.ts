/**
 * Where the mailbox provider had already filed a message when it was fetched: its Trash or its
 * Spam. Each provider edge computes this from its own data; inbound admission only reads the
 * normalised fact and stores such mail as the provider placed it, without sorting it.
 */
export type ProviderPlacement = "trash" | "spam";

/** Gmail files mail by label. Trash wins when a message carries both labels. */
export function gmailProviderPlacement(labels: readonly string[] | null | undefined): ProviderPlacement | undefined {
  if (labels?.includes("TRASH")) return "trash";
  if (labels?.includes("SPAM")) return "spam";
  return undefined;
}
