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
export function prefetchPrimarySurface(href: string) {
  const pathname = href.split("?", 1)[0];
  const key = ["/manager", "/updates"].includes(pathname) ? "manager"
    : pathname === "/today" ? "today"
    : pathname === "/projects" ? "projects"
    : pathname === "/calendar" ? "calendar"
    : pathname === "/inbox" ? "inbox"
    : ["/approvals", "/proposals", "/review"].includes(pathname) ? "review"
    : "workspace-routes";
  const loader = key === "today" ? loadTodayRouteSurface
    : key === "calendar" ? loadCalendarRouteSurface
    : key === "projects" ? loadProjectsSurface
    : key === "manager" ? loadChatRouteSurface
    : key === "inbox" ? loadInboxRouteSurface
    : key === "review" ? loadReviewRouteSurface
    : ["/relationships", "/knowledge"].includes(pathname)
      ? loadWorkspaceRouteSurfaces
      : null;
  if (!loader || loadPromises.has(key)) return;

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
