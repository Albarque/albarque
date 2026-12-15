"use client";
import { useLocale } from "next-intl";
import { emailDraftIssues, emailDraftReviewText } from "@/lib/email-draft-quality";
/** Advisory only: user-authored edits and explicit draft saves remain available. */
export function EmailDraftQualityNotice({text}:{text:string}) {
 const locale = useLocale();
 const issues = emailDraftIssues(text);
 return issues.length ? <p role="status" className="om-email-quality-notice">{emailDraftReviewText(issues,locale)}</p> : null;
}
