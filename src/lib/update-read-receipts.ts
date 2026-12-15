import type { UpdatesTransport } from "@/lib/product-transport/types";
import { announceChange } from "@/lib/change-events";
const pending = new Map<string, Promise<void>>();
/** Coalesce concurrent receipts for the exact publication across list and reader. */
export function acknowledgeUpdateRead(updates: Pick<UpdatesTransport, "patch">, ownerId: string, messageId: string): Promise<void> {
  const key = `${ownerId}:${messageId}`;
  const existing = pending.get(key);
  if (existing) return existing;
  const request = updates.patch({ action: "read", messageId }).then(() => {
    if (typeof window !== "undefined") announceChange("updates");
  }).finally(() => { if (pending.get(key) === request) pending.delete(key); });
  pending.set(key, request);
  return request;
}
