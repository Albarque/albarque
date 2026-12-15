import type { EmailAttachmentSummary } from "@/lib/types";
// Byte limits alone do not bound the number of small MIME parts.
export const MAX_INBOUND_ATTACHMENTS = 50;
const RFC2047_WORD_PATTERN = /=\?([^?\s]+)\?([BbQq])\?([^?]*)\?=/g;
const UNDECODED_RFC2047_PATTERN = /=\?[^?\s]+\?[BbQq]\?[^?]*\?=/;
const UNDECODED_RFC2231_PREFIX_PATTERN = /^[a-z0-9_-]+'[^']*'/i;
const QUESTION_MARK_RUN_PATTERN = /\?{2,}/;
function getTextDecoder(charset?: string | null): TextDecoder {
  const normalized = (charset || "utf-8").trim();
  try {
    return new TextDecoder(normalized);
  } catch {
    try {
      return new TextDecoder("utf-8");
    } catch {
      return new TextDecoder("windows-1252");
    }
  }
}
function concatByteArrays(chunks: Uint8Array[]): Uint8Array {
  let totalLength = 0;
  for (const chunk of chunks) totalLength += chunk.length;
  const combined = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.length;
  }
  return combined;
}
function decodeBase64ToBytes(encoded: string): Uint8Array {
  const cleaned = encoded.replace(/[^A-Za-z0-9+/=]/g, "");
  if (!cleaned) return new Uint8Array(0);
  const padded = cleaned.length % 4 === 0 ? cleaned : cleaned + "=".repeat(4 - (cleaned.length % 4));
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
function decodeQuotedPrintableWordToBytes(encoded: string): Uint8Array {
  const normalized = encoded.replace(/=\s+([0-9a-fA-F])/g, "=$1").replace(/_/g, " ");
  const bytes: number[] = [];
  const utf8 = new TextEncoder().encode(normalized);
  for (let i = 0; i < utf8.length; i += 1) {
    if (
      utf8[i] === 0x3d &&
      i + 2 < utf8.length &&
      isHexByte(utf8[i + 1]) &&
      isHexByte(utf8[i + 2])
    ) {
      bytes.push(Number.parseInt(String.fromCharCode(utf8[i + 1], utf8[i + 2]), 16));
      i += 2;
      continue;
    }
    bytes.push(utf8[i]);
  }
  return new Uint8Array(bytes);
}
function isHexByte(code: number): boolean {
  return (
    (code >= 0x30 && code <= 0x39) ||
    (code >= 0x41 && code <= 0x46) ||
    (code >= 0x61 && code <= 0x66)
  );
}
function decodePercentBytes(value: string, decodePercent: boolean): Uint8Array {
  const bytes: number[] = [];
  const utf8Encoder = new TextEncoder();
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (
      decodePercent &&
      ch === "%" &&
      i + 2 < value.length &&
      /^[0-9a-fA-F]{2}$/.test(value.slice(i + 1, i + 3))
    ) {
      bytes.push(Number.parseInt(value.slice(i + 1, i + 3), 16));
      i += 2;
      continue;
    }
    const code = ch.charCodeAt(0);
    if (code > 0x7e) {
      const encoded = utf8Encoder.encode(ch);
      for (const byte of encoded) bytes.push(byte);
    } else {
      bytes.push(code);
    }
  }
  return new Uint8Array(bytes);
}
/**
 * Decodes RFC 2047 encoded-words (`=?charset?B|Q?...?=`), joining adjacent
 * same-charset encoded-words before character decoding so multi-byte sequences
 * split across MIME header lines do not corrupt characters.
 */
