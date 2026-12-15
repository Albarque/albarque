"use client";
import { lazy, Suspense, useCallback, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLocale } from "next-intl";
const SourcePreview = lazy(() => import("./EmailSourcePreviewSheet").then(module => ({ default: module.EmailSourcePreviewSheet })));
const DraftPreview = lazy(() => import("./BriefingEmailPanel"));
/** Email references retain the current route and the panel that opened them. */
export function EmailPreviewLink({ messageId, children, reviewDraft = false, className }: { messageId: string; children: ReactNode; reviewDraft?: boolean; className?: string }) {
  const interfaceLocale = useLocale(), zh = interfaceLocale.startsWith("zh"), ja = interfaceLocale.startsWith("ja");
  const [open, setOpen] = useState(false);
  const [requestedAction, setRequestedAction] = useState<{ kind: "review_draft"; requestId: number }>();
  const close = useCallback(() => setOpen(false), []);
  return <>
    <button type="button" className={className ?? "om-button om-button-ghost"} disabled={!messageId} onClick={() => {
      setOpen(true);
      if (reviewDraft) setRequestedAction(current => ({ kind: "review_draft", requestId: (current?.requestId ?? 0) + 1 }));
    }}>{children}</button>
    {reviewDraft && requestedAction ? <Suspense fallback={null}><DraftPreview messageId={messageId} open={open} onClose={close} requestedAction={open ? requestedAction : undefined} /></Suspense> : null}
    {!reviewDraft && open ? createPortal(<Suspense fallback={<p role="status">{(interfaceLocale === "ja" ? "メールを読み込み中…" : zh ? "正在加载邮件…" : "Loading email…")}</p>}><SourcePreview emailId={messageId} onBack={close} closeLabel={(interfaceLocale === "ja" ? "メールを閉じる" : zh ? "关闭邮件" : "Close email")} /></Suspense>, document.body) : null}
  </>;
}
