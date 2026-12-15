import { addressParser, decodeWords } from "postal-mime";
/** Preserve only a single source mailbox whose address matches the stored identity. */
export function gmailSenderWithName(header: string | undefined, expectedAddress: string): string {
  const fallback = expectedAddress.trim();
  if (!header || /[\r\n]/.test(header.replace(/\r?\n[ \t]+/g, " "))) return fallback;
  const addresses = addressParser(header.replace(/\r?\n[ \t]+/g, " "), { flatten: true });
  if (addresses.length !== 1 || !("address" in addresses[0])) return fallback;
  const mailbox = addresses[0];
  if (mailbox.address?.toLowerCase() !== fallback.toLowerCase()) return fallback;
  const name = decodeWords(mailbox.name || "").replace(/[\r\n\t]+/g, " ").trim();
  if (!name || name.toLowerCase() === fallback.toLowerCase()) return fallback;
  return `${JSON.stringify(name)} <${fallback}>`;
}
