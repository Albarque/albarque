const unavailableDomainValues = new Set(["none", "null", "unknown"]);
export function normalizeEmailDomain(value?: string | null) {
  const normalized = value?.trim().toLowerCase().replace(/^[.@]+|[>),;]+$/g, "");
  if (!normalized || unavailableDomainValues.has(normalized)) return undefined;
  return normalized;
}
