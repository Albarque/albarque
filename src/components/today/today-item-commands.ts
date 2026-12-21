import { notifyContextualReviewChanged } from "@/lib/contextual-review-events";
import type { ProductTransport } from "@/lib/product-transport/types";
import { calendarProposalEventKey } from "@/lib/today-activity";
import type { ReviewPacketSummary, WorkspaceTask } from "@/lib/types";
import type { TodayItemTarget } from "./today-feed";
import { applyTodayTransition, dismissTodayItem, finishTodayItem, reopenTodayItem, restoreTodayItem, toggleTodayItemPin, type TodayItem } from "./today-item-lifecycle";
import { emailIdsOf, requestQueueOf, runTodayInboxChange, type TodayInboxTransport } from "./today-mail-sync";
import { taskKey } from "./today-projection";
import { recordTodayProposalOutcome, seeTodayItem, type TodayState } from "./today-state";
/**
 * The Today item commands: what Done, Dismiss, pin, restore, reopen and a
 * to-do's status do when the User presses them on Today.
 *
 * Each command runs the item lifecycle's transition through Today state, then
 * the Inbox change that transition returned, then offers its toast with Undo.
 * A to-do's Done saves its status instead, and a Proposal's Dismiss rejects it
 * (with its calendar siblings). Callers press; this module decides the order.
 */

export type TodayCommandWords = {
  markedDone: string;
  undo: string;
  dismissedFromToday: string;
  couldNotUpdateTodo: string;
  couldNotDismissProposal: string;
};
export type TodayToasts = {
  toast(input: { body: string; durationMs?: number; actions?: Array<{ label: string; onClick: () => void }> }): string;
  dismiss(id: string): void;
};
export type TodayItemCommandDeps = {
  changeToday: (update: (current: TodayState) => TodayState) => void;
  mail: TodayInboxTransport;
  approvals: Pick<ProductTransport["approvalsApi"], "actOnProposal">;
  /** Saves a to-do's status in the workspace. Rejects when it could not. */
  saveTaskStatus: (task: WorkspaceTask, patch: { status: WorkspaceTask["status"]; completedAt: string | null }) => Promise<unknown>;
  /** Every loaded Proposal, so a dismissed calendar Proposal takes its siblings with it. */
  proposals: ReviewPacketSummary[];
  setProposals: (update: (current: ReviewPacketSummary[]) => ReviewPacketSummary[]) => void;
  ownerId: string;
  toasts: TodayToasts;
  words: TodayCommandWords;
  /** What is being saved now, kept across renders, so a second press waits for the first. */
  pending: { tasks: Set<string>; proposals: Set<string> };
  now?: () => Date;
};
export type TodayItemCommands = ReturnType<typeof createTodayItemCommands>;

