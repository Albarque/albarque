import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Queryable } from "./postgrest/types";
import { isInlineViewableType } from "@/lib/email-inline-types";
export type StorageDatabase = { transaction<T>(work: (tx: Queryable) => Promise<T>): Promise<T> };
export type StorageOptions = { filesDir: () => string };
type Bucket = { id: string; file_size_limit: number | string | null; allowed_mime_types: string[] | null };
type ObjectRow = { id: string; bucket_id: string; name: string; metadata: { mimetype?: string; size?: number } | null };
/** The files folder inside the user's data directory. */
export function localFilesDir(dataDir = process.env.ALBARQUE_DATA_DIR) {
  if (!dataDir) throw new Error("ALBARQUE_DATA_DIR is not set; local files need a data folder.");
  return path.join(dataDir, "files");
}
function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
function storageError(status: number, error: string, message: string) {
  return json(status, { statusCode: String(status), error, message });
}
const notFound = () => storageError(404, "not_found", "Object not found");
/**
 * Object names come from the server's own code, but they still decide a file
 * path, so anything that could leave the bucket folder is refused.
 */
export function safeObjectName(name: string) {
  if (!name || name.length > 1024 || name.includes("\\") || name.includes("\0")) return null;
  const parts = name.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) return null;
  return name;
}
function filePath(root: string, bucket: string, name: string) {
  const bucketDir = path.resolve(root, bucket);
  const target = path.resolve(bucketDir, ...name.split("/"));
  if (!target.startsWith(bucketDir + path.sep)) throw new Error("STORAGE_PATH_OUTSIDE_BUCKET");
  return target;
}
async function query<T>(db: StorageDatabase, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx) => (await tx.query<T>(sql, params)).rows);
}
async function bucketById(db: StorageDatabase, id: string) {
  const rows = await query<Bucket>(db, "select id, file_size_limit, allowed_mime_types from storage.buckets where id = $1", [id]);
  return rows[0];
}
async function objectRow(db: StorageDatabase, bucket: string, name: string) {
  const rows = await query<ObjectRow>(db, "select id, bucket_id, name, metadata from storage.objects where bucket_id = $1 and name = $2", [bucket, name]);
  return rows[0];
}
/** Reads the uploaded bytes: a raw body (what the server sends) or a multipart form. */
async function uploadBody(request: Request) {
  const type = request.headers.get("content-type") ?? "";
  if (type.startsWith("multipart/form-data")) {
    const form = await request.formData();
    for (const value of form.values()) {
      if (typeof value !== "string") return { bytes: Buffer.from(await value.arrayBuffer()), contentType: value.type || "application/octet-stream" };
    }
    return null;
  }
  return { bytes: Buffer.from(await request.arrayBuffer()), contentType: type.split(";")[0].trim() || "application/octet-stream" };
}
function mimeAllowed(allowed: string[] | null, contentType: string) {
  if (!allowed?.length) return true;
  return allowed.some((pattern) => pattern === contentType || (pattern.endsWith("/*") && contentType.startsWith(pattern.slice(0, -1))));
}
async function writeAtomically(target: string, bytes: Buffer) {
  await mkdir(path.dirname(target), { recursive: true });
  const temporary = `${target}.${randomBytes(6).toString("hex")}.part`;
  await writeFile(temporary, bytes);
  await rename(temporary, target);
}
async function upload(db: StorageDatabase, root: string, request: Request, bucketId: string, name: string) {
  const bucket = await bucketById(db, bucketId);
  if (!bucket) return storageError(404, "Bucket not found", "Bucket not found");
  const body = await uploadBody(request);
  if (!body) return storageError(400, "invalid_request", "No file was sent");
  const limit = bucket.file_size_limit === null ? null : Number(bucket.file_size_limit);
  if (limit !== null && body.bytes.length > limit) return storageError(413, "Payload too large", "The object exceeded the maximum allowed size");
  if (!mimeAllowed(bucket.allowed_mime_types, body.contentType)) return storageError(415, "invalid_mime_type", `mime type ${body.contentType} is not supported`);
  // PUT replaces a file; POST replaces only with x-upsert.
  const replace = request.method === "PUT" || request.headers.get("x-upsert") === "true";
  const metadata = JSON.stringify({ mimetype: body.contentType, size: body.bytes.length });
  const target = filePath(root, bucketId, name);
  if (replace) {
    await writeAtomically(target, body.bytes);
    const [row] = await query<{ id: string }>(db, `insert into storage.objects (bucket_id, name, metadata) values ($1, $2, $3::jsonb)
      on conflict (bucket_id, name) do update set metadata = excluded.metadata, updated_at = now() returning id`, [bucketId, name, metadata]);
    return json(200, { Id: row.id, Key: `${bucketId}/${name}` });
  }
  // Claim the name first, so two uploads to one name can't both write the file.
  const [row] = await query<{ id: string }>(db, `insert into storage.objects (bucket_id, name, metadata) values ($1, $2, $3::jsonb)
    on conflict (bucket_id, name) do nothing returning id`, [bucketId, name, metadata]);
  if (!row) return storageError(409, "Duplicate", "The resource already exists");
  try {
    await writeAtomically(target, body.bytes);
  } catch (error) {
    await query(db, "delete from storage.objects where id = $1", [row.id]);
    throw error;
  }
  return json(200, { Id: row.id, Key: `${bucketId}/${name}` });
}
async function serveFile(db: StorageDatabase, root: string, bucket: string, name: string, download?: string | null) {
  const row = await objectRow(db, bucket, name);
  if (!row) return notFound();
  let bytes: Buffer;
  try {
    bytes = await readFile(filePath(root, bucket, name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return notFound();
    throw error;
  }
  const mimetype = row.metadata?.mimetype || "application/octet-stream";
  const viewable = isInlineViewableType(mimetype);
  const headers: Record<string, string> = {
    "Content-Type": mimetype,
    "Content-Length": String(bytes.length),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff"
  };
  // Chromium's PDF viewer will not load in a sandboxed document, so PDF keeps its default policy.
  if (mimetype.toLowerCase().split(";", 1)[0]?.trim() !== "application/pdf")
    headers["Content-Security-Policy"] = "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'";
  // Files are served from the app's own origin: anything but an image or PDF is always downloaded,
  // so a sender's HTML or SVG can never open as a page here.
  if ((download !== undefined && download !== null) || !viewable) {
    const filename = (download || name.split("/").at(-1) || "file").replace(/[\x00-\x1f\x7f/\\]/g, "_");
    const fallback = filename.replace(/[^\x20-\x7e]|[";]/g, "_");
    headers["Content-Disposition"] = `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
  }
  return new Response(new Uint8Array(bytes), { status: 200, headers });
}
async function remove(db: StorageDatabase, root: string, request: Request, bucket: string) {
  const body = await request.json().catch(() => null) as { prefixes?: unknown } | null;
  if (!body || !Array.isArray(body.prefixes) || body.prefixes.some((name) => typeof name !== "string")) {
    return storageError(400, "invalid_request", "prefixes must be a list of object names");
  }
  const names = (body.prefixes as string[]).map(safeObjectName).filter((name): name is string => name !== null);
  if (!names.length) return json(200, []);
  const rows = await query<ObjectRow & { created_at: string; updated_at: string }>(db,
    "delete from storage.objects where bucket_id = $1 and name = any($2::text[]) returning id, bucket_id, name, metadata, created_at, updated_at",
    [bucket, names]);
  for (const row of rows) await rm(filePath(root, bucket, row.name), { force: true });
  return json(200, rows);
}
// Signed links. The key lives only in this process, so links stop working
// when the app restarts, well within their usual expiry of minutes.
type SigningGlobal = typeof globalThis & { __albarqueStorageSigningKey?: Buffer };
function signingKey() {
  const store = globalThis as SigningGlobal;
  store.__albarqueStorageSigningKey ??= randomBytes(32);
  return store.__albarqueStorageSigningKey;
}
function mac(payload: string) {
  return createHmac("sha256", signingKey()).update(payload).digest("base64url");
}
export function signObject(bucket: string, name: string, expiresInSeconds: number, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ b: bucket, n: name, e: now + expiresInSeconds * 1000 })).toString("base64url");
  return `${payload}.${mac(payload)}`;
}
export function verifySignedObject(token: string, bucket: string, name: string, now = Date.now()) {
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return false;
  const expected = Buffer.from(mac(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { b?: unknown; n?: unknown; e?: unknown };
    return claims.b === bucket && claims.n === name && typeof claims.e === "number" && claims.e > now;
  } catch {
    return false;
  }
}
function expiry(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.min(value, 7 * 24 * 3600) : null;
}
const signedPath = (bucket: string, name: string, token: string) => `/object/sign/${bucket}/${name}?token=${token}`;
async function sign(db: StorageDatabase, request: Request, bucket: string, name: string | null) {
  const body = await request.json().catch(() => null) as { expiresIn?: unknown; paths?: unknown } | null;
  const expiresIn = expiry(body?.expiresIn);
  if (!expiresIn) return storageError(400, "invalid_request", "expiresIn must be a positive number of seconds");
  if (name !== null) {
    if (!await objectRow(db, bucket, name)) return notFound();
    return json(200, { signedURL: signedPath(bucket, name, signObject(bucket, name, expiresIn)) });
  }
  if (!Array.isArray(body?.paths)) return storageError(400, "invalid_request", "paths must be a list of object names");
  const results = [];
  for (const raw of body.paths as unknown[]) {
    const objectName = typeof raw === "string" ? safeObjectName(raw) : null;
    const exists = objectName !== null && await objectRow(db, bucket, objectName);
    results.push(exists
      ? { path: raw, signedURL: signedPath(bucket, objectName, signObject(bucket, objectName, expiresIn)), error: null }
      : { path: raw, signedURL: null, error: "Either the object does not exist or you do not have access to it" });
  }
  return json(200, results);
}
/**
 * storage-js encodes the download name into the query and then encodes the
 * whole link again, so one decode by URLSearchParams leaves it encoded once.
 */
function downloadName(value: string | null) {
  if (value === null) return null;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
/** Splits `bucket/name/with/slashes` from the URL path; null when it is unusable. */
function bucketAndName(rest: string) {
  const parts = rest.split("/");
  let decoded: string[];
  try {
    decoded = parts.map((part) => decodeURIComponent(part));
  } catch {
    return null;
  }
  const [bucket, ...nameParts] = decoded;
  if (!bucket || !/^[a-z0-9][a-z0-9-]*$/.test(bucket)) return null;
  const name = nameParts.length ? safeObjectName(nameParts.join("/")) : null;
  return { bucket, name, hasName: nameParts.length > 0 };
}
/** Answers `/storage/v1/...` requests; undefined for paths it doesn't serve. */
export async function handleStorageRequest(db: StorageDatabase, options: StorageOptions, request: Request, url: URL) {
  const pathname = url.pathname.slice("/storage/v1".length);
  const signMatch = /^\/object\/sign\/(.+)$/.exec(pathname);
  if (signMatch) {
    const target = bucketAndName(signMatch[1]);
    if (!target || (target.hasName && !target.name)) return storageError(400, "invalid_request", "Invalid object name");
    if (request.method === "POST") return sign(db, request, target.bucket, target.name);
    if (request.method === "GET" && target.name) {
      const token = url.searchParams.get("token") ?? "";
      if (!verifySignedObject(token, target.bucket, target.name)) return storageError(400, "InvalidSignature", "The signature is invalid or has expired");
      return serveFile(db, options.filesDir(), target.bucket, target.name, downloadName(url.searchParams.get("download")));
    }
    return undefined;
  }
  const objectMatch = /^\/object\/(?:authenticated\/)?(.+)$/.exec(pathname);
  if (!objectMatch) return undefined;
  const target = bucketAndName(objectMatch[1]);
  if (!target || (target.hasName && !target.name)) return storageError(400, "invalid_request", "Invalid object name");
  if (request.method === "DELETE" && !target.hasName) return remove(db, options.filesDir(), request, target.bucket);
  if (!target.name) return undefined;
  if (request.method === "POST" || request.method === "PUT") return upload(db, options.filesDir(), request, target.bucket, target.name);
  if (request.method === "GET") return serveFile(db, options.filesDir(), target.bucket, target.name);
  return undefined;
}
