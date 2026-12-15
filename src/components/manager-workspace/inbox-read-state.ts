import type { InboxMessageListItem } from "@/lib/types";
import type { InboxPage } from "./inbox-cache";
export type InboxReadMutation = {
  message: InboxMessageListItem;
  isUnread: boolean;
  openedAt?: string;
  settledRevision?: number;
  succeeded?: boolean;
};
/** One mounted user's mutations. A response owns only the revision it requested. */
export class InboxReadState {
  revision = 0;
  active = true;
  needsExactCounts = false;
  readonly mutations = new Map<string, InboxReadMutation>();
  readonly pending = new Map<string, Promise<void>>();

  begin(message: InboxMessageListItem, isUnread: boolean): InboxReadMutation {
    const mutation = { message, isUnread, openedAt: isUnread ? undefined : new Date().toISOString() };
    this.mutations.set(message.id, mutation);
    this.revision++;
    this.needsExactCounts = true;
    return mutation;
  }

  settle(mutation: InboxReadMutation, success: boolean, openedAt?: string) {
    mutation.succeeded = success;
    if (this.mutations.get(mutation.message.id) !== mutation) return false;
    if (!success) {
      mutation.isUnread = mutation.message.isUnread === true;
      mutation.openedAt = mutation.message.openedAt;
    } else if (openedAt) mutation.openedAt = openedAt;
    mutation.settledRevision = ++this.revision;
    this.needsExactCounts = true;
    return true;
  }

  /** Rows the User opened under an unread-only view; they stay listed (as read) until the view changes. */
  private retainedIds = new Set<string>();
  private retainedKey: string | null = null;

  retainOpened(messageId: string, queryKey: string) {
    if (this.retainedKey !== queryKey) this.retainedIds = new Set();
    this.retainedKey = queryKey;
    this.retainedIds.add(messageId);
  }

  /**
   * Puts rows opened in this unread-only view back where they were when a refresh no longer returns
   * them, so the list does not jump under the User. A different view drops them.
   */
  keepOpenedRows(previous: InboxPage, next: InboxPage, queryKey: string): InboxPage {
    if (this.retainedKey !== queryKey) {
      this.retainedIds = new Set();
      this.retainedKey = null;
      return next;
    }
    if (this.retainedIds.size === 0) return next;
    const present = new Set(next.messages.map(message => message.id));
    const messages = [...next.messages];
    let restored = false;
    previous.messages.forEach((message, index) => {
      if (!this.retainedIds.has(message.id) || present.has(message.id)) return;
      messages.splice(Math.min(index, messages.length), 0, message.isUnread ? { ...message, isUnread: false } : message);
      restored = true;
    });
    return restored ? { ...next, messages } : next;
  }

  reconcile(page: InboxPage, serverCounts = false, requestRevision?: number): InboxPage {
    const confirmedCopies = new Set<string>();
    if (requestRevision !== undefined) {
      for (const message of page.messages) for (const copy of message.deliveryCopies ?? []) {
        const mutation = this.mutations.get(copy.id);
        if (mutation?.settledRevision !== undefined && requestRevision >= mutation.settledRevision && copy.isUnread === mutation.isUnread)
          confirmedCopies.add(copy.id);
      }
    }
    let changed = false;
    const unreadCounts = { ...page.unreadCounts };
    const messages = page.messages.map(message => {
      const deliveryCopies = message.deliveryCopies?.map(copy => {
        const pending = this.mutations.get(copy.id);
        if (!pending || copy.isUnread === pending.isUnread) return copy;
        changed = true;
        return { ...copy, isUnread: pending.isUnread };
      });
      if (deliveryCopies?.some((copy, index) => copy !== message.deliveryCopies![index])) {
        message = { ...message, deliveryCopies };
      }
      const mutation = this.mutations.get(message.id);
      if (!mutation) return message;
      if (requestRevision !== undefined && mutation.settledRevision !== undefined &&
          requestRevision >= mutation.settledRevision && message.isUnread === mutation.isUnread) {
        this.mutations.delete(message.id);
        return message;
      }
      if (message.isUnread === mutation.isUnread && message.openedAt === mutation.openedAt) return message;
      changed = true;
      // Cached/fallback counts already include optimistic changes. Fresh server
      // bundles need the same delta as their returned rows, exactly once.
      if (message.isUnread !== mutation.isUnread && (serverCounts || requestRevision === undefined)) {
        unreadCounts[message.workflowState] = Math.max(0,
          unreadCounts[message.workflowState] + (mutation.isUnread ? 1 : -1));
      }
      return { ...message, isUnread: mutation.isUnread, openedAt: mutation.openedAt };
    });
    for (const id of confirmedCopies) this.mutations.delete(id);
    return changed ? { ...page, messages, unreadCounts } : page;
  }
}
