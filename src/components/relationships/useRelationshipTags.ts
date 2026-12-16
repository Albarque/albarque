"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { notifyContextualReviewChanged, contextualReviewChangedEvent } from "@/lib/contextual-review-events";
import { useCallback, useEffect, useRef, useState } from "react";
import { invalidateClientResource, loadClientResource } from "@/lib/client-resource-cache";
import type { RelationshipTag, RelationshipTagSuggestion } from "@/lib/types";
export function useRelationshipTags(userId: string, enabled = true) {
  const { relationships } = useProductTransport();
  const [tags, setTags] = useState<RelationshipTag[]>([]);
  const [suggestions, setSuggestions] = useState<RelationshipTagSuggestion[]>([]);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const revision = useRef(0);
  const active = useRef(false);

  const reload = useCallback(() => {
    const request = ++revision.current;
    invalidateClientResource(userId, "relationship-tags");
    return loadClientResource(userId, "relationship-tags", signal => relationships.tags.list(signal)).then(result => {
      if (!active.current || request !== revision.current) return;
      setTags(result.tags ?? []);
      setSuggestions(result.suggestions ?? []);
      setError(null);
    }).catch(cause => {
      if (active.current && request === revision.current) setError(cause instanceof Error ? cause.message : String(cause));
    }).finally(() => {
      if (active.current && request === revision.current) setLoading(false);
    });
  }, [userId, relationships]);

  if (useInputsChanged(enabled, reload)) {
    setTags([]); setSuggestions([]); setError(null); setLoading(enabled);
  }
  useEffect(() => {
    active.current = enabled;
    if (!enabled) {
      return;
    }
    void reload();
    const listener = () => void reload();
    window.addEventListener(contextualReviewChangedEvent, listener);
    return () => {
      active.current = false; revision.current += 1;
      window.removeEventListener(contextualReviewChangedEvent, listener);
    };
  }, [enabled, reload]);

  return { tags, suggestions, loading, error, reload };
}
export function notifyRelationshipTagsChanged() {
  notifyContextualReviewChanged();
}
