"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { useProductTransport } from "@/lib/product-transport/context";
/** Restarts automatic AI work that paused itself, then lets the caller check its state again. */
export function ResumeAutomationButton({ onResumed, disabled }: { onResumed: () => void; disabled?: boolean }) {
  const { app } = useProductTransport();
  const t = useTranslations("managerConversation.updates");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function resume() {
    setBusy(true); setFailed(false);
    try {
      const response = await app.automation.resume();
      if (!response.ok) throw new Error("resume failed");
      onResumed();
    } catch { setFailed(true); } finally { setBusy(false); }
  }
  return <>
    <button type="button" disabled={busy || disabled} onClick={() => void resume()}>{t(busy ? "resuming" : "resume")}</button>
    {failed ? <span role="alert">{t("resumeFailed")}</span> : null}
  </>;
}
