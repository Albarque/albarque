"use client";
import { useRef, type ReactNode } from "react";
import { useLocale } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { recurringSourceHas, recurringSourceOptions, recurringSourceValue, type RecurringTaskDefinition } from "@/lib/recurring-tasks";
export function RecurringTaskInstructions({ managerName, form, editing, onChange, children }: {
  managerName: string; form: RecurringTaskDefinition; editing: boolean;
  onChange: (next: RecurringTaskDefinition) => void; children: ReactNode;
}) {
  const locale = useLocale();
  const l = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const nameEdited = useRef(false);
  const priorSource = useRef<RecurringTaskDefinition["source"]>("web");
  const sourceLabels = {
    web: l("Public web", "公开网页", "公開ウェブ"),
    email: l("My email", "我的邮件", "自分のメール"),
    knowledge: l("Knowledge", "知识库", "ナレッジ"),
  };
  const selected = recurringSourceOptions.filter(option => recurringSourceHas(form.source, option));
  const canAlert = selected.includes("web") && !selected.includes("email");
  const sourceName = selected.map(option => sourceLabels[option]).join(" · ");
  const dayFormat = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  const days = form.weekdays.length === 7 ? l("Every day", "每天", "毎日")
    : form.weekdays.slice().sort().map(day => dayFormat.format(new Date(Date.UTC(2026, 10, 29 + day)))).join(", ");
  return <div className="recurring-task-composer-layout">
    <div className="recurring-task-composer-fields">
    <label className="recurring-task-field">{l(`What should ${managerName} do?`, `你希望${managerName}做什么？`, `${managerName}に何をしてほしいですか？`)}
      <textarea className="om-input" required placeholder={l("Describe what you want to find or summarize.", "描述你想查找或汇总的内容。", "調べたいことや要約したい内容を入力してください。")} rows={3} maxLength={240} value={form.query}
        onChange={e => {
          const query = e.target.value;
          const suggested = query.trim().split(/[\n。！？!?]/u)[0].trim().slice(0, 100).replace(/[\uD800-\uDBFF]$/u, "");
          onChange({ ...form, query, title: !editing && !nameEdited.current ? suggested : form.title });
        }} />
    </label>
    <label className="recurring-task-field">{editing ? l("Name", "名称", "名前") : l("Suggested name", "建议名称", "タスク名の候補")}
      <input className="om-input" required maxLength={100} value={form.title} onChange={e => {
        nameEdited.current = true;
        onChange({ ...form, title: e.target.value });
      }} />
    </label>
    <fieldset className="recurring-task-sources">
      <legend>{l("Sources", "信息来源", "情報源")}</legend>
      <div>
        {recurringSourceOptions.map(option => {
          const checked = selected.includes(option);
          return <label key={option} className="recurring-task-source">
            <input type="checkbox" checked={checked} disabled={form.interestAlert || (checked && selected.length === 1)} onChange={event => {
              const next = event.target.checked ? [...selected, option] : selected.filter(source => source !== option);
              onChange({ ...form, source: recurringSourceValue(next) });
            }} />
            {sourceLabels[option]}
          </label>;
        })}
      </div>
      <p className="recurring-tasks-meta">{l(
        "Choose one or more. Knowledge includes your files, notes, and saved memories.",
        "可选择一个或多个来源。知识库包含文件、笔记和已保存的记忆。",
        "複数選択できます。ナレッジにはファイル、ノート、保存済みのメモリが含まれます。",
      )}</p>
    </fieldset>
    <label className="recurring-run-immediately">
      <input type="checkbox" checked={form.interestAlert ?? false} disabled={!canAlert}
        onChange={event => {
          if (event.target.checked) priorSource.current = form.source;
          onChange({ ...form, interestAlert: event.target.checked,
            source: event.target.checked ? "web+knowledge" : priorSource.current });
        }} />
      {l("Alert me when new results match my interests", "有符合我兴趣的新结果时提醒我", "興味に合う新しい結果を通知する")}
    </label>
    <p className="recurring-tasks-meta">{!canAlert
      ? l("Select Public web without email for interest alerts.", "启用兴趣提醒时请选择公开网页并取消选择邮件。", "興味に合う結果の通知には、公開ウェブを選択してメールを外してください。")
      : !form.interestAlert ? l("Matches public web results against Knowledge on this schedule.", "定时将公开网页的搜索结果与知识库进行匹配。", "定期的にウェブの検索結果とナレッジを照合します。") : l(
        "Use a public topic. This schedule searches the web and sends relevant notes, memories and files to your AI model for matching. Only new matches appear in Updates. For device alerts, set notifications to All.",
        "请填写公开主题。此任务会定期搜索网页，将相关笔记、记忆和文件交给你的 AI 模型进行匹配。动态中仅显示新的匹配项。如需设备提醒，请将通知设为全部。",
        "公開できるテーマを入力してください。定期的にウェブを検索し、関連するノート、メモリ、ファイルを AI モデルに送って照合します。新しい一致のみがアップデートに表示されます。端末でも受け取るには通知を「すべて」にしてください。",
      )}</p>
    {children}
    </div>
    <aside className="recurring-task-example" aria-label={l("Task preview", "任务预览", "タスクのプレビュー")}>
      <h3>{form.title || l("Task preview", "任务预览", "タスクのプレビュー")}</h3>
      <p className="recurring-tasks-meta">{sourceName} · {days} {form.localTime} ({form.timeZone})</p>
    </aside>
  </div>;
}
