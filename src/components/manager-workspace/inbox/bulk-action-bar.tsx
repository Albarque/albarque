"use client";
import { createPortal } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { AlarmClock, AlarmClockOff, ArrowDownUp, Bell, BellOff, MoreHorizontal, Tag } from "lucide-react";
import type { BulkEmailMessageAction, MailStatus } from "@/lib/types";
import type { InboxBulkSelection } from "./inbox-types";
import { pinEligibleInboxViews } from "./inbox-format";
import { ActionMenu } from "./action-menu";
function bulkMailStatusMoveActions(activeWorkflows: MailStatus[]): Array<{
  action: BulkEmailMessageAction;
  destination: MailStatus;
}> {
  const actions: Array<{
    action: BulkEmailMessageAction;
    destination: MailStatus;
  }> = [
    { action: "move_suggestions", destination: "suggestions" },
    { action: "move_important", destination: "important" },
    { action: "move_fyi", destination: "fyi" },
    { action: "move_done", destination: "done" },
  ];
  return activeWorkflows.length === 1
    ? actions.filter((item) => item.destination !== activeWorkflows[0])
    : actions;
}
export function InboxBulkActionBar({
  mailStatusFilter,
  selectedCount,
  matchingCount,
  selectionMode,
  allMatchingSelected,
  busyAction,
  actionsTarget,
  contextActionsTarget,
  onSelectAllMatching,
  onClear,
  onAction,
  snoozeAction,
  onSnooze,
  muteAction,
  categories = [],
  onCategoryAction,
  onMoveToFolder,
}: {
  mailStatusFilter: MailStatus[];
  selectedCount: number;
  matchingCount: number | null;
  selectionMode: InboxBulkSelection["mode"];
  allMatchingSelected: boolean;
  actionsTarget?: HTMLElement | null;
  contextActionsTarget?: HTMLElement | null;
  busyAction: BulkEmailMessageAction | null;
  onSelectAllMatching: (checked: boolean) => void;
  onClear: () => void;
  onAction: (action: BulkEmailMessageAction) => void;
  /** "snooze" asks for a time through onSnooze; "unsnooze" (the Snoozed view) runs at once. */
  snoozeAction?: "snooze" | "unsnooze";
  onSnooze?: () => void;
  /** Mute or Unmute for the whole selection; left out when some selected conversation can't be muted. */
  muteAction?: "mute" | "unmute";
  /** The categories a selection can be added to or removed from. */
  categories?: Array<{ id: string; name: string }>;
  onCategoryAction?: (action: "add_category" | "remove_category", labelId: string) => void;
  /** Offered when every selected message is in one account that has folders or labels. */
  onMoveToFolder?: () => void;
}) {
  const tFilters = useTranslations("inboxFilters");
  const locale = useLocale();
  const lc = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const target = contextActionsTarget ?? actionsTarget;
  const selected = selectedCount > 0;
  const tInbox = useTranslations("inbox");
  const tSnooze = useTranslations("snooze");
  // Snooze moves conversations out of the list, so it sits beside Move rather than inside Mark.
  const snoozeButton = selectionMode === "ids" && snoozeAction && (snoozeAction === "unsnooze" || onSnooze) ? (
    <button type="button" className="om-button om-button-secondary" disabled={Boolean(busyAction)}
      onClick={() => snoozeAction === "unsnooze" ? onAction("unsnooze") : onSnooze?.()}>
      {snoozeAction === "unsnooze" ? <AlarmClockOff size={14} aria-hidden="true" /> : <AlarmClock size={14} aria-hidden="true" />}
      {snoozeAction === "unsnooze" ? tSnooze("unsnooze") : tSnooze("actionEllipsis")}
    </button>
  ) : null;
  const tMute = useTranslations("mute");
  // Mute, like Snooze, changes where later mail lands, so it sits beside Snooze rather than inside Mark.
  const muteButton = selectionMode === "ids" && muteAction ? (
    <button type="button" className="om-button om-button-secondary" disabled={Boolean(busyAction)}
      onClick={() => onAction(muteAction)}>
      {muteAction === "unmute" ? <Bell size={14} aria-hidden="true" /> : <BellOff size={14} aria-hidden="true" />}
      {tMute(muteAction)}
    </button>
  ) : null;
  const moveActions = bulkMailStatusMoveActions(mailStatusFilter);
  // Adding a category by hand works with or without AI, so it sits beside Move.
  const categoryMenu = selectionMode === "ids" && onCategoryAction && categories.length > 0 ? (
    <ActionMenu
      className="om-bulk-menu"
      viewportAnchor={target ? "start" : undefined}
      disabled={Boolean(busyAction)}
      icon={<Tag size={14} />}
      label={tInbox("messageActions.bulkCategory")}
      items={[
        ...categories.map((category) => ({
          key: `add:${category.id}`,
          label: tInbox("messageActions.bulkAddToCategory", { name: category.name }),
          className: "om-button om-button-secondary om-email-card-action",
          onSelect: () => onCategoryAction("add_category", category.id),
        })),
        ...categories.map((category) => ({
          key: `remove:${category.id}`,
          label: tInbox("messageActions.bulkRemoveFromCategory", { name: category.name }),
          className: "om-button om-button-secondary om-email-card-action",
          onSelect: () => onCategoryAction("remove_category", category.id),
        })),
      ]}
    />
  ) : null;
  const busyLabel =
    busyAction === "mark_read" || busyAction === "mark_unread"
      ? lc(`Marking ${selectedCount}...`, `正在标记 ${selectedCount} 封…`, `${selectedCount} 件をマーク中…`)
      : null;

  const pinItems = selectionMode === "ids" &&
    mailStatusFilter.length > 0 &&
    mailStatusFilter.every((workflow) => pinEligibleInboxViews.has(workflow))
    ? (["pin", "unpin"] as const).map((action) => ({
        key: action,
        label: action === "pin" ? lc("Pin", "置顶", "ピン留め") : lc("Unpin", "取消置顶", "ピン留めを外す"),
        className: "om-button om-button-secondary om-email-card-action",
        onSelect: () => onAction(action),
      }))
    : [];

  const controls = selected ? (
        <div className="om-inbox-bulk-controls">
          {selectionMode === "ids" ? (
            <ActionMenu
              className="om-bulk-menu"
              viewportAnchor={target ? "start" : undefined}
              disabled={Boolean(busyAction)}
              icon={<ArrowDownUp size={14} />}
              label={tInbox("queues.move")}
              items={[
                ...moveActions.map((action) => ({
                  key: action.action,
                  label: tInbox(`classification.workflows.${action.destination}`),
                  className: "om-button om-button-secondary om-email-card-action",
                  onSelect: () => onAction(action.action),
                })),
                ...(onMoveToFolder ? [{
                  key: "move-to-folder",
                  label: tFilters("moveToFolder"),
                  className: "om-button om-button-secondary om-email-card-action",
                  onSelect: onMoveToFolder,
                }] : []),
              ]}
            />
          ) : null}
          {categoryMenu}
          {snoozeButton}
          {muteButton}
          <ActionMenu
            className="om-bulk-menu"
              viewportAnchor={target ? "start" : undefined}
            disabled={Boolean(busyAction)}
            label={lc("Mark", "标记", "マーク")}
            items={[
              {
                key: "mark_read",
                label: lc("Read", "已读", "既読"),
                className: "om-button om-button-secondary om-email-card-action",
                onSelect: () => onAction("mark_read"),
              },
              {
                key: "mark_unread",
                label: lc("Unread", "未读", "未読"),
                className: "om-button om-button-secondary om-email-card-action",
                onSelect: () => onAction("mark_unread"),
              },
              ...(selectionMode === "ids"
                ? [
                    {
                      key: "flag",
                      label: lc("Flag", "加旗标", "フラグを付ける"),
                      className:
                        "om-button om-button-secondary om-email-card-action",
                      onSelect: () => onAction("flag" as const),
                    },
                    {
                      key: "unflag",
                      label: lc("Unflag", "取消旗标", "フラグを外す"),
                      className:
                        "om-button om-button-secondary om-email-card-action",
                      onSelect: () => onAction("unflag" as const),
                    },
                  ]
                : []),
              ...pinItems,
            ]}
          />
          {selectionMode === "ids" && contextActionsTarget ? (
            <>
              <button type="button" className="om-button om-button-danger" disabled={Boolean(busyAction)} onClick={() => onAction("mark_spam")}>{lc("Mark as spam", "标记为垃圾邮件", "スパムにする")}</button>
              <button type="button" className="om-button om-button-danger" disabled={Boolean(busyAction)} onClick={() => onAction("delete")}>{lc("Delete", "删除", "削除")}</button>
            </>
          ) : null}
          {selectionMode === "ids" && !contextActionsTarget ? (
            <ActionMenu
              className="om-bulk-menu"
              disabled={Boolean(busyAction)}
              icon={<MoreHorizontal size={14} />}
              label={lc("More", "更多", "その他")}
              viewportAnchor={target ? "start" : undefined}
              items={[
                {
                  key: "mark_spam",
                  label: lc("Mark as spam", "标记为垃圾邮件", "スパムにする"),
                  className: "om-button om-button-danger om-email-card-action",
                  onSelect: () => onAction("mark_spam"),
                },
                {
                  key: "delete",
                  label: lc("Delete", "删除", "削除"),
                  className: "om-button om-button-danger om-email-card-action",
                  onSelect: () => onAction("delete"),
                },
              ]}
            />
          ) : null}
          <button
            type="button"
            className="om-button om-button-secondary om-email-card-action"
            disabled={Boolean(busyAction)}
            onClick={onClear}
          >
            {lc("Clear", "清除", "クリア")}
          </button>
        </div>
      ) : null;

  return (
    <div
      className="om-inbox-bulk-bar"
      role="toolbar"
      aria-label={lc("Bulk email actions", "批量邮件操作", "メールの一括操作")}
    >
      <label>
        <input
          type="checkbox"
          checked={matchingCount !== null && matchingCount > 0 && allMatchingSelected}
          disabled={Boolean(busyAction) || matchingCount === null || matchingCount === 0}
          onChange={(event) => onSelectAllMatching(event.target.checked)}
        />
        {busyLabel ??
          (selected
            ? (selectionMode === "query"
              ? lc(`${selectedCount} matching selected`, `已选 ${selectedCount} 封符合条件的邮件`, `条件に合う ${selectedCount} 件を選択中`)
              : lc(`${selectedCount} selected`, `已选 ${selectedCount} 封`, `${selectedCount} 件を選択中`))
            : matchingCount === null
              ? lc("Updating counts…", "正在更新数量…", "件数を更新中…")
              : lc(`Select all ${matchingCount} matching`, `全选 ${matchingCount} 封符合条件的邮件`, `条件に合う ${matchingCount} 件をすべて選択`))}
      </label>
      {target ? createPortal(controls, target) : controls}
    </div>
  );
}
