"use client";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ChevronDown, ChevronUp, CreditCard, Mail } from "lucide-react";
import type { ExtensionManifest } from "@/lib/extensions/manifest";
import type { RecordData } from "@/lib/extensions/records";
import type { ResolvedBlock, SourceGroup } from "@/lib/server/extensions/runtime";
import { announceExtensionsChanged, extensionsApi, type SenderSuggestion } from "./extensions-client";
import { copyFor, text, type Copy } from "./copy";
import { currencyChoices, currencyLabel, formatNumber, formatValue, guessCurrency } from "./format";
import styles from "./extensions.module.css";
type Ctx = { manifest: ExtensionManifest; locale: string; copy: Copy; reload: () => void };
const fieldIn = (manifest: ExtensionManifest, collection: string, name: string) => manifest.collections.find((c) => c.id === collection)?.fields.find((f) => f.name === name);
/** The currencies to choose from, by name. */
export function CurrencyOptions({ value, locale }: { value: string; locale: string }) {
  const { common, others } = currencyChoices(value), copy = copyFor(locale);
  const list = (codes: readonly string[]) => codes.map((code) => <option key={code} value={code} suppressHydrationWarning>{currencyLabel(code, locale)}</option>);
  return <><optgroup label={copy("Common", "常用", "よく使う通貨")}>{list(common)}</optgroup><optgroup label={copy("All others", "其他", "その他")}>{list(others)}</optgroup></>;
}
/** Chooses a currency. `empty` names what no choice means, where that is possible. */
export function CurrencyInput({ id, value, onChange, locale, required, disabled, empty, className, label }: {
  id?: string; value: string; onChange: (value: string) => void; locale: string; required?: boolean; disabled?: boolean; empty?: string; className?: string; label?: string;
}) {
  return (
    <select id={id} value={value} required={required} disabled={disabled} aria-label={label} className={className ?? styles.currencyInput} onChange={(e) => onChange(e.target.value)}>
      {!value || empty !== undefined ? <option value="">{empty ?? "—"}</option> : null}
      <CurrencyOptions value={value} locale={locale} />
    </select>
  );
}
/** Asks for values the extension needs first, such as the home currency. */
export function SetupCard({ block, ctx }: { block: Extract<ResolvedBlock, { type: "setup" }>; ctx: Ctx }) {
  const collection = ctx.manifest.collections.find((c) => c.id === block.collection)!;
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(block.fields.map((name) => {
    const field = collection.fields.find((f) => f.name === name);
    const current = block.initial?.[name];
    return [name, current === null || current === undefined ? (field?.format === "currency" ? guessCurrency(ctx.locale) : "") : String(current)];
  })));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Saved, but the page hasn't refreshed yet: offer a refresh rather than a second save.
  const [saved, setSaved] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (saved) { ctx.reload(); return; }
    setBusy(true); setProblem(null);
    try {
      // Only the fields asked here: the store keeps the rest as saved now, not as this card saw them.
      await extensionsApi.addRecord(ctx.manifest.id, block.collection, values);
    } catch {
      setProblem(ctx.copy("That couldn't be saved. Try again.", "保存失败，请重试。", "保存できませんでした。もう一度お試しください。"));
      setBusy(false);
      return;
    }
    setBusy(false); setSaved(true);
    announceExtensionsChanged();
    ctx.reload();
  };
  return (
    <form className={`${styles.panel} ${styles.setup}`} onSubmit={save}>
      <h3 className={styles.panelTitle}>{block.label}</h3>
      <p className={styles.muted}>{block.text}</p>
      <div className={`${styles.formActions} ${styles.setupRow}`}>
        {block.fields.map((name) => {
          const field = collection.fields.find((f) => f.name === name)!;
          const id = `setup-${name}`;
          return (
            <label key={name} htmlFor={id} className={styles.setupField}>
              <span>{text(field.label, ctx.locale)}</span>
              {field.format === "currency"
                ? <CurrencyInput id={id} value={values[name]} locale={ctx.locale} required onChange={(v) => setValues({ ...values, [name]: v })} />
                : <input id={id} value={values[name]} required onChange={(e) => setValues({ ...values, [name]: e.target.value })} />}
            </label>
          );
        })}
        <button type="submit" className="om-button om-button-primary" disabled={busy || (!saved && block.fields.some((f) => !values[f]?.trim()))}>{saved ? ctx.copy("Refresh", "刷新", "再読み込み") : ctx.copy("Save", "保存", "保存")}</button>
      </div>
      {problem ? <p className={styles.error} role="alert">{problem}</p> : null}
    </form>
  );
}
/** Warnings for categories near or over their monthly limit. */
export function LimitWarnings({ block, ctx }: { block: Extract<ResolvedBlock, { type: "limits" }>; ctx: Ctx }) {
  // Up to two decimals, so 100.25 against 100 reads "0.25 over", not "0 over".
  const money = (v: number) => `${formatNumber(Math.round(v * 100) / 100, ctx.locale, 2)}${block.unit ? ` ${block.unit}` : ""}`;
  return (
    <div className={styles.limitWarnings} role="status">
      {block.rows.map((r) => {
        const over = r.value > r.limit;
        const used = Math.round((r.value / r.limit) * 100);
        return (
          <p key={r.key} className={styles.callout} data-tone={over ? "warn" : "info"}>
            {over
              ? ctx.copy(`${r.label} is ${money(r.value - r.limit)} over its ${money(r.limit)} limit this month.`, `${r.label}本月已超出上限 ${money(r.limit)}，多了 ${money(r.value - r.limit)}。`, `${r.label}は今月、上限 ${money(r.limit)} を ${money(r.value - r.limit)} 超えています。`)
              : ctx.copy(`${r.label} has used ${used}% of its ${money(r.limit)} limit. ${money(r.limit - r.value)} left this month.`, `${r.label}已用掉上限 ${money(r.limit)} 的 ${used}%，本月还剩 ${money(r.limit - r.value)}。`, `${r.label}は上限 ${money(r.limit)} の ${used}% を使いました。今月の残りは ${money(r.limit - r.value)} です。`)}
          </p>
        );
      })}
    </div>
  );
}
/** Splitting one cost with others: the user's share stays as the amount, the rest is owed back. */
export function SplitPanel({ row, ctx, collection, onDone }: { row: { id: string; data: RecordData }; ctx: Ctx; collection: string; onDone: () => void }) {
  const split = ctx.manifest.split!;
  const already = typeof row.data[split.paid] === "number";
  const total = Number(already ? row.data[split.paid] : row.data[split.amount]) || 0;
  const [people, setPeople] = useState("2");
  const [share, setShare] = useState(() => String(Math.round((total / 2) * 1000) / 1000));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // Kept at the record's precision (3 places) so share + owed adds back to the total exactly.
  const mine = Math.round(Number(share) * 1000) / 1000;
  // An emptied field isn't a share of 0; 0 has to be typed.
  const valid = share.trim() !== "" && Number.isFinite(mine) && mine >= 0 && mine <= total;
  const money = (v: number) => formatNumber(v, ctx.locale, 2);
  const save = async (data: Record<string, unknown>) => {
    setBusy(true);
    setFailed(false);
    try {
      await extensionsApi.updateRecord(ctx.manifest.id, collection, row.id, data);
    } catch {
      // Keep the panel open with what was typed so the user can try again.
      setFailed(true);
      setBusy(false);
      return;
    }
    announceExtensionsChanged();
    ctx.reload();
    onDone();
  };
  const failure = failed ? <p className={styles.error} role="alert">{ctx.copy("Couldn't save. Try again.", "保存失败，请重试。", "保存できませんでした。もう一度お試しください。")}</p> : null;
  if (already) {
    return (
      <div className={styles.splitPanel}>
        {failure}
        <p>{ctx.copy(`Paid ${money(total)} in total; your share is ${money(Number(row.data[split.amount]) || 0)}.`, `共支付 ${money(total)}，你的部分是 ${money(Number(row.data[split.amount]) || 0)}。`, `合計 ${money(total)} を支払い、自分の分は ${money(Number(row.data[split.amount]) || 0)} です。`)}</p>
        <div className={styles.formActions}>
          <button type="button" className="om-button om-button-secondary" disabled={busy} onClick={() => save({ [split.amount]: total, [split.paid]: null, [split.owed]: null, [split.settled]: null })}>{ctx.copy("Undo the split", "取消分摊", "割り勘をやめる")}</button>
          <button type="button" className="om-button om-button-quiet" onClick={onDone}>{ctx.copy("Close", "关闭", "閉じる")}</button>
        </div>
      </div>
    );
  }
  return (
    <form className={styles.splitPanel} onSubmit={(e) => { e.preventDefault(); if (valid) void save({ [split.amount]: mine, [split.paid]: total, [split.owed]: total - mine > 0 ? Math.round((total - mine) * 1000) / 1000 : null, [split.settled]: total - mine > 0 ? false : null }); }}>
      <p>{ctx.copy(`Split ${money(total)} with others. Only your share counts as your spending; the rest shows under Owed to you until it's paid back.`, `与他人分摊 ${money(total)}。只有你的部分计入支出，其余显示在“别人欠你的”里，直到对方还钱。`, `${money(total)} を割り勘にします。自分の分だけが支出になり、残りは返してもらうまで「立て替えて返してもらう分」に表示されます。`)}</p>
      <div className={styles.formActions}>
        <label className={styles.setupField}><span>{ctx.copy("People, including you", "人数（含你）", "人数（自分を含む）")}</span>
          <input type="number" min={2} max={50} step={1} value={people} onChange={(e) => {
            setPeople(e.target.value);
            const n = Number(e.target.value);
            if (n >= 2) setShare(String(Math.round((total / n) * 1000) / 1000));
          }} />
        </label>
        <label className={styles.setupField}><span>{ctx.copy("Your share", "你的部分", "自分の分")}</span>
          <input type="number" min={0} max={total} step="any" required value={share} onChange={(e) => setShare(e.target.value)} />
        </label>
      </div>
      {failure}
      {valid ? <p className={styles.muted}>{ctx.copy(`Others owe you ${money(total - mine)}.`, `别人欠你 ${money(total - mine)}。`, `立て替え分は ${money(total - mine)} です。`)}</p> : null}
      <div className={styles.formActions}>
        <button type="submit" className="om-button om-button-primary" disabled={busy || !valid}>{ctx.copy("Split", "分摊", "割り勘にする")}</button>
        <button type="button" className="om-button om-button-quiet" onClick={onDone}>{ctx.copy("Cancel", "取消", "キャンセル")}</button>
      </div>
    </form>
  );
}
/** Spending per card or account and per mail sender, each opening its own entries. */
export function SourcesBlock({ block, ctx }: { block: Extract<ResolvedBlock, { type: "sources" }>; ctx: Ctx }) {
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [stopFailed, setStopFailed] = useState(false);
  const money = (v: number) => `${formatNumber(v, ctx.locale, 0)}${block.unit ? ` ${block.unit}` : ""}`;
  // The block's own range: a number of days, or otherwise the whole period shown.
  const days = /^(\d+)d$/.exec(block.range)?.[1];
  const inRange = (count: number) => days
    ? ctx.copy(`${count} in ${days} days`, `近 ${days} 天 ${count} 笔`, `${days}日で ${count} 件`)
    : ctx.copy(`${count} in this period`, `本期 ${count} 笔`, `この期間に ${count} 件`);
  const cards = block.groups.filter((g) => g.kind === "card"), senders = block.groups.filter((g) => g.kind === "sender");
  const stop = async (g: SourceGroup) => {
    const mail = ctx.manifest.mail;
    if (!g.senderIds?.length || !mail) return;
    setBusy(true); setStopFailed(false);
    try {
      // Every saved copy of this exact address; a separate @domain rule is its own group.
      for (const id of g.senderIds) await extensionsApi.deleteRecord(ctx.manifest.id, mail.senders.collection, id);
    } catch {
      setStopFailed(true); setBusy(false);
      return;
    }
    announceExtensionsChanged(); ctx.reload(); setBusy(false);
  };
  const day = (d: string) => new Intl.DateTimeFormat(ctx.locale, { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
  const section = (title: string, groups: SourceGroup[], hint: string) => (
    <section className={styles.panel}>
      <h3 className={styles.panelTitle}>{title}</h3>
      {groups.length === 0 ? <p className={styles.empty}>{hint}</p> : (
        <ul className={styles.sources}>
          {groups.map((g) => {
            const id = `${g.kind}:${g.key}`;
            const expanded = open === id;
            return (
              <li key={id} className={styles.source} data-open={expanded || undefined}>
                <button type="button" className={styles.sourceHead} aria-expanded={expanded} onClick={() => setOpen(expanded ? null : id)}>
                  <span className={styles.sourceIcon} aria-hidden="true">{g.kind === "card" ? <CreditCard size={16} /> : <Mail size={16} />}</span>
                  <span className={styles.sourceName}>
                    <strong>{g.label}</strong>
                    {g.address && g.address !== g.label ? <small className={styles.muted}>{g.address}</small> : null}
                  </span>
                  <span className={styles.sourceNumbers}>
                    <strong>{money(g.month)}</strong>
                    <small className={styles.muted}>{ctx.copy("this month", "本月", "今月")}</small>
                  </span>
                  <span className={`${styles.sourceNumbers} ${styles.sourceTotal}`}>
                    <span>{money(g.total)}</span>
                    <small className={styles.muted}>{inRange(g.count)}</small>
                  </span>
                  {expanded ? <ChevronUp size={16} aria-hidden="true" className={styles.sourceChevron} /> : <ChevronDown size={16} aria-hidden="true" className={styles.sourceChevron} />}
                </button>
                {expanded ? (
                  <div className={styles.sourceBody}>
                    {g.rows.length ? (
                      <div className={styles.tableWrap}>
                        <table className={styles.table}>
                          <thead><tr>{block.columns.map((c) => {
                            const field = fieldIn(ctx.manifest, block.collection, c)!;
                            return <th key={c} className={field.type === "number" ? styles.num : undefined}>{text(field.label, ctx.locale)}</th>;
                          })}</tr></thead>
                          <tbody>{g.rows.map((r) => (
                            <tr key={r.id}>{block.columns.map((c) => {
                              const field = fieldIn(ctx.manifest, block.collection, c)!;
                              return <td key={c} className={field.type === "number" ? styles.num : undefined}>{formatValue(field, r.data[c], ctx.locale)}</td>;
                            })}</tr>
                          ))}</tbody>
                        </table>
                      </div>
                    ) : <p className={styles.empty}>{(days
                      ? ctx.copy(`Nothing from this sender in the last ${days} days.`, `近 ${days} 天没有来自这个发件人的记录。`, `過去${days}日、この送信元からの記録はありません。`)
                      : ctx.copy("Nothing from this sender in this period.", "本期没有来自这个发件人的记录。", "この期間、この送信元からの記録はありません。"))}</p>}
                    <div className={styles.formActions}>
                      {g.last ? <span className={styles.muted}>{ctx.copy(`Latest ${day(g.last)}`, `最近一笔：${day(g.last)}`, `最新：${day(g.last)}`)}</span> : null}
                      {g.senderIds?.length ? <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => stop(g)}>{ctx.copy("Stop reading this sender", "停止读取这个发件人", "この送信元を読まない")}</button> : null}
                      {g.senderIds?.length && stopFailed ? <p className={styles.error} role="alert">{ctx.copy("Couldn't stop reading this sender. Try again.", "无法停止读取这个发件人，请重试。", "この送信元の読み取りを止められませんでした。もう一度お試しください。")}</p> : null}
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
  if (!block.groups.length) return <section className={styles.panel}><h3 className={styles.panelTitle}>{block.label}</h3><p className={styles.empty}>{block.empty}</p></section>;
  return (
    <>
      {section(ctx.copy("Cards and accounts", "卡和账户", "カードと口座"), cards, ctx.copy("No entry names a card or account yet.", "还没有记录标明卡或账户。", "カードや口座が書かれた記録はまだありません。"))}
      {section(ctx.copy("Email senders", "邮件发件人", "メールの送信元"), senders, ctx.copy("No senders yet. Add them on the Mail & files tab.", "还没有发件人，可在“邮件与文件”页添加。", "送信元はまだありません。「メールとファイル」タブで追加できます。"))}
    </>
  );
}
const KIND_LABEL: Record<SenderSuggestion["kind"], [string, string, string]> = {
  card: ["Card", "信用卡", "カード"],
  bank: ["Bank or wallet", "银行或钱包", "銀行・ウォレット"],
  subscription: ["Subscription", "订阅", "サブスク"],
  shop: ["Receipts and bills", "收据与账单", "レシート・請求"],
};
// The page remounts its blocks after a save; a started search and its last message carry over.
const suggestMemory = new Map<string, { started: boolean; message: string | null }>();
/** Senders found in the user's mail, to tick and start reading. */
export function SuggestSenders({ block, ctx }: { block: Extract<ResolvedBlock, { type: "suggestSenders" }>; ctx: Ctx }) {
  const [state, setState] = useState<{ suggestions: SenderSuggestion[]; room: number; days: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const remembered = suggestMemory.get(ctx.manifest.id);
  const [message, setMessage] = useState<string | null>(remembered?.message ?? null);
  const [refresh, setRefresh] = useState(0);
  // Looking through the mailbox's senders and subjects waits for the user to ask.
  const [started, setStarted] = useState(remembered?.started ?? false);
  useEffect(() => { suggestMemory.set(ctx.manifest.id, { started, message }); }, [ctx.manifest.id, started, message]);
  useEffect(() => {
    if (!started) return;
    let active = true;
    extensionsApi.senderSuggestions(ctx.manifest.id).then((r) => {
      if (!active) return;
      setState(r); setFailed(false);
      // Drop ticks for senders that are no longer suggested (saved, or dismissed elsewhere).
      const shown = new Set(r.suggestions.map((s) => s.address));
      setPicked((p) => (Array.from(p).every((a) => shown.has(a)) ? p : new Set(Array.from(p).filter((a) => shown.has(a)))));
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [ctx.manifest.id, refresh, started]);
  const list = useMemo(() => state?.suggestions ?? [], [state]);
  const toggle = (address: string) => setPicked((p) => { const next = new Set(p); if (next.has(address)) next.delete(address); else next.add(address); return next; });
  const add = async () => {
    setBusy(true); setMessage(null);
    try {
      const chosen = list.filter((s) => picked.has(s.address)).map((s) => ({ address: s.address, label: s.name }));
      const result = await extensionsApi.senders(ctx.manifest.id, { action: "addSenders", senders: chosen });
      const done = ctx.copy(
        `Added ${result.added ?? 0}. New emails from them become expenses within a few minutes. To bring in older ones, use Import older emails above.`,
        `已添加 ${result.added ?? 0} 个。它们的新邮件会在几分钟内变成支出；如需导入更早的邮件，请使用上方的“导入更早的邮件”。`,
        `${result.added ?? 0} 件を追加しました。新しいメールは数分で支出になります。過去のメールは上の「過去のメールを取り込む」から取り込めます。`);
      setMessage(done);
      // Kept before the reload remounts this block, so the message is there when it comes back.
      suggestMemory.set(ctx.manifest.id, { started: true, message: done });
      setPicked(new Set());
      announceExtensionsChanged(); ctx.reload(); setRefresh((n) => n + 1);
    } catch (error) {
      const failure = (error as { status?: number }).status === 409
        ? ctx.copy("That's more senders than the book can read. Remove some first.", "超过了可读取的发件人数量，请先移除一些。", "読める送信元の数を超えています。先にいくつか削除してください。")
        : ctx.copy("Couldn't add all of them. Check the Senders list below, then try again.", "未能全部添加。请查看下方的发件人列表后重试。", "すべては追加できませんでした。下の送信元の一覧を確認してから、もう一度お試しください。");
      setMessage(failure);
      suggestMemory.set(ctx.manifest.id, { started: true, message: failure });
      // Over the limit, nothing was added (the whole selection is checked first). Any other failure
      // may have saved some senders: refresh the suggestions so those drop out, keeping the message.
      // Reload the saved senders too, so the list shows exactly which ones are now being read.
      if ((error as { status?: number }).status !== 409) { setRefresh((n) => n + 1); announceExtensionsChanged(); ctx.reload(); }
    }
    setBusy(false);
  };
  const dismiss = async () => {
    setBusy(true);
    setMessage(null);
    const rest = list.filter((s) => !picked.has(s.address)).map((s) => s.address);
    try {
      await extensionsApi.senders(ctx.manifest.id, { action: "dismissSenders", addresses: rest });
      setRefresh((n) => n + 1);
    } catch {
      setMessage(ctx.copy("Couldn't hide them. Try again.", "隐藏失败，请重试。", "非表示にできませんでした。もう一度お試しください。"));
    }
    setBusy(false);
  };
  const day = (d: string) => new Intl.DateTimeFormat(ctx.locale, { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
  return (
    <section className={styles.panel}>
      <div className={styles.chartHead}>
        <h3 className={styles.panelTitle}>{block.label}</h3>
        {list.length ? <button type="button" className="om-button om-button-quiet" onClick={() => setPicked(picked.size === list.length ? new Set() : new Set(list.map((s) => s.address)))}>
          {picked.size === list.length ? ctx.copy("Untick all", "全部取消", "すべて外す") : ctx.copy("Tick all", "全选", "すべて選ぶ")}</button> : null}
      </div>
      {!started ? (
        <>
          <p className={styles.muted}>{ctx.copy(
            "Find card alerts, banks, shops and subscriptions that wrote to you in the last 120 days. Only sender names and subjects are checked, on this computer, without AI. No email is read until you tick a sender.",
            "查找近 120 天给你发过邮件的信用卡提醒、银行、商店和订阅服务。只在这台电脑上查看发件人名称和主题，不使用 AI。勾选发件人之前不会读取任何邮件。",
            "過去120日にメールを送ってきたカードの通知、銀行、お店、サブスクを探します。このコンピューター上で送信者名と件名だけを確認し、AI は使いません。送信元をチェックするまでメールは読みません。")}</p>
          <div className={styles.formActions}>
            <button type="button" className="om-button om-button-secondary" onClick={() => setStarted(true)}>{ctx.copy("Find senders", "查找发件人", "送信元を探す")}</button>
          </div>
        </>
      ) : <>
      <p className={styles.muted}>{ctx.copy(
        `Card alerts, banks, shops and subscriptions that wrote to you in the last ${state?.days ?? 120} days. Found from sender names and subjects only, on this computer, without AI. Nothing is read until you tick a sender.`,
        `近 ${state?.days ?? 120} 天给你发过邮件的信用卡提醒、银行、商店和订阅服务。只根据发件人名称和主题在这台电脑上查找，不使用 AI。勾选之前不会读取任何邮件。`,
        `過去${state?.days ?? 120}日にメールを送ってきたカードの通知、銀行、お店、サブスクです。送信者名と件名だけを使って、このコンピューター上で AI を使わずに探しました。チェックするまでメールは読みません。`)}</p>
      <div role="status" aria-live="polite">
        {failed ? <p className={styles.empty}>{ctx.copy("Couldn't look through your mail just now.", "暂时无法查看你的邮件。", "今はメールを確認できませんでした。")}{" "}
            <button type="button" className="om-button om-button-quiet" onClick={() => { setFailed(false); setState(null); setRefresh((n) => n + 1); }}>{ctx.copy("Try again", "重试", "もう一度試す")}</button></p>
          : !state ? <p className={styles.muted}>{ctx.copy("Looking…", "查找中…", "探しています…")}</p>
          : list.length === 0 ? <p className={styles.empty}>{ctx.copy("No new senders to suggest.", "没有新的发件人可推荐。", "おすすめできる新しい送信元はありません。")}</p>
          : <span className="om-sr-only">{ctx.copy(`${list.length} ${list.length === 1 ? "sender" : "senders"} found.`, `找到 ${list.length} 个发件人。`, `${list.length} 件の送信元が見つかりました。`)}</span>}
      </div>
      {failed || !state || list.length === 0 ? null : (
          <ul className={styles.suggestions}>
            {list.map((s) => (
              <li key={s.address}>
                <label className={styles.suggestion}>
                  <input type="checkbox" checked={picked.has(s.address)} onChange={() => toggle(s.address)} />
                  <span className={styles.sourceName}>
                    <strong>{s.name} <small className={styles.optionTag}>{ctx.copy(...KIND_LABEL[s.kind])}</small></strong>
                    <small className={styles.muted}>{s.address} · {ctx.copy(`${s.count} ${s.count === 1 ? "email" : "emails"}, latest ${day(s.last)}`, `${s.count} 封，最近 ${day(s.last)}`, `${s.count} 通、最新 ${day(s.last)}`)}</small>
                    {s.subject ? <small className={styles.suggestionSubject}>{s.subject}</small> : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      {list.length ? (
        <div className={styles.formActions}>
          <button type="button" className="om-button om-button-primary" disabled={busy || picked.size === 0 || picked.size > (state?.room ?? 0)} onClick={add}>
            {ctx.copy(`Read ${picked.size || ""} ${picked.size === 1 ? "sender" : "senders"}`.replace("  ", " "), `读取 ${picked.size || ""} 个发件人`, `${picked.size || ""} 件の送信元を読む`)}</button>
          <button type="button" className="om-button om-button-quiet" disabled={busy || picked.size === list.length} onClick={dismiss}>{ctx.copy("Don't suggest the others", "不再推荐其余的", "残りは表示しない")}</button>
          {picked.size > (state?.room ?? 0) ? <span className={styles.muted}>{ctx.copy(`The book reads up to ${state?.room ?? 0} more senders.`, `最多还能再读取 ${state?.room ?? 0} 个发件人。`, `あと ${state?.room ?? 0} 件まで追加できます。`)}</span> : null}
        </div>
      ) : null}
      {message ? <p className={styles.muted} role="status">{message}</p> : null}
      </>}
    </section>
  );
}
