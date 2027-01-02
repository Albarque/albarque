"use client";
import { useBrowserState } from "@/lib/use-render-inputs";
import { useCallback, useMemo } from "react";
import { INSTALLED_VERSION, releaseNotesKey, visibleReleaseNotes, type VisibleReleaseNote } from "@/lib/release-notes";
/** Every channel opens the same data folder, so one copy's "seen" covers the others. */
export const RELEASE_NOTES_SEEN_KEY = "albarque.releaseNotes.seen";
export type ReleaseNotesState = {
  notes: VisibleReleaseNote[];
  /** The newest version shown, when its notes haven't been read on this device. */
  newVersion: string | null;
  hasNew: boolean;
  markSeen: () => void;
};
/**
 * Someone who has just set the app up has no earlier version to compare with, so
 * the notes start with the next update instead of opening over their first screen.
 */
export function startReleaseNotes(installedVersion: string = INSTALLED_VERSION) {
  const key = releaseNotesKey(visibleReleaseNotes(installedVersion));
  try {
    if (key && window.localStorage.getItem(RELEASE_NOTES_SEEN_KEY) === null) window.localStorage.setItem(RELEASE_NOTES_SEEN_KEY, key);
  } catch { /* storage off: the notes open once */ }
}
export function useReleaseNotes(installedVersion: string = INSTALLED_VERSION): ReleaseNotesState {
  const notes = useMemo(() => visibleReleaseNotes(installedVersion), [installedVersion]);
  const latestKey = releaseNotesKey(notes);
  // undefined until storage is read after mount, so nothing opens during hydration.
  const [seenKey, setSeenKey] = useBrowserState<string | null | undefined>(undefined, () => {
    try { return window.localStorage.getItem(RELEASE_NOTES_SEEN_KEY); } catch { return null; }
  });

  const markSeen = useCallback(() => {
    if (!latestKey) return;
    try { window.localStorage.setItem(RELEASE_NOTES_SEEN_KEY, latestKey); } catch { /* storage off: shown again next time */ }
    setSeenKey(latestKey);
  }, [latestKey, setSeenKey]);

  const hasNew = seenKey !== undefined && latestKey !== null && latestKey !== seenKey;
  return { notes, newVersion: hasNew ? notes[0]?.version ?? null : null, hasNew, markSeen };
}
