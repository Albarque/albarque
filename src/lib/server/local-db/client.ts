import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { LOCAL_USER_ID, localUser } from "@/lib/local-user";
import { handlePostgrestRequest, type PostgrestDatabase } from "./postgrest/handler";
import { ensureLocalUser, getLocalDatabase } from "./database";
import { handleStorageRequest, localFilesDir, type StorageOptions } from "./storage";
/** Base URL for local clients. Nothing listens here; requests never leave the process. */
export const LOCAL_SUPABASE_URL = "http://albarque.local";
function base64url(value: string) {
  return Buffer.from(value, "utf8").toString("base64url");
}
/** An unsigned token in the shape supabase-js expects, naming a database role. */
export function localRoleToken(claims: Record<string, unknown>) {
  return `${base64url(JSON.stringify({ alg: "none", typ: "JWT" }))}.${base64url(JSON.stringify(claims))}.`;
}
export const LOCAL_SERVICE_ROLE_KEY = localRoleToken({ role: "service_role", iss: "albarque-local" });
/** The local user's token: requests made with it run as `authenticated`, so row-level security applies. */
export const LOCAL_USER_TOKEN = localRoleToken({
  role: "authenticated",
  aud: "authenticated",
  sub: LOCAL_USER_ID,
  iss: "albarque-local"
});
export function isLocalDatabaseEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.ALBARQUE_DATABASE === "local";
}
type LocalDatabaseSource = () => Promise<PostgrestDatabase & { pg?: Parameters<typeof ensureLocalUser>[0] }>;
function json(status: number, body: unknown) {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}
/**
 * The few auth endpoints the server calls. There is one user and no sign-in:
 * `getUser` names it, and deleting it (account erasure) removes the user's
 * data and starts a fresh, empty user with the same ID.
 */
async function handleAuthRequest(database: LocalDatabaseSource, request: Request, pathname: string) {
  if (request.method === "GET" && pathname === "/auth/v1/user") return json(200, localUser());
  const deleteMatch = /^\/auth\/v1\/admin\/users\/([^/]+)$/.exec(pathname);
  if (request.method === "DELETE" && deleteMatch) {
    const id = decodeURIComponent(deleteMatch[1]);
    if (id !== LOCAL_USER_ID) return json(404, { code: 404, error_code: "user_not_found", msg: "User not found" });
    const db = await database();
    await db.transaction(async (tx) => {
      await tx.query("delete from auth.users where id = $1", [id]);
    });
    if (db.pg) await ensureLocalUser(db.pg);
    return json(200, {});
  }
  return undefined;
}
export function createLocalFetch(
  database: LocalDatabaseSource = getLocalDatabase,
  storage: StorageOptions = { filesDir: () => localFilesDir() }
): typeof fetch {
  return async (input, init) => {
    const request = input instanceof Request ? new Request(input, init) : new Request(String(input), init);
    const url = new URL(request.url);
    if (url.pathname.startsWith("/rest/v1/")) return handlePostgrestRequest(await database(), request);
    if (url.pathname.startsWith("/auth/v1/")) {
      const response = await handleAuthRequest(database, request, url.pathname);
      if (response) return response;
    }
    if (url.pathname.startsWith("/storage/v1/")) {
      const response = await handleStorageRequest(await database(), storage, request, url);
      if (response) return response;
    }
    // Live updates reach the browser through /api/changes, not a realtime socket.
    return json(501, { message: `The local database does not serve ${url.pathname}` });
  };
}
/** The app route that serves signed local file links to the browser. */
export const LOCAL_FILES_ROUTE = "/api/local-files";
const LOCAL_SIGNED_PREFIX = `${LOCAL_SUPABASE_URL}/storage/v1/object/sign/`;
/**
 * A signed storage link as the browser should load it. Local links name a
 * host that doesn't exist, so they become a path on the app itself.
 */
export function browserUrlForSignedFile(url: string) {
  return url.startsWith(LOCAL_SIGNED_PREFIX) ? `${LOCAL_FILES_ROUTE}/${url.slice(LOCAL_SIGNED_PREFIX.length)}` : url;
}
/** Fetches a signed storage link from the server, answering local links in-process. */
export function fetchSignedFile(url: string, init?: RequestInit) {
  return url.startsWith(LOCAL_SIGNED_PREFIX) ? createLocalFetch()(url, init) : fetch(url, init);
}
/**
 * A supabase-js client on the local database. `service_role` bypasses
 * row-level security, as the hosted admin client did; `user` runs as the
 * local user under it.
 */
export function createLocalSupabaseClient(role: "service_role" | "user", database?: LocalDatabaseSource): SupabaseClient<Database> {
  const token = role === "service_role" ? LOCAL_SERVICE_ROLE_KEY : LOCAL_USER_TOKEN;
  return createClient<Database>(LOCAL_SUPABASE_URL, token, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: createLocalFetch(database), headers: { Authorization: `Bearer ${token}` } }
  });
}
