import type { ProposedWorkspaceMutation } from "./types";
const demoChatBody =
  "Good morning. I found two sponsor conversations worth reviewing. Fenty needs a reply draft, and one older campaign needs a usage-rights follow-up.";
export const legacyDemoFolderSeedIds = ["folder-partners", "folder-playbook"];
const legacyDemoNoteIds = ["note-fenty-brand", "note-rate-floor", "note-daily-inbox"];
export const legacyDemoSourceRefLabels = ["Gmail: Fenty Beauty inquiry", "Chat: rate preference"];
export const legacyDemoSessionItemTitles = [
  "Fenty needs reply draft",
  "Fenty Beauty inquiry",
  "Dormant skincare follow-up",
  "Usage rights rule"
];
export const legacyDemoChatBodies = [demoChatBody];
export function isLegacyDemoMutation(mutation: ProposedWorkspaceMutation) {
  if (mutation.kind === "create_folder") {
    return mutation.path.startsWith("My sponsor partners/") || mutation.path.startsWith("My deal playbook/");
  }

  if (mutation.kind === "create_note") {
    return isLegacyDemoNote(mutation.id, mutation.title, mutation.folderPath);
  }

  return mutation.kind === "update_session" && legacyDemoSessionItemTitles.includes(mutation.title);
}
function isLegacyDemoNote(id: string, title: string, folderPath: string) {
  return (
    legacyDemoNoteIds.includes(id) ||
    title === "Fenty Beauty" ||
    folderPath.startsWith("My sponsor partners/Fenty Beauty") ||
    folderPath.startsWith("My deal playbook/")
  );
}
