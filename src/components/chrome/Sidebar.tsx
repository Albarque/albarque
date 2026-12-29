"use client";
import { Mail, Users, Sun, CalendarDays, FolderKanban, BookOpen, MessageSquareText, Puzzle, ChevronDown, Settings as SettingsIcon } from "lucide-react";
import { ExtensionIcon } from "@/components/extensions/ExtensionIcon";
import { AlbatrossIcon } from "@/components/primitives/AlbatrossIcon";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { useBrowserState } from "@/lib/use-render-inputs";
import { requestInboxMailbox } from "@/lib/inbox-view-selection";
import { useSidebarMailbox } from "@/lib/use-inbox-view-selection";
import { setSidebarInboxSlot, useSidebarInboxClaimed } from "./sidebar-inbox-slot";
/** An extension pinned to the top bar. `id` is its URL slug (the manifest's toolPrefix); its nav id is `ext:<slug>`. */
export type PinnedExtension = { id: string; label: string; icon: string };
type NavigationSectionsProps = {
  active: string;
  collapsed?: boolean;
  counts?: Partial<Record<string, number>>;
  onPrefetch?: (id: string) => void;
  onSelect: (id: string) => void;
  /** Extensions pinned to the top bar, in the user's order. */
  pins?: PinnedExtension[];
};
export function NavigationSections({
  active,
  collapsed = false,
  counts,
  onPrefetch,
  onSelect,
  pins = []
}: NavigationSectionsProps) {
  // On the Inbox page showing Sent, Trash and so on, that mailbox is marked instead of Inbox.
  const otherMailbox = useSidebarMailbox();
  const t = useTranslations("nav");
  const tWorkbench = useTranslations("workbench");
  const locale = useLocale();
  const NAV: { id: string; label: string; icon: ReactNode; badge?: number }[] = [
    { id: "today", label: t("today"), icon: <Sun size={18} /> },

    { id: "projects", label: t("projects"), icon: <FolderKanban size={18} /> },
    { id: "calendar", label: t("calendar"), icon: <CalendarDays size={18} /> },
    { id: "relationships", label: t("relationships"), icon: <Users size={18} /> },
    { id: "knowledge", label: t("knowledge"), icon: <BookOpen size={18} /> },
    ...pins.map(pin => ({ id: `ext:${pin.id}`, label: pin.label, icon: <ExtensionIcon name={pin.icon} size={18} /> })),
    { id: "extensions", label: t("extensions"), icon: <Puzzle size={18} /> }
  ];
  const INBOX = { id: "inbox", label: t("inbox"), icon: <Mail size={18} /> };
  const FEEDBACK = { id: "feedback", label: t("feedback"), icon: <MessageSquareText size={18} /> };

  function navItem(item: { id: string; label: string; icon: ReactNode; badge?: number }) {
    const isToday = item.id === "today";
    const badge = isToday && active === "today" ? 0 : counts?.[item.id] ?? item.badge;
    const unreadToday = isToday && badge ? localizedCopy(
      locale,
      badge === 1 ? "1 unread item" : `${badge} unread items`,
      `${badge} 项未读`,
      `未読 ${badge} 件`,
    ) : undefined;
    // Unread mail in Needs action and For review: a plain count, not a filter.
    const unreadInbox = item.id === "inbox" && badge ? localizedCopy(
      locale,
      `${badge} unread in Needs action and For review`,
      `需要行动和待查看中有 ${badge} 封未读`,
      `「アクションが必要」と「レビューが必要」に未読 ${badge} 件`,
    ) : undefined;
    const unreadLabel = unreadToday ?? unreadInbox;
    const accessibleLabel = unreadLabel ? `${item.label} · ${unreadLabel}` : collapsed ? item.label : undefined;
    return (
      <button
        key={item.id}
        type="button"
        className="om-nav-item"
        title={collapsed ? accessibleLabel : unreadInbox}
        data-guide-nav={item.id}
        aria-label={accessibleLabel}
        aria-current={active === item.id && !(item.id === "inbox" && otherMailbox) ? "page" : undefined}
        onFocus={() => onPrefetch?.(item.id)}
        onPointerEnter={() => onPrefetch?.(item.id)}
        onClick={() => {
          if (item.id === "inbox" && otherMailbox && requestInboxMailbox("inbox")) return;
          onSelect(item.id);
        }}
      >
        <span className="om-nav-item-icon" aria-hidden="true">{item.icon}</span>
        <span className="om-nav-item-label">{item.label}</span>
        {badge ? (
          <span className={isToday ? "om-nav-item-count om-nav-today-count" : "om-nav-item-count"}>
            {badge}
          </span>
        ) : null}
      </button>
    );
  }

  return (
    <>
      <div className="om-sidebar-kicker">{t("workspace")}</div>
      <nav className="om-sidebar-section" aria-label={tWorkbench("navLabel")}>
        {[INBOX, ...NAV].map(navItem)}
      </nav>
      <div className="om-sidebar-kicker">{t("settingsSection")}</div>
      <div className="om-sidebar-section">

        <button
          type="button"
          className="om-nav-item"
          aria-label={collapsed ? t("settings") : undefined}
          aria-current={active.startsWith("settings-") ? "page" : undefined}
          onFocus={() => onPrefetch?.("settings-account")}
          onPointerEnter={() => onPrefetch?.("settings-account")}
          onClick={() => onSelect("settings-account")}
        >
          <span className="om-nav-item-icon"><SettingsIcon size={18} /></span>
          <span className="om-nav-item-label">{t("settings")}</span>
        </button>
      </div>
    </>
  );
}
const WIDTH_KEY = "albarque.inbox.sidebarWidth";
const DEFAULT_WIDTH = 196;
const MIN_WIDTH = 176;
const MAX_WIDTH = 320;