export function createTodayItemCommands(deps: TodayItemCommandDeps) {
  const { changeToday, mail, words, toasts, pending } = deps;
  const now = deps.now ?? (() => new Date());

  function completionToast(reopen: () => void) {
    const toastId = toasts.toast({
      body: words.markedDone,
      actions: [{ label: words.undo, onClick: () => { reopen(); toasts.dismiss(toastId); } }],
    });
  }
  /** Reopen a finished item. Given `completedAt`, only that completion is undone. */
  function reopen(key: string, completedAt?: string) {
    return runTodayInboxChange(mail, applyTodayTransition(changeToday, state => reopenTodayItem(state, key, completedAt)));
  }
  /** Restore a dismissed item. Given `dismissedAt`, only that dismissal is undone. */
  function restore(key: string, dismissedAt?: string) {
    return runTodayInboxChange(mail, applyTodayTransition(changeToday, state => restoreTodayItem(state, key, dismissedAt)));
  }
  /** Save a to-do as done or open again. Done acknowledges it and offers Undo, which puts back the status it had. */
  async function setTaskCompletion(task: WorkspaceTask, status: WorkspaceTask["status"]): Promise<void> {
    const key = taskKey(task);
    if (pending.tasks.has(key)) return;
    pending.tasks.add(key);
    try {
      await deps.saveTaskStatus(task, { status, completedAt: status === "done" ? now().toISOString() : null });
      if (status === "done") {
        changeToday(state => seeTodayItem(state, "work", key));
        completionToast(() => void setTaskCompletion(task, task.status));
      }
    } catch {
      toasts.toast({ body: words.couldNotUpdateTodo });
    } finally {
      pending.tasks.delete(key);
    }
  }
  /** Done: a to-do saves its status; anything else is recorded as Done and its emails settled in Inbox. */
  function done(target: TodayItemTarget) {
    const { key, card, title, email, task } = target;
    if (task) return void setTaskCompletion(task, "done");
    const completedAt = now().toISOString();
    const item: TodayItem = { key, card, title, emailId: email?.id, emailIds: email ? emailIdsOf(email) : undefined, queue: email ? requestQueueOf(email) : undefined };
    void runTodayInboxChange(mail, applyTodayTransition(changeToday, state => finishTodayItem(state, item, completedAt, { acknowledge: true })));
    completionToast(() => void reopen(key, completedAt));
  }
  /** Reject a Proposal, and every Proposal for the same calendar event, then show the outcome. */
  function dismissProposal(proposal: ReviewPacketSummary): Promise<void> {
    if (pending.proposals.has(proposal.id)) return Promise.resolve();
    const eventKey = calendarProposalEventKey(proposal);
    const targets = eventKey ? deps.proposals.filter(p => p.id === proposal.id || calendarProposalEventKey(p) === eventKey) : [proposal];
    for (const target of targets) pending.proposals.add(target.id);
    return Promise.allSettled(targets.map(target => deps.approvals.actOnProposal(target.id, { action: "reject_selected", selectedMutationIds: target.mutations.map(m => m.id), expectedUpdatedAt: target.updatedAt, mutationOnly: true }))).then(results => {
      const rejected = results.flatMap(result => result.status === "fulfilled" ? [result.value.proposal] : []);
      if (!rejected.length) { toasts.toast({ body: words.couldNotDismissProposal }); return; }
      const byId = new Map(rejected.map(item => [item.id, item]));
      deps.setProposals(current => current.flatMap(item => { const updated = byId.get(item.id); if (!updated) return [item]; return ["approved", "rejected", "superseded"].includes(updated.status) ? [] : [updated]; }));
      for (const updated of rejected) recordTodayProposalOutcome({ ownerId: deps.ownerId, id: updated.id, title: updated.title, status: updated.status, updatedAt: updated.updatedAt });
      notifyContextualReviewChanged();
    }).finally(() => { for (const target of targets) pending.proposals.delete(target.id); });
  }
  /** Dismiss: a Proposal is rejected; anything else is recorded as Dismissed, its emails settled, with Undo. */
  function dismiss(target: TodayItemTarget) {
    const { key, card, title, email, proposal } = target;
    if (proposal) return void dismissProposal(proposal);
    const dismissedAt = now().toISOString();
    const item: TodayItem = { key, title, card, emailId: email?.id, emailIds: email ? emailIdsOf(email) : undefined, queue: email ? requestQueueOf(email) : undefined };
    void runTodayInboxChange(mail, applyTodayTransition(changeToday, state => dismissTodayItem(state, item, dismissedAt, { acknowledge: true })));
    const toastId = toasts.toast({
      body: words.dismissedFromToday,
      durationMs: 9000,
      actions: [{ label: words.undo, onClick: () => { void restore(key, dismissedAt); toasts.dismiss(toastId); } }],
    });
  }
  /** The pin button: unpin every alias of the email if any is pinned, otherwise pin the row. */
  function togglePin(target: TodayItemTarget) {
    changeToday(state => toggleTodayItemPin(state, target.key, target.email).state);
  }
  return { done, dismiss, dismissProposal, togglePin, reopen, restore, setTaskCompletion };
}
