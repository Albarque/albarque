"use client";
import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import type { EmailLabelSummary, EmailTriageRuleSet, EmailTriageRuleSummary } from "@/lib/types";
export type CategoryManagerCacheSnapshot = {
  labels?: EmailLabelSummary[];
  rules?: EmailTriageRuleSummary[];
  ruleSets?: EmailTriageRuleSet[];
  expiresAt: number;
};
let nextRequestKey = 0;
function createCategoryManagerCache() {
  const cache = {
    snapshot: null as CategoryManagerCacheSnapshot | null,
    requestKey: null as string | null,
    invalidate() {
      cache.snapshot = null;
      cache.requestKey = null;
    },
    getRequestKey() {
      return cache.requestKey ??= String(++nextRequestKey);
    }
  };
  return cache;
}
const CategoryManagerCacheContext = createContext<ReturnType<typeof createCategoryManagerCache> | null>(null);
/** Mount inside the authenticated workspace, which is keyed by the user ID. */
export function CategoryManagerCacheProvider({ children }: { children: ReactNode }) {
  const [cache] = useState(createCategoryManagerCache);
  useLayoutEffect(() => cache.invalidate, [cache]);
  return <CategoryManagerCacheContext.Provider value={cache}>{children}</CategoryManagerCacheContext.Provider>;
}
export function useCategoryManagerCache() {
  const shared = useContext(CategoryManagerCacheContext);
  // Standalone surfaces must never share a snapshot without an authenticated workspace.
  const [local] = useState(createCategoryManagerCache);
  return shared ?? local;
}
