"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { RefreshCw } from "lucide-react";
import { useLocale } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { useEffect, useId, useRef, useState } from "react";
type SyncStatus = "healthy" | "delayed" | "retrying" | "reauth_required" | "not_connected";
export function GmailSyncStatus({ status, lastSuccessfulSyncLabel, busy, connected, onSync, onRecovered }: {
  status?: SyncStatus;
  lastSuccessfulSyncLabel: string;
  busy: boolean;
  connected: boolean;
  onSync: () => void;
  onRecovered?: () => void;
}) {
  const { mailAccounts: mailApi } = useProductTransport();
  const locale = useLocale();
  const lc = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const [open, setOpen] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [recoveryMessage, setRecoveryMessage] = useState("");
  const [recoveryDone, setRecoveryDone] = useState(false);
  const recoveryRef = useRef<{cursor?:string;cutoff?:string;scanned:number;updated:number;unavailable:number}>({scanned:0,updated:0,unavailable:0});
  const pauseRef = useRef(false);
  const waitingRef = useRef(false);
  const recoveryBusyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => { pauseRef.current=true;abortRef.current?.abort(); }, []);
  async function recoverNames() {
    if (recoveryBusyRef.current) return;
    recoveryBusyRef.current=true;pauseRef.current=false;setRecovering(true);
    abortRef.current=new AbortController();
    let rateLimitRetries=0;
    try {
      do {
        const current = recoveryRef.current;
        const response = await mailApi.recoverGmailSenders({cursor:current.cursor,cutoff:current.cutoff},abortRef.current.signal);
        if (response.status===429 && rateLimitRetries++<10) {
          const cooldown=(response.ok?{}:response.body) as {retryAfterMs:number};
          setRecoveryMessage(lc(`${current.updated} names recovered; waiting for Gmail. Retrying automatically…`, `已恢复 ${current.updated} 个名字；正在等待 Gmail，将自动重试…`, `${current.updated} 件の名前を復元しました。Gmail を待っています。自動で再試行します…`));
          const delay=Number.isFinite(cooldown.retryAfterMs) ? Math.max(1000,Math.min(cooldown.retryAfterMs,300_000)) : 60_000;
          waitingRef.current=true;
          for(let remaining=delay;remaining>0&&!pauseRef.current;remaining-=30_000) {
            await new Promise<void>(resolve=>{
              const signal=abortRef.current!.signal;
              const finish=()=>{clearTimeout(timer);signal.removeEventListener("abort",finish);resolve();};
              const timer=setTimeout(finish,Math.min(remaining,30_000));
              signal.addEventListener("abort",finish,{once:true});
            });
          }
          waitingRef.current=false;
          if (pauseRef.current) setRecoveryMessage(lc(`${current.updated} names recovered; recovery paused.`, `已恢复 ${current.updated} 个名字；恢复已暂停。`, `${current.updated} 件の名前を復元しました。復元は一時停止中です。`));
          continue;
        }
        if (!response.ok) throw new Error(lc("Recovery paused. Check Gmail access, then resume.", "恢复已暂停。请检查 Gmail 访问权限，然后继续。", "復元を一時停止しました。Gmail へのアクセスを確認してから再開してください。"));
        rateLimitRetries=0;
        const batch = response.value;
        recoveryRef.current={cursor:batch.nextCursor ?? undefined,cutoff:batch.cutoff,scanned:current.scanned+batch.scanned,updated:current.updated+batch.updated,unavailable:current.unavailable+batch.unavailable};
        const total=recoveryRef.current;
        setRecoveryMessage(lc(
          `${total.updated} names recovered; ${total.scanned} messages checked${total.unavailable ? `; ${total.unavailable} unavailable in Gmail` : ""}. ${batch.done ? "Complete." : pauseRef.current ? "Paused." : "Recovering…"}`,
          `已恢复 ${total.updated} 个名字；已检查 ${total.scanned} 封邮件${total.unavailable ? `；${total.unavailable} 封在 Gmail 中不可用` : ""}。${batch.done ? "已完成。" : pauseRef.current ? "已暂停。" : "正在恢复…"}`,
          `${total.updated} 件の名前を復元、${total.scanned} 件のメールを確認${total.unavailable ? `、${total.unavailable} 件は Gmail で利用できません` : ""}。${batch.done ? "完了しました。" : pauseRef.current ? "一時停止中。" : "復元中…"}`,
        ));
        if (batch.done) {setRecoveryDone(true);break;}
      } while (!pauseRef.current);
      onRecovered?.();
    } catch (error) {
      if (!abortRef.current.signal.aborted) {setRecoveryMessage(error instanceof Error ? error.message : lc("Recovery paused. Resume to retry.", "恢复已暂停。继续即可重试。", "復元を一時停止しました。再開すると再試行します。"));onRecovered?.();}
    } finally {recoveryBusyRef.current=false;setRecovering(false);}
  }
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const panelId = useId();
  const label = status === "reauth_required" ? lc("Reconnect required", "需要重新连接", "再接続が必要です")
    : busy ? lc("Syncing…", "正在同步…", "同期中…")
    : status === "retrying" ? lc("Retrying automatically", "正在自动重试", "自動で再試行中")
    : status === "delayed" ? lc("Catching up", "正在追赶进度", "遅れを取り戻し中")
    : status === "healthy" ? lc("Up to date", "已是最新", "最新です")
    : status === "not_connected" || !connected ? lc("Not connected", "未连接", "未接続")
    : lc("Status unavailable", "状态不可用", "状態を取得できません");

  useEffect(() => {
    if (!open) return;
    panelRef.current?.focus();
    const dismiss = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  return (
    <div
      className="om-gmail-sync-status"
      ref={rootRef}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
          triggerRef.current?.focus();
        }
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        className="om-button om-button-secondary om-inbox-quick-action om-gmail-sync-trigger"
        aria-label={lc(`Gmail sync status: ${label}`, `Gmail 同步状态：${label}`, `Gmail の同期状態: ${label}`)}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        aria-haspopup="dialog"
        title={`Gmail: ${label}`}
        data-status={status}
        onClick={() => setOpen((current) => !current)}
      >
        <RefreshCw size={14} aria-hidden="true" />
        Gmail
        {status === "delayed" || status === "retrying" || status === "reauth_required" || busy ? (
          <span className="om-gmail-sync-dot" aria-hidden="true" />
        ) : null}
      </button>
      {open ? (
        <section
          ref={panelRef}
          id={panelId}
          className="om-gmail-sync-panel"
          role="dialog"
          aria-label={lc("Gmail sync details", "Gmail 同步详情", "Gmail 同期の詳細")}
          tabIndex={-1}
        >
          <h2>{lc("Gmail sync", "Gmail 同步", "Gmail 同期")}</h2>
          <p role="status">{label}</p>
          <p>{lc(`Last successful sync: ${lastSuccessfulSyncLabel}.`, `上次成功同步：${lastSuccessfulSyncLabel}。`, `最後に同期に成功: ${lastSuccessfulSyncLabel}`)}</p>
          {status === "retrying" ? <p>{lc("Albarque will retry automatically.", "Albarque 会自动重试。", "Albarque が自動で再試行します。")}</p> : null}
          {status === "delayed" ? <p>{lc("Albarque is checking this mailbox automatically.", "Albarque 正在自动检查这个邮箱。", "Albarque がこのメールボックスを自動で確認しています。")}</p> : null}
          {status === "reauth_required" ? <p>{lc("Use Reconnect Gmail in the Inbox warning to restore access.", "请使用收件箱提示中的“重新连接 Gmail”来恢复访问。", "受信トレイの警告にある「Gmail を再接続」でアクセスを復元してください。")}</p> : null}
          <button
            type="button"
            className="om-button om-button-secondary"
            disabled={busy || !connected || status === "not_connected" || status === "reauth_required"}
            onClick={() => {
              // Keep keyboard focus in the popover when Sync now becomes disabled.
              panelRef.current?.focus();
              onSync();
            }}
          >
            {busy ? lc("Syncing Gmail…", "正在同步 Gmail…", "Gmail を同期中…") : lc("Sync now", "立即同步", "今すぐ同期")}
          </button>
          {onRecovered ? (
            <div>
              <p>{lc("Restore original sender names from Gmail.", "从 Gmail 恢复原始发件人名字。", "Gmail から元の差出人名を復元します。")}</p>
              {recoveryMessage ? <p aria-live="polite">{recoveryMessage}</p> : null}
              <button type="button" className="om-button om-button-secondary"
                disabled={!connected || status === "not_connected" || status === "reauth_required" || recoveryDone}
                onClick={() => {if (recovering) {pauseRef.current=true;if(waitingRef.current) abortRef.current?.abort();setRecoveryMessage(lc("Pausing after this batch…", "这一批完成后暂停…", "このバッチの後で一時停止します…"));} else {void recoverNames();}}}>
                {recovering ? lc("Pause recovery", "暂停恢复", "復元を一時停止") : recoveryDone ? lc("Names recovered", "名字已恢复", "名前を復元しました") : recoveryMessage ? lc("Resume sender recovery", "继续恢复发件人", "差出人の復元を再開") : lc("Recover sender names", "恢复发件人名字", "差出人名を復元")}
              </button>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
