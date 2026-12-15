const IDLE_AFTER_MS = 5 * 60_000;
const ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
/** Back off routine reads while keeping a bounded fallback for missed changes. */
export function startVisiblePolling(
  intervalMs: number,
  idleIntervalMs: number,
  poll: () => void,
  refreshOnInteraction: () => void,
) {
  let lastActivity = Date.now();
  let lastPoll = lastActivity;
  let idleDeadlineTimer: number | undefined;

  const tick = () => {
    window.clearTimeout(idleDeadlineTimer);
    if (document.hidden) return;
    const now = Date.now();
    const idleDelay = idleIntervalMs - (now - lastPoll);
    if (now - lastActivity >= IDLE_AFTER_MS && idleDelay > 0) {
      // A recurring tick can arrive just before the deadline.
      idleDeadlineTimer = window.setTimeout(tick, idleDelay);
      return;
    }
    lastPoll = now;
    poll();
  };
  const activity = () => {
    if (document.hidden) return;
    const now = Date.now();
    const wasIdle = now - lastActivity >= IDLE_AFTER_MS;
    lastActivity = now;
    if (wasIdle) window.clearTimeout(idleDeadlineTimer);
    if (wasIdle && now - lastPoll >= intervalMs) {
      lastPoll = now;
      refreshOnInteraction();
    }
  };
  const timer = window.setInterval(tick, intervalMs);
  if (idleIntervalMs > intervalMs) {
    for (const event of ACTIVITY_EVENTS) window.addEventListener(event, activity, { passive: true });
  }
  return () => {
    window.clearInterval(timer);
    window.clearTimeout(idleDeadlineTimer);
    for (const event of ACTIVITY_EVENTS) window.removeEventListener(event, activity);
  };
}
/** Idle tabs slow routine reads to this interval until the person interacts again. */
export const IDLE_POLL_MS = 120_000;
/** The usual routine read: pause while hidden, back off while idle, refresh on the first interaction. */
export function startBackoffPolling(intervalMs: number, poll: () => void) {
  return startVisiblePolling(intervalMs, Math.max(intervalMs, IDLE_POLL_MS), poll, poll);
}
