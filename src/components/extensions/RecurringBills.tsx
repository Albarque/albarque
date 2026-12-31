"use client";
import { useBrowserState } from "@/lib/use-render-inputs";
import { useState, type FormEvent } from "react";
import { ArrowLeft, Bell, ChevronRight, ExternalLink, Mail, Plus } from "lucide-react";
import { billCollection, cycleLabels, cycles, EXPENSE_BOOK, type BillOverview, type BillRow } from "@/lib/extensions/bills";
import { addDays, type RecordData } from "@/lib/extensions/records";
import { digitsOf, enteredByHand, sumMoney } from "@/lib/extensions/expense-book";
import type { ExtensionManifest } from "@/lib/extensions/manifest";
import { extensionsApi } from "./extensions-client";
import { text, type Copy } from "./copy";
import { BillPayment, LinkPayment } from "./expenses/BillPayment";
import { useSaved } from "./expenses/Coming";
import { CurrencyOptions } from "./MoneyBlocks";
import { money } from "./expenses/format";
import styles from "./extensions.module.css";
type Props = { view: BillOverview; manifest: ExtensionManifest; locale: string; copy: Copy; reload: () => void };
type Tab = "active" | "review" | "ended";
type Screen = { kind: "list" } | { kind: "detail"; id: string } | { kind: "edit"; bill?: BillRow; accept?: boolean };
function formatAmount(amount: unknown, currency: unknown, locale: string) {
  if (typeof amount !== "number") return "—";
  return money(amount, typeof currency === "string" ? currency : null, locale);
}
function monthTotals(view: BillOverview, locale: string) {
  const totals = new Map<string, number>();
  let estimated = false;
  for (const bill of view.rows) {
    if (bill.data.status !== "active" || typeof bill.data.amount !== "number") continue;
    const currency = String(bill.data.currency || view.currency), open = view.dates[bill.id]?.open.length ?? 0;
    if (!open) continue;
    estimated ||= bill.data.estimated === true;
    totals.set(currency, sumMoney([totals.get(currency) ?? 0, bill.data.amount * open], digitsOf(currency)));
  }
  return [...totals].map(([unit, total]) => `${estimated ? "≈ " : ""}${formatAmount(total, unit, locale)}`).join(" + ");
}
function BillForm({ bill, accept, view, manifest, locale, copy: t, busy, save, back }: Props & {
  bill?: BillRow; accept?: boolean; busy: boolean; save: (data: RecordData) => void; back: () => void;
}) {
  const data = bill?.data ?? {};
  const label = (name: string) => text(billCollection.fields.find(f => f.name === name)?.label, locale);
  const value = (name: string, fallback = "") => String(data[name] ?? fallback);
  // Only a bill being tracked needs a schedule; a suggestion can be corrected without one.
  const tracking = accept || (data.status ?? "active") === "active";
  // Reminders and the online lookup need the assistant. Without it these fields would do nothing.
  const assisted = !enteredByHand(manifest);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const str = (key: string) => String(form.get(key) || "").trim();
    save({
      service: str("service"), biller: str("biller"),
      amount: str("amount") ? Number(str("amount")) : null, currency: str("currency").toUpperCase(), estimated: form.has("estimated"),
      anchor: str("anchor"), cycle: str("cycle"), trial_end: str("trial_end"), cancel_by: str("cancel_by"),
      ...(assisted ? { domain: str("domain").toLowerCase(), remind_days: str("remind_days") ? Number(str("remind_days")) : null } : {}), status: accept ? "active" : data.status ?? "active",
    });
  }
  return <form className={`${styles.panel} ${styles.form}`} onSubmit={submit}>
    <h2 className={styles.sectionTitle}>{bill ? t("Edit bill", "编辑账单", "支払いを編集") : t("Add recurring bill", "添加固定账单", "定期支払いを追加")}</h2>
    <div className={styles.formGrid}>
      <label>{label("service")}<input name="service" required maxLength={100} defaultValue={value("service")} /></label>
      <label>{label("biller")}<input name="biller" maxLength={100} defaultValue={value("biller")} /></label>
      <label>{label("amount")}<input type="number" name="amount" step=".001" min="0" max="100000000000" defaultValue={value("amount")} /></label>
      <label>{label("currency")}<select name="currency" defaultValue={value("currency", view.currency)}>{value("currency", view.currency) ? null : <option value="">—</option>}<CurrencyOptions value={value("currency", view.currency)} locale={locale} /></select></label>
      <label>{label("cycle")}<select name="cycle" defaultValue={value("cycle", bill ? "" : "monthly")} required={tracking}><option value="">—</option>{cycles.map(c => <option value={c} key={c}>{text(cycleLabels[c], locale)}</option>)}</select></label>
      <label>{label("anchor")}<input type="date" name="anchor" required={tracking} defaultValue={value("anchor")} /></label>
      <label>{label("trial_end")}<input type="date" name="trial_end" defaultValue={value("trial_end")} /></label>
      <label>{label("cancel_by")}<input type="date" name="cancel_by" defaultValue={value("cancel_by")} /></label>
      {assisted ? <><label>{label("domain")}<input name="domain" placeholder="example.com" maxLength={150} defaultValue={value("domain")} /></label>
      <label>{label("remind_days")}<input type="number" name="remind_days" min="0" max="90" placeholder={t("Off", "关闭", "オフ")} defaultValue={value("remind_days")} /></label></> : null}
    </div>
    <label className={styles.check}><input type="checkbox" name="estimated" defaultChecked={data.estimated === true} />{label("estimated")}</label>
    <p className={styles.muted}>{t("Saving a schedule doesn’t record a payment.", "保存计划不会产生支出记录。", "予定を保存しても支出には計上されません。")}</p>
    <div className={styles.formActions}><button disabled={busy} className="om-button om-button-primary">{accept ? t("Track bill", "开始跟踪", "追跡を開始") : t("Save bill", "保存账单", "保存")}</button><button type="button" className="om-button om-button-secondary" onClick={back}>{t("Back", "返回", "戻る")}</button></div>
  </form>;
}
export function RecurringBills(props: Props) {
  const { view, manifest, locale, copy: t, reload } = props;
  const assisted = !enteredByHand(manifest);
  const saved = useSaved(props);
  const [tab, setTab] = useBrowserState<Tab>("active", () => new URLSearchParams(window.location.search).get("list") === "review" ? "review" : "active");
  const [screen, setScreen] = useBrowserState<Screen>({ kind: "list" }, () => {
    const id = new URLSearchParams(window.location.search).get("bill");
    return id ? { kind: "detail", id } : { kind: "list" };
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [estimate, setEstimate] = useState<{ messages: number; tokens: number; until?: string } | null>(null);
  const [status, setStatus] = useState("");
  // An older-mail scan stops after 40 batches; this keeps where it stopped so Continue picks up there.
  // Changing the bill-mail setting changes what the scan may read, so it drops this and asks for a new preview.
  const [resume, setResume] = useState<{ after: string; read: number; until?: string } | null>(null);
  const tabs = { active: t("Upcoming", "即将到期", "今後の予定"), review: t("Needs review", "待审核", "要確認"), ended: t("Ended", "已结束", "終了") };
  const date = (value: unknown) => typeof value === "string" ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`)) : "—";
  function go(next: Screen) { setScreen(next); setError(""); setConfirmEnd(false); }
  const back = () => go({ kind: "list" });
  async function run(action: () => Promise<unknown>, then?: () => void) {
    if (busy) return;
    setBusy(true); setError(""); setStatus("");
    try { await action(); await reload(); then?.(); }
    catch { setError(t("Couldn’t save this change. Check the fields and try again.", "无法保存，请检查输入后重试。", "保存できませんでした。入力を確認して再試行してください。")); }
    finally { setBusy(false); }
  }
  const scanOlder = (from = resume) => void run(async () => {
    // A fresh scan reads the range its preview counted; a continuation, the range it started with.
    let after = from?.after, read = from?.read ?? 0, until = from ? from.until : estimate?.until;
    // A new scan (after a fresh preview) drops any earlier place to continue from.
    if (!from) setResume(null);
    for (let i = 0; i < 40; i++) {
      const result = await extensionsApi.mailRun(EXPENSE_BOOK, { action: "backfill", days: 30, after, billsOnly: true, until });
      if (result.error === "scope_changed") {
        // The bill-mail setting changed since the preview (maybe in another window): preview again.
        setResume(null); setEstimate(null);
        setStatus(t("The bill-mail setting changed. Preview the older mail scan again.", "账单邮件设置已更改，请重新预览历史邮件扫描。", "請求メールの設定が変わりました。過去のメール検索をもう一度プレビューしてください。"));
        return;
      }
      if (result.error) throw new Error(result.error);
      read += result.read;
      after = result.next;
      until = result.until ?? until;
      // The last batch that succeeded, so a failure later still continues from here.
      setResume(after ? { after, read, until } : null);
      setStatus(t(`Read ${read} older emails.`, `已读取 ${read} 封较早的邮件。`, `過去のメールを ${read} 通確認しました。`));
      if (!after) break;
    }
    if (after) {
      setStatus(t(`Read the first ${read} emails.`, `已读取前 ${read} 封邮件。`, `最初の ${read} 通を確認しました。`));
    }
  }, () => { setEstimate(null); setTab("review"); });
  const detail = screen.kind === "detail" ? view.rows.find(r => r.id === screen.id) : undefined;
  /** The payment that is waiting: one whose date has passed without a payment, else the next. */
  const waiting = (bill: BillRow) => { const dates = view.dates[bill.id]; return dates?.earlier[0] ?? dates?.open[0] ?? bill.due; };
  /** A date up to the waiting one that an entry may have paid. Until the user says so, skipping would settle it too. */
  const asked = (bill: BillRow) => { const date = view.dates[bill.id]?.asked; return bill.data.status === "active" && date && date <= (waiting(bill) ?? date) ? date : null; };
  const overdue = (bill: BillRow) => { const due = waiting(bill); return bill.data.status === "active" && due && due < view.today ? due : null; };
  const updateStatus = (bill: BillRow, status: Tab | "dismissed") => {
    if (status === "active" && (!bill.data.anchor || !bill.data.cycle)) { go({ kind: "edit", bill, accept: true }); return; }
    // Nothing was owed while it had ended, so tracking starts again from today.
    const yesterday = addDays(view.today, -1);
    const resumed = status === "active" && bill.data.status === "ended" && !(typeof bill.data.skipped === "string" && bill.data.skipped > yesterday) ? { skipped: yesterday } : {};
    void run(() => extensionsApi.updateRecord(EXPENSE_BOOK, "bills", bill.id, { status, ...resumed }), () => { setTab(status === "dismissed" ? "review" : status); back(); });
  };
  const skip = (bill: BillRow) => void saved(async () => {
    const before = bill.data.skipped ?? null;
    await extensionsApi.updateRecord(EXPENSE_BOOK, "bills", bill.id, { skipped: waiting(bill) });
    return () => extensionsApi.updateRecord(EXPENSE_BOOK, "bills", bill.id, { skipped: before });
  }, t(`${bill.data.service} skipped for ${date(waiting(bill))}.`, `已跳过 ${bill.data.service}（${date(waiting(bill))}）。`, `${bill.data.service}（${date(waiting(bill))}）を見送りました。`));
  const maybePaid = (due: string | null) => due && due.slice(0, 7) < view.today.slice(0, 7) ? t(`${date(due)}: one of your entries may be this payment. Say so under This month, one month back.`, `${date(due)}：有一条记录可能是这笔付款，请在「本月」中返回上个月确认。`, `${date(due)}：この支払いと思われる記録があります。「今月」で前の月に戻って確認してください。`) : t(`${date(due)}: one of your entries may be this payment. Say so under This month.`, `${date(due)}：有一条记录可能是这笔付款，请在「本月」中确认。`, `${date(due)}：この支払いと思われる記録があります。「今月」で確認してください。`);
  const notRecorded = (due: string | null) => t(`${date(due)}: not recorded yet`, `${date(due)}：尚未记录`, `${date(due)}：未記録`);
  const reviews = view.rows.filter(r => r.data.status === "review");
  const urgent = reviews.filter(r => typeof r.data.cancel_by === "string" && r.data.cancel_by >= view.today).sort((a,b) => String(a.data.cancel_by).localeCompare(String(b.data.cancel_by)))[0];
  const rows = view.rows.filter(r => r.data.status === tab);
  const totals = monthTotals(view, locale);
  return <section className={styles.section} aria-busy={busy}>
    {screen.kind === "edit" ? <BillForm {...props} bill={screen.bill} accept={screen.accept} busy={busy} back={back} save={data => {
      const bill = screen.bill;
      void run(() => bill ? extensionsApi.updateRecord(EXPENSE_BOOK, "bills", bill.id, data) : extensionsApi.addRecord(EXPENSE_BOOK, "bills", data),
        () => { setTab(data.status as Tab); back(); });
    }} /> : detail ? <>
      <div><button className="om-button om-button-quiet" onClick={back}><ArrowLeft size={15} aria-hidden="true" /> {t("Back to recurring bills", "返回固定账单", "定期支払いに戻る")}</button></div>
      <article className={styles.panel}>
        <div className={styles.billHead}><div><h2 className={styles.pageTitle}>{String(detail.data.service)}</h2><p className={styles.muted}>{t("Billed by", "收款方", "請求元")}: {String(detail.data.biller || t("Unknown", "未知", "不明"))}</p></div><strong>{formatAmount(detail.data.amount, detail.data.currency || view.currency, locale)} · {text(cycleLabels[String(detail.data.cycle)], locale) || "—"}</strong></div>
        {overdue(detail) && <p>{notRecorded(overdue(detail))}</p>}
        {asked(detail) && <p>{maybePaid(asked(detail))}</p>}
        {detail.data.status !== "ended" && <p>{t("Next payment", "下次付款", "次回の支払い")}: {date(detail.due)}{detail.data.estimated ? ` · ${t("Estimate", "估算", "概算")}` : ""}</p>}
        {detail.data.status === "ended" && <p>{t("No longer tracked.", "已停止跟踪。", "追跡を終了しています。")}</p>}
        {detail.data.trial_end && <p>{t("Trial ends", "试用结束", "試用終了")}: {date(detail.data.trial_end)}</p>}
        {detail.data.cancel_by && <p>{t("Cancel by", "取消截止", "解約期限")}: {date(detail.data.cancel_by)}</p>}
        {detail.lastPayment && <p>{t("Last linked payment", "上次关联付款", "前回の関連支払い")}: {date(detail.lastPayment.date)} · {formatAmount(detail.lastPayment.amount, view.currency, locale)}</p>}
        {detail.evidence && <aside className={styles.note}><strong>{t("Why Alba suggested this", "识别依据", "提案の根拠")}</strong><p>{detail.evidence}</p>{detail.messageId && <a href={`/${locale}/inbox?message=${encodeURIComponent(detail.messageId)}`}>{t("View source email", "查看原邮件", "元メールを表示")}</a>}</aside>}
        {assisted && <p className={styles.muted}><Bell size={14} /> {detail.data.remind_days != null ? t(`${detail.data.remind_days} day(s) before deadline`, `截止前 ${detail.data.remind_days} 天`, `期限の ${detail.data.remind_days} 日前`) : t("Reminders off", "提醒已关闭", "通知オフ")}</p>}
        {detail.data.status === "active" && <>
          <BillPayment key={`${detail.id}:${waiting(detail)}`} bill={detail} dates={view.dates[detail.id]} waiting={waiting(detail)} today={view.today} home={view.currency || null} ctx={props} />
          <LinkPayment key={detail.id} bill={detail} dates={view.dates[detail.id]} charges={view.charges} home={view.currency || null} ctx={props} />
        </>}
        {(detail.cancellation || assisted) && <section className={styles.billHelp}><h3>{t("How to cancel", "如何取消", "解約方法")}</h3>
          {detail.cancellation ? <>
            {detail.cancellation.kind === "manage" && <p className={styles.muted}>{t("Sign in with the account that pays for this service, then choose the subscription to manage it.", "使用支付此服务的账号登录，再选择要管理的订阅。", "支払いに使っているアカウントでログインし、該当するサブスクリプションを選んでください。")}</p>}
            <a className="om-button om-button-secondary" href={detail.cancellation.url} target="_blank" rel="noopener noreferrer">{detail.cancellation.kind === "manage" ? t("Open subscription settings", "打开订阅管理", "サブスクリプション管理を開く") : t("Cancellation instructions", "取消说明", "解約手順")} <ExternalLink size={14} aria-hidden="true" /></a>
            {detail.cancellation.kind === "manage"
              ? <p className={styles.fine}>{new URL(detail.cancellation.url).hostname} · <a href={detail.cancellation.source} target="_blank" rel="noopener noreferrer">{t("Official source", "官方来源", "公式情報")}</a></p>
              // A page found online is only known to be on the billing domain, not to belong to your provider.
              : <p className={styles.fine}>{t(`Found online on ${new URL(detail.cancellation.url).hostname}. Check that this is the company that bills you.`, `在线查找于 ${new URL(detail.cancellation.url).hostname}。请确认这是向你收费的公司。`, `${new URL(detail.cancellation.url).hostname} でオンライン検索で見つかりました。請求元の会社か確認してください。`)}</p>}</>
          : <p className={styles.muted}>{t("No verified page yet. Check who bills you and add their official domain in Edit bill for online discovery.", "暂无已验证的页面。请确认收款方，在编辑账单中添加官方域名以供在线查找。", "確認済みのページはありません。請求元を確認し、編集画面で公式ドメインを入力すると検索に利用できます。")}</p>}
        </section>}
        <div className={styles.billActions}>
          {detail.data.status === "review" && <button className="om-button om-button-primary" disabled={busy} onClick={() => updateStatus(detail, "active")}>{t("Track bill", "开始跟踪", "追跡を開始")}</button>}
          <button className="om-button om-button-secondary" onClick={() => go({ kind: "edit", bill: detail })}>{t("Edit bill", "编辑账单", "編集")}</button>
          {detail.data.status === "review" && <button disabled={busy} className="om-button om-button-secondary" onClick={() => updateStatus(detail, "dismissed")}>{t("Dismiss", "忽略", "却下")}</button>}
          {detail.data.status === "active" && waiting(detail) && !asked(detail) && <button disabled={busy} className="om-button om-button-secondary" onClick={() => skip(detail)}>{t(`Skip ${date(waiting(detail))}`, `跳过 ${date(waiting(detail))}`, `${date(waiting(detail))} を見送る`)}</button>}
          {detail.data.status === "active" && <button disabled={busy} className="om-button om-button-secondary" onClick={() => setConfirmEnd(true)}>{t("End tracking", "停止跟踪", "追跡を終了")}</button>}
          {detail.data.status === "ended" && <button disabled={busy} className="om-button om-button-primary" onClick={() => updateStatus(detail, "active")}>{t("Track again", "重新跟踪", "追跡を再開")}</button>}
        </div>
        {confirmEnd && <div className={styles.confirm}><p>{t("Stop tracking and reminders? This does not cancel the service.", "停止跟踪和提醒？这不会取消服务。", "追跡と通知を終了しますか？サービス自体は解約されません。")}</p><div className={styles.billActions}><button disabled={busy} className="om-button om-button-secondary" onClick={() => updateStatus(detail, "ended")}>{t("End tracking", "停止跟踪", "追跡を終了")}</button><button className="om-button om-button-secondary" onClick={() => setConfirmEnd(false)}>{t("Keep tracking", "继续跟踪", "追跡を継続")}</button></div></div>}
      </article>
    </> : <>
      <div className={styles.billHead}><div><h2 className={styles.pageTitle}>{t("Recurring bills", "固定账单", "定期支払い")}</h2><p className={styles.muted}>{t("Expected payments are separate from recorded spending.", "预计付款与已记录支出分开统计。", "予定の支払いは記録済みの支出とは別に表示します。")}</p></div><button className="om-button om-button-primary" onClick={() => go({ kind: "edit" })}><Plus size={15} /> {t("Add bill", "添加账单", "追加")}</button></div>
      {tab === "active" && urgent && <aside className={styles.banner}><p><Mail size={15} /> <b>{String(urgent.data.service)}</b> · {t("Cancel by", "取消截止", "解約期限")} {date(urgent.data.cancel_by)}</p><button className="om-button om-button-secondary" onClick={() => go({ kind: "detail", id: urgent.id })}>{t("Review bill", "审核账单", "確認する")}</button></aside>}
      <nav className={styles.periodSwitch} aria-label={t("Bill lists", "账单列表", "支払い一覧")}>{(Object.keys(tabs) as Tab[]).map(key => <button key={key} aria-pressed={tab === key} onClick={() => setTab(key)}>{tabs[key]} · {view.rows.filter(b => b.data.status === key).length}</button>)}</nav>
      <div className={styles.panel}><div className={styles.billHead}><h3 className={styles.panelTitle}>{tabs[tab]}</h3>{tab === "active" && totals && <span className={styles.muted}>{t("Still to pay this month", "本月待付", "今月の残り")}: {totals}</span>}</div>
        {rows.map(b => <button className={styles.billRow} key={b.id} onClick={() => go({ kind: "detail", id: b.id })}><span><b>{String(b.data.service)}</b><small>{[b.data.status === "ended" ? null : date(b.due), text(cycleLabels[String(b.data.cycle)], locale) || "—", b.lastPayment ? t(`last paid ${date(b.lastPayment.date)}`, `上次付款 ${date(b.lastPayment.date)}`, `前回の支払い ${date(b.lastPayment.date)}`) : null].filter(Boolean).join(" · ")}</small>{overdue(b) && <small>{notRecorded(overdue(b))}</small>}{b.missed && b.missed !== overdue(b) && <small>{t("Deadline passed", "已过截止日期", "期限経過")}: {date(b.missed)}</small>}</span><span>{formatAmount(b.data.amount, b.data.currency || view.currency, locale)}{b.data.estimated && <small>{t("Estimate", "估算", "概算")}</small>}</span><ChevronRight size={16} /></button>)}
        {!rows.length && <p className={styles.muted}>{tab === "active" ? t("No bills yet. Add rent, subscriptions and other payments that repeat, and This month shows what is still to come.", "还没有账单。添加房租、订阅等定期付款后，「本月」会显示还需支付的金额。", "まだ登録がありません。家賃やサブスクなど繰り返す支払いを追加すると、「今月」にこれからの支払いが表示されます。")
          : tab === "review" ? t("Nothing to review. Albarque can look through your entries for charges that repeat every month.", "没有待审核的账单。Albarque 可以在记录中查找每月重复的扣费。", "確認するものはありません。毎月繰り返す支払いを記録の中から探せます。") : t("No ended bills.", "没有已结束的账单。", "終了した支払いはありません。")}</p>}
        {tab === "review" && <button className="om-button om-button-secondary" disabled={busy} onClick={() => void run(() => extensionsApi.bills(EXPENSE_BOOK, { action: "find" }))}>{t("Find repeating charges", "查找重复扣费", "繰り返しの請求を探す")}</button>}
      </div>
      {assisted && <details className={styles.panel}><summary>{t("Suggestions and reminders", "识别与提醒", "提案と通知")}</summary>
        <div className={styles.section}>{([
          ["mail", t("Suggest bills from new mail from the senders chosen under Import", "从「导入」中已选择的发件人的新邮件中识别账单", "「取り込み」で選んだ差出人の新着メールから提案")],
          ["online", t("Find official cancellation instructions online. Only the billing domain is shared with your search provider.", "在线查找官方取消说明。仅向搜索服务提供收款方域名。", "公式の解約方法をオンライン検索します。検索先には請求元のドメインのみ共有します。")],
          ["desktop", t("Show desktop alerts for bills with a reminder while Albarque is running", "在 Albarque 运行期间显示已设置的账单提醒", "Albarque の起動中、通知を設定した支払いをデスクトップに表示")],
        ] as const).map(([key, label]) => <label className={styles.check} key={key}><input type="checkbox" checked={view.preferences[key]} disabled={busy} onChange={e => { if (key === "mail") { setResume(null); setEstimate(null); } void run(() => extensionsApi.bills(EXPENSE_BOOK, { action: "preference", key, enabled: e.target.checked })); }} />{label}</label>)}</div>
        {view.preferences.mail && <div className={styles.section}>
          <button className="om-button om-button-secondary" disabled={busy} onClick={() => void run(async () => setEstimate((await extensionsApi.mailEstimate(EXPENSE_BOOK, 30, true)).estimate))}>{t("Preview older mail scan", "预览历史邮件扫描", "過去のメール検索をプレビュー")}</button>
          {estimate && <div className={styles.confirm}>
            <p>{t(`Scan ${estimate.messages} older emails from your chosen senders? Your AI provider will receive about ${estimate.tokens.toLocaleString(locale)} tokens. This scan won’t add expenses.`, `扫描所选发件人的 ${estimate.messages} 封较早的邮件？约 ${estimate.tokens.toLocaleString(locale)} 个 token 将发送给你的 AI 服务，不会添加支出。`, `選んだ差出人の過去のメール ${estimate.messages} 通を確認しますか？ AI プロバイダーに約 ${estimate.tokens.toLocaleString(locale)} トークンが送られます。支出は追加されません。`)}</p>
            <div className={styles.billActions}><button className="om-button om-button-primary" disabled={busy || !estimate.messages} onClick={() => scanOlder(null)}>{t("Scan older mail", "扫描历史邮件", "過去のメールを確認")}</button><button className="om-button om-button-secondary" disabled={busy} onClick={() => setEstimate(null)}>{t("Cancel", "取消", "キャンセル")}</button></div>
          </div>}
        </div>}
      </details>}
    </>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
    {status && <p role="status" className={styles.muted}>{status}</p>}
    {resume && <button className="om-button om-button-secondary" disabled={busy} onClick={() => scanOlder()}>{t("Continue scanning", "继续扫描", "続けて確認")}</button>}
  </section>;
}
