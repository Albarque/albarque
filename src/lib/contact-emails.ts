import type { WorkspaceContact } from "./types";
export function contactEmails(contact: Pick<WorkspaceContact, "email" | "primaryEmailNormalized" | "identities">): string[] {
  return [...new Set([contact.primaryEmailNormalized, contact.email, ...(contact.identities ?? []).filter(i => i.type === "email").map(i => i.value)]
    .flatMap(value => value?.trim() ? [value.trim().toLowerCase()] : []))];
}
export function normalizeContactEmail(value: unknown): string {
  if (typeof value !== "string" || value.length > 254 || !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(value.trim())) throw new Error("Enter a valid email address.");
  return value.trim().toLowerCase();
}
