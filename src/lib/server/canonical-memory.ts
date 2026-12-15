import type { GeneratedRow } from "@/lib/supabase/row";
import { randomUUID } from "crypto";
import { isMemoryKind, validMemoryDate, type MemoryRetention } from "@/lib/memory-retention";
import { memoryRecallDate } from "@/lib/manual-memory-recall-ranking";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CanonicalMemoryEntry, CanonicalMemorySection, CanonicalMemoryStatus, SourceType } from "@/lib/types";
import { normalizeCanonicalMemorySection } from "@/lib/single-agents";
import { createSupabaseAdmin } from "./supabase-admin";
type SupabaseLike = Pick<SupabaseClient, "from"> & Partial<Pick<SupabaseClient, "rpc">>;
type CanonicalMemoryEntryRow =
  Pick<GeneratedRow<"canonical_memory_entries">,
    "id" | "user_id" | "section" | "topic_title" | "topic_key" | "target_entry_id" | "body_md" |
    "normalized_key" | "source_label" | "reason" | "first_observed_at" | "last_observed_at" |
    "last_reviewed_at" | "created_at" | "updated_at"> & {
    revision: GeneratedRow<"canonical_memory_entries">["revision"] | null;
    reconciliation?: CanonicalMemoryEntry["reconciliation"] | null;
    status: CanonicalMemoryStatus;
    confidence: CanonicalMemoryEntry["confidence"];
    sensitivity: CanonicalMemoryEntry["sensitivity"];
    source_type: SourceType | "system";
    created_by: "user" | "agent" | "system";
  };
