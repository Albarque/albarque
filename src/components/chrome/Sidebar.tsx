"use client";
import { Mail, Users, Sun, CalendarDays, FolderKanban, BookOpen, MessageSquareText, Puzzle, Settings as SettingsIcon } from "lucide-react";
import { ExtensionIcon } from "@/components/extensions/ExtensionIcon";
import { AlbatrossIcon } from "@/components/primitives/AlbatrossIcon";
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { requestInboxMailbox, requestInboxSelection, setInboxOnlyView, setSidebarInboxSlot, useSidebarInboxClaimed, useSidebarMailbox } from "./sidebar-inbox-slot";
/** An extension pinned to the top bar. `id` is its URL slug (the manifest's toolPrefix); its nav id is `ext:<slug>`. */
export type PinnedExtension = { id: string; label: string; icon: string };
type NavigationSectionsProps = {
  active: string;
  collapsed?: boolean;
  counts?: Partial<Record<string, number>>;
  onPrefetch?: (id: string) => void;
  onSelect: (id: string) => void;
  /** Leaves room under Inbox for its mail status and category list. */
  inboxSlot?: boolean;
  /** The mail status and category list to show while the Inbox page is not showing its own. */
  inboxSections?: ReactNode;
  /** Only the Mail section: the desktop sidebar, where the pages are in the top bar. */
  mailOnly?: boolean;
  /** Extensions pinned to the top bar, in the user's order. */
  pins?: PinnedExtension[];
};
export function NavigationSections({
  active,
  collapsed = false,
  counts,
  onPrefetch,
  onSelect,
  inboxSlot = false,
  inboxSections,
  mailOnly = false,
  pins = []
}: NavigationSectionsProps) {
  const inboxClaimed = useSidebarInboxClaimed();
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
      `待处理和待查看中有 ${badge} 封未读`,
      `要対応と確認待ちに未読 ${badge} 件`,
    ) : undefined;
    const unreadLabel = unreadToday ?? unreadInbox;
    const accessibleLabel = unreadLabel ? `${item.label} · ${unreadLabel}` : collapsed ? item.label : undefined;
    const navButton = (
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
          // On the Inbox page, Inbox goes back to all of it: no status, category, folder or search.
          if (item.id === "inbox" && inboxClaimed) {
            setInboxOnlyView(null);
            requestInboxSelection({ statuses: [], categories: [], q: "" });
          }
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
    const slot = item.id === "inbox" && inboxSlot
      ? <div key="inbox-folders" className="om-sidebar-inbox-folders">
        <div ref={setSidebarInboxSlot} className="om-sidebar-inbox-folders-slot" />
        {inboxClaimed ? null : inboxSections}
      </div>
      : null;
    return slot ? [navButton, slot] : navButton;
  }

  if (mailOnly) return (
    <nav className="om-sidebar-section om-sidebar-mail" aria-label={t("mailSection")}>
      {navItem(INBOX)}
    </nav>
  );

  return (
    <>
      <div className="om-sidebar-kicker">{t("workspace")}</div>
      <nav className="om-sidebar-section" aria-label={tWorkbench("navLabel")}>
        {NAV.map(navItem)}
      </nav>
      <div className="om-sidebar-kicker">{t("mailSection")}</div>
      <nav className="om-sidebar-section om-sidebar-mail" aria-label={t("mailSection")}>
        {navItem(INBOX)}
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
/**
 * Desktop: the pages, Inbox included, run along the top bar. The sidebar is all mail and the shell
 * shows it on the Inbox page only: its mail status, categories and folders scroll as one list.
 */
export function Sidebar(props: NavigationSectionsProps) {
  const t = useTranslations("nav");
  return (
    <aside className="om-sidebar" data-collapsed={props.collapsed ? "true" : "false"} aria-label={t("mailSection")} hidden={props.collapsed}>
      <NavigationSections {...props} inboxSlot={!props.collapsed} mailOnly />
    </aside>
  );
}
/** Inbox and the pages, plus Extensions and Settings at the end, as a row in the desktop top bar. */
export function TopNavigation({ active, counts, onPrefetch, onSelect, pins = [] }: Pick<NavigationSectionsProps, "active" | "counts" | "onPrefetch" | "onSelect" | "pins">) {
  const t = useTranslations("nav");
  const tWorkbench = useTranslations("workbench");
  const locale = useLocale();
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
      `待处理和待查看中有 ${badge} 封未读`,
      `要対応と確認待ちに未読 ${badge} 件`,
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
        onFocus={() => onPrefetch?.(entry.id)}
        onPointerEnter={() => onPrefetch?.(entry.id)}
        onClick={() => onSelect(entry.id)}
      >
        <span className="om-top-nav-icon" aria-hidden="true">{entry.icon}</span>
        <span className="om-top-nav-label">{entry.label}</span>
        {badge ? <span className={entry.id === "today" ? "om-top-nav-count om-nav-today-count" : "om-top-nav-count"} aria-hidden="true">{badge}</span> : null}
      </button>
    );
  };
  return (
    <>
      <nav className="om-top-nav" aria-label={tWorkbench("navLabel")}>
        {pages.map(page => item(page, active === page.id))}
        {pins.length ? (
          <span className="om-top-nav-pins">
            {pins.map(pin => item({ id: `ext:${pin.id}`, label: pin.label, icon: <ExtensionIcon name={pin.icon} size={16} /> }, active === `ext:${pin.id}`, false, true))}
          </span>
        ) : null}
      </nav>
      <div className="om-brand-spacer" />
      <nav className="om-top-nav om-top-nav-utilities" aria-label={t("settingsSection")}>
        {utilities.map(entry => item(entry, entry.current, true))}
      </nav>
    </>
  );
}
