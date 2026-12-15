"use client";
import { useId } from "react";
import { useLocale } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { useProductTransport } from "@/lib/product-transport/context";
import { useRecurringTaskEditor } from "./use-recurring-task-editor";
import { useManagerChatRuns } from "./use-manager-chat-runs";
import { RecurringTaskInstructions } from "./RecurringTaskInstructions";
import { RecurringTaskRunBubble } from "./RecurringTaskRunBubble";
import { MoreHorizontal, Plus, RefreshCw } from "lucide-react";
import { RecurringTaskReferences } from "./RecurringTaskReferences";
import "./recurring-tasks.css";
const allDays = [0, 1, 2, 3, 4, 5, 6];
const timeZones = Intl.supportedValuesOf?.("timeZone");
export function RecurringTasksPanel({ managerName }: { managerName: string }) {
  const locale = useLocale();
  const l = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const api = useProductTransport().recurringTasks;
  const chatRuns = useManagerChatRuns();
  const id = useId();
  const {
    tasks, current, form, editing, loaded, pending, error, runImmediately,
    referenceUploadBusy, setReferenceUploadBusy, staleEditor, canOpenLatest, queued, running, coolingDown,
    refresh, change, submit, startEdit, startCreate, selectTask, discardAndOpenLatest,
    setForm, setRunImmediately, cancel,
  } = useRecurringTaskEditor(api);

  if (!tasks) return <p role="status">{error ? <button onClick={() => void refresh()}>{l("Retry loading tasks", "重试加载任务", "タスクを再読み込み")}</button> :
    loaded || !api ? l("Recurring tasks are unavailable.", "定期任务不可用。", "定期タスクは利用できません。") : l("Loading…", "加载中…", "読み込み中…")}</p>;
  const errors = {
    stale: l("This task changed elsewhere. Review the latest version before saving.", "该任务已在其他位置更改。请先查看最新版本。", "別の画面でこのタスクが変更されました。保存する前に最新版を確認してください。"),
    refresh: l("Could not refresh recurring tasks.", "无法刷新定期任务。", "定期タスクを更新できませんでした。"),
    change: l("The change could not be saved. Refresh and try again.", "无法保存更改。请刷新后重试。", "変更を保存できませんでした。更新してから再試行してください。"),
    run: l("This run was already requested or is still on cooldown.", "本次运行已排队，或尚未到再次运行的时间。", "この実行はすでにリクエスト済みか、再実行までの待機時間中です。"),
  };
  const dayFormat = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" });
  const fullDay = new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" });

  const newTask = l("New recurring task", "新建定期任务", "定期タスクを作成");

  return <section className="recurring-tasks-panel">
    <div className="recurring-tasks-body">
      {error && <p className="recurring-tasks-error" role="alert">{errors[error]}</p>}
      {form && <form onSubmit={event => { event.preventDefault(); void submit(); }}>
        <fieldset className="recurring-task-form" disabled={pending}>
          <legend>{editing ? l("Edit recurring task", "编辑定期任务", "定期タスクを編集") : newTask}</legend>
          <RecurringTaskInstructions key={editing?.id ?? "create"} managerName={managerName} form={form} editing={Boolean(editing)} onChange={setForm}>
          <RecurringTaskReferences ids={form.referenceFileIds ?? []} saved={editing?.referenceFiles} onBusy={setReferenceUploadBusy}
            onAdd={ids => setForm(current => current && ({ ...current, referenceFileIds: [...(current.referenceFileIds ?? []), ...ids] }))}
            onRemove={id => setForm(current => current && ({ ...current, referenceFileIds: current.referenceFileIds?.filter(file => file !== id) ?? [] }))} />
          <div className="recurring-task-time">
            <label className="recurring-task-field">{l("Local time", "当地时间", "現地時刻")}<input className="om-input" type="time" required value={form.localTime} onChange={event => setForm({ ...form, localTime: event.target.value })} /></label>
            <label className="recurring-task-field">{l("Time zone", "时区", "タイムゾーン")}
              {timeZones ? <select className="om-select" value={form.timeZone} onChange={event => setForm({ ...form, timeZone: event.target.value })}>
                {[...new Set(["UTC", form.timeZone, ...timeZones])].sort().map(zone => <option key={zone} value={zone}>{zone.replaceAll("_", " ")}</option>)}
              </select> : <input className="om-input" required maxLength={64} value={form.timeZone} onChange={event => setForm({ ...form, timeZone: event.target.value })} />}
            </label>
          </div>
          <fieldset className="recurring-task-days">
            <legend>{l("Days", "日期", "曜日")}</legend>
            <div>
              {allDays.map(day => {
                const date = new Date(Date.UTC(2026, 10, 29 + day));
                return <label key={day}><input type="checkbox" aria-label={fullDay.format(date)} checked={form.weekdays.includes(day)} onChange={event => setForm({
                  ...form, weekdays: event.target.checked ? [...form.weekdays, day] : form.weekdays.filter(value => value !== day),
                })} /><span>{dayFormat.format(date)}</span></label>;
              })}
            </div>
          </fieldset>
          {!editing && <label className="recurring-run-immediately">
            <input type="checkbox" checked={runImmediately} onChange={event => setRunImmediately(event.target.checked)} />
            {l("Run once now", "立即运行一次", "今すぐ一度実行")}
          </label>}
          </RecurringTaskInstructions>
          <div className="recurring-tasks-actions">
            <button type="submit" className="om-button om-button-primary" disabled={referenceUploadBusy || !form.weekdays.length || staleEditor}>{editing ? l("Save changes", "保存更改", "変更を保存") : l("Create task", "创建任务", "タスクを作成")}</button>
            {canOpenLatest &&
              <button type="button" className="om-button om-button-secondary" disabled={referenceUploadBusy} onClick={discardAndOpenLatest}>
                {l("Discard draft and open latest", "放弃草稿并打开最新版", "下書きを破棄して最新版を開く")}
              </button>}
            <button type="button" className="om-button om-button-secondary" disabled={referenceUploadBusy} onClick={cancel}>{l("Cancel", "取消", "キャンセル")}</button>
          </div>
        </fieldset>
      </form>}
      <div className="recurring-task-browser">
      <aside className="recurring-task-rail">
        <header><h2>{l("Recurring Tasks", "定期任务", "定期タスク")}</h2>
          <button type="button" className="om-icon-button" title={l("Refresh", "刷新", "更新")} aria-label={l("Refresh", "刷新", "更新")} disabled={pending} onClick={() => void refresh()}><RefreshCw size={16} /></button>
        </header>
        {!form && tasks.length < 5 && <button type="button" className="om-button om-button-primary recurring-task-new" onClick={startCreate}><Plus size={16} />{newTask}</button>}
      {tasks.length > 0 && <nav className="recurring-schedules" aria-label={l("Schedules", "计划", "スケジュール")}>
        {tasks.map(task => <button key={task.id} type="button" aria-pressed={current?.id === task.id}
          disabled={referenceUploadBusy} onClick={() => selectTask(task.id)}><strong>{task.title}</strong><small>{task.weekdays.map(day => dayFormat.format(new Date(Date.UTC(2026, 10, 29 + day)))).join(", ")} · {task.local_time.slice(0, 5)}</small></button>)}
      </nav>}
      </aside>
      {(current ? [current] : []).map(task => {
        const cooldownId = id + "-" + task.id;
        const taskTime = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: task.time_zone });
        const history = [...(task.latest_run ? [task.latest_run] : []), ...(task.previous_runs ?? [])];
        const latestFailed = task.latest_run?.outcome === "failed";
        const firstFindings = history.find(run => run.report || run.matches.length > 0)?.id;
        const cooldownNote = coolingDown && <p className="recurring-tasks-meta" id={cooldownId}>{l("Run again after", "可再次运行的时间", "再実行できる日時")} <time dateTime={task.next_manual_run_at}>{taskTime.format(new Date(task.next_manual_run_at!))} ({task.time_zone})</time></p>;
        return <section className="recurring-task-item" key={task.id} aria-label={task.title}>
          <header className="recurring-task-heading"><div><h3>{task.title}</h3>
          {task.interest_alert && <p className="recurring-tasks-meta">{l("Interest alert · Public web and Knowledge", "兴趣提醒 · 公开网页和知识库", "興味に合う結果の通知 · 公開ウェブとナレッジ")}</p>}
          <p className="recurring-tasks-meta">{task.paused ? l("Paused", "已暂停", "一時停止中") : <>{l("Next run", "下次运行", "次回の実行")} <time dateTime={task.next_due_at}>{taskTime.format(new Date(task.next_due_at))}</time> ({task.time_zone})</>}</p>
          </div>
          <div className="recurring-tasks-actions">
            <button type="button" className="om-button om-button-primary" disabled={pending || task.paused || queued || running || coolingDown} aria-describedby={coolingDown ? cooldownId : undefined} onClick={() => void change("run", task)}>{l("Run now", "立即运行", "今すぐ実行")}</button>
            <details className="recurring-task-options"><summary aria-label={l("Task options", "任务选项", "タスクのオプション")}><MoreHorizontal size={18} /></summary>
            <div onClick={event => { event.currentTarget.closest("details")?.removeAttribute("open"); }}>
            <button type="button" className="om-button om-button-ghost" disabled={pending} onClick={() => startEdit(task)}>{l("Edit", "编辑", "編集")}</button>
            <button type="button" className="om-button om-button-ghost" disabled={pending} onClick={() => void change(task.paused ? "resume" : "pause", task)}>{task.paused ? l("Resume", "恢复", "再開") : l("Pause", "暂停", "一時停止")}</button>
            <button type="button" className="om-button om-button-ghost recurring-task-delete" disabled={pending} onClick={() => {
              if (window.confirm(l("Delete this recurring task and its results?", "要删除这个定期任务及其结果吗？", "この定期タスクと結果を削除しますか？"))) void change("delete", task);
            }}>{l("Delete", "删除", "削除")}</button>
            </div></details>
          </div></header>
          {!latestFailed && cooldownNote}
          {queued && <p className="recurring-queued" role="status">{l("Run queued", "运行已排队", "実行待ち")}</p>}
          {!queued && !task.latest_run && <p className="recurring-tasks-meta">{l("No runs yet.", "还没有运行记录。", "まだ実行履歴はありません。")}</p>}
          {history.map((run, index) =>
            <RecurringTaskRunBubble key={run.id} chatRuns={chatRuns} run={run} taskId={task.id} managerName={managerName} timeZone={task.time_zone} source={task.source ?? "web"}
              initiallyOpen={index === 0 || (latestFailed && run.id === firstFindings)}
              retryControl={index === 0 && latestFailed ? (cooldownNote || (!task.paused && !queued &&
                <button type="button" className="om-button om-button-secondary" disabled={pending} onClick={() => void change("run", task)}>{l("Retry run", "重试运行", "再実行")}</button>)) : undefined} />
          )}
        </section>;
      })}
      </div>
    </div>
  </section>;
}
