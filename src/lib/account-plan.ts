/** Safe account-facing projection of the existing server-owned AI entitlement. */
export type AccountPlan = {
  tier: "free" | "pro";
  source: "free" | "temporary_trial" | "grandfathered_alpha" | "billing";
  status: "trial" | "active" | "past_due" | "expired";
  trialEndsAt: string | null;
  upgradeUrl?: string;
};
type PlanEntitlement = {
  status: AccountPlan["status"];
  smartMatchingEnabled: boolean;
  source?: AccountPlan["source"];
  trialEndsAt?: string | null;
  upgradeUrl?: string;
};
/** Runtime availability and administrator roles never affect plan identity. */
export function summarizeAccountPlan(entitlement: PlanEntitlement, now = new Date()): AccountPlan {
  const trialEndsAt = entitlement.trialEndsAt ?? null;
  const expired = entitlement.status === "trial" && trialEndsAt !== null &&
    Date.parse(trialEndsAt) <= now.getTime();
  const status = expired ? "expired" : entitlement.status;
  const permitted = entitlement.smartMatchingEnabled && (status === "active" || status === "trial");
  return {
    tier: permitted ? "pro" : "free",
    source: entitlement.source ?? "free",
    status,
    trialEndsAt,
    ...(entitlement.upgradeUrl ? { upgradeUrl: entitlement.upgradeUrl } : {})
  };
}
