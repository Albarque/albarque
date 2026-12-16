"use client";
import { newerChatRun } from "@/lib/chat-run-reconciliation";
import { useLayoutEffect, createContext, createElement, useContext, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useProductTransport } from "@/lib/product-transport/context";
import type { AgentChatRequest } from "@/lib/api/manager";
import { chatRunActive, type ManagerChatRun } from "@/lib/manager-chat-runs";
import type { ChatWorkspaceChanges } from "@/lib/chat-workspace-changes";
const RunsContext = createContext<ReturnType<typeof useLocalManagerChatRuns> | null>(null);
export function ManagerChatRunsProvider({ children, onWorkspaceChanges }: {children:ReactNode;onWorkspaceChanges:(changes:ChatWorkspaceChanges)=>void}) {
 const runs=useLocalManagerChatRuns(onWorkspaceChanges);
 return createElement(RunsContext.Provider,{value:runs},children);
}
export function useManagerChatRuns(onWorkspaceChanges?:(changes:ChatWorkspaceChanges)=>void) {
 const shared=useContext(RunsContext);
 const local=useLocalManagerChatRuns(onWorkspaceChanges,!shared);
 return shared??local;
}
function useLocalManagerChatRuns(onWorkspaceChanges?:(changes:ChatWorkspaceChanges)=>void,enabled=true) {
  const { chat } = useProductTransport();
  const onChangesRef=useRef(onWorkspaceChanges);
  useLayoutEffect(() => { onChangesRef.current=onWorkspaceChanges; });
  const receipts=useRef(new Map<string,string>());
  const [runs, setRuns] = useState<ManagerChatRun[]>([]);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const mounted = useRef(true);
  const rowsRef = useRef(runs);
  const wakeRef = useRef<() => void>(() => {});
  const merge = useCallback((rows: ManagerChatRun[]) => {
    const map = new Map(rowsRef.current.map(run => [run.id, run]));
    for (const row of rows) {
      const old = map.get(row.id);
      if (newerChatRun(old, row) === row) {
        if(row.workspaceChanges&&(row.status==="running"||old&&chatRunActive(old))){const version=JSON.stringify(row.workspaceChanges);if(receipts.current.get(row.id)!==version){onChangesRef.current?.(row.workspaceChanges);receipts.current.set(row.id,version);}}
        map.set(row.id, row);
      }
    }
    rowsRef.current = [...map.values()];
    setRuns(rowsRef.current);
  }, []);

  useEffect(() => {
    if(!enabled)return;
    mounted.current = true;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let loading = false;
    let loaded = false;
    let runAcceptedWhileLoading = false;
    let fastPollUntil = 0;
    const load = async () => {
      if (loading || disposed) return;
      clearTimeout(timer);
      if (loaded && document.hidden && !rowsRef.current.some(chatRunActive)) return;
      loading = true;
      try {
        const rows = await chat.runs();
        if (!disposed) {
          merge(rows ?? []);
          setRefreshFailed(false);
        }
      } catch {
        if (!disposed) setRefreshFailed(true);
      } finally {
        loading = false;
        loaded = true;
        if (!disposed) {
          if (runAcceptedWhileLoading) {
            runAcceptedWhileLoading = false;
            void load();
          } else {
            const active = rowsRef.current.some(chatRunActive);
            const delay = !active ? 30_000 : document.hidden ? 10_000 : Date.now() < fastPollUntil ? 750 : 2_000;
            if (active || !document.hidden) timer = setTimeout(() => void load(), delay);
          }
        }
      }
    };
    const wake = () => { void load(); };
    wakeRef.current = () => {
      fastPollUntil = Date.now() + 8_000;
      if (loading) runAcceptedWhileLoading = true;
      else wake();
    };
    void load();
    window.addEventListener("focus", wake);
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    return () => {
      disposed = true;
      mounted.current = false;
      clearTimeout(timer);
      window.removeEventListener("focus", wake);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }, [merge,enabled,chat]);

  const enqueue = useCallback(async (payload: AgentChatRequest) => {
    const run = await chat.submit(payload);
    if (mounted.current) { merge([run]); wakeRef.current(); }
    return run;
  }, [merge, chat]);
  const retry = useCallback(async (id: string) => {
    const run = await chat.retry(id);
    if (mounted.current) { merge([run]); wakeRef.current(); }
  }, [merge, chat]);
  return { runs, refreshFailed, enqueue, retry, active: (id?: string) => runs.find(run => run.conversationId === id && chatRunActive(run)) };
}
