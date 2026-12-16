"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { DismissibleDialog } from "@/components/primitives/DismissibleDialog";
import { useProductTransport } from "@/lib/product-transport/context";
import type { NoteRevision } from "@/lib/workspace-ops-client";
import type { Note } from "@/lib/types";
export function NoteVersionHistory({ note, close }: { note: Note; close: () => void }) {
  const t = useTranslations("notesWorkspace");
  const locale = useLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const [list, setList] = useState<NoteRevision[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [before, setBefore] = useState<number | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [body, setBody] = useState<string>();
  const [listState, setListState] = useState<"loading" | "ready" | "error">("loading");
  const [detailError, setDetailError] = useState(false);
  const [retry, setRetry] = useState(0);
  const api = useProductTransport().workspaceOps.notes;
  useLayoutEffect(() => { dialog.current?.showModal(); }, []);
  if (useInputsChanged(api, note.id, before, retry)) { setListState("loading"); }
  useEffect(() => {
    const controller = new AbortController();
    api.versions(note.id, before, controller.signal).then(page => {
        if (controller.signal.aborted) return;
        setList(previous => before ? [...previous.filter(row => row.version >= before), ...page.versions] : page.versions);
        setNext(page.next);
        setListState("ready");
      }).catch(() => { if (!controller.signal.aborted) setListState("error"); });
    return () => controller.abort();
  }, [api, note.id, before, retry]);
  if (useInputsChanged(api, note.id, selected, retry)) { setBody(undefined); setDetailError(false); }
  useEffect(() => {
    if (selected === null) return;
    const controller = new AbortController();
    api.version(note.id, selected, controller.signal).then(result => {
        if (!controller.signal.aborted) setBody(result.version.body_md);
      }).catch(() => { if (!controller.signal.aborted) setDetailError(true); });
    return () => controller.abort();
  }, [api, note.id, selected, retry]);

  return <DismissibleDialog className="om-notes-dialog om-note-history" ref={dialog} aria-labelledby="note-history-title"
    onCancel={close} onDismiss={close}>
    <div className="om-note-history-heading">
      <h3 id="note-history-title">{t("versionHistory")}</h3>
      <button type="button" className="om-button om-button-secondary" onClick={close}>{t("historyClose")}</button>
    </div>
    <label>{note.title}
      <select className="om-input" value={selected ?? ""} onChange={e => setSelected(e.target.value ? Number(e.target.value) : null)}>
        <option value="">{t("historyCurrent")}</option>
        {list.map(row => <option key={row.version} value={row.version}>
          {new Date(row.saved_at).toLocaleString(locale)} · {row.title} · v{row.version}
        </option>)}
      </select>
    </label>
    {listState === "loading" && <p role="status">{t("historyLoading")}</p>}
    {listState === "ready" && !list.length && <p>{t("historyEmpty")}</p>}
    {next !== null && listState === "ready" &&
      <button type="button" className="om-button om-button-secondary" onClick={() => setBefore(next)}>{t("historyOlder")}</button>}
    {(listState === "error" || detailError) && <div role="alert">{t("historyError")}{" "}
      <button className="om-button om-button-secondary" type="button" onClick={() => setRetry(n => n + 1)}>{t("historyRetry")}</button>
    </div>}
    {selected === null || body !== undefined ? <pre>{selected === null ? note.bodyMd : body}</pre>
      : !detailError && <p role="status">{t("historyLoading")}</p>}
  </DismissibleDialog>;
}
