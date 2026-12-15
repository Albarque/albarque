export const EMAIL_SEARCH_PREFIX = "om-search-v1:";
export const MAX_EMAIL_SEARCH_QUERY = 4096;
export const EMAIL_FILE_TYPES = ["all", "pdf", "document", "spreadsheet", "presentation", "image", "text", "archive"] as const;
export type EmailFileType = typeof EMAIL_FILE_TYPES[number];
export type EmailSearchSpec = {
  text: string; from?: string; subject?: string; after?: string; before?: string;
  hasAttachment?: boolean; filename?: string; fileType?: EmailFileType;
  /** One of the provider's own folders or Gmail labels: an email_account_folders id. */
  folder?: string;
};
export function normalizeEmailSearchSpec(value: unknown): EmailSearchSpec | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (Object.keys(v).some(key => !["text", "from", "subject", "after", "before", "hasAttachment", "filename", "fileType", "folder"].includes(key))) return null;
  const string = (key: string, limit: number) => v[key] === undefined ? "" : typeof v[key] === "string" && v[key].length <= limit ? v[key].trim() : null;
  const text = string("text", 300), from = string("from", 160), subject = string("subject", 160), filename = string("filename", 160);
  if (text === null || from === null || subject === null || filename === null) return null;
  if (v.hasAttachment !== undefined && typeof v.hasAttachment !== "boolean") return null;
  if (v.fileType !== undefined && !EMAIL_FILE_TYPES.includes(v.fileType as EmailFileType)) return null;
  if (v.folder !== undefined && (typeof v.folder !== "string" || !/^[0-9a-f-]{36}$/i.test(v.folder))) return null;
  for (const key of ["after", "before"]) if (v[key] !== undefined && (typeof v[key] !== "string" || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d\d:\d\d)$/.test(v[key] as string) || !Number.isFinite(Date.parse(v[key] as string)))) return null;
  for (const key of ["after", "before"]) if (v[key]) {
    const day = (v[key] as string).slice(0, 10);
    if (new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day) return null;
  }
  const after = v.after ? new Date(v.after as string).toISOString() : undefined;
  const before = v.before ? new Date(v.before as string).toISOString() : undefined;
  if (after && before && Date.parse(after) >= Date.parse(before)) return null;
  return { text, ...(from ? { from } : {}), ...(subject ? { subject } : {}), ...(after ? { after } : {}), ...(before ? { before } : {}), ...(v.hasAttachment ? { hasAttachment: true } : {}), ...(filename ? { filename } : {}), ...(v.fileType && v.fileType !== "all" ? { fileType: v.fileType as EmailFileType } : {}), ...(v.folder ? { folder: (v.folder as string).toLowerCase() } : {}) };
}
export function decodeEmailSearch(query: string): { structured: boolean; spec: EmailSearchSpec } | null {
  if (query.length > MAX_EMAIL_SEARCH_QUERY) return null;
  if (!query.startsWith(EMAIL_SEARCH_PREFIX)) return query.startsWith("om-search-v") ? null : { structured: false, spec: { text: query.trim().slice(0, 120) } };
  try {
    const encoded = query.slice(EMAIL_SEARCH_PREFIX.length).replace(/-/g, "+").replace(/_/g, "/");
    const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
    const spec = normalizeEmailSearchSpec(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
    return spec ? { structured: true, spec } : null;
  } catch { return null; }
}
export function encodeEmailSearch(input: EmailSearchSpec) {
  const spec = normalizeEmailSearchSpec(input);
  if (!spec) throw new Error("Invalid search conditions.");
  if (!spec.text && Object.keys(spec).length === 1) return "";
  const bytes = new TextEncoder().encode(JSON.stringify(spec));
  const encoded = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const result = EMAIL_SEARCH_PREFIX + encoded;
  if (result.length > MAX_EMAIL_SEARCH_QUERY) throw new Error("Search conditions are too long.");
  return result;
}
export function localDateBoundary(day: string, endInclusive = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const date = new Date(`${day}T00:00:00`);
  if (!Number.isFinite(date.getTime()) || localDateValue(date.toISOString()) !== day) return undefined;
  if (endInclusive) date.setDate(date.getDate() + 1);
  return date.toISOString();
}
export function localDateValue(iso?: string, endExclusive = false) {
  if (!iso || !Number.isFinite(Date.parse(iso))) return "";
  const date = new Date(iso);
  if (endExclusive) date.setTime(date.getTime() - 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
