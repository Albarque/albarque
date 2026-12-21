import { createHash } from "node:crypto";
/**
 * A UUID-shaped id derived from its parts. Parallel requests and retries that
 * name the same thing get the same id, so their writes converge on one row.
 */
export function stableUuid(parts: readonly unknown[]) {
  const hex = createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), "8" + hex.slice(13, 16), "a" + hex.slice(17, 20), hex.slice(20, 32)].join("-");
}
