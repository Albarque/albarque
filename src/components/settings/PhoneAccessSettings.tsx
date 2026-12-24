"use client";
import { useCallback, useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Smartphone, Trash2 } from "lucide-react";
import QRCode from "qrcode";
/** desktop/phone-access.mjs */
type PhoneAccessState = {
  enabled: boolean; running: boolean; port: number | null; address: string | null;
  pairing: { code: string; url: string; expiresAt: number } | null;
  /** Missing or null until there is a relay to use (desktop/phone-relay.mjs). */
  relay?: { enabled: boolean; status: "off" | "connecting" | "not-allowed" | "certificate" | "certificate-failed" | "ready"; name: string | null } | null;
  phones: { id: string; name: string; createdAt: number; lastSeenAt: number }[];
};
type PhoneAccessAction = "get" | "enable" | "address" | "relay" | "pair" | "cancel" | "remove";
type PhoneAccessBridge = {
  /** Older desktop builds leave it out. */
  phoneAccess?(action: PhoneAccessAction, value?: string | boolean): Promise<{ state?: PhoneAccessState; error?: string }>;
};
const ERRORS = ["invalid-address", "not-ready", "full"] as const;
function phoneBridge() {
  return typeof window === "undefined" ? undefined : (window as Window & { albarqueDesktop?: PhoneAccessBridge }).albarqueDesktop?.phoneAccess;
}
/** Settings > Desktop app: open this computer's Albarque on the user's own phone, through Tailscale. */
export function PhoneAccessSettings() {
  const t = useTranslations("phoneAccess");
  const locale = useLocale();
  const [state, setState] = useState<PhoneAccessState | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [qr, setQr] = useState<{ url: string; image: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = useCallback(async (action: PhoneAccessAction, value?: string | boolean) => {
    const answer = await phoneBridge()?.(action, value);
    if (answer?.state) setState(answer.state);
    return answer;
  }, []);

  // Offered only where the server supports it: not in a browser, on a phone or in a temporary session.
  useEffect(() => {
    void phoneBridge()?.("get").then((answer) => { if (answer.state) setState(answer.state); }).catch(() => undefined);
  }, []);

  // The connection and certificate take a few seconds, and may change later.
  const followRelay = Boolean(state?.relay?.enabled);
  useEffect(() => {
    if (!followRelay) return;
    const timer = window.setInterval(() => void run("get").catch(() => undefined), 3000);
    return () => window.clearInterval(timer);
  }, [followRelay, run]);

  const pairingUrl = state?.pairing?.url;
  useEffect(() => {
    if (!pairingUrl) return;
    let current = true;
    void QRCode.toDataURL(pairingUrl, { margin: 2, width: 220 }).then((image) => { if (current) setQr({ url: pairingUrl, image }); }).catch(() => undefined);
    // Follow the pairing until the phone connects or the code expires.
    const timer = window.setInterval(() => void run("get").catch(() => undefined), 2000);
    return () => { current = false; window.clearInterval(timer); };
  }, [pairingUrl, run]);

  async function change(action: PhoneAccessAction, value?: string | boolean) {
    setBusy(true); setError("");
    try {
      const answer = await run(action, value);
      if (answer?.error) {
        const known = ERRORS.find((code) => code === answer.error);
        setError(known ? t(`errors.${known}`) : t("errors.failed"));
      } else if (action === "address") setAddress(null);
    } catch { setError(t("errors.failed")); } finally { setBusy(false); }
  }

  if (!state) return null;
  const pairing = state.pairing ? (
    <div role="group" aria-label={t("connect")}>
      <p>{t("scan")}</p>
      {/* eslint-disable-next-line @next/next/no-img-element -- a generated data URL */}
      {qr?.url === state.pairing.url ? <img src={qr.image} width={220} height={220} alt={t("qrAlt")} /> : null}
      <p>{t("code")} <strong><code>{`${state.pairing.code.slice(0, 5)}-${state.pairing.code.slice(5)}`}</code></strong></p>
      <p className="om-hint">{t("codeHint")}</p>
      <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={() => void change("cancel")}>{t("cancel")}</button>
    </div>
  ) : null;
  const connect = (way: "relay" | "tailscale") => (
    <button type="button" className="om-button om-button-primary" disabled={busy} onClick={() => void change("pair", way)}>
      <Smartphone size={14} aria-hidden="true" />{t("connect")}
    </button>
  );
  const relay = state.relay;
  const tailscalePairing = Boolean(state.address && state.pairing?.url.startsWith(`${state.address}/`));
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  return (
    <section className="om-card" aria-labelledby="phone-access-title">
      <h3 id="phone-access-title" className="om-card-title">{t("title")}</h3>
      <p className="om-hint">{t("description")}</p>
      {relay ? (
        <>
          <label className="om-check-row">
            <input type="checkbox" checked={relay.enabled} disabled={busy} onChange={(event) => void change("relay", event.target.checked)} />
            {t("relay.enable")}
          </label>
          <p className="om-hint">{t("relay.hint")}</p>
          {relay.enabled && relay.status !== "off" ? <p role="status">{t(`relay.status.${relay.status}`)}</p> : null}
          {relay.status === "not-allowed" && relay.name ? <p><code className="om-desktop-path">{relay.name}</code></p> : null}
          {relay.status === "ready" && !state.pairing ? connect("relay") : null}
          {tailscalePairing ? null : pairing}
        </>
      ) : null}
      <label className="om-check-row">
        <input type="checkbox" checked={state.enabled} disabled={busy} onChange={(event) => void change("enable", event.target.checked)} />
        {relay ? t("relay.tailscale") : t("enable")}
      </label>
      {state.enabled && !state.running ? <p role="alert">{t("notRunning")}</p> : null}
      {state.enabled && state.running ? (
        <>
          <p>{t("installStep")}</p>
          <p>{t("commandStep")}</p>
          <p><code className="om-desktop-path">{`tailscale serve --bg ${state.port}`}</code></p>
          <form onSubmit={(event) => { event.preventDefault(); void change("address", address ?? state.address ?? ""); }}>
            <label className="om-field">
              {t("address")}
              <input className="om-input" value={address ?? state.address ?? ""} disabled={busy} required placeholder="https://my-pc.example.ts.net" spellCheck={false} autoComplete="off" onChange={(event) => setAddress(event.target.value)} />
            </label>
            {address !== null && address !== state.address ? <button type="submit" className="om-button om-button-secondary" disabled={busy}>{t("saveAddress")}</button> : null}
          </form>
          {state.address && !state.pairing ? (
            connect("tailscale")
          ) : null}
        </>
      ) : null}
      {tailscalePairing ? pairing : null}
      {state.phones.length ? (
        <>
          <h4>{t("phones")}</h4>
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {state.phones.map((phone) => (
              <li key={phone.id} className="om-settings-card-head">
                <div className="om-object-row-body">
                  <div className="om-object-row-title">{phone.name}</div>
                  <div className="om-object-row-meta">{t("lastUsed", { date: date.format(phone.lastSeenAt) })}</div>
                </div>
                <button type="button" className="om-button om-button-secondary" disabled={busy} aria-label={t("removeName", { name: phone.name })} onClick={() => void change("remove", phone.id)}>
                  <Trash2 size={14} aria-hidden="true" />{t("remove")}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
      <p className="om-hint">{t("limits")}</p>
    </section>
  );
}
