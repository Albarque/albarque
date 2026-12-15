/** Only legacy presentation routes retire; persisted records remain available. */
export function retiredWorkDestination(query: string) {
  const params = new URLSearchParams(query);
  const view = params.get("view");
  params.delete("view");
  params.delete("legacy");
  if (view === "calendar") return `/calendar${params.size ? "?" + params : ""}`;
  if (view === "notes") return "/knowledge?view=notes";
  return "/projects";
}
