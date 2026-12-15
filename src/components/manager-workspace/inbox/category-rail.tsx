"use client";
import type { EmailLabelWithCounts, MailStatus } from "@/lib/types";
export function countForLabel(
  label: EmailLabelWithCounts,
  workflows: MailStatus[],
) {
  void workflows;
  return label.counts.unread;
}
