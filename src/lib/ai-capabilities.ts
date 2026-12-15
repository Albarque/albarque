/**
 * Whether AI is ready for this person, and if not, the one reason why:
 * - not_entitled: their plan does not include AI (see `entitlement` for which limit);
 * - not_connected: no saved provider or route reaches a model;
 * - key_rejected: the provider refused the saved key or account;
 * - cooling_down: the provider asked us to wait, and will be tried again by itself.
 */
export type AiReadinessReason = "ready" | "not_entitled" | "not_connected" | "key_rejected" | "cooling_down";
export type AiCapabilities = {
  reason: AiReadinessReason;
  /** reason === "ready". */
  available: boolean;
  /** The plan includes AI, whether or not a model is reachable. */
  permitted: boolean;
  /** Why the plan does not include AI: no paid plan, or a trial that has used its token allowance. */
  entitlement?: "upgrade_required" | "trial_limit_reached";
  /** In the desktop app people save their own provider, so setup offers that step. */
  ownProvider?: boolean;
  accessStartedAt?: string;
  upgradeUrl?: string;
};
