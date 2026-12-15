export function normalizeEmailAddress(email: string | null | undefined) {
  return (email ?? "").trim().toLowerCase();
}
export function isValidEmailAddress(email: string) {
  // Same rule as /^[^\s@]+@[^\s@]+\.[^\s@]+$/, without the backtracking:
  // no spaces, one "@" with text before it, and a dot after it with text on each side.
  if (/\s/.test(email)) return false;
  const parts = email.split("@");
  if (parts.length !== 2 || !parts[0]) return false;
  return parts[1].slice(1, -1).includes(".");
}
export function workspaceStorageKeyForUser(userId: string) {
  return `albarque.workspace.v1.${userId}`;
}
