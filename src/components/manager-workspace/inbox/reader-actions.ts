import type { EmailMessageCommand } from "@/lib/types";
import type { CompactInboxAction } from "./inbox-types";

type Handler = (action: CompactInboxAction, command?: EmailMessageCommand) => void;

/** Keyboard and row-menu commands may arrive before their reader mounts.
 * Keep only the last intent, and consume it once, even on a Strict Mode remount. */
export function createReaderActions() {
  let reader: { messageId: string; run: Handler } | undefined;
  let pending: { messageId: string; action: CompactInboxAction; command?: EmailMessageCommand } | undefined;

  function deliver() {
    if (!reader || !pending || reader.messageId !== pending.messageId) return;
    const { action, command } = pending;
    pending = undefined;
    reader.run(action, command);
  }

  return {
    request(messageId: string, action: CompactInboxAction, command?: EmailMessageCommand) {
      pending = { messageId, action, command };
      deliver();
    },
    discardUnlessSelected(messageId: string | undefined | null) {
      if (pending?.messageId !== messageId) pending = undefined;
    },
    attach(messageId: string, run: Handler) {
      const current = { messageId, run };
      reader = current;
      deliver();
      return () => { if (reader === current) reader = undefined; };
    },
  };
}
