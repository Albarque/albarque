import type { SupabaseClient } from "@supabase/supabase-js";
export type SupabaseLike = Pick<SupabaseClient, "from"> & { rpc?: SupabaseClient["rpc"] };
