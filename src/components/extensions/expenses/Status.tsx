"use client";
import { Check, CircleAlert, TriangleAlert } from "lucide-react";
import { breakdown, roundMoney } from "@/lib/extensions/expense-book";
import { monthEnd, monthStart } from "@/lib/extensions/records";
import type { MonthData } from "@/lib/server/extensions/expense-book";
import { openView, type Ctx } from "./client";
import { money, monthOnly, sentence, shortDay } from "./format";
import styles from "./expenses.module.css";

/** Where a month stands: what was spent, how that compares with the plan, and where it is heading. */
export function Status({ data, ctx }: { data: MonthData; ctx: Ctx }) {
  const { copy, locale } = ctx;
  const { summary, home, digits, budget, forecast, before, today, month } = data;
  const show = (value: number) => money(value, home, locale);
  const about = (value: number) => money(value, home, locale, true);
  const end = monthEnd(month);
  const current = month === monthStart(today), ahead = month > today;
  const { spent } = summary;
  const left = budget === null ? null : roundMoney(budget - spent, digits);
  const known = forecast?.known ?? 0;
  const days = Math.round((Date.parse(end) - Date.parse(today)) / 86_400_000) + 1;
  const spare = left === null ? null : roundMoney(left - known, digits);
  const over = forecast && budget !== null ? roundMoney(forecast.amount - budget, digits) : null;
  const keys = new Set(data.categories.map(o => o.key));
  const warnings = ahead ? [] : breakdown(data.rows, "category", home, today, keys)
    .filter(part => data.limits[part.key] && part.total >= data.limits[part.key] * 0.8)
    .map(part => ({ ...part, limit: data.limits[part.key], label: data.categories.find(o => o.key === part.key)?.label ?? part.key }))
    .sort((a, b) => b.total / b.limit - a.total / a.limit);
  const difference = before ? roundMoney(spent - before.spent, digits) : 0;
  const lastMonth = before ? sentence(monthOnly(before.from, locale)) : "";

  let tone: "good" | "watch" | "over" | null = null, verdict = "";
  if (left !== null && !ahead) {
    if (left < 0) { tone = "over"; verdict = copy(`${show(-left)} over your ${show(budget!)} budget`, `已超支 ${show(-left)}（预算 ${show(budget!)}）`, `予算 ${show(budget!)} を ${show(-left)} 超過`); }
    else if (current && over !== null && over > 0) { tone = "watch"; verdict = copy(`Within budget now, but heading ${about(over)} over`, `目前在预算内，但预计会超出 ${about(over)}`, `今は予算内、月末には ${about(over)} 超える見込み`); }
    else { tone = "good"; verdict = current ? copy(`${show(left)} left of your ${show(budget!)} budget`, `${show(budget!)} 的预算还剩 ${show(left)}`, `予算 ${show(budget!)} の残り ${show(left)}`) : copy(`${show(left)} under your ${show(budget!)} budget`, `比 ${show(budget!)} 的预算少花 ${show(left)}`, `予算 ${show(budget!)} より ${show(left)} 少ない`); }
  }
  const Icon = tone === "over" ? CircleAlert : tone === "watch" ? TriangleAlert : Check;
  return <section className={styles.panel} data-tour="expense-status">
    <header><h2>{ahead ? copy("Planned", "计划支出", "予定") : copy("Spent", "已支出", "支出")}</h2>
      <span>{ahead ? null : copy(summary.purchases === 1 ? "1 purchase" : `${summary.purchases} purchases`, `${summary.purchases} 笔消费`, `購入 ${summary.purchases} 件`)}{summary.refunds ? ` · ${copy(`${show(summary.refunds)} refunded`, `退款 ${show(summary.refunds)}`, `返金 ${show(summary.refunds)}`)}` : ""}</span></header>
    <p className={styles.hero}>{show(ahead ? summary.later : spent)}</p>
    {tone ? <p className={styles.verdict} data-tone={tone}><Icon size={16} aria-hidden="true" />{verdict}</p> : null}
    {budget !== null && !ahead ? <div className={styles.meter} data-tone={tone} aria-hidden="true"><i style={{ inlineSize: `${Math.min(100, Math.max(0, (spent / budget) * 100))}%` }} />
      {current && forecast && forecast.amount > spent && forecast.amount < budget ? <b style={{ insetInlineStart: `${(forecast.amount / budget) * 100}%` }} /> : null}</div> : null}
    <dl className={styles.facts}>
      {current && spare !== null && left !== null && left >= 0 && days > 0 ? <div><dt>{known ? copy("Left per day, after bills still due", "扣除待付账单后，每天可用", "未払い分を除いた1日あたりの残り") : copy("Left per day", "每天可用", "1日あたりの残り")}</dt>
        <dd>{spare > 0 ? show(roundMoney(spare / days, digits)) : copy("Nothing left", "没有剩余", "残りなし")}</dd></div> : null}
      {forecast ? <div><dt>{copy(`Likely by ${shortDay(end, locale)}`, `预计到 ${shortDay(end, locale)}`, `${shortDay(end, locale)}までの見込み`)}</dt><dd>{copy("about ", "约 ", "約 ")}{about(forecast.amount)}</dd></div> : null}
      {before && !ahead ? <div><dt>{current ? copy(`Compared with ${lastMonth} by this day`, `与${lastMonth}同期相比`, `${lastMonth}の同じ日までと比べて`) : copy(`Compared with ${lastMonth}`, `与${lastMonth}相比`, `${lastMonth}と比べて`)}</dt>
        <dd>{difference === 0 ? copy("The same", "相同", "同じ") : difference > 0 ? copy(`${show(difference)} more`, `多 ${show(difference)}`, `${show(difference)} 多い`) : copy(`${show(-difference)} less`, `少 ${show(-difference)}`, `${show(-difference)} 少ない`)}</dd></div> : null}
      {summary.income ? <><div><dt>{copy("Income", "收入", "収入")}</dt><dd>{show(summary.income)}</dd></div>
        <div><dt>{copy("Income minus spending", "收入减支出", "収入 − 支出")}</dt><dd>{show(roundMoney(summary.income - spent, digits))}</dd></div></> : null}
    </dl>
    {warnings.length ? <ul className={styles.warnings}>{warnings.map(w => <li key={w.key} data-over={w.total > w.limit || undefined}>
      {w.total > w.limit ? <CircleAlert size={14} aria-hidden="true" /> : <TriangleAlert size={14} aria-hidden="true" />}
      {w.total > w.limit ? copy(`${w.label} is ${show(roundMoney(w.total - w.limit, digits))} over its ${show(w.limit)} limit`, `「${w.label}」已超出 ${show(roundMoney(w.total - w.limit, digits))}（上限 ${show(w.limit)}）`, `${w.label} は上限 ${show(w.limit)} を ${show(roundMoney(w.total - w.limit, digits))} 超過`)
        : copy(`${w.label} has ${show(roundMoney(w.limit - w.total, digits))} left of its ${show(w.limit)} limit`, `${w.label} 的 ${show(w.limit)} 上限还剩 ${show(roundMoney(w.limit - w.total, digits))}`, `${w.label} は上限 ${show(w.limit)} まで残り ${show(roundMoney(w.limit - w.total, digits))}`)}</li>)}</ul> : null}
    {forecast ? <details className={styles.fold}><summary>{copy("How the estimate works", "预计金额的算法", "見込みの計算方法")}</summary><p>
      {forecast.basis === "usual" ? copy(`What you have spent so far, plus what you usually spend after this day of the month (the average of ${forecast.months === 1 ? "last month" : `the last ${forecast.months} months`})${known ? `, or the ${show(known)} already known to be coming if that is more` : ""}.`,
        `目前已支出的金额，加上过去 ${forecast.months} 个月在每月这一天之后的平均支出${known ? `；如果已知的待付金额 ${show(known)} 更高，则以它为准` : ""}。`,
        `これまでの支出に、過去${forecast.months}か月のこの日以降の平均支出を足しています${known ? `（すでに分かっている支払い ${show(known)} のほうが多ければそちらを使います）` : ""}。`)
        : copy("What you have spent so far, plus bills still due and planned entries. After a full month of entries it also counts your usual spending.", "目前已支出的金额，加上待付账单和计划中的记录。有一整个月的记录后，还会计入平时的支出。", "これまでの支出に、未払いの請求と予定の記録を足しています。1か月分の記録がたまると、ふだんの支出も加えます。")}
    </p></details> : null}
    <div className={styles.under}>
      {budget === null && !ahead ? <button type="button" className={styles.link} onClick={() => openView("budgets", ctx)}>{copy("Set a monthly budget", "设置每月预算", "月の予算を設定")}</button> : null}
      {home ? <button type="button" className={`${styles.link} ${styles.homeCurrency}`} onClick={() => openView("budgets", ctx)}>{copy(`Currency: ${home}`, `货币：${home}`, `通貨：${home}`)}</button> : null}
    </div>
  </section>;
}
