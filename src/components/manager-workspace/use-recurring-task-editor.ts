import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "@/lib/api/client";
import type { ProductTransport } from "@/lib/product-transport/types";
import type { RecurringTask, RecurringTaskDefinition } from "@/lib/recurring-tasks";
import { startBackoffPolling } from "@/lib/visible-polling";
const allDays = [0, 1, 2, 3, 4, 5, 6];
const pollIntervalMs = 5_000;
function blankDefinition(): RecurringTaskDefinition {
  return { title: "", query: "", source: "web", timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, localTime: "09:00", weekdays: allDays };
}
type TaskAction = "create" | "edit" | "run" | "pause" | "resume" | "delete";
type PanelError = "refresh" | "change" | "run" | "stale";
type TaskEditorTransport = Pick<NonNullable<ProductTransport["recurringTasks"]>, "list" | "change">;
export function useRecurringTaskEditor(api: TaskEditorTransport | undefined) {
  const [tasks, setTasks] = useState<RecurringTask[]>();
  const [form, setForm] = useState<RecurringTaskDefinition>();
  const [runImmediately, setRunImmediately] = useState(false);
  const [editing, setEditing] = useState<RecurringTask>();
  const [selected, setSelected] = useState<string>();
  const [loaded, setLoaded] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<PanelError>();
  const [now, setNow] = useState(Date.now);
  const writing = useRef(false);
  const [referenceUploadBusy, setReferenceUploadBusy] = useState(false);
  const read = useRef<AbortController | null>(null);

  const refresh = useCallback((reportError = false) => {
    if (!api || writing.current || read.current) return;
    const controller = new AbortController();
    read.current = controller;
    return api.list(controller.signal).then(result => {
      if (controller.signal.aborted) return;
      setLoaded(true);
      setTasks(result.enabled ? result.tasks : undefined);
      setNow(Date.now());
      setError(current => reportError || current === "refresh" ? undefined : current);
    }).catch(() => {
      if (reportError && !controller.signal.aborted) setError("refresh");
    }).finally(() => {
      if (read.current === controller) read.current = null;
    });
  }, [api]);

  useEffect(() => {
    void refresh(true);
    return () => {
      read.current?.abort();
      read.current = null;
    };
  }, [refresh]);

  const checking = tasks?.some(task => task.requested_at || task.latest_run?.outcome === "running");
  useEffect(() => {
    if (!checking) return;
    const poll = () => { if (!document.hidden) void refresh(); };
    const stopPolling = startBackoffPolling(pollIntervalMs, poll);
    document.addEventListener("visibilitychange", poll);
    return () => {
      stopPolling();
      document.removeEventListener("visibilitychange", poll);
    };
  }, [checking, refresh]);

  const nextCooldown = tasks?.reduce((next, task) => {
    const available = Date.parse(task.next_manual_run_at ?? "");
    return available > now ? Math.min(next, available) : next;
  }, Infinity);
  useEffect(() => {
    if (nextCooldown === undefined || !Number.isFinite(nextCooldown)) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, nextCooldown - Date.now()) + 25);
    return () => window.clearTimeout(timer);
  }, [nextCooldown]);

  async function change(action: TaskAction, task?: RecurringTask) {
    if (!api || writing.current || referenceUploadBusy) return;
    writing.current = true;
    read.current?.abort();
    read.current = null;
    setPending(true);
    setError(undefined);
    let needsRefresh = false;
    try {
      const result = await api.change({
        ...(action === "create" || action === "edit" ? form : undefined), action,
        ...(task ? { id: task.id, revision: task.revision } : {}),
        ...(action === "create" ? { runImmediately } : {}),
      });
      if (action === "create") {
        const created = result.tasks.find(item => !tasks?.some(previous => previous.id === item.id));
        if (created) setSelected(created.id);
      }
      setTasks(result.tasks);
      setNow(Date.now());
      if (action === "create" || action === "edit" || (task && task.id === editing?.id)) {
        setForm(undefined);
        setEditing(undefined);
      }
    } catch (cause) {
      const conflict = cause instanceof ApiError && cause.status === 409 ? cause.message : null;
      needsRefresh = conflict === "stale" || conflict === "run_unavailable";
      setError(conflict === "stale" ? "stale" : conflict === "run_unavailable" ? "run" : "change");
    } finally {
      writing.current = false;
      setPending(false);
    }
    if (needsRefresh) void refresh();
  }

  function startEdit(task: RecurringTask) {
    setEditing(task);
    setForm({ interestAlert: task.interest_alert, title: task.title, query: task.query, source: task.source ?? "web", referenceFileIds: task.reference_file_ids, timeZone: task.time_zone, localTime: task.local_time.slice(0, 5), weekdays: task.weekdays });
  }

  function submit() {
    if (!form?.weekdays.length || staleEditor || referenceUploadBusy) return;
    return change(editing ? "edit" : "create", editing);
  }

  const current = tasks?.find(task => task.id === selected) ?? tasks?.[0];
  const latestEditing = editing && tasks?.find(task => task.id === editing.id);
  const staleEditor = Boolean(editing && (!latestEditing || latestEditing.revision !== editing.revision || error === "stale"));
  function closeEditor() {
    setForm(undefined);
    setEditing(undefined);
  }

  function startCreate() {
    setRunImmediately(false);
    setForm(blankDefinition());
  }

  function selectTask(taskId: string) {
    setSelected(taskId);
    closeEditor();
  }

  function discardAndOpenLatest() {
    if (!staleEditor || !latestEditing || latestEditing.revision === editing?.revision) return;
    startEdit(latestEditing);
    setError(undefined);
  }

  const queued = Boolean(current?.requested_at);
  const running = current?.latest_run?.outcome === "running";
  const coolingDown = Boolean(current && !current.paused && !queued && !running &&
    Date.parse(current.next_manual_run_at ?? "") > now);

  return {
    tasks, current, form, editing, loaded, pending, error, runImmediately,
    referenceUploadBusy, setReferenceUploadBusy, staleEditor, canOpenLatest: Boolean(staleEditor && latestEditing && latestEditing.revision !== editing?.revision),
    queued, running, coolingDown,
    refresh: () => refresh(true), change, submit, startEdit, startCreate, selectTask,
    discardAndOpenLatest, setForm, setRunImmediately,
    cancel: () => { closeEditor(); setError(undefined); },
  };
}
