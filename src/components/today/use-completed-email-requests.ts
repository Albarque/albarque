import { useCallback, useEffect, useRef, useState } from "react";
import { announceChange, onChange } from "@/lib/change-events";
import type { CompletedEmailRequest } from "@/lib/email-types";
import type { TodayActionsTransport } from "@/lib/today-client";
import { startBackoffPolling } from "@/lib/visible-polling";
export function useCompletedEmailRequests(actions: TodayActionsTransport, active: boolean) {
  const [requests, setRequests] = useState<CompletedEmailRequest[]>([]);
  const [failed, setFailed] = useState(false);
  const [reopening, setReopening] = useState<string[]>([]);
  const pending = useRef(new Set<string>());
  const read = useRef<AbortController | null>(null);

  const refresh = useCallback(() => {
    if (!active) return;
    read.current?.abort();
    const controller = new AbortController();
    read.current = controller;
    void actions.completedEmailRequests(controller.signal).then(({ requests }) => {
      if (!controller.signal.aborted) {
        setRequests(requests);
        setFailed(false);
      }
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    });
  }, [actions, active]);

  useEffect(() => {
    if (!active) return;
    refresh();
    const unsubscribe = onChange("emailConversation", refresh);
    const stopPolling = startBackoffPolling(15_000, refresh);
    return () => {
      unsubscribe();
      stopPolling();
      read.current?.abort();
    };
  }, [active, refresh]);

  async function reopen(request: CompletedEmailRequest) {
    if (pending.current.has(request.id)) return true;
    pending.current.add(request.id);
    setReopening([...pending.current]);
    try {
      await actions.reopenCompletedEmailRequest(request);
      read.current?.abort();
      setRequests(current => current.filter(item => item.id !== request.id));
      announceChange("emailConversation");
      return true;
    } catch {
      refresh();
      return false;
    } finally {
      pending.current.delete(request.id);
      setReopening([...pending.current]);
    }
  }

  return { requests, failed, reopening, reopen, refresh };
}
