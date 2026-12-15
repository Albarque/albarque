export function normalizeEmailAppPassword(value: string) {
  return value.replace(/\s+/g, "");
}
