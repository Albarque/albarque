"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslations } from "next-intl";
const DockContext = createContext<HTMLElement | null>(null);
const DockCrowdedContext = createContext(false);
/** True when an open window leaves no room beside it, so the dock covers part of that window. */
export function useNotificationDockCrowded() { return useContext(DockCrowdedContext); }
/** One portal destination coordinates tasks, downloads and transient confirmations. */
export function NotificationDock({ children }: { children: ReactNode }) {
  const t = useTranslations("common");
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [placement, setPlacement] = useState<{ bottom: number; right: number; maxHeight: number }>();
  const [crowded, setCrowded] = useState(false);
  useEffect(() => {
    let frame = 0;
    let observedChat: Element | null = null;
    let observedModal: Element | null = null;
    const measure = () => {
      const dialogs = [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"],dialog[open]')];
      const modal = dialogs.filter(d => d.getClientRects().length > 0).at(-1);
      setHost(modal ?? document.body);
      if (observedModal !== modal) { if (observedModal) resize?.unobserve(observedModal); observedModal = modal ?? null; if (modal) resize?.observe(modal); }
      const chat = document.querySelector<HTMLElement>("[data-floating-manager-chat]:not([hidden])");
      if (observedChat !== chat) { if (observedChat) resize?.unobserve(observedChat); observedChat = chat; if (chat) resize?.observe(chat); }
      const bounds = chat?.getBoundingClientRect();
      let next: {bottom:number;right:number;maxHeight:number} | undefined;
      let covers = false;
      if (modal) {
        const box = modal.getBoundingClientRect(), rightSpace = window.innerWidth - box.right, below = window.innerHeight - box.bottom - 28, above = box.top - 28;
        if (below >= 120) next = {bottom:16,right:16,maxHeight:below};
        else if (above >= 120) next = {bottom:window.innerHeight-box.top+12,right:16,maxHeight:above};
        else if (box.left >= 408) next = {bottom:16,right:window.innerWidth-box.left+12,maxHeight:window.innerHeight-32};
        // The dock is 376px wide; keep at least 8px on each side of it.
        else if (rightSpace >= 392) next = {bottom:16,right:Math.min(16,rightSpace-384),maxHeight:window.innerHeight-32};
        else { covers = true; next = {bottom:16,right:16,maxHeight:Math.min(360,window.innerHeight-32)}; }
      } else if (bounds && bounds.height > 0) {
        next = bounds.left >= 408
          ? {bottom:16,right:window.innerWidth-bounds.left+12,maxHeight:window.innerHeight-32}
          : {bottom:window.innerHeight-bounds.top+12,right:16,maxHeight:Math.max(80,bounds.top-28)};
      }
      setCrowded(covers);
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
  return <DockContext.Provider value={element}><DockCrowdedContext.Provider value={crowded}>
    {children}
    {host ? createPortal(<div ref={setElement} className="om-notification-dock" onPointerDown={e => e.stopPropagation()} onPointerUp={e => e.stopPropagation()} onClick={e => e.stopPropagation()} role="region" aria-label={t("notifications")} style={placement} />, host) : null}
  </DockCrowdedContext.Provider></DockContext.Provider>;
}
export function NotificationSlot({ children, order }: { children: ReactNode; order: number }) {
  const target = useContext(DockContext);
  return target ? createPortal(<div className="om-notification-slot" style={{ order }}>{children}</div>, target) : <>{children}</>;
}
