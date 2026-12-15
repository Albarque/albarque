"use client";
import { useTranslations } from "next-intl";
import { ExternalLink, Mail } from "lucide-react";
import { WorkspacePageHeader } from "@/components/manager-workspace/page-header";
/** Where feedback for Albarque goes. Neither link carries anything from the app. */
export const SUPPORT_EMAIL = "support@albarque.com";
export const FEEDBACK_MAILTO = `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Albarque feedback")}`;
export const FEEDBACK_URL = "https://github.com/SYU8384/albarque/issues";
/**
 * A local install has no server to send feedback through, so it opens the
 * person's own mail app addressed to support, or the public issue tracker.
 */
export function LocalFeedback() {
  const t = useTranslations("route.feedback.local");
  return (
    <>
    <WorkspacePageHeader eyebrow={t("eyebrow")} title={t("title")} />
    <div className="om-main-scroll om-feedback-local-scroll">
    <section className="om-feedback-local">
      <p className="om-hint">{t("description", { email: SUPPORT_EMAIL })}</p>
      <div className="om-feedback-local-actions">
        <a className="om-button om-button-primary" href={FEEDBACK_MAILTO}>
          <Mail size={14} aria-hidden="true" />{t("email")}
        </a>
        <a className="om-button" href={FEEDBACK_URL} target="_blank" rel="noopener noreferrer">
          <ExternalLink size={14} aria-hidden="true" />{t("open")}
        </a>
      </div>
      <p className="om-hint">{t("privacy")}</p>
    </section>
    </div>
    </>
  );
}
