import type { GmailSyncHealth } from "@/lib/api/gmail";
import type { ProductTransport } from "@/lib/product-transport/types";
/**
 * The Inbox's background Gmail sync for an account connected with OAuth: when to read sync health,
 * when to ask Gmail for new mail, and how long to wait after Gmail asks for a retry. It has no React
 * and no timers in it; the Inbox calls it from its polling tick and reloads when mail was imported.
 *
 * - A health read stays fresh for a minute, and reads asked for while one runs share it.
 * - A background sync is skipped while one runs, while the page is hidden, when Gmail prefers push,
 *   is not connected or needs permission again, and until any retry time Gmail gave has passed.
 * - A sync that failed, reported errors or was told to retry reads health again at once.
 */

/** How long a health read is reused before a background sync reads it again. */
export const GMAIL_HEALTH_FRESH_MS = 60_000;
export type GmailSyncSchedulerOptions = {
  /** Whose mail it syncs. A schedule belongs to one owner; another owner gets a new one. */
  owner: string;
  api: Pick<ProductTransport["mailGmail"], "getGmailSyncHealth" | "requestGmailSync">;
  /** Whether Gmail is connected with OAuth. A background sync does nothing otherwise. */
  connected: boolean;
  /** Receives each health read while the scheduler is active, unless there was and is nothing to show. */
  onHealth?: (health: GmailSyncHealth | null) => void;
  now?: () => number;
  isVisible?: () => boolean;
};
export class GmailSyncScheduler {
  readonly owner: string;
  /** The latest health read, or null when there is none or it reported no status. */
  health: GmailSyncHealth | null = null;
  /** Whether the Inbox is showing; while it is not, health reads are not published. */
  active = true;
  private readonly api: GmailSyncSchedulerOptions["api"];
  private readonly connected: boolean;
  private readonly onHealth?: (health: GmailSyncHealth | null) => void;
  private readonly now: () => number;
  private readonly isVisible: () => boolean;
  private checkedAt = -Infinity;
  private healthRequest: Promise<GmailSyncHealth | null> | null = null;
  private inFlight = false;
  /** No background sync starts before this time. */
  private retryUntil = 0;

  constructor(options: GmailSyncSchedulerOptions) {
    this.owner = options.owner;
    this.api = options.api;
    this.connected = options.connected;
    this.onHealth = options.onHealth;
    this.now = options.now ?? Date.now;
    this.isVisible = options.isVisible ?? (() => typeof document !== "undefined" && document.visibilityState === "visible");
  }

  /** The Inbox is showing: read health now. The function returned marks it hidden again. */
  activate() {
    this.active = true;
    void this.refreshHealth();
    return () => { this.active = false; };
  }

  /** Reads sync health, reusing a fresh read unless `force` is set. Never rejects. */
  refreshHealth(force = false): Promise<GmailSyncHealth | null> {
    if (this.healthRequest) return this.healthRequest;
    if (!force && this.now() - this.checkedAt < GMAIL_HEALTH_FRESH_MS) {
      return Promise.resolve(this.health);
    }
    this.healthRequest = this.api.getGmailSyncHealth().catch(() => null).then((payload) => {
      const previousHealth = this.health;
      this.checkedAt = this.now();
      this.health = payload?.status ? payload : null;
      if (this.active && (previousHealth || this.health)) this.onHealth?.(this.health);
      return this.health;
    }).finally(() => {
      this.healthRequest = null;
    });
    return this.healthRequest;
  }

  /** Asks Gmail for new mail if nothing holds it back. Resolves to the number of messages imported. */
  async syncInBackground(): Promise<number> {
    if (!this.connected || this.inFlight) return 0;
    this.inFlight = true;
    try {
      const health = await this.refreshHealth();
      if (!this.active || !this.isVisible()) return 0;
      if (health?.preferPush || health?.status === "not_connected" || health?.status === "reauth_required") return 0;
      const retryAt = health?.retryAt ? Date.parse(health.retryAt) : NaN;
      if (Number.isFinite(retryAt)) this.retryUntil = Math.max(this.retryUntil, retryAt);
      if (this.now() < this.retryUntil) return 0;

      const { ok, payload } = await this.api.requestGmailSync();
      const serverRetryAt = payload?.retryAt ? Date.parse(payload.retryAt) : NaN;
      if (Number.isFinite(serverRetryAt)) {
        this.retryUntil = serverRetryAt;
      } else if (payload?.retryAfterMs && payload.retryAfterMs > 0) {
        this.retryUntil = this.now() + payload.retryAfterMs;
      }
      if (!ok || (payload?.errors ?? 0) > 0 || payload?.retryAt) {
        await this.refreshHealth(true);
      }
      return payload?.imported ?? 0;
    } catch {
      // Keep the Inbox usable if the health read or sync is temporarily unavailable.
      return 0;
    } finally {
      this.inFlight = false;
    }
  }
}
/**
 * How often the Inbox polls while visible, and while the User is idle. Realtime handles normal
 * updates; the short fallback stays while Realtime is down or Gmail needs browser-assisted sync.
 */
export function inboxPollIntervals({ gmailConnected, gmailPrefersPush, realtimeConnected }: {
  gmailConnected: boolean;
  gmailPrefersPush: boolean | undefined;
  realtimeConnected: boolean;
}) {
  const gmailNeedsFallback = gmailConnected && !gmailPrefersPush;
  const pollMs = gmailNeedsFallback || !realtimeConnected ? 15_000 : 60_000;
  const idlePollMs = gmailNeedsFallback || !realtimeConnected ? pollMs : 120_000;
  return { pollMs, idlePollMs };
}
