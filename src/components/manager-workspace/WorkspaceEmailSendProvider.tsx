"use client";
import dynamic from "next/dynamic";
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useLocale } from "next-intl";
import { EmailSendSafetyProvider } from "@/components/email/EmailSendSafetyProvider";
import { useOptionalToast } from "@/components/primitives/Toast";
import { navigateClient } from "@/lib/client-navigation";
import { readDraftSendOutcome } from "@/lib/draft-send-outcome";
import { localizedCopy } from "@/lib/preferences";
import { useProductTransport } from "@/lib/product-transport/context";
import type { PendingEmailDraft } from "@/lib/types";
const RestoredCompose = dynamic(() => import("./inbox/mailbox-panel").then(module => module.StandaloneMailboxPanel));
export function WorkspaceEmailSendProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const { mailDrafts } = useProductTransport();
  const { toast } = useOptionalToast();
  const locale = useLocale();
  const [drafts, setDrafts] = useState<PendingEmailDraft[]>([]);
  const ownerSession = useRef<object | null>(null);

  useLayoutEffect(() => {
    ownerSession.current = {};
    return () => { ownerSession.current = null; };
  }, [userId]);

  const reopenDraftAfterUndo = useCallback(async (draftId: string) => {
    const session = ownerSession.current;
    if (!session) return;
    const draft = await readDraftSendOutcome(draftId, mailDrafts.getStandaloneDraft, userId).catch(() => null);
    if (draft?.state !== "draft" || ownerSession.current !== session) return;
    setDrafts(current => current.some(open => open.id === draft.id) ? current : [...current, draft]);
  }, [mailDrafts, userId]);

  function closeDraft(draftId: string) {
    setDrafts(current => current.filter(draft => draft.id !== draftId));
  }

  return (
    <EmailSendSafetyProvider userId={userId} reopenDraftAfterUndo={reopenDraftAfterUndo}>
      {children}
      {drafts.map(draft => (
        <RestoredCompose
          key={draft.id}
          initialMode="compose"
          initialDraft={draft}
          onClose={() => closeDraft(draft.id)}
          onDraftSaved={() => {
            closeDraft(draft.id);
            toast({
              tone: "success",
              body: localizedCopy(locale, "Draft saved.", "草稿已保存。", "下書きを保存しました。"),
              actions: [{
                label: localizedCopy(locale, "View drafts", "查看草稿", "下書きを見る"),
                onClick: () => navigateClient("/inbox?mailbox=drafts"),
              }],
            });
          }}
        />
      ))}
    </EmailSendSafetyProvider>
  );
}
