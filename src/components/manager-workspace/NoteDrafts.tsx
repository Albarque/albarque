"use client";
import { createContext, useContext, useState, type ReactNode } from "react";

function newDrafts() {
  return { bodies: new Map<string, string>(), assisted: new Set<string>() };
}

const NoteDraftContext = createContext<ReturnType<typeof newDrafts> | null>(null);

// Keep unsaved text and its authorship together in memory for this signed-in workspace.
// The owner-keyed parent remounts on account changes. Never write note bodies to browser storage.
export function NoteDraftProvider({ children }: { children: ReactNode }) {
  const [drafts] = useState(newDrafts);
  return <NoteDraftContext.Provider value={drafts}>{children}</NoteDraftContext.Provider>;
}

export function useNoteDrafts() {
  const shared = useContext(NoteDraftContext);
  const [local] = useState(newDrafts);
  return shared ?? local;
}
