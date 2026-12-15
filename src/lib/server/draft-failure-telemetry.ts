import { createSupabaseAdmin } from "./supabase-admin";
import { buildDraftFailureEventRow, type DraftFailureEventInput } from "./email-draft-lifecycle";
export async function recordDraftFailureEvent(input: DraftFailureEventInput): Promise<void> {
  try {
    const supabase = createSupabaseAdmin();
    const row = buildDraftFailureEventRow(input);
    const { error } = await supabase.from("draft_failure_events").insert(row);
    if (!error) return;
  } catch {
    // A telemetry failure must not interrupt the underlying operation.
  }
  console.warn("[draft-failures] could not record the diagnostic event.");
}
