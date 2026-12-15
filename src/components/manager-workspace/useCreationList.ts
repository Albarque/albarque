import { startBackoffPolling } from "@/lib/visible-polling";
import { useEffect, useState } from "react";
import { useProductTransport } from "@/lib/product-transport/context";
import type { CreationSummary, ExportEntry } from "@/lib/creations";
import type { LibraryState } from "@/lib/knowledge-library";
type Data = { items: CreationSummary[]; files: ExportEntry[] };
const empty: Data = { items: [], files: [] };
export function useCreationList(exportsOnly = false) {
  const api = useProductTransport().creations;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ api: typeof api; data?: Data }>();
  useEffect(() => {
    if (!api) return;
    let controller: AbortController | undefined;
    function load() {
      controller?.abort();
      if (!api) return;
      controller = new AbortController();
      const { signal } = controller;
      const request = exportsOnly ? api.exports(signal) : api.list(signal);
      void request.then(data => {
        if (!signal.aborted) setResult({ api, data: { ...empty, ...data } });
      }).catch(() => {
        if (!signal.aborted) setResult({ api });
      });
    }
    load();
    function refresh() { if (!document.hidden) load(); }
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    const stop = startBackoffPolling(60000, refresh);
    return () => {
      controller?.abort();
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
      stop();
    };
  }, [api, exportsOnly, attempt]);
  const current = result?.api === api ? result : undefined;
  return {
    ...(current?.data ?? empty),
    supported: Boolean(api), loading: Boolean(api && !current), failed: Boolean(current && !current.data),
    retry: () => setAttempt(n => n + 1),
    update(id: string, library: LibraryState) {
      setResult(old => old?.data ? { ...old, data: { ...old.data,
        items: old.data.items.map(c => c.id === id ? { ...c, library } : c) } } : old);
      setAttempt(n => n + 1);
    },
  };
}
