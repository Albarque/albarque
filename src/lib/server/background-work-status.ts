import { createSupabaseAdmin } from "./supabase-admin";
import { readBackgroundDrainHealth, type DrainQueueState } from "./background-drain/heartbeat";
type DB = ReturnType<typeof createSupabaseAdmin>;
export type BackgroundWorkStatus = {
  /** Whether this server runs the background work at all (the desktop app, not the browser development server). */
  running: boolean;
  queues: Array<{ name: string; state: DrainQueueState; lastOkAt: string | null; lastErrorAt: string | null }>;
  /** Mail waiting for its status (Needs action, For review, FYI) for more than 15 minutes. */
  mailWaiting: number;
  /** Mail whose sorting failed and waits for a retry. */
  mailFailed: number;
};
/**
 * What a person can see of the background work: each queue's last run, and
 * mail that has waited too long to be sorted. Before this, failures reached
 * only the log file (hosted-leftovers audit, M2).
 */
export async function readBackgroundWorkStatus(db: DB = createSupabaseAdmin(), now: () => number = Date.now): Promise<BackgroundWorkStatus> {
  const running = process.env.ALBARQUE_DESKTOP === "1" && process.env.ALBARQUE_BACKGROUND !== "off";
  const drain = await readBackgroundDrainHealth(db, () => new Date(now()));
  return {
    running,
    queues: drain.queues.map(({ name, state, lastOkAt, lastErrorAt }) => ({ name, state, lastOkAt, lastErrorAt })),
    mailWaiting: 0,
    mailFailed: 0,
  };
}
