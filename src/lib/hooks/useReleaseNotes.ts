"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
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
export function useReleaseNotes(installedVersion: string = INSTALLED_VERSION): ReleaseNotesState {
  const notes = useMemo(() => visibleReleaseNotes(installedVersion), [installedVersion]);
  const latestKey = releaseNotesKey(notes);
  // undefined until storage is read after mount, so nothing opens during hydration.
  const [seenKey, setSeenKey] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    try { setSeenKey(window.localStorage.getItem(RELEASE_NOTES_SEEN_KEY)); } catch { setSeenKey(null); }
  }, []);

  const markSeen = useCallback(() => {
    if (!latestKey) return;
    try { window.localStorage.setItem(RELEASE_NOTES_SEEN_KEY, latestKey); } catch { /* storage off: shown again next time */ }
    setSeenKey(latestKey);
  }, [latestKey]);

  const hasNew = seenKey !== undefined && latestKey !== null && latestKey !== seenKey;
  return { notes, newVersion: hasNew ? notes[0]?.version ?? null : null, hasNew, markSeen };
}
