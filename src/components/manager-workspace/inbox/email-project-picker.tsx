"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { ChevronDown, Folder, FolderPlus, Search, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useOptionalToast } from "@/components/primitives/Toast";
import { navigateClient } from "@/lib/client-navigation";
import { resolveLocale } from "@/lib/preferences";
import type { EmailProjectOption } from "@/lib/project-correspondence";
import styles from "./email-project-picker.module.css";
type Edit = { from: EmailProjectOption | null; to: EmailProjectOption | null };
type Position = Pick<CSSProperties, "width" | "left" | "top" | "bottom" | "maxHeight">;
function revision(project: EmailProjectOption | null) {
  return project && { id: project.id, updatedAt: project.updatedAt };
}
function menuPosition(button: HTMLButtonElement): Position {
  const rect = button.getBoundingClientRect();
  const gutter = 12;
  const gap = 6;
  const viewport = window.visualViewport;
  const top = viewport?.offsetTop ?? 0;
  const left = viewport?.offsetLeft ?? 0;
  const bottom = top + (viewport?.height ?? window.innerHeight);
  const viewportWidth = viewport?.width ?? window.innerWidth;
  const width = Math.max(0, Math.min(320, viewportWidth - gutter * 2));
  const below = bottom - rect.bottom - gap - gutter;
  const above = rect.top - top - gap - gutter;
  const opensUp = below < 240 && above > below;
  return {
    width,
    left: Math.min(Math.max(left + gutter, rect.left), left + viewportWidth - width - gutter),
    maxHeight: Math.max(0, Math.min(352, opensUp ? above : below)),
    ...(opensUp ? { bottom: window.innerHeight - rect.top + gap } : { top: rect.bottom + gap })
  };
}
export function EmailProjectPicker({ messageId }: { messageId: string }) {
  const { emailTools } = useProductTransport();
  const t = useTranslations("projects");
  const locale = resolveLocale("auto", useLocale());
  const { toast, dismiss } = useOptionalToast();
  const panelId = useId();
  const titleId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const pending = useRef(false);
  const toastId = useRef("");
  const [projects, setProjects] = useState<EmailProjectOption[] | null>(null);
  const [position, setPosition] = useState<Position | null>(null);
  const [changing, setChanging] = useState<EmailProjectOption | null>(null);
  const [query, setQuery] = useState("");
  const [loadError, setLoadError] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const open = position !== null;
  const linked = projects?.filter(project => project.linked) ?? [];
  const picker = !linked.length || changing !== null;
  const term = query.trim().toLocaleLowerCase(locale);
  const choices = projects?.filter(project => project.canAdd && !project.linked &&
    project.title.toLocaleLowerCase(locale).includes(term)) ?? [];

  useEffect(() => {
    const controller = new AbortController();
    void emailTools.projectLinks.read(messageId, controller.signal)
      .then(items => { if (!controller.signal.aborted) { setProjects(items as EmailProjectOption[]); setLoadError(false); } })
      .catch(() => { if (!controller.signal.aborted) setLoadError(true); });
    return () => controller.abort();
  }, [messageId, attempt, emailTools]);

  const close = useCallback((restoreFocus: boolean) => {
    setPosition(null);
    setChanging(null);
    setQuery("");
    if (restoreFocus) trigger.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const reposition = () => { if (trigger.current) setPosition(menuPosition(trigger.current)); };
    const onOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!panel.current?.contains(target) && !trigger.current?.contains(target)) close(false);
    };
    document.addEventListener("pointerdown", onOutside);
    const viewport = window.visualViewport;
    viewport?.addEventListener("resize", reposition);
    viewport?.addEventListener("scroll", reposition);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      document.removeEventListener("pointerdown", onOutside);
      viewport?.removeEventListener("resize", reposition);
      viewport?.removeEventListener("scroll", reposition);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [open, close]);

  useEffect(() => {
    if (open) (search.current ?? panel.current)?.focus();
  }, [open, picker]);

  async function save(edit: Edit, undo = false) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setSaveError(false);
    dismiss(toastId.current);
    try {
      const items = await emailTools.projectLinks.change(messageId, { from: revision(edit.from), to: revision(edit.to), locale }) as EmailProjectOption[];
      setProjects(items as EmailProjectOption[]);
      close(true);
      const undoFrom = items.find(project => project.id === edit.to?.id) ?? null;
      const undoTo = items.find(project => project.id === edit.from?.id) ?? null;
      const canUndo = (!edit.to || undoFrom?.linked) && (!edit.from || undoTo?.canAdd);
      toastId.current = toast({
        tone: "success",
        body: undo ? t("emailProjectUndone") : edit.to
          ? t(edit.from ? "emailProjectMoved" : "emailProjectAdded", { project: edit.to.title })
          : t("emailProjectRemoved", { project: edit.from?.title ?? "" }),
        durationMs: 7000,
        actions: !undo && canUndo ? [{ label: t("lifecycle.undo"), onClick: () => save({ from: undoFrom, to: undoTo }, true) }] : []
      });
    } catch {
      setSaveError(true);
      setAttempt(value => value + 1);
      if (undo || !panel.current) toast({ tone: "error", body: t("emailProjectSaveError") });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function handleKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.stopPropagation();
      close(true);
      return;
    }
    if (!picker || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
    const options = Array.from(panel.current?.querySelectorAll<HTMLButtonElement>("[data-project-option]:enabled") ?? []);
    if (!options.length) return;
    event.preventDefault();
    const index = options.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === "ArrowDown" ? options[index + 1] : options[index < 0 ? options.length - 1 : index - 1];
    (next ?? search.current)?.focus();
  }

  return <div className={styles.control}>
    <button ref={trigger} className={styles.trigger} data-linked={linked.length > 0}
      type="button" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? panelId : undefined}
      title={linked.length === 1 ? linked[0].title : undefined}
      onClick={() => {
        if (open) close(true);
        else if (trigger.current) setPosition(menuPosition(trigger.current));
      }}>
      {linked.length ? <Folder size={14} aria-hidden /> : <FolderPlus size={14} aria-hidden />}
      <span className={styles.label}>{linked.length === 1 ? linked[0].title : linked.length ? t("emailProjectCount", { count: linked.length }) : t("emailProjectAdd")}</span>
      <ChevronDown size={12} aria-hidden />
    </button>
    {position && createPortal(
      <div ref={panel} id={panelId} role="dialog" aria-labelledby={titleId} tabIndex={-1}
        className={styles.panel} style={position} onKeyDown={handleKeys} onBlur={event => {
          if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node) &&
            event.relatedTarget !== trigger.current) close(false);
        }}>
        <div className={styles.heading}>
          <strong id={titleId}>{t(changing ? "emailProjectChange" : picker ? "emailProjectAdd" : "emailProjects")}</strong>
          <button type="button" className={styles.close} aria-label={t("emailProjectClose")} onClick={() => close(true)}>
            <X size={15} aria-hidden />
          </button>
        </div>
        {picker && <label className={styles.search}>
          <Search size={15} aria-hidden />
          <input ref={search} aria-label={t("emailProjectSearch")} placeholder={t("emailProjectSearch")}
            value={query} onChange={event => setQuery(event.target.value)} />
        </label>}
        {busy && <p className={styles.notice} role="status">{t("emailProjectSaving")}</p>}
        {saveError && <p className={styles.notice} role="alert">{t("emailProjectSaveError")}</p>}
        {loadError ? <div className={styles.notice} role="alert">
          {t("emailProjectLoadError")} <button type="button" className={styles.textAction}
            onClick={() => { setLoadError(false); setAttempt(value => value + 1); }}>{t("retry")}</button>
        </div> : projects === null ? <p className={styles.notice} role="status">{t("loading")}</p> :
          picker ? (choices.length ? <ul className={styles.choices}>
            {choices.map(project => <li key={project.id}>
              <button type="button" data-project-option className={styles.option} disabled={busy}
                onClick={() => void save({ from: changing, to: project })}>
                <Folder size={16} aria-hidden />{project.title}
              </button>
            </li>)}
          </ul> : <p className={styles.notice}>{t(term ? "emailProjectNoResults" : "emailProjectEmpty")}</p>) :
          <ul className={styles.choices}>
            {linked.map(project => <li key={project.id} className={styles.link}>
              <button type="button" className={styles.option}
                onClick={() => navigateClient("/projects?project=" + encodeURIComponent(project.id))}>
                <Folder size={16} aria-hidden />{project.title}
              </button>
              <div className={styles.linkActions}>
                <button type="button" className={styles.textAction} disabled={busy}
                  onClick={() => { setChanging(project); setSaveError(false); }}>{t("emailProjectChange")}</button>
                <button type="button" className={styles.textAction} data-danger disabled={busy}
                  onClick={() => void save({ from: project, to: null })}>{t("emailProjectRemove")}</button>
              </div>
            </li>)}
          </ul>}
      </div>, document.body
    )}
  </div>;
}
