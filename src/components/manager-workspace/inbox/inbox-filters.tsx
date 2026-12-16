"use client";
import { useLayoutEffect, useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowDownUp, Flag, Mail, Search, SlidersHorizontal, X } from "lucide-react";
import { NestedBackButton } from "@/components/primitives/NestedBack";
import { localizedCopy } from "@/lib/preferences";
import type { EmailTriageFlag, EmailTriagePriority, InboxSort } from "@/lib/types";
import { emailTriagePriorities, formatTriageLabel } from "./inbox-format";
import styles from "./inbox-controls.module.css";
export function V2InboxFilters({
  heading,
  trackingOnly = false,
  actions,
  messageActions,
  searchControls,
  selectionControls,
  advancedSearchRef,
  directAdvancedSearch = false,
  mailboxControl,
  mailboxFilters,
  mailboxLabel = "Inbox",
  mailboxFilterCount = 0,
  phoneFilterCount = 0,
  flagFilter,
  flaggedOnly,
  unreadOnly,
  liveUpdateNotice,
  hasSearchFilter,
  priorityFilter,
  searchInput,
  sortOrder,
  refineOpen,
  onRefineOpen,
  onRefineClose,
  onFlag,
  onFlagged,
  onUnread,
  onPriority,
  onSearchInput,
  onSearchClear,
  onSort,
  onClear,
}: {
  heading?: ReactNode;
  trackingOnly?: boolean;
  actions?: ReactNode;
  messageActions?: ReactNode;
  searchControls?: ReactNode;
  selectionControls?: ReactNode;
  advancedSearchRef?: Ref<HTMLDivElement>;
  directAdvancedSearch?: boolean;
  mailboxControl?: ReactNode;
  mailboxFilters?: ReactNode;
  mailboxLabel?: string;
  mailboxFilterCount?: number;
  /** Active filters hidden behind the phone Filters button (chips, toggles, sort, accounts). */
  phoneFilterCount?: number;
  flagFilter: EmailTriageFlag | "all";
  flaggedOnly: boolean;
  unreadOnly: boolean;
  liveUpdateNotice: boolean;
  hasSearchFilter: boolean;
  priorityFilter: EmailTriagePriority | "all";
  searchInput: string;
  searchQuery: string;
  sortOrder: InboxSort;
  refineOpen: boolean;
  onRefineOpen: () => void;
  onRefineClose: () => void;
  onFlag: (value: EmailTriageFlag | "all") => void;
  onFlagged: (value: boolean) => void;
  onUnread: (value: boolean) => void;
  onPriority: (value: EmailTriagePriority | "all") => void;
  onSearchInput: (value: string) => void;
  onSearchClear: () => void;
  onSort: (value: InboxSort) => void;
  onClear: () => void;
}) {
  const tq = useTranslations("inbox.queues");
  const locale = useLocale();
  const advancedSearchLabel = locale === "ja" ? "詳細検索" : locale === "zh-CN" ? "高级搜索" : "Advanced search";
  const lc = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const priorityLabel = (priority: EmailTriagePriority) => priority === "high" ? lc("High", "高", "高") : priority === "medium" ? lc("Medium", "中", "中") : priority === "low" ? lc("Low", "低", "低") : formatTriageLabel(priority);
  const flaggedLabel = lc("Flagged", "已加旗标", "フラグ付き");
  const signalLabel = (flag: EmailTriageFlag) => flag === "risk" ? lc("Risk", "风险", "リスク")
    : flag === "deadline" ? lc("Deadline", "截止日期", "期限")
    : flag === "security" ? lc("Security", "安全", "セキュリティ")
    : flag === "vip" ? "VIP"
    : flag === "marketing" ? lc("Marketing", "营销", "マーケティング")
    : formatTriageLabel(flag);
  const unreadLabel = lc("Unread", "未读", "未読");
  const onRefineCloseRef = useRef(onRefineClose);
  useLayoutEffect(() => { onRefineCloseRef.current = onRefineClose; });
  const refineTriggerRef = useRef<HTMLButtonElement | null>(null);
  const refineCloseRef = useRef<HTMLButtonElement | null>(null);
  const refineShellRef = useRef<HTMLDivElement | null>(null);
  // Phones (≤600px) keep mailbox, search and Compose on screen and fold the rest behind Filters.
  const [phoneFiltersOpen, setPhoneFiltersOpen] = useState(false);
  const [compactRefinePresentation, setCompactRefinePresentation] = useState(
    () =>
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(max-width: 900px)").matches,
  );
  const refineFilterCount = mailboxFilters ? mailboxFilterCount : [

    priorityFilter !== "all",
    flagFilter !== "all",
  ].filter(Boolean).length;
  const secondaryFilterCount = [
    priorityFilter !== "all",
    flagFilter !== "all",
    flaggedOnly,
    unreadOnly,
    hasSearchFilter,
  ].filter(Boolean).length;

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const media = window.matchMedia("(max-width: 900px)");
    const update = () => setCompactRefinePresentation(media.matches);
    update();
    media.addEventListener?.("change", update);
    return () => media.removeEventListener?.("change", update);
  }, []);

  useEffect(() => {
    if (!refineOpen) return undefined;
    const trigger = refineTriggerRef.current;
    const previousOverflow = document.body.style.overflow;
    if (compactRefinePresentation) document.body.style.overflow = "hidden";
    const focusTimer = compactRefinePresentation
      ? window.setTimeout(() => refineCloseRef.current?.focus(), 0)
      : undefined;
    const handlePointerDown = (event: PointerEvent) => {
      if (
        !compactRefinePresentation &&
        !refineShellRef.current?.contains(event.target as Node)
      ) {
        onRefineCloseRef.current();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onRefineCloseRef.current();
      }
    };
    if (!compactRefinePresentation)
      document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      if (focusTimer !== undefined) window.clearTimeout(focusTimer);
      if (compactRefinePresentation)
        document.body.style.overflow = previousOverflow;
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.setTimeout(() => trigger?.focus(), 0);
    };
  }, [compactRefinePresentation, refineOpen]);


  if (trackingOnly) return <div className="om-inbox-controls"><div className="om-inbox-toolbar-actions">{heading}{actions}</div></div>;
  const quickFilters = (
    // Drafts and Sent have no flags or unread state: the toggles stay in place, disabled.
    <div className="om-inbox-quick-filters" aria-label={lc("Quick Inbox filters", "收件箱快捷筛选", "受信トレイのクイックフィルター")}>
        <span className="om-inbox-quick-filter">
          <button
            type="button"
            className={
              flaggedOnly
                ? "om-inbox-quick-filter-toggle active"
                : "om-inbox-quick-filter-toggle"
            }
            aria-label={flaggedLabel}
            aria-describedby="inbox-flagged-filter-tooltip"
            aria-pressed={flaggedOnly}
            disabled={Boolean(mailboxFilters)}
            onClick={() => onFlagged(!flaggedOnly)}
          >
            <Flag size={16} fill={flaggedOnly ? "currentColor" : "none"} />
          </button>
          <span
            id="inbox-flagged-filter-tooltip"
            className="om-inbox-quick-filter-tooltip"
            role="tooltip"
          >
            {flaggedLabel}
          </span>
        </span>
        <span className="om-inbox-quick-filter">
          <button
            type="button"
            className={
              unreadOnly
                ? "om-inbox-quick-filter-toggle active"
                : "om-inbox-quick-filter-toggle"
            }
            aria-label={unreadLabel}
            aria-describedby="inbox-unread-filter-tooltip"
            aria-pressed={unreadOnly}
            disabled={Boolean(mailboxFilters)}
            onClick={() => onUnread(!unreadOnly)}
          >
            <Mail size={16} />
          </button>
          <span
            id="inbox-unread-filter-tooltip"
            className="om-inbox-quick-filter-tooltip"
            role="tooltip"
          >
            {unreadLabel}
          </span>
        </span>
        {flagFilter !== "all" ? (
          <button type="button" className="om-filter-chip active" aria-label={lc(`Clear signal filter: ${signalLabel(flagFilter)}`, `清除信号筛选：${signalLabel(flagFilter)}`, `シグナルフィルターを解除: ${signalLabel(flagFilter)}`)} onClick={() => onFlag("all")}>
            {signalLabel(flagFilter)} <X size={13} />
          </button>
        ) : null}
      </div>
  );
  const refineControl = (
    <div ref={refineShellRef} className={`om-inbox-refine-control${mailboxFilters ? " is-mailbox-refine" : ""}`} aria-label={!directAdvancedSearch && !mailboxFilters && secondaryFilterCount ? lc("Active filters", "已启用的筛选", "有効なフィルター") : undefined}>
        <button
          ref={refineTriggerRef}
          type="button"
          className="om-button om-button-secondary om-inbox-refine-trigger"
          aria-expanded={refineOpen}
          aria-controls="inbox-refine-panel"
          aria-label={directAdvancedSearch ? advancedSearchLabel : undefined}
          onClick={refineOpen ? onRefineClose : onRefineOpen}
        >
          {directAdvancedSearch ? <Search size={15} /> : <ArrowDownUp size={15} />}
          <span className="om-inbox-refine-label">{directAdvancedSearch ? advancedSearchLabel : tq("filters")}</span>
          <span className="om-refine-count" aria-hidden={refineFilterCount === 0 ? true : undefined}
            style={refineFilterCount === 0 ? { visibility: "hidden" } : undefined}>{refineFilterCount}</span>
        </button>
        <div
          className="om-inbox-refine-shell"
          data-open={refineOpen ? "true" : "false"}
        >
          <div
            className="om-inbox-refine-overlay"
            aria-hidden="true"
            onClick={onRefineClose}
          />
          <section
            id="inbox-refine-panel"
            className="om-inbox-refine-panel"
            role={refineOpen ? "dialog" : undefined}
            aria-modal={
              refineOpen && compactRefinePresentation ? "true" : undefined
            }
            aria-labelledby={refineOpen ? "inbox-refine-title" : undefined}
          >
            <div className="om-inbox-refine-header">
              <div>
                <span>{mailboxLabel}</span>
                <h2 id="inbox-refine-title">{mailboxFilters ? lc(`Filter ${mailboxLabel.toLowerCase()}`, `筛选${mailboxLabel}`, `${mailboxLabel}を絞り込む`) : directAdvancedSearch ? advancedSearchLabel : tq("filters")}</h2>
              </div>
              <NestedBackButton
                destination="inboxRefine"
                buttonRef={refineCloseRef}
                onBack={onRefineClose}
                className="om-inbox-refine-back"
                iconSize={18}
              />
            </div>

            {mailboxFilters ?? (!directAdvancedSearch && <div className="om-inbox-utility-row">
              <div
                className="om-inbox-filter-controls"
                aria-label={lc("Inbox filters", "收件箱筛选", "受信トレイのフィルター")}
              >
                <label>
                  <span>{lc("Sort", "排序", "並べ替え")}</span>
                  <select
                    value={sortOrder}
                    onChange={(event) =>
                      onSort(event.target.value as InboxSort)
                    }
                  >
                    <option value="newest">{lc("Newest first", "最新优先", "新しい順")}</option>
                    <option value="priority">{lc("Priority first", "优先级顺序", "優先度順")}</option>
                  </select>
                </label>
                <label>
                  <span>{lc("Priority", "优先级", "優先度")}</span>
                  <select
                    value={priorityFilter}
                    onChange={(event) =>
                      onPriority(
                        event.target.value as EmailTriagePriority | "all",
                      )
                    }
                  >
                    <option value="all">{lc("All", "全部", "すべて")}</option>
                    {emailTriagePriorities.map((priority) => (
                      <option key={priority} value={priority}>
                        {priorityLabel(priority)}
                      </option>
                    ))}
                  </select>
                </label>
                {secondaryFilterCount > 0 ? (
                  <button
                    type="button"
                    className="om-button om-button-secondary om-email-card-action"
                    onClick={onClear}
                  >
                    {lc("Clear", "清除", "クリア")}
                  </button>
                ) : null}
              </div>
            </div>)}
            {refineOpen && advancedSearchRef && <div ref={advancedSearchRef} />}
          </section>
        </div>
      </div>
  );
  const phoneFiltersToggle = (
    <button
      type="button"
      className="om-button om-button-secondary om-inbox-phone-filters-toggle"
      aria-expanded={phoneFiltersOpen}
      aria-controls="inbox-phone-filters"
      aria-label={(phoneFiltersOpen
        ? localizedCopy(locale, "Hide filters", "隐藏筛选", "フィルターを隠す")
        : localizedCopy(locale, "Show filters", "显示筛选", "フィルターを表示"))
        + (phoneFilterCount > 0 ? ` (${phoneFilterCount})` : "")}
      onClick={() => setPhoneFiltersOpen(open => !open)}
    >
      <SlidersHorizontal size={15} aria-hidden="true" />
      {tq("filters")}
      {phoneFilterCount > 0 ? <span className="om-refine-count">{phoneFilterCount}</span> : null}
    </button>
  );
  const sortControl = (
    <select className={`${styles.sort} om-inbox-sort`} aria-label={localizedCopy(locale, "Sort", "排序", "並べ替え")}
      // Drafts and Sent are always newest first.
      disabled={Boolean(mailboxFilters)}
      value={mailboxFilters ? "newest" : sortOrder} onChange={event => onSort(event.target.value as InboxSort)}>
      <option value="newest">{localizedCopy(locale, "Newest first", "最新优先", "新しい順")}</option>
      <option value="priority">{localizedCopy(locale, "Priority first", "优先级顺序", "優先度順")}</option>
    </select>
  );

  return (
    <div className="om-inbox-controls" id="inbox-phone-filters"
      data-phone-filters={directAdvancedSearch ? (phoneFiltersOpen ? "open" : "closed") : undefined}>
      {liveUpdateNotice ? <span className="om-inbox-live-update" role="status">{lc("Inbox updated.", "收件箱已更新。", "受信トレイを更新しました。")}</span> : null}
      <div className={`${styles.toolbar} om-inbox-control-toolbar${directAdvancedSearch ? " om-inbox-control-toolbar-compact" : ""}`} role="group" aria-label={lc("Inbox toolbar", "收件箱工具栏", "受信トレイのツールバー")}>
        {heading ? <div className={directAdvancedSearch ? "om-sr-only" : "om-inbox-toolbar-heading"}>{heading}</div> : null}
        <div className="om-inbox-toolbar-filters">
          {!searchControls && <div className="om-inbox-search">
            <label className="om-inbox-search-field">
              <input
                aria-label={lc("Search mail", "搜索邮件", "メールを検索")}
                type="search"
                value={searchInput}
                onChange={(event) => onSearchInput(event.target.value)}
                placeholder={lc("Sender, subject, body, or attachment", "发件人、主题、正文或附件", "差出人、件名、本文、添付ファイル")}
              />
              {searchInput ? (
                <button type="button" className="om-inbox-search-clear" aria-label={lc("Clear search", "清除搜索", "検索をクリア")} onClick={onSearchClear}>
                  <X size={14} />
                </button>
              ) : null}
            </label>
          </div>}
          {!directAdvancedSearch && quickFilters}
          {mailboxControl}
          {directAdvancedSearch ? <>{phoneFiltersToggle}{quickFilters}{sortControl}</> : refineControl}
        </div>
        {messageActions}
        {directAdvancedSearch ? <div className={`om-inbox-search-row ${styles.searchGroup}`}>
          {searchControls}
          {refineControl}
        </div> : null}
        {actions ? <div className="om-inbox-toolbar-actions" role="group" aria-label={lc("Mailbox actions", "邮箱操作", "メールボックスの操作")}>{actions}</div> : null}
      </div>
      {!directAdvancedSearch && searchControls}
      {selectionControls}
    </div>
  );
}
