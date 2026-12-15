import { isReservedNoteTitle } from "./notes";
import { isOmr003SmokeNoteArtifact } from "./smoke-artifacts";
import type { Note } from "./types";
export type LibraryState = {
  revision: number;
  pinned: boolean;
  collections: string[];
  relevantDate?: string;
  archived: boolean;
};
export const initialLibraryState: LibraryState = { revision: 0, pinned: false, collections: [], archived: false };
export type LibraryTarget = { kind: "note" | "file" | "creation"; id: string; revision: number };
export type LibraryAction =
  | { action: "archive" | "restore" | "pin" | "unpin" }
  | { action: "add" | "remove" | "date"; value: string };
export type LibraryChange = LibraryTarget & LibraryAction;
export type LibraryResult = { library: LibraryState; trustState?: Note["trustState"] };
export function libraryState(row: {
  library_revision?: number;
  library_pinned?: boolean;
  library_collections?: string[];
  library_date?: string | null;
  library_archived?: boolean;
  library_archived_from?: string | null;
  trust_state?: string;
}): LibraryState {
  return {
    revision: row.library_revision ?? 0,
    pinned: row.library_pinned ?? false,
    collections: row.library_collections ?? [],
    relevantDate: row.library_date ?? undefined,
    archived: row.library_archived ?? (row.trust_state === "archived" && !!row.library_archived_from),
  };
}
// Archive is deliberately distinct from the older Delete operation.
export function isLibraryNote(note: Pick<Note, "title" | "folderPath" | "noteType" | "trustState" | "library">) {
  return (note.trustState === "working" || note.trustState === "approved" ||
      (note.trustState === "archived" && note.library?.archived))
    && !isReservedNoteTitle(note.title) && !isOmr003SmokeNoteArtifact(note)
    && !["identity", "soul", "index", "skill", "archive", "memory"].includes(note.noteType)
    && !note.folderPath.startsWith("OpenClaw/_backup_");
}
export function withNoteLibrary(note: Note, result: LibraryResult): Note {
  if ((note.library?.revision ?? 0) >= result.library.revision) return note;
  const trustState = result.trustState ?? note.trustState;
  return {
    ...note, library: result.library, trustState,
    frontmatter: trustState === note.trustState ? note.frontmatter : { ...note.frontmatter, trustState },
  };
}
