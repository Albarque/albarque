export class EmailServiceConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailServiceConfigError";
  }
}
export class DraftingUnavailableError extends Error {
  readonly cause: unknown;
  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "DraftingUnavailableError";
    this.cause = cause;
  }
}
export function welcomeEmailMode(env: EmailServerEnv = process.env): "draft" | "send" {
  return env.ALBARQUE_WELCOME_EMAIL_MODE === "send" ? "send" : "draft";
}
export type EmailServerEnv = {
  [key: string]: string | undefined;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  ALBARQUE_EMAIL_DOMAIN?: string;
  ALBARQUE_ENCRYPTION_KEY?: string;
  RESEND_API_KEY?: string;
  RESEND_RECEIVING_API_KEY?: string;
  RESEND_WEBHOOK_SECRET?: string;
  ALBARQUE_RESEND_FROM_EMAIL?: string;
  ALBARQUE_PRIVACY_CONTACT_EMAIL?: string;
  ALBARQUE_SUPPORT_CONTACT_EMAIL?: string;
  ALBARQUE_WELCOME_EMAIL_MODE?: string;
  EMAIL_ATTACHMENT_TEXT_MAX_BYTES?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
};
export function getEmailDomain(env: EmailServerEnv = process.env) {
  return env.ALBARQUE_EMAIL_DOMAIN?.trim() || "albarque.com";
}
export function getAttachmentTextLimit(env: EmailServerEnv = process.env) {
  const parsed = Number(env.EMAIL_ATTACHMENT_TEXT_MAX_BYTES ?? 262_144);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 262_144;
}
export function requireSupabaseEnv(env: EmailServerEnv = process.env) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new EmailServiceConfigError("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required for email connector APIs.");
  }

  return {
    url: env.SUPABASE_URL,
    serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY
  };
}
export function requireResendEnv(env: EmailServerEnv = process.env) {
  if (!env.RESEND_API_KEY || !env.RESEND_WEBHOOK_SECRET) {
    throw new EmailServiceConfigError("RESEND_API_KEY and RESEND_WEBHOOK_SECRET are required for Resend email webhooks.");
  }

  return {
    apiKey: env.RESEND_API_KEY,
    receivingApiKey: env.RESEND_RECEIVING_API_KEY?.trim() || env.RESEND_API_KEY,
    webhookSecret: env.RESEND_WEBHOOK_SECRET
  };
}
export function getResendFromEmail(env: EmailServerEnv = process.env) {
  return env.ALBARQUE_RESEND_FROM_EMAIL?.trim() || `Albarque <manager@${getEmailDomain(env)}>`;
}
export function requireGoogleOAuthEnv(env: EmailServerEnv = process.env) {
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();

  if (!clientId || !clientSecret) {
    throw new EmailServiceConfigError("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required for Gmail OAuth connectors.");
  }

  return { clientId, clientSecret };
}
