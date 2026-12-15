"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
export const WEB_UPDATE_CHECK_COOLDOWN_MS = 5 * 60 * 1000;
type VersionPayload = {
  buildId?: unknown;
  latestTag?: unknown;
};
export type WebUpdateBannerProps = {
  currentBuildId?: string;
  cooldownMs?: number;
  onRefresh?: () => void;
};
/**
 * Checks the static CDN-cached /version.json when the user returns to an
 * already-open tab or app window (with a cooldown so rapid focus changes do
 * not spam requests). Prompts for a manual reload instead of interrupting
 * active drafts or forms.
 */
export function WebUpdateBanner({
  currentBuildId = process.env.NEXT_PUBLIC_APP_BUILD_ID ?? "",
  cooldownMs = WEB_UPDATE_CHECK_COOLDOWN_MS,
  onRefresh
}: WebUpdateBannerProps) {
  const t = useTranslations("webUpdate");
  const [availableBuildId, setAvailableBuildId] = useState<string | null>(null);
  const [dismissedBuildId, setDismissedBuildId] = useState<string | null>(null);
  const lastCheckAtRef = useRef<number>(0);
  const inFlightRef = useRef(false);

  const checkForUpdate = useCallback(async () => {
    if (!currentBuildId || inFlightRef.current) return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    const now = Date.now();
    if (lastCheckAtRef.current > 0 && now - lastCheckAtRef.current < cooldownMs) return;

    inFlightRef.current = true;
    lastCheckAtRef.current = now;
    try {
      const response = await fetch("/version.json", {
        credentials: "same-origin",
        cache: "no-cache"
      });
      if (!response.ok) return;
      const payload = (await response.json().catch(() => null)) as VersionPayload | null;
      const nextBuildId = typeof payload?.buildId === "string" ? payload.buildId.trim() : "";
      if (nextBuildId && nextBuildId !== currentBuildId) {
        setAvailableBuildId(nextBuildId);
      }
    } catch {
      // Best-effort check; transient offline/network errors are ignored.
    } finally {
      inFlightRef.current = false;
    }
  }, [cooldownMs, currentBuildId]);

  useEffect(() => {
    if (!currentBuildId) return;
    const onVisibilityOrFocus = () => {
      if (document.visibilityState === "hidden") return;
      void checkForUpdate();
    };
    document.addEventListener("visibilitychange", onVisibilityOrFocus);
    window.addEventListener("focus", onVisibilityOrFocus);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityOrFocus);
      window.removeEventListener("focus", onVisibilityOrFocus);
    };
  }, [checkForUpdate, currentBuildId]);

  if (!availableBuildId || availableBuildId === dismissedBuildId) {
    return null;
  }

  const handleRefresh = () => {
    if (onRefresh) {
      onRefresh();
      return;
    }
    window.location.reload();
  };

  return (
    <div className="om-web-update-banner" role="status" aria-live="polite">
      <span className="om-web-update-text">{t("available")}</span>
      <div className="om-web-update-actions">
        <button
          type="button"
          className="om-button om-button-quiet"
          onClick={() => setDismissedBuildId(availableBuildId)}
        >
          {t("later")}
        </button>
        <button
          type="button"
          className="om-button om-button-primary"
          onClick={handleRefresh}
        >
          {t("refresh")}
        </button>
      </div>
    </div>
  );
}
