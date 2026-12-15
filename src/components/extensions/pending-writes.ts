import { isLocalMode } from "@/lib/local-user";
/**
 * Writes that must outlive a view's reload (a meal batch that may have been partly saved, the last
 * water entry to undo). They belong to the account that made them, so they are dropped as soon as a
 * different account (or none) is signed in, and never sent under another account's session.
 */
export const pendingBatches = new Map<string, { key: string; id: string; items: Record<string, unknown>[]; problem: string | null }>();
type UndoScope = Map<string, { id: string; amount: number }>;
const localUndo: UndoScope = new Map();
let hostedUndo: UndoScope | null = null;
/** The map identity is the account epoch: even signing back into the same account gets a fresh map. */
export function currentUndoScope() {
  return isLocalMode() ? localUndo : hostedUndo;
}
let owner: string | null | undefined;
/** Call whenever the signed-in account is known or changes; anything kept for another account is dropped. */
export function forgetPendingWritesUnlessOwnedBy(userId: string | null | undefined) {
  const nextOwner = userId ?? null;
  if (owner === nextOwner) return;
  pendingBatches.clear();
  hostedUndo?.clear();
  hostedUndo = nextOwner === null ? null : new Map();
  owner = nextOwner;
}
