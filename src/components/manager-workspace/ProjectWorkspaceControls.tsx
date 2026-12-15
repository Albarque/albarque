"use client";
import type { WorkspaceOpsTransport } from "@/lib/workspace-ops-client";
import { useProductTransport } from "@/lib/product-transport/context";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Archive, ArrowUpRight, CalendarDays, Check, Target, Ellipsis, Pencil, Plus, RotateCcw, Sparkles, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { sortedObjectives, type ProjectContext } from "@/lib/project-workspace";
import type { ProjectCorrespondence } from "@/lib/project-correspondence";
import type { WorkspacePlan, WorkspaceProjectMilestone } from "@/lib/types";
import { useAssistantIdentity } from "@/components/primitives/assistant-identity";
import { ConfirmDialog } from "@/components/primitives/ConfirmDialog";
import { ProjectEmailButton } from "./ProjectEmailPreview";
import styles from "./project-workspace.module.css";
function useProjectCopy() {
  const locale = useLocale();
  return (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
}
async function save(workspaceOps: WorkspaceOpsTransport, project: WorkspacePlan, change: Record<string, unknown>, locale: string) {
  const response = await workspaceOps.projectWorkspace.save(project.id, { ...change, expectedUpdatedAt: project.updatedAt, locale });
  if (!response.ok) throw new Error();
  return response.value as Record<string, any>;
}
function formatDate(date: string, locale: string) {
  if (!date || !Number.isFinite(Date.parse(date))) return "—";
  return new Intl.DateTimeFormat(locale, { year: "numeric", month: "short", day: "numeric", ...(date.length === 10 ? { timeZone: "UTC" } : {}) }).format(new Date(date));
}
const blankContext: ProjectContext = { state: "needs_review", status: "", nextStep: null, sourceId: "" };
export function ProjectOverview({ project, history, context, archived, onUpdated, onViewSource, onViewNewReplies, loading = false }: { project: WorkspacePlan; history: ProjectCorrespondence; loading?: boolean; context?: ProjectContext | null; archived: boolean; onUpdated: () => void; onViewSource: (id: string) => void; onViewNewReplies: (ids: string[], first: string) => void }) {
  const { workspaceOps } = useProductTransport();
  const copy = useProjectCopy(), locale = useLocale(), t = useTranslations("projects");
  const assistant = useAssistantIdentity(locale);
  const current = project.context ?? context;
  const handoff = current ?? (history.handoff ? { ...history.handoff, sourceId: "" } : null);
  const reviewedThrough = Date.parse(current?.reviewedMailThrough ?? "") || 0;
  const newReplies = history.emails.filter(email => email.fromLinkedConversation && !email.aiPaused && email.direction === "incoming" && Date.parse(email.receivedAt) > reviewedThrough);
  const newestReply = newReplies.reduce<(typeof newReplies)[number] | undefined>((latest, email) =>
    !latest || Date.parse(email.receivedAt) > Date.parse(latest.receivedAt) ? email : latest, undefined);
  const newReplyIds = new Set(newReplies.map(email => email.id));
  const repliesHaveFiles = history.files.some(file => newReplyIds.has(file.messageId));
  const [editing, setEditing] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(false);
  const [description, setDescription] = useState(""), [draftContext, setDraftContext] = useState(blankContext), [manual, setManual] = useState(false), [expected, setExpected] = useState(project.updatedAt);
  const lock = useRef(false);
  const editor = useRef<HTMLDivElement>(null);
  const [generated, setGenerated] = useState(false);
  const closeEditor = useCallback(() => { if (!busy) setEditing(false); }, [busy]);
  useLayoutEffect(() => {
    if (!editing) return;
    editor.current?.querySelectorAll("textarea").forEach(field => {
      field.style.height = "auto";
      field.style.height = (field.scrollHeight + 2) + "px";
    });
  }, [editing, description, draftContext.status, draftContext.nextStep]);
  function edit() {
    setGenerated(false); setDescription(project.summary); setDraftContext(handoff ?? blankContext); setManual(project.overview?.manualStatus ?? false); setExpected(project.updatedAt); setEditing(true); setError(false);
  }
  async function draft(reviewRecentMail = false) {
    if (lock.current) return; lock.current = true; setBusy(true); setError(false);
    try {
      const value = await save(workspaceOps, project, { action: "draft", ...(reviewRecentMail ? { reviewRecentMail: true } : {}) }, locale);
      setGenerated(true); setDescription(value.draft.description); setDraftContext(value.draft.context); setManual(reviewRecentMail && Boolean(project.overview?.manualStatus)); setExpected(value.draft.expectedUpdatedAt); setEditing(true);
    } catch { setError(true); } finally { setBusy(false); lock.current = false; }
  }
  async function submit() {
    if (lock.current) return; lock.current = true; setBusy(true); setError(false);
    try { await save(workspaceOps, { ...project, updatedAt: expected }, { action: "overview", description, context: draftContext, manualStatus: manual }, locale); setEditing(false); onUpdated(); }
    catch { setError(true); } finally { setBusy(false); lock.current = false; }
  }
  async function refresh() {
    if (lock.current) return; lock.current = true; setBusy(true); setError(false);
    try { await save(workspaceOps, project, { action: "refresh" }, locale); onUpdated(); } catch { setError(true); } finally { setBusy(false); lock.current = false; }
  }
  return <section data-guide-panel="overview" className={styles.overview} aria-label={copy("Overview", "项目概览", "概要")}>
    <div className={styles.heading}><h2>{copy("Overview", "项目概览", "概要")}</h2>{!archived && <div className={styles.actions}><button className="om-button" disabled={busy || loading} onClick={edit}><Pencil size={15} aria-hidden />{copy("Edit", "编辑", "編集")}</button><button className="om-button" disabled={busy || loading} onClick={() => void draft()}><Sparkles size={15} aria-hidden />{copy(`Write overview with ${assistant.name}`, `请 ${assistant.name} 撰写概览`, `${assistant.name} に概要を作成してもらう`)}</button></div>}</div>
    <p className={styles.description}>{project.summary || copy("Describe this project's purpose and scope, or ask Mina to draft an introduction.", "介绍项目的目的和范围，或请 Mina 起草介绍。", "目的や範囲を記入するか、Mina に紹介文の下書きを依頼できます。")}</p>
    {loading && !handoff ? <div className={styles.statusSkeleton} aria-hidden="true"><div><span /><span /><span /></div><div><span /><span /></div></div> : <div className={styles.statusColumns}><div><div className={styles.statusHeading}><h3>{copy("Current status", "当前状态", "現在の状況")}</h3>{handoff && <span className={styles.badge} data-state={handoff.state}>{t("handoffState." + handoff.state)}</span>}</div><p>{handoff?.status || copy("No status recorded yet.", "尚未记录状态。", "状況はまだ記録されていません。")}</p></div><div><h3>{copy("Next step", "下一步", "次のステップ")}</h3><p>{handoff?.nextStep || copy("No next step recorded.", "尚未记录下一步。", "次のステップはまだ記録されていません。")}</p></div></div>}
    <div className={styles.footer}><small>{copy("Updated", "更新于", "更新日")} {formatDate(project.updatedAt, locale)}</small>{current?.sourceId ? <button className="om-button om-button-ghost" onClick={() => onViewSource(current.sourceId)}>{copy("View source", "查看来源", "出典を見る")}</button> : history.handoff?.sourceIds.map((id, i) => <ProjectEmailButton key={id} id={id} label={t("source", { count: i + 1 })} />)}{project.overview?.manualStatus && <small>{copy("Status edited by you", "状态由你编辑", "あなたが編集した状況")}</small>}</div>
    {newestReply && !archived && <div className={styles.recentReplies}>
      <div role="status">
        <strong>{t("newReplies", { count: newReplies.length })}</strong>
        {repliesHaveFiles && <p>{t("reviewReplyFiles")}</p>}
        {history.updating && <p>{copy("Adding these replies to the project and updating its status…", "正在将这些回复加入项目并更新状态…", "これらの返信をプロジェクトに追加し、状況を更新しています…")}</p>}
      </div>
      <div className={styles.actions}>
        <button className="om-button" onClick={() => onViewNewReplies([...newReplyIds], newestReply.id)}>{t("viewNewReplies")}</button>
        <button className="om-button" disabled={busy || loading || history.updating} onClick={() => void draft(true)}><Sparkles size={15} aria-hidden />{t("draftStatusFromReplies")}</button>
      </div>
    </div>}
    {project.overview?.needsRefresh && <div className={styles.notice} role="status">{copy("Project activity changed. The overview is being reassessed.", "项目进展已变更，正在重新评估概览。", "進展の変更を受け、概要を再確認しています。")}{!archived && <button className="om-button" disabled={busy} onClick={() => void refresh()}>{copy("Refresh status", "刷新状态", "状況を更新")}</button>}</div>}
    {project.overview?.suggestedContext && !archived && <div className={styles.notice}><p>{copy("New activity suggests a status update. Your text has been preserved.", "新进展可能需要更新状态，你编写的文字已保留。", "新しい進展に基づく状況の更新案があります。あなたの文章は保持されています。")}</p><button className="om-button" disabled={busy} onClick={() => { edit(); setDraftContext(project.overview!.suggestedContext!); }}>{copy("Review suggestion", "检查建议", "更新案を確認")}</button></div>}
    {busy && <p role="status">{copy("Working…", "处理中…", "処理中…")}</p>}
    {error && <p role="alert">{copy("Could not finish. Your saved overview is preserved. Refresh the project and try again.", "未能完成操作，已保存的概览保持不变。请刷新项目后重试。", "完了できませんでした。保存済みの概要は保持されています。更新して再試行してください。")}</p>}
    <div className={styles.editorShell}>
      <ConfirmDialog open={editing} title={generated ? copy("Review suggested overview", "检查概览建议", "概要の提案を確認") : copy("Edit overview", "编辑项目概览", "概要を編集")} onClose={closeEditor} actions={<><button className="om-button" disabled={busy} onClick={closeEditor}>{copy("Cancel", "取消", "キャンセル")}</button><button className="om-button om-button-primary" disabled={busy} onClick={() => void submit()}>{busy ? copy("Saving…", "保存中…", "保存中…") : copy("Save overview", "保存概览", "概要を保存")}</button></>}>
        <div ref={editor} className={`${styles.form} ${styles.overviewForm}`}>
          <p className={styles.editorIntro}>{generated ? copy("Based on linked emails and project updates. Review the text before saving.", "根据关联邮件和项目更新撰写，请检查后保存。", "関連メールとプロジェクトの報告に基づく提案です。内容を確認してから保存してください。") : copy("Explain what this project is about and where it stands.", "介绍项目的目的，并记录当前进展。", "プロジェクトの目的と現在の進展をまとめます。")}</p>
          <fieldset className={styles.editorSection}>
            <legend>{copy("Project purpose", "项目目的", "プロジェクトの目的")}</legend>
            <label>{copy("About this project", "关于此项目", "このプロジェクトについて")}<textarea value={description} maxLength={4000} rows={3} onChange={e => setDescription(e.target.value)} /></label>
            <p className={styles.fieldHint}>{copy("Purpose, scope, and intended outcome. This stays stable as work progresses.", "说明目的、范围及预期成果，避免混入临时进展。", "目的・範囲・目指す成果を記入します。日々の進展とは分けて保ちます。")}</p>
          </fieldset>
          <fieldset className={styles.editorSection}>
            <legend>{copy("Progress and next step", "项目进展与下一步", "進展と次のステップ")}</legend>
            <div className={styles.progressFields}>
              <label>{copy("Progress state", "进展状态", "進展の状態")}<select value={draftContext.state} onChange={e => { setDraftContext({ ...draftContext, state: e.target.value as ProjectContext["state"] }); setManual(true); }}>{["your_turn", "waiting", "needs_review", "no_open_step"].map(state => <option key={state} value={state}>{t("handoffState." + state)}</option>)}</select></label>
              <label>{copy("Current status", "当前进展", "現在の状況")}<textarea value={draftContext.status} maxLength={400} rows={3} onChange={e => { setDraftContext({ ...draftContext, status: e.target.value }); setManual(true); }} /></label>
            </div>
            <label>{copy("Next step", "下一步", "次のステップ")}<textarea value={draftContext.nextStep ?? ""} rows={2} maxLength={300} placeholder={copy("What happens next, or who are you waiting for?", "下一步要做什么，或正在等待谁？", "次にすること、または誰の対応を待っていますか？")} onChange={e => { setDraftContext({ ...draftContext, nextStep: e.target.value || null }); setManual(true); }} /></label>
          </fieldset>
          <label className={`${styles.checkLabel} ${styles.autoUpdate}`}><input type="checkbox" aria-label={copy("Automatic status updates", "自动更新状态", "状況を自動更新")} checked={!manual} onChange={e => setManual(!e.target.checked)} /><span><strong>{copy(`Let ${assistant.name} update progress`, `允许 ${assistant.name} 更新进展`, `${assistant.name} が進展を更新する`)}</strong><small>{manual ? copy("Your status and next step stay as written. Suggested changes appear for review.", "保留你编写的状态和下一步，更新建议由你检查。", "記入した状況と次のステップを保持し、更新案を確認できます。") : copy("Status and next step can update after meaningful project changes. Your project purpose stays unchanged.", "重要进展发生后可更新状态及下一步，项目目的保持不变。", "重要な進展に合わせて状況と次のステップを更新します。プロジェクトの目的は保持されます。")}</small></span></label>
          {error && <p className={styles.editorError} role="alert">{copy("Could not save. Your edits are still here; review the latest project before trying again.", "保存失败，编辑内容仍在。请检查项目的最新状态后重试。", "保存できませんでした。編集内容は保持されています。最新の状況を確認してから再試行してください。")}</p>}
        </div>
      </ConfirmDialog>
    </div>
  </section>;
}
export function ProjectObjectives({ project, archived: projectArchived, onUpdated, onViewTimeline }: { project: WorkspacePlan; archived: boolean; onUpdated: () => void; onViewTimeline: () => void }) {
  const { workspaceOps } = useProductTransport();
  const copy = useProjectCopy(), locale = useLocale();
  const [archived, setArchived] = useState(false), [editing, setEditing] = useState<WorkspaceProjectMilestone | "new" | null>(null), [deleting, setDeleting] = useState<WorkspaceProjectMilestone | null>(null);
  const [title, setTitle] = useState(""), [details, setDetails] = useState(""), [due, setDue] = useState("");
  const [busy, setBusy] = useState(false), [error, setError] = useState(false);
  const lock = useRef(false), [expected, setExpected] = useState(project.updatedAt);
  const currentItems = sortedObjectives(project.milestones ?? []);
  const items = archived ? sortedObjectives(project.milestones ?? [], true) : currentItems;
  const archivedCount = sortedObjectives(project.milestones ?? [], true).length;
  const addObjective = <button type="button" className="om-button om-button-primary" disabled={busy} onClick={() => edit("new")}><Plus size={16} aria-hidden />{copy("Add objective", "添加目标", "目標を追加")}</button>;
  function edit(item: WorkspaceProjectMilestone | "new") {
    setEditing(item); setTitle(item === "new" ? "" : item.title); setDetails(item === "new" ? "" : item.details ?? ""); setDue(item === "new" ? "" : item.dueAt?.slice(0, 10) ?? ""); setExpected(project.updatedAt); setError(false);
  }
  async function change(action: string, item?: WorkspaceProjectMilestone, fields: Record<string, unknown> = {}) {
    if (lock.current) return; lock.current = true; setBusy(true); setError(false);
    try { await save(workspaceOps, { ...project, updatedAt: action === "edit" || action === "create" ? expected : project.updatedAt }, { action, id: item?.id, expectedObjectiveUpdatedAt: item?.updatedAt, ...fields }, locale); setEditing(null); setDeleting(null); onUpdated(); }
    catch { setError(true); } finally { lock.current = false; setBusy(false); }
  }
  const doneIndex = items.findIndex(item => item.status === "done");
  return <section data-guide-panel="objectives" className={styles.objectiveSection} aria-label={copy("Objectives", "目标", "目標")}>
    <div className={styles.objectiveToolbar}>
      <div className={styles.switch} role="group" aria-label={copy("Objective list", "目标列表", "目標一覧")}>
        <button type="button" className={styles.filterButton} aria-pressed={!archived} onClick={() => setArchived(false)}>{copy("Current", "当前", "現在")}{currentItems.length > 0 && <span>{currentItems.length}</span>}</button>
        <button type="button" className={styles.filterButton} aria-pressed={archived} onClick={() => setArchived(true)}>{copy("Archived", "已归档", "アーカイブ")}{archivedCount > 0 && <span>{archivedCount}</span>}</button>
      </div>
      {!projectArchived && (items.length > 0 || archived) && addObjective}
    </div>
    {items.length > 0 && <p className={styles.helper}>{copy("Main outcomes for this project", "项目的主要目标", "このプロジェクトの主な目標")}</p>}
    {busy && <p role="status">{copy("Working…", "处理中…", "処理中…")}</p>}
    {error && <p role="alert">{copy("Could not save. Refresh the project and try again; your input is preserved.", "无法保存，请刷新项目后重试；输入内容已保留。", "保存できませんでした。入力は保持されています。更新して再試行してください。")}</p>}
    {!items.length && <div className={styles.objectiveEmpty}>
      <span className={styles.emptyIcon} aria-hidden>{archived ? <Archive size={25} /> : <Target size={25} />}</span>
      <h3>{archived ? copy("No archived objectives", "暂无归档目标", "アーカイブした目標はありません") : copy("Give this project a clear direction", "为项目确定清晰的方向", "プロジェクトの方向性を明確に")}</h3>
      <p>{archived ? copy("Objectives you archive will appear here. You can restore them at any time.", "归档的目标会显示在这里，可随时恢复。", "アーカイブした目標がここに表示されます。いつでも復元できます。") : copy("Add the outcomes you want to achieve. Deadlines are optional.", "添加希望实现的成果，截止日期可选。", "達成したい成果を追加しましょう。期限は任意です。")}</p>
      {!archived && !projectArchived && addObjective}
    </div>}
    <ul className={styles.objectives}>{items.map((item, i) => <li key={item.id}>{!archived && i === doneIndex && <h3 className={styles.completedHeading}>{copy("Completed", "已完成", "完了")} · {items.length - doneIndex}</h3>}<div className={styles.objective} data-done={item.status === "done"}>
      <input type="checkbox" aria-label={copy(`Mark ${item.title} ${item.status === "done" ? "unfinished" : "done"}`, `将「${item.title}」标为${item.status === "done" ? "未完成" : "已完成"}`, `「${item.title}」を${item.status === "done" ? "未完了" : "完了"}にする`)} checked={item.status === "done"} disabled={busy || archived || projectArchived} onChange={() => void change(item.status === "done" ? "reopen" : "done", item)} />
      <div className={styles.objectiveText}>
        <strong>{item.title}</strong>
        {item.details && <p>{item.details}</p>}
        {item.status === "done" && <small className={styles.completionDate}><Check size={14} aria-hidden />{copy("Completed", "已完成", "完了")}{item.completedAt ? " " + formatDate(item.completedAt, locale) : ""}</small>}
      </div>
      <div className={styles.objectiveAside}>
        {item.status === "done" ? <button type="button" className={styles.activityLink} onClick={onViewTimeline}>{copy("View activity", "查看进展", "履歴を見る")}<ArrowUpRight size={14} aria-hidden /></button> : item.dueAt ? <span className={styles.deadline} aria-label={copy("Due", "截止", "期限") + " " + formatDate(item.dueAt.slice(0, 10), locale)}><CalendarDays size={16} aria-hidden /><time dateTime={item.dueAt.slice(0, 10)}>{formatDate(item.dueAt.slice(0, 10), locale)}</time></span> : null}
      </div>
      {!projectArchived && <details className={styles.menu}><summary aria-label={copy(`Actions for ${item.title}`, `「${item.title}」的操作`, `「${item.title}」の操作`)}><Ellipsis size={20} aria-hidden /></summary><div>{!archived && <button className="om-button" disabled={busy} onClick={() => edit(item)}><Pencil size={15} aria-hidden />{copy("Edit", "编辑", "編集")}</button>}<button className="om-button" disabled={busy} onClick={() => void change(archived ? "restore" : "archive", item)}>{archived ? <RotateCcw size={15} aria-hidden /> : <Archive size={15} aria-hidden />}{archived ? copy("Restore", "恢复", "復元") : copy("Archive", "归档", "アーカイブ")}</button><button className="om-button" disabled={busy} onClick={() => setDeleting(item)}><Trash2 size={15} aria-hidden />{copy("Delete", "删除", "削除")}</button></div></details>}
    </div></li>)}</ul>
    <ConfirmDialog open={editing !== null} title={editing === "new" ? copy("Add objective", "添加目标", "目標を追加") : copy("Edit objective", "编辑目标", "目標を編集")} onClose={() => { if (!busy) setEditing(null); }} actions={<><button className="om-button" disabled={busy} onClick={() => setEditing(null)}>{copy("Cancel", "取消", "キャンセル")}</button><button className="om-button om-button-primary" disabled={busy || !title.trim()} onClick={() => void change(editing === "new" ? "create" : "edit", editing && editing !== "new" ? editing : undefined, { title, details, dueAt: due ? due + "T00:00:00Z" : null })}>{copy("Save objective", "保存目标", "目標を保存")}</button></>}><div className={styles.form}><label>{copy("Objective", "目标", "目標")}<input value={title} maxLength={160} onChange={e => setTitle(e.target.value)} /></label><label>{copy("Details (optional)", "说明（可选）", "詳細（任意）")}<textarea value={details} rows={3} maxLength={2000} onChange={e => setDetails(e.target.value)} /></label><label>{copy("Deadline (optional)", "截止日期（可选）", "期限（任意）")}<input type="date" value={due} onChange={e => setDue(e.target.value)} /></label></div></ConfirmDialog>
    <ConfirmDialog open={!!deleting} title={copy("Delete objective?", "删除此目标？", "目標を削除しますか？")} onClose={() => { if (!busy) setDeleting(null); }} actions={<><button className="om-button" disabled={busy} onClick={() => setDeleting(null)}>{copy("Cancel", "取消", "キャンセル")}</button><button className="om-button om-button-primary" disabled={busy} onClick={() => deleting && void change("delete", deleting)}>{copy("Delete objective", "删除目标", "目標を削除")}</button></>}><p>{deleting?.title}</p><p>{copy("This removes the objective. Its past timeline activity will remain.", "此目标将被删除，过去的时间线记录会保留。", "目標を削除します。過去の履歴は保持されます。")}</p></ConfirmDialog>
  </section>;
}
