import { prefetchKeyForPath, type SurfacePrefetchKey } from "@/lib/route-table";
const loadPromises = new Map<string, Promise<unknown>>();
const prefetchQueue: Array<() => Promise<void>> = [];
let activePrefetches = 0;
export function loadChatRouteSurface() {
  return import("./ChatRouteSurface");
}
export function loadProjectsSurface() {
  return import("./ProjectsSurface");
}
export function loadCalendarRouteSurface() {
  return import("./CalendarRouteSurface");
}
export function loadInboxRouteSurface() {
  return import("./InboxRouteSurface");
}
export function loadTodayRouteSurface() {
  return import("../today/GlobalTodaySurface");
}
export function loadReviewRouteSurface() {
  return import("./LegacyReviewRedirect");
}
export function loadWorkspaceRouteSurfaces() {
  return import("./route-surfaces");
}
const LOADERS: Record<SurfacePrefetchKey, () => Promise<unknown>> = {
  manager: loadChatRouteSurface,
  today: loadTodayRouteSurface,
  projects: loadProjectsSurface,
  calendar: loadCalendarRouteSurface,
  inbox: loadInboxRouteSurface,
  review: loadReviewRouteSurface,
  "workspace-routes": loadWorkspaceRouteSurfaces,
};
export function prefetchPrimarySurface(href: string) {
  // Only the query is cut here, so an href with a hash prefetches nothing.
  const key = prefetchKeyForPath(href.split("?", 1)[0]);
  if (!key || loadPromises.has(key)) return;
  const loader = LOADERS[key];

  const promise = new Promise<void>((resolve) => {
    prefetchQueue.push(async () => {
      try {
        await loader();
      } catch {
        // Hover/idle prefetch is best effort; a later intent can retry.
        loadPromises.delete(key);
      } finally {
        resolve();
      }
    });
  });
  loadPromises.set(key, promise);
  drainPrefetchQueue();
}
function drainPrefetchQueue() {
  while (activePrefetches < 2 && prefetchQueue.length > 0) {
    const job = prefetchQueue.shift();
    if (!job) return;
    activePrefetches += 1;
    void job().finally(() => {
      activePrefetches -= 1;
      drainPrefetchQueue();
    });
  }
}
