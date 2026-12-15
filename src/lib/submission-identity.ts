/**
 * Idempotent submission identity. A request whose answer was lost must be retried under the same
 * request ID, never as a second request: the server uses the ID to recognise a repeat. So an
 * unconfirmed submission keeps its ID for as long as the same thing is submitted, and gets a fresh
 * one as soon as it is something else. Optionally the identity survives a reload through
 * `sessionStorage`; storage is best effort, and an unreadable or unrelated entry is ignored.
 */

type Held = { id: string; signature: string };
export function createSubmissionIdentities(newId: () => string = () => crypto.randomUUID()) {
  const held = new Map<string, Held>();

  const read = (durable: string, signature: string): Held | undefined => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(durable) ?? "null");
      if (saved?.signature === signature && typeof saved.id === "string") return { id: saved.id, signature };
    } catch { /* Storage is optional. */ }
    return undefined;
  };
  const write = (durable: string, identity: Held) => {
    try { sessionStorage.setItem(durable, JSON.stringify(identity)); } catch { /* The in-memory identity remains. */ }
  };

  return {
    /**
     * The request ID for submitting `signature` in `scope`: the one already held if it is for the same
     * signature (in memory, else in `durable` storage), otherwise a new one. A `durable` key also saves it.
     */
    identify(scope: string, signature: string, durable?: string): string {
      let current = held.get(scope);
      if (!current && durable) current = read(durable, signature);
      if (!current || current.signature !== signature) current = { id: newId(), signature };
      held.set(scope, current);
      if (durable) write(durable, current);
      return current.id;
    },
    /** The identity held for `scope`, if any. */
    peek(scope: string): Held | undefined {
      return held.get(scope);
    },
    /** Also hold `from`'s identity under `to`, for a scope that is renamed once its conversation exists. */
    share(from: string, to: string) {
      const current = held.get(from);
      if (current) held.set(to, current);
    },
    /** Save the identity held for `scope` so that a reload can retry it. */
    keep(scope: string, durable: string) {
      const current = held.get(scope);
      if (current) write(durable, current);
    },
    /** The request was accepted: forget it, in memory and in `durable` storage. */
    settle(scopes: string | string[], durable?: string) {
      for (const scope of Array.isArray(scopes) ? scopes : [scopes]) held.delete(scope);
      if (durable) { try { sessionStorage.removeItem(durable); } catch { /* Nothing to remove. */ } }
    },
  };
}
