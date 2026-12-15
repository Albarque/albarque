import { processDueEmailSends } from "../email-send-queue";
import { drainMailSync } from "../mail-sync-drain";
import queues from "./queues.json";
import type { DrainQueue, DrainResult } from "./runner";
type QueueName = keyof typeof queues;
const drains: Record<QueueName, (signal: AbortSignal) => Promise<DrainResult>> = {
  "mail-sync": (signal) => drainMailSync(signal),
  "email-send-queue": () => processDueEmailSends(),
};
export const BACKGROUND_DRAIN_SCHEDULE: readonly DrainQueue[] = (Object.keys(queues) as QueueName[]).map((name) => ({
  name,
  ...queues[name],
  drain: drains[name],
}));
