import { requireUnambiguousLegacyAccount } from "./legacy-mail-account-policy";
import type { EmailConnectorSummary, EmailProvider, EmailSettingsSummary } from "@/lib/types";
import { getEmailDomain } from "./email-config";
import { buildAgentEmail, generateRouteKey, generateVerificationToken } from "./email-routing";
import { createSupabaseAdmin } from "./supabase-admin";
import { decryptSecret, encryptSecret, maskSecret } from "./secret-crypto";
import { revokeGmailOAuthToken } from "./gmail-oauth";
import { normalizeSmtpInput, verifySmtpCredentials, type SmtpCredentialInput } from "./smtp-relay";
import type { EmailConnectorRow, EmailRouteRow } from "./email-service-types";
export async function getEmailSettings(userId: string): Promise<EmailSettingsSummary> {
  const supabase = createSupabaseAdmin();
  const route = await ensureEmailRoute(userId);
  const { data, error } = await supabase
    .from("email_connectors")
    .select("*")
    .eq("user_id", userId)
    .order("provider", { ascending: true });

  if (error) {
    throw new Error(error.message);
  }

  return {
    route: summarizeRoute(route),
    connectors: ((data ?? []) as EmailConnectorRow[]).map(summarizeConnector)
  };
}
export async function upsertEmailConnector(userId: string, input: SmtpCredentialInput) {
  const supabase = createSupabaseAdmin();
  await ensureEmailRoute(userId);

  const normalized = normalizeSmtpInput(input);

  try {
    await verifySmtpCredentials(normalized);
  } catch (error) {
    await supabase.from("email_connectors").upsert(
      {
        user_id: userId,
        provider: normalized.provider,
        from_email: normalized.fromEmail,
        smtp_host: normalized.smtpHost,
        smtp_port: normalized.smtpPort,
        smtp_secure: normalized.smtpSecure,
        encrypted_smtp_username: encryptSecret(normalized.smtpUsername),
        encrypted_smtp_password: encryptSecret(normalized.smtpPassword),
        status: "verification_failed",
        last_error: error instanceof Error ? error.message : String(error),
        updated_at: new Date().toISOString()
      },
      { onConflict: "user_id,provider" }
    );
    throw error;
  }

  const { error } = await supabase.from("email_connectors").upsert(
    {
      user_id: userId,
      provider: normalized.provider,
      from_email: normalized.fromEmail,
      smtp_host: normalized.smtpHost,
      smtp_port: normalized.smtpPort,
      smtp_secure: normalized.smtpSecure,
      encrypted_smtp_username: encryptSecret(normalized.smtpUsername),
      encrypted_smtp_password: encryptSecret(normalized.smtpPassword),
      status: "configured",
      last_error: null,
      connected_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    },
    { onConflict: "user_id,provider" }
  );

  if (error) {
    throw new Error(error.message);
  }

  return getEmailSettings(userId);
}
export type GmailOAuthConnectorInput = {
  fromEmail: string;
  refreshToken: string;
  accessToken: string;
  expiresInSeconds: number;
  scope: string;
};
export async function upsertGmailOAuthConnector(userId: string, input: GmailOAuthConnectorInput) {
  const supabase = createSupabaseAdmin();
  await ensureEmailRoute(userId);

  const fromEmail = input.fromEmail.trim();
  const { error } = await supabase.from("email_connectors").upsert(
    {
      user_id: userId,
      provider: "gmail",
      from_email: fromEmail,
      smtp_host: "smtp.gmail.com",
      smtp_port: 465,
      smtp_secure: true,
      encrypted_smtp_username: null,
      encrypted_smtp_password: null,
      auth_method: "oauth",
      encrypted_oauth_refresh_token: encryptSecret(input.refreshToken),
      encrypted_oauth_access_token: encryptSecret(input.accessToken),
      oauth_access_token_expires_at: new Date(Date.now() + input.expiresInSeconds * 1000).toISOString(),
      oauth_granted_email: fromEmail,
      oauth_scopes: input.scope,
      status: "configured",
      last_error: null,
      gmail_last_sync_error: null,
      gmail_sync_failure_count: 0,
      gmail_sync_retry_after: null,
      connected_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    },
    { onConflict: "user_id,provider" }
  );

  if (error) {
    throw new Error(error.message);
  }

  return getEmailSettings(userId);
}
export async function deleteEmailConnector(userId: string, provider: EmailProvider) {
  const supabase = createSupabaseAdmin();

  if (provider === "gmail") {
    const { data } = await supabase
      .from("email_connectors")
      .select("*")
      .eq("user_id", userId)
      .eq("provider", provider)
      .maybeSingle();
    const connector = data as EmailConnectorRow | null;

    if (connector?.auth_method === "oauth" && connector.encrypted_oauth_refresh_token) {
      try {
        await revokeGmailOAuthToken(decryptSecret(connector.encrypted_oauth_refresh_token));
      } catch (error) {
        console.error("[email-service] gmail token revocation failed:", error instanceof Error ? error.message : String(error));
      }
    }
  }

  const { error } = await supabase.from("email_connectors").delete().eq("user_id", userId).eq("provider", provider);

  if (error) {
    throw new Error(error.message);
  }
}
export function summarizeRoute(route: EmailRouteRow) {
  return {
    agentEmail: route.agent_email,
    routeKey: route.route_key,
    forwardingVerified: route.forwarding_verified,
    verificationToken: route.verification_token
  };
}
function summarizeConnector(row: EmailConnectorRow): EmailConnectorSummary {
  const authMethod = row.auth_method === "oauth" ? "oauth" : "smtp";
  let username = "stored";

  if (authMethod === "oauth") {
    username = row.oauth_granted_email ?? row.from_email;
  } else {
    try {
      username = decryptSecret(row.encrypted_smtp_username ?? "");
    } catch {
      username = "unavailable";
    }
  }

  return {
    provider: row.provider,
    fromEmail: row.from_email,
    smtpHost: row.smtp_host,
    smtpPort: row.smtp_port,
    smtpUsername: maskSecret(username),
    authMethod,
    gmailSyncActionsBack: authMethod === "oauth" ? row.gmail_sync_actions_back === true : undefined,
    status: row.status,
    lastError: row.last_error ?? undefined,
    updatedAt: row.updated_at
  };
}
export async function ensureEmailRoute(userId: string): Promise<EmailRouteRow> {
  const supabase = createSupabaseAdmin();
  const existing = await supabase.from("email_routes").select("*").eq("user_id", userId).maybeSingle();

  if (existing.error) {
    throw new Error(existing.error.message);
  }

  if (existing.data) {
    return existing.data as EmailRouteRow;
  }

  const routeKey = generateRouteKey();
  const domain = getEmailDomain();
  const { data, error } = await supabase
    .from("email_routes")
    .insert({
      user_id: userId,
      route_key: routeKey,
      agent_email: buildAgentEmail(routeKey, domain),
      verification_token: generateVerificationToken()
    })
    .select("*")
    .single();

  if (error) {
    throw new Error(error.message);
  }

  return data as EmailRouteRow;
}
export async function findRouteByKey(routeKey: string) {
  const supabase = createSupabaseAdmin();
  const { data, error } = await supabase.from("email_routes").select("*").eq("route_key", routeKey).maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return data as EmailRouteRow | null;
}
export async function getFirstConfiguredConnector(userId: string) {
  await requireUnambiguousLegacyAccount(userId);
  const supabase = createSupabaseAdmin();
  const { data, error } = await supabase
    .from("email_connectors")
    .select("*")
    .eq("user_id", userId)
    .eq("status", "configured")
    .order("provider", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return data as EmailConnectorRow | null;
}
export async function getConnector(userId: string, provider: EmailProvider) {
  await requireUnambiguousLegacyAccount(userId, provider);
  const supabase = createSupabaseAdmin();
  const { data, error } = await supabase
    .from("email_connectors")
    .select("*")
    .eq("user_id", userId)
    .eq("provider", provider)
    .eq("status", "configured")
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return data as EmailConnectorRow | null;
}
export async function getFirstConfiguredConnectorForUser(userId: string) {
  await requireUnambiguousLegacyAccount(userId);
  const supabase = createSupabaseAdmin();
  const { data, error } = await supabase
    .from("email_connectors")
    .select("*")
    .eq("user_id", userId)
    .eq("status", "configured")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return data as EmailConnectorRow | null;
}
