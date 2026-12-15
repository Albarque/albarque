import type { SupabaseClient } from "@supabase/supabase-js";
import queues from "./queues.json";
import type { DrainHeartbeat, DrainOutcome } from "./runner";
/**
 * Heartbeats live in the existing `runtime_job_state` table so the first slice
 * needs no migration. Keys:
 *   background_drain:<queue>:ok      last successful run
 *   background_drain:<queue>:error   last failed run
 *   background_drain:commit:<sha>    when the running process started
 */
const PREFIX = "background_drain:";
const TABLE = "runtime_job_state";
type Db = Pick<SupabaseClient, "from">;
export type DrainQueueState = "healthy" | "failing" | "stale" | "never";
export type DrainQueueHealth = { name: string; everyMs: number; lastOkAt: string | null; lastErrorAt: string | null; state: DrainQueueState };
export type BackgroundDrainHealth = { commit: string | null; startedAt: string | null; queues: DrainQueueHealth[] };
export function createDrainHeartbeat(db: Db, now: () => Date = () => new Date()): DrainHeartbeat {
  return async (queue: string, outcome: DrainOutcome) => {
    const stamp = now().toISOString();
    const { error } = await db.from(TABLE).upsert({ job_key: `${PREFIX}${queue}:${outcome}`, last_ran_at: stamp, updated_at: stamp });
    if (error) throw new Error("DRAIN_HEARTBEAT_UNAVAILABLE");
  };
}
/** Replaces the previous process marker so exactly one commit is reported. */
export async function recordDrainStart(db: Db, commit: string, now: () => Date = () => new Date()): Promise<void> {
  if (!/^[0-9a-f]{7,40}(-dirty)?$/.test(commit)) throw new Error("DRAIN_COMMIT_INVALID");
  const stamp = now().toISOString();
  const cleared = await db.from(TABLE).delete().like("job_key", `${PREFIX}commit:%`);
  if (cleared.error) throw new Error("DRAIN_HEARTBEAT_UNAVAILABLE");
  const { error } = await db.from(TABLE).upsert({ job_key: `${PREFIX}commit:${commit}`, last_ran_at: stamp, updated_at: stamp });
  if (error) throw new Error("DRAIN_HEARTBEAT_UNAVAILABLE");
}
/** A queue is stale after three missed cadences plus a minute of slack. */
export function drainQueueState(everyMs: number, lastOkAt: string | null, lastErrorAt: string | null, now: number): DrainQueueState {
  const ok = lastOkAt ? Date.parse(lastOkAt) : NaN, failed = lastErrorAt ? Date.parse(lastErrorAt) : NaN;
  const latest = Math.max(Number.isFinite(ok) ? ok : -Infinity, Number.isFinite(failed) ? failed : -Infinity);
  if (!Number.isFinite(latest)) return "never";
  if (now - latest > everyMs * 3 + 60_000) return "stale";
  return Number.isFinite(failed) && failed >= (Number.isFinite(ok) ? ok : -Infinity) ? "failing" : "healthy";
}
export async function readBackgroundDrainHealth(db: Db, now: () => Date = () => new Date()): Promise<BackgroundDrainHealth> {
  const { data, error } = await db.from(TABLE).select("job_key,last_ran_at").like("job_key", `${PREFIX}%`);
  if (error) throw new Error("DRAIN_HEALTH_UNAVAILABLE");
  const rows = new Map((data ?? []).map((row: { job_key: string; last_ran_at: string }) => [row.job_key.slice(PREFIX.length), row.last_ran_at]));
  let commit: string | null = null, startedAt: string | null = null;
  for (const [key, at] of rows) {
    if (key.startsWith("commit:") && (!startedAt || at > startedAt)) { commit = key.slice("commit:".length); startedAt = at; }
  }
  const at = now().getTime();
  return {
    commit,
    startedAt,
    queues: Object.entries(queues).map(([name, { everyMs }]) => {
      const lastOkAt = rows.get(`${name}:ok`) ?? null, lastErrorAt = rows.get(`${name}:error`) ?? null;
      return { name, everyMs, lastOkAt, lastErrorAt, state: drainQueueState(everyMs, lastOkAt, lastErrorAt, at) };
    }),
  };
}
