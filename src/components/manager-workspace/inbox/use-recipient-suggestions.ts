"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useCallback, useEffect, useState } from "react";
import { loadClientResource, readClientResource } from "@/lib/client-resource-cache";
import type { EmailRecipientSuggestion } from "@/lib/types";
export function useRecipientSuggestions(userId: string, accountId: string | undefined, active: boolean) {
  const { mailDrafts } = useProductTransport();
  const key = "email-recipients:" + (accountId || "default");
  const scope = userId + "|" + key;
  const [input, setInput] = useState<{ scope: string; query: string }>();
  const [results, setResults] = useState<{ scope: string; query: string; items: EmailRecipientSuggestion[] }>();
  const [prefetch, setPrefetch] = useState<{ scope: string; items: EmailRecipientSuggestion[] }>();
  const query = input?.scope === scope ? input.query : "";

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    void loadClientResource(userId, key, async signal => {
      const context = await mailDrafts.getComposeContext({ accountId, recipientLookup: "prefetch", signal });
      if (!context?.recipients) throw new Error("Could not load recipient suggestions.");
      return context.recipients;
    }, { signal: controller.signal }).then(items => {
      if (!controller.signal.aborted) setPrefetch({ scope, items });
    }).catch(() => {});
    return () => controller.abort();
  }, [active, userId, accountId, key, scope, mailDrafts]);

  useEffect(() => {
    if (!active || !query) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void mailDrafts.getComposeContext({ accountId, query, recipientLookup: "search", signal: controller.signal })
        .then(context => {
          if (!controller.signal.aborted && context?.recipients) setResults({ scope, query, items: context.recipients });
        }).catch(() => {});
    }, 100);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [active, accountId, scope, query, mailDrafts]);

  const onSearch = useCallback((value: string) => {
    const query = value.trim().toLocaleLowerCase();
    setInput(previous => previous?.scope === scope && previous.query === query ? previous : { scope, query });
  }, [scope]);
  const local = prefetch?.scope === scope ? prefetch.items : readClientResource<EmailRecipientSuggestion[]>(userId, key) ?? [];
  const remote = results?.scope === scope && results.query === query ? results.items : [];
  const matchedEmails = new Set(remote.map(item => item.email.toLowerCase()));
  const suggestions = [...remote, ...local.filter(item => !matchedEmails.has(item.email.toLowerCase()))];
  return { suggestions, onSearch };
}
