"use client";
import Link from "next/link";
import { useLocale } from "next-intl";
import { localizedCopy } from "@/lib/preferences";
import { recurringFindingHref, type RecurringPublication } from "@/lib/recurring-run-link";
export function RecurringPublicationLinks({ publication, onVisit }: { publication: RecurringPublication; onVisit?: () => void }) {
  const locale = useLocale();
  const message = { recurringPublication: publication };
  return <div className="om-update-suggestions">
    <Link onClick={onVisit} href={recurringFindingHref(message, "reply")!}>{localizedCopy(locale, "Discuss this run", "讨论本次运行", "この実行について相談")}</Link>
    <Link onClick={onVisit} href={recurringFindingHref(message, "drafts")!}>{localizedCopy(locale, "Open run drafts", "打开运行草稿", "この実行の下書きを開く")}</Link>
  </div>;
}
