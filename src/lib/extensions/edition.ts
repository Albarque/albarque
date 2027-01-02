import type { ExtensionManifest } from "./manifest";
/** What an extension's `skill` says in an edition without an assistant: people fill it in by hand. */
export const MANUAL_ENTRY = "Manual entry only.";
/**
 * Whether this edition's assistant works with the extension. Pages use it to
 * leave out switches, reminders and voice input that nothing here would answer.
 */
export function hasAssistant(manifest: Pick<ExtensionManifest, "skill">) {
  return manifest.skill !== MANUAL_ENTRY;
}
