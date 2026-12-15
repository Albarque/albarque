import type { SupabaseClient } from "@supabase/supabase-js";
/** Called after source/evidence persistence; does not approve or modify person cards. */
export async function enrichOrganizationProposals(userId: string, db: Pick<SupabaseClient, "from">) {
  const rpcDb = db as Partial<Pick<SupabaseClient, "rpc">>;
  if (!rpcDb.rpc) return; // In-memory store adapters have no database enrichment.
  const { error } = await rpcDb.rpc("om_enrich_organization_proposals", { p_user_id: userId });
  if (error) throw new Error(error.message);
}
