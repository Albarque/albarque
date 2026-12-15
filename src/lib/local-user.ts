import type { User } from "@supabase/supabase-js";
export const LOCAL_USER_ID = "00000000-0000-4000-8000-000000000001";
/** Placeholder address; `.invalid` is reserved and never routes mail. */
export const LOCAL_USER_EMAIL = "you@albarque.invalid";
const LOCAL_USER_CREATED_AT = "2026-01-01T00:00:00.000Z";
/**
 * True in a local build. The browser bundle reads the value inlined at build
 * time from `ALBARQUE_DATABASE=local` (see next.config.mjs); the server reads
 * the variable itself.
 */
export function isLocalMode() {
  // Literal references: Next.js only inlines `process.env.NEXT_PUBLIC_*` written out in full.
  return process.env.NEXT_PUBLIC_ALBARQUE_LOCAL === "1" || process.env.ALBARQUE_DATABASE === "local";
}
export function localUser(): User {
  return {
    id: LOCAL_USER_ID,
    aud: "authenticated",
    role: "authenticated",
    email: LOCAL_USER_EMAIL,
    app_metadata: { provider: "local", providers: ["local"] },
    user_metadata: {},
    created_at: LOCAL_USER_CREATED_AT,
    updated_at: LOCAL_USER_CREATED_AT
  };
}
