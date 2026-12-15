import type { WorkspaceTask, WorkspaceCalendarItem } from "./types";
import { type NoteAction } from "./note-actions";
export type LinkedAction = { task: WorkspaceTask } | { event: WorkspaceCalendarItem };
export type Passage = { start: number; end: number };
export type NoteEdit = { start: number; original: string; replacement: string };
export type NoteTurn = {
  id: string;
  question: string;
  answer: string;
  edit?: NoteEdit;
  action?: NoteAction;
  status: "answer" | "pending" | "applied" | "dismissed" | "stale" | "linked";
};
export type NoteThread = {
  revision: number;
  updatedAt: string;
  title: string;
  bodyMd: string;
  turns: NoteTurn[];
  before?: number;
  follow: "off" | "on" | "unavailable" | "full";
  generation: string | null;
  saved?: { assistedLines: number[] };
  linked?: LinkedAction;
};
export type NoteRequest = { noteId: string; revision: number } & (
  | { action: "ask"; id: string; question: string; locale: string; selection?: Passage; timeZone?: string }
  | { action: "approve_action"; id: string; draft: NoteAction }
  | { action: "approve" | "dismiss"; id: string }
  | { action: "follow"; enabled: boolean; generation: string }
);
export type NoteConversationApi = {
  read(noteId: string, signal: AbortSignal, before?: number): Promise<NoteThread>;
  send(input: NoteRequest, signal: AbortSignal): Promise<NoteThread>;
};
