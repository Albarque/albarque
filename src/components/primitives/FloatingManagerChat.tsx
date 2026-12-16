"use client";
import { useHydrated } from "@/lib/use-render-inputs";
import { useLayoutEffect, useEffect, useId, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Sparkles, X } from "lucide-react";
import { useLocale } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import styles from "./floating-manager-chat.module.css";
type Props = {
  open: boolean; title: string; subtitle: string; children: ReactNode;
  triggerRef: RefObject<HTMLButtonElement | null>;
  onClose: (returnFocus?: boolean) => void;
  id?: string;
};
/** Visibility is presentation only: children remain mounted during dismissal. */
export function FloatingManagerChat({ open, title, subtitle, triggerRef, onClose, children, id }: Props) {
  const locale = useLocale(), headingId = useId(), panel = useRef<HTMLElement>(null);
  const mounted = useHydrated();
  const callbacks = useRef(onClose);
  useLayoutEffect(() => { callbacks.current = onClose; });
  useEffect(() => {
    if (!open || !mounted) return;
    panel.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target) && !triggerRef.current?.contains(event.target)) callbacks.current(false);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); callbacks.current(true); } };
    document.addEventListener("pointerdown", outside); document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [open, triggerRef, mounted]);
  if (!mounted) return null;
  return createPortal(<section data-floating-manager-chat ref={panel} id={id} role="dialog" aria-modal="false" aria-labelledby={headingId} className={styles.panel} hidden={!open}>
    <header className={styles.header}><span className={styles.mark}><Sparkles size={18} aria-hidden /></span><div><h2 id={headingId}>{title}</h2><p>{subtitle}</p></div><button className="om-icon-button" type="button" onClick={() => callbacks.current(true)} aria-label={localizedCopy(locale,"Close chat","关闭对话","チャットを閉じる")}><X size={18} aria-hidden /></button></header>
    <div className={styles.body}>{children}</div>
  </section>, document.body);
}
