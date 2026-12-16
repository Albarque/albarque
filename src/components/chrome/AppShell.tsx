"use client";
import { useBrowserState, useInputsChanged } from "@/lib/use-render-inputs";
import { startBackoffPolling } from "@/lib/visible-polling";
import { TodayUnseenCountContext } from "../today/today-projection-context";
import { onChange } from "@/lib/change-events";
import { useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useAccountPlan } from "./use-account-plan";
import { MobileDrawer } from "./MobileDrawer";
import { TopBar } from "./TopBar";
import { Sidebar, TopNavigation } from "./Sidebar";
import { SidebarInboxSections } from "./SidebarInboxSections";
import type { InboxViewCounts } from "@/lib/types";
import { usePathname, useRouter } from "next/navigation";
import { useOptionalManagerWorkspace } from "../manager-workspace/ManagerWorkspaceProvider";
import { defaultInboxQuery, emptyInboxCounts, warmInboxLabels, warmInboxPage } from "../manager-workspace/inbox-cache";
import { readInboxChipSelections } from "../manager-workspace/inbox/inbox-startup";
import { useInboxLeftOut } from "./sidebar-inbox-slot";
import { inboxNeedsActionWorkflow, MAX_INBOX_CATEGORY_TOKENS, normalizeInboxQuery, resolveInboxCategorySelection, resolveInboxStatusSelection } from "@/lib/inbox-query";
import { useLocale, useTranslations } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { useProductTransport } from "@/lib/product-transport/context";
import { OnboardingChecklist } from "@/components/onboarding-checklist";
import { isVisiblePersonalMemory } from "@/lib/manual-personal-memory-policy";
import { WebUpdateBanner } from "./WebUpdateBanner";
import { DesktopUpdateNotice } from "./DesktopUpdateNotice";
import { ReleaseNotesSheet } from "./ReleaseNotesSheet";
import { useReleaseNotes } from "@/lib/hooks/useReleaseNotes";
import { isPrimaryWorkspaceHref, navigateClient, useClientPathname } from "@/lib/client-navigation";
import { prefetchPrimarySurface } from "../manager-workspace/primary-surface-loaders";
import { useInstalledExtensions } from "../extensions/extensions-client";
const PINS_CACHE = "albarque.extensions.pins";
import type { PinnedExtension } from "./Sidebar";
import { localize } from "@/lib/extensions/manifest";
export type AppShellProps = {
  children: ReactNode;
};
const mapPathToNav = (path: string | null): string => {
  if (!path) return "manager";
  if (path === "/") return "manager";
  if (path === "/settings/plan") return "settings-plan";
  if (path.startsWith("/settings")) return "settings-account";
  if (path === "/feedback") return "feedback";
  const seg = path.split("/").filter(Boolean)[0] ?? "chat";
  if (seg === "chat") return "manager";
  if (seg === "approvals" || seg === "review" || seg === "proposals") return "proposals";
  if (seg === 'calendar') return seg;
  if (["work", "tasks", "plans", "opportunities"].includes(seg)) return "projects";
  if (seg === "people") return "relationships";
  if (seg === "notes" || seg === "memory") return "knowledge";
  if (seg === "extensions") {
    const id = path.split("/").filter(Boolean)[1];
    return id ? `ext:${decodeURIComponent(id)}` : "extensions";
  }
  return seg;
};
const commonPrefetchTargets = ["manager", "today", "inbox", "projects", "calendar", "relationships", "settings-email-categories"];
function hrefForNavTarget(next: string) {
  if (next === "settings-plan") return "/settings/plan";
  if (next === "settings-account") return "/settings/account";
  if (next === "settings-email-categories") return "/settings/email/categories";
  if (next === "feedback") return "/feedback";
  if (next === "manager") return "/manager";
  if (next.startsWith("ext:")) return `/extensions/${encodeURIComponent(next.slice(4))}`;
  return `/${next}`;
}
export function hasClientNavigationPathMismatch(
  frameworkPathname: string | null,
  clientPathname: string | null
) {
  return frameworkPathname != null
    && clientPathname != null
    && frameworkPathname !== clientPathname;
}
type IdleWindow = Window & typeof globalThis & {
  requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number;
  cancelIdleCallback?: (id: number) => void;
};
function scheduleIdle(callback: () => void) {
  if (typeof window === "undefined") return () => undefined;
  const idleWindow = window as IdleWindow;
  if (typeof idleWindow.requestIdleCallback === "function") {
    const id = idleWindow.requestIdleCallback(callback, { timeout: 1500 });
    return () => idleWindow.cancelIdleCallback?.(id);
  }
  const id = window.setTimeout(callback, 0);
  return () => window.clearTimeout(id);
}
const inboxActionQuery = {
  ...defaultInboxQuery([inboxNeedsActionWorkflow, "important"]),
  conversations: true,
  includeOutgoing: true,
};
export function AppShell({ children }: AppShellProps) {
  const transport = useProductTransport();
  const { updates } = useProductTransport();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const tNav = useTranslations("nav");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const [staging] = useBrowserState(false, () => window.location.hostname.endsWith(".vercel.app"));
  const router = useRouter();
  const frameworkPathname = usePathname();
  const pathname = useClientPathname(frameworkPathname);
  const manager = useOptionalManagerWorkspace();
  const managerUserId = manager?.userId;
  const plan = useAccountPlan(managerUserId);
  const inboxForwardingVerified = manager?.workspace.emailRoute?.forwardingVerified === true;
  const todayActivity = useContext(TodayUnseenCountContext);
  const releaseNotes = useReleaseNotes();
  const [releaseNotesOpen, setReleaseNotesOpen] = useState(false);

  // After an update, the new notes open once, beside whatever page the app starts on.

  const { markSeen: markReleaseNotesSeen } = releaseNotes;
  const closeReleaseNotes = useCallback(() => {
    setReleaseNotesOpen(false);
    markReleaseNotesSeen();
  }, [markReleaseNotesSeen]);
  const [updatesUnread, setUpdatesUnread] = useState(0);
  if (useInputsChanged(managerUserId, updates)) { setUpdatesUnread(0); }
  useEffect(() => {
    let active = true;
    let version = 0;
    if (!managerUserId) return;
    const refresh = () => {
      if (document.hidden) return;
      const request = ++version;
      void updates.unread().then(state => { if (active && request === version) setUpdatesUnread(state.unread); }).catch(() => {});
    };
    refresh();
    const stopPolling = startBackoffPolling(30000, refresh);
    document.addEventListener("visibilitychange", refresh);
    const stopUpdates = onChange("updates", refresh);
    return () => { active = false; stopPolling(); document.removeEventListener("visibilitychange", refresh); stopUpdates(); };
  }, [managerUserId, updates]);
  const [inboxActions, setInboxActions] = useState<{ owner: string; count: number; counts: InboxViewCounts; unreadCounts: InboxViewCounts }>();
  const desktopBadge = inboxActions && inboxActions.owner === managerUserId ? inboxActions.count : 0;
  useEffect(() => {
    // The desktop app shows the Inbox badge's unread count on its icon too.
    const desktop = (window as Window & { albarqueDesktop?: { setUnreadBadge?: (count: number) => Promise<unknown> } }).albarqueDesktop;
    void desktop?.setUnreadBadge?.(desktopBadge)?.catch(() => {});
  }, [desktopBadge]);
  const active = useMemo(() => mapPathToNav(pathname), [pathname]);
  const extensionListings = useInstalledExtensions(Boolean(managerUserId));
  // The last pins seen on this device draw the top bar at once; the list replaces them when it loads.
  const [cachedPins] = useBrowserState<PinnedExtension[]>([], () => {
    try {
      const pins = JSON.parse(window.localStorage.getItem(PINS_CACHE) ?? "[]");
      return Array.isArray(pins) ? pins.slice(0, 5) : [];
    } catch { return []; }
  });
  const pins = useMemo<PinnedExtension[]>(() => extensionListings === null ? cachedPins : extensionListings
    .filter(listing => listing.install?.pinned && listing.state === "ready")
    .sort((a, b) => a.install!.pinOrder - b.install!.pinOrder)
    .slice(0, 5)
    .map(listing => ({ id: listing.manifest.toolPrefix, label: localize(listing.manifest.name, locale), icon: listing.manifest.icon })), [extensionListings, cachedPins, locale]);
  useEffect(() => {
    if (extensionListings === null) return;
    try { window.localStorage.setItem(PINS_CACHE, JSON.stringify(pins)); } catch { /* storage full or off */ }
  }, [extensionListings, pins]);
  const counts = useMemo(
    () => ({
      inbox: inboxActions?.owner === managerUserId ? inboxActions?.count : undefined,
      today: todayActivity?.owner === managerUserId ? todayActivity?.count ?? 0 : 0,
      updates: updatesUnread,
      work: manager?.workspace.tasks.filter((task) => task.status !== "done" && task.status !== "dismissed").length ?? 0,
      knowledge:
        manager?.workspace.canonicalMemoryEntries?.filter(
          (entry) => entry.status === "suggested" && isVisiblePersonalMemory(entry)
        ).length ||
        0
    }),
    [inboxActions, updatesUnread, manager?.workspace, managerUserId, todayActivity]
  );

  // Mail in categories hidden from the Inbox stays out of the badge, as it does in the Inbox.
  const inboxLeftOut = useInboxLeftOut();
  const hiddenCategoryKey = Array.from(inboxLeftOut).filter(key => key.startsWith("category:")).map(key => key.slice(9))
    .filter(Boolean).sort().slice(0, MAX_INBOX_CATEGORY_TOKENS).join("\n");

  if (useInputsChanged(managerUserId, transport, hiddenCategoryKey)) { setInboxActions(undefined); }
  useEffect(() => {
    const badgeQuery = { ...inboxActionQuery, category: hiddenCategoryKey ? hiddenCategoryKey.split("\n").map(slug => "!" + slug) : inboxActionQuery.category };
    if (!managerUserId) {
      return;
    }
    let request: AbortController | undefined;
    const refresh = () => {
      if (document.hidden) return;
      request?.abort();
      const controller = new AbortController();
      request = controller;
      void transport.mailInbox.getInboxCountSnapshot(badgeQuery, controller.signal)
        .then(({ counts: viewCounts, unreadCounts }) => {
          // The Inbox badge counts unread mail in Needs action and For review.
          if (!controller.signal.aborted) setInboxActions({ owner: managerUserId, count: unreadCounts.suggestions + unreadCounts.important, counts: viewCounts, unreadCounts });
        })
        .catch(() => undefined);
    };
    refresh();
    const stopPolling = startBackoffPolling(60_000, refresh);
    const stopMailChanges = onChange("emailConversation", refresh);
    // Opening several messages in a row settles into one badge refresh.
    let readTimer: ReturnType<typeof setTimeout> | undefined;
    const stopReadChanges = onChange("emailRead", () => {
      clearTimeout(readTimer);
      readTimer = setTimeout(refresh, 800);
    });
    document.addEventListener("visibilitychange", refresh);
    return () => {
      request?.abort();
      clearTimeout(readTimer);
      stopReadChanges();
      stopPolling();
      stopMailChanges();
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [managerUserId, transport, hiddenCategoryKey]);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(min-width: 1024px)");
    const handleChange = () => {
      if (media.matches) setDrawerOpen(false);
    };
    handleChange();
    media.addEventListener("change", handleChange);
    return () => media.removeEventListener("change", handleChange);
  }, []);

  const warmInboxTarget = useCallback(
    (next: string) => {
      if (next !== "inbox" || active === "inbox" || !managerUserId || !inboxForwardingVerified) return;
      const saved = readInboxChipSelections(managerUserId, "");
      const workflows = resolveInboxStatusSelection(saved?.statuses ?? []);
      const categories = saved?.categoryDefaultsMigrated ? saved.categories : [];
      const query = normalizeInboxQuery({
        ...defaultInboxQuery(workflows),
        category: resolveInboxCategorySelection(workflows, categories),
        includeOutgoing: true,
        conversations: true,
      });
      if (!query) return;
      const fallbackCounts = emptyInboxCounts();
      void warmInboxLabels(transport, managerUserId).catch(() => undefined);
      void warmInboxPage(transport, managerUserId, query, {
        fallbackCounts,
        fallbackUnreadCounts: fallbackCounts,
        includeCounts: false
      }).catch(() => undefined);
    },
    [active, inboxForwardingVerified, managerUserId, transport]
  );

  const prefetchNavTarget = useCallback(
    (next: string) => {
      const href = hrefForNavTarget(next);
      if (isPrimaryWorkspaceHref(href)) prefetchPrimarySurface(href);
      else router.prefetch?.(href as never);
      warmInboxTarget(next);
    },
    [router, warmInboxTarget]
  );

  useEffect(() => {
    return scheduleIdle(() => {
      commonPrefetchTargets.forEach(prefetchNavTarget);
    });
  }, [prefetchNavTarget]);



  const onSelect = (next: string) => {
    const href = next === "knowledge" && counts.knowledge > 0
      ? "/knowledge?view=memory&memoryView=review"
      : hrefForNavTarget(next);
    setDrawerOpen(false);
    if (isPrimaryWorkspaceHref(href)) {
      navigateClient(href);
      return;
    }
    if (hasClientNavigationPathMismatch(frameworkPathname, pathname)) {
      window.location.assign(href);
      return;
    }
    router.push(href as never);
  };

  const isChatSurface = pathname === "/" || pathname === "/updates" || pathname === "/manager" || pathname === "/chat";
  const shouldRenderOnboardingChecklist = !isChatSurface
    && manager != null
    && (manager.effectiveOnboardingTodos?.length ?? 0) > 0
    && !manager.checklistCollapsed;

  const handleMenuClick = () => {
    const isDesktop = typeof window.matchMedia === "function" && window.matchMedia("(min-width: 1024px)").matches;
    if (isDesktop) {
      setDrawerOpen(false);
      setSidebarCollapsed((current) => !current);
      return;
    }
    setDrawerOpen(true);
  };

  return (
    <div className={sidebarCollapsed ? "om-app-shell om-app-shell-sidebar-collapsed" : "om-app-shell"} data-button-density={active === "inbox" ? "inbox" : "compact"}>
      <a href="#om-main-content" className="om-skip-link">{tCommon("skipToMain")}</a>
      <TopBar plan={plan}
        menuLabel={tCommon("openMenu")}
        onMenuClick={handleMenuClick}
        releaseNotes={releaseNotes.notes.length > 0 ? {
          label: tNav("releaseNotes.openLabel"),
          hasNew: releaseNotes.hasNew,
          onClick: () => setReleaseNotesOpen(true)
        } : undefined}
        navigation={<TopNavigation active={active} counts={counts} onPrefetch={prefetchNavTarget} onSelect={onSelect} pins={pins} />}
      />
      <Sidebar active={active} collapsed={sidebarCollapsed} counts={counts} onPrefetch={prefetchNavTarget} onSelect={onSelect}
        inboxSections={managerUserId ? <SidebarInboxSections userId={managerUserId}
          counts={inboxActions?.owner === managerUserId ? inboxActions.counts : null}
          unreadCounts={inboxActions?.owner === managerUserId ? inboxActions.unreadCounts : null} /> : null} />
      <main className="om-main" id="om-main-content" tabIndex={-1}>
        {staging && <p className="om-web-update-banner">{localizedCopy(locale, "Staging environment", "预发布环境", "ステージング環境")}</p>}
        <WebUpdateBanner />
        <DesktopUpdateNotice />
        {shouldRenderOnboardingChecklist ? (
          <div className="om-onboarding-banner">
            <OnboardingChecklist
              items={manager.effectiveOnboardingTodos}
              collapsed={manager.checklistCollapsed}
              onCollapse={manager.handleChecklistCollapse}
              onItemClick={manager.handleChecklistItemClick}
            />
          </div>
        ) : null}
        {children}
      </main>
      <ReleaseNotesSheet open={releaseNotesOpen} onClose={closeReleaseNotes} notes={releaseNotes.notes} newVersion={releaseNotes.newVersion} />
<MobileDrawer plan={plan} open={drawerOpen} onClose={() => setDrawerOpen(false)} onPrefetch={prefetchNavTarget} active={active} counts={counts} onSelect={onSelect} pins={pins} />
    </div>
  );
}
