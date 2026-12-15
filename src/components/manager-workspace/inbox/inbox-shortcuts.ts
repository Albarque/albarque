/**
 * Pure inbox keymap. It decides whether a keydown is an inbox shortcut and which action it names;
 * `use-inbox-shortcuts` attaches it to the document and the inbox supplies the handlers.
 */

export type InboxShortcutAction =
  | "next" | "previous" | "open"
  | "archive" | "trash" | "spam" | "flag" | "markRead" | "markUnread" | "snooze" | "mute"
  | "reply" | "replyAll" | "forward" | "compose"
  | "select" | "search" | "help";
/**
 * A handler returns `false` when it could not act (no conversation selected, wrong view);
 * the key then keeps its default behaviour. A missing handler means the action is not available
 * yet: its key does nothing and the help dialog leaves it out.
 */
export type InboxShortcutHandlers = Partial<Record<InboxShortcutAction, () => boolean | void>>;
/** The help dialog's rows, in display order. `keys` are shown as typed; "Shift+I" renders as two keys. */
export const INBOX_SHORTCUTS: readonly { action: InboxShortcutAction; keys: readonly string[] }[] = [
  { action: "next", keys: ["j"] },
  { action: "previous", keys: ["k"] },
  { action: "open", keys: ["Enter", "o"] },
  { action: "archive", keys: ["e"] },
  { action: "trash", keys: ["#"] },
  { action: "spam", keys: ["!"] },
  { action: "flag", keys: ["s"] },
  { action: "markRead", keys: ["Shift+I"] },
  { action: "markUnread", keys: ["Shift+U"] },
  { action: "snooze", keys: ["b"] },
  { action: "mute", keys: ["m"] },
  { action: "reply", keys: ["r"] },
  { action: "replyAll", keys: ["a"] },
  { action: "forward", keys: ["f"] },
  { action: "compose", keys: ["c"] },
  { action: "select", keys: ["x"] },
  { action: "search", keys: ["/"] },
  { action: "help", keys: ["?"] },
];
const LETTERS: Record<string, { plain?: InboxShortcutAction; shift?: InboxShortcutAction }> = {
  j: { plain: "next" }, k: { plain: "previous" }, o: { plain: "open" },
  e: { plain: "archive" }, s: { plain: "flag" }, b: { plain: "snooze" }, m: { plain: "mute" },
  i: { shift: "markRead" }, u: { shift: "markUnread" },
  r: { plain: "reply" }, a: { plain: "replyAll" }, f: { plain: "forward" },
  c: { plain: "compose" }, x: { plain: "select" },
};
/** Symbols need Shift on most layouts but not all, so Shift is not checked for them. */
const SYMBOLS: Record<string, InboxShortcutAction> = { "#": "trash", "!": "spam", "/": "search", "?": "help" };
/** Only these may auto-repeat while held; holding `e` must not archive a run of conversations. */
const REPEATABLE = new Set<InboxShortcutAction>(["next", "previous"]);
export type ShortcutKeyEvent = {
  key: string;
  code?: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  defaultPrevented: boolean;
  target: EventTarget | null;
};
const EDITABLE = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";
const INTERACTIVE = "button, a[href], summary, [role='button'], [role='link'], [role='menuitem']";
/** Any of these open means focus belongs to a layer above the inbox. */
export const INBOX_SHORTCUT_OVERLAYS = "dialog[open], [role='dialog'][aria-modal='true'], [role='alertdialog'], [role='menu']";
function asElement(target: EventTarget | null): Element | null {
  return target && typeof (target as Element).closest === "function" ? target as Element : null;
}
/** True when the key belongs to text entry: an input, textarea, select or contenteditable. */
export function isEditableTarget(target: EventTarget | null) {
  const element = asElement(target);
  if (!element) return false;
  if ((element as HTMLElement).isContentEditable) return true;
  return Boolean(element.closest(EDITABLE));
}
/** True while a dialog, menu or sheet is open anywhere in the document. Hidden menus do not count. */
export function isOverlayOpen(root: ParentNode | null | undefined = typeof document === "undefined" ? null : document) {
  if (!root) return false;
  return [...root.querySelectorAll(INBOX_SHORTCUT_OVERLAYS)].some(element => !element.closest("[hidden]"));
}
/** The key's letter, falling back to the physical key so non-Latin layouts still reach j/k. */
function letterOf(event: ShortcutKeyEvent) {
  const key = event.key.length === 1 ? event.key.toLowerCase() : "";
  if (/^[a-z]$/.test(key)) return key;
  const physical = /^Key([A-Z])$/.exec(event.code ?? "");
  return key && physical ? physical[1].toLowerCase() : "";
}
/**
 * Names the inbox action for a keydown, or null when the key is not a shortcut or must be left alone:
 * text entry, IME composition, an earlier handler, Ctrl/Alt/Meta, an open overlay, or auto-repeat
 * of anything but j/k.
 */
export function resolveInboxShortcut(event: ShortcutKeyEvent, overlayOpen = false): InboxShortcutAction | null {
  if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.key === "Process") return null;
  if (event.ctrlKey || event.altKey || event.metaKey) return null;
  if (overlayOpen || isEditableTarget(event.target)) return null;
  let action: InboxShortcutAction | null = null;
  if (event.key === "Enter") {
    // A focused button or link already acts on Enter.
    if (event.shiftKey || asElement(event.target)?.closest(INTERACTIVE)) return null;
    action = "open";
  } else if (SYMBOLS[event.key]) {
    action = SYMBOLS[event.key];
  } else {
    const binding = LETTERS[letterOf(event)];
    action = (event.shiftKey ? binding?.shift : binding?.plain) ?? null;
  }
  if (action && event.repeat && !REPEATABLE.has(action)) return null;
  return action;
}
/**
 * Runs the handler for a keydown. Prevents the default only when a handler acted, so an
 * unavailable action (such as `m` before mute exists) leaves the key untouched.
 */
export function handleInboxShortcutEvent(
  event: ShortcutKeyEvent & { preventDefault(): void },
  handlers: InboxShortcutHandlers,
  overlayOpen: () => boolean = () => isOverlayOpen(),
): InboxShortcutAction | null {
  const action = resolveInboxShortcut(event);
  if (!action) return null;
  const handler = handlers[action];
  if (!handler || overlayOpen()) return null;
  if (handler() === false) return null;
  event.preventDefault();
  return action;
}
/** The help rows for the actions this inbox can run right now. */
export function availableInboxShortcuts(handlers: InboxShortcutHandlers) {
  return INBOX_SHORTCUTS.filter(entry => typeof handlers[entry.action] === "function");
}
/** The next or previous conversation id from the current one; starts at the first when none is current. */
export function adjacentConversationId(orderedIds: readonly string[], currentId: string | null | undefined, step: 1 | -1) {
  if (!orderedIds.length) return null;
  const index = currentId ? orderedIds.indexOf(currentId) : -1;
  if (index < 0) return orderedIds[0];
  return orderedIds[Math.min(orderedIds.length - 1, Math.max(0, index + step))];
}
/** DOM id for a list row, used by the listbox's `aria-activedescendant`. */
export function inboxRowDomId(messageId: string) {
  return `inbox-row-${messageId}`;
}
