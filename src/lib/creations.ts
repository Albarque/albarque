import { apiGet, apiSend } from "./api/client";
import type { LibraryState } from "./knowledge-library";
import { isDailyNoteDate } from "./notes";
export const creationLayouts = ["book", "timeline", "map", "cards"] as const;
export type Layout = typeof creationLayouts[number];
export type Reference = { provider: string; id: string; stamp: string; photo: boolean };
export type Choice = { ref: Reference; title: string; date: string; text: string; hasPhoto: boolean };
export type SourceInfo = {
  title: string; changed: boolean; image?: string;
  pins: { label: string; lat: number; lon: number }[];
};
export type CreationPage = { source: number; heading: string; date: string; text: string };
export type CreationDocument = { layout: Layout; title: string; intro: string; pages: CreationPage[] };
export type CreationSummary = {
  id: string; title: string; layout: Layout; revision: number; author: "user" | "agent";
  created: string; modified: string; library: LibraryState; count: number;
};
export type Edition = { revision: number; saved: string; exported: boolean };
export type ExportEntry = { id: string; title: string; revision: number; exported: string };
export type Creation = {
  document: CreationDocument; sources: SourceInfo[]; refs: Reference[]; id: string;
  revision: number; current: number; libraryRevision: number; editions: Edition[]; ticket?: string;
  follow?: { generation: string; enabled: boolean };
  update?: { revision: number; previous: CreationPage[]; changed: number[] };
};
export type NewCreation = { action: "prepare"; refs: Reference[]; locale: string; review?: string; prompt?: string };
export type SaveCreation = { action: "save"; id: string; document: CreationDocument; revision: number; libraryRevision: number; restore?: number; ticket?: string };
export type CreationTransport = {
  list(signal?: AbortSignal): Promise<{ items: CreationSummary[] }>;
  exports(signal: AbortSignal): Promise<{ files: ExportEntry[] }>;
  choices(from: string, to: string, signal: AbortSignal): Promise<{ choices: Choice[] }>;
  todaySources(review: string, signal: AbortSignal): Promise<{ choices: Choice[] }>;
  open(id: string, revision: number | undefined, signal: AbortSignal): Promise<Creation>;
  follow?(id: string, revision: number, libraryRevision: number, generation: string, enabled: boolean, signal: AbortSignal, edition?: number): Promise<Creation>;
  check(id: string, revision: number, libraryRevision: number, ticket: string | undefined, signal: AbortSignal, edition?: number): Promise<{ stale: boolean; sources: SourceInfo[] }>;
  write(input: NewCreation | SaveCreation, signal: AbortSignal): Promise<Creation>;
  export(id: string, revision: number, signal: AbortSignal): Promise<{ html: string }>;
};
const path = "/api/knowledge/creations";
export const httpCreations: CreationTransport = {
  list: async () => ({items:[]}),
  exports: async () => ({files:[]}),
  choices: (from, to, signal) => apiSend(path, "POST", { action: "choices", from, to }, undefined, { signal }),
  todaySources: (review, signal) => apiSend(path, "POST", { action: "today_sources", review }, undefined, { signal }),
  open: (id, revision, signal) => apiSend(path, "POST", { action: "open", id, revision }, undefined, { signal }),
  follow: (id, revision, libraryRevision, generation, enabled, signal) =>
    apiSend(path, "POST", { action: "follow", id, revision, libraryRevision, generation, enabled }, undefined, { signal }),
  check: (id, revision, libraryRevision, ticket, signal, edition) =>
    apiSend(path, "POST", { action: "check", id, revision, libraryRevision, ticket, edition }, undefined, { signal }),
  write: (input, signal) => apiSend(path, "POST", input, undefined, { signal }),
  export: (id, revision, signal) => apiSend(path, "POST", { action: "export", id, revision }, undefined, { signal }),
};
export function validDocument(input: unknown, count: number): input is CreationDocument {
  const d = input as CreationDocument;
  const text = (s: unknown, max: number) => typeof s === "string" && !s.includes("\0") && s.length <= max;
  const seen = new Set<number>();
  return !!d && Object.keys(d).sort().join() === "intro,layout,pages,title" &&
    creationLayouts.includes(d.layout) && text(d.title, 140) && !!d.title.trim() && text(d.intro, 2000) &&
    Array.isArray(d.pages) && d.pages.length === count && count > 0 && count <= 12 && d.pages.every(p => {
      if (!p || Object.keys(p).sort().join() !== "date,heading,source,text" || !Number.isInteger(p.source) ||
          p.source < 1 || p.source > count || seen.has(p.source)) return false;
      seen.add(p.source);
      return text(p.heading, 160) && !!p.heading.trim() && text(p.text, 8000) && (p.date === "" || isDailyNoteDate(p.date));
    });
}
