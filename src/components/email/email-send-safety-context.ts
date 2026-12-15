"use client";
import { createContext, useContext } from "react";
import type { QueuedEmailSend } from "@/lib/email-send-queue";
export type EmailSendSafety = {
  enabled: boolean;
  reopenDraftAfterUndo?: (draftId: string) => void;
  /** Sends still in the queue: pending, claimed or awaiting an unknown outcome. */
  sends: QueuedEmailSend[];
  /** True while an immediate send of this draft is queued or being sent. */
  isSending(draftId: string): boolean;
  /** Cancels a pending send; resolves to whether the server accepted the cancellation. */
  cancel(send: QueuedEmailSend): Promise<boolean>;
};
export const EmailSendSafetyContext = createContext<EmailSendSafety>({
  enabled: false,
  sends: [],
  isSending: () => false,
  cancel: async () => false,
});
export const useEmailSendSafety = () => useContext(EmailSendSafetyContext);
