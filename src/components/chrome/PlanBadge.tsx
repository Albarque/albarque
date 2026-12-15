"use client";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import type { AccountPlan } from "@/lib/account-plan";
import { isLocalMode } from "@/lib/local-user";
export function PlanBadge({ plan, details = false, linked = false, onNavigate }: { plan?: AccountPlan; details?: boolean; linked?: boolean; onNavigate?: () => void }) {
  const t = useTranslations("accountPlan");
  const locale = useLocale();
  // A local install has no plans or subscriptions.
  if (!plan || isLocalMode()) return null;
  const badge = <span className={'om-badge ' + (plan.tier === "pro" ? "om-badge-green" : "om-badge-muted")}
    aria-label={t("current", { plan: t(plan.tier) })}>{t(plan.tier)}</span>;
  return <span className="om-plan-status">
    {linked ? <Link href={"/settings/plan" as never} className="om-plan-link"
      aria-label={t("viewSubscription", { plan: t(plan.tier) })} onClick={onNavigate}>{badge}</Link> : badge}
    {details ? <span className="om-object-row-meta">
      {t('source.' + plan.source)}
      {plan.source === "temporary_trial" && plan.trialEndsAt
        ? ' · ' + t("trialUntil", { date: new Date(plan.trialEndsAt).toLocaleDateString(locale) }) : ''}
      {plan.source !== "free" && (plan.status === "past_due" || plan.status === "expired") ? ' · ' + t('status.' + plan.status) : ''}
    </span> : null}
  </span>;
}
