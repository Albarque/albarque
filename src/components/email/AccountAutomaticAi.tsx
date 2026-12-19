"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale } from "next-intl";
import type { Outcome } from "@/lib/api/outcome";
import type { MailAccount } from "@/lib/email-accounts";
import { DEFAULT_RECENT_TRIAGE_DAYS, isRecentTriageInProgress, type RecentTriageDays, type RecentTriageStatus } from "@/lib/email-recent-triage";
import { useProductTransport } from "@/lib/product-transport/context";
import { startBackoffPolling } from "@/lib/visible-polling";
import { AccountSwitch } from "./AccountPreference";
import { MailboxHelp } from "./AccountHelp";
import { RecentTriageChoice, RecentTriageProgress } from "./RecentTriageChoice";
const POLL_MS = 15000;
/**
 * The per-account Automatic AI switch. Turning it on asks how much recent mail to sort
 * before saving, so the owner's choice travels with the change that pins its revision.
 */
export function AccountAutomaticAi({ account, busy, mutate }: {
  account: Pick<MailAccount, "id" | "aiEnabled"> & { automation_revision?: number | null };
  busy: boolean;
  mutate: (run: () => Promise<Outcome<unknown>>) => Promise<boolean>;
}) {
  const { mailAccounts: mailApi } = useProductTransport();
  const locale = useLocale();
  const text = (en: string, cn: string, ja: string) => locale === "ja" ? ja : locale === "zh-CN" ? cn : en;
  const [choosing, setChoosing] = useState(false);
  const [days, setDays] = useState<RecentTriageDays>(DEFAULT_RECENT_TRIAGE_DAYS);
  const [status, setStatus] = useState<RecentTriageStatus | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const toggle = useRef<HTMLInputElement>(null);
  const aiOn = account.aiEnabled !== false;

  const load = useCallback(async (signal?: AbortSignal) => {
    const response = await mailApi.recentTriage.status(account.id, signal);
    if (response.ok && !signal?.aborted) setStatus(response.value.recentTriage);
  }, [mailApi, account.id]);

  useEffect(() => {
    const controller = new AbortController();
    void mailApi.recentTriage.status(account.id, controller.signal).then(response => {
      if (response.ok && !controller.signal.aborted) setStatus(response.value.recentTriage);
    }).catch(() => undefined);
    return () => controller.abort();
  }, [mailApi, account.id, aiOn, account.automation_revision]);

  useEffect(() => {
    if (!isRecentTriageInProgress(status?.status)) return;
    const controller = new AbortController();
    const stop = startBackoffPolling(POLL_MS, () => { void load(controller.signal).catch(() => undefined); });
    return () => { controller.abort(); stop(); };
  }, [status?.status, load]);

  function finishChoice() {
    setChoosing(false);
    requestAnimationFrame(() => toggle.current?.focus());
  }
  async function turnOn() {
    if (await mutate(() => mailApi.update(account.id, { aiEnabled: true, recentTriageDays: days }))) finishChoice();
    await load().catch(() => undefined);
  }
  async function cancel() {
    setCancelling(true);
    try {
      const response = await mailApi.recentTriage.cancel(account.id);
      if (response.ok) setStatus(response.value.recentTriage);
    } finally { setCancelling(false); }
  }

  return (
    <div className="om-account-automatic-ai">
      <AccountSwitch
        label={text("Automatic email analysis", "自动分析邮件", "メールの自動分析")}
        hint={text(
          "Alba uses your AI allowance to sort mail and suggest tasks and events.",
          "Alba 会使用你的 AI 额度整理邮件，并建议任务和日程。",
          "Alba は AI の利用枠を使ってメールを整理し、タスクや予定を提案します。",
        )}
        help={<MailboxHelp topic="automaticAi" />}
        pending={choosing && !aiOn ? text("Pending", "待确认", "確認待ち") : undefined}
        inputRef={toggle}
        checked={aiOn}
        disabled={busy}
        onChange={enable => {
          if (enable) { setDays(DEFAULT_RECENT_TRIAGE_DAYS); setChoosing(true); return; }
          void mutate(() => mailApi.update(account.id, { aiEnabled: false })).then(() => load().catch(() => undefined));
        }}
      />
      {choosing && !aiOn ? (
        <div className="om-recent-triage-confirm">
          <RecentTriageChoice confirming value={days} onChange={setDays} disabled={busy} />
          <div className="om-recent-triage-actions">
            <button type="button" className="om-button om-button-primary" disabled={busy} onClick={() => void turnOn()}>
              {text("Turn on", "开启", "オンにする")}
            </button>
            <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={finishChoice}>
              {text("Cancel", "取消", "キャンセル")}
            </button>
          </div>
        </div>
      ) : null}
      {status && !choosing ? <RecentTriageProgress status={status} busy={busy || cancelling} onCancel={() => void cancel()} /> : null}
    </div>
  );
}
