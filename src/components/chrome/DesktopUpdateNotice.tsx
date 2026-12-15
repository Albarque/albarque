"use client";
import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Download } from "lucide-react";
import { desktopBridge, type UpdateState } from "@/components/settings/DesktopAppSettings";
const DISMISSED_KEY = "albarque:update-notice-dismissed";
function dismissedVersion() {
  try { return window.localStorage.getItem(DISMISSED_KEY); } catch { return null; }
}
/**
 * In the desktop app: once an update has downloaded, says so above the page
 * with a Restart button. Without it the update only installed, unannounced,
 * the next time Albarque quit. "Later" hides it for that version; it still
 * installs on quit, and Settings keeps the Restart button.
 */
export function DesktopUpdateNotice() {
  const t = useTranslations("desktopSettings.updates.notice");
  const locale = useLocale();
  const [update, setUpdate] = useState<UpdateState | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const bridge = desktopBridge();
    if (!bridge) return;
    setDismissed(dismissedVersion());
    let active = true;
    void bridge.getSettings().then((settings) => { if (active) setUpdate(settings.update ?? null); }).catch(() => undefined);
    const stop = bridge.onUpdateChange?.((state) => setUpdate(state));
    return () => { active = false; stop?.(); };
  }, []);

  // The desktop app's own windows (starting, updating) use the app's language.
  useEffect(() => {
    void desktopBridge()?.setSettings({ locale }).catch(() => undefined);
  }, [locale]);

  const version = update?.status === "ready" ? update.availableVersion : null;
  if (!version || version === dismissed) return null;

  const later = () => {
    try { window.localStorage.setItem(DISMISSED_KEY, version); } catch { /* shown again next time */ }
    setDismissed(version);
  };
  const restart = async () => {
    setRestarting(true); setFailed(false);
    try {
      // The app quits when it accepts; it declines when the update is no longer ready.
      const settings = await desktopBridge()?.installUpdate?.();
      if (settings?.restarting === false || (settings?.restarting === undefined && settings?.update?.status !== "ready")) setRestarting(false);
    } catch { setFailed(true); setRestarting(false); }
  };

  return (
    <div className="om-web-update-banner om-desktop-update-notice" role="status" aria-live="polite">
      <span className="om-web-update-text">
        <Download size={15} aria-hidden="true" />
        <span><strong>{t("title", { version })}</strong> {failed ? t("failed") : t("body")}</span>
      </span>
      <div className="om-web-update-actions">
        <button type="button" className="om-button om-button-quiet" onClick={later} disabled={restarting}>{t("later")}</button>
        <button type="button" className="om-button om-button-primary" onClick={() => void restart()} disabled={restarting}>
          {restarting ? t("restarting") : t("restart")}
        </button>
      </div>
    </div>
  );
}