function decodeRfc2047Words(input: string): string {
  if (!input.includes("=?")) return input;
  const tokens: Array<
    | { kind: "text"; value: string }
    | { kind: "word"; charset: string; bytes: Uint8Array; raw: string }
  > = [];
  const regex = new RegExp(RFC2047_WORD_PATTERN.source, "g");
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: "text", value: input.slice(lastIndex, match.index) });
    }
    const rawCharset = match[1];
    const starIndex = rawCharset.indexOf("*");
    const charset = (starIndex >= 0 ? rawCharset.slice(0, starIndex) : rawCharset).toLowerCase();
    const encoding = match[2].toUpperCase();
    const payload = match[3];
    let bytes: Uint8Array;
    try {
      bytes =
        encoding === "B"
          ? decodeBase64ToBytes(payload)
          : decodeQuotedPrintableWordToBytes(payload);
    } catch {
      tokens.push({ kind: "text", value: match[0] });
      lastIndex = regex.lastIndex;
      continue;
    }
    tokens.push({ kind: "word", charset, bytes, raw: match[0] });
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < input.length) {
    tokens.push({ kind: "text", value: input.slice(lastIndex) });
  }

  let output = "";
  let i = 0;
  while (i < tokens.length) {
    const token = tokens[i];
    if (token.kind === "text") {
      // RFC 2047 Section 6.2: whitespace solely between adjacent encoded-words is ignored.
      const prevIsWord = i > 0 && tokens[i - 1].kind === "word";
      const nextIsWord = i + 1 < tokens.length && tokens[i + 1].kind === "word";
      if (prevIsWord && nextIsWord && /^\s+$/.test(token.value)) {
        i += 1;
        continue;
      }
      output += token.value;
      i += 1;
      continue;
    }

    const charset = token.charset;
    const chunks: Uint8Array[] = [token.bytes];
    let j = i + 1;
    while (j < tokens.length) {
      const next = tokens[j];
      if (next.kind === "text" && /^\s+$/.test(next.value)) {
        const after = tokens[j + 1];
        if (after && after.kind === "word" && after.charset === charset) {
          chunks.push(after.bytes);
          j += 2;
          continue;
        }
        break;
      }
      if (next.kind === "word" && next.charset === charset) {
        chunks.push(next.bytes);
        j += 1;
        continue;
      }
      break;
    }

    if (charset.startsWith("iso-2022")) {
      // Each RFC 2047 ISO-2022 encoded-word resets shift state; concatenating raw
      // bytes triggers WHATWG TextDecoder U+FFFD on adjacent ESC(B / ESC$B shifts.
      for (const chunk of chunks) {
        output += getTextDecoder(charset).decode(chunk);
      }
    } else {
      output += getTextDecoder(charset).decode(concatByteArrays(chunks));
    }
    i = j;
  }

  return output;
}
function stripRfc822Comments(headerValue: string): string {
  let result = "";
  let depth = 0;
  let escaped = false;
  let inQuote = false;
  for (let i = 0; i < headerValue.length; i += 1) {
    const chr = headerValue[i];
    if (escaped) {
      if (depth === 0) result += chr;
      escaped = false;
      continue;
    }
    if (chr === "\\") {
      escaped = true;
      if (depth === 0) result += chr;
      continue;
    }
    if (chr === '"' && depth === 0) {
      inQuote = !inQuote;
      result += chr;
      continue;
    }
    if (!inQuote) {
      if (chr === "(") {
        depth += 1;
        continue;
      }
      if (chr === ")" && depth > 0) {
        depth -= 1;
        continue;
      }
    }
    if (depth === 0) result += chr;
  }
  return result;
}
function splitHeaderParameters(headerValue: string): string[] {
  const parts: string[] = [];
  let current = "";
  let inQuote = false;
  let escaped = false;
  for (let i = 0; i < headerValue.length; i += 1) {
    const chr = headerValue[i];
    if (escaped) {
      current += chr;
      escaped = false;
      continue;
    }
    if (chr === "\\") {
      escaped = true;
      current += chr;
      continue;
    }
    if (chr === '"') {
      inQuote = !inQuote;
      current += chr;
      continue;
    }
    if (!inQuote && chr === ";") {
      parts.push(current);
      current = "";
      continue;
    }
    current += chr;
  }
  if (current) parts.push(current);
  return parts;
}
function unquoteParamValue(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed
      .slice(1, -1)
      .replace(/\\(.)/g, "$1");
  }
  return trimmed;
}
function cleanDecodedFilename(value: string | null | undefined): string {
  if (typeof value !== "string") return "";
  let text = value.trim();
  if (!text) return "";
  const rfc2231Match = text.match(/^([a-z0-9_-]+)'[^']*'(.*)$/i);
  if (rfc2231Match) {
    const bytes = decodePercentBytes(rfc2231Match[2], true);
    text = getTextDecoder(rfc2231Match[1]).decode(bytes);
  }
  text = decodeRfc2047Words(text);
  return text.replace(/[\x00-\x1f\x7f]+/g, "").trim();
}
/**
 * Returns true when an attachment filename is missing, a generic placeholder,
 * contains un-decoded MIME tokens, or exhibits `?`/replacement-character loss.
 */
