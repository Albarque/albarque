"use client";
import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react";
type DraftSnapshot = { key: string; epoch: number; revision: number; value: string };
/** Shared composer ownership: storage is optional; async work may only clear
 * the draft revision it submitted, and may never edit a different scope. */
export function useDurableChatComposer(key: string) {
  const [draft, renderDraft] = useState("");
  const draftRef = useRef("");
  const scope = useRef({ key, epoch: 0, revision: 0 });
  const mounted = useRef(true);
  if (scope.current.key !== key) scope.current = { key, epoch: scope.current.epoch + 1, revision: scope.current.revision + 1 };

  const setDraft = useCallback((update: SetStateAction<string>) => {
    if (!mounted.current || scope.current.key !== key) return;
    const value = typeof update === "function" ? update(draftRef.current) : update;
    draftRef.current = value;
    scope.current.revision += 1;
    renderDraft(value);
    try { if (value) sessionStorage.setItem(key, value); else sessionStorage.removeItem(key); } catch { /* Storage is optional. */ }
  }, [key]);

  useEffect(() => {
    mounted.current = true;
    let saved = "";
    try { saved = sessionStorage.getItem(key) ?? ""; } catch { /* Storage is optional. */ }
    draftRef.current = saved; renderDraft(saved);
    return () => { mounted.current = false; scope.current.epoch += 1; scope.current.revision += 1; };
  }, [key]);

  const snapshot = useCallback((): DraftSnapshot => ({ ...scope.current, value: draftRef.current }), []);
  const isScopeCurrent = useCallback((submitted: DraftSnapshot) => mounted.current && scope.current.key === submitted.key && scope.current.epoch === submitted.epoch, []);
  const clearSubmitted = useCallback((submitted: DraftSnapshot) => {
    if (isScopeCurrent(submitted) && scope.current.revision === submitted.revision) setDraft("");
  }, [setDraft, isScopeCurrent]);
  const appendNotes = useCallback((submitted: DraftSnapshot, text: string, maxLength = 24000) => {
    if (!isScopeCurrent(submitted)) return;
    const value = [draftRef.current, text].filter(Boolean).join("\n\n");
    if (value.length > maxLength) throw new Error("Notes too long");
    setDraft(value);
  }, [setDraft, isScopeCurrent]);
  return { draft, draftRef, setDraft, snapshot, clearSubmitted, appendNotes, isScopeCurrent };
}
