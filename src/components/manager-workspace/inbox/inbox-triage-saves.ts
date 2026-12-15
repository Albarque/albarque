import type { EmailTriagePatch, InboxMessageListItem } from "@/lib/types";
import type { reconcileSavedLabels } from "./inbox-command-effects";
type SavedMessage = Parameters<typeof reconcileSavedLabels>[1];
export type InboxTriageSavePorts = {
  /** Saves the change and resolves to the message as the server now has it. */
  save(messageId: string, update: EmailTriagePatch): Promise<SavedMessage | void | null>;
  clearCache(): void;
  reloadInBackground(): void;
  /** Merges the saved labels into the loaded pages, the open message and its cached detail. */
  mergeSavedLabels(message: InboxMessageListItem, saved: SavedMessage): void;
  /** A category filter is on, so a label change may move the message in or out of the list. */
  categoryFilterActive(): boolean;
};
/**
 * Saves a triage change on one Inbox message. A label change is shown on screen as soon as it is
 * saved, without waiting for a reload; anything else, or a save with nothing to show, reloads.
 */
export function createInboxTriageSaves(ports: InboxTriageSavePorts) {
  async function save(message: InboxMessageListItem, update: EmailTriagePatch): Promise<SavedMessage | void> {
    const saved = await ports.save(message.id, update);
    ports.clearCache();
    if (!saved || !(update.addLabelIds || update.removeLabelIds)) {
      ports.reloadInBackground();
      return saved ?? undefined;
    }
    ports.mergeSavedLabels(message, saved);
    // The saved labels can change which messages a category filter or the unread count includes.
    if (ports.categoryFilterActive() || message.isUnread) ports.reloadInBackground();
    return saved;
  }

  return { save };
}
