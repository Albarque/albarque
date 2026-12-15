export type QueuedEmailSend = {
  subject?: string;
  id: string; draftId: string; sendAt: string; undoUntil: string;
  /** `held`: missed its time by more than two hours while the app was closed; waits for the user. */
  state: "pending" | "claimed" | "completed" | "cancelled" | "failed" | "unknown" | "held";
  completedAt: string | null;
};
