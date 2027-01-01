"use client";
import { useLayoutEffect, useEffect, useRef, useState, type FormEvent } from "react";
import { Copy as CopyIcon, Lock } from "lucide-react";
import type { ResolvedBlock } from "@/lib/server/extensions/runtime";
import type { Copy } from "./copy";
import { announceExtensionsChanged } from "./extensions-client";
import { startVisiblePolling } from "@/lib/visible-polling";
import { clearKept, resumeDrafts, settleDrafts } from "./journal/drafts";
import { commitRemovals } from "./journal/removals";
import styles from "./journal/journal.module.css";
/**
 * The PIN lock on an extension's pages: the screen that asks for the PIN, the
 * settings block that sets it, and a keeper that keeps an open session open
 * while the page is in use and notices when it has closed.
 */

export type LockStatus = { enabled: boolean; unlocked: boolean; minutes: number | null; recoveryCode?: string; retryAt?: string | null };
type LockError = { error: string; retryAt?: string | null };
const base = (id: string) => `/api/extensions/${encodeURIComponent(id)}/lock`;
async function act(extensionId: string, body: Record<string, unknown>): Promise<LockStatus> {
  const response = await fetch(base(extensionId), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw json as LockError;
  return json as LockStatus;
}
/** What couldn't be saved while the pages were locked is saved now. */
const opened = (extensionId: string) => (status: LockStatus) => { resumeDrafts(extensionId); return status; };
export const lockApi = {
  status: (extensionId: string) => fetch(base(extensionId), { cache: "no-store" }).then((r) => r.json() as Promise<LockStatus>),
  unlock: (extensionId: string, pin: string) => act(extensionId, { action: "unlock", pin }).then(opened(extensionId)),
  touch: (extensionId: string) => act(extensionId, { action: "touch" }),
  /** Saves the last words first, because a locked diary refuses them. */
  lock: (extensionId: string) => Promise.all([settleDrafts(extensionId), commitRemovals(extensionId)]).then(() => act(extensionId, { action: "lock" })),
  set: (extensionId: string, pin: string, currentPin?: string) => act(extensionId, { action: "set", pin, ...(currentPin ? { currentPin } : {}) }),
  recover: (extensionId: string, code: string, pin: string) => act(extensionId, { action: "recover", code, pin }).then(opened(extensionId)),
  minutes: (extensionId: string, minutes: number) => act(extensionId, { action: "minutes", minutes }),
  off: (extensionId: string, pin: string) => act(extensionId, { action: "off", pin }),
};
const PIN = /^\d{4,12}$/;
function problem(error: unknown, c: Copy) {
  const e = error as LockError;
  if (e?.error === "wait" && e.retryAt) {
    const seconds = Math.max(1, Math.ceil((Date.parse(e.retryAt) - Date.now()) / 1000));
    return seconds > 90
      ? c(`Too many tries. Try again in ${Math.ceil(seconds / 60)} minutes.`, `尝试次数过多，请 ${Math.ceil(seconds / 60)} 分钟后再试。`, `試行回数が多すぎます。${Math.ceil(seconds / 60)}分後にもう一度お試しください。`)
      : c(`Too many tries. Try again in ${seconds} seconds.`, `尝试次数过多，请 ${seconds} 秒后再试。`, `試行回数が多すぎます。${seconds}秒後にもう一度お試しください。`);
  }
  if (e?.error === "wrong") return c("That's not right. Try again.", "不正确，请重试。", "違います。もう一度お試しください。");
  if (e?.error === "invalid") return c("A PIN is 4 to 12 digits.", "PIN 为 4 到 12 位数字。", "PIN は4〜12桁の数字です。");
  return c("Something went wrong. Try again.", "出了点问题，请重试。", "問題が発生しました。もう一度お試しください。");
}
function PinInput({ label, value, onChange, autoFocus, name }: { label: string; value: string; onChange: (v: string) => void; autoFocus?: boolean; name: string }) {
  return (
    <label className={styles.pinField}>
      <span>{label}</span>
      <input type="password" name={name} inputMode="numeric" pattern="[0-9]*" autoComplete="off" maxLength={12} value={value} autoFocus={autoFocus}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 12))} className={styles.pinInput} />
    </label>
  );
}
/** Shown once when a PIN is set: the only way back in if the PIN is forgotten. */
function RecoveryCode({ code, c, onDone }: { code: string; c: Copy; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={styles.recovery} role="alert">
      <strong>{c("Save your recovery code", "保存你的恢复码", "復旧コードを保存してください")}</strong>
      <p className={styles.muted}>{c("If you forget your PIN, this code is the only way back in. It's shown only now. Keep it somewhere safe, away from this computer.", "忘记 PIN 时，只能用这个恢复码解锁。它只显示这一次，请保存在这台电脑以外的安全地方。", "PIN を忘れたときは、このコードでしか開けません。表示は今回だけです。このパソコン以外の安全な場所に保管してください。")}</p>
      <code className={styles.recoveryCode}>{code}</code>
      <div className={styles.actions}>
        <button type="button" className="om-button om-button-secondary" onClick={() => { void navigator.clipboard?.writeText(code).then(() => setCopied(true)); }}>
          <CopyIcon size={14} aria-hidden="true" />{copied ? c("Copied", "已复制", "コピーしました") : c("Copy", "复制", "コピー")}
        </button>
        <button type="button" className="om-button om-button-primary" onClick={onDone}>{c("I've saved it", "我已保存", "保存しました")}</button>
      </div>
    </div>
  );
}
/** The page in place of a locked extension's views. */
export function LockScreen({ extensionId, name, copy: c, onUnlocked }: { extensionId: string; name: string; copy: Copy; onUnlocked: () => void }) {
  const [pin, setPin] = useState("");
  const [mode, setMode] = useState<"pin" | "recover">("pin");
  const [code, setCode] = useState("");
  const [newPin, setNewPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<string | null>(null);
  // Nothing already saved stays in the page's memory behind the lock.
  useEffect(() => clearKept(extensionId), [extensionId]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const request = mode === "pin" ? lockApi.unlock(extensionId, pin) : lockApi.recover(extensionId, code, newPin);
    request.then((status) => {
      if (status.recoveryCode) setRecovery(status.recoveryCode);
      else onUnlocked();
    }).catch((e) => { setError(problem(e, c)); setPin(""); }).finally(() => setBusy(false));
  };

  if (recovery) return <section className={styles.lockScreen}><RecoveryCode code={recovery} c={c} onDone={onUnlocked} /></section>;

  return (
    <section className={styles.lockScreen} aria-labelledby="lock-title">
      <span className={styles.lockIcon}><Lock size={22} aria-hidden="true" /></span>
      <h2 id="lock-title" className={styles.dayTitle}>{c(`${name} is locked`, `${name}已上锁`, `${name}はロックされています`)}</h2>
      <form className={styles.lockForm} onSubmit={submit}>
        {mode === "pin" ? (
          <PinInput name="pin" label={c("Enter your PIN", "输入 PIN", "PIN を入力")} value={pin} onChange={setPin} autoFocus />
        ) : (
          <>
            <label className={styles.pinField}>
              <span>{c("Recovery code", "恢复码", "復旧コード")}</span>
              <input name="code" autoComplete="off" autoCapitalize="characters" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} className={styles.pinInput} placeholder="XXXX-XXXX-XXXX-XXXX" autoFocus />
            </label>
            <PinInput name="new-pin" label={c("New PIN (4 to 12 digits)", "新 PIN（4 到 12 位数字）", "新しい PIN（4〜12桁）")} value={newPin} onChange={setNewPin} />
          </>
        )}
        {error ? <p className={styles.error} role="alert">{error}</p> : null}
        <button type="submit" className="om-button om-button-primary" disabled={busy || (mode === "pin" ? !PIN.test(pin) : !code.trim() || !PIN.test(newPin))}>
          {mode === "pin" ? c("Unlock", "解锁", "ロック解除") : c("Set new PIN and unlock", "设置新 PIN 并解锁", "新しい PIN で解除")}
        </button>
      </form>
      <button type="button" className={styles.linkButton} onClick={() => { setMode(mode === "pin" ? "recover" : "pin"); setError(null); }}>
        {mode === "pin" ? c("Forgot your PIN?", "忘记 PIN？", "PIN を忘れた場合") : c("Back to PIN", "返回输入 PIN", "PIN 入力に戻る")}
      </button>
    </section>
  );
}
/** Activity is passed on at most this often. The shortest lock time is a minute, so a session in use never runs out. */
const TOUCH_EVERY = 10_000;
const keepers = new Set<() => void>();
/** The page is in use in a way that takes no key or click, such as speaking. */
export const stayOpen = () => { for (const touch of keepers) touch(); };
/**
 * While a locked extension is open: touch the session on activity, and report
 * when it has closed so the page can show the lock screen.
 */
