"use client";
import { startConnectorAuthorization } from "@/lib/client-navigation";
import { useBrowserState } from "@/lib/use-render-inputs";
import { useProductTransport } from "@/lib/product-transport/context";
import { CalendarDays, Mail } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
type CalendarState = "loading" | "connected" | "disconnected" | "reauth" | "error";
export function BootstrapConnections({
  emailConnected,
  onConnectEmail,
  onContinue
}: {
  emailConnected: boolean;
  onConnectEmail: () => void;
  onContinue: () => void;
}) {
  const { desk } = useProductTransport();
  const t = useTranslations("bootstrap.connections");
  const [calendarState, setCalendarState] = useState<CalendarState>("loading");
  const [calendarOAuthFailed] = useBrowserState(false, () => new URLSearchParams(window.location.search).get("calendar_oauth") === "error");
  const [emailOAuthFailed] = useBrowserState(false, () => ["gmail_oauth", "mail_oauth"].some(key => new URLSearchParams(window.location.search).get(key) === "error"));
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    heading.current?.focus();
    const url = new URL(window.location.href);
    if (url.searchParams.has("calendar_oauth")) {
      url.searchParams.delete("calendar_oauth");
      url.searchParams.delete("reason");
      window.history.replaceState(window.history.state, "", url);
    }

    const controller = new AbortController();
    void desk.calendarConnector.googleStatus({ signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Calendar status unavailable");
        const status = await response.json() as { connected: boolean; reauthRequired: boolean };
        if (!controller.signal.aborted) {
          setCalendarState(status.reauthRequired ? "reauth" : status.connected ? "connected" : "disconnected");
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setCalendarState("error");
      });

    return () => controller.abort();
  }, [desk.calendarConnector]);

  const calendarConnected = calendarState === "connected";
  const count = Number(emailConnected) + Number(calendarConnected);

  return (
    <main className="bootstrap-shell">
      <section className="bootstrap-card bootstrap-connections" aria-labelledby="connection-heading">
        <header className="bootstrap-connection-intro">
          <span className="bootstrap-ready">{t("ready")}</span>
          <h1 id="connection-heading" ref={heading} tabIndex={-1}>{t("title")}</h1>
          <p className="quiet">{t("description")}</p>
        </header>
        <ul className="bootstrap-connection-list">
          <li>
            <span className="bootstrap-connection-icon"><Mail size={21} aria-hidden /></span>
            <div>
              <h2>{t("emailTitle")}</h2>
              <p>{t("emailDescription")}</p>
              <small>{t(emailConnected ? "connected" : "optional")}</small>
              {!emailConnected && emailOAuthFailed && <p role="status">{t("emailAuthorizationFailed")}</p>}
            </div>
            {!emailConnected && <button className="secondary-button" onClick={onConnectEmail} type="button">{t("connectEmail")}</button>}
          </li>
          <li>
            <span className="bootstrap-connection-icon"><CalendarDays size={21} aria-hidden /></span>
            <div>
              <h2>{t("calendarTitle")}</h2>
              <p>{t("calendarDescription")}</p>
              <small aria-live="polite">
                {t(calendarState === "disconnected" ? "optional" : calendarState)}
              </small>
              {calendarOAuthFailed && <p role="status">{t("authorizationFailed")}</p>}
            </div>
            {!calendarConnected && calendarState !== "loading" && (
              <button
                className="secondary-button"
                onClick={() => startConnectorAuthorization("calendarSetup")}
                type="button"
              >
                {t(calendarState === "reauth" ? "reconnectCalendar" : "connectCalendar")}
              </button>
            )}
          </li>
        </ul>
        <footer className="bootstrap-connection-footer">
          <small className="quiet" aria-live="polite">{t("progress", { count })}</small>
          <button className="connect-button" onClick={onContinue} type="button">{t("continue")}</button>
        </footer>
      </section>
    </main>
  );
}
