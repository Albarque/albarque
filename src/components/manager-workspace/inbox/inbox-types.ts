export type InlineEmailPanel = "manual_reply" | "auto_draft" | "forward";
export type CompactInboxAction = "reply" | "reply_all" | "forward" | "move" | "more" | "details" | "danger" | "work"
  // Requested by keyboard shortcuts; the reading pane runs its own Mark menu item for each.
  | "flag" | "read_state" | "snooze" | "mute";
export type InboxBulkSelection =
  | { mode: "ids"; ids: Set<string> }
  | { mode: "query"; excludedIds: Set<string> };
export function cloneInboxBulkSelection(
  selection: InboxBulkSelection,
): InboxBulkSelection {
  return selection.mode === "query"
    ? { mode: "query", excludedIds: new Set(selection.excludedIds) }
    : { mode: "ids", ids: new Set(selection.ids) };
}
