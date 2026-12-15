import { randomUUID } from "node:crypto";
import { libraryState } from "@/lib/knowledge-library";
import { NextResponse } from "next/server";
import { withRouteAuth } from "@/lib/server/route-envelope";
import { createSupabaseAdmin } from "@/lib/server/supabase-admin";
import { extractReviewAttachment } from "@/lib/server/sent-review-attachments";
import { maxKnowledgeFileBytes as limit } from "@/lib/knowledge-files";
const bucket = "knowledge-files";
const mime = { pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
const options = { bearer: true, fallback: { message: "Knowledge file operation failed" } };
export const GET = withRouteAuth(async (user, req) => {
  const db = createSupabaseAdmin();
  const id = req.nextUrl.searchParams.get("id");
  if (!id) {
    const query = db.from("knowledge_files")
      .select("id,title,kind,truncated,folder,created_at,created_by,library_revision,library_pinned,library_date,library_collections,library_archived")
      .eq("user_id",user.id).order("created_at",{ascending:false});
    const {data,error} = await (req.nextUrl.searchParams.get("library") === "1" ? query : query.eq("library_archived",false));
    if (error) throw error;
    const files = data?.map(row => ({
      id: row.id, title: row.title, kind: row.kind, truncated: row.truncated, folder: row.folder,
      created_at: row.created_at, createdBy: row.created_by ?? undefined, library: libraryState(row),
    }));
    return NextResponse.json({files},{headers:{"Cache-Control":"private, no-store"}});
  }
  const {data,error} = await db.from("knowledge_files").select("storage_path,kind,title,sections,truncated").eq("user_id",user.id).eq("id",id).eq("library_archived",false).maybeSingle();
  if (error) throw error;
  if (!data) return new Response(null,{status:404});
  if (req.nextUrl.searchParams.has("passages")) return NextResponse.json({sections:data.sections,truncated:data.truncated},{headers:{"Cache-Control":"private, no-store"}});
  const downloaded = await db.storage.from(bucket).download(data.storage_path);
  if (downloaded.error) throw downloaded.error;
  return new Response(downloaded.data,{headers:{"Content-Type":mime[data.kind as keyof typeof mime],"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Content-Disposition":"attachment; filename*=UTF-8''"+encodeURIComponent(data.title)}});
},options);
export const POST = withRouteAuth(async (user, req) => {
  const kind = req.nextUrl.searchParams.get("kind");
  const title = req.nextUrl.searchParams.get("title")?.trim();
  const folder = req.nextUrl.searchParams.get("folder");
  if (folder !== null && folder !== "Uploaded") return new Response(null, { status: 400 });
  if ((kind !== "pdf" && kind !== "docx") || !title || title.length > 240 || !title.toLowerCase().endsWith("." + kind)) return new Response(null,{status:415});
  if (!req.body || Number(req.headers.get("content-length")) > limit) return new Response(null,{status:413});
  const stream = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const {done,value} = await stream.read();
    if (done) break;
    size += value.length;
    if (size > limit) { await stream.cancel(); return new Response(null,{status:413}); }
    chunks.push(value);
  }
  const bytes = Buffer.concat(chunks);
  const isPdf = bytes.subarray(0,5).toString("ascii") === "%PDF-";
  if (kind === "pdf" ? !isPdf : bytes.length < 4 || bytes.readUInt32LE(0) !== 0x04034b50) return new Response(null,{status:415});
  const extracted = await extractReviewAttachment(bytes,mime[kind]);
  if (extracted.status !== "read" && !(isPdf && extracted.status === "unreadable")) return new Response(null,{status:422});
  const id = randomUUID();
  const path = user.id + "/" + id;
  const db = createSupabaseAdmin();
  const {error} = await db.storage.from(bucket).upload(path,bytes,{contentType:mime[kind],upsert:false});
  if (error) throw error;
  const saved = await db.from("knowledge_files").insert({id,user_id:user.id,created_by:"user",title,kind,...(folder ? {folder} : {}),storage_path:path,sections:extracted.sections,truncated:!!extracted.truncated});
  if (saved.error) {await db.storage.from(bucket).remove([path]); throw saved.error;}
  return NextResponse.json({id},{status:201});
},options);
