import { type AppLocale } from "@/lib/preferences";
import { stripEmailHtml } from "@/lib/email-card-preview";
import { proactiveText } from "@/lib/proactive-email-policy";
import { PROJECT_EMAIL_LIMIT, type EmailProjectOption, type EmailProjectRevision, type ProjectCorrespondence, type ProjectEmail, type ProjectEmailMatch, type ProjectFile, type ProjectHandoff, type ProjectMilestone } from "@/lib/project-correspondence";
import { type EvidenceSource } from "./email-evidence";
import { createSupabaseAdmin } from "./supabase-admin";
type Db = ReturnType<typeof createSupabaseAdmin>;
type Locale = AppLocale;
type Candidate = Omit<EvidenceSource, "text_body"> & {
  seed: boolean;
  related: boolean;
  participant: boolean;
  matched: string[];
  relevanceEvidence?: string;
};
type Snapshot = {
  messages: Array<{ id: string; version: string; accountRevision: number | null; summary: string; plain?: true }>;
  milestones: ProjectMilestone[];
  handoff: ProjectHandoff | null;
};
export const projectUuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
export class ProjectInputError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}
function multiAccount() {
  return process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL === "true";
}
function projectEmail(source: Candidate | EvidenceSource): ProjectEmail {
  return {
    id: source.id,
    subject: source.subject,
    sender: source.sender,
    recipients: source.recipients ?? [],
    receivedAt: source.received_at,
    direction: source.direction === "outgoing" ? "outgoing" : "incoming",
    accountKey: source.account_key ?? "",
    threadKey: source.thread_key ?? source.id
  };
}
function projectEmailExcerpt(source: EvidenceSource, limit: number) {
  return proactiveText({ ...source, text_body: stripEmailHtml(source.text_body) }).slice(0, limit);
}
async function readSources(db: Db, userId: string, ids: string[], automatic = false) {
  const batches: string[][] = [];
  for (let index = 0; index < ids.length; index += 30) batches.push(ids.slice(index, index + 30));
  const results = await Promise.all(batches.map(batch => db.rpc("om_updates_search_email_evidence", {
    p_user_id: userId, p_terms: [], p_ids: batch, p_limit: batch.length, p_automatic: automatic, p_multi_account: multiAccount()
  })));
  if (results.some(result => result.error)) throw new Error("Project email sources are unavailable.");
  return results.flatMap(result => (result.data ?? []) as EvidenceSource[])
    .sort((a, b) => Date.parse(a.received_at) - Date.parse(b.received_at) || a.id.localeCompare(b.id));
}
async function readFiles(db: Db, userId: string, ids: string[]): Promise<ProjectFile[]> {
  if (!ids.length) return [];
  const { data, error } = await db.from("email_attachments")
    .select("id,message_id,filename,disposition,storage_path")
    .eq("user_id", userId).in("message_id", ids).order("created_at").order("id");
  if (error) throw new Error("Project attachments are unavailable.");
  const nonInline = (data ?? []).filter(row => row.disposition?.toLowerCase() !== "inline");
  const storedByMessage = new Set<string>();
  for (const row of nonInline) {
    if (row.storage_path) storedByMessage.add(`${row.message_id}:${row.filename}`);
  }
  const seen = new Set<string>();
  const result: ProjectFile[] = [];
  for (const row of nonInline) {
    const key = `${row.message_id}:${row.filename}`;
    if (!row.storage_path && storedByMessage.has(key)) continue;
    const dedupeKey = row.storage_path ? `${row.message_id}:${row.filename}:${row.storage_path}` : key;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    result.push({ id: row.id, messageId: row.message_id, filename: row.filename });
  }
  return result;
}
type ProjectSaveInput = {
  id: string; title?: string; description?: string; ids: string[]; locale: Locale; signal?: AbortSignal; expectedUpdatedAt?: string;
};
function confirmProjectRetry(row: { title: string; summary: string; correspondence?: unknown }, input: ProjectSaveInput) {
  const snapshot = row.correspondence as Snapshot | null | undefined;
  const savedIds = new Set(snapshot?.messages?.map(message => message.id));
  if (row.title !== input.title || row.summary !== input.description || savedIds.size !== input.ids.length || input.ids.some(id => !savedIds.has(id))) {
    throw new ProjectInputError("A project already exists for this submission. Return to Projects to view it.", 409);
  }
  return { id: input.id };
}
async function buildCorrespondence(
  db: Db, userId: string, description: string | undefined, previous: Snapshot | null | undefined,
  addedIds: string[], locale: Locale, signal?: AbortSignal, automatic = false,
  /** A person adding mail themselves: without AI, it still joins with a plain line. Background folds wait for AI. */
  plainWithoutAi = false
): Promise<Snapshot> {
  if (automatic) throw new ProjectInputError("Link correspondence manually.");
  const ids = [...new Set([...(previous?.messages ?? []).map(row => row.id), ...addedIds])];
  if (ids.length > PROJECT_EMAIL_LIMIT) throw new ProjectInputError("Too many selected messages.");
  const sources = await readSources(db, userId, ids, false);
  const selected = new Map(sources.map(source => [source.id, source]));
  signal?.throwIfAborted();
  return {
    milestones: (previous?.milestones ?? []).filter(item => selected.has(item.sourceId)),
    handoff: null,
    messages: ids.map(id => {
      const source = selected.get(id);
      if (!source) throw new ProjectInputError("Selected messages changed. Refresh and try again.", 409);
      return { id, version: source.source_version, accountRevision: source.account_revision ?? null,
        summary: source.subject?.trim() || projectEmailExcerpt(source, 160) || "(No subject)", plain: true as const };
    })
  };
}
export async function saveCorrespondenceProject(userId: string, input: ProjectSaveInput) {
  const db = createSupabaseAdmin();
  const existing = await db.from("workspace_plans").select("id,title,summary,updated_at,correspondence").eq("user_id", userId).eq("id", input.id).maybeSingle();
  if (existing.error) throw new Error("Project could not be checked.");
  if (existing.data && !input.expectedUpdatedAt) return confirmProjectRetry(existing.data, input);
  if (input.expectedUpdatedAt && existing.data?.updated_at !== input.expectedUpdatedAt) {
    throw new ProjectInputError("The project changed. Reopen it and review the emails again.", 409);
  }
  if (!input.ids.length) {
    if (input.expectedUpdatedAt || !input.title || !input.description) throw new ProjectInputError("Missing project details.");
    // A manual project has no correspondence. Never overwrite an existing project on an ID collision.
    input.signal?.throwIfAborted();
    const saved = await db.from("workspace_plans").upsert({
      id: input.id, user_id: userId, title: input.title, summary: input.description,
      kind: "other", status: "active", outcome: input.title
    }, { onConflict: "id", ignoreDuplicates: true }).select("id").maybeSingle();
    if (saved.error) throw new Error("Project could not be saved.");
    if (saved.data) return { id: input.id };
    const winner = await db.from("workspace_plans").select("title,summary,correspondence").eq("user_id", userId).eq("id", input.id).maybeSingle();
    if (winner.error || !winner.data) throw new Error("Project could not be saved.");
    return confirmProjectRetry(winner.data, input);
  }
  const title = existing.data?.title ?? input.title;
  const description = existing.data?.summary ?? input.description;
  const previous = existing.data?.correspondence as Snapshot | null | undefined;
  const correspondence = await buildCorrespondence(db, userId, description, previous, input.ids, input.locale, input.signal, false, true);
  const { data, error } = await db.rpc("om_save_project_correspondence", {
    p_user: userId, p_project: input.id, p_title: title ?? "", p_description: description ?? "",
    p_history: correspondence, p_expected_updated_at: input.expectedUpdatedAt ?? null, p_multi: multiAccount()
  });
  if (data === "source_changed") throw new ProjectInputError("Selected correspondence changed. Review the matches again.", 409);
  if (data === "stale") throw new ProjectInputError("The project changed. Reopen it and review the emails again.", 409);
  if (data === "already_created") {
    const winner = await db.from("workspace_plans").select("title,summary,correspondence").eq("user_id", userId).eq("id", input.id).maybeSingle();
    if (winner.error || !winner.data) throw new Error("Project could not be saved.");
    return confirmProjectRetry(winner.data, input);
  }
  if (error || data !== "saved") throw new Error("Project could not be saved.");
  return { id: input.id };
}
type LiveSource = EvidenceSource & { aiPaused?: true };
// Only a reader's timeline asks for replies in accounts whose AI is off (`includeAiPaused`). Those come back marked
// `aiPaused` and are shown as plain excerpts; every other caller feeds the model and keeps reading AI-enabled mail only.
async function readNewConversationMail(db: Db, userId: string, reviewed: EvidenceSource[], reviewedIds: string[], strict = false,
  includeAiPaused = false): Promise<LiveSource[]> {
  const threads = new Map<string, { accountKey: string; threadKey: string; latest: number }>();
  for (const source of reviewed) {
    if (!source.thread_key || !source.account_key) continue;
    const key = JSON.stringify([source.account_key, source.thread_key]);
    const receivedAt = Date.parse(source.received_at);
    const thread = threads.get(key);
    if (!thread || thread.latest < receivedAt) threads.set(key, {
      accountKey: source.account_key, threadKey: source.thread_key, latest: receivedAt
    });
  }
  if (!threads.size) return [];
  const since = new Date(Math.min(...[...threads.values()].map(thread => thread.latest))).toISOString();
  const { data, error } = await db.rpc("om_updates_email_rows", {
    p_user: userId, p_automatic: !includeAiPaused, p_multi: multiAccount(),
    p_threads: [...threads.values()].map(({ accountKey, threadKey }) => ({ accountKey, threadKey }))
  }).select("body").gte("received_at", since).not("id", "in", "(" + reviewedIds.join(",") + ")")
    .order("received_at", { ascending: false }).order("id").limit(60);
  if (error && strict) throw new Error("Linked project mail is unavailable.");
  if (error || !Array.isArray(data)) return [];
  const live = data.map((row): EvidenceSource => row.body).filter(source => {
    const thread = threads.get(JSON.stringify([source.account_key, source.thread_key]));
    return thread && Date.parse(source.received_at) > thread.latest;
  }).slice(0, 30);
  if (!includeAiPaused || !live.length) return live;
  // Mirrors om_updates_email_rows' automatic rule: mail in a connected account row needs that account's AI enabled.
  const keys = [...new Set(live.map(source => source.account_key).filter(key => key && projectUuid.test(key)))];
  const accounts = keys.length ? await db.from("email_accounts").select("id,ai_enabled").eq("user_id", userId).in("id", keys) : { data: [], error: null };
  if (accounts.error || !Array.isArray(accounts.data)) return [];
  const paused = new Set(accounts.data.filter(account => !account.ai_enabled).map(account => account.id));
  return live.map(source => paused.has(source.account_key) ? { ...source, aiPaused: true as const } : source);
}
async function summarizeLiveMail(userId: string, description: string | undefined, sources: EvidenceSource[], locale: Locale | null,
  defer?: (work: Promise<void>) => void) { throw new Error("ASSISTANT_UNAVAILABLE"); }
