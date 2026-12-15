type Header = { key?: string | null; name?: string | null; value?: string | null };
const names = new Set(["delivered-to", "x-original-to", "x-forwarded-to", "envelope-to", "x-envelope-to", "original-recipient", "final-recipient"]);
// Store bounded mailbox hints only. These fields can be supplied by the message author.
export function originalRecipientHints(headers: readonly Header[]): string[] {
  const hints = new Set<string>();
  for (const header of headers) {
    if (!names.has((header.key ?? header.name ?? "").toLowerCase())) continue;
    const value = header.value?.replace(/\r?\n[ \t]+/g, " ").trim();
    if (!value || value.length > 2048 || /[\x00-\x1f\x7f]/.test(value)) continue;
    for (const part of value.replace(/^rfc822\s*;\s*/i, "").split(",")) {
      const mailbox = /^(?:[^<>]*<([^<>]+)>|([^<>]+))$/.exec(part.trim());
      const email = (mailbox?.[1] ?? mailbox?.[2] ?? "").trim().toLowerCase();
      if (email.length <= 254 && /^[^\s"(),;:<>@]+@[^\s"(),;:<>@]+\.[^\s"(),;:<>@]+$/.test(email)) hints.add(email);
      if (hints.size === 32) return [...hints];
    }
  }
  return [...hints];
}
