import type { Note, NoteType, Workspace } from "./types";
type RequiredBootstrapNote = {
  title: string;
  noteTypes: readonly NoteType[];
};
const REQUIRED_BOOTSTRAP_NOTES: readonly RequiredBootstrapNote[] = [
  { title: "agents.md", noteTypes: ["skill"] }
];
function normalizeNoteTitle(title: string) {
  const normalized = title.trim().toLowerCase();
  return normalized.endsWith(".md") ? normalized : `${normalized}.md`;
}
export function hasBaselineBootstrapNotes(notes: Note[]) {
  return REQUIRED_BOOTSTRAP_NOTES.every((required) =>
    notes.some((note) =>
      normalizeNoteTitle(note.title) === required.title && required.noteTypes.includes(note.noteType)
    )
  );
}
export function isWorkspaceBootstrapReady(workspace: Pick<Workspace, "onboardingComplete" | "notes">) {
  return workspace.onboardingComplete;
}
