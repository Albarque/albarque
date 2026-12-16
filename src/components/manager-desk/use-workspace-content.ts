"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { useCallback, useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { Workspace } from "@/lib/types";
import { applyWorkspaceContent, isWorkspaceContent, type WorkspaceContent } from "@/lib/workspace-content";
type ContentState = "pending" | "loading" | "loaded" | "failed";
type Scope = { userId: string; active: boolean; controller?: AbortController; request?: Promise<void> };
export function useWorkspaceContent(userId: string, workspace: Workspace | null, enabled: boolean, setWorkspace: Dispatch<SetStateAction<Workspace | null>>) {
  const { desk } = useProductTransport();
  const [state, setState] = useState<ContentState>("pending");
  if (useInputsChanged(userId)) { setState("pending"); }
  const scopeRef = useRef<Scope>({ userId, active: true });
  useLayoutEffect(() => {
    let scope = scopeRef.current;
    if (scope.userId !== userId || !scope.active) {
      scope = { userId, active: true };
      scopeRef.current = scope;
    }
    return () => { scope.active = false; scope.controller?.abort(); };
  }, [userId]);

  const complete = useCallback(() => {
    const scope = scopeRef.current;
    if (!scope.active || scope.userId !== userId) return;
    scope.controller?.abort();
    setState("loaded");
  }, [userId]);

  const ensure = useCallback((refresh = false): Promise<void> => {
    const scope = scopeRef.current;
    if (!enabled || !workspace || !scope.active || scope.userId !== userId || (!refresh && state === "loaded")) return Promise.resolve();
    if (scope.request && !refresh) return scope.request;
    if (refresh) scope.controller?.abort();
    const base = workspace;
    const controller = new AbortController();
    scope.controller = controller;
    setState("loading");
    const current = () => scope.active && scopeRef.current === scope && !controller.signal.aborted;
    const request = desk.workspace.content({ cache: "no-store", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]) })
      .then(async response => {
        const payload = await response.json() as { ownerId?: string; content?: WorkspaceContent; error?: string };
        if (!current()) return;
        if (payload.ownerId !== userId) throw new Error("Could not verify the workspace owner. Please refresh.");
        if (!response.ok || !isWorkspaceContent(payload.content)) throw new Error(payload.error ?? "Could not load page content.");
        if (!current()) return;
        const content = payload.content;
        setWorkspace(value => current() && value ? applyWorkspaceContent(value, content, base) : value);
        setState("loaded");
      })
      .catch(error => { if (current()) setState("failed"); throw error; })
      .finally(() => { if (scope.request === request) scope.request = undefined; });
    scope.request = request;
    return request;
  }, [desk.workspace, enabled, setWorkspace, state, userId, workspace]);
  return { state, ensure, complete };
}
