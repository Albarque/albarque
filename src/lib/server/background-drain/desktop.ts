import { createStepDeferral, runWithDeferredWork } from "../deferred-work";
import { runBackgroundDrain, type DrainHeartbeat, type DrainLog, type DrainOutcome, type DrainQueue } from "./runner";
/**
 * The background drain inside the desktop app (Phase 4e). There is no host and
 * no cron: the app's server process runs every queue itself while the app is
 * open. Each queue runs once at start, which catches up on whatever was due
 * while the app was closed, then on its usual cadence. Nothing wakes the
 * computer; work that falls due while it sleeps runs when it wakes.
 *
 * Unlike the host worker, the drain shares its process with page requests, so
 * deferred work is scoped to each run rather than installed for the process.
 */
export type DesktopBackground = {
  /** Stops scheduling, lets running work finish (up to `graceMs`), and resolves. */
  stop(graceMs?: number): Promise<Record<string, DrainOutcome>>;
};
type StartOptions = {
  queues: readonly DrainQueue[];
  heartbeat: DrainHeartbeat;
  log?: DrainLog;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
};
export function startDesktopBackground({ queues, heartbeat, log = () => {}, sleep }: StartOptions): DesktopBackground {
  const controller = new AbortController();
  const scoped = queues.map((queue) => ({
    ...queue,
    drain: async (signal: AbortSignal) => {
      const deferral = createStepDeferral((code) => log(`[background-drain] queue=${queue.name} deferred=failed code=${code}`));
      try {
        return await runWithDeferredWork(deferral.defer, () => queue.drain(signal));
      } finally {
        await deferral.flush();
      }
    },
  }));
  const running = runBackgroundDrain({ queues: scoped, heartbeat, log, signal: controller.signal, ...(sleep ? { sleep } : {}) })
    .catch((): Record<string, DrainOutcome> => {
      log("[background-drain] stopped unexpectedly");
      return {};
    });
  return {
    async stop(graceMs = 10_000) {
      controller.abort();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<Record<string, DrainOutcome>>((resolve) => { timer = setTimeout(() => resolve({}), graceMs); });
      try {
        return await Promise.race([running, timeout]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
/**
 * The queues to run: all of them, or only those named in a comma-separated
 * ALBARQUE_BACKGROUND_QUEUES. For trying one kind of work on a copy of real
 * data without the rest (for example Updates without scheduled sends).
 */
export function onlyQueues<T extends { name: string }>(queues: readonly T[], names: string | undefined): readonly T[] {
  const wanted = new Set((names ?? "").split(",").map((name) => name.trim()).filter(Boolean));
  return wanted.size ? queues.filter((queue) => wanted.has(queue.name)) : queues;
}
type DesktopGlobal = typeof globalThis & { __albarqueBackgroundDrain?: DesktopBackground };
/**
 * Starts the drain once per process with the real queues. Called from
 * instrumentation when the desktop shell runs the server; `desktop/server.mjs`
 * stops it before closing the database.
 */
export async function startDesktopBackgroundOnce(): Promise<DesktopBackground> {
  const store = globalThis as DesktopGlobal;
  if (store.__albarqueBackgroundDrain) return store.__albarqueBackgroundDrain;
  const [{ BACKGROUND_DRAIN_SCHEDULE }, { createDrainHeartbeat }, { createSupabaseAdmin }] = await Promise.all([
    import("./schedule"),
    import("./heartbeat"),
    import("../supabase-admin"),
  ]);
  if (store.__albarqueBackgroundDrain) return store.__albarqueBackgroundDrain;
  const { LOCAL_USER_ID } = await import("@/lib/local-user");
  const queues = onlyQueues(BACKGROUND_DRAIN_SCHEDULE,
    process.env.ALBARQUE_BACKGROUND_QUEUES);
  const background = startDesktopBackground({
    queues,
    heartbeat: createDrainHeartbeat(createSupabaseAdmin()),
    // Coded outcomes only; quiet successes would fill the log every few seconds.
    log: (line) => { if (!/outcome=ok/.test(line)) console.info(line); },
  });
  store.__albarqueBackgroundDrain = background;
  console.info(`[background-drain] started queues=${queues.map((queue) => queue.name).join(",")}`);
  // Background work keeps time in this computer's zone, not the hosted default.
  const { syncDesktopTimeZone } = await import("../desktop-time-zone");
  await syncDesktopTimeZone(LOCAL_USER_ID).catch(() => console.info("[desktop] time-zone=unavailable"));
  return background;
}
