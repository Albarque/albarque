"use client";
import { useDownload } from "@/components/downloads/DownloadProvider";
import { Download, FileText } from "lucide-react";
import { useState } from "react";
import { useTranslations } from "next-intl";
import type { ProjectFile } from "@/lib/project-correspondence";
import styles from "./projects.module.css";
type SavePicker = (options: { suggestedName: string; id: string; startIn: "downloads" }) => Promise<{
  createWritable: () => Promise<WritableStream<Uint8Array>>;
}>;
export function ProjectAttachmentLink({ file, label }: { file: ProjectFile; label?: string }) {
  const t = useTranslations("projects");
  const [error, setError] = useState(false);
  const download = useDownload();
  const href = "/api/email/messages/" + encodeURIComponent(file.messageId) +
    "/attachments/" + encodeURIComponent(file.id) + "?save_as=1";

  const extension = /\.([a-z0-9]{1,5})$/i.exec(file.filename)?.[1].toUpperCase();

  return <span className={styles.attachment}>
    <a className={styles.file} href={href} download
      title={t("saveAttachment", { filename: file.filename })}
      aria-label={label ? t("saveAttachment", { filename: file.filename }) : undefined}
      onClick={async event => {
        setError(false);
        if (download) { event.preventDefault(); download(href, file.filename); return; }
        const host = window as Window & { showSaveFilePicker?: SavePicker };
        if (!host.showSaveFilePicker || /\bAlbarqueSaveAs\/1\b/.test(navigator.userAgent)) return;
        event.preventDefault();
        try {
          const handle = await host.showSaveFilePicker({
            suggestedName: file.filename.replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, "_") || "attachment",
            id: "albarque-attachments",
            startIn: "downloads",
          });
          const response = await fetch(href, { cache: "no-store" });
          if (!response.ok || !response.body || !response.headers.get("Content-Disposition")?.startsWith("attachment;")) {
            await response.body?.cancel();
            throw new Error("Attachment response is unavailable");
          }
          await response.body.pipeTo(await handle.createWritable());
        } catch (failure) {
          if (!(failure instanceof DOMException && failure.name === "AbortError")) setError(true);
        }
      }}>
      {label ? <><Download size={15} aria-hidden />{label}</> : <>
        <span className={styles.fileType} aria-hidden>{extension ?? <FileText size={15} />}</span>
        <span className={styles.fileName}>{file.filename}</span>
        <Download size={16} aria-hidden />
      </>}
    </a>
    {error && <span role="alert" className={styles.error}>{t("saveAttachmentError")}</span>}
  </span>;
}