function sidebarWidth(value: number) {
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(value)));
}

function readSidebarWidth() {
  try {
    const saved = Number(window.localStorage.getItem(WIDTH_KEY));
    if (Number.isFinite(saved) && saved > 0) return sidebarWidth(saved);
  } catch { /* Storage may be disabled. */ }
  return DEFAULT_WIDTH;
}

export function Sidebar({ inboxSections }: { inboxSections?: ReactNode }) {
  const t = useTranslations("nav");
  const inboxClaimed = useSidebarInboxClaimed();
  const [width, setWidth] = useBrowserState(DEFAULT_WIDTH, readSidebarWidth);
  const drag = useRef<{ id: number; x: number; width: number } | null>(null);

  function commitWidth(value: number) {
    const next = sidebarWidth(value);
    setWidth(next);
    try { window.localStorage.setItem(WIDTH_KEY, String(next)); } catch { /* Keep the in-memory width. */ }
  }

  return (
    <aside className="om-sidebar om-mail-sidebar" aria-label={t("mailSection")} style={{ width }}>
      <nav className="om-sidebar-section om-sidebar-mail" aria-label={t("mailSection")} id="om-mail-folders">
        <div ref={setSidebarInboxSlot} className="om-sidebar-inbox-folders-slot" />
        {inboxClaimed ? null : inboxSections}
      </nav>
      <div
        className="om-sidebar-resize"
        role="separator"
        tabIndex={0}
        aria-label={t("resizeMailSidebar")}
        aria-controls="om-mail-folders"
        aria-orientation="vertical"
        aria-valuemin={MIN_WIDTH}
        aria-valuemax={MAX_WIDTH}
        aria-valuenow={width}
        onPointerDown={event => {
          if (event.button !== 0 || !event.isPrimary) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, x: event.clientX, width };
        }}
        onPointerMove={event => {
          const start = drag.current;
          if (start?.id === event.pointerId) setWidth(sidebarWidth(start.width + event.clientX - start.x));
        }}
        onLostPointerCapture={event => {
          if (drag.current?.id !== event.pointerId) return;
          drag.current = null;
          commitWidth(width);
        }}
        onDoubleClick={() => commitWidth(DEFAULT_WIDTH)}
        onKeyDown={event => {
          if (event.key === "ArrowLeft") commitWidth(width - 8);
          else if (event.key === "ArrowRight") commitWidth(width + 8);
          else if (event.key === "Home") commitWidth(MIN_WIDTH);
          else if (event.key === "End") commitWidth(MAX_WIDTH);
          else return;
          event.preventDefault();
        }}
      />
    </aside>
  );
}
/** Inbox and the pages, plus Extensions and Settings at the end, as a row in the desktop top bar. */
export function TopNavigation({ active, counts, onPrefetch, onSelect, pins = [] }: Pick<NavigationSectionsProps, "active" | "counts" | "onPrefetch" | "onSelect" | "pins">) {
  const t = useTranslations("nav");
  const tWorkbench = useTranslations("workbench");
  const locale = useLocale();
  const pinSlot = useRef<HTMLDivElement>(null);
  const pinRail = useRef<HTMLDivElement>(null);
  const extensionControl = useRef<HTMLDivElement>(null);
  const extensionTrigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const [pinsFit, setPinsFit] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const hasPins = pins.length > 0;
  const overflow = hasPins && !pinsFit;
  const showMenu = overflow && menuOpen;

  useEffect(() => {
    const slot = pinSlot.current;
    const rail = pinRail.current;
    if (!slot || !rail || typeof ResizeObserver === "undefined") return;

    // The hidden rail keeps its intrinsic width so its visibility cannot change the fit.
    const observer = new ResizeObserver(() => {
      const available = slot.getBoundingClientRect().width;
      const desktopVisible = slot.getClientRects().length > 0;
      const fits = hasPins && desktopVisible && rail.getBoundingClientRect().width <= available;
      if (!fits && rail.contains(document.activeElement)) extensionTrigger.current?.focus();
      if (fits || !hasPins || !desktopVisible) {
        if (extensionControl.current?.contains(document.activeElement)) extensionTrigger.current?.focus();
        setMenuOpen(false);
      }
      setPinsFit(fits);
    });
    observer.observe(slot);
    observer.observe(rail);
    return () => observer.disconnect();
  }, [hasPins]);

  useEffect(() => {
    if (!showMenu) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !extensionControl.current?.contains(event.target)) setMenuOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [showMenu]);
  const pages = [
    { id: "inbox", label: t("inbox"), icon: <Mail size={16} /> },
    { id: "today", label: t("today"), icon: <Sun size={16} /> },

    { id: "projects", label: t("projects"), icon: <FolderKanban size={16} /> },
    { id: "calendar", label: t("calendar"), icon: <CalendarDays size={16} /> },
    { id: "relationships", label: t("relationships"), icon: <Users size={16} /> },
    { id: "knowledge", label: t("knowledge"), icon: <BookOpen size={16} /> }
  ];
  const utilities = [
    { id: "extensions", label: t("extensions"), icon: <Puzzle size={16} />, current: active === "extensions" },

    { id: "settings-account", label: t("settings"), icon: <SettingsIcon size={16} />, current: active.startsWith("settings-") }
  ];
  const item = (entry: { id: string; label: string; icon: ReactNode }, current: boolean, utility = false, pin = false) => {
    const badge = entry.id === "today" && active === "today" ? 0 : counts?.[entry.id];
    const unread = entry.id === "today" && badge ? localizedCopy(
      locale,
      badge === 1 ? "1 unread item" : `${badge} unread items`,
      `${badge} 项未读`,
      `未読 ${badge} 件`,
    ) : entry.id === "inbox" && badge ? localizedCopy(
      locale,
      `${badge} unread in Needs action and For review`,
      `需要行动和待查看中有 ${badge} 封未读`,
      `「アクションが必要」と「レビューが必要」に未読 ${badge} 件`,
    ) : undefined;
    return (
      <button
        key={entry.id}
        type="button"
        className={utility ? "om-top-nav-item om-top-nav-utility" : pin ? "om-top-nav-item om-top-nav-pin" : "om-top-nav-item"}
        data-guide-nav={utility || pin ? undefined : entry.id}
        title={utility || pin ? entry.label : undefined}
        aria-label={unread ? `${entry.label} · ${unread}` : utility || pin ? entry.label : undefined}
        aria-current={current ? "page" : undefined}
        data-utility={utility ? entry.id : undefined}
        onFocus={() => onPrefetch?.(entry.id)}
        onPointerEnter={() => onPrefetch?.(entry.id)}
        onClick={() => onSelect(entry.id)}
      >
        <span className="om-top-nav-icon" aria-hidden="true">{entry.icon}</span>
        <span className="om-top-nav-label">{entry.label}</span>
        {badge ? <span className={entry.id === "today" ? "om-top-nav-count om-nav-today-count" : "om-top-nav-count"} title={entry.id === "inbox" ? unread : undefined} aria-hidden="true">{badge}</span> : null}
      </button>
    );
  };
  function selectExtension(id: string) {
    extensionTrigger.current?.focus();
    setMenuOpen(false);
    onSelect(id);
  }

  return (
    <>
      <nav className="om-top-nav om-top-nav-pages" aria-label={tWorkbench("navLabel")}>
        {pages.map(page => item(page, active === page.id))}
      </nav>
      <div className="om-top-nav-pin-slot" ref={pinSlot}>
        <div className="om-top-nav-pins" ref={pinRail} data-overflow={!pinsFit} aria-hidden={!pinsFit}>
          {pins.map(pin => item({ id: `ext:${pin.id}`, label: pin.label, icon: <ExtensionIcon name={pin.icon} size={16} /> }, active === `ext:${pin.id}`, false, true))}
        </div>
      </div>
      <div className="om-brand-spacer" />
      <nav className="om-top-nav om-top-nav-utilities" aria-label={t("settingsSection")}>
        {utilities.map(entry => entry.id !== "extensions" ? item(entry, entry.current, true) : (
          <div key={entry.id} className="om-top-nav-extension-control" ref={extensionControl}
            onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setMenuOpen(false); }}
            onKeyDown={event => {
              if (!showMenu || event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              extensionTrigger.current?.focus();
              setMenuOpen(false);
            }}>
            <button type="button" ref={extensionTrigger}
              className="om-top-nav-item om-top-nav-utility om-top-nav-extension-trigger"
              aria-current={!overflow && entry.current ? "page" : undefined}
              aria-expanded={overflow ? showMenu : undefined}
              aria-controls={showMenu ? panelId : undefined}
              data-active={(entry.current || (overflow && pins.some(pin => active === `ext:${pin.id}`))) || undefined}
              onFocus={() => onPrefetch?.(entry.id)}
              onPointerEnter={() => onPrefetch?.(entry.id)}
              onClick={() => { if (overflow) setMenuOpen(!showMenu); else onSelect(entry.id); }}>
              <span className="om-top-nav-icon" aria-hidden="true">{entry.icon}</span>
              <span>{entry.label}</span>
              {hasPins ? <ChevronDown className="om-top-nav-extension-chevron" size={14} aria-hidden="true" /> : null}
            </button>
            {showMenu ? (
              <div className="om-top-nav-extension-panel" id={panelId}>
                {pins.map(pin => {
                  const id = `ext:${pin.id}`;
                  return (
                    <button key={pin.id} type="button" className="om-top-nav-item" aria-current={active === id ? "page" : undefined}
                      onFocus={() => onPrefetch?.(id)} onPointerEnter={() => onPrefetch?.(id)} onClick={() => selectExtension(id)}>
                      <span className="om-top-nav-icon"><ExtensionIcon name={pin.icon} size={16} /></span>
                      <span>{pin.label}</span>
                    </button>
                  );
                })}
                <button type="button" className="om-top-nav-item om-top-nav-extension-catalog"
                  aria-current={entry.current ? "page" : undefined} onClick={() => selectExtension(entry.id)}>
                  <span className="om-top-nav-icon" aria-hidden="true">{entry.icon}</span>
                  <span>{t("allExtensions")}</span>
                </button>
              </div>
            ) : null}
          </div>
        ))}
      </nav>
    </>
  );
}
