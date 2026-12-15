import type { UpdateSourceType } from "./manual-updates-policy";
import type { Localized } from "./extensions/manifest";
export type DiscoverySource = UpdateSourceType | "file" | `extension:${string}` | `feature:${string}`;
export type DiscoveryOption = { source: DiscoverySource; name?: Localized; creations?: false };
export type DiscoveryExcerpt = {
  source: DiscoverySource;
  revision: string;
  title: string;
  text: string;
  photo: boolean;
};
export type DiscoveryRecordRef = { source: "email" | "calendar"; id: string };
export type DiscoveryRecord = DiscoveryRecordRef & { title: string };
export type DiscoverySelection = { revision: string; includePhoto: boolean };
export type DiscoveryRequest =
  | { action: "options" }
  | { action: "review"; sources: DiscoverySource[]; records?: DiscoveryRecordRef[] }
  | { action: "find_records"; query: string }
  | { action: "preview"; sources: DiscoverySource[]; selected: DiscoverySelection[]; locale: "en" | "ja" | "zh-CN"; records?: DiscoveryRecordRef[] };
export const discoveryLimits = { sources: 8, excerpts: 12, perSource: 3, characters: 1000, photos: 2, photoBytes: 4 * 1024 * 1024 };
export type DiscoveryReview = { excerpts: DiscoveryExcerpt[]; unavailable: DiscoverySource[] };
export type DiscoveryTicket = { evidenceKey: string; day: string; expires: number; signature: string; batch?: string; targetId?: string; revision?: number };
export type DiscoveryApproval = {
  action: "approve_note"; preview: Extract<DiscoveryRequest, { action: "preview" }>;
  ticket: DiscoveryTicket; title: string; bodyMd: string;
};
export type DiscoveryReceipt = { id: string; alreadySaved: boolean; differs: boolean; appended?: boolean };
export type DiscoveryReminder = { token: string; until: number };
export type DiscoveryIdea = {
  reminder?: DiscoveryReminder;
  noteReview?: DiscoveryTicket;
  creationReview?: string;
  creationRevisions?: string[];
  work?: { id: string; title: string; revision: number; libraryRevision: number };
  revisited?: { title: string; at: number };
  target?: { id: string; revision: number; title: string; addition: string };
  kind: "question" | "suggestion" | "update" | "conflict" | "creation";
  evidenceKey: string;
  repeatKey?: string;
  proposal: string;
  why: string;
  missing: string | null;
  citations: { number: number; source: DiscoverySource; title: string; quote: string; photo: boolean; context?: "change" | "history" }[];
};
export type DiscoveryDecision = { kind: "quiet" } | (DiscoveryIdea & { alternatives?: DiscoveryIdea[] });
export type DiscoveryWatch = {
  generation: string | null;
  sources: DiscoverySource[];
  state: "off" | "active" | "paused" | "unavailable" | "retry";
  keys: string[];
  repeatKeys?: Record<string, string>;
  reminderKeys?: Record<string, string>;
  history?: boolean;
  revisits?: boolean;
  revisitPending?: boolean;
  attempts24h?: number;
};
export type WatchChange = {
  action: "configure_watch"; generation: string | null; sources: DiscoverySource[]; locale: "en" | "ja" | "zh-CN";
  history?: boolean;
  revisits?: boolean;
};
export type WatchPreview = { preview: DiscoveryApproval["preview"]; decision: DiscoveryDecision };
export type DiscoveryTransport = {
  watch(signal: AbortSignal): Promise<DiscoveryWatch>;
  configureWatch(request: WatchChange, signal: AbortSignal): Promise<DiscoveryWatch>;
  openWatch(signal: AbortSignal): Promise<WatchPreview>;
  approveNote(request: DiscoveryApproval, signal: AbortSignal): Promise<DiscoveryReceipt>;
  options(signal: AbortSignal): Promise<DiscoveryOption[]>;
  findRecords?(query: string, signal: AbortSignal): Promise<DiscoveryRecord[]>;
  review(sources: DiscoverySource[], signal: AbortSignal, records?: DiscoveryRecordRef[]): Promise<DiscoveryReview>;
  preview(request: Extract<DiscoveryRequest, { action: "preview" }>, signal: AbortSignal): Promise<DiscoveryDecision>;
};
