import { loadInboxCategorySettings, type InboxApis } from "../inbox-cache";
import type { ProductTransport } from "@/lib/product-transport/types";
import type { InboxMessageListResponse } from "@/lib/types";
type InboxStartup = {
  filters: string[] | null;
  migratedCategories?: string[];
  firstPage?: { key: string; payload: InboxMessageListResponse };
};
const startupPreferences = new Map<string, {
  controller: AbortController;
  includesFirstPage: boolean;
  result: Promise<InboxStartup>;
}>();
export function hasInboxFilterParams(params: { has: (key: string) => boolean }) {
  return ["mailView", "workflow", "excludeWorkflow", "view", "category", "label"]
    .some((key) => params.has(key));
}
export function inboxChipStorageKey(userId: string, accountKey: string) {
  return "om-inbox-chips:" + userId + ":" + accountKey;
}
export function readInboxChipSelections(userId: string, accountKey: string) {
  try {
    const raw = window.localStorage.getItem(inboxChipStorageKey(userId, accountKey));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { statuses?: unknown; categories?: unknown; categoryDefaultsMigrated?: unknown };
    if (Array.isArray(parsed.statuses) && Array.isArray(parsed.categories)) {
      return {
        categoryDefaultsMigrated: parsed.categoryDefaultsMigrated === true,
        statuses: parsed.statuses.filter((value: unknown): value is string => typeof value === "string"),
        categories: parsed.categories.filter((value: unknown): value is string => typeof value === "string"),
      };
    }
  } catch {
    // Browser storage may be unavailable.
  }
  return null;
}
export function saveInboxChipSelections(userId: string, accountKey: string, statuses: string[], categories: string[]) {
  try {
    window.localStorage.setItem(inboxChipStorageKey(userId, accountKey), JSON.stringify({
      statuses: statuses.filter(value => value !== "spam" && value !== "trash"),
      categories,
      categoryDefaultsMigrated: true,
    }));
  } catch {
    // Selections still work for the current session.
  }
}
async function requestPreferences(apis: InboxStartupApis, controller: AbortController, ownerId?: string): Promise<InboxStartup> {
  if (ownerId) {
    const startupController = new AbortController();
    const abortStartup = () => startupController.abort();
    controller.signal.addEventListener("abort", abortStartup, { once: true });
    const timeout = window.setTimeout(abortStartup, 5000);
    try {
      const result = await apis.mailInbox.getInboxStartupPreferences(startupController.signal) as (InboxStartup & { ownerId?: string }) | null;
      if (result && result.ownerId === ownerId && Array.isArray(result.filters)) return result;
    } catch {
      // Fall back to a standalone preference lookup if the combined request fails.
    } finally {
      window.clearTimeout(timeout);
      controller.signal.removeEventListener("abort", abortStartup);
    }
    if (controller.signal.aborted) return { filters: null };
  }
  const timeout = window.setTimeout(() => controller.abort(), 2000);
  try {
    return { filters: await apis.mailInbox.getInboxPreferenceFilters(controller.signal) };
  } catch {
    return { filters: null };
  } finally {
    window.clearTimeout(timeout);
  }
}
/** The product operations Inbox startup reads through. */
export type InboxStartupApis = InboxApis & Pick<ProductTransport, "mailInbox">;
export function startInboxPreferences(apis: InboxStartupApis, userId: string, params: URLSearchParams) {
  if (hasInboxFilterParams(params) || params.getAll("accountId").some(Boolean) ||
      readInboxChipSelections(userId, "") || startupPreferences.has(userId)) return;
  const controller = new AbortController();
  const includesFirstPage = params.size === 0;
  // The combined route resolves categories itself. Other entry points still
  // overlap category migration with the standalone preferences request.
  if (!includesFirstPage) void loadInboxCategorySettings(apis, userId).catch(() => undefined);
  const request = { controller, includesFirstPage, result: requestPreferences(apis, controller, includesFirstPage ? userId : undefined) };
  startupPreferences.set(userId, request);
  const clear = () => {
    if (startupPreferences.get(userId) === request) startupPreferences.delete(userId);
    controller.abort();
  };
  const expiration = window.setTimeout(clear, 10_000);
  return () => {
    window.clearTimeout(expiration);
    clear();
  };
}
export function waitForInboxFirstPage(userId: string): Promise<void> | undefined {
  const request = startupPreferences.get(userId);
  if (!request?.includesFirstPage) return undefined;
  return new Promise<void>((resolve) => {
    const timeout = window.setTimeout(resolve, 2500);
    void request.result.finally(() => {
      window.clearTimeout(timeout);
      resolve();
    });
  });
}
export function takeInboxPreferences(apis: InboxStartupApis, userId: string) {
  const prefetched = startupPreferences.get(userId);
  startupPreferences.delete(userId);
  const controller = prefetched?.controller ?? new AbortController();
  return {
    includesFirstPage: prefetched?.includesFirstPage ?? false,
    result: prefetched?.result ?? requestPreferences(apis, controller),
    cancel: () => controller.abort(),
  };
}
