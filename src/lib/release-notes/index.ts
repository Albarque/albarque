import ledger from "./ledger.json";
/**
 * Release notes ship inside the app (ledger.json), so they work offline and
 * match the installed version. See docs/maintenance/releases.md.
 */
export const RELEASE_NOTE_KINDS = ["feature", "change", "fix", "security"] as const;
export type ReleaseNoteKind = (typeof RELEASE_NOTE_KINDS)[number];
export const RELEASE_NOTE_LOCALES = ["en", "zh-CN", "ja"] as const;
export type LocalizedText = Record<(typeof RELEASE_NOTE_LOCALES)[number], string>;
export type ReleaseNote = {
  /** A plain version such as 0.1.6; previews and dev builds read the notes of the version they lead to. */
  version: string;
  /** The stable release date (YYYY-MM-DD), or null while the version is still being built. */
  date: string | null;
  title: LocalizedText;
  highlights: { kind: ReleaseNoteKind; text: LocalizedText }[];
};
export type VisibleReleaseNote = ReleaseNote & {
  /** In this preview or dev build, ahead of the stable release. */
  upcoming: "preview" | "dev" | null;
};
export const RELEASE_NOTES = ledger.releases as ReleaseNote[];
type ParsedVersion = { core: [number, number, number]; pre: string | null };
export function parseVersion(version: string | null | undefined): ParsedVersion | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(version?.trim() ?? "");
  if (!match) return null;
  return { core: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] ?? null };
}
function compareCore(a: ParsedVersion["core"], b: ParsedVersion["core"]) {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}
/** The channel a version was built for, as desktop/updates.mjs names it. */
export function releaseChannelOf(version: string): "stable" | "preview" | "dev" {
  const pre = parseVersion(version)?.pre;
  if (!pre) return "stable";
  const id = pre.split(".")[0];
  return id === "dev" || id === "test" ? "dev" : "preview";
}
/**
 * The notes this copy can show, newest first: every version up to the
 * installed one. A preview or dev build also shows the notes of the version
 * it leads to (0.2.0-beta.1 and 0.2.0-dev.42 show 0.2.0), marked upcoming.
 */
export function visibleReleaseNotes(installedVersion: string | null | undefined, notes: ReleaseNote[] = RELEASE_NOTES): VisibleReleaseNote[] {
  const installed = parseVersion(installedVersion);
  if (!installed) return notes.filter(note => note.date !== null).map(note => ({ ...note, upcoming: null }));
  const channel = installed.pre ? releaseChannelOf(installedVersion!) : "stable";
  return notes.flatMap<VisibleReleaseNote>(note => {
    const parsed = parseVersion(note.version);
    if (!parsed) return [];
    const order = compareCore(parsed.core, installed.core);
    if (order < 0 || (order === 0 && channel === "stable")) return [{ ...note, upcoming: null }];
    if (order === 0) return [{ ...note, upcoming: channel === "preview" ? "preview" : "dev" }];
    return [];
  });
}
/**
 * Names what the newest visible note says, so a note that gains a highlight
 * during a preview or dev cycle opens again.
 */
export function releaseNotesKey(notes: VisibleReleaseNote[]): string | null {
  const newest = notes[0];
  return newest ? `${newest.version}:${newest.highlights.length}` : null;
}
export function localizeReleaseText(text: LocalizedText, locale: string): string {
  return (locale === "zh-CN" || locale === "ja" ? text[locale] : null) || text.en;
}
export function releaseNoteUrl(version: string) {
  // The public release feed starts at 0.2.0. Earlier notes shipped in-app only.
  const parsed = parseVersion(version);
  if (!parsed || parsed.pre || compareCore(parsed.core, [0, 2, 0]) < 0) return null;
  return `https://github.com/Albarque/albarque/releases/tag/${parsed.core.join(".")}`;
}
/** The version this build was made as (next.config.mjs reads package.json). */
export const INSTALLED_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? "";
