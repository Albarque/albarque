import { createHmac, timingSafeEqual } from "node:crypto";
import type { User } from "@supabase/supabase-js";
/**
 * Local check of a Supabase access token, so a read need not ask the auth service who the caller is.
 *
 * It accepts only HS256 tokens signed with the project's JWT secret and meant for signed-in
 * people. Anything else returns null, and the caller falls back to the auth service, which stays
 * the authority. A token revoked at the service therefore still verifies here until it expires
 * (`JWT_EXPIRY`, one hour); the caller must not use this for changes to data.
 */

export type SessionClaims = {
  sub: string;
  exp: number;
  aud?: string | string[];
  iss?: string;
  nbf?: number;
  role?: string;
  aal?: unknown;
  email?: string;
  phone?: string;
  is_anonymous?: boolean;
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
};
export type SessionTokenOptions = {
  secret: string;
  /** The auth service issuer, for example `https://supabase.example.com/auth/v1`. */
  issuer: string;
  /** Epoch seconds; injectable for tests. */
  now?: number;
  /** Allowed clock difference in seconds. */
  leeway?: number;
};
function decode(part: string) {
  return Buffer.from(part, "base64url");
}
function json(part: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(decode(part).toString("utf8")) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}
export function verifySessionToken(token: string, { secret, issuer, now = Math.floor(Date.now() / 1000), leeway = 5 }: SessionTokenOptions): SessionClaims | null {
  if (!secret) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some(part => !part)) return null;
  const [header, payload, signature] = parts;
  const head = json(header);
  if (!head || head.alg !== "HS256") return null;
  const expected = createHmac("sha256", secret).update(`${header}.${payload}`).digest();
  const given = decode(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const claims = json(payload);
  if (!claims) return null;
  if (typeof claims.sub !== "string" || !claims.sub) return null;
  if (typeof claims.exp !== "number" || claims.exp + leeway <= now) return null;
  if (claims.nbf !== undefined && (typeof claims.nbf !== "number" || claims.nbf - leeway > now)) return null;
  if (claims.iss !== issuer) return null;
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audience.includes("authenticated") || claims.role !== "authenticated") return null;
  return claims as unknown as SessionClaims;
}
/** The part of a Supabase user that a token carries. Fields only the auth service knows are left empty. */
export function userFromClaims(claims: SessionClaims): User {
  return {
    id: claims.sub,
    aud: "authenticated",
    role: "authenticated",
    email: claims.email,
    phone: claims.phone,
    is_anonymous: claims.is_anonymous === true,
    app_metadata: claims.app_metadata ?? {},
    user_metadata: claims.user_metadata ?? {},
    created_at: "",
  } as User;
}
