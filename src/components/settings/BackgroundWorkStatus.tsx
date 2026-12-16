"use client";
import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { RefreshCw } from "lucide-react";
type QueueState = "healthy" | "failing" | "stale" | "never";
type Status = {
  running: boolean;
  queues: Array<{ name: string; state: QueueState; lastOkAt: string | null; lastErrorAt: string | null }>;
  mailWaiting: number;
  mailFailed: number;
};
/** Queues people know by what they do; the rest show under their own names only when they fail. */
const KNOWN = new Set(["mail-sync", "email-triage", "email-send-queue", "connected-updates", "manager-routines", "agent-memory", "email-learning", "memory-audit", "note-memory-learning", "recurring-tasks", "project-replies", "manager-chats", "extension-mail", "extension-companion", "related-threads"]);
/**
 * Whether the work Albarque does in the background is running: mail sync,
 * sorting, scheduled sends, Alba's upkeep. Failures here used to reach only the
 * log file, so a stuck queue could go unnoticed for days.
 */
export function BackgroundWorkStatus() {
  const t = useTranslations("desktopSettings.background");
  const [status, setStatus] = useState<Status | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback((signal?: AbortSignal) =>
    fetch("/api/workspace/background", { cache: "no-store", signal }).then(async response => {
      if (!response.ok && response.status !== 404) throw new Error();
      const next = response.status === 404 ? null : await response.json() as Status;
      if (!signal?.aborted) { setStatus(next); setFailed(false); }
    }).catch(() => { if (!signal?.aborted) setFailed(true); }), []);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  if (!status && !failed) return null;
  const problems = status?.queues.filter((queue) => queue.state === "failing" || queue.state === "stale") ?? [];
  const mail = status ? status.mailWaiting + status.mailFailed : 0;
  const healthy = status?.running && problems.length === 0 && mail === 0;

  return (
    <section className="om-card" aria-labelledby="background-work-title">
      <div className="om-settings-card-head">
        <div className="om-object-row-body">
          <h3 id="background-work-title" className="om-object-row-title">{t("title")}</h3>
          <div className="om-object-row-meta" role="status">
            {failed ? t("loadError") : !status?.running ? t("off") : healthy ? t("healthy") : t("problems")}
          </div>
        </div>
        <button type="button" className="om-button om-button-secondary" onClick={() => void load()}>
          <RefreshCw size={14} aria-hidden="true" />{t("refresh")}
        </button>
      </div>
      {status?.running && !healthy ? (
        <ul className="om-background-problems">
          {status.mailWaiting > 0 ? <li data-state="stale">{t("mailWaiting", { count: status.mailWaiting })}</li> : null}
          {status.mailFailed > 0 ? <li data-state="failing">{t("mailFailed", { count: status.mailFailed })}</li> : null}
          {problems.map((queue) => (
            <li key={queue.name} data-state={queue.state}>
              {t(`state.${queue.state}`, { name: KNOWN.has(queue.name) ? t(`queues.${queue.name}`) : queue.name })}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="om-hint">{t("hint")}</p>
    </section>
  );
}
