import type { UpdateHistoryPage } from "./api/manager";
import type { UpdatesState } from "./server/manager-updates";
import { onChange } from "./change-events";
import { startVisiblePolling } from "./visible-polling";
type Refresh = (changed: boolean) => void;
const groups = new Map<number, { subscribers: Set<Refresh>; stop: () => void }>();
/** Share the polling clock for readers with the same visibility cadence. */
export function subscribeUpdatesRefresh(interval: number, refresh: Refresh) {
  let group = groups.get(interval);
  if (!group) {
    const subscribers = new Set<Refresh>();
    const broadcast = (changed: boolean) => {
      if (document.hidden) return;
      for (const handler of subscribers) handler(changed);
    };
    const changed = () => broadcast(true);
    const tick = () => broadcast(false);
    const stopPolling = startVisiblePolling(interval, 120_000, tick, changed);
    const stopChanges = onChange(["updates", "emailConversation", "review"], changed);
    document.addEventListener("visibilitychange", changed);
    group = { subscribers, stop: () => {
      stopPolling();
      stopChanges();
      document.removeEventListener("visibilitychange", changed);
    } };
    groups.set(interval, group);
  }
  const subscription = group;
  subscription.subscribers.add(refresh);
  return () => {
    subscription.subscribers.delete(refresh);
    if (!subscription.subscribers.size) {
      subscription.stop();
      if (groups.get(interval) === subscription) groups.delete(interval);
    }
  };
}
/** Share only in-flight reads. Each caller keeps its own cancellation and presentation state. */
export function createUpdatesRead<T>() {
  type Read = { controller: AbortController; result: Promise<T>; readers: number };
  const requests = new Map<string, Read>();
  return (userId: string, resource: string, load: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal) => {
    if (signal?.aborted) return Promise.reject(signal.reason);
    const key = JSON.stringify([userId, resource]);
    let read = requests.get(key);
    if (!read) {
      const controller = new AbortController();
      const result = load(controller.signal);
      read = { controller, result, readers: 0 };
      const entry = read;
      requests.set(key, entry);
      const remove = () => { if (requests.get(key) === entry) requests.delete(key); };
      void result.then(remove, remove);
    }
    const entry = read;
    entry.readers++;
    const release = () => {
      signal?.removeEventListener("abort", release);
      if (--entry.readers === 0 && requests.get(key) === entry) {
        requests.delete(key);
        entry.controller.abort();
      }
    };
    if (signal) signal.addEventListener("abort", release, { once: true });
    const settled = () => { if (!signal?.aborted) release(); };
    void entry.result.then(settled, settled);
    return entry.result;
  };
}
export const shareUpdatesState = createUpdatesRead<UpdatesState>();
export const shareUpdatesHistory = createUpdatesRead<UpdateHistoryPage>();
