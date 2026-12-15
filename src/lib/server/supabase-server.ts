import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import type { User } from "@supabase/supabase-js";
import { EmailServiceConfigError, type EmailServerEnv } from "./email-config";
import { userFromClaims, verifySessionToken } from "./session-token";
import { localUser } from "@/lib/local-user";
import { createLocalSupabaseClient, isLocalDatabaseEnabled } from "./local-db/client";
function requirePublicSupabaseEnv(env: EmailServerEnv = process.env) {
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    throw new EmailServiceConfigError("NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY are required for authentication.");
  }

  return {
    url: env.NEXT_PUBLIC_SUPABASE_URL,
    anonKey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  };
}
export async function createSupabaseServerClient() {
  // Local mode: the caller is the local user, with row-level security as before.
  if (isLocalDatabaseEnabled()) return createLocalSupabaseClient("user");
  const { url, anonKey } = requirePublicSupabaseEnv();
  const cookieStore = await cookies();

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Server Components cannot write cookies; Route Handlers can.
        }
      }
    }
  });
}
function createSupabaseBearerClient() {
  const { url, anonKey } = requirePublicSupabaseEnv();

  return createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    }
  });
}
class AuthRequiredError extends Error {
  constructor() {
    super("Authentication required.");
    this.name = "AuthRequiredError";
  }
}
class AuthUnavailableError extends Error {
  constructor() {
    super("Sign-in verification is temporarily unavailable. Please try again shortly.");
    this.name = "AuthUnavailableError";
  }
}
function verifyAal2AccessTokenLocally(token: string): User | null {
  const secret = process.env.SUPABASE_JWT_SECRET;
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!secret || !base) return null;
  const claims = verifySessionToken(token, { secret, issuer: `${base.replace(/\/+$/, "")}/auth/v1` });
  return claims?.aal === "aal2" ? userFromClaims(claims) : null;
}
export type RequireAuthenticatedUserOptions = {
  /**
   * Accept a locally verified AAL2 token for reads only, until the token expires.
   * Lower assurance needs a fresh factor check because enrollment can change.
   */
  localCheck?: boolean;
};
export async function requireAuthenticatedUser(request?: Request, options: RequireAuthenticatedUserOptions = {}): Promise<User> {
  // Local mode has one user and no sign-in. Keeping other local processes out
  // of the server is the desktop shell's job (4d).
  if (isLocalDatabaseEnabled()) return localUser();
  const bearerToken = getBearerAccessToken(request);

  if (bearerToken && options.localCheck) {
    const local = verifyAal2AccessTokenLocally(bearerToken);
    if (local) return local;
  }

  const supabase = bearerToken ? createSupabaseBearerClient() : await createSupabaseServerClient();
  let token = bearerToken;
  if (!token) {
    // Cookie session data is untrusted. Use it only to select the exact token
    // that will be verified locally or passed to the provider.
    const { data, error } = await withTransientSupabaseRetry(() => supabase.auth.getSession());
    const accessToken = data.session?.access_token;
    if (error || typeof accessToken !== "string" || !accessToken) throw new AuthRequiredError();
    token = accessToken;
    if (options.localCheck) {
      const local = verifyAal2AccessTokenLocally(token);
      if (local) return local;
    }
  }

  const { data, error } = await withTransientSupabaseRetry(() => supabase.auth.getUser(token));
  if (error || !data.user) throw new AuthRequiredError();

  // GoTrue verified this exact JWT and returned the user's current factors.
  // An omitted factor list means no factors; an omitted AAL is treated as AAL1.
  const aal = getVerifiedTokenAssurance(token, data.user.id);
  if (aal !== "aal2" && data.user.factors?.some((factor) => factor.status === "verified")) {
    throw new AuthRequiredError();
  }
  return data.user;
}
function getVerifiedTokenAssurance(token: string, userId: string): "aal1" | "aal2" {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
    if (payload.sub === userId) {
      if (payload.aal === "aal2") return "aal2";
      if (payload.aal === "aal1" || payload.aal === undefined) return "aal1";
    }
  } catch {
    // No usable claims for the provider-verified user.
  }
  throw new AuthRequiredError();
}
function getBearerAccessToken(request?: Request) {
  const authorization = request?.headers.get("authorization")?.trim();
  if (!authorization) return undefined;

  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  const token = match?.[1]?.trim();

  return token || undefined;
}
export function authApiErrorResponse(error: unknown) {
  if (error instanceof AuthUnavailableError) {
    return { status: 503, body: { error: error.message } };
  }

  if (error instanceof AuthRequiredError) {
    return {
      status: 401,
      body: { error: error.message }
    };
  }


  if (error instanceof EmailServiceConfigError) {
    return {
      status: 503,
      body: {
        setupRequired: true,
        error: error.message
      }
    };
  }

  return undefined;
}
type SupabaseAuthFailure = { name?: string; message?: string; status?: number };
type SupabaseRetryResult = { error?: SupabaseAuthFailure | null };
async function withTransientSupabaseRetry<T extends SupabaseRetryResult>(
  run: () => PromiseLike<T>,
  attempts = 3
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const result = await run();
      if (!isTransientSupabaseError(result.error)) return result;
    } catch (error) {
      if (!isTransientSupabaseError(error as SupabaseAuthFailure | null)) throw error;
    }

    if (attempt >= attempts) throw new AuthUnavailableError();
    await new Promise((resolveDelay) => setTimeout(resolveDelay, attempt * 500));
  }
}
function isTransientSupabaseError(error?: SupabaseAuthFailure | null) {
  return Boolean(error && (
    error.name === "AuthRetryableFetchError" ||
    (error.status !== undefined && error.status >= 500 && error.status < 600) ||
    /fetch failed|connect timeout|und_err_connect_timeout|network/i.test(error.message ?? "")
  ));
}
