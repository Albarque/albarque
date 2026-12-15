"use client";
import { useProductTransport } from "@/lib/product-transport/context";
import { DismissibleDialog } from "@/components/primitives/DismissibleDialog";
import { ChevronRight, Mail, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ProjectEmail } from "@/lib/project-correspondence";
import { EmailSourcePreviewSheet } from "./EmailSourcePreviewSheet";
import { ProjectAttachmentLink } from "./ProjectAttachmentLink";
import styles from "./projects.module.css";
export type ExampleEmail = Pick<ProjectEmail, "id"> & Partial<Pick<ProjectEmail, "subject" | "sender" | "receivedAt">>;
export function ProjectEmailButton({ id, label }: { id: string; label: string }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return <>
    <button ref={trigger} type="button" className={styles.mailLink} aria-haspopup="dialog" onClick={() => setOpen(true)}>{label}</button>
    {open && <ProjectEmailPreview messageId={id} trigger={trigger.current} onClose={() => setOpen(false)} />}
  </>;
}
export function ProjectExampleEmailsButton({ examples }: { examples: ExampleEmail[] }) {
  const t = useTranslations("projects");
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return <>
    <button ref={trigger} type="button" className="om-button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <Mail size={16} aria-hidden />{t("viewExamples", { count: examples.length })}
    </button>
    {open && <ProjectEmailPreview examples={examples} trigger={trigger.current} onClose={() => setOpen(false)} />}
  </>;
}
function ProjectEmailPreview({
  examples, messageId, trigger, onClose,
}: { examples?: ExampleEmail[]; messageId?: string; trigger: HTMLButtonElement | null; onClose: () => void }) {
  const { email } = useProductTransport();
  const t = useTranslations("projects");
  const locale = useLocale();
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const closeReaderButton = useRef<HTMLButtonElement>(null);
  const selectedRow = useRef<HTMLButtonElement | null>(null);
  const [selected, setSelected] = useState(messageId);
  const [resolved, setResolved] = useState<Record<string, ExampleEmail>>({});
  const loadError = t("loadError");

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      element?.close();
      trigger?.focus({ preventScroll: true });
    };
  }, [trigger]);

  useEffect(() => {
    const controller = new AbortController();
    for (const example of examples ?? []) {
      if (example.subject !== undefined) continue;
      void email.message(example.id, { request: loadError, missingMessage: loadError }, { signal: controller.signal })
        .then(message => {
          if (!controller.signal.aborted) setResolved(current => ({ ...current, [example.id]: message }));
        })
        .catch(() => { /* The row remains selectable and the reader can show the load error. */ });
    }
    return () => controller.abort();
  }, [examples, loadError, email]);

  useEffect(() => {
    if (examples && selected) closeReaderButton.current?.focus({ preventScroll: true });
    if (examples && !selected) selectedRow.current?.focus({ preventScroll: true });
  }, [examples, selected]);

  const closeReader = () => setSelected(undefined);
  return <DismissibleDialog
    onDismiss={onClose} ref={dialog} className={styles.emailDialog} data-examples={Boolean(examples)} data-reader={Boolean(selected)}
    aria-labelledby={titleId}
    onCancel={event => {
      event.preventDefault();
      if (examples && selected) closeReader();
      else onClose();
    }}
  >
    <header className={styles.emailDialogHeader}>
      <span className={styles.bot}><Mail size={19} aria-hidden /></span>
      <h2 id={titleId}>{t(examples ? "selectedExamples" : "emailPreview")}</h2>
      <button ref={closeButton} type="button" className="om-button om-button-ghost" onClick={onClose}
        aria-label={t(examples ? "closeExamples" : "closeEmail")} title={t(examples ? "closeExamples" : "closeEmail")}>
        <X size={19} aria-hidden />
      </button>
    </header>
    <div className={styles.emailDialogBody}>
      {examples && <section className={styles.selectedEmails} aria-label={t("selectedExamples")}>
        {examples.map(example => {
          const email = resolved[example.id] ?? example;
          return <button key={email.id} type="button" aria-pressed={selected === email.id}
            onClick={event => { selectedRow.current = event.currentTarget; setSelected(email.id); }}>
            <span><strong>{email.subject || (email.subject === undefined ? t("inboxExample") : t("noSubject"))}</strong>
              {email.sender && <small>{email.sender}</small>}
              {email.receivedAt && <small>{new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(new Date(email.receivedAt))}</small>}
            </span><ChevronRight size={16} aria-hidden />
          </button>;
        })}
      </section>}
      {selected && <section className={styles.emailReader} aria-label={t("emailPreview")}>
        {examples && <div className={styles.emailReaderBar}>
          <span>{t("emailPreview")}</span>
          <button ref={closeReaderButton} type="button" className="om-button om-button-secondary" onClick={closeReader}
            aria-label={t("closeEmail")} title={t("closeEmail")}><X size={16} aria-hidden />{t("closeEmail")}</button>
        </div>}
        <div key={selected} className={styles.emailReaderContent}>
          <EmailSourcePreviewSheet emailId={selected} embedded onBack={examples ? closeReader : onClose}
            renderAttachmentDownload={(id, attachment, label) =>
              <ProjectAttachmentLink file={{ id: attachment.id, messageId: id, filename: attachment.filename }} label={label} />}
          />
        </div>
      </section>}
    </div>
  </DismissibleDialog>;
}
