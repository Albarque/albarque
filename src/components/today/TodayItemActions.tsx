"use client";
import { Check, Pin, X, MessageCircle } from "lucide-react";
import { useLocale } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
export function TodayItemActions({ title, pinned, onPin, onDone, onDismiss, onChat, hideDone = false, assistantName = "Alba" }: {
  title: string; pinned: boolean; onPin: () => void; onDone: () => void; onDismiss: () => void;
  hideDone?: boolean;
  onChat?: () => void; assistantName?: string;
}) {
  const locale = useLocale();
  const complete = localizedCopy(locale, "Mark as done", "标为完成", "完了にする");
  const dismiss = localizedCopy(locale, "Dismiss", "移出今天", "今日から非表示");
  const pin = localizedCopy(locale, "Pin", "置顶", "ピン留め");
  const pinTitle = pinned ? localizedCopy(locale, "Unpin", "取消置顶", "ピン留めを解除") : pin;
  return <div className="om-today-item-actions">
    {onChat && <button type="button" className="om-today-item-action" title={localizedCopy(locale, `Ask ${assistantName}`, `问问 ${assistantName}`, `${assistantName} に相談`)}
      aria-label={localizedCopy(locale, `Ask ${assistantName} about ${title}`, `向 ${assistantName} 询问${title}`, `${title}について ${assistantName} に相談`)} onClick={onChat}><MessageCircle size={15} aria-hidden /></button>}
    <button type="button" className="om-today-item-action om-today-pin" title={pinTitle}
      aria-label={pin + ": " + title} aria-pressed={pinned} onClick={onPin}><Pin size={15} fill={pinned ? "currentColor" : "none"} aria-hidden /></button>
    {!hideDone && <button type="button" className="om-today-item-action" title={complete}
      aria-label={complete + ": " + title} onClick={onDone}><Check size={16} aria-hidden /></button>}
    <button type="button" className="om-today-item-action om-today-dismiss" title={dismiss}
      aria-label={dismiss + ": " + title} onClick={onDismiss}><X size={16} aria-hidden /></button>
  </div>;
}
