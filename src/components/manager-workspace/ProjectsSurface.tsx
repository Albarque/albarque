"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { WorkspacePageHeader } from "./page-header";
import { useProductTransport } from "@/lib/product-transport/context";
import { ProjectChat } from "./ProjectChat";
import { useInboxRealtime } from "./inbox/use-inbox-realtime";
import { startBackoffPolling } from "@/lib/visible-polling";
import { ProjectOverview, ProjectObjectives } from "./ProjectWorkspaceControls";
import { newestProjectFiles, uniqueProjectFiles, type ProjectActivity } from "@/lib/project-workspace";
import type { ProjectChatState } from "@/lib/project-chat";
import { localizedCopy, resolveLocale } from "@/lib/preferences";
import { Archive, Ellipsis, RotateCcw, Trash2, ArrowDownLeft, ArrowLeft, ArrowUpRight, ChevronRight, Diamond, FileText, FolderOpen, Mail, MailPlus, Plus, Search } from "lucide-react";
import { AlbatrossIcon } from "@/components/primitives/AlbatrossIcon";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { navigateClient, useClientSearchParams } from "@/lib/client-navigation";
import { PROJECT_EMAIL_LIMIT, type ProjectCorrespondence, type ProjectEmail, type ProjectEmailMatch } from "@/lib/project-correspondence";
import { ConfirmDialog } from "@/components/primitives/ConfirmDialog";
import { WorkspaceTabs } from "@/components/primitives/WorkspaceTabs";
import type { WorkspacePlan } from "@/lib/types";
import { ProjectEmailButton, ProjectExampleEmailsButton, type ExampleEmail } from "./ProjectEmailPreview";
import { ProjectAttachmentLink } from "./ProjectAttachmentLink";
import { matchesProjectThread } from "./project-thread-match";
import styles from "./projects.module.css";
type ProjectListItem = Pick<WorkspacePlan, "id" | "title" | "summary" | "status" | "updatedAt">;
type ProjectDetailData = { project: WorkspacePlan; activity?: ProjectActivity[] };
type ProjectHistoryData = { correspondence: ProjectCorrespondence | null };
type ProjectSnapshot = { projectData?: ProjectDetailData; correspondenceData?: ProjectHistoryData };
type MatchPage = { matches: ProjectEmailMatch[]; more: boolean; guide: string | null; terms: string[] };
type ProjectRevision = { id: string; title: string; description: string; updatedAt: string; linkedEmails: ProjectEmail[] };
type MatchSearch ={ query: string; seeds: string[]; since: string; terms?: string[] };
function openProject(id: string, archived = false) {
  navigateClient("/projects?project=" + encodeURIComponent(id) + (archived ? "&view=archived" : ""));
}
export function ProjectsSurface({ active, owner }: { active: boolean; owner?: string }) {
  const { projectsApi } = useProductTransport();
  const params = useClientSearchParams(useSearchParams());
  const seed = params.get("email");
  const creating = params.has("new") || Boolean(seed);
  const selected = params.get("project");
  const archived = params.get("view") === "archived";
  const t = useTranslations("projects");
  const common = useTranslations("common");
  const [detailCache] = useState(() => new Map<string, ProjectSnapshot>());
  const listSnapshot = useRef<{ loadedAt: number; revision: number } | undefined>(undefined);
  const [projects, setProjects] = useState<ProjectListItem[] | null>(null);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [menu, setMenu] = useState<{ id: string; trigger: HTMLButtonElement } | null>(null);
  const menuPanel = useRef<HTMLDivElement>(null);
  const [confirmDelete, setConfirmDelete] = useState<ProjectListItem | null>(null);
  const [busy, setBusy] = useState(false);
  const mutation = useRef(false);
  const viewButton = useRef<HTMLButtonElement>(null);
  const [actionError, setActionError] = useState(false);
  const [feedback, setFeedback] = useState<{
    message: "archivedNotice" | "restoredNotice" | "deletedNotice";
    undo?: { project: ProjectListItem; status: WorkspacePlan["status"] };
  } | null>(null);
  const closeDelete = useCallback(() => {
    if (mutation.current) return;
    setConfirmDelete(null);
    setActionError(false);
  }, []);

  useEffect(() => {
    // A detail/edit visit may change the list; ordinary tab switches can reuse it.
    if (creating || selected) { listSnapshot.current = undefined; return; }
    if (!active) return;
    if (listSnapshot.current?.revision === revision && Date.now() - listSnapshot.current.loadedAt < 30_000) return;
    const controller = new AbortController();
    setError(false);
    void projectsApi.list<{ projects: ProjectListItem[] }>(controller.signal)
      .then(data => {
        if (!controller.signal.aborted) {
          listSnapshot.current = { loadedAt: Date.now(), revision };
          setProjects(data.projects);
        }
      })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [active, creating, selected, revision, projectsApi]);

  if (useInputsChanged(active, archived, creating, selected)) { setMenu(null); }

  useLayoutEffect(() => {
    const panel = menuPanel.current;
    if (!menu || !panel) return;

    const gap = 4;
    const margin = 8;
    const anchor = menu.trigger.getBoundingClientRect();
    const { width, height } = panel.getBoundingClientRect();
    const below = anchor.bottom + gap;
    const above = anchor.top - height - gap;
    const bottomLimit = window.innerHeight - height - margin;
    // When the menu does not fit below, open it on the side with more room so it covers the trigger as little as possible.
    const roomAbove = anchor.top - gap - margin;
    const roomBelow = window.innerHeight - margin - below;
    const top = below <= bottomLimit ? below : roomAbove >= roomBelow ? above : bottomLimit;
    panel.style.top = Math.max(margin, top) + "px";
    panel.style.left = Math.max(margin, Math.min(anchor.right - width, window.innerWidth - width - margin)) + "px";
    panel.querySelector("button")?.focus({ preventScroll: true });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const dismiss = () => setMenu(null);
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menu.trigger.contains(target) && !menuPanel.current?.contains(target)) dismiss();
    };
    const scroll = (event: Event) => {
      if (event.target !== menuPanel.current) dismiss();
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("scroll", scroll, true);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("scroll", scroll, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [menu]);

  async function changeProject(project: ProjectListItem, status: WorkspacePlan["status"] | "delete", undo = false) {
    if (mutation.current) return;
    mutation.current = true;
    setBusy(true);
    setActionError(false);
    setMenu(null);
    try {
      detailCache.delete(project.id);
      if (status === "delete") {
        await projectsApi.remove(project.id);
        setProjects(current => current?.filter(item => item.id !== project.id) ?? null);
        setConfirmDelete(null);
        setFeedback({ message: "deletedNotice" });
      } else {
        const saved = await projectsApi.setStatus<Pick<WorkspacePlan, "status" | "updatedAt">>(project.id, { status, expectedUpdatedAt: project.updatedAt });
        const updated = { ...project, ...saved };
        setProjects(current => current?.map(item => item.id === project.id ? { ...item, ...saved } : item) ?? null);
        setFeedback({
          message: status === "archived" ? "archivedNotice" : "restoredNotice",
          undo: undo ? undefined : { project: updated, status: project.status }
        });
      }
      viewButton.current?.focus();
    } catch {
      setActionError(true);
      if (status !== "delete") {
        setFeedback(null);
        setRevision(value => value + 1);
      }
    } finally {
      mutation.current = false;
      setBusy(false);
    }
  }

  const archiveCount = projects?.filter(project => project.status === "archived").length;
  const visible = projects?.filter(project => (project.status === "archived") === archived);
  const detail = Boolean(selected && !creating);
  return <div data-guide-panel="projects" className={detail ? `${styles.page} ${styles.detailPage}` : styles.listPage}>
    {!detail && <WorkspacePageHeader eyebrow={t("title")} title={t("subtitle")} actions={!creating && <>
        <button ref={viewButton} type="button" className="om-button" onClick={() => {
          setMenu(null);
          navigateClient(archived ? "/projects" : "/projects?view=archived");
        }}>
          {archived ? <ArrowLeft size={16} aria-hidden /> : <Archive size={16} aria-hidden />}
          {t(archived ? "lifecycle.active" : "lifecycle.archived")}
          {!archived && archiveCount !== undefined && <span className={styles.archiveCount}>{archiveCount}</span>}
        </button>
        <button type="button" className="om-button om-button-primary" onClick={() => navigateClient("/projects?new=1")}>
          <Plus size={16} aria-hidden />{t("new")}
        </button>
      </>} />}
    <div className={detail ? styles.detailBody : "om-main-scroll"}>
    {creating ? <ProjectSetup key={seed ?? "new"} seed={seed} /> : selected ?
      <ProjectDetail
        key={selected}
        id={selected}
        active={active}
        owner={owner}
        cache={detailCache}
        archived={archived}
        title={projects?.find(project => project.id === selected)?.title}
        initialProject={projects?.find(project => project.id === selected)}
      /> :
      <>
        {archived && <div className={styles.archiveHeading}>
          <h2>{t("lifecycle.archivedTitle")}</h2><p>{t("lifecycle.archivedBody")}</p>
        </div>}
        <section className={styles.list} aria-label={t(archived ? "lifecycle.archivedTitle" : "title")}>
          {error && <p role="alert">{t("loadError")} <button className="om-button" onClick={() => setRevision(value => value + 1)}>{t("retry")}</button></p>}
          {!projects && !error && <div className={styles.listLoading} role="status" aria-label={t("loading")}>
            <p className={styles.loadingLabel}><FolderOpen size={17} aria-hidden />{t("loading")}</p>
            <div aria-hidden="true">
              {[0, 1, 2, 3].map(row => <div key={row} className={styles.skeletonRow}>
                <span className={styles.skeletonIcon} />
                <span className={styles.skeletonCopy}><span /><span /></span>
                <span className={styles.skeletonBadge} />
              </div>)}
            </div>
          </div>}
          {visible?.length === 0 && <div className={styles.empty}>
            {archived ? <Archive size={30} aria-hidden /> : <FolderOpen size={30} aria-hidden />}
            <h2>{t(archived ? "lifecycle.emptyTitle" : "emptyTitle")}</h2>
            <p>{t(archived ? "lifecycle.emptyBody" : archiveCount ? "lifecycle.emptyActive" : "emptyBody")}</p>
            {!archived && <button className="om-button om-button-primary" onClick={() => navigateClient("/projects?new=1")}>{t("new")}</button>}
          </div>}
          {visible?.map(project => <div key={project.id} className={styles.projectItem}>
            <button className={styles.projectRow} onClick={() => openProject(project.id, archived)}>
              <FolderOpen size={19} aria-hidden /><span><strong>{project.title}</strong><small>{project.summary}</small></span>
              <span className={styles.badge}>{t("projectState." + project.status)}</span><ChevronRight size={16} aria-hidden />
            </button>
            <div className={styles.projectActions} onBlur={event => {
              if (!event.currentTarget.contains(event.relatedTarget) && !menuPanel.current?.contains(event.relatedTarget)) {
                setMenu(current => current?.id === project.id ? null : current);
              }
            }} onKeyDown={event => {
              if (event.key !== "Escape" || menu?.id !== project.id) return;
              event.stopPropagation();
              menu.trigger.focus({ preventScroll: true });
              setMenu(null);
            }}>
              <button type="button" className="om-icon-button" aria-label={t("lifecycle.actions", { title: project.title })}
                aria-expanded={menu?.id === project.id} disabled={busy} onClick={event =>
                  setMenu(menu?.id === project.id ? null : { id: project.id, trigger: event.currentTarget })
                }>
                <Ellipsis size={19} aria-hidden />
              </button>
              {active && menu?.id === project.id && createPortal(<div ref={menuPanel} className={styles.projectMenu}>
                <button type="button" onClick={() => void changeProject(project, archived ? "active" : "archived")}>
                  {archived ? <RotateCcw size={16} aria-hidden /> : <Archive size={16} aria-hidden />}
                  {t(archived ? "lifecycle.restore" : "lifecycle.archive")}
                </button>
                <button type="button" onClick={() => {
                  menu.trigger.focus({ preventScroll: true });
                  setMenu(null);
                  setActionError(false);
                  setConfirmDelete(project);
                }}><Trash2 size={16} aria-hidden />{t("lifecycle.deleteMenu")}</button>
              </div>, document.body)}
            </div>
          </div>)}
        </section>
        {actionError && !confirmDelete && <p role="alert" className={styles.error}>{t("lifecycle.updateError")}</p>}
        {feedback && <div className={styles.projectFeedback}>
          <span role="status">{t("lifecycle." + feedback.message)}</span>
          {feedback.undo && <button type="button" className="om-button" disabled={busy}
            onClick={() => feedback.undo && void changeProject(feedback.undo.project, feedback.undo.status, true)}>{t("lifecycle.undo")}</button>}
        </div>}
        <ConfirmDialog open={Boolean(confirmDelete)} title={t("lifecycle.deleteTitle")} onClose={closeDelete} actions={<>
          <button type="button" className="om-button" disabled={busy} onClick={closeDelete}>{common("cancel")}</button>
          <button type="button" className="om-button om-button-danger" disabled={busy}
            onClick={() => confirmDelete && void changeProject(confirmDelete, "delete")}>{t("lifecycle.deleteConfirm")}</button>
        </>}>
          {confirmDelete && <p>{t.rich("lifecycle.deleteBody", { title: confirmDelete.title, strong: chunks => <strong>{chunks}</strong> })}</p>}
          {actionError && <p role="alert" className={styles.error}>{t("lifecycle.deleteError")}</p>}
        </ConfirmDialog>
      </>}
    </div>
  </div>;
}
function ProjectSetup({ seed, existing, onSaved, onCancel }: { seed: string | null; existing?: ProjectRevision; onSaved?: () => void; onCancel?: () => void }) {
  const { projectsApi } = useProductTransport();
  const t = useTranslations("projects");
  const locale = resolveLocale("auto", useLocale());
  const [submissionId, setSubmissionId] = useState<string | null>(null);
  const [title, setTitle] = useState(existing?.title ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [since, setSince] = useState("");
  const [seeds, setSeeds] = useState<string[]>(seed ? [seed] : []);
  const [exampleDetails, setExampleDetails] = useState<Record<string, ExampleEmail>>({});
  const [seedQuery, setSeedQuery] = useState("");
  const [examples, setExamples] = useState<ProjectEmailMatch[] | null>(null);
  const [search, setSearch] = useState<MatchSearch | null>(null);
  const [guide, setGuide] = useState<string | null>(null);
  const [matches, setMatches] = useState<ProjectEmailMatch[]>([]);
  const [offset, setOffset] = useState(0);
  const [more, setMore] = useState(false);
  const [checked, setChecked] = useState<string[]>([]);
  const [busy, setBusy] = useState<"search" | "examples" | "save" | null>(null);
  const [error, setError] = useState("");
  const remaining = PROJECT_EMAIL_LIMIT - (existing?.linkedEmails.length ?? 0);
  const canSearch = Boolean(description.trim() || existing?.linkedEmails.length);
  const searchIsCurrent = search?.query === description.trim() && search.since === since && search.seeds.join() === seeds.join();

  async function searchMail(input: MatchSearch, pageOffset: number, kind: "search" | "examples") {
    setBusy(kind);
    setError("");
    try {
      const result = await projectsApi.matchEmails<MatchPage>({
        ...input, since: input.since ? new Date(input.since + "T00:00:00").toISOString() : null,
        offset: pageOffset, projectId: kind === "search" ? existing?.id : undefined, locale: kind === "search" ? locale : undefined
      });
      if (kind === "examples") { setExamples(result.matches); return; }
      const seen = new Set([...(existing?.linkedEmails.map(email => email.id) ?? []), ...(pageOffset === 0 ? [] : matches.map(match => match.id))]);
      const available = result.matches.filter(match => !seen.has(match.id));
      setMatches(pageOffset === 0 ? available : [...matches, ...available]);
      setMore(result.more);
      setSearch({ ...input, terms: result.terms });
      if (pageOffset === 0) setGuide(result.guide);
      setOffset(pageOffset);
      if (pageOffset === 0) setChecked(available.filter(match => match.example).slice(0, remaining).map(match => match.id));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("loadError"));
    } finally {
      setBusy(null);
    }
  }

  async function save(withoutMail = false) {
    if (busy || !title.trim()) return;
    if (withoutMail ? existing || !description.trim() : !searchIsCurrent || !checked.length) return;
    const id = existing?.id ?? submissionId ?? crypto.randomUUID();
    setSubmissionId(id);
    setBusy("save");
    setError("");
    try {
      if (existing) {
        await projectsApi.saveCorrespondence(id, { expectedUpdatedAt: existing.updatedAt, ids: checked, locale });
        onSaved?.();
      } else {
        const result = await projectsApi.create<{ id: string }>({
          id, title, description, locale, ...(withoutMail ? { manual: true, ids: [] } : { ids: checked })
        });
        openProject(result.id);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("saveError"));
    } finally {
      setBusy(null);
    }
  }

  return <section className={styles.sheet} aria-busy={Boolean(busy)}>
    <button className={styles.back} disabled={Boolean(busy)} onClick={() => onCancel ? onCancel() : navigateClient("/projects")}><ArrowLeft size={16} />{t(existing ? "backToProject" : "back")}</button>
    <div className={styles.manager}>
      <span className={styles.bot}><AlbatrossIcon size={21} /></span>
      <div><h2>{existing ? t("addTitle", { title: existing.title }) : t("setupTitle")}</h2><p>{t(existing ? "managerPrompt" : "setupPrompt")}</p></div>
    </div>
    <form className={styles.form} onSubmit={event => {
      event.preventDefault();
      if (busy || !canSearch) return;
      if ((event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "manual") void save(true);
      else void searchMail({ query: description.trim(), since, seeds }, 0, "search");
    }}>
      {!existing && <label>{t("projectName")}<input required maxLength={120} value={title} disabled={Boolean(busy)} onChange={event => setTitle(event.target.value)} placeholder={t("nameExample")} /></label>}
      <label>{t("description")}<textarea required={!existing?.linkedEmails.length} maxLength={1600} value={description} disabled={Boolean(busy)} onChange={event => setDescription(event.target.value)} placeholder={t("descriptionExample")} rows={3} /></label>
      <label className={styles.dateInput}>{t("since")}<input type="date" value={since} disabled={Boolean(busy)} onChange={event => setSince(event.target.value)} /></label>
      {Boolean(existing?.linkedEmails.length) && <p>{t("linkedMatchHelp")}</p>}
      <details className={styles.examples}>
        <summary>{t("examples", { count: seeds.length })}</summary>
        {seeds.length > 0 && <div className={styles.picker}>
          <ProjectExampleEmailsButton examples={seeds.map(id => exampleDetails[id] ?? existing?.linkedEmails.find(email => email.id === id) ?? { id })} />
          {seed && seeds.includes(seed) && <button type="button" className="om-button" disabled={Boolean(busy)}
            onClick={() => setSeeds(current => current.filter(id => id !== seed))}>{t("remove")}</button>}
        </div>}
        <div className={styles.picker}>
          <input aria-label={t("searchExamples")} placeholder={t("searchExamples")} value={seedQuery} disabled={Boolean(busy)}
            onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); if (!busy) void searchMail({ query: seedQuery, since: "", seeds: [] }, 0, "examples"); } }}
            onChange={event => setSeedQuery(event.target.value)} />
          <button type="button" className="om-button" disabled={Boolean(busy)} onClick={() => void searchMail({ query: seedQuery, since: "", seeds: [] }, 0, "examples")}>
            {seedQuery.trim() ? t("search") : t("recent")}
          </button>
        </div>
        {examples?.length === 0 && <p>{t("noMatches")}</p>}
        <div className={styles.exampleList}>
          {examples?.map(email => <label key={email.id} className={styles.checkRow}>
            <input type="checkbox" disabled={Boolean(busy) || (seeds.length >= 20 && !seeds.includes(email.id))} checked={seeds.includes(email.id)}
              onChange={event => {
                const checked = event.target.checked;
                if (checked) setExampleDetails(current => ({ ...current, [email.id]: email }));
                setSeeds(current => checked ? [...current, email.id] : current.filter(id => id !== email.id));
              }} />
            <span><strong>{email.subject || t("noSubject")}</strong><small>{email.sender}</small></span>
          </label>)}
        </div>
      </details>
      <div className={styles.setupActions}>
        {!existing && !seeds.length && !checked.length && <button type="submit" value="manual" className="om-button om-button-primary"
          disabled={Boolean(busy) || !canSearch || !title.trim()}>
          {busy === "save" ? t("saving") : t("createWithoutMail")}
        </button>}
        <button type="submit" className="om-button" disabled={Boolean(busy) || !canSearch || !title.trim()}>
          <Search size={16} />{busy === "search" ? t("searching") : t("findMatches")}
        </button>
      </div>
    </form>
    {search && <section className={styles.review} aria-label={t("reviewTitle")}>
      <h2>{t("reviewTitle")}</h2>
      {guide && <div className={styles.managerReply}><AlbatrossIcon size={17} aria-label="Alba" role="img" /> <p>{guide}</p></div>}
      <p>{t("reviewHelp")}</p>
      <p>{t("searchScope", { scope: search.since || t("allDates") })}</p>
      {!searchIsCurrent && <p role="status">{t("changedSearch")}</p>}
      {matches.length === 0 && <p>{more ? t("noStrongMatchesPage") : t("noMatches")}</p>}
      <div className={styles.matches}>
        {matches.map(email => {

          return <div key={email.id} className={styles.match}>
            <label className={styles.checkRow}>
              <input type="checkbox" checked={checked.includes(email.id)}
                disabled={Boolean(busy) || !searchIsCurrent || (checked.length >= remaining && !checked.includes(email.id))}
                onChange={event => setChecked(current => event.target.checked ? [...current, email.id] : current.filter(id => id !== email.id))} />
              <span><strong>{email.subject || t("noSubject")}</strong>
                <small>{email.direction === "outgoing" ? t("to", { recipients: email.recipients.join(", ") }) : email.sender} · {displayDate(email.receivedAt, locale)}</small>
                {email.example && <small>{t("reasonExample")}</small>}
                {email.relevanceEvidence && <small className={styles.matchEvidence}>{t("matchEvidence", { text: email.relevanceEvidence })}</small>}
              </span>
            </label>
            <ProjectEmailButton id={email.id} label={t("openEmail")} />
          </div>;
        })}
      </div>
      {more && <button className="om-button" disabled={Boolean(busy) || !searchIsCurrent}
        onClick={() => void searchMail(search, offset + 30, "search")}>{t("more")}</button>}
      <footer className={styles.reviewFooter}>
        <span aria-live="polite">{t("selected", { count: checked.length, max: remaining })}</span>
        <button className="om-button om-button-primary" disabled={Boolean(busy) || !searchIsCurrent || !checked.length || !title.trim()}
          onClick={() => void save()}>{busy === "save" ? t("saving") : t(existing ? "addSelected" : "create")}</button>
      </footer>
    </section>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </section>;
}
function displayDate(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { year: "numeric", month: "short", day: "numeric" }).format(new Date(value));
}
function displayTimelineTime(value: string, locale: string) {
  return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(new Date(value));
}
function ProjectDetail({ id, title, archived, active, owner, initialProject, cache }: { id: string; active: boolean; owner?: string; title?: string; archived: boolean; initialProject?: ProjectListItem; cache: Map<string, ProjectSnapshot> }) {
  const { projectsApi, projectChat } = useProductTransport();
  const t = useTranslations("projects");
  const locale = useLocale();
  const [view, setView] = useState<"timeline" | "files" | "objectives">("timeline");
  const [chat, setChat] = useState<ProjectChatState | null>(null);
  const [milestonesOnly, setMilestonesOnly] = useState(false);
  const [replyFilter, setReplyFilter] = useState<Set<string> | null>(null);
  const [adding, setAdding] = useState(false);
  const [projectLoaded, setProjectLoaded] = useState(() => Boolean(cache.get(id)?.projectData));
  const [historyError, setHistoryError] = useState(false);
  const [projectData, setProjectData] = useState<ProjectDetailData | null>(() => {
    if (cache.get(id)?.projectData) return cache.get(id)!.projectData!;
    if (initialProject && initialProject.id === id) {
      return {
        project: {
          id: initialProject.id,
          title: initialProject.title,
          summary: initialProject.summary,
          status: initialProject.status,
          updatedAt: initialProject.updatedAt,
          objectives: [],
          milestones: [],
          tasks: [],
          notes: []
        } as unknown as WorkspacePlan
      };
    }
    return null;
  });
  const [correspondenceData, setCorrespondenceData] = useState<ProjectHistoryData | null>(() => cache.get(id)?.correspondenceData ?? null);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [mailConnected, setMailConnected] = useState(false);
  const refreshHistory = useRef<(() => void) | null>(null);

  if (useInputsChanged(id, revision, cache, active, projectsApi, locale)) { if (active) { setError(false); setHistoryError(false); } }
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    // This cache belongs to the mounted workspace, never browser storage or another account.
    const remember = (snapshot: ProjectSnapshot) => {
      cache.set(id, { ...cache.get(id), ...snapshot });
      if (cache.size > 8) cache.delete(cache.keys().next().value!);
    };

    void projectsApi.read<{ project: WorkspacePlan; activity?: ProjectActivity[] }>(id, options.signal)
      .then(project => {
        if (!controller.signal.aborted) { setProjectData(project); setProjectLoaded(true); remember({ projectData: project }); }
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });

    let inFlight = false;
    let refreshPending = false;
    async function loadHistory(refresh = false) {
      if (controller.signal.aborted || (refresh && document.hidden)) return;
      if (inFlight) { refreshPending = true; return; }
      inFlight = true;
      try {
        const history = await projectsApi.correspondence<ProjectHistoryData>(id, options.signal, locale);
        if (controller.signal.aborted) return;
        setCorrespondenceData(history);
        setHistoryError(false);
        remember({ correspondenceData: history });
      } catch {
        if (!refresh && !controller.signal.aborted) setHistoryError(true);
      } finally {
        inFlight = false;
        if (refreshPending) { refreshPending = false; void loadHistory(true); }
      }
    }
    refreshHistory.current = () => void loadHistory(true);
    void loadHistory();

    return () => { controller.abort(); refreshHistory.current = null; };
  }, [id, revision, cache, active, projectsApi, locale]);

  const history = correspondenceData ? (correspondenceData.correspondence ?? { emails: [], files: [], milestones: [], handoff: null, unavailableCount: 0 }) : null;
  const effectiveHistory = history ?? { emails: [], files: [], milestones: [], handoff: null, unavailableCount: 0 };
  const linkedEmails = history?.emails.filter(email => !email.fromLinkedConversation) ?? [];
  const watchMail = active && !archived && !adding && linkedEmails.length > 0;
  useInboxRealtime(owner ?? "", watchMail && Boolean(owner), {
    scope: "projects",
    ignoreMessage: () => false,
    matchesMessage: message => linkedEmails.some(email => matchesProjectThread(email, message)),
    invalidate: () => {},
    refresh: () => refreshHistory.current?.(),
    connectionChanged: setMailConnected,
    refreshOnVisibility: false
  });
  useEffect(() => {
    if (!watchMail) return;
    const refresh = () => refreshHistory.current?.();
    const stop = startBackoffPolling(mailConnected ? 300_000 : 120_000, refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => { stop(); document.removeEventListener("visibilitychange", refresh); };
  }, [watchMail, mailConnected]);
  useEffect(() => {
    if (!active || !projectData?.project.overview?.needsRefresh) return;
    let attempts = 0;
    const timer = setInterval(() => { if (++attempts <= 20) setRevision(value => value + 1); else clearInterval(timer); }, 3000);
    return () => clearInterval(timer);
  }, [active, projectData?.project.overview?.needsRefresh]);
  // New linked replies are being summarized and added to the saved project, which the background drain does
  // within seconds. Reload the timeline every few seconds until done, then the project once for its status.
  const historyUpdating = Boolean(correspondenceData?.correspondence?.updating);
  const wasUpdating = useRef(false);
  useEffect(() => {
    if (!active) return;
    if (!historyUpdating) {
      if (wasUpdating.current) { wasUpdating.current = false; setRevision(value => value + 1); }
      return;
    }
    wasUpdating.current = true;
    let attempts = 0;
    const stop = startBackoffPolling(5_000, () => { if (++attempts <= 60) refreshHistory.current?.(); else stop(); });
    return stop;
  }, [active, historyUpdating]);
  const context = chat?.context;
  const chatEvents = (chat?.updates ?? []).filter(update => update.event && !update.undoneAt);
  const timelineEntries = [
    ...(history?.emails ?? []).map(email => ({ kind: "email" as const, email, date: email.receivedAt })),
    ...chatEvents.map(update => ({ kind: "chat" as const, update, date: update.event!.occurredAt })),
    ...(projectData?.activity ?? []).map(activity => ({ kind: "activity" as const, activity, date: activity.createdAt }))
  ].sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  const copy = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const timelineDays = new Map<string, Array<Array<(typeof timelineEntries)[number]>>>();
  const milestoneEmailIds = new Set(effectiveHistory.milestones.map(milestone => milestone.sourceId));
  function conversationKey(entry: (typeof timelineEntries)[number] | undefined) {
    if (entry?.kind !== "email" || milestoneEmailIds.has(entry.email.id) || !entry.email.accountKey || !entry.email.threadKey) return null;
    return JSON.stringify([entry.email.accountKey, entry.email.threadKey]);
  }
  for (const entry of timelineEntries) {
    if (replyFilter && (entry.kind !== "email" || !replyFilter.has(entry.email.id))) continue;
    if (milestonesOnly && (entry.kind === "email" ? !milestoneEmailIds.has(entry.email.id)
      : entry.kind === "chat" ? !entry.update.milestoneChanges : entry.activity.action === "overview")) continue;
    const day = displayDate(entry.date, locale);
    const groups = timelineDays.get(day) ?? [];
    const previous = groups.at(-1);
    const key = conversationKey(entry);
    if (previous && key && key === conversationKey(previous[0])) previous.push(entry);
    else groups.push([entry]);
    timelineDays.set(day, groups);
  }
  function viewSource(sourceId: string, onlyReplies: Set<string> | null = null) {
    setReplyFilter(onlyReplies);
    setMilestonesOnly(false);
    setView("timeline");
    requestAnimationFrame(() => {
      const row = document.getElementById("project-update-" + sourceId);
      const group = row?.closest("details");
      if (group) group.open = true;
      row?.focus({ preventScroll: true });
      row?.scrollIntoView?.({ block: "center" });
    });
  }
  function renderTimelineEntry(entry: (typeof timelineEntries)[number]) {
    if (entry.kind === "activity") {
      const activity = entry.activity;
      const labels: Record<string, string> = {
        create: copy("Objective added", "已添加目标", "目標を追加"), edit: copy("Objective updated", "已更新目标", "目標を更新"), done: copy("Objective completed", "已完成目标", "目標を完了"), reopen: copy("Objective reopened", "已重新开启目标", "目標を再開"), archive: copy("Objective archived", "已归档目标", "目標をアーカイブ"), restore: copy("Objective restored", "已恢复目标", "目標を復元"), delete: copy("Objective deleted", "已删除目标", "目標を削除"), overview: copy("Overview updated", "概览已更新", "概要を更新")
      };
      return <div tabIndex={-1} id={"project-update-" + activity.id} key={activity.id} className={styles.timelineDay}><time dateTime={entry.date}>{displayTimelineTime(entry.date, locale)}</time><div className={styles.timelineEntry}><span className={styles.timelineMarker} aria-hidden><Diamond size={16} /></span><strong>{labels[activity.action] ?? activity.action}</strong><p>{activity.title}</p>{activity.objectiveId && <button className="om-button" onClick={() => setView("objectives")}>{copy("View objectives", "查看目标", "目標を見る")}</button>}</div></div>;
    }
    if (entry.kind === "chat") {
      const update = entry.update;
      return <div tabIndex={-1} id={"project-update-" + update.id} key={update.id} className={styles.timelineDay}>
        <time dateTime={entry.date}>{displayTimelineTime(entry.date, locale)}</time><div className={styles.timelineEntry}>
          <span className={styles.timelineMarker} aria-hidden><Diamond size={16} /></span>
          <strong>{update.event!.title}</strong><p>{update.event!.summary}</p>
          <small>{copy("Your update", "你的更新", "あなたの報告")} · {copy("Reported", "报告于", "報告日")} {displayDate(update.createdAt, locale)}</small>
          <details><summary>{copy("Original message", "原始消息", "元のメッセージ")}</summary><p style={{ whiteSpace: "pre-wrap" }}>{update.message}</p></details>
        </div>
      </div>;
    }
    const email = entry.email;
    const milestones = effectiveHistory.milestones.filter(milestone => milestone.sourceId === email.id);
    const files = uniqueProjectFiles(effectiveHistory.files.filter(file => file.messageId === email.id));
    return <div tabIndex={-1} data-project-email={email.id} id={"project-update-" + email.id} key={email.id} className={styles.timelineDay}>
      <time dateTime={email.receivedAt}>{displayTimelineTime(email.receivedAt, locale)}</time>
      <div className={styles.timelineEntry}>
        <span className={styles.timelineMarker} aria-hidden>
          {milestones.length > 0 ? <Diamond size={16} /> : <span />}
        </span>
        {milestones.map((milestone, index) => <div className={styles.milestone} key={milestone.title + index}>
          <strong>{milestone.title}</strong>
          <p>{milestone.summary}</p>
        </div>)}
        {milestones.length === 0 && <strong>{email.summary || email.subject || t("noSubject")}</strong>}
        {email.fromLinkedConversation && <small className={styles.replyOrigin}>{email.aiPaused ? copy("From a linked conversation · AI is off for this account", "来自已关联的会话 · 此账户已关闭 AI", "関連付け済みのスレッドから · このアカウントの AI はオフです") : copy("From a linked conversation", "来自已关联的会话", "関連付け済みのスレッドから")}</small>}
        <div className={styles.timelineMeta}>
          {!milestonesOnly && <span>
            {email.direction === "outgoing" ? <ArrowUpRight size={16} aria-hidden /> : <ArrowDownLeft size={16} aria-hidden />}
            <span>{email.sender} · {email.subject || t("noSubject")}</span>
          </span>}
          <ProjectEmailButton id={email.id} label={t("openEmail")} />
        </div>
        {!milestonesOnly && files.length > 0 && <details className={styles.attachmentDisclosure}>
          <summary>{t("timelineAttachments", { count: files.length })}</summary>
          <ul className={styles.timelineFiles}>{files.map(file => <li key={file.id}><ProjectAttachmentLink file={file} /></li>)}</ul>
        </details>}
      </div>
    </div>;
  }
  const canAdd = !archived && projectData && (!history || (linkedEmails.length < PROJECT_EMAIL_LIMIT && history.unavailableCount === 0));
  if (adding && canAdd) return <ProjectSetup seed={null} existing={{
    id, title: projectData.project.title, description: projectData.project.summary, updatedAt: projectData.project.updatedAt,
    linkedEmails
  }} onCancel={() => setAdding(false)} onSaved={() => {
    setAdding(false);
    setRevision(value => value + 1);
  }} />;
  return <section className={`${styles.sheet} ${styles.detail}`}>
    <button type="button" className={styles.back} onClick={() => navigateClient(archived ? "/projects?view=archived" : "/projects")}>
      <ArrowLeft size={16} aria-hidden />{t(archived ? "lifecycle.archivedTitle" : "back")}
    </button>
    <header className={styles.detailHeader}>
      <div>
        <h1 className={styles.projectTitle}>{projectData?.project.title ?? title ?? t("title")}</h1>
        {!history && <div className={styles.historyCounts} aria-hidden="true"><span className={styles.loadingCount} /><span className={styles.loadingCount} /></div>}
        {history && <p className={styles.historyCounts}>
          <span><Mail size={17} aria-hidden />{t("emailCount", { count: history.emails.length })}</span>
          <span><FileText size={17} aria-hidden />{t("fileCount", { count: history.files.length })}</span>
        </p>}
      </div>
      <div className={styles.projectHeaderActions}>
        {canAdd && <button type="button" className="om-button" onClick={() => setAdding(true)}><MailPlus size={16} aria-hidden />{t("addEmail")}</button>}
        {projectData && !archived && projectChat && <ProjectChat key={id} projectChat={projectChat} project={{ ...projectData.project, id }} nextStep={context?.nextStep ?? history?.handoff?.nextStep ?? undefined} onViewUpdate={viewSource} onState={setChat} onUpdated={() => setRevision(value => value + 1)} />}
      </div>
    </header>
    {error && <p role="alert">{t("loadError")} <button className="om-button" onClick={() => setRevision(value => value + 1)}>{t("retry")}</button></p>}
    {historyError && <p role="alert">{t("loadError")} <button className="om-button" onClick={() => setRevision(value => value + 1)}>{t("retry")}</button></p>}
    {(!projectLoaded || !correspondenceData) && !error && <div role="status" aria-label={t("loading")}><span className={styles.loadingLabel}>{t("loading")}</span>{!projectData && <div className={styles.detailSkeleton} aria-hidden="true"><span /><span /><span /></div>}</div>}
    {projectData && <>
      <ProjectOverview project={{ ...projectData.project, id }} history={effectiveHistory} loading={!projectLoaded || !correspondenceData} context={context} archived={archived} onUpdated={() => setRevision(value => value + 1)} onViewSource={viewSource} onViewNewReplies={(ids, first) => viewSource(first, new Set(ids))} />
      {effectiveHistory.unavailableCount > 0 && <p role="status">{t("unavailableSources", { count: effectiveHistory.unavailableCount })}</p>}
      <div className={styles.viewBar}>
        <WorkspaceTabs label={t("views")} value={view} onChange={setView} items={[
          { value: "timeline", label: t("timeline") }, { value: "objectives", label: copy("Objectives", "目标", "目標") }, { value: "files", label: t("files"), count: correspondenceData ? uniqueProjectFiles(effectiveHistory.files).length : undefined }
        ]} />
        {view === "timeline" && replyFilter && <button type="button" className="om-button" onClick={() => setReplyFilter(null)}>{t("showFullTimeline")}</button>}
        {view === "timeline" && !replyFilter && <label><input type="checkbox" checked={milestonesOnly} onChange={event => setMilestonesOnly(event.target.checked)} /> {copy("Key updates only", "仅关键进展", "主な進展のみ")}</label>}
      </div>
      {view !== "objectives" && !correspondenceData && <div className={styles.detailSkeleton} aria-hidden="true"><span /><span /><span /></div>}
      {view === "timeline" && <ol data-guide-panel="timeline" className={styles.timeline}>
        {correspondenceData && milestonesOnly && effectiveHistory.milestones.length === 0 && !chatEvents.some(update => update.milestoneChanges > 0) && !projectData.activity?.some(item => item.action !== "overview") && <li>{copy("No key updates recorded yet.", "尚未记录关键进展。", "主な進展はまだ记录されていません。")}</li>}
        {[...timelineDays].map(([day, groups]) => <li className={styles.timelineGroup} key={day}>
          <h3>{day}</h3>
          <ol className={styles.timelineRows}>
            {groups.map(group => {
              const first = group[0];
              return <li className={styles.timelineConversation} key={first.kind === "email" ? first.email.id : first.kind === "chat" ? first.update.id : first.activity.id}>
                {renderTimelineEntry(first)}
                {group.length > 1 && <details className={styles.earlierReplies}>
                  <summary>{t("earlierThreadMessages", { count: group.length - 1 })}</summary>
                  {group.slice(1).map(renderTimelineEntry)}
                </details>}
              </li>;
            })}
          </ol>
        </li>)}
      </ol>}

      {view === "objectives" && !projectLoaded && <div className={styles.detailSkeleton} aria-hidden="true"><span /><span /></div>}
      {view === "objectives" && projectLoaded && <ProjectObjectives project={{ ...projectData.project, id }} archived={archived} onUpdated={() => setRevision(value => value + 1)} onViewTimeline={() => { setReplyFilter(null); setView("timeline"); }} />}
      {view === "files" && <><p className={styles.fileSortLabel}>{copy("Newest first", "最新在前", "新しい順")} ↓</p><ul className={styles.fileList}>
        {correspondenceData && uniqueProjectFiles(effectiveHistory.files).length === 0 && <li>{t("noFiles")}</li>}
        {newestProjectFiles(effectiveHistory).map(file => {
          const email = effectiveHistory.emails.find(item => item.id === file.messageId);
          return <li key={file.id}>
            <div className={styles.fileDetails}>
              <strong>{file.filename}</strong>
              {email && <small>{displayDate(email.receivedAt, locale)} · {email.subject}</small>}
            </div>
            <div className={styles.fileActions}>
              <ProjectEmailButton id={file.messageId} label={t("openEmail")} />
              <ProjectAttachmentLink file={file} label={t("saveAs")} />
            </div>
          </li>;
        })}
      </ul></>}
    </>}
  </section>;
}