const maxCanonicalMemoryLength = 1200;
export async function updateCanonicalMemoryEntry(
  userId: string,
  entryId: string,
  patch: {
    bodyMd?: string;
    section?: CanonicalMemorySection;
    topicTitle?: string;
    status?: CanonicalMemoryStatus;
    expectedRevision?: number;
    retention?: MemoryRetention;
  },
  db: SupabaseLike = createSupabaseAdmin(),
) {
  const before = await getCanonicalMemoryEntry(userId, entryId, db);
  if (patch.expectedRevision !== undefined && patch.expectedRevision !== (before.revision ?? 1)) {
    throw new Error("MEMORY_STALE_REVIEW: refresh this review before changing it.");
  }
  let retention: MemoryRetention | undefined;
  if (patch.retention !== undefined) {
    const input = patch.retention;
    const pendingTiming = before.status === "suggested" && before.reconciliation?.retention?.kind === "temporary" &&
      !before.reconciliation.kind && !before.reconciliation.targets.length;
    if ((before.status !== "active" && !pendingTiming) || patch.expectedRevision === undefined || patch.status !== undefined ||
        !input || (before.reconciliation?.retention?.reviewTiming && input.kind === "temporary" && !input.expiresOn) ||
        !isMemoryKind(input.kind) || (input.expiresOn !== undefined &&
          (input.kind !== "temporary" || !validMemoryDate(input.expiresOn)))) {
      throw new Error("MEMORY_INVALID_RETENTION");
    }
    retention = { kind: input.kind, expiresOn: input.expiresOn, confirmedOn: memoryRecallDate() };
  }
  if (before.status === "suggested" && patch.status === "active") {
    if (before.reconciliation?.retention?.reviewTiming) throw new Error("MEMORY_INVALID_RETENTION");
    if (before.reconciliation?.kind === "conflict") throw new Error("MEMORY_CONFLICT_REQUIRES_ANSWER: answer and preview this conflict before saving.");
    if (!db.rpc) throw new Error("Atomic memory approval is unavailable.");
    if (before.reconciliation?.targets.length && patch.expectedRevision === undefined) {
      throw new Error("MEMORY_STALE_REVIEW: refresh this review before approving.");
    }
    const { data, error } = await db.rpc("om_approve_memory_reconciliation", {
      p_user_id: userId, p_entry_id: entryId,
      p_revision: patch.expectedRevision ?? before.revision ?? 1,
      p_body: patch.bodyMd ?? null,
    });
    if (error) {
      if (error.message.includes("MEMORY_STALE_REVIEW")) {
        await db.rpc("om_enqueue_memory_reconciliation", { p_user_id: userId });
      }
      throw new Error(error.message);
    }
    return memoryEntryFromRow(data as CanonicalMemoryEntryRow);
  }
  const nextBody =
    patch.bodyMd !== undefined ? normalizeBody(patch.bodyMd) : before.bodyMd;
  const nextSection = patch.section ?? before.section;
  const nextTopicTitle = normalizeTopicTitle(
    patch.topicTitle ??
      before.topicTitle ??
      deriveTopicTitle(nextBody, nextSection),
  );
  const row = compactRow({
    body_md: nextBody,
    ...(retention ? { reconciliation: { targets: [], sources: [], supersededIds: [], reason: "", ...before.reconciliation, retention } } : {}),
    section: nextSection,
    normalized_key: normalizedMemoryKey(nextSection, nextBody),
    topic_title: nextTopicTitle,
    topic_key: normalizedTopicKey(nextTopicTitle),
    revision: (before.revision ?? 1) + 1,
    status: patch.status,
    last_reviewed_at:
      retention || (patch.status && patch.status !== before.status)
        ? new Date().toISOString()
        : undefined,
    updated_at: new Date().toISOString(),
  });
  const updated = await db
      .from("canonical_memory_entries")
      .update(row)
      .eq("user_id", userId)
      .eq("id", entryId)
      .eq("revision", before.revision ?? 1)
      .select("*").maybeSingle();
  if (updated.error) throw new Error(updated.error.message);
  if (!updated.data) throw new Error("MEMORY_STALE_REVIEW: this memory changed during your edit.");
  const after = await getCanonicalMemoryEntry(userId, entryId, db);
  await recordMemoryEvent(
    userId,
    {
      entryId,
      eventType:
        patch.status && patch.status !== before.status
          ? patch.status
          : "updated",
      before: memoryEntryEventPayload(before),
      after: memoryEntryEventPayload(after),
      reason: "User updated memory entry.",
      source: "memory_ui",
    },
    db,
  );
  return after;
}
export async function rejectMemorySuggestion(
  userId: string,
  entryId: string,
  db: SupabaseLike = createSupabaseAdmin(),
) {
  return updateCanonicalMemoryEntry(userId, entryId, { status: "deleted" }, db);
}
function normalizeBody(value: string) {
  return value
    .trim()
    .replace(/\n{3,}/g, "\n\n")
    .slice(0, maxCanonicalMemoryLength);
}
function normalizeTopicTitle(value: string) {
  return value
    .replace(/^#+\s*/, "")
    .replace(/[`*_]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}
function normalizedTopicKey(title: string) {
  return title
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}
function deriveTopicTitle(bodyMd: string, section: CanonicalMemorySection) {
  const heading = bodyMd.match(/^#{1,3}\s+(.+)$/m)?.[1];
  if (
    heading &&
    !/^(agents|user|memory|heartbeat|identity|soul|tools)\.md$/i.test(
      heading.trim(),
    )
  ) {
    return normalizeTopicTitle(heading);
  }
  if (section === "preferences") return "Preferences";
  if (section === "user_profile") return "About you";
  return "Saved context";
}
function normalizedMemoryKey(section: CanonicalMemorySection, bodyMd: string) {
  const normalized = bodyMd
    .toLowerCase()
    .replace(/[`*_>#()[\]{}]/g, " ")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 18)
    .join(" ");
  return `${section}:${stableHash(normalized)}`;
}
function memoryEntryFromRow(
  row: CanonicalMemoryEntryRow,
): CanonicalMemoryEntry {
  const section = normalizeCanonicalMemorySection(row.section);
  return {
    id: row.id,
    section,
    topicTitle: row.topic_title ?? deriveTopicTitle(row.body_md, section),
    topicKey: row.topic_key ?? undefined,
    revision: row.revision ?? 1,
    targetEntryId: row.target_entry_id ?? undefined,
    reconciliation: row.reconciliation ? { ...row.reconciliation,
      targets: row.reconciliation.targets ?? [], sources: row.reconciliation.sources ?? [],
      supersededIds: row.reconciliation.supersededIds ?? [], reason: row.reconciliation.reason ?? "" } : undefined,
    bodyMd: row.body_md,
    normalizedKey: row.normalized_key,
    status: row.status,
    confidence: row.confidence,
    sensitivity: row.sensitivity,
    sourceType: row.source_type,
    sourceLabel: row.source_label ?? "",
    reason: row.reason ?? "",
    createdBy: row.created_by,
    firstObservedAt: row.first_observed_at,
    lastObservedAt: row.last_observed_at,
    lastReviewedAt: row.last_reviewed_at ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
function memoryEntryEventPayload(
  entry: CanonicalMemoryEntry,
): Record<string, unknown> {
  return {
    section: entry.section,
    topicTitle: entry.topicTitle,
    topicKey: entry.topicKey,
    revision: entry.revision,
    status: entry.status,
    bodyMd: entry.bodyMd,
    normalizedKey: entry.normalizedKey,
  };
}
async function getCanonicalMemoryEntry(
  userId: string,
  entryId: string,
  db: SupabaseLike,
) {
  return memoryEntryFromRow(
    await checkedSingle<CanonicalMemoryEntryRow>(
      db
        .from("canonical_memory_entries")
        .select("*")
        .eq("user_id", userId)
        .eq("id", entryId)
        .single(),
    ),
  );
}
async function recordMemoryEvent(
  userId: string,
  input: {
    entryId?: string;
    eventType: string;
    before?: Record<string, unknown>;
    after?: Record<string, unknown>;
    reason: string;
    source: string;
  },
  db: SupabaseLike,
) {
  await checked(
    db.from("canonical_memory_entry_events").insert({
      id: randomUUID(),
      user_id: userId,
      entry_id: input.entryId ?? null,
      event_type: input.eventType,
      before_json: input.before ?? null,
      after_json: input.after ?? null,
      reason: input.reason,
      source: input.source,
    }),
  );
}
function compactRow<T extends Record<string, unknown>>(row: T) {
  return Object.fromEntries(
    Object.entries(row).filter(([, value]) => value !== undefined),
  ) as Partial<T>;
}
function stableHash(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) >>> 0;
  }
  return hash.toString(36);
}
type SupabaseQueryResult<T> = {
  data: T | null;
  error: { message?: string } | null;
};
async function checked<T>(query: PromiseLike<SupabaseQueryResult<T>>) {
  const { data, error } = await withTransientSupabaseRetry(() => query);
  if (error) throw new Error(error.message);
  return data;
}
async function checkedSingle<T>(
  query: PromiseLike<{ data: T | null; error: { message: string } | null }>,
) {
  const data = await checked(query);
  if (!data) throw new Error("Expected one row.");
  return data;
}
async function withTransientSupabaseRetry<
  T extends { error?: { message?: string } | null },
>(run: () => PromiseLike<T>, attempts = 3): Promise<T> {
  let lastResult: T | undefined;
  let lastThrown: unknown;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const result = await run();
      lastResult = result;
      if (!isTransientSupabaseError(result.error?.message)) {
        return result;
      }
      lastThrown = new Error(
        result.error?.message ?? "Supabase request failed.",
      );
    } catch (error) {
      lastThrown = error;
      if (
        !isTransientSupabaseError(
          error instanceof Error ? error.message : String(error),
        )
      ) {
        throw error;
      }
    }

    if (attempt < attempts) {
      await new Promise((resolveDelay) =>
        setTimeout(resolveDelay, attempt * 500),
      );
    }
  }

  if (lastResult) return lastResult;
  throw lastThrown instanceof Error
    ? lastThrown
    : new Error("Supabase request failed.");
}
function isTransientSupabaseError(message: string | undefined) {
  return Boolean(
    message &&
    /fetch failed|connect timeout|und_err_connect_timeout|network/i.test(
      message,
    ),
  );
}