export async function getProjectCorrespondence(userId: string, projectId: string, includeLive = false, options: { summarizeLive?: boolean; locale?: Locale; activeOnly?: boolean; deferSummaries?: (work: Promise<void>) => void; includeAiPaused?: boolean; automatic?: boolean } = {}): Promise<ProjectCorrespondence | null> {
  const db = createSupabaseAdmin();
  const { data, error } = await db.from("workspace_plans").select("status,summary,correspondence").eq("user_id", userId).eq("id", projectId).maybeSingle();
  if (error) throw new Error("Project correspondence is unavailable.");
  if (options.activeOnly && data?.status !== "active") return null;
  const snapshot = data?.correspondence as Snapshot | null | undefined;
  if (!snapshot || !Array.isArray(snapshot.messages) || !snapshot.messages.length || snapshot.messages.length > PROJECT_EMAIL_LIMIT) return null;
  const byId = new Map(snapshot.messages.map(message => [message.id, message]));
  const sources = await readSources(db, userId, [...byId.keys()], options.automatic);
  const reviewed = sources.filter(source => byId.get(source.id)?.version === source.source_version);
  const live = includeLive && data?.status === "active" ? await readNewConversationMail(db, userId, reviewed, [...byId.keys()], options.activeOnly, options.includeAiPaused) : [];
  const summarizable = live.filter(source => !source.aiPaused);
  const emails: ProjectCorrespondence["emails"] = reviewed.map(source => ({ ...projectEmail(source), summary: byId.get(source.id)!.summary }));
  const visible = new Set(emails.map(email => email.id));
  const unavailableCount = byId.size - emails.length;
  const liveSummary = new Map<string,string>();
  return {
    emails: [...emails, ...live.map(source => ({
      ...projectEmail(source), summary: liveSummary?.get(source.id) ?? projectEmailExcerpt(source, 240), fromLinkedConversation: true as const,
      ...(source.aiPaused ? { aiPaused: true as const } : {})
    }))],
    files: await readFiles(db, userId, [...visible, ...live.map(source => source.id)]),
    milestones: snapshot.milestones.filter(milestone => visible.has(milestone.sourceId)),
    handoff: unavailableCount === 0 ? snapshot.handoff : null,
    unavailableCount
  };
}
const FOLD_RETRY_MS = 15 * 60_000;
const linkedReplyFolds = new Map<string, Promise<unknown>>();
const linkedReplyFoldRetry = new Map<string, number>();
export type LinkedReplyFold = "saved" | "saved_with_overview" | "current" | "full" | "stale" | "skipped";
/**
 * Whether a new linked-conversation reply should start (or is already running) a fold for this project.
 * "running": one is in flight in this process; "due": start one; null: nothing to do or backing off.
 */
