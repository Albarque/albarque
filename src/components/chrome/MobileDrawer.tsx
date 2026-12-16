"use client";
import Link from "next/link";
import type { AccountPlan } from "@/lib/account-plan";
import { PlanBadge } from "./PlanBadge";
import { useLayoutEffect, useEffect, useRef } from "react";
import Image from "next/image";
import { useTranslations } from "next-intl";
import { X } from "lucide-react";
import { NavigationSections, type PinnedExtension } from "./Sidebar";
export function MobileDrawer({
  plan,
  open,
  onClose,
  onPrefetch,
  active,
  counts,
  onSelect,
  pins
}: {
  plan?: AccountPlan;
  open: boolean;
  onClose: () => void;
  onPrefetch?: (id: string) => void;
  active: string;
  counts?: Partial<Record<string, number>>;
  onSelect: (id: string) => void;
  pins?: PinnedExtension[];
}) {
  const t = useTranslations("common");
  const tPlan = useTranslations("accountPlan");
  const drawerRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  useLayoutEffect(() => { onCloseRef.current = onClose; });

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusTimer = window.setTimeout(() => closeRef.current?.focus(), 0);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const focusable = drawerRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (!focusable || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
      window.setTimeout(() => previousFocusRef.current?.focus(), 0);
    };
  }, [open]);

  if (!open) return null;

  return (
    <>
      <div
        className="om-drawer-overlay"
        data-open="true"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        ref={drawerRef}
        className="om-drawer"
        data-open="true"
        aria-label={t("navigationMenu")}
        role="dialog"
        aria-modal="true"
      >
        <div className="om-drawer-header">
          <span className="om-brand-mark">
            <span className="om-brand-mark-icon" aria-hidden="true"><Image src="/brand/albarque-icon-192.png" alt="" width={28} height={28} priority /></span>
            <span>Albarque</span><PlanBadge plan={plan} linked onNavigate={onClose} />
          </span>
          <button ref={closeRef} type="button" className="om-icon-button" aria-label={t("closeNavigation")} onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        {plan?.tier === "free" ? <div className="om-drawer-subscribe"><Link href={"/settings/plan" as never} className="om-button om-button-primary" onClick={onClose}>{tPlan("subscribe")}</Link></div> : null}
        <div className="om-drawer-navigation">
          <NavigationSections active={active} counts={counts} onPrefetch={onPrefetch} onSelect={onSelect} pins={pins} />
        </div>
      </aside>
    </>
  );
}
