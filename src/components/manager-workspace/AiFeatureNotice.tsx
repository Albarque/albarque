"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import type { AiCapabilities, AiReadinessReason } from "@/lib/ai-capabilities";
import { AI_PROVIDER_CHANGED } from "@/components/settings/AiProviderSettings";
export function useAiCapabilities(identity = "current", workflow?: "chat") {
  const { workspaceOps } = useProductTransport();
  const [state, setState] = useState<{ identity: string; ai: AiCapabilities }>();
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      try {
        const response = await workspaceOps.capabilities({ workflow, signal: controller.signal });
        if (!response.ok) return;
        const payload = response.value;
        if (!controller.signal.aborted && payload.ai) setState({ identity, ai: payload.ai });
      } catch { /* Keep manual controls available if capability lookup fails. */ }
    };
    void load();
    window.addEventListener("focus", load);
    window.addEventListener(AI_PROVIDER_CHANGED, load);
    return () => { controller.abort(); window.removeEventListener("focus", load); window.removeEventListener(AI_PROVIDER_CHANGED, load); };
  }, [identity, workflow, workspaceOps]);
  return state?.identity === identity ? state.ai : undefined;
}
const NOTICE: Record<Exclude<AiReadinessReason, "ready">, { message: string; settings?: string }> = {
  not_entitled: { message: "notEntitled" },
  not_connected: { message: "notConnected", settings: "connect" },
  key_rejected: { message: "keyRejected", settings: "checkKey" },
  cooling_down: { message: "coolingDown" },
};
/** Says why AI is not ready, from its readiness reason, with the one step that helps. */
export function AiFeatureNotice({ ai }: { ai?: AiCapabilities }) {
  const t = useTranslations("aiNotice");
  if (!ai || ai.reason === "ready") return null;
  const notice = NOTICE[ai.reason];
  return <p role="status" className="quiet" style={{ margin: 0, padding: "var(--space-2) var(--space-4)" }}>
    {t(notice.message)}
    {notice.settings ? <> <Link href={"/settings/runtime" as never}>{t(notice.settings)}</Link></> : null}
    {" "}<Link href={"/settings/ai-features" as never}>{t("whatAiAdds")}</Link>
    {ai.reason === "not_entitled" && ai.upgradeUrl ? <> <a href={ai.upgradeUrl}>{t("upgrade")}</a></> : null}
  </p>;
}
