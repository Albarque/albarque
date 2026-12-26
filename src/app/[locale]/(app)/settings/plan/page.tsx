"use client";
import type { Route } from "next";
import { redirect } from "next/navigation";
import { isLocalMode } from "@/lib/local-user";
import { useProductTransport } from "@/lib/product-transport/context";
import { ContextHelp } from "@/components/primitives/ContextHelp";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import type { AccountPlan } from "@/lib/account-plan";
import type { ServerEmailMatchingEntitlement } from "@/lib/server/email-matching-entitlements";
import { useOptionalManagerWorkspace } from "@/components/manager-workspace/ManagerWorkspaceProvider";
import { PlanBadge } from "@/components/chrome/PlanBadge";
type PlanResponse = { entitlement?: ServerEmailMatchingEntitlement; plan?: AccountPlan; error?: string };
export default function PlanSettingsPage() {
  if (isLocalMode()) redirect("/settings/account" as Route);
  return <HostedPlanSettings />;
}

function HostedPlanSettings() {
  const { app } = useProductTransport();
  const t = useTranslations("accountPlan");
  const old = useTranslations("settings.plan");
  const locale = useLocale();
  const identity = useOptionalManagerWorkspace()?.userId;
  const [state, setState] = useState<{ identity?: string; payload?: PlanResponse; error?: string }>();
  useEffect(() => {
    const controller = new AbortController();
    let disposed = false;
    let latest = 0;
    const load = async () => {
      const request = ++latest;
      try {
        const response = await app.plan.matchingEntitlement({ cache: "no-store", signal: controller.signal });
        const payload = await response.json() as PlanResponse;
        if (!response.ok || !payload.plan || !payload.entitlement) throw new Error(payload.error ?? old("loadError"));
        if (!disposed && request === latest) setState({ identity, payload });
      } catch (error) {
        if (!disposed && request === latest) setState({ identity, error: error instanceof Error ? error.message : old("loadError") });
      }
    };
    void load();
    window.addEventListener("focus", load);
    return () => { disposed = true; controller.abort(); window.removeEventListener("focus", load); };
  }, [identity, old, app]);
  const current = state?.identity === identity ? state : undefined;
  const plan = current?.payload?.plan;
  const entitlement = current?.payload?.entitlement;
  return <div className="om-plan-page">
    <header>
      <h2 className="om-section-title">{t("title")}</h2>
      <p className="om-hint">{t("description")}</p>
    </header>
    {current?.error ? <p className="om-banner om-banner-error" role="alert">{current.error}</p> : null}
    {!current ? <p role="status">{old("loading")}</p> : null}
    {plan ? <section className="om-card">
      <h3>{t("yourPlan")}</h3>
      <PlanBadge plan={plan} details />
      {plan.tier === "free" ? plan.upgradeUrl
        ? <p><a className="om-button om-button-primary" href={plan.upgradeUrl} target="_blank" rel="noopener noreferrer">{t("subscribe")}</a></p>
        : <p className="om-hint">{t("unavailable")}</p> : null}
    </section> : null}
    {plan ? <section className="om-card" aria-labelledby="subscription-details-heading">
      <h3 id="subscription-details-heading">{t("subscriptionDetails")}</h3>
      <p>{t("accessDescription." + plan.source)}</p>
      <p className="om-hint">{t("billingDeferred")}</p>
    </section> : null}
    <div className="om-plan-comparison">
      <section className="om-card"><h3>{t("free")}</h3><p>{t("freeDescription")}</p></section>
      <section className="om-card"><h3>{t("pro")}</h3><p>{t("proDescription")}</p></section>
    </div>
    {entitlement && plan?.tier === "pro" ? <section className="om-card">
      <h3>{old("aiFirst.title")}</h3>
      <ContextHelp topic="plan" />
      <p>{entitlement.aiFirstAllowance === null ? old("aiFirst.unlimited") : old("aiFirst.remaining", {
        remaining: Math.max(0, (entitlement.aiFirstAllowance ?? 0) - entitlement.aiFirstUsed),
        allowance: entitlement.aiFirstAllowance ?? 0
      })}</p>
      <p className="om-hint">{old("aiFirst.description")}</p>
      {entitlement.allowanceResetAt ? <p className="om-hint">{old("aiFirst.resets", { date: new Date(entitlement.allowanceResetAt).toLocaleString(locale) })}</p> : null}
    </section> : null}
  </div>;
}