export function isDegradedAttachmentFilename(filename: string | null | undefined): boolean {
  if (typeof filename !== "string") return true;
  const trimmed = filename.trim();
  if (!trimmed) return true;
  if (trimmed.toLowerCase() === "attachment") return true;
  if (trimmed.includes("\uFFFD")) return true;
  if (UNDECODED_RFC2047_PATTERN.test(trimmed)) return true;
  if (UNDECODED_RFC2231_PREFIX_PATTERN.test(trimmed)) return true;
  if (QUESTION_MARK_RUN_PATTERN.test(trimmed)) return true;
  return false;
}
/**
 * Extracts and decodes an attachment filename from a `Content-Disposition` or
 * `Content-Type` MIME header, supporting RFC 2231/5987 continuations (`filename*=`,
 * `filename*0*=`, `filename*1=`) and RFC 2047 encoded-words.
 */
export function decodeMimeAttachmentHeaderFilename(
  headerValue: string | null | undefined,
  paramNames: readonly string[] = ["filename", "name"],
): string | null {
  if (typeof headerValue !== "string" || !headerValue.trim()) return null;
  const stripped = stripRfc822Comments(headerValue);
  const segments = splitHeaderParameters(stripped);
  const plainByParam = new Map<string, string>();
  const extendedByParam = new Map<
    string,
    { charset: string | null; parts: Array<{ seq: number; value: string; extended: boolean }> }
  >();

  for (const segment of segments) {
    const eqIndex = segment.indexOf("=");
    if (eqIndex < 0) continue;
    const rawKey = segment.slice(0, eqIndex).trim().toLowerCase();
    const rawValue = unquoteParamValue(segment.slice(eqIndex + 1));
    if (!rawKey) continue;

    const extMatch = rawKey.match(/^([^*]+)\*(?:(\d+)(\*?))?$/);
    if (!extMatch) {
      if (!plainByParam.has(rawKey)) {
        plainByParam.set(rawKey, rawValue);
      }
      continue;
    }

    const baseKey = extMatch[1];
    const hasSeq = extMatch[2] !== undefined;
    const seq = hasSeq ? Number(extMatch[2]) : 0;
    const isExtended = !hasSeq || extMatch[3] === "*";

    let entry = extendedByParam.get(baseKey);
    if (!entry) {
      entry = { charset: null, parts: [] };
      extendedByParam.set(baseKey, entry);
    }

    let partValue = rawValue;
    if (isExtended && seq === 0) {
      const charsetMatch = partValue.match(/^([^']*)'[^']*'(.*)$/);
      if (charsetMatch) {
        entry.charset = charsetMatch[1] || "utf-8";
        partValue = charsetMatch[2];
      }
    }
    entry.parts.push({ seq, value: partValue, extended: isExtended });
  }

  const candidates: string[] = [];
  for (const rawParam of paramNames) {
    const param = rawParam.toLowerCase();
    const ext = extendedByParam.get(param);
    if (ext && ext.parts.length > 0) {
      const sorted = [...ext.parts].sort((a, b) => a.seq - b.seq);
      const byteChunks = sorted.map((part) => decodePercentBytes(part.value, part.extended));
      const decoded = cleanDecodedFilename(
        getTextDecoder(ext.charset).decode(concatByteArrays(byteChunks)),
      );
      if (decoded) candidates.push(decoded);
    }

    const plain = plainByParam.get(param);
    if (plain !== undefined) {
      const decoded = cleanDecodedFilename(plain);
      if (decoded) candidates.push(decoded);
    }
  }

  for (const candidate of candidates) {
    if (!isDegradedAttachmentFilename(candidate)) {
      return candidate;
    }
  }
  return candidates[0] ?? null;
}
/**
 * Chooses the best available filename from decoded candidates, preferring any
 * non-degraded candidate over `?`-garbled or placeholder values.
 */
export function resolveAttachmentFilename(
  ...candidates: Array<string | null | undefined>
): string {
  const cleaned: string[] = [];
  for (const candidate of candidates) {
    const normalized = cleanDecodedFilename(candidate);
    if (normalized) cleaned.push(normalized);
  }
  for (const candidate of cleaned) {
    if (!isDegradedAttachmentFilename(candidate)) {
      return candidate;
    }
  }
  for (const candidate of cleaned) {
    if (candidate.toLowerCase() !== "attachment") {
      return candidate;
    }
  }
  return "attachment";
}
/**
 * Deduplicates attachment summaries for an email message.
 *
 * 1. Suppresses duplicates by internal `id` or `providerAttachmentId`.
 * 2. When a file has a stored version (with a `downloadUrl`), suppresses any
 *    empty placeholder records (lacking `downloadUrl`) for the same filename.
 * 3. Collapses duplicate empty placeholder records that share the same filename,
 *    contentType, and size.
 * 4. Deduplicates identical `downloadUrl`s.
 * 5. Upgrades a retained degraded filename if a suppressed duplicate has a clean one.
 */
export function uniqueEmailAttachments(
  attachments: EmailAttachmentSummary[],
): EmailAttachmentSummary[] {
  const seenProviderAttachments = new Map<string, EmailAttachmentSummary>();
  const seenIds = new Map<string, EmailAttachmentSummary>();
  const seenDownloadUrls = new Map<string, EmailAttachmentSummary>();
  const seenStoredFilenames = new Set<string>();

  for (const a of attachments) {
    if (a.downloadUrl) {
      seenStoredFilenames.add(a.filename);
    }
  }

  const seenSignatures = new Map<string, EmailAttachmentSummary>();

  function maybeUpgradeFilename(
    retained: EmailAttachmentSummary,
    candidate: EmailAttachmentSummary,
  ): void {
    if (
      isDegradedAttachmentFilename(retained.filename) &&
      !isDegradedAttachmentFilename(candidate.filename)
    ) {
      retained.filename = candidate.filename;
      if (retained.downloadUrl) {
        seenStoredFilenames.add(candidate.filename);
      }
    }
  }

  const result: EmailAttachmentSummary[] = [];

  for (const attachment of attachments) {
    const byId = seenIds.get(attachment.id);
    if (byId) {
      maybeUpgradeFilename(byId, attachment);
      continue;
    }

    if (attachment.providerAttachmentId) {
      const byProviderId = seenProviderAttachments.get(attachment.providerAttachmentId);
      if (byProviderId) {
        maybeUpgradeFilename(byProviderId, attachment);
        continue;
      }
    }

    if (attachment.downloadUrl) {
      const byUrl = seenDownloadUrls.get(attachment.downloadUrl);
      if (byUrl) {
        maybeUpgradeFilename(byUrl, attachment);
        continue;
      }
    } else {
      // If a version with a download link exists for this filename, suppress the empty placeholder
      if (seenStoredFilenames.has(attachment.filename)) continue;
      // Deduplicate multiple placeholder entries for the same filename/size/type
      const placeholderKey = `${attachment.filename}|${attachment.contentType}|${attachment.size ?? ""}|${attachment.contentId ?? ""}`;
      const bySig = seenSignatures.get(placeholderKey);
      if (bySig) {
        maybeUpgradeFilename(bySig, attachment);
        continue;
      }
    }

    const entry = { ...attachment };
    result.push(entry);
    seenIds.set(entry.id, entry);
    if (entry.providerAttachmentId) {
      seenProviderAttachments.set(entry.providerAttachmentId, entry);
    }
    if (entry.downloadUrl) {
      seenDownloadUrls.set(entry.downloadUrl, entry);
    } else {
      const placeholderKey = `${entry.filename}|${entry.contentType}|${entry.size ?? ""}|${entry.contentId ?? ""}`;
      seenSignatures.set(placeholderKey, entry);
    }
  }

  return result;
}
