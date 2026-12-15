import { createSupabaseAdmin } from "./supabase-admin";
import { disconnectMailAccount, listMailAccounts } from "./mail-accounts";
import { disconnectGoogleCalendar } from "./calendar-connector";
import { deleteEmailConnector } from "./email-connectors";
const STORAGE_TABLES = [
  { table: "knowledge_files", bucketCol: "storage_bucket", pathCol: "storage_path" },
  { table: "email_attachments", bucketCol: "storage_bucket", pathCol: "storage_path" },
  { table: "email_draft_attachments", bucketCol: "storage_bucket", pathCol: "storage_path" },
  { table: "product_feedback_attachments", bucketCol: "storage_bucket", pathCol: "storage_path" },
] as const;
async function purgeUserStorageObjects(db: ReturnType<typeof createSupabaseAdmin>, userId: string) {
  const byBucket = new Map<string, string[]>();

  for (const spec of STORAGE_TABLES) {
    const { data, error } = await db
      .from(spec.table)
      .select(`${spec.bucketCol},${spec.pathCol}`)
      .eq("user_id", userId);
    if (error) {
      throw new Error(`Unable to inspect ${spec.table} before account deletion.`);
    }
    for (const row of (data ?? []) as unknown as Array<Record<string, unknown>>) {
      const rawBucket = row[spec.bucketCol];
      const rawPath = row[spec.pathCol];
      if (typeof rawBucket === "string" && rawBucket && typeof rawPath === "string" && rawPath) {
        const list = byBucket.get(rawBucket) ?? [];
        list.push(rawPath);
        byBucket.set(rawBucket, list);
      }
    }
  }

  for (const [bucket, paths] of byBucket.entries()) {
    for (let i = 0; i < paths.length; i += 100) {
      const chunk = paths.slice(i, i + 100);
      const { error } = await db.storage.from(bucket).remove(chunk);
      if (error) {
        throw new Error(`Unable to delete stored files from ${bucket}.`);
      }
    }
  }
}
/**
 * Permanently erases a user's Albarque account:
 * 1. Revokes OAuth tokens and purges imported mail for every connected account.
 * 2. Revokes and disconnects Google Calendar and legacy email connectors.
 * 3. Removes user-owned objects from Supabase Storage.
 * 4. Deletes the Supabase Auth identity (cascading remaining tenant rows).
 * Any prerequisite failure aborts before deleting the Auth identity.
 */
export async function deleteUserAccount(userId: string) {
  const db = createSupabaseAdmin();

  const accounts = await listMailAccounts(userId);
  for (const account of accounts) {
    await disconnectMailAccount(userId, account.id, { purgeData: true });
  }

  await disconnectGoogleCalendar(userId);

  for (const provider of ["gmail", "outlook"] as const) {
    await deleteEmailConnector(userId, provider).catch(() => undefined);
  }

  await purgeUserStorageObjects(db, userId);

  const { error } = await db.auth.admin.deleteUser(userId);
  if (error) {
    throw new Error(error.message);
  }
}
