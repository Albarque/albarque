"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { memoryTimingFor } from "@/lib/memory-retention";
import { memoryRecallDate } from "@/lib/manual-memory-recall-ranking";
import { MemoryTopicActions } from "./MemoryTopicActions";
import { startBackoffPolling } from "@/lib/visible-polling";
import { notifyContextualReviewChanged, contextualReviewChangedEvent } from "@/lib/contextual-review-events";
import { useCallback, useEffect, useState, useRef, type FormEvent, type ReactNode } from "react";
import { usePathname, useSearchParams as useNextSearchParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { MemoryMarkdown } from "./MemoryMarkdown";
import { ArrowUp, Check, Clock, History, MoreHorizontal, RotateCcw } from "lucide-react";
import { EmptyState } from "@/components/primitives/EmptyState";
import { MemoryContactLink, MemoryContactLinksProvider } from "./MemoryContactLink";
import { MemoryNotebook, NotebookHistory } from "./MemoryNotebook";
import type { NotebookState } from "@/lib/memory-notebook";
import { MemoryConflictAnswer } from "./MemoryConflictAnswer";
import { MemoryReviewContext } from "./MemoryReviewContext";
import type { CanonicalMemoryEntry, CanonicalMemoryEvent, MemoryAutoMode } from "@/lib/types";
import { navigateClient, useClientSearchParams } from "@/lib/client-navigation";
import { ApiError } from "@/lib/api/client";
import { loadClientResource, readClientResource } from "@/lib/client-resource-cache";
type MemoryDashboard = {
  memoryAutoMode: MemoryAutoMode;
  notebook?: NotebookState;
  topics?: CanonicalMemoryEntry[];
  sections?: Array<{
    section: string;
    label: string;
    entries: CanonicalMemoryEntry[];
  }>;
  suggestions: CanonicalMemoryEntry[];
  events: CanonicalMemoryEvent[];
};
type MemoryView = "document" | "review" | "history";
type UndoChange = { id: string; title: string; undo: Record<string, unknown> };
type ComposerFeedback = { message: string; tone: "success" | "error" };
const memoryViewIds: MemoryView[] = ["document", "review", "history"];
const memoryModeIds: MemoryAutoMode[] = ["safe", "suggest_only", "off"];
function parseMemoryView(value: string | null): MemoryView {
  return value === "review" || value === "history" ? value : "document";
}
export function UnifiedMemoryPanel({ userId = "memory-panel", headerActions }: { userId?: string; headerActions?: ReactNode }) {
  const { workspaceOps } = useProductTransport();
  const { memory } = useProductTransport();
  const t = useTranslations("route.memory");
  const tModes = useTranslations("route.memory.modes");
  const tEmpty = useTranslations("route.memory.emptyStates");
  const tDoc = useTranslations("route.memory.document");
  const tReview = useTranslations("route.memory.review");
  const tHistory = useTranslations("route.memory.history");
  const tDocErrors = useTranslations("route.memory.documentErrors");
  const tDocFeedback = useTranslations("route.memory.documentFeedback");
  const locale = useLocale();
  const pathname = usePathname();
  const searchParams = useClientSearchParams(useNextSearchParams());
  const activeView = parseMemoryView(searchParams.get("memoryView"));
  const memoryCacheKey = "memory-dashboard";
  const cachedDashboard = readClientResource<MemoryDashboard>(userId, memoryCacheKey);
  const [dashboard, setDashboard] = useState<MemoryDashboard | null>(() => cachedDashboard ?? null);
  const [instruction, setInstruction] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [composerFeedback, setComposerFeedback] =
    useState<ComposerFeedback | null>(null);
  const [undoChanges, setUndoChanges] = useState<UndoChange[]>([]);
  const [highlightedEntryIds, setHighlightedEntryIds] = useState<string[]>([]);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const lastMemoryLink = useRef("");

  const load = useCallback(async (force = false) => {
    if (!readClientResource<MemoryDashboard>(userId, memoryCacheKey)) setBusy(true);
    try {
      const nextDashboard = await loadClientResource(userId, memoryCacheKey, async () => {
        return memory.dashboard<MemoryDashboard>(tDocErrors("loadMemory"));
      }, { force });
      setDashboard(nextDashboard);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, [userId, tDocErrors, memory]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(()=>{
    const id=searchParams.get("memoryEntry");if(!id||!dashboard)return;
    const pending=dashboard.suggestions.some(e=>e.id===id);const desired=pending?"review":"document";
    if(activeView!==desired){const params=new URLSearchParams(searchParams.toString());if(pending)params.set("memoryView","review");else params.delete("memoryView");navigateClient(`${pathname}?${params}`,{replace:true});return;}
    if(lastMemoryLink.current===id+":"+desired)return;lastMemoryLink.current=id+":"+desired;
    document.getElementById(`memory-entry-${id}`)?.scrollIntoView?.({block:"center"});
  },[searchParams,dashboard,activeView,pathname]);

  useEffect(() => {
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ source?: string; destination?: string }>).detail;
      if (detail?.source === "memory-panel" || (detail?.destination && detail.destination !== "knowledge")) return;
      void load(true);
    };
    window.addEventListener(contextualReviewChangedEvent, changed);
    return () => window.removeEventListener(contextualReviewChangedEvent, changed);
  }, [load]);

  useEffect(() => {
    if (!dashboard?.notebook?.processing || !["pending","running"].includes(dashboard.notebook.processing.status)) return;
    return startBackoffPolling(15000, () => { if (document.visibilityState === "visible") void load(true); });
  },[dashboard?.notebook?.processing?.status,load]);

  function showView(view: MemoryView) {
    setOptionsOpen(false);
    const params = new URLSearchParams(searchParams.toString());
    params.set("view", "memory");
    if (view === "document") params.delete("memoryView");
    else params.set("memoryView", view);
    navigateClient(`${pathname}?${params.toString()}`, { replace: true });
  }

  async function saveMode(mode: MemoryAutoMode) {
    setBusy(true);
    try {
      await workspaceOps.workspace.patch(
        { settings: { memoryAutoMode: mode } },
        tDocErrors("updateAutoMemory"),
      );
      await load(true);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  }

  async function compose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!instruction.trim()) return;
    setBusy(true);
    setStatus("");
    setComposerFeedback(null);
    try {
      const payload = await memory.compose<UndoChange>(instruction, tDocErrors("updateMemory"));
      setInstruction("");
      setUndoChanges(payload.changes ?? []);
      setHighlightedEntryIds((payload.changes ?? []).map((change) => change.id));
      setComposerFeedback({
        message:
          payload.message ||
          (payload.changes?.length
            ? tDocFeedback("memoryUpdated")
            : tDocFeedback("needMoreDetail")),
        tone: "success",
      });
      await load(true);
    } catch (error) {
      setComposerFeedback({
        message: error instanceof Error ? error.message : String(error),
        tone: "error",
      });
      setBusy(false);
    }
  }

  async function patchEntry(id: string, patch: Record<string, unknown>) {
    await memory.patchEntry(id, patch, tDocErrors("updateMemory"));
  }

  async function resolveSuggestion(
    id: string,
    patch: Record<string, unknown>,
    successMessage: string,
  ) {
    setBusy(true);
    setStatus("");
    try {
      await patchEntry(id, patch);
      await load(true);
      notifyContextualReviewChanged({ source: "memory-panel", destination: "knowledge" });
      setStatus(successMessage);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (error instanceof ApiError && error.status === 409) await load(true);
      setStatus(message);
      throw error;
    } finally {
      setBusy(false);
    }
  }

  async function undo() {
    if (!undoChanges.length) return;
    setBusy(true);
    try {
      await Promise.all(
        undoChanges.map((change) => patchEntry(change.id, change.undo)),
      );
      setUndoChanges([]);
      setHighlightedEntryIds([]);
      setComposerFeedback({ message: tDocFeedback("memoryUndone"), tone: "success" });
      await load(true);
    } catch (error) {
      setComposerFeedback({
        message: error instanceof Error ? error.message : String(error),
        tone: "error",
      });
      setBusy(false);
    }
  }

  async function restoreHistory(event: CanonicalMemoryEvent) {
    if (!event.entryId || !event.before) return;
    setBusy(true);
    try {
      const before = event.before as {
        bodyMd?: unknown;
        topicTitle?: unknown;
        section?: unknown;
        status?: unknown;
      };
      await patchEntry(event.entryId, {
        ...(typeof before.bodyMd === "string" ? { bodyMd: before.bodyMd } : {}),
        ...(typeof before.topicTitle === "string"
          ? { topicTitle: before.topicTitle }
          : {}),
        ...(typeof before.section === "string"
          ? { section: before.section }
          : {}),
        ...(typeof before.status === "string" ? { status: before.status } : {}),
      });
      setStatus(tDocFeedback("earlierMemoryRestored"));
      await load(true);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
      setBusy(false);
    }
  }

  if (!dashboard) {
    return (
      <MemoryFrame>
        <MemoryHeader
          title={t("title")}
          description={t("description")}
        >{headerActions}</MemoryHeader>
        <div className="om-memory-body om-memory-loading">
          <EmptyState
            icon={<Clock size={22} />}
            title={busy ? t("loading") : t("unavailable")}
            description={status || t("loadingSaved")}
          />
        </div>
      </MemoryFrame>
    );
  }

  const topics = dashboard.topics ?? [];
  const today = memoryRecallDate();
  const due = topics.filter(entry => {
    const reviewOn = memoryTimingFor(entry).reviewOn;
    return reviewOn && reviewOn <= today;
  });
  const counts = {
    document: topics.length,
    review: dashboard.suggestions.length + due.length,
    history: dashboard.events.length,
  };
  const changedTopicId = highlightedEntryIds.find((entryId) =>
    (dashboard.sections ?? []).some((section) =>
      section.entries.some((entry) => entry.id === entryId),
    ),
  );

  function viewChangedTopic() {
    if (!changedTopicId) return;
    const topic = document.getElementById(`memory-topic-${changedTopicId}`);
    if (!topic) return;
    topic.focus({ preventScroll: true });
    topic.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  const viewLabels: Record<MemoryView, string> = {
    document: t("notebook.tabLabel"),
    review: tReview("tabLabel"),
    history: tHistory("tabLabel"),
  };
  const viewDescriptions: Record<MemoryView, string> = {
    document: t("description"),
    review: tReview("description"),
    history: tHistory("description"),
  };

  return (
    <MemoryFrame>
      <MemoryHeader
        title={activeView === "document" ? t("title") : (viewLabels[activeView] ?? t("title"))}
        description={viewDescriptions[activeView]}
      >
        {headerActions}
        <div className="om-memory-options">
          <button
            type="button"
            className="om-memory-icon-button"
            aria-label={t("optionsAria")}
            aria-expanded={optionsOpen}
            onClick={() => setOptionsOpen((value) => !value)}
          >
            <MoreHorizontal size={19} />
          </button>
          {optionsOpen ? (
            <div className="om-memory-options-menu">
              <fieldset className="om-memory-mode">
                <legend>{t("autoMemoryLegend")}</legend>
                <div className="om-memory-mode-options">
                  {memoryModeIds.map((modeId) => (
                    <button
                      key={modeId}
                      type="button"
                      aria-pressed={dashboard.memoryAutoMode === modeId}
                      disabled={busy}
                      onClick={() => void saveMode(modeId)}
                      className={
                        dashboard.memoryAutoMode === modeId
                          ? "om-memory-mode-option om-memory-mode-option-active"
                          : "om-memory-mode-option"
                      }
                    >
                      <span className="om-memory-mode-check" aria-hidden>
                        {dashboard.memoryAutoMode === modeId ? (
                          <Check size={14} />
                        ) : null}
                      </span>
                      <span>
                        <strong>{tModes(`${modeId}.title`)}</strong>
                        <small>{tModes(`${modeId}.description`)}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </fieldset>
            </div>
          ) : null}
        </div>
      </MemoryHeader>

      <nav
        className="om-memory-view-tabs"
        aria-label={t("viewsAria")}
        role="tablist"
      >
        {memoryViewIds.map((view) => (
          <button
            key={view}
            id={`memory-view-tab-${view}`}
            type="button"
            role="tab"
            aria-selected={activeView === view}
            aria-controls={`memory-view-${view}`}
            className={
              activeView === view
                ? "om-memory-view-tab om-memory-view-tab-active"
                : "om-memory-view-tab"
            }
            onClick={() => showView(view)}
          >
            <span>{viewLabels[view]}</span>
            <span className="om-memory-view-tab-count">{counts[view]}</span>
          </button>
        ))}
      </nav>

      {status ? (
        <div className="om-memory-status" role="status">
          {status}
        </div>
      ) : null}
      <div
        id={`memory-view-${activeView}`}
        className="om-memory-body"
        role="tabpanel"
        aria-labelledby={`memory-view-tab-${activeView}`}
      >
        {activeView === "document" ? (
          <MemoryNotebook
            userId={userId}
            entries={dashboard.topics ?? (dashboard.sections ?? []).flatMap(section => section.entries)}
            notebook={dashboard.notebook}
            onReload={() => load(true)}
            automaticEntryIds={dashboard.events.filter(event => event.eventType === "auto_applied" && topics.some(topic => topic.id === event.entryId && topic.revision === event.after?.revision)).map(event => event.entryId!)}
            busy={busy}
            onPatch={resolveSuggestion}
            highlightedEntryIds={highlightedEntryIds}
          />
        ) : null}
        {activeView === "review" && <>
          {due.map(entry => <article id={`memory-due-${entry.id}`} className="om-memory-review-card" key={entry.id}>
            <h3>{entry.topicTitle || tReview("defaultTitle")}</h3>
            <p>{entry.bodyMd}</p>
            <MemoryTopicActions entry={entry} automatic={false} busy={busy} onPatch={resolveSuggestion} />
          </article>)}
          {(!due.length || dashboard.suggestions.length > 0) && <ReviewQueue
            entries={dashboard.suggestions}
            busy={busy}
            onResolve={resolveSuggestion}
            onReload={() => load(true)}
          />}
        </>}
        {activeView === "history" ? (
          <>
          <NotebookHistory notebook={dashboard.notebook} onReload={() => load(true)} />
          <HistoryList
            busy={busy}
            events={dashboard.events}
            onRestore={restoreHistory}
          />
          </>
        ) : null}
      </div>
      {activeView === "document" ? (
        <form
          className="om-memory-composer"
          aria-label={t("composerAria")}
          onSubmit={compose}
        >
          <textarea
            className="om-memory-composer-input"
            aria-label={t("composerAria")}
            rows={2}
            value={instruction}
            onChange={(event) => setInstruction(event.target.value)}
            placeholder={t("composerPlaceholder")}
          />
          <div className="om-memory-composer-footer">
            <span>
              {t("composerHint")}
            </span>
            <button
              type="submit"
              className="om-memory-submit"
              aria-label={t("composerAria")}
              disabled={busy || !instruction.trim()}
            >
              <ArrowUp size={18} />
            </button>
          </div>
          {composerFeedback ? (
            <div
              className={
                composerFeedback.tone === "error"
                  ? "om-memory-composer-feedback om-memory-composer-feedback-error"
                  : "om-memory-composer-feedback"
              }
              role={composerFeedback.tone === "error" ? "alert" : "status"}
            >
              <span>{composerFeedback.message}</span>
              {changedTopicId || undoChanges.length ? (
                <div className="om-memory-composer-feedback-actions">
                  {changedTopicId ? (
                    <button type="button" onClick={viewChangedTopic}>
                      {t("viewChange")}
                    </button>
                  ) : null}
                  {undoChanges.length ? (
                    <button type="button" onClick={() => void undo()} disabled={busy}>
                      {t("undo")}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </form>
      ) : null}
    </MemoryFrame>
  );
}
function ReviewQueue({
  entries,
  busy,
  onResolve,
  onReload,
}: {
  onReload: () => Promise<void>;
  entries: CanonicalMemoryEntry[];
  busy: boolean;
  onResolve: (
    id: string,
    patch: Record<string, unknown>,
    successMessage: string,
  ) => Promise<void>;
}) {
  const tReview = useTranslations("route.memory.review");
  const tEmpty = useTranslations("route.memory.emptyStates");
  const tMessages = useTranslations("route.memory.reviewMessages");
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [feedback, setFeedback] = useState<Record<string, string>>({});

  function beginRevision(entry: CanonicalMemoryEntry) {
    setEditingEntryId(entry.id);
    setDraft(entry.bodyMd);
    setFeedback((current) => ({ ...current, [entry.id]: "" }));
  }

  function cancelRevision(entryId: string) {
    setEditingEntryId(null);
    setDraft("");
    setFeedback((current) => ({ ...current, [entryId]: "" }));
  }

  async function resolve(
    entry: CanonicalMemoryEntry,
    patch: Record<string, unknown>,
    successMessage: string,
  ) {
    setFeedback((current) => ({ ...current, [entry.id]: "" }));
    try {
      await onResolve(entry.id, { ...patch, expectedRevision: entry.revision ?? 1 }, successMessage);
      if (editingEntryId === entry.id) {
        setEditingEntryId(null);
        setDraft("");
      }
    } catch (error) {
      setFeedback((current) => ({
        ...current,
        [entry.id]: error instanceof Error ? error.message : String(error),
      }));
    }
  }

  if (!entries.length)
    return (
      <EmptyState
        icon={<Check size={22} />}
        title={tEmpty("noReviewTitle")}
        description={tEmpty("noReviewDescription")}
      />
    );
  return (
    <MemoryContactLinksProvider entryIds={entries.map(e=>e.id)}><div className="om-memory-review-list">
      {entries.map((entry) => {
        const isEditing = editingEntryId === entry.id;
        const entryFeedback = feedback[entry.id];
        const timed = entry.reconciliation?.retention?.kind === "temporary" &&
          !entry.reconciliation.kind && !entry.reconciliation.targets.length;
        return (
          <article id={`memory-entry-${entry.id}`} key={entry.id} className="om-memory-review-card">
            <div className="om-object-row-kicker">{tReview("rememberThis")}</div>
            <h3>{entry.topicTitle || tReview("defaultTitle")}</h3>
            <MemoryReviewContext entry={entry} />
            <MemoryContactLink entryId={entry.id} />
            {entry.reconciliation?.kind === "conflict" ? (
              <MemoryConflictAnswer entry={entry} busy={busy} onSaved={onReload} onDiscard={() => void resolve(entry, { status: "deleted" }, tMessages("discarded"))} />
            ) : isEditing ? (
              <div className="om-memory-review-editor">
                <label htmlFor={`memory-revision-${entry.id}`}>
                  {tReview("reviseLabel")}
                </label>
                <textarea
                  id={`memory-revision-${entry.id}`}
                  className="om-textarea om-memory-review-editor-input"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  disabled={busy}
                />
                <div className="om-row-actions">
                  <button
                    className="om-button om-button-primary"
                    type="button"
                    disabled={busy || !draft.trim()}
                    onClick={() =>
                      void resolve(
                        entry,
                        { bodyMd: draft, status: "active" },
                        tMessages("revisedSaved"),
                      )
                    }
                  >
                    {tReview("saveToMemory")}
                  </button>
                  <button
                    className="om-button om-button-secondary"
                    type="button"
                    disabled={busy}
                    onClick={() => cancelRevision(entry.id)}
                  >
                    {tReview("cancel")}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="om-memory-markdown">
                  <MemoryMarkdown gfm>
                    {entry.bodyMd}
                  </MemoryMarkdown>
                </div>
                {timed && <MemoryTopicActions entry={entry} automatic={false} busy={busy} onPatch={onResolve} />}
                <div className="om-row-actions">
                  <button
                    className="om-button om-button-primary"
                    type="button"
                    disabled={busy || entry.reconciliation?.retention?.reviewTiming}
                    onClick={() =>
                      void resolve(
                        entry,
                        { status: "active" },
                        tMessages("savedToMemory"),
                      )
                    }
                  >
                    {tReview("remember")}
                  </button>
                  {!timed && <button
                    className="om-button om-button-secondary"
                    type="button"
                    disabled={busy}
                    onClick={() => beginRevision(entry)}
                  >
                    {tReview("revise")}
                  </button>}
                  <button
                    className="om-button om-button-secondary"
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void resolve(
                        entry,
                        { status: "deleted" },
                        tMessages("discarded"),
                      )
                    }
                  >
                    {tReview("dontSave")}
                  </button>
                </div>
              </>
            )}
            {entryFeedback ? (
              <p className="om-memory-review-feedback" role="alert">
                {entryFeedback}
              </p>
            ) : null}
          </article>
        );
      })}
    </div></MemoryContactLinksProvider>
  );
}
function HistoryList({
  busy,
  events,
  onRestore,
}: {
  busy: boolean;
  events: CanonicalMemoryEvent[];
  onRestore: (event: CanonicalMemoryEvent) => Promise<void>;
}) {
  const tHistory = useTranslations("route.memory.history");
  const tFields = useTranslations("route.memory.historyFields");
  const tReconciliation = useTranslations("route.memory.reconciliation");
  const tEmpty = useTranslations("route.memory.emptyStates");
  const locale = useLocale();
  if (!events.length)
    return (
      <EmptyState
        icon={<History size={22} />}
        title={tEmpty("noHistoryTitle")}
        description={tEmpty("noHistoryDescription")}
      />
    );
  return (
    <div className="om-memory-history-list">
      {events.map((event) => {
        const changes = historyChanges(event);
        const snapshots = reconciliationHistorySnapshots(event);
        return (
          <article key={event.id} className="om-memory-history-row">
            <RotateCcw size={16} aria-hidden />
            <div className="om-memory-history-content">
              <strong>{historySummary(event, changes, tHistory)}</strong>
              <p>{formatShortDate(event.createdAt, locale)}</p>
              {snapshots.length ? <details className="om-memory-history-details">
                <summary>{tReconciliation("originalReviews")}</summary>
                {snapshots.map((snapshot, index) => <div key={index}>
                  <strong>{snapshot.title}</strong>
                  <MemoryMarkdown gfm>{snapshot.bodyMd}</MemoryMarkdown>
                  {snapshot.sourceLabel ? <p>{snapshot.sourceLabel}</p> : null}
                </div>)}
              </details> : null}
              {changes.length ? (
                <details className="om-memory-history-details">
                  <summary>{tHistory("viewDetails")}</summary>
                  <dl>
                    {changes.map((change) => (
                      <div key={change.key}>
                        <dt>{tFields(change.key)}</dt>
                        <dd>
                          <span>{tHistory("before")}</span>
                          <div>
                            {formatHistoryValue(change.key, change.before)}
                          </div>
                        </dd>
                        <dd>
                          <span>{tHistory("after")}</span>
                          <div>
                            {formatHistoryValue(change.key, change.after)}
                          </div>
                        </dd>
                      </div>
                    ))}
                  </dl>
                </details>
              ) : null}
            </div>
            {event.source !== "memory_notebook" && event.entryId && event.before && changes.length ? (
              <button
                type="button"
                className="om-button om-button-secondary"
                disabled={busy}
                onClick={() => void onRestore(event)}
              >
                {tHistory("restore")}
              </button>
            ) : null}
          </article>
        );
      })}
    </div>
  );
}
function reconciliationHistorySnapshots(event: CanonicalMemoryEvent) {
  const before = event.before;
  const rows: unknown[] = before ? [
    ...(Array.isArray(before.entries) ? before.entries : []),
    ...(Array.isArray(before.targets) ? before.targets : []),
    ...(before.suggestion ? [before.suggestion] : []),
  ] : [];
  return rows.flatMap((value) => {
    if (!value || typeof value !== "object") return [];
    const row = value as Record<string, unknown>;
    if (typeof row.body_md !== "string") return [];
    return [{ title: typeof row.topic_title === "string" ? row.topic_title : "",
      bodyMd: row.body_md, sourceLabel: typeof row.source_label === "string" ? row.source_label : "" }];
  });
}
function MemoryHeader({
  children,
  description,
  title,
}: {
  children?: ReactNode;
  description: string;
  title: string;
}) {
  return (
    <header className="om-memory-header">
      <div className="om-memory-header-copy">
        <h2 id="om-memory-title">{title}</h2>
        <p>{description}</p>
      </div>
      <div className="om-memory-header-actions">{children}</div>
    </header>
  );
}
function MemoryFrame({ children }: { children: ReactNode }) {
  return (
    <section
      className="om-memory-shell"
      aria-label="Memory"
      aria-labelledby="om-memory-title"
    >
      {children}
    </section>
  );
}
function formatShortDate(value: string, locale: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(date);
}
type HistoryChange = {
  key: "topicTitle" | "bodyMd" | "section" | "status";
  label: string;
  before: unknown;
  after: unknown;
};
const historyFieldKeys = ["topicTitle", "bodyMd", "section", "status"] as const;
type HistoryFieldKey = (typeof historyFieldKeys)[number];
function historyChanges(event: CanonicalMemoryEvent): HistoryChange[] {
  const before = event.before;
  const after = event.after;
  if (!before || !after) return [];
  return historyFieldKeys
    .filter(
      (key) =>
        Object.hasOwn(before, key) &&
        Object.hasOwn(after, key) &&
        before[key] !== after[key],
    )
    .map((key) => ({
      key,
      label: key,
      before: before[key],
      after: after[key],
    }));
}
function historySummary(
  event: CanonicalMemoryEvent,
  changes: HistoryChange[],
  t: ReturnType<typeof useTranslations<"route.memory.history">>,
): string {
  const title = event.after?.topicTitle ?? event.before?.topicTitle ?? t("fallbackTitle");
  const entryTitle = typeof title === "string" ? title : t("fallbackTitle");
  if (event.eventType === "suggested") return t("summarySuggested", { title: entryTitle });
  if (event.eventType === "active" || event.eventType === "auto_applied") return t("summaryAdded", { title: entryTitle });
  if (event.eventType === "deleted") return t("summaryRemoved", { title: entryTitle });
  if (event.eventType === "archived") return t("summaryArchived", { title: entryTitle });
  if (event.eventType === "updated")
    return changes.length
      ? t("summaryUpdatedFields", { title: entryTitle, fields: changes.map((change) => change.key).join(", ") })
      : t("summaryUpdated", { title: entryTitle });
  if (changes.length)
    return t("summaryChanged", { title: entryTitle, fields: changes.map((change) => change.key).join(", ") });
  return t("summaryChangedGeneric");
}
function formatHistoryValue(key: HistoryFieldKey, value: unknown) {
  if (value === undefined || value === null || value === "") return "—";
  if (typeof value !== "string") return String(value);
  return key === "section" || key === "status"
    ? value.replaceAll("_", " ")
    : value;
}