export function linkedReplyFoldState(userId: string, projectId: string, correspondence: ProjectCorrespondence | null) {
  const key = userId + ":" + projectId;
  if (linkedReplyFolds.has(key)) return "running" as const;
  if (!correspondence?.emails.some(email => email.fromLinkedConversation && !email.aiPaused)) return null;
  if (correspondence.unavailableCount > 0 || correspondence.emails.filter(email => !email.fromLinkedConversation).length >= PROJECT_EMAIL_LIMIT) return null;
  return (linkedReplyFoldRetry.get(key) ?? 0) > Date.now() ? null : "due" as const;
}
/**
 * Adds new replies in the project's linked conversations, including the user's own, to the saved project.
 * Their summaries are written once in `locale` and stored, and milestones and the handoff status are rebuilt
 * from the full chronology. A concurrent project edit wins (the save is rejected as stale).
 * Returns "saved_with_overview" when the project also has a saved overview status that should be reassessed.
 */
export function foldLinkedConversationReplies(userId: string, projectId: string, locale: Locale): Promise<LinkedReplyFold> {
  const key = userId + ":" + projectId;
  const running = linkedReplyFolds.get(key) as Promise<LinkedReplyFold> | undefined;
  if (running) return running;
  const run = (async (): Promise<LinkedReplyFold> => {
    const db = createSupabaseAdmin();
    const { data, error } = await db.from("workspace_plans").select("status,summary,updated_at,correspondence,project_context")
      .eq("user_id", userId).eq("id", projectId).maybeSingle();
    if (error) throw new Error("Project reply lookup failed");
    if (!data || data.status !== "active") return "skipped";
    const previous = snapshotFor(data.correspondence);
    if (!previous?.messages.length) return "skipped";
    const ids = previous.messages.map(message => message.id);
    // A fold rebuilds the full chronology. Leave it intact if any linked source is ineligible.
    const sources = await readSources(db, userId, ids, true);
    if (sources.length !== ids.length) return "skipped";
    const live = await readNewConversationMail(db, userId, sources, ids, true);
    if (!live.length) return "current";
    const room = PROJECT_EMAIL_LIMIT - ids.length;
    if (room <= 0) return "full";
    const added = [...live].sort((a, b) => Date.parse(a.received_at) - Date.parse(b.received_at)).slice(0, room).map(source => source.id);
    const snapshot = await buildCorrespondence(db, userId, data.summary ?? undefined, previous, added, locale, undefined, true);
    const saved = await db.rpc("om_save_project_correspondence", {
      p_user: userId, p_project: projectId, p_title: "", p_description: "",
      p_history: snapshot, p_expected_updated_at: data.updated_at, p_multi: multiAccount()
    });
    if (saved.error || saved.data !== "saved") return "stale";
    return data.project_context ? "saved_with_overview" : "saved";
  })().then(result => {
    // A rejected save may mean another worker already folded these replies; back off rather than re-run the model.
    if (result === "saved" || result === "saved_with_overview" || result === "current") linkedReplyFoldRetry.delete(key);
    else linkedReplyFoldRetry.set(key, Date.now() + FOLD_RETRY_MS);
    return result;
  }, error => {
    linkedReplyFoldRetry.set(key, Date.now() + FOLD_RETRY_MS);
    throw error;
  }).finally(() => linkedReplyFolds.delete(key));
  linkedReplyFolds.set(key, run);
  return run;
}
function snapshotFor(value: unknown) {
  const snapshot = value as Snapshot | null;
  return Array.isArray(snapshot?.messages) ? snapshot : null;
}
export async function listEmailProjects(userId: string, messageId: string): Promise<EmailProjectOption[]> {
  const db = createSupabaseAdmin();
  const { data, error } = await db.from("workspace_plans")
    .select("id,title,status,updated_at,correspondence")
    .eq("user_id", userId).order("updated_at", { ascending: false }).order("id");
  if (error) throw new Error("Projects are unavailable.");
  return (data ?? []).flatMap(project => {
    const messages = snapshotFor(project.correspondence)?.messages ?? [];
    const linked = messages.some(message => message.id === messageId);
    const canAdd = project.status === "active" && messages.length < PROJECT_EMAIL_LIMIT;
    return linked || canAdd
      ? [{ id: project.id, title: project.title, updatedAt: project.updated_at, linked, canAdd }]
      : [];
  });
}
export async function changeEmailProject(userId: string, messageId: string, input: {
  from: EmailProjectRevision | null; to: EmailProjectRevision | null; locale: Locale; signal?: AbortSignal;
}) {
  const db = createSupabaseAdmin();
  let history: Snapshot | null = null;
  if (input.to) {
    const { data, error } = await db.from("workspace_plans").select("summary,status,correspondence,updated_at")
      .eq("user_id", userId).eq("id", input.to.id).maybeSingle();
    if (error) throw new Error("Project could not be checked.");
    if (!data || data.status !== "active" || data.updated_at !== input.to.updatedAt) {
      throw new ProjectInputError("The project changed. Choose it again.", 409);
    }
    const previous = snapshotFor(data.correspondence);
    history = previous?.messages.some(message => message.id === messageId) ? previous :
      await buildCorrespondence(db, userId, data.summary, previous, [messageId], input.locale, input.signal, false, true);
  }
  input.signal?.throwIfAborted();
  const { data, error } = await db.rpc("om_change_email_project", {
    p_user: userId, p_message: messageId,
    p_from: input.from?.id, p_from_updated_at: input.from?.updatedAt,
    p_to: input.to?.id, p_to_updated_at: input.to?.updatedAt,
    p_history: history ?? undefined, p_multi: multiAccount()
  });
  if (error) throw new Error("The project link could not be updated.");
  if (data !== "saved") throw new ProjectInputError("The email or project changed. Review the project link again.", 409);
  return listEmailProjects(userId, messageId);
}

