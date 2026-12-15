import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptForUser, encryptForUser } from "./user-data-keys";
// Legacy bodies can start with the prefix as ordinary text. Require the
// complete envelope shape; decryptForUser authenticates matching ciphertext.
const envelopePattern = "^om_enc:v1:[A-Za-z0-9_-]{16}:[A-Za-z0-9_-]{22}:[A-Za-z0-9_-]+$";
const envelope = new RegExp(envelopePattern, "u");
export async function readEmailDraftRevisionBody(userId: string, body: string, db: SupabaseClient) {
  if (envelope.test(body)) return decryptForUser(userId, body, db);
  // Older generated revisions could append a plaintext signature to an
  // already encrypted reply. Recover the original rendered text.
  const suffixStart = body.indexOf("\n\n");
  if (suffixStart > 0 && envelope.test(body.slice(0, suffixStart))) {
    const reply = await decryptForUser(userId, body.slice(0, suffixStart), db);
    return reply + body.slice(suffixStart);
  }
  return body;
}
/** Encrypt existing rendered text as-is, in bounded batches with no content in URLs or errors. */
export async function backfillEmailDraftRevisionBodies(db: SupabaseClient) {
  let count = 0;
  let afterId: string | undefined;
  for (;;) {
    const query = db.from("email_draft_revisions")
      .select("id,user_id,body")
      .neq("body", "")
      .not("body", "match", envelopePattern)
      .order("id")
      .limit(100);
    const { data, error } = await (afterId ? query.gt("id", afterId) : query);
    if (error) throw new Error("Could not list unencrypted email draft revisions.");
    if (!data.length) return count;
    for (const row of data) {
      const plaintext = await readEmailDraftRevisionBody(row.user_id, row.body, db);
      const body = await encryptForUser(row.user_id, plaintext, db);
      const { data: written, error: writeError } = await db.from("email_draft_revisions")
        .update({ body })
        .eq("id", row.id)
        .eq("user_id", row.user_id)
        .not("body", "match", envelopePattern)
        .select("id");
      if (writeError) throw new Error("Could not encrypt an existing email draft revision.");
      count += written.length;
      afterId = row.id;
    }
  }
}
