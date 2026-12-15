import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { EmailServerEnv } from "./email-config";
import { decryptSecret, encryptSecret } from "./secret-crypto";
const ALGORITHM = "aes-256-gcm";
// GCM tags are 16 bytes. Decryption must insist on that length: given a
// shorter tag, Node checks only that many bytes, which makes forgery easier.
const AUTH_TAG_LENGTH = 16;
const PREFIX = "om_enc:v1:";
/** Generates a random 256-bit per-user Data Encryption Key (DEK) encoded as base64url. */
export function generateUserDataKey(): string {
  return randomBytes(32).toString("base64url");
}
/** Wraps a per-user DEK using the server's master ALBARQUE_ENCRYPTION_KEY. */
export function wrapUserDataKey(dekBase64Url: string, env: EmailServerEnv = process.env): string {
  const dek = Buffer.from(dekBase64Url, "base64url");
  if (dek.length !== 32) {
    throw new Error("User data encryption key must be exactly 32 bytes.");
  }
  return encryptSecret(dekBase64Url, env);
}
/** Unwraps a stored per-user DEK using the server's master ALBARQUE_ENCRYPTION_KEY. */
export function unwrapUserDataKey(wrappedDek: string, env: EmailServerEnv = process.env): Buffer {
  const dekBase64Url = decryptSecret(wrappedDek, env);
  const dek = Buffer.from(dekBase64Url, "base64url");
  if (dek.length !== 32) {
    throw new Error("Unwrapped user data encryption key is invalid.");
  }
  return dek;
}
/** Encrypts a user-owned content field (e.g., email body, draft, note) with a 32-byte DEK. */
export function encryptContentField(plaintext: string, dek: Buffer): string {
  if (dek.length !== 32) {
    throw new Error("Content encryption key must be 32 bytes.");
  }
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, dek, iv, { authTagLength: AUTH_TAG_LENGTH });
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64url")}:${tag.toString("base64url")}:${encrypted.toString("base64url")}`;
}
/**
 * Decrypts a content field encrypted by `encryptContentField`, or returns
 * legacy plaintext values unchanged when no envelope prefix is present.
 */
export function decryptContentField(stored: string, dek: Buffer): string {
  if (!stored.startsWith(PREFIX)) {
    return stored;
  }
  if (dek.length !== 32) {
    throw new Error("Content decryption key must be 32 bytes.");
  }
  const rest = stored.slice(PREFIX.length);
  const [ivRaw, tagRaw, cipherRaw] = rest.split(":");
  if (!ivRaw || !tagRaw || !cipherRaw) {
    throw new Error("Malformed encrypted content envelope.");
  }
  const decipher = createDecipheriv(ALGORITHM, dek, Buffer.from(ivRaw, "base64url"), {
    authTagLength: AUTH_TAG_LENGTH,
  });
  decipher.setAuthTag(Buffer.from(tagRaw, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(cipherRaw, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}
