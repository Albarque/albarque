"use client";
import { startConnectorAuthorization } from "@/lib/client-navigation";
import { useProductTransport } from "@/lib/product-transport/context";
import { CalendarDays, Link2, Unplug } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { NestedBackLink } from "@/components/primitives/NestedBack";
import { getAlbarquePublicOrigin } from "@/lib/host-routing";
type Status = { connected: boolean; email?: string; reauthRequired: boolean; proposalEventSyncEnabled: boolean };
const disconnectedStatus: Status = { connected: false, reauthRequired: false, proposalEventSyncEnabled: true };
export function CalendarConnectorSettings() {
  const { app } = useProductTransport();
  const t = useTranslations("route.email.settings.connectors");
  const privacyPolicyUrl = new URL("/privacy", getAlbarquePublicOrigin()).toString();
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState<"sync" | "disconnect" | null>(null);
  const [error, setError] = useState<"loadError" | "saveError" | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void app.calendarGoogle.status({ signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const next = await response.json() as Status;
        if (!controller.signal.aborted) setStatus(next);
      })
      .catch(() => { if (!controller.signal.aborted) setError("loadError"); });
    return () => controller.abort();
  }, [attempt, app]);

  async function disconnect() {
    setBusy("disconnect");
    setError(null);
    try {
      const response = await app.calendarGoogle.disconnect();
      if (!response.ok) throw new Error();
      setStatus(disconnectedStatus);
    } catch {
      setError("saveError");
    } finally {
      setBusy(null);
    }
  }

  async function setProposalEventSyncEnabled(proposalEventSyncEnabled: boolean) {
    if (!status) return;
    setBusy("sync");
    setError(null);
    try {
      const response = await app.calendarGoogle.saveProposalSync({ proposalEventSyncEnabled });
      if (!response.ok) throw new Error();
      setStatus(await response.json() as Status);
    } catch {
      setError("saveError");
    } finally {
      setBusy(null);
    }
  }

  const connected = Boolean(status?.connected);
  const reauthRequired = Boolean(status?.reauthRequired);
  return <div>
    <NestedBackLink destination="settingsCalendar" style={{ marginBottom: "var(--space-3)" }} />
    <h2 className="om-section-title">{t("title")}</h2>
    <p className="om-hint" style={{ marginBottom: "var(--space-4)" }}>{t("intro")}</p>
    {!status ? <section className="om-card om-calendar-connector-card">
      {error ? <>
        <p role="alert">{t(error)}</p>
        <div className="om-actions-row">
          <button type="button" className="om-button om-button-secondary" onClick={() => {
            setError(null);
            setAttempt(current => current + 1);
          }}>{t("retry")}</button>
        </div>
      </> : <p role="status">{t("loading")}</p>}
    </section> : <article className="om-card om-calendar-connector-card">
      {error ? <p className="om-banner om-banner-warning" role="alert">{t(error)}</p> : null}
      <div className="om-settings-card-head"><div className="om-object-row-body"><div className="om-object-row-title"><CalendarDays size={18} /> Google Calendar</div>{reauthRequired || connected ? <div className="om-object-row-meta">{reauthRequired ? t("reauthHint") : t("connectedAs", { email: status?.email ?? "" })}</div> : null}</div><span className={"om-badge " + (reauthRequired ? "om-badge-amber" : connected ? "om-badge-green" : "om-badge-amber")}>{reauthRequired ? t("reauthBadge") : connected ? t("connectedBadge") : t("notConnectedBadge")}</span></div>
      <p className="quiet">{t.rich("privacyBody", {
        privacyLink: (chunks) => <a href={privacyPolicyUrl}>{chunks}</a>
      })}</p>
      {connected ? <label className="om-calendar-filter"><input type="checkbox" checked={status?.proposalEventSyncEnabled ?? true} disabled={busy !== null} onChange={(event) => void setProposalEventSyncEnabled(event.target.checked)} /> {t("syncLabel")}</label> : null}
      {connected ? <p className="quiet">{t("syncHint")}</p> : null}
      <div className="om-actions-row"><button className="om-button om-button-primary" type="button" disabled={busy !== null} onClick={() => startConnectorAuthorization("calendar")}><Link2 size={15} />{connected ? t("reconnectButton") : t("connectButton")}</button>{connected ? <button className="om-button om-button-secondary" type="button" disabled={busy !== null} onClick={() => void disconnect()}><Unplug size={15} />{busy === "disconnect" ? t("disconnectingButton") : t("disconnectButton")}</button> : null}</div>
    </article>}
  </div>;
}
