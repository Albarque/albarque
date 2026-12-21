"use client";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, RotateCcw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { EmailLabelWithCounts, InboxViewCounts, MailStatus } from "@/lib/types";
import { MAX_INBOX_CATEGORIES, visibleMailStatuses } from "@/lib/inbox-query";
import { cycleInboxChip } from "@/lib/inbox-view-selection";
import styles from "./inbox-controls.module.css";
export function InboxSelectionChips({ statuses, categories, labels, counts, openCounts, onStatus, onCategory, onClearStatus, onClearCategories, onIntent, onManage, onPin, pendingPinIds }: {
  statuses: string[];
  categories: string[];
  labels: EmailLabelWithCounts[];
  counts: InboxViewCounts | null;
  /** Open counts. Needs action shows its open count, with a dot when some are unread. */
  openCounts?: InboxViewCounts | null;
  onStatus: (value: MailStatus) => void;
  onCategory: (value: string) => void;
  onClearStatus: () => void;
  onClearCategories: () => void;
  onIntent: (statuses: string[], categories: string[]) => void;
  onManage: (button: HTMLButtonElement) => void;
  onPin: (label: EmailLabelWithCounts) => void;
  pendingPinIds: Set<string>;
}) {
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const categoryTrigger = useRef<HTMLButtonElement>(null);
  const categoryDropdown = useRef<HTMLDivElement>(null);
  const categoryRail = useRef<HTMLDivElement>(null);
  const categoryStrip = useRef<HTMLDivElement>(null);
  const categoryChips = useRef<HTMLDivElement>(null);
  const interfaceLocale = useLocale(), zh = interfaceLocale === "zh-CN", ja = interfaceLocale === "ja";
  const descriptions = useId();
  const t = useTranslations("inbox.queues");
  const statusCopy = useTranslations("inbox.classification.workflows");
  const filterCopy = useTranslations("inboxFilters");
  const categoryName = (interfaceLocale === "ja" ? "カテゴリ" : zh ? "分类" : "Categories");
  const statusName = (interfaceLocale === "ja" ? "メールのステータス" : zh ? "邮件状态" : "Mail status");
  const resetLabel = interfaceLocale === "ja" ? "リセット" : zh ? "重置" : "Reset";
  const resetStatusLabel = interfaceLocale === "ja" ? "メールのステータスをリセット" : zh ? "重置邮件状态" : "Reset mail status";
  const resetCategoriesLabel = interfaceLocale === "ja" ? "カテゴリをリセット" : zh ? "重置分类" : "Reset categories";

  function rowReset(label: string, actionLabel: string, selected: string[], clear: () => void) {
    return <button type="button" className={styles.rowReset} aria-label={actionLabel}
      title={selected.length ? actionLabel : undefined} disabled={!selected.length} onClick={clear}>
      <span className={styles.rowName} aria-hidden="true">
        {label}<RotateCcw size={13} className={styles.touchReset} />
      </span>
      <span className={styles.resetLabel} aria-hidden="true"><RotateCcw size={13} />{resetLabel}</span>
    </button>;
  }


  function chip(value: string, label: string, count: number | undefined, selections: string[], activate: () => void, prefetch: () => void, limit?: number, unread?: number) {
    const included = selections.includes(value);
    const excluded = selections.includes("!" + value);
    const state = included ? ((ja ? "含める、押すと除外" : zh ? "已包含，点击排除" : "included, activate to exclude"))
      : excluded ? ((ja ? "除外、押すと解除" : zh ? "已排除，点击清除" : "excluded, activate to clear"))
        : ((ja ? "未選択、押すと含める" : zh ? "未选择，点击包含" : "neutral, activate to include"));
    const descriptionId = descriptions + (limit === undefined ? "-status-" : "-category-") + encodeURIComponent(value);
    const atLimit = limit !== undefined && selections.length >= limit && !included && !excluded;
    return <button key={value} type="button" className={`${styles.chip} om-filter-chip` + (included || excluded ? " active" : "")}
      data-selection={included ? "include" : excluded ? "exclude" : "neutral"}
      aria-label={label} aria-describedby={descriptionId} aria-pressed={included ? true : excluded ? "mixed" : false} disabled={atLimit}
      title={atLimit ? ((ja ? "カテゴリの選択数が上限に達しました" : zh ? "分类筛选已达上限" : "Category selection limit reached")) : undefined}
      onClick={activate} onPointerEnter={atLimit ? undefined : prefetch} onFocus={atLimit ? undefined : prefetch}>
      <span id={descriptionId} hidden>{`${state}. ${count === undefined ? t("loading") : unread === undefined ? t("unreadCount", { count }) : t("openCount", { open: count, unread })}`}</span>
      <span className={styles.selectionMarker} aria-hidden="true">{included ? "+" : excluded ? "−" : ""}</span>
      {label}
      <span className={styles.chipCount} aria-hidden="true">
        <span>{count === undefined ? "—" : count > 999 ? "999+" : count.toLocaleString(interfaceLocale)}</span>
      </span>
      {unread !== undefined && unread > 0 ? <span className={styles.unreadDot} data-testid="chip-unread-dot" aria-hidden="true" /> : null}
    </button>;
  }

  const categoryChip = (label: EmailLabelWithCounts) => chip(label.slug, label.name, Math.max(0, label.counts.unread), categories, () => onCategory(label.slug),
    () => onIntent(statuses, cycleInboxChip(categories, label.slug)), MAX_INBOX_CATEGORIES);
  const customLabels = labels.filter(label => label.kind === "custom");
  const visibleLabels = customLabels.filter(label => label.isPinned || categories.includes(label.slug) || categories.includes("!" + label.slug));
  useLayoutEffect(() => {
    const rail = categoryRail.current;
    const strip = categoryStrip.current;
    const chips = categoryChips.current;
    if (!rail || !strip || !chips) return;

    const updateFade = () => {
      const position = Math.abs(strip.scrollLeft);
      rail.toggleAttribute("data-overflow-start", position > 1);
      rail.toggleAttribute("data-overflow-end", strip.scrollWidth - strip.clientWidth - position > 1);
    };

    updateFade();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updateFade);
    observer?.observe(strip);
    observer?.observe(chips);
    strip.addEventListener("scroll", updateFade, { passive: true });
    return () => {
      observer?.disconnect();
      strip.removeEventListener("scroll", updateFade);
    };
  }, []);

  useLayoutEffect(() => {
    if (!categoriesOpen) return;
    const trigger = categoryTrigger.current;
    const dropdown = categoryDropdown.current;
    if (!trigger || !dropdown) return;

    function positionDropdown() {
      if (!trigger || !dropdown) return;
      const bounds = trigger.getBoundingClientRect();
      const width = Math.min(420, window.innerWidth - 16);
      const below = window.innerHeight - bounds.bottom - 14;
      const above = bounds.top - 14;
      const openAbove = below < 160 && above > below;
      dropdown.style.width = width + "px";
      dropdown.style.left = Math.max(8, Math.min(bounds.right - width, window.innerWidth - width - 8)) + "px";
      dropdown.style.maxHeight = Math.max(0, Math.min(320, openAbove ? above : below)) + "px";
      dropdown.style.top = openAbove ? "auto" : bounds.bottom + 6 + "px";
      dropdown.style.bottom = openAbove ? window.innerHeight - bounds.top + 6 + "px" : "auto";
    }

    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !trigger?.contains(event.target) && !dropdown?.contains(event.target)) {
        setCategoriesOpen(false);
      }
    }

    positionDropdown();
    window.addEventListener("resize", positionDropdown);
    window.addEventListener("scroll", positionDropdown, true);
    document.addEventListener("pointerdown", dismissOutside);
    return () => {
      window.removeEventListener("resize", positionDropdown);
      window.removeEventListener("scroll", positionDropdown, true);
      document.removeEventListener("pointerdown", dismissOutside);
    };
  }, [categoriesOpen, visibleLabels.length]);

  return <div className={`${styles.selection} om-inbox-selection`}>
    <div role="group" aria-label={statusName} className="om-inbox-selection-row om-inbox-status-row">
      {rowReset(statusName, resetStatusLabel, statuses, onClearStatus)}
      <div className="om-inbox-chip-strip om-inbox-status-strip">
        {visibleMailStatuses.map(status => {
          const openNeedsAction = status === "suggestions" && openCounts && counts;
          return chip(status, statusCopy(status),
            openNeedsAction ? openCounts.suggestions : status === "fyi" && counts ? counts.fyi + counts.waiting : counts?.[status],
            statuses, () => onStatus(status), () => onIntent(cycleInboxChip(statuses, status), categories), undefined,
            openNeedsAction ? counts.suggestions : undefined);
        })}
      </div>
    </div>
    <div role="group" aria-label={categoryName} className="om-inbox-selection-row om-inbox-category-row-controls" onKeyDown={event => {
      if (!categoriesOpen || event.key !== "Escape" || event.defaultPrevented) return;
      event.stopPropagation();
      setCategoriesOpen(false);
      categoryTrigger.current?.focus();
    }}>
      {rowReset(categoryName, resetCategoriesLabel, categories, onClearCategories)}
      <div ref={categoryRail} className="om-inbox-category-rail">
        <div ref={categoryStrip} className="om-inbox-category-strip">
          <div ref={categoryChips} className="om-inbox-chip-strip">
            {visibleLabels.map(categoryChip)}
          </div>
        </div>
      </div>
      <button ref={categoryTrigger} type="button" className="om-filter-chip" aria-expanded={categoriesOpen} aria-controls="inbox-category-options"
        onClick={() => setCategoriesOpen(open => !open)}>
        {(interfaceLocale === "ja" ? "すべてのカテゴリ" : zh ? "所有分类" : "All categories")}
        <ChevronDown size={14} aria-hidden="true" className="om-inbox-category-chevron" />
      </button>
      {categoriesOpen ? <div ref={categoryDropdown} id="inbox-category-options" role="group" aria-label={(interfaceLocale === "ja" ? "すべてのカテゴリ" : zh ? "所有分类" : "All categories")} className="om-inbox-category-options">
        <div className="om-inbox-category-list">
          {customLabels.length > 0 ? <p id="inbox-category-settings-help" className="om-inbox-category-help">{filterCopy("categorySettingsHelp")}</p> : null}
          {customLabels.map(label => <div key={label.id} className="om-inbox-category-row">
            {categoryChip(label)}
            <button type="button" className={label.isPinned ? "om-filter-chip active" : "om-filter-chip"}
              disabled={pendingPinIds.has(label.id)} aria-pressed={label.isPinned}
              aria-label={filterCopy("pinCategory", { category: label.name })}
              aria-describedby="inbox-category-settings-help" onClick={() => onPin(label)}>
              {filterCopy(label.isPinned ? "pinned" : "pin")}
            </button>
          </div>)}
        </div>
        <button type="button" className="om-button om-button-quiet om-inbox-category-manage" onClick={() => {
          const trigger = categoryTrigger.current;
          if (!trigger) return;
          setCategoriesOpen(false);
          onManage(trigger);
        }}>{filterCopy("manage")}</button>
      </div> : null}
    </div>
  </div>;
}
