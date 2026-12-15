"use client";
import { useState } from "react";
import type { ExtensionManifest } from "@/lib/extensions/manifest";
import type { OptionTip } from "@/lib/extensions/option-tips";
import type { SortProposal } from "@/lib/server/extensions/category-sort";
import type { ResolvedBlock } from "@/lib/server/extensions/runtime";
import { announceExtensionsChanged, extensionsApi } from "./extensions-client";
import type { Copy } from "./copy";
import { formatNumber } from "./format";
import styles from "./extensions.module.css";
type Ctx = { manifest: ExtensionManifest; locale: string; copy: Copy; reload: () => void };
type Block = Extract<ResolvedBlock, { type: "optionTips" }>;
type Act = (body: Parameters<typeof extensionsApi.tips>[1], done?: (result: Awaited<ReturnType<typeof extensionsApi.tips>>) => string | null) => Promise<void>;
/** A list in the reader's language: "A, B and C". */
function listOf(items: string[], locale: string) {
  try { return new Intl.ListFormat(locale, { type: "conjunction" }).format(items); } catch { return items.join(", "); }
}
/**
 * Suggestions for tidying categories from the last 90 days: shown at most once a month, and
 * nothing changes until the user taps. Counting only, no AI.
 */
export function OptionTips({ block, ctx }: { block: Block; ctx: Ctx }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const money = (v: number) => `${formatNumber(v, ctx.locale, 0)}${block.unit ? ` ${block.unit}` : ""}`;
  const act: Act = async (body, done) => {
    setBusy(true); setProblem(null); setMessage(null);
    try {
      const result = await extensionsApi.tips(ctx.manifest.id, body);
      setMessage(done?.(result) ?? null);
      announceExtensionsChanged();
      ctx.reload();
    } catch {
      setProblem(ctx.copy("That didn't work. Try again.", "操作失败，请重试。", "うまくいきませんでした。もう一度お試しください。"));
    }
    setBusy(false);
  };
  const labelOf = (key: string) => block.choices.find((c) => c.key === key)?.label ?? key;
  return (
    <section className={`${styles.panel} ${styles.tips}`}>
      <div className={styles.chartHead}>
        <h3 className={styles.panelTitle}>{block.label}</h3>
        <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => void act({ action: "later" })}>
          {ctx.copy("Not now", "以后再说", "あとで")}
        </button>
      </div>
      <p className={styles.muted}>{ctx.copy(
        "From your last 90 days of spending. Nothing changes until you tap, and these come back at most once a month.",
        "根据你近 90 天的支出。点按之前不会做任何更改，这些建议每月最多出现一次。",
        "過去90日の支出から。タップするまで何も変わりません。この提案は多くても月に1回です。",
      )}</p>
      <ul className={styles.tipList}>
        {block.tips.map((tip) => (
          <li key={tip.id} className={styles.tip}>
            {tip.kind === "unused" ? <Unused tip={tip} ctx={ctx} busy={busy} act={act} />
              : <CatchAll tip={tip} block={block} ctx={ctx} busy={busy} act={act} money={money} labelOf={labelOf} />}
          </li>
        ))}
      </ul>
      {message ? <p className={styles.saved} role="status">{message}</p> : null}
      {problem ? <p className={styles.error} role="alert">{problem}</p> : null}
    </section>
  );
}
function Unused({ tip, ctx, busy, act }: { tip: Extract<OptionTip, { kind: "unused" }>; ctx: Ctx; busy: boolean; act: Act }) {
  const names = listOf(tip.options.map((o) => o.label), ctx.locale);
  const keys = tip.options.map((o) => o.key);
  return (
    <>
      <p className={styles.tipText}>{ctx.copy(
        `Not used in 90 days: ${names}. Hide ${keys.length === 1 ? "it" : "them"} to keep the list short? Old expenses stay, and you can show ${keys.length === 1 ? "it" : "them"} again below.`,
        `近 90 天没有用过：${names}。要隐藏以精简列表吗？以前的支出会保留，之后也可以在下方重新显示。`,
        `90日間使っていないカテゴリ：${names}。隠して一覧を短くしますか？過去の支出はそのまま残り、下からいつでも表示に戻せます。`,
      )}</p>
      <div className={styles.formActions}>
        <button type="button" className="om-button om-button-primary" disabled={busy}
          onClick={() => void act({ action: "hide", keys }, (r) => ctx.copy(`Hid ${r.hidden ?? keys.length}.`, `已隐藏 ${r.hidden ?? keys.length} 个。`, `${r.hidden ?? keys.length} 件を非表示にしました。`))}>
          {keys.length === 1 ? ctx.copy("Hide it", "隐藏", "隠す") : ctx.copy(`Hide all ${keys.length}`, `全部隐藏（${keys.length}）`, `${keys.length} 件すべて隠す`)}
        </button>
        <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => void act({ action: "keep", ids: keys.map((k) => `unused:${k}`) })}>
          {ctx.copy("Keep them", "保留", "そのままにする")}
        </button>
      </div>
    </>
  );
}
/** The AI's proposal per entry, which the user can change or untick before applying. */
function CatchAll({ tip, block, ctx, busy, act, money, labelOf }: { tip: Extract<OptionTip, { kind: "catchAll" }>; block: Block; ctx: Ctx; busy: boolean; act: Act; money: (v: number) => string; labelOf: (key: string) => string }) {
  const share = Math.round(tip.share * 100);
  const name = labelOf(tip.key);
  const [sorting, setSorting] = useState(false);
  const [result, setResult] = useState<{ proposals: SortProposal[]; unsure: number; read: number } | null>(null);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const shops = listOf(tip.shops.map((s) => s.text), ctx.locale);
  const tokens = Math.min(tip.count, 150) * 40;
  const sort = async () => {
    setSorting(true); setFailed(null);
    try {
      const r = await extensionsApi.tips(ctx.manifest.id, { action: "sort", key: tip.key });
      if (r.error === "ai_unavailable") setFailed(ctx.copy("Connect an AI provider in Settings to sort with Alba.", "请先在设置中连接 AI 服务，才能让 Alba 整理。", "Alba に整理してもらうには、設定で AI プロバイダーを接続してください。"));
      else if (r.error) setFailed(ctx.copy("Alba couldn't sort them this time. Try again.", "Alba 这次没能完成整理，请重试。", "今回は整理できませんでした。もう一度お試しください。"));
      else {
        const proposals = r.proposals ?? [];
        setResult({ proposals, unsure: r.unsure ?? 0, read: r.read ?? 0 });
        setChosen(Object.fromEntries(proposals.map((p) => [p.id, p.to])));
      }
    } catch {
      setFailed(ctx.copy("Alba couldn't sort them this time. Try again.", "Alba 这次没能完成整理，请重试。", "今回は整理できませんでした。もう一度お試しください。"));
    }
    setSorting(false);
  };
  // The tag goes with the AI's own category; a category the user picked instead keeps the entry's tag.
  const changes = result ? result.proposals.filter((p) => chosen[p.id]).map((p) => ({ id: p.id, to: chosen[p.id], ...(p.tag && chosen[p.id] === p.to ? { tag: p.tag } : {}) })) : [];
  return (
    <>
      <p className={styles.tipText}>{share <= 25 ? ctx.copy(
        `${tip.count} entries landed in ${name} in the last 90 days (${money(tip.total)}), mostly ${shops}. Alba can look at what each purchase was and suggest a category for each one; you check the list before anything changes.`,
        `近 90 天有 ${tip.count} 笔归到了“${name}”（${money(tip.total)}），主要是 ${shops}。Alba 可以逐笔查看买了什么，并为每一笔推荐类别；你确认后才会更改。`,
        `過去90日で ${tip.count} 件（${money(tip.total)}）が「${name}」に入りました。主に ${shops} です。Alba が1件ずつ何を買ったかを見てカテゴリを提案します。確認するまで何も変わりません。`,
      ) : ctx.copy(
        `${name} is ${share}% of your spending (${money(tip.total)}, ${tip.count} entries), so the report can't say much about it. Most of it is ${shops}. Alba can look at what each purchase was and suggest a category for each one; you check the list before anything changes.`,
        `“${name}”占你支出的 ${share}%（${money(tip.total)}，${tip.count} 笔），报告很难看出钱花在哪里。主要来自 ${shops}。Alba 可以逐笔查看买了什么，并为每一笔推荐类别；你确认后才会更改。`,
        `「${name}」が支出の ${share}%（${money(tip.total)}、${tip.count} 件）を占めていて、レポートから内訳が見えにくくなっています。主に ${shops} です。Alba が1件ずつ何を買ったかを見てカテゴリを提案します。確認するまで何も変わりません。`,
      )}</p>
      {!result ? (
        <div className={styles.formActions}>
          <button type="button" className="om-button om-button-primary" disabled={busy || sorting} onClick={() => void sort()}>
            {sorting ? ctx.copy("Sorting…", "整理中…", "整理中…") : ctx.copy("Sort with Alba", "让 Alba 整理", "Alba に整理してもらう")}
          </button>
          <span className={styles.muted}>{ctx.copy(`Reads up to ${Math.min(tip.count, 150)} entries with your AI provider (about ${formatNumber(tokens, ctx.locale, 0)} tokens).`,
            `用你的 AI 服务读取最多 ${Math.min(tip.count, 150)} 笔（约 ${formatNumber(tokens, ctx.locale, 0)} 个 token）。`,
            `AI プロバイダーで最大 ${Math.min(tip.count, 150)} 件を読みます（約 ${formatNumber(tokens, ctx.locale, 0)} トークン）。`)}</span>
          <button type="button" className="om-button om-button-quiet" disabled={busy || sorting} onClick={() => void act({ action: "keep", ids: [tip.id] })}>
            {ctx.copy(`Keep ${name} as it is`, `“${name}”保持不变`, `「${name}」はこのままにする`)}
          </button>
        </div>
      ) : (
        <>
          {result.proposals.length ? (
            <ul className={styles.sortList}>
              {result.proposals.map((p) => (
                <li key={p.id} className={styles.sortRow}>
                  <input type="checkbox" checked={Boolean(chosen[p.id])} aria-label={ctx.copy(`Change ${p.merchant}`, `更改 ${p.merchant}`, `${p.merchant} を変更`)}
                    onChange={(e) => setChosen((c) => { const next = { ...c }; if (e.target.checked) next[p.id] = p.to; else delete next[p.id]; return next; })} />
                  <span className={styles.sortWhat}><span><strong>{p.merchant}</strong>{p.item ? <span className={styles.muted}> · {p.item}</span> : null}{p.tag ? <small className={styles.optionTag}>{p.tag}</small> : null}</span><small className={styles.muted}>{p.date} · {money(p.amount)}</small></span>
                  <select value={chosen[p.id] ?? p.to} disabled={!chosen[p.id]} onChange={(e) => setChosen((c) => ({ ...c, [p.id]: e.target.value }))} aria-label={ctx.copy("Category", "类别", "カテゴリ")}>
                    {block.choices.filter((c) => c.key !== tip.key).map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                  </select>
                </li>
              ))}
            </ul>
          ) : null}
          {result.unsure ? <p className={styles.muted}>{ctx.copy(
            `${result.unsure} stay in ${name}: they don't say what was bought (a card alert that only names the shop). Add that shop's order emails as a sender on the Cards & mail tab and Alba can sort them next time.`,
            `${result.unsure} 笔留在“${name}”：看不出买了什么（刷卡提醒里只有商家名）。在“卡与邮件”页把该商家的订单邮件添加为发件人，下次 Alba 就能整理它们。`,
            `${result.unsure} 件は「${name}」のままです。何を買ったか分かりません（お店の名前だけのカード通知など）。「カードとメール」タブでそのお店の注文メールを送信元に追加すると、次は整理できます。`)}</p> : null}
          <div className={styles.formActions}>
            {result.proposals.length ? (
              <button type="button" className="om-button om-button-primary" disabled={busy || !changes.length}
                onClick={() => void act({ action: "apply", key: tip.key, changes }, (r) => ctx.copy(`Moved ${r.moved ?? 0} entries out of ${name}.`, `已从“${name}”移出 ${r.moved ?? 0} 笔。`, `「${name}」から ${r.moved ?? 0} 件を移しました。`))}>
                {ctx.copy(`Apply ${changes.length} changes`, `应用 ${changes.length} 项更改`, `${changes.length} 件の変更を適用`)}
              </button>
            ) : <p className={styles.muted}>{ctx.copy("Alba didn't find a better category for any of them.", "Alba 没有为它们找到更合适的类别。", "より合うカテゴリは見つかりませんでした。")}</p>}
            <button type="button" className="om-button om-button-quiet" disabled={busy} onClick={() => setResult(null)}>{ctx.copy("Cancel", "取消", "キャンセル")}</button>
          </div>
        </>
      )}
      {failed ? <p className={styles.error} role="alert">{failed}</p> : null}
    </>
  );
}
