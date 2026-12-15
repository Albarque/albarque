/**
 * Background drain runner (ADR-0004). The host process and its tests cross this
 * interface; it knows nothing about Supabase, systemd or any particular queue.
 */
export type DrainResult = { processed: number };
export type DrainOutcome = "ok" | "error";
export type DrainQueue = {
  /** Kebab-case, unique, never contains ":" (it is part of the heartbeat key). */
  name: string;
  /** Wait between the end of one run and the start of the next. */
  everyMs: number;
  /** A run still going after this long is treated as stuck and the watchdog restarts the worker. */
  maxRunMs: number;
  /** Names entered by hand in the host environment file. Required. */
  secrets: readonly string[];
  /** Names generated from the web deployment's configuration. May be unset. */
  flags: readonly string[];
  drain: (signal: AbortSignal) => Promise<DrainResult>;
};
export type DrainHeartbeat = (queue: string, outcome: DrainOutcome) => Promise<void>;
export type DrainLog = (line: string) => void;
/** Private error text never reaches the journal; coded errors do. */
export function drainErrorCode(error: unknown): string {
  return error instanceof Error && /^[A-Z][A-Z0-9_]{4,99}$/.test(error.message) ? error.message : "DRAIN_FAILED";
}
export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });
}
type RunOptions = {
  queues: readonly DrainQueue[];
  heartbeat: DrainHeartbeat;
  signal: AbortSignal;
  log?: DrainLog;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Run each queue once and return; used for acceptance checks. */
  once?: boolean;
  /** Per-queue wait before its first run; the watchdog uses this to hold back a queue it suspects. */
  startDelays?: Readonly<Record<string, number>>;
  /** Reported to the watchdog so it knows which queue was mid-run if the worker stops responding. */
  onRunStart?: (queue: string) => void;
  onRunEnd?: (queue: string, outcome: DrainOutcome) => void;
};
// Shared through globalThis: a page request and the drain can load this module in separate bundles.
type WakeState = { waiters: Map<string, Set<() => void>>; pending: Set<string> };
const wakeState = ((globalThis as typeof globalThis & { __albarqueDrainWakes?: WakeState }).__albarqueDrainWakes ??= { waiters: new Map(), pending: new Set() });
const wakeWaiters = wakeState.waiters;
const pendingWakes = wakeState.pending;
/** Wakes a sleeping drain queue immediately, or records a pending wake if it is mid-run. */
export function wakeBackgroundDrainQueue(name: string): void {
  const waiters = wakeWaiters.get(name);
  if (waiters && waiters.size > 0) {
    for (const wake of [...waiters]) wake();
  } else {
    pendingWakes.add(name);
  }
}
async function waitForCadenceOrWake(
  name: string,
  everyMs: number,
  signal: AbortSignal,
  sleep: (ms: number, signal: AbortSignal) => Promise<void>,
): Promise<void> {
  if (signal.aborted || pendingWakes.delete(name)) return;
  const waitController = new AbortController();
  const onParentAbort = () => waitController.abort();
  signal.addEventListener("abort", onParentAbort, { once: true });

  let wakeResolve!: () => void;
  const woke = new Promise<void>((resolve) => {
    wakeResolve = resolve;
  });
  let waiters = wakeWaiters.get(name);
  if (!waiters) {
    waiters = new Set();
    wakeWaiters.set(name, waiters);
  }
  const onWake = () => {
    waitController.abort();
    wakeResolve();
  };
  waiters.add(onWake);
  try {
    await Promise.race([sleep(everyMs, waitController.signal), woke]);
  } finally {
    waiters.delete(onWake);
    if (waiters.size === 0) wakeWaiters.delete(name);
    signal.removeEventListener("abort", onParentAbort);
  }
}
async function runOnce(queue: DrainQueue, { heartbeat, signal, log = () => {}, onRunStart, onRunEnd }: RunOptions): Promise<DrainOutcome> {
  let outcome: DrainOutcome = "ok";
  let processed = 0;
  onRunStart?.(queue.name);
  try {
    const result = await queue.drain(signal);
    processed = result.processed;
    log(`[background-drain] queue=${queue.name} outcome=ok processed=${result.processed}`);
  } catch (error) {
    outcome = "error";
    log(`[background-drain] queue=${queue.name} outcome=error code=${drainErrorCode(error)}`);
  }
  try {
    await heartbeat(queue.name, outcome);
  } catch {
    // A missed heartbeat shows up as a stale queue; it must not stop draining.
    log(`[background-drain] queue=${queue.name} heartbeat=failed`);
  }
  onRunEnd?.(queue.name, outcome);
  if (outcome === "ok" && queue.name === "mail-sync" && processed > 0) {
    wakeBackgroundDrainQueue("email-triage");
  }
  return outcome;
}
/**
 * Drains every queue on its own cadence until the signal aborts. One queue's
 * failure or slowness never delays another. Returns the outcomes of the last
 * run of each queue (all of them, in `once` mode).
 */
export async function runBackgroundDrain(options: RunOptions): Promise<Record<string, DrainOutcome>> {
  const { queues, signal, once = false, sleep = abortableSleep } = options;
  const last: Record<string, DrainOutcome> = {};
  try {
    await Promise.all(queues.map(async (queue) => {
      const delay = options.startDelays?.[queue.name] ?? 0;
      if (delay > 0) {
        options.log?.(`[background-drain] queue=${queue.name} held=${Math.round(delay / 1000)}s`);
        await sleep(delay, signal);
      }
      while (!signal.aborted) {
        pendingWakes.delete(queue.name);
        last[queue.name] = await runOnce(queue, options);
        if (once) return;
        if (last[queue.name] === "ok" && pendingWakes.delete(queue.name)) continue;
        await waitForCadenceOrWake(queue.name, queue.everyMs, signal, sleep);
      }
    }));
  } finally {
    for (const queue of queues) pendingWakes.delete(queue.name);
  }
  return last;
}
