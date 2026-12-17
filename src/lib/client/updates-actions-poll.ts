const FAST_POLL_MS = 3_000;
const SLOW_POLL_MS = 10_000;
const FAST_WINDOW_MS = 2 * 60_000;
/** Suggested actions can take minutes; the server job lease is five minutes. */
export const UPDATES_ACTIONS_WAIT_MS = 10 * 60_000;

/** Delay before the next read of suggested actions, or null once the wait is over. */
export function updatesActionsPollDelay(elapsedMs: number): number | null {
  if (elapsedMs >= UPDATES_ACTIONS_WAIT_MS) return null;
  return elapsedMs < FAST_WINDOW_MS ? FAST_POLL_MS : SLOW_POLL_MS;
}
