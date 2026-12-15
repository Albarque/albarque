import type { EmailTriageLabel, EmailTriagePriority, EmailTriageSource } from "@/lib/types";
export function normalizeLegacyTriageLabel(
  value?: EmailTriageLabel | null,
): EmailTriageLabel {
  if (
    value === "needs_reply" ||
    value === "opportunity" ||
    value === "scheduling" ||
    value === "admin" ||
    value === "waiting_on_them" ||
    value === "risk" ||
    value === "spam" ||
    value === "trash" ||
    value === "setup"
  )
    return value;
  return "fyi";
}
export function normalizeTriagePriority(
  value: EmailTriagePriority | null | undefined,
  label?: EmailTriageLabel | null,
): EmailTriagePriority {
  if (value === "high" || value === "medium" || value === "low") return value;
  const legacy = normalizeLegacyTriageLabel(label);
  if (legacy === "risk" || legacy === "needs_reply") return "high";
  if (
    legacy === "opportunity" ||
    legacy === "scheduling" ||
    legacy === "waiting_on_them"
  )
    return "medium";
  return "low";
}
export function normalizeTriageSource(
  value?: EmailTriageSource | null,
): EmailTriageSource {
  return value === "agent" ||
    value === "fallback" ||
    value === "user" ||
    value === "system"
    ? value
    : "fallback";
}