export async function searchProjectEmail(userId: string, input: {
  query: string; seeds: string[]; since: string | null; offset: number;
  projectId?: string; terms?: string[]; locale?: Locale; signal?: AbortSignal;
}) {
  input.signal?.throwIfAborted();
  const addresses = [...new Set(input.query.toLowerCase().match(/[\w.+%-]+@[\w.-]+\.[a-z]{2,}/g) ?? [])].slice(0, 12);
  const phrases = [...input.query.matchAll(/["“]([^"”]{2,100})["”]/g)].map(match => match[1].trim());
  const terms = [...new Set([...phrases, ...(input.terms ?? []), ...input.query.split(/\s+/u)])].filter(term => term.length >= 2).slice(0, 12);
  const db = createSupabaseAdmin();
  const { data, error } = await db.rpc("om_review_project_email_candidates", {
    p_user: userId,
    p_terms: terms,
    p_addresses: addresses,
    p_seeds: input.seeds,
    p_since: input.since,
    p_offset: input.offset,
    p_multi: multiAccount(),
    p_project: input.projectId
  });
  if (error) throw new Error("Project email search is unavailable.");
  const rows = (data ?? []) as Candidate[];
  const page = rows.slice(0, 30);
  const matches: ProjectEmailMatch[] = page.map(row => ({
    ...projectEmail(row),
    example: row.seed,
    sameConversation: row.related && !row.seed,
    participant: row.participant,
    matchedTerms: row.matched,
    relevanceEvidence: row.relevanceEvidence
  }));
  return { matches, guide: null, terms: input.terms ?? [], more: rows.length > 30 };
}
