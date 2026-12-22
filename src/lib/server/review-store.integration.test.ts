// @vitest-environment node
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LOCAL_USER_ID } from "@/lib/local-user";
import { createLocalSupabaseClient } from "./local-db/client";
import { openLocalDatabase, type LocalDatabase } from "./local-db/database";
import { updateReviewPacket } from "./review-store";

const user = LOCAL_USER_ID;
let database: LocalDatabase;
let db: SupabaseClient;

async function rows<T>(sql: string, params: unknown[] = []) {
  return (await database.pg.query<T>(sql, params)).rows;
}

beforeAll(async () => {
  database = await openLocalDatabase({ migrationsDir: path.join(process.cwd(), "db/migrations") });
  db = createLocalSupabaseClient("service_role", async () => database) as unknown as SupabaseClient;
}, 120_000);

afterAll(async () => { await database?.close(); });

/** A manual review packet holding one suggested contact update. */
async function contactReview(key: string) {
  const [contact] = await rows<{ id: string }>(
    `insert into public.workspace_contacts(user_id, label, kind, status, notes) values ($1, $2, 'client', 'active', '') returning id`, [user, key]);
  const [batch] = await rows<{ id: string }>(
    `insert into public.workspace_proposal_batches(user_id, source_type, title, dedupe_key) values ($1, 'manual', $2, $2) returning id`, [user, key]);
  await database.pg.query("update public.workspace_proposal_batches set suggestion_admission_required = false where id = $1", [batch.id]);
  const mutationId = `${key}-phone`;
  await database.pg.query(
    `insert into public.pending_workspace_mutations(id, user_id, kind, payload, proposal_batch_id) values ($1, $2, 'update_contact', $3::jsonb, $4)`,
    [mutationId, user, JSON.stringify({ id: mutationId, kind: "update_contact", contactId: contact.id, patch: { phone: "+81 3 0000 0000" } }), batch.id]);
  return { batchId: batch.id, contactId: contact.id, mutationId };
}

describe("settling a review packet", () => {
  it("reports task sync results, empty when the review settled no task", async () => {
    const rejected = await contactReview("rejected");
    const closed = await updateReviewPacket(user, rejected.batchId, { action: "reject" }, db);
    expect(closed).toMatchObject({ calendarSync: [], taskSync: [] });

    const approved = await contactReview("approved");
    const result = await updateReviewPacket(user, approved.batchId, { action: "approve_selected", selectedMutationIds: [approved.mutationId] }, db);
    expect(await rows("select phone from public.workspace_contacts where id = $1", [approved.contactId])).toEqual([{ phone: "+81 3 0000 0000" }]);
    expect(result).toMatchObject({ calendarSync: [], taskSync: [] });
  });
});
