"use client";
import { useLocale } from "next-intl";
import { emailDeliveryStatus } from "@/lib/email-delivery-status";
import type { EmailDraftState } from "@/lib/types";
export function EmailDeliveryStatus({ state }: { state: EmailDraftState }) {
  const status = emailDeliveryStatus(state, useLocale());
  return <p role="status" className="email-status" title={status.hint}><strong>{status.label}</strong>{status.detail ? ` · ${status.detail}` : ""}</p>;
}
