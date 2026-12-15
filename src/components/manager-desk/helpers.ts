import { isOmr003SmokeNoteArtifact } from "@/lib/smoke-artifacts";
import type { Note } from "@/lib/types";
export function visibleUserNotes(notes: Note[]) {
  return notes.filter(
    (note) =>
      ![
        "AGENTS.md",
        "IDENTITY.md",
        "SOUL.md",
        "USER.md",
        "TOOLS.md",
        "HEARTBEAT.md",
        "MEMORY.md",
        "INDEX.md",
      ].includes(note.title) && !isOmr003SmokeNoteArtifact(note),
  );
}
export function formatRelativeDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
