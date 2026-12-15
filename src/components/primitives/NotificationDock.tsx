"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
const DockContext = createContext<HTMLElement | null>(null);
/** One portal destination coordinates tasks, downloads and transient confirmations. */
export function NotificationDock({ children }: { children: ReactNode }) {
  const t = useTranslations("common");
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [placement, setPlacement] = useState<{ bottom: number; right: number; maxHeight: number }>();
  const [compact, setCompact] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [hasCollapsibleNotifications, setHasCollapsibleNotifications] = useState(false);
  useEffect(() => {
    let frame = 0;
    let observedChat: Element | null = null;
    let observedModal: Element | null = null;
    const measure = () => {
      // Empty toast regions remain mounted for aria-live; they are not notices.
      const hasContent = [...(element?.querySelectorAll<HTMLElement>(".om-notification-slot:not([data-always-visible])") ?? [])]
        .some(slot => Boolean(slot.textContent?.trim()));
      setHasCollapsibleNotifications(hasContent);
      if (!hasContent) setExpanded(false);
      const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"],dialog[open]')];
      const modal = dialogs.filter(d => d.getClientRects().length > 0).at(-1);
      setHost(modal ?? document.body);
      if (observedModal !== modal) { if (observedModal) resize?.unobserve(observedModal); observedModal = modal ?? null; if (modal) resize?.observe(modal); }
      const chat = document.querySelector<HTMLElement>("[data-floating-manager-chat]:not([hidden])");
      if (observedChat !== chat) { if (observedChat) resize?.unobserve(observedChat); observedChat = chat; if (chat) resize?.observe(chat); }
      const bounds = chat?.getBoundingClientRect();
      let next: {bottom:number;right:number;maxHeight:number} | undefined;
      let collapse = false;
      if (modal) {
        const box = modal.getBoundingClientRect(), below = window.innerHeight - box.bottom - 28, above = box.top - 28;
        if (below >= 120) next = {bottom:16,right:16,maxHeight:below};
        else if (above >= 120) next = {bottom:window.innerHeight-box.top+12,right:16,maxHeight:above};
        else if (box.left >= 408) next = {bottom:16,right:window.innerWidth-box.left+12,maxHeight:window.innerHeight-32};
        else { collapse = true; next = {bottom:16,right:16,maxHeight:Math.min(360,window.innerHeight-32)}; }
      } else if (bounds && bounds.height > 0) {
        next = bounds.left >= 408
          ? {bottom:16,right:window.innerWidth-bounds.left+12,maxHeight:window.innerHeight-32}
          : {bottom:window.innerHeight-bounds.top+12,right:16,maxHeight:Math.max(80,bounds.top-28)};
      }
      setCompact(collapse);
      setPlacement(old => old?.bottom === next?.bottom && old?.right === next?.right && old?.maxHeight === next?.maxHeight ? old : next);
    };
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "open", "aria-modal"] });
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    measure();
    window.addEventListener("resize", schedule);
    return () => { observer.disconnect(); resize?.disconnect(); cancelAnimationFrame(frame); window.removeEventListener("resize", schedule); };
  }, [element]);
  return <DockContext.Provider value={element}>
    {children}
    {host ? createPortal(<div ref={setElement} className="om-notification-dock" data-compact={compact && !expanded || undefined} onPointerDown={e => e.stopPropagation()} onPointerUp={e => e.stopPropagation()} onClick={e => e.stopPropagation()} role="region" aria-label={t("notifications")} style={placement}><button hidden={!compact || !hasCollapsibleNotifications} className="om-notice-overflow om-notification-summary" type="button" aria-expanded={expanded} onClick={() => setExpanded(v => !v)}>{expanded ? t("showLessNotifications") : t("notifications")}</button></div>, host) : null}
  </DockContext.Provider>;
}
export function NotificationSlot({ children, order, alwaysVisible = false }: { children: ReactNode; order: number; alwaysVisible?: boolean }) {
  const target = useContext(DockContext);
  return target ? createPortal(<div className="om-notification-slot" data-always-visible={alwaysVisible || undefined} style={{ order }}>{children}</div>, target) : <>{children}</>;
}
