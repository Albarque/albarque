"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { onChange } from "@/lib/change-events";
import { startBackoffPolling } from "@/lib/visible-polling";
import { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { ConversationStatus } from "./ConversationStatus";
import type { EmailTriageV2 } from "@/lib/types";
export function SentConversationStatus({ draftId }: { draftId: string }) {
  const { emailTools } = useProductTransport();
 const interfaceLocale = useLocale(), zh = interfaceLocale === "zh-CN", ja = interfaceLocale === "ja";
 const [triage, setTriage] = useState<EmailTriageV2 | null>(null);
 useEffect(() => {
  const controller = new AbortController(); let revision = 0;
  const refresh = async () => {
   if (document.hidden) return;
   const current = ++revision;
   try { const response = await emailTools.sentConversation.status(draftId, controller.signal);
    if (!response.ok) return;
    const value = response.value; if (!controller.signal.aborted && current === revision) setTriage(value.triage ?? null);
   } catch { /* A confirmed send remains confirmed while its status is updating. */ }
  };
  void refresh(); const stopPolling = startBackoffPolling(30000, () => void refresh());
  const wake = () => void refresh(); const stopMailbox = onChange("emailConversation", wake); window.addEventListener("focus", wake); document.addEventListener("visibilitychange", wake);
  return () => { controller.abort(); stopPolling(); stopMailbox(); window.removeEventListener("focus", wake); document.removeEventListener("visibilitychange", wake); };
 }, [draftId, emailTools]);
 return triage ? <ConversationStatus message={{ triage }} /> : <p className="quiet" role="status">{(interfaceLocale === "ja" ? "会話状況を自動更新しています…" : zh ? "正在自动更新会话状态…" : "Updating conversation status automatically…")}</p>;
}
