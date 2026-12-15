import type { Database } from "@/lib/supabase/database.types";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseEnv } from "./email-config";
import { createLocalSupabaseClient, isLocalDatabaseEnabled } from "./local-db/client";
export function createSupabaseAdmin(options: { typed: true }): SupabaseClient<Database>;
export function createSupabaseAdmin(options?: { signal: AbortSignal }): SupabaseClient;
export function createSupabaseAdmin(options?: { typed: true } | { signal: AbortSignal }) {
  // The embedded database answers in-process; there is no server or key.
  if (isLocalDatabaseEnabled()) return createLocalSupabaseClient("service_role");

  const { url, serviceRoleKey } = requireSupabaseEnv();

  const signal = options && "signal" in options ? options.signal : undefined;
  return createClient<Database>(url, serviceRoleKey, {
    // Storage upload does not accept fetch options in storage-js 2.106.1.
    ...(signal && { global: { fetch: (input, init) => fetch(input, { ...init, signal }) } }),
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  });
}
export async function createConfirmedAlphaUser(email: string, password: string, supabase: SupabaseClient = createSupabaseAdmin()) {
  const { data, error } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true
  });

  if (error || !data.user) {
    throw new Error(error?.message ?? "Unable to create alpha user.");
  }

  await supabase.from("profiles").upsert({
    user_id: data.user.id,
    display_name: email
  });

  return data.user;
}
export async function deleteConfirmedAlphaUser(userId: string, supabase: SupabaseClient = createSupabaseAdmin()) {
  const { error } = await supabase.auth.admin.deleteUser(userId);

  if (error) {
    throw new Error(error.message);
  }
}
