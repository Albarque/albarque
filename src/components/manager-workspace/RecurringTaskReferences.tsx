"use client";
import { useEffect, useRef, useState } from "react";
import { Upload } from "lucide-react";
import { useLocale } from "next-intl";
import { useProductTransport } from "@/lib/product-transport/context";
import { isKnowledgeUpload } from "@/lib/knowledge-files";
import { localizedCopy } from "@/lib/preferences";
import { maxRecurringReferenceFiles, recurringKnowledgeHref } from "@/lib/recurring-tasks";
export function RecurringTaskReferences({ ids, saved, onAdd, onRemove, onBusy }: {
  ids: string[];
  saved?: { id: string; title: string }[];
  onAdd: (ids: string[]) => void;
  onRemove: (id: string) => void;
  onBusy: (busy: boolean) => void;
}) {
  const locale = useLocale();
  const l = (en: string, zh: string, ja: string) => localizedCopy(locale, en, zh, ja);
  const api = useProductTransport().knowledgeFiles;
  const input = useRef<HTMLInputElement>(null);
  const active = useRef(true);
  const uploading = useRef(false);
  const [files, setFiles] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const remaining = maxRecurringReferenceFiles - ids.length;
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  async function upload(selected: File[]) {
    if (!selected.length || !api || uploading.current) return;
    setError("");
    if (selected.length > remaining || selected.some(file => !isKnowledgeUpload(file))) {
      setError(l("Choose PDF or DOCX files up to 4 MB each. A task can have up to five reference files.",
        "请选择每个不超过 4 MB 的 PDF 或 DOCX 文件。每个任务最多可添加五个参考文件。",
        "1 件あたり 4 MB 以下の PDF または DOCX を選んでください。参考ファイルはタスクごとに 5 件までです。"));
      return;
    }
    uploading.current = true;
    setBusy(true);
    onBusy(true);
    try {
      const completed = await Promise.allSettled(selected.map(async file => {
        const { id } = await api.upload(file, "Uploaded");
        return [id, file.name] as const;
      }));
      if (!active.current) return;
      const uploaded = completed.flatMap(result => result.status === "fulfilled" ? [result.value] : []);
      setFiles(current => ({ ...current, ...Object.fromEntries(uploaded) }));
      if (uploaded.length) onAdd(uploaded.map(([id]) => id));
      if (uploaded.length < selected.length) setError(l("Some files could not be uploaded. Try those files again.",
        "部分文件上传失败。请重试失败的文件。", "一部のファイルをアップロードできませんでした。そのファイルを再試行してください。"));
    } finally {
      uploading.current = false;
      if (active.current) { setBusy(false); onBusy(false); }
    }
  }

  return <fieldset className="recurring-task-sources recurring-task-references">
    <legend>{l("Reference files", "参考文件", "参考ファイル")}</legend>
    <p className="recurring-tasks-meta">{l("Uploads are saved in Knowledge → Files → Uploaded.",
      "上传的文件会保存到「知识库 → 文件 → Uploaded」。", "アップロードしたファイルは「ナレッジ → ファイル → Uploaded」に保存されます。")}</p>
    <input ref={input} type="file" hidden multiple accept=".pdf,.docx" onChange={event => {
      const selected = Array.from(event.target.files ?? []);
      event.target.value = "";
      void upload(selected);
    }} />
    <button type="button" className="om-button om-button-secondary" disabled={!api || busy || remaining <= 0}
      onClick={() => input.current?.click()}><Upload size={16} aria-hidden />{busy
        ? l("Uploading…", "正在上传…", "アップロード中…") : l("Upload files", "上传文件", "ファイルをアップロード")}</button>
    {error && <p role="alert">{error}</p>}
    {ids.length > 0 && <ul>{ids.map(id => {
      const title = files[id] ?? saved?.find(file => file.id === id)?.title ??
        l("Unavailable file", "文件不可用", "利用できないファイル");
      return <li key={id}>
        <a href={recurringKnowledgeHref("file", id)} target="_blank" rel="noreferrer">{title}</a>
        <button type="button" className="om-button om-button-secondary"
          aria-label={l("Remove " + title, "移除 " + title, title + " を外す")} disabled={busy} onClick={() => onRemove(id)}>
          {l("Remove", "移除", "外す")}
        </button>
      </li>;
    })}</ul>}
  </fieldset>;
}
