/** Only known source destinations become links. Chat/calendar evidence must
 * never be misrouted to the email reader merely because it has an ID. */
export function memoryEvidenceHref(source: { sourceId?: string; sourceType: string }) {
  if (!source.sourceId) return undefined;
  if (source.sourceType === "note") return "/knowledge?view=notes";
  if (["gmail", "outlook", "email"].includes(source.sourceType)) return "/inbox?message=" + encodeURIComponent(source.sourceId);
  return undefined;
}
