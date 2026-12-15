import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { EmailServiceConfigError, type EmailServerEnv } from "./email-config";
const algorithm = "aes-256-gcm";
// GCM tags are 16 bytes. Decryption must insist on that length: given a
// shorter tag, Node checks only that many bytes, which makes forgery easier.
const authTagLength = 16;
export function encryptSecret(value: string, env: EmailServerEnv = process.env) {
  const key = readEncryptionKey(env);
  const iv = randomBytes(12);
  const cipher = createCipheriv(algorithm, key, iv, { authTagLength });
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return ["v1", iv.toString("base64"), tag.toString("base64"), encrypted.toString("base64")].join(":");
}
export function decryptSecret(value: string, env: EmailServerEnv = process.env) {
  const [version, ivRaw, tagRaw, encryptedRaw] = value.split(":");

  if (version !== "v1" || !ivRaw || !tagRaw || !encryptedRaw) {
    throw new Error("Unsupported encrypted secret format.");
  }

  const decipher = createDecipheriv(algorithm, readEncryptionKey(env), Buffer.from(ivRaw, "base64"), { authTagLength });
  decipher.setAuthTag(Buffer.from(tagRaw, "base64"));

  return Buffer.concat([decipher.update(Buffer.from(encryptedRaw, "base64")), decipher.final()]).toString("utf8");
}
export function maskSecret(value: string) {
  if (value.length <= 4) {
    return "****";
  }

  return `${value.slice(0, 2)}****${value.slice(-2)}`;
}
function readEncryptionKey(env: EmailServerEnv) {
  const raw = env.ALBARQUE_ENCRYPTION_KEY?.trim();

  if (!raw) {
    throw new EmailServiceConfigError("ALBARQUE_ENCRYPTION_KEY is required for SMTP credential storage.");
  }

  const candidates = [Buffer.from(raw, "base64"), Buffer.from(raw)];

  if (/^[a-f0-9]{64}$/i.test(raw)) {
    candidates.unshift(Buffer.from(raw, "hex"));
  }
  const key = candidates.find((candidate) => candidate.length === 32);

  if (!key) {
    throw new EmailServiceConfigError("ALBARQUE_ENCRYPTION_KEY must decode to exactly 32 bytes.");
  }

  return key;
}