export function useLockKeeper(extensionId: string | undefined, enabled: boolean, onLocked: () => void) {
  const last = useRef(0);
  const locked = useRef(onLocked);
  useLayoutEffect(() => { locked.current = onLocked; });
  useEffect(() => {
    if (!extensionId || !enabled) return;
    const touch = () => {
      if (Date.now() - last.current < TOUCH_EVERY) return;
      last.current = Date.now();
      lockApi.touch(extensionId).then((s) => { if (!s.unlocked) locked.current(); }).catch(() => undefined);
    };
    const check = () => {
      lockApi.status(extensionId).then((s) => { if (s.enabled && !s.unlocked) locked.current(); }).catch(() => undefined);
    };
    const stopChecking = startVisiblePolling(30_000, 30_000, check, check);
    window.addEventListener("pointerdown", touch);
    window.addEventListener("keydown", touch);
    keepers.add(touch);
    touch();
    return () => { stopChecking(); keepers.delete(touch); window.removeEventListener("pointerdown", touch); window.removeEventListener("keydown", touch); };
  }, [extensionId, enabled]);
}
const MINUTES = [1, 5, 15, 60];
/** Set, change or remove the PIN, and how long the pages stay open without activity. */
export function LockSettingsBlock({ block, ctx }: { block: Extract<ResolvedBlock, { type: "lockSettings" }>; ctx: { manifest: { id: string }; copy: Copy; reload: () => void } }) {
  const c = ctx.copy;
  const id = ctx.manifest.id;
  const [enabled, setEnabled] = useState(block.enabled);
  const [minutes, setMinutes] = useState(block.minutes ?? 15);
  const [form, setForm] = useState<null | "set" | "change" | "off">(null);
  const [current, setCurrent] = useState("");
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<string | null>(null);

  const close = () => { setForm(null); setCurrent(""); setPin(""); setAgain(""); setError(null); };
  const run = (request: Promise<LockStatus>) => {
    setBusy(true);
    setError(null);
    request.then((status) => {
      setEnabled(status.enabled);
      if (status.minutes) setMinutes(status.minutes);
      if (status.recoveryCode) setRecovery(status.recoveryCode);
      close();
      // The page's header (its Lock button) and keeper follow the listing.
      announceExtensionsChanged();
    }).catch((e) => setError(problem(e, c))).finally(() => setBusy(false));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (form === "off") return run(lockApi.off(id, current));
    if (pin !== again) { setError(c("The two PINs don't match.", "两次输入的 PIN 不一致。", "2つの PIN が一致しません。")); return; }
    run(lockApi.set(id, pin, form === "change" ? current : undefined));
  };
  const ready = form === "off" ? PIN.test(current) : PIN.test(pin) && again.length > 0 && (form !== "change" || PIN.test(current));

  return (
    <section className={styles.section} data-tour="lock-settings">
      <h2 className={styles.dayTitle}>{block.label}</h2>
      {recovery ? <RecoveryCode code={recovery} c={c} onDone={() => setRecovery(null)} /> : null}
      <div className={styles.settings}>
        <div className={styles.setting} data-static>
          <span>
            <strong>{enabled ? c("Locked with a PIN", "已用 PIN 上锁", "PIN でロック中") : c("Lock with a PIN", "用 PIN 上锁", "PIN でロックする")}</strong>
            <span className={styles.muted}>{c("Asks for a PIN before showing entries, photos or the calendar previews. It keeps out people at this computer; it doesn't encrypt your data folder.", "显示日记、照片或日历预览前需要输入 PIN。它防止别人在这台电脑上翻看，但不会加密数据文件夹。", "日記・写真・カレンダーのプレビューを表示する前に PIN を求めます。このパソコンを触る人から守るもので、データフォルダーは暗号化しません。")}</span>
          </span>
          {!form ? (
            <div className={styles.actions}>
              {enabled ? <>
                <button type="button" className="om-button om-button-secondary" onClick={() => setForm("change")}>{c("Change PIN", "更改 PIN", "PIN を変更")}</button>
                <button type="button" className="om-button om-button-quiet" onClick={() => setForm("off")}>{c("Turn off", "关闭", "オフにする")}</button>
              </> : <button type="button" className="om-button om-button-primary" onClick={() => setForm("set")}>{c("Set a PIN", "设置 PIN", "PIN を設定")}</button>}
            </div>
          ) : null}
        </div>
        {form ? (
          <form className={styles.lockForm} data-inline onSubmit={submit}>
            {form !== "set" ? <PinInput name="current-pin" label={c("Current PIN", "当前 PIN", "現在の PIN")} value={current} onChange={setCurrent} autoFocus /> : null}
            {form !== "off" ? <>
              <PinInput name="pin" label={c("New PIN (4 to 12 digits)", "新 PIN（4 到 12 位数字）", "新しい PIN（4〜12桁）")} value={pin} onChange={setPin} autoFocus={form === "set"} />
              <PinInput name="pin-again" label={c("Enter it again", "再输入一次", "もう一度入力")} value={again} onChange={setAgain} />
            </> : null}
            {error ? <p className={styles.error} role="alert">{error}</p> : null}
            <span className={styles.actions}>
              <button type="submit" className="om-button om-button-primary" disabled={busy || !ready}>{form === "off" ? c("Turn off the lock", "关闭锁", "ロックをオフ") : c("Save PIN", "保存 PIN", "PIN を保存")}</button>
              <button type="button" className="om-button om-button-quiet" onClick={close}>{c("Cancel", "取消", "キャンセル")}</button>
            </span>
          </form>
        ) : null}
        {enabled ? (
          <fieldset className={styles.settingGroup}>
            <legend>{c("Lock again after", "多久后重新上锁", "再ロックまでの時間")}</legend>
            <div className={styles.segmented} role="radiogroup">
              {MINUTES.map((m) => (
                <label key={m} className={styles.segment}>
                  <input type="radio" name="lock-minutes" checked={minutes === m} onChange={() => run(lockApi.minutes(id, m))} />
                  <span>{m === 60 ? c("1 hour", "1 小时", "1時間") : c(`${m} min`, `${m} 分钟`, `${m}分`)}</span>
                </label>
              ))}
            </div>
            <span className={styles.muted}>{c("of no activity. Closing the app locks it too.", "无操作后。关闭应用也会上锁。", "操作がないとき。アプリを閉じてもロックされます。")}</span>
            {error && !form ? <p className={styles.error} role="alert">{error}</p> : null}
          </fieldset>
        ) : null}
      </div>
    </section>
  );
}
