"use client";
import { useCallback, useEffect, useState } from "react";
import { onChange } from "@/lib/change-events";
import { useProductTransport } from "@/lib/product-transport/context";
import { withProposalOutcomes, type TodayProposalState, type TodayThreadHistory } from "@/lib/today-thread";
export type TodayThread = {
  /** Undefined while loading; null when this item has no history to show. */
  history: TodayThreadHistory | null | undefined;
  failed: boolean;
  refresh: () => void;
};
/** Keeps a Today item's history current while its window is open. */
export function useTodayThread(target: { kind: string; id: string }, owner: string): TodayThread {
  const { todayActions } = useProductTransport();
  const { kind, id } = target, scope = [owner, kind, id].join(":");
  const [loaded, setLoaded] = useState<{ scope: string; history: TodayThreadHistory | null }>();
  const [failedScope, setFailedScope] = useState<string>();
  const [outcomes, setOutcomes] = useState<ReadonlyMap<string, TodayProposalState>>(new Map());
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion(value => value + 1), []);
  useEffect(() => {
    // An original note is quoted on its own, without the correspondence around it.
    if (kind === "original") return;
    const controller = new AbortController();
    // Several notices can follow one decision; read once for all of them.
    const timer = setTimeout(() => {
      void todayActions.threadHistory({ kind, id }, controller.signal).then(history => {
        if (controller.signal.aborted) return;
        setLoaded({ scope, history });
        setFailedScope(undefined);
      }).catch(() => { if (!controller.signal.aborted) setFailedScope(scope); });
    }, version ? 150 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [todayActions, kind, id, scope, version]);
  useEffect(() => {
    const visible = () => { if (!document.hidden) refresh(); };
    const stopChanges = onChange(["review", "updates", "emailConversation"], refresh);
    const stopOutcomes = onChange("proposalResolved", event => {
      const result = (event as CustomEvent<{ ownerId: string; id: string; status: string }>).detail;
      if (result?.ownerId !== owner) return;
      const state = result.status === "approved" ? "applied" : result.status === "rejected" ? "rejected" : undefined;
      if (state) setOutcomes(current => new Map(current).set(result.id, state));
      refresh();
    });
    window.addEventListener("focus", visible);
    return () => { stopChanges(); stopOutcomes(); window.removeEventListener("focus", visible); };
  }, [owner, refresh]);
  const current = loaded?.scope === scope ? loaded.history : undefined;
  const failed = failedScope === scope;
  return { history: current ? withProposalOutcomes(current, outcomes) : failed && current === undefined ? null : current, failed, refresh };
}
