"use client";
import { useEffect, useMemo } from "react";
import { createWorkspacePersistence } from "@/lib/workspace-persistence";
export function useWorkspacePersistence(userId: string) {
  const persistence = useMemo(() => createWorkspacePersistence(userId), [userId]);
  useEffect(() => {
    const flush = () => { persistence.flush(); };
    const hidden = () => { if (document.hidden) flush(); };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", hidden);
      flush();
    };
  }, [persistence]);
  return persistence;
}
