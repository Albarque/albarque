"use client";
import { useLocale, useTranslations } from "next-intl";
import { Bell } from "lucide-react";
import { SlideOver } from "@/components/primitives/SlideOver";
import { RELEASE_NOTE_KINDS, localizeReleaseText, releaseNoteUrl, type ReleaseNoteKind, type VisibleReleaseNote } from "@/lib/release-notes";
const groupLabels: Record<ReleaseNoteKind, "groupFeature" | "groupChange" | "groupFix" | "groupSecurity"> = {
  feature: "groupFeature",
  change: "groupChange",
  fix: "groupFix",
  security: "groupSecurity"
};
export type ReleaseNotesSheetProps = {
  open: boolean;
  onClose: () => void;
  notes: VisibleReleaseNote[];
  /** The version to mark New. */
  newVersion?: string | null;
};
export function ReleaseNotesSheet({ open, onClose, notes, newVersion }: ReleaseNotesSheetProps) {
  const t = useTranslations("nav.releaseNotes");
  const tCommon = useTranslations("common");
  const locale = useLocale();

  return (
    <SlideOver
      closeLabel={tCommon("close")}
      description={t("description")}
      onClose={onClose}
      open={open}
      title={t("title")}
    >
      {notes.length === 0 ? (
        <p className="om-release-empty">{t("empty")}</p>
      ) : (
        <ol className="om-release-list">
          {notes.map(note => {
            const releaseUrl = note.date && !note.upcoming ? releaseNoteUrl(note.version) : null;
            const groups = RELEASE_NOTE_KINDS
              .map(kind => ({ kind, lines: note.highlights.filter(item => item.kind === kind) }))
              .filter(group => group.lines.length > 0);
            return (
              <li key={note.version} className="om-release-entry" data-version={note.version}>
                <div className="om-release-meta">
                  <span className="om-release-version">{t("version", { version: note.version })}</span>
                  {note.date && !note.upcoming ? <time dateTime={note.date}>{note.date}</time> : null}
                  {note.upcoming ? (
                    <span className="om-release-kind" data-kind="upcoming">
                      {t(note.upcoming === "preview" ? "inPreview" : "inDev")}
                    </span>
                  ) : null}
                  {newVersion === note.version ? (
                    <span className="om-release-kind" data-kind="new">{t("newBadge")}</span>
                  ) : null}
                </div>
                <p className="om-release-summary">{localizeReleaseText(note.title, locale)}</p>
                {groups.map(group => (
                  <section key={group.kind} className="om-release-group" data-category={group.kind} aria-label={t(groupLabels[group.kind])}>
                    <h3 className="om-release-group-title">{t(groupLabels[group.kind])}</h3>
                    <ul className="om-release-highlights">
                      {group.lines.map((line, index) => <li key={index}>{localizeReleaseText(line.text, locale)}</li>)}
                    </ul>
                  </section>
                ))}
                {releaseUrl ? (
                  <a className="om-release-link" href={releaseUrl} rel="noopener noreferrer" target="_blank">
                    {t("githubLink")}
                  </a>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
    </SlideOver>
  );
}
export function ReleaseNotesBellButton({ hasNew, label, onClick }: { hasNew: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} className="om-icon-button om-release-bell" data-has-new={hasNew || undefined} onClick={onClick}>
      <Bell size={18} aria-hidden />
      {hasNew ? <span aria-hidden="true" className="om-release-bell-dot" /> : null}
    </button>
  );
}
