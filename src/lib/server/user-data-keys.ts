import { createSupabaseAdmin } from "./supabase-admin";
import { decryptContentField, encryptContentField, generateUserDataKey, unwrapUserDataKey, wrapUserDataKey } from "./content-envelope-crypto";
/** Loads or creates the per-user data encryption key. */
export async function getOrCreateUserDataKey(
  userId: string,
  db = createSupabaseAdmin(),
): Promise<Buffer> {
  if (!process.env.ALBARQUE_ENCRYPTION_KEY?.trim()) {
    throw new Error("Encryption key is required for user content.");
  }

  const existing = await db
    .from("user_data_keys")
    .select("wrapped_dek")
    .eq("user_id", userId)
    .maybeSingle();

  if (existing.error) {
    throw new Error("Unable to load user data encryption key.");
  }

  if (existing.data?.wrapped_dek) {
    return unwrapUserDataKey(existing.data.wrapped_dek);
  }

  const wrappedDek = wrapUserDataKey(generateUserDataKey());
  const inserted = await db
    .from("user_data_keys")
    .upsert(
      { user_id: userId, wrapped_dek: wrappedDek, key_version: 1 },
      { onConflict: "user_id", ignoreDuplicates: true },
    );

  if (inserted.error) {
    throw new Error("Unable to provision user data encryption key.");
  }

  const reread = await db
    .from("user_data_keys")
    .select("wrapped_dek")
    .eq("user_id", userId)
    .single();

  if (reread.error || !reread.data?.wrapped_dek) {
    throw new Error("Unable to confirm user data encryption key.");
  }

  return unwrapUserDataKey(reread.data.wrapped_dek);
}
export async function encryptForUser(
  userId: string,
  plaintext: string,
  db = createSupabaseAdmin(),
): Promise<string> {
  if (!plaintext) return plaintext;
  const dek = await getOrCreateUserDataKey(userId, db);
  return encryptContentField(plaintext, dek);
}
export async function decryptForUser(
  userId: string,
  stored: string,
  db = createSupabaseAdmin(),
): Promise<string> {
  if (!stored || !stored.startsWith("om_enc:v1:")) {
    return stored;
  }
  const dek = await getOrCreateUserDataKey(userId, db);
  return decryptContentField(stored, dek);
}
