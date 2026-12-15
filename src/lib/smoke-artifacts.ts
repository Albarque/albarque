type NoteArtifactLike = {
  title?: string | null;
  noteType?: string | null;
  note_type?: string | null;
  folderPath?: string | null;
  folder_path?: string | null;
  frontmatter?: Record<string, unknown> | null;
  frontmatter_json?: Record<string, unknown> | null;
  tags?: unknown;
  trustState?: string | null;
  trust_state?: string | null;
};
const omr003FolderPath = "Memory/OMR-003";
const omr003Source = "omr-003-smoke";
const omr003TrustStates = new Set(["approved", "working", "candidate", "rejected", "archived"]);
const omr003TitlePattern = /^OMR-003 (approved|working|candidate|rejected|archived) recall [0-9a-f]{8}$/;
export function isOmr003SmokeNoteArtifact(note: NoteArtifactLike) {
  const folderPath = note.folderPath ?? note.folder_path;
  const noteType = note.noteType ?? note.note_type;
  const frontmatter = note.frontmatter ?? note.frontmatter_json ?? {};
  const trustState = note.trustState ?? note.trust_state;
  const titleState = typeof note.title === "string" ? note.title.match(omr003TitlePattern)?.[1] : undefined;

  if (folderPath !== omr003FolderPath) return false;
  if (noteType !== "memory") return false;
  if (frontmatter.source !== omr003Source) return false;
  if (!Array.isArray(note.tags) || !note.tags.some((tag) => tag === "qmd-recall" || tag === "omr-003")) return false;
  if (!titleState) return false;
  if (trustState && (!omr003TrustStates.has(trustState) || trustState !== titleState)) return false;

  return true;
}
