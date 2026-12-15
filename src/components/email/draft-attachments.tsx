"use client";
import { Paperclip } from "lucide-react";
import { useLocale } from "next-intl";
import { useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { localizedCopy } from "@/lib/preferences";
import type { EmailAttachmentSummary } from "@/lib/types";
export function useDraftFileInput(onFiles: (files: File[]) => void, disabled: boolean) {
  const [dragging, setDragging] = useState(false);
  return {
    "data-file-drop": dragging || undefined,
    onPaste(event: ClipboardEvent) {
      if (disabled) return;
      const { files, items } = event.clipboardData;
      const pasted = files.length ? Array.from(files) : Array.from(items ?? [])
        .filter(item => item.kind === "file")
        .map(item => item.getAsFile())
        .filter((file): file is File => file !== null);
      if (!pasted.length) return;
      event.preventDefault();
      onFiles(pasted);
    },
    onDragOver(event: DragEvent) {
      if (!event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = disabled ? "none" : "copy";
      if (!disabled) setDragging(true);
    },
    onDragLeave(event: DragEvent) {
      if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
      setDragging(false);
    },
    onDrop(event: DragEvent) {
      const files = Array.from(event.dataTransfer.files);
      if (!files.length && !event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      setDragging(false);
      if (!disabled && files.length) onFiles(files);
    },
  };
}
export function DraftAttachments({ attachments = [], queued = [], disabled, onFiles, onRemove, onRemoveQueued }: {
  attachments?: EmailAttachmentSummary[];
  queued?: { id: string; file: File }[];
  disabled: boolean;
  onFiles: (files: File[]) => void;
  onRemove: (id: string) => void;
  onRemoveQueued?: (id: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const locale = useLocale();
  const attach = localizedCopy(locale, "Attach files", "添加附件", "ファイルを添付");
  const hint = localizedCopy(locale, "You can also paste or drop files in the message box.", "也可以将文件粘贴或拖入邮件正文。", "メッセージ欄への貼り付けやドラッグでも添付できます。");
  const remove = (name: string) => localizedCopy(locale, `Remove ${name}`, `移除 ${name}`, `${name} を削除`);
  return (
    <div className="om-draft-attachments">
      <button type="button" className="om-button om-button-quiet" disabled={disabled} title={hint} onClick={() => input.current?.click()}>
        <Paperclip size={15} aria-hidden="true" />{attach}
      </button>
      <input ref={input} aria-label={attach} type="file" multiple hidden disabled={disabled} onChange={event => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = "";
        if (files.length) onFiles(files);
      }} />
      {attachments.length || queued.length ? <div className="attachment-list" aria-label={attach}>
        {attachments.map(attachment => <span key={attachment.id}>
          {attachment.filename}
          {attachment.forwarded !== true && <button type="button" disabled={disabled} aria-label={remove(attachment.filename)} onClick={() => onRemove(attachment.id)}>×</button>}
        </span>)}
        {queued.map(({ id, file }) => <span key={id}>
          {file.name}
          <button type="button" disabled={disabled} aria-label={remove(file.name)} onClick={() => onRemoveQueued?.(id)}>×</button>
        </span>)}
      </div> : null}
    </div>
  );
}
/** Unsaved files stay in the editor after a failed upload. Already uploaded files are acknowledged individually. */
export function useQueuedDraftAttachments(scope: string) {
  const [state, setState] = useState<{ scope: string; entries: { id: string; file: File }[] }>({ scope, entries: [] });
  const queued = state.scope === scope ? state.entries : [];
  function add(files: File[]) {
    const entries = files.map(file => ({ id: crypto.randomUUID(), file }));
    setState(current => ({ scope, entries: [...(current.scope === scope ? current.entries : []), ...entries] }));
    return entries;
  }
  function remove(id: string) {
    setState(current => current.scope === scope
      ? { scope, entries: current.entries.filter(entry => entry.id !== id) }
      : current);
  }
  async function upload(save: (file: File) => Promise<void>, entries = queued) {
    for (const { id, file } of entries) {
      await save(file);
      remove(id);
    }
  }
  return { queued, add, remove, upload, clear: () => setState(current => current.scope === scope ? { scope, entries: [] } : current) };
}
