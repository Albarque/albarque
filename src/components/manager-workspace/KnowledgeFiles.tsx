"use client";
import { useInputsChanged } from "@/lib/use-render-inputs";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { FileText, Folder, Upload } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { usePathname, useSearchParams } from "next/navigation";
import { useProductTransport } from "@/lib/product-transport/context";
import { navigateClient, useClientSearchParams } from "@/lib/client-navigation";
import { isKnowledgeUpload, type KnowledgeFile } from "@/lib/knowledge-files";
import { previewDocx } from "./KnowledgeDocx";
import { localizedCopy } from "@/lib/preferences";
import { useCreationList } from "./useCreationList";
import "./knowledge-files.css";
export function KnowledgeFiles() {
  const t = useTranslations("route.knowledge.files");
  const api = useProductTransport().knowledgeFiles;
  const search = useClientSearchParams(useSearchParams());
  const pathname = usePathname();
  const id = search.get("file");
  const [revision,reload] = useState(0);
  const [files,setFiles] = useState<KnowledgeFile[]>([]);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const selected = files.find(f => f.id === id);
  useEffect(() => {
    const controller = new AbortController();
    api?.list(controller.signal).then(result => {if (!controller.signal.aborted) setFiles(result.files);}).catch(() => {if (!controller.signal.aborted) setError(t("failure"));});
    return () => controller.abort();
  },[api,revision,t]);
  function open(fileId:string) {
    const params = new URLSearchParams(search.toString());
    params.set("file",fileId);
    navigateClient(pathname+"?"+params.toString(),{replace:true});
  }
  async function upload(file?:File) {
    if (!file || !api) return;
    setError("");
    if (!isKnowledgeUpload(file)) {setError(t("formats"));return;}
    setBusy(true);
    try {const saved = await api.upload(file);reload(n=>n+1);open(saved.id);}
    catch {setError(t("failure"));}
    finally {setBusy(false);}
  }
  const uploaded = files.filter(file => file.folder === "Uploaded");
  function fileRow(file: KnowledgeFile) {
    return <button key={file.id} className="om-file-row" aria-pressed={file.id === id} onClick={() => open(file.id)}>
      <FileText size={16} aria-hidden /><span>{file.title}</span>
    </button>;
  }
  return <section className="om-knowledge-files">
    <aside><input hidden ref={input} type="file" accept=".pdf,.docx" onChange={e=>{void upload(e.target.files?.[0]);e.target.value="";}}/>
      <button type="button" className="om-button om-button-primary" disabled={busy || !api} onClick={()=>input.current?.click()}><Upload size={15} aria-hidden />{t(busy?"uploading":"upload")}</button>
      {files.filter(file => file.folder !== "Uploaded").map(fileRow)}
      {uploaded.length > 0 && <details className="om-knowledge-file-folder" key={uploaded.some(file => file.id === id) ? id : "uploaded"} open={uploaded.some(file => file.id === id) || undefined}>
        <summary><Folder size={16} aria-hidden /> Uploaded</summary>
        <div>{uploaded.map(fileRow)}</div>
      </details>}
      <CreationExports pathname={pathname} />
    </aside>
    <article>{error && <p role="alert">{error}</p>}
      {selected && api ? <KnowledgeFilePreview key={selected.id} file={selected} api={api} /> : <p>{t("choose")}</p>}
    </article>
  </section>;
}
function CreationExports({ pathname }: { pathname: string }) {
  const { files, failed, retry } = useCreationList(true);
  const t = useTranslations("creations");
  if (!files.length && !failed) return null;
  return <details className="om-knowledge-file-folder">
    <summary><Folder size={16} aria-hidden /> {t("exports")}</summary>
    <div>
      {failed && <button type="button" onClick={retry}>{t("retry")}</button>}
      {files.map(file => <button className="om-file-row" type="button" key={file.id + "/" + file.revision} onClick={() =>
        navigateClient(pathname + "?view=creations&creation=" + encodeURIComponent(file.id) + "&edition=" + file.revision)}>
        <FileText size={16} aria-hidden /><span>{file.title} · v{file.revision}</span></button>)}
    </div>
  </details>;
}
type KnowledgeFilesApi = NonNullable<ReturnType<typeof useProductTransport>["knowledgeFiles"]>;
function KnowledgeFilePreview({ file, api }: { file: KnowledgeFile; api: KnowledgeFilesApi }) {
  const t = useTranslations("route.knowledge.files");
  const locale = useLocale();
  const [original, setOriginal] = useState<string>();
  const [body, setBody] = useState<ReactNode>();
  const [readable, setReadable] = useState<boolean>();
  const [originalError, setOriginalError] = useState(false);
  const [previewError, setPreviewError] = useState(false);
  const [textError, setTextError] = useState(false);
  const [originalAttempt, retryOriginal] = useState(0);
  const [textAttempt, retryText] = useState(0);

  if (useInputsChanged(api, file.id, file.kind, originalAttempt)) {
    setOriginal(undefined);
    setBody(undefined);
    setOriginalError(false);
    setPreviewError(false);
  }
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    void api.original(file.id, controller.signal).then(async blob => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(blob);
      setOriginal(url);
      if (file.kind !== "docx") return;
      try {
        const preview = await previewDocx(blob);
        if (!controller.signal.aborted) setBody(preview);
      } catch {
        if (!controller.signal.aborted) setPreviewError(true);
      }
    }).catch(() => {
      if (!controller.signal.aborted) setOriginalError(true);
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [api, file.id, file.kind, originalAttempt]);

  if (useInputsChanged(api, file.id, textAttempt)) { setReadable(undefined); setTextError(false); }
  useEffect(() => {
    const controller = new AbortController();
    void api.passages(file.id, controller.signal).then(passages => {
      if (!controller.signal.aborted) setReadable(passages.sections.length > 0);
    }).catch(() => {
      if (!controller.signal.aborted) setTextError(true);
    });
    return () => controller.abort();
  }, [api, file.id, textAttempt]);

  const retry = localizedCopy(locale, "Retry", "重试", "再試行");
  return <>
    <header><strong>{file.title}</strong>{original && <a href={original} download={file.title}>{t("download")}</a>}</header>
    {(originalError || previewError) && <div>
      <p role="alert">{originalError
        ? localizedCopy(locale, "Could not load the original file.", "无法加载原文件。", "元のファイルを読み込めませんでした。")
        : localizedCopy(locale, "Could not render the preview. You can still download the original.", "无法显示预览，仍可下载原文件。", "プレビューを表示できません。元のファイルはダウンロードできます。")}</p>
      <button type="button" className="om-button om-button-secondary" onClick={() => retryOriginal(value => value + 1)}>{retry}</button>
    </div>}
    {textError && <div>
      <p role="alert">{localizedCopy(locale, "Could not check extracted text.", "无法检查提取的文字。", "抽出したテキストを確認できませんでした。")}</p>
      <button type="button" className="om-button om-button-secondary" onClick={() => retryText(value => value + 1)}>{retry}</button>
    </div>}
    {readable !== undefined && <p>{t(!readable ? "noText" : file.truncated ? "partial" : "ready")}</p>}
    {original && (file.kind === "pdf"
      ? <iframe title={file.title} src={original} />
      : body && <div className="om-docx-preview">{body}</div>)}
  </>;
}
