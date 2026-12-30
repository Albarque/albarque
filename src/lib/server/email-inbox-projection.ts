import { reconcileRecentSmtpSenderChecks } from "./smtp-sender-check-triage";
import { mailStatusFor, normalizeStoredDisposition, normalizeTriageQueue, reviewStateWithJob } from "@/lib/triage-decision";
import { conversationInboxCategoryTokens, inboxAccountIds, storedInboxWorkflows } from "@/lib/inbox-query";
import { decodeEmailSearch } from "@/lib/email-search";
import type { Json } from "@/lib/supabase/database.types";
import { renderReplyPresentation } from "@/lib/email-reply-presentation";
import { normalizeEmailDraftSignature } from "@/lib/email-drafting-preferences";
import { normalizeFullEmailBody } from "@/lib/email-body-text";
import { buildEmailCardPreview } from "@/lib/email-card-preview";
import { sanitizeEmailHtmlBody } from "@/lib/email-html-sanitizer";
import { resolveAttachmentFilename, uniqueEmailAttachments } from "@/lib/email-attachments";
import type { InboxOpenRequest } from "@/lib/email-types";
import type { EmailDraftState, EmailAttachmentSummary, EmailThreadItem, EmailWorkQueueStatus, EmailLabelSummary, EmailTriagePriority, EmailTriageV2, InboxMessageBody, InboxMessageDetail, InboxMessageListItem, InboxMessageListResponse, InboxRecommendedAction, InboxReplyState, InboxSort, InboxViewCounts, MailStatus, InboxWorkState, PendingEmailDraft, RoutedEmailMessage } from "@/lib/types";
import { extractEmailAddress } from "./email-routing";
import { createSupabaseAdmin } from "./supabase-admin";
import { activeDraftStates } from "./email-draft-lifecycle";
import { emptyCounts, getInboxCountBundle } from "./email-inbox-counts";
import { buildEmailTriageFromRow } from "./email-triage-classification";
import { hydrateEmailLabelsForMessages } from "./email-triage-label-store";
import { EmailServiceNotFoundError, displayNameFromAddress, normalizeEmailContentId } from "./email-service-types";
import type { EmailAttachmentRow, EmailDraftRow, EmailMessageRow } from "./email-service-types";
import { decryptForUser } from "./user-data-keys";
import { mailAccountReadOnly } from "./mail-account-access";
import { loadDraftAttachments, mapDraftRow } from "./email-drafts";
import { loadEmailConversation, resolveCleanAttachmentFilenamesByHash } from "./email-conversation";
import { emailDeliveryKey, loadEmailDeliveryCopies } from "./email-delivery-identity";
import { isInlineImageType } from "@/lib/email-inline-types";
import { remoteImageDecider, type RemoteImagePolicy } from "./email-remote-images";
import { readNotificationRuleProposal } from "./email-notification-rule-proposal";
import type { EmailMessageTriageRow } from "./email-triage-types";
function normalizeInboxCategories(categories?: string[]) {
  return Array.from(new Set(
    (categories ?? [])
      .map((category) => category.trim())
      .filter(Boolean)
  ));
}
function createCategoryScopedEmailMessagesQuery(
  userId: string,
  categories: string[] | undefined,
  db: ReturnType<typeof createSupabaseAdmin>,
  options?: { includeSystemHidden?: boolean }
) {
  const normalizedCategories = normalizeInboxCategories(categories);
  if (normalizedCategories.length > 0) {
    return db.rpc("om_inbox_category_messages", {
      p_user_id: userId,
      p_categories: normalizedCategories
    });
  }
  if (options?.includeSystemHidden) {
    return db.from("email_messages").select("*").eq("user_id", userId);
  }
  return createInboxScopedEmailMessagesQuery(userId, undefined, undefined, db);
}
export function createInboxScopedEmailMessagesQuery(
  userId: string,
  workflows: MailStatus[] | undefined,
  categories: string[] | undefined,
  db: ReturnType<typeof createSupabaseAdmin>,
  search?: string,
  conversations = false,
  snoozed = false,
  muted = false
) {
  const parsed = decodeEmailSearch(search ?? "");
  if (!parsed) throw new Error("Invalid search conditions.");
  if (conversations || snoozed || muted) {
    const rows = db.rpc("om_conversation_inbox_messages", { p_user: userId, p_workflows: storedInboxWorkflows(workflows ?? []), p_categories: conversationInboxCategoryTokens(normalizeInboxCategories(categories)), p_spec: conversationSearchSpec(parsed.spec, snoozed) });
    // The Muted view: every member carries user_muted_at, so the conversation head does too.
    return muted ? rows.not("user_muted_at", "is", null) : rows;
  }
  if (parsed.structured) return db.rpc("om_search_inbox_messages", {
    p_user_id: userId,
    p_workflows: storedInboxWorkflows(workflows ?? []),
    p_categories: normalizeInboxCategories(categories),
    p_spec: parsed.spec as Json
  });
  return db.rpc("om_inbox_scoped_messages", {
    p_user_id: userId,
    p_workflows: storedInboxWorkflows(workflows ?? []),
    p_categories: normalizeInboxCategories(categories)
  });
}
/**
 * Every message a list scope covers, before pinned segments, cursors and paging. Lists, their marker
 * presence and all-matching selections all start here, so a selection covers what the list shows.
 */
export function inboxScopedMessagesQuery(
  userId: string,
  filters: ListInboxMessagesFilters,
  db: ReturnType<typeof createSupabaseAdmin>,
  searchMessageIds?: string[]
) {
  let query = createInboxScopedEmailMessagesQuery(userId, filters.workflows, filters.label, db, filters.query, filters.conversations, filters.snoozed, filters.muted);
  query = applyEmailFilters(query, { ...filters, query: filters.conversations ? undefined : filters.query }, undefined, searchMessageIds);
  // Default to incoming-only. Sent mail ingested from Gmail surfaces
  // through the thread view rather than the active inbox.
  if (!filters.includeOutgoing) query = query.eq("direction", "incoming");
  return query;
}
/** The ordinary count RPC omits Snoozed and cannot filter Muted. Read only the matching heads' count fields. */
export async function getSpecialMailboxCounts(
  userId: string,
  filters: ListInboxMessagesFilters,
  db = createSupabaseAdmin(),
) {
  const counts = emptyCounts();
  const unreadCounts = emptyCounts();
  const workflows = storedInboxWorkflows(filters.workflows);
  let hasPinned = false;
  let hasUnpinned = false;
  const size = 1000;
  for (let offset = 0; ; offset += size) {
    const { data, error } = await inboxScopedMessagesQuery(userId, { ...filters, workflows: [], unread: false }, db)
      .select("id,opened_at,user_pinned_at,conversation_open_request_id,triage_disposition,triage_queue")
      .order("id", { ascending: true })
      .range(offset, offset + size - 1);
    if (error) throw new Error(error.message);
    if (!Array.isArray(data)) throw new Error("Expected a list of conversation heads.");
    for (const row of data) {
      const status = row.conversation_open_request_id ? "suggestions" : mailStatusFor({
        disposition: normalizeStoredDisposition(row.triage_disposition) ?? "inbox",
        queue: normalizeTriageQueue(row.triage_queue) ?? "review",
      });
      counts[status]++;
      if (!row.opened_at) unreadCounts[status]++;
      if (workflows.length && !workflows.includes(status)) continue;
      if (row.user_pinned_at) hasPinned = true;
      else hasUnpinned = true;
    }
    if (data.length < size) return { counts, unreadCounts, hasPinned, hasUnpinned };
  }
}

export type ListRoutedEmailMessagesFilters = {
  accountId?: string;
  accountIds?: string[];
  queue?: string;
  priority?: EmailTriagePriority;
  disposition?: string;
  label?: string[];
  flag?: string;
  focus?: boolean;
  workQueue?: EmailWorkQueueStatus;
};
export async function listRoutedEmailMessages(
  userId: string,
  filters: ListRoutedEmailMessagesFilters = {}
): Promise<RoutedEmailMessage[]> {
  const supabase = createSupabaseAdmin();

  let messagesQuery = createCategoryScopedEmailMessagesQuery(userId, filters.label, supabase, {
    includeSystemHidden: Boolean(filters.disposition)
  })
    .order("received_at", { ascending: false })
    .limit(100);

  messagesQuery = applyEmailFilters(messagesQuery, filters);
  if (!filters.disposition) {
    messagesQuery = messagesQuery.neq("triage_disposition", "system_hidden");
  }

  const [messagesResult, draftsResult] = await Promise.all([
    messagesQuery,
    supabase
      .from("email_drafts")
      .select("*, email_messages:email_messages!email_drafts_message_id_fkey(*)")
      .eq("user_id", userId)
      .in("state", activeDraftStates)
      .order("updated_at", { ascending: false })
      .limit(200)
  ]);

  if (messagesResult.error) {
    throw new Error(messagesResult.error.message);
  }
  if (draftsResult.error) {
    throw new Error(draftsResult.error.message);
  }

  const draftsByMessageId = new Map<string, PendingEmailDraft[]>();
  const drafts = (draftsResult.data ?? []) as EmailDraftRow[];
  const draftAttachments = await loadDraftAttachments(userId, drafts.map(draft => draft.id), supabase);
  for (const draft of drafts) {
    const draftMessageId = draft.email_messages?.id ?? draft.message_id;
    if (!draftMessageId || draft.draft_kind === "new") continue;
    const current = draftsByMessageId.get(draftMessageId) ?? [];
    const mappedDraft = mapDraftRow(await readableDraft(userId, draft, supabase), draftAttachments.get(draft.id));
    if (current.some((item) => item.draftKind === mappedDraft.draftKind)) continue;
    draftsByMessageId.set(draftMessageId, [...current, mappedDraft]);
  }

  const rows = (messagesResult.data ?? []) as EmailMessageRow[];
  const labelsByMessageId = await hydrateEmailLabelsForMessages(userId, rows.map((message) => message.id), supabase);

  return rows
    .map((message) =>
      mapEmailMessageRow(message, draftsByMessageId.get(message.id), labelsByMessageId.get(message.id) ?? [])
    );
}
export type ListInboxMessagesFilters = {
  accountId?: string;
  accountIds?: string[];
  workflows?: MailStatus[];
  action?: InboxRecommendedAction | "all";
  query?: string;
  sort?: InboxSort;
  cursor?: string;
  includeCounts?: boolean;
  includeMarkerPresence?: boolean;
  limit?: number;
  label?: string[];
  priority?: EmailTriagePriority;
  flag?: string;
  flagged?: boolean;
  unread?: boolean;
  workQueue?: EmailWorkQueueStatus;
  includeOutgoing?: boolean;
  conversations?: boolean;
  /** Only snoozed conversations (the Snoozed view); always conversation-grouped. */
  snoozed?: boolean;
  /** Only muted conversations (the Muted view); always conversation-grouped. */
  muted?: boolean;
};
/** The search spec for the conversation functions; `snoozed` selects the Snoozed view. */
export function conversationSearchSpec(spec: object, snoozed = false): Json {
  return (snoozed ? { ...spec, snoozed: true } : spec) as Json;
}
const inboxStartupPageSize = 20;
async function prepareInboxSenderChecks(userId: string, db: ReturnType<typeof createSupabaseAdmin>) {
  if (process.env.ALBARQUE_INDEPENDENT_SMTP !== "true") return;
  try { await reconcileRecentSmtpSenderChecks(userId, db); }
  catch { console.warn("[inbox] could not reconcile SMTP sender checks"); }
}
export async function listInboxStartupPage(
  userId: string,
  workflows: MailStatus[],
  categories: string[],
): Promise<{ payload: InboxMessageListResponse; timing: { query: number; hydration: number } }> {
  const db = createSupabaseAdmin();
  await prepareInboxSenderChecks(userId, db);
  const startedAt = performance.now();
  const { data, error } = await db.rpc("om_conversation_inbox_startup_page", {
    p_user: userId,
    p_workflows: storedInboxWorkflows(workflows),
    p_categories: conversationInboxCategoryTokens(categories),
    p_limit: inboxStartupPageSize + 1,
  });
  const query = performance.now() - startedAt;
  if (error) throw new Error(error.message);
  const page = data as { rows: EmailMessageRow[]; hasPinned: boolean; hasUnpinned: boolean };
  const hydrationStartedAt = performance.now();
  const messages = await mapInboxMessageRows(userId, page.rows.slice(0, inboxStartupPageSize), db);
  const last = messages.at(-1);
  return {
    payload: {
      messages,
      hasPinned: page.hasPinned,
      hasUnpinned: page.hasUnpinned,
      ...(last && page.rows.length > inboxStartupPageSize ? { nextCursor: encodeInboxCursor(last, "newest") } : {}),
    },
    timing: { query, hydration: performance.now() - hydrationStartedAt },
  };
}
export async function listInboxMessagesWithTiming(
  userId: string,
  filters: ListInboxMessagesFilters = {}
): Promise<{ payload: InboxMessageListResponse; timing: { query: number; hydration: number; counts: number } }> {
  const supabase = createSupabaseAdmin();
  const workflows = storedInboxWorkflows(filters.workflows ?? []);
  const limit = normalizeInboxLimit(filters.limit);
  const sort = filters.sort ?? "newest";
  const cursor = decodeInboxCursor(filters.cursor, sort);
  if (!cursor && filters.includeOutgoing) await prepareInboxSenderChecks(userId, supabase);
  const searchMessageIds = filters.query && !filters.conversations
    ? await resolveAttachmentSearchMessageIds(userId, filters.query, supabase)
    : undefined;

  const includeCounts = filters.includeCounts !== false;
  let countDuration = 0;
  const countBundlePromise = includeCounts
    ? (async () => {
        const startedAt = performance.now();
        try {
          if (filters.snoozed || filters.muted) return await getSpecialMailboxCounts(userId, filters, supabase);
          return await getInboxCountBundle(userId, {
            accountId: filters.accountId,
            accountIds: filters.accountIds,
            workflows,
            priority: filters.priority,
            flag: filters.flag,
            flagged: filters.flagged,
            label: filters.label,
            query: filters.query,
            includeOutgoing: filters.includeOutgoing === true, conversations: filters.conversations === true
          }, supabase);
        } finally {
          countDuration = performance.now() - startedAt;
        }
      })()
    : undefined;
  const reuseMarkerPresence = !includeCounts && cursor && filters.includeMarkerPresence === false;
  const action = filters.action && filters.action !== "all" ? filters.action : undefined;
  const useFirstPageSegments = !cursor && sort === "newest" && !action && !includeCounts;
  // The first-page function has no mute filter, so the Muted view takes the paged path below.
  if ((filters.conversations || filters.snoozed) && !filters.muted && !cursor && !action && !includeCounts) {
    const parsed = decodeEmailSearch(filters.query ?? "");
    if (!parsed) throw new Error("Invalid search conditions.");
    const accountIds = inboxAccountIds(filters);
    const startedAt = performance.now();
    const { data, error } = await supabase.rpc("om_conversation_inbox_first_page", {
      p_user: userId,
      p_workflows: workflows,
      p_categories: conversationInboxCategoryTokens(normalizeInboxCategories(filters.label)),
      p_spec: conversationSearchSpec(parsed.spec, filters.snoozed === true),
      p_options: {
        ...(accountIds.length ? { accountIds } : {}),
        priority: filters.priority,
        flag: filters.flag,
        flagged: filters.flagged,
        unread: filters.unread,
        workQueue: filters.workQueue,
        includeOutgoing: filters.includeOutgoing,
        sort,
      },
      p_limit: limit + 1,
    });
    const query = performance.now() - startedAt;
    if (error) throw new Error(error.message);
    const page = data as { rows: EmailMessageRow[]; hasPinned: boolean; hasUnpinned: boolean };
    const hydrationStartedAt = performance.now();
    const messages = await mapInboxMessageRows(userId, page.rows.slice(0, limit), supabase, inboxAccountIds(filters));
    const last = messages.at(-1);
    return {
      payload: {
        messages,
        hasPinned: page.hasPinned,
        hasUnpinned: page.hasUnpinned,
        ...(last && page.rows.length > limit ? { nextCursor: encodeInboxCursor(last, sort) } : {}),
      },
      timing: { query, hydration: performance.now() - hydrationStartedAt, counts: 0 },
    };
  }
  const markerPresencePromise = includeCounts || reuseMarkerPresence || useFirstPageSegments
    ? undefined
    : getInboxScopedMarkerPresence(userId, supabase, {
        workflows,
        filters,
        searchMessageIds
      });
  const candidateLimit = action ? Math.min(limit * 4 + 1, 201) : limit + 1;
  let queryDuration = 0;
  let hydrationDuration = 0;

  const loadCandidateRows = async (segment: InboxMarkerSegment, priority?: EmailTriagePriority) => {
    let messagesQuery = inboxScopedMessagesQuery(userId, { ...filters, workflows, priority: priority ?? filters.priority }, supabase, searchMessageIds);
    messagesQuery = segment === "pinned"
      ? messagesQuery.not("user_pinned_at", "is", null)
      : messagesQuery.is("user_pinned_at", null);
    const activityColumn = filters.conversations ? "conversation_activity_at" : "received_at";
    const cursorApplies = cursor && cursor.segment === segment && (sort === "newest" || cursor.priority === priority);
    if (cursorApplies) {
      messagesQuery = messagesQuery.or(
        `${activityColumn}.lt.${cursor.receivedAt},and(${activityColumn}.eq.${cursor.receivedAt},id.lt.${cursor.id})`
      );
    }
    const queryStartedAt = performance.now();
    const result = await messagesQuery
      .order(activityColumn, { ascending: false })
      .order("id", { ascending: false })
      .limit(candidateLimit);
    queryDuration += performance.now() - queryStartedAt;
    if (result.error) throw new Error(result.error.message);
    return ((result.data ?? []) as EmailMessageRow[]).filter((row) => row.triage_disposition !== "system_hidden");
  };

  const hydrateCandidates = async (rows: EmailMessageRow[]) => {
    const hydrationStartedAt = performance.now();
    const hydrated = await mapInboxMessageRows(userId, rows, supabase, inboxAccountIds(filters));
    hydrationDuration += performance.now() - hydrationStartedAt;
    return action ? hydrated.filter((message) => message.recommendedAction === action) : hydrated;
  };

  if (useFirstPageSegments) {
    // Both segments are cursor-free here, so they also tell us which markers
    // exist. Fetch them together and hydrate only the rows we will return.
    const startedAt = performance.now();
    const [pinned, unpinned] = await Promise.all([
      loadCandidateRows("pinned"),
      loadCandidateRows("unpinned")
    ]);
    const query = performance.now() - startedAt;
    const rows = [...pinned, ...unpinned];
    const messages = await hydrateCandidates(rows.slice(0, limit));
    const last = messages.at(-1);
    return {
      payload: {
        messages,
        hasPinned: pinned.length > 0,
        hasUnpinned: unpinned.length > 0,
        ...(last && rows.length > limit ? {
          nextCursor: encodeInboxCursor(last, sort, pinned.length >= limit ? "pinned" : "unpinned")
        } : {})
      },
      timing: { query, hydration: hydrationDuration, counts: 0 }
    };
  }

  const loadCandidates = async (segment: InboxMarkerSegment, priority?: EmailTriagePriority) =>
    hydrateCandidates(await loadCandidateRows(segment, priority));

  const segments: InboxMarkerSegment[] = cursor?.segment === "unpinned"
    ? ["unpinned"]
    : ["pinned", "unpinned"];
  const collected: Array<{ message: InboxMessageListItem; segment: InboxMarkerSegment }> = [];

  outer: for (const segment of segments) {
    if (sort === "priority") {
      const priorities: EmailTriagePriority[] = filters.priority ? [filters.priority] : ["high", "medium", "low"];
      const startIndex = cursor?.segment === segment && cursor.priority
        ? Math.max(0, priorities.indexOf(cursor.priority))
        : 0;
      for (const priority of priorities.slice(startIndex)) {
        const candidates = await loadCandidates(segment, priority);
        collected.push(...candidates.map((message) => ({ message, segment })));
        if (collected.length > limit) break outer;
      }
    } else {
      const candidates = await loadCandidates(segment);
      collected.push(...candidates.map((message) => ({ message, segment })));
      if (collected.length > limit) break;
    }
  }

  const [countBundle, markerPresence] = await Promise.all([
    countBundlePromise,
    markerPresencePromise
  ]);
  const pageEntries = collected.slice(0, limit);
  const page = pageEntries.map((entry) => entry.message);
  const last = pageEntries[pageEntries.length - 1];

  return {
    payload: {
      messages: page,
      ...(!reuseMarkerPresence ? {
        hasPinned: countBundle?.hasPinned ?? markerPresence?.hasPinned ?? false,
        hasUnpinned: countBundle?.hasUnpinned ?? markerPresence?.hasUnpinned ?? false,
      } : {}),
      ...(includeCounts && countBundle ? { counts: countBundle.counts, unreadCounts: countBundle.unreadCounts } : {}),
      ...(last && collected.length > limit ? { nextCursor: encodeInboxCursor(last.message, sort, last.segment) } : {})
    },
    timing: {
      query: queryDuration,
      hydration: hydrationDuration,
      counts: countDuration
    }
  };
}
async function buildInboxMessageBody(
  row: Pick<EmailMessageRow, "text_body" | "html_body">,
  subject: string,
  options: { allowRemoteImages?: boolean; inlineImageUrls: Record<string, string> },
): Promise<InboxMessageBody> {
  const sanitized = await sanitizeEmailHtmlBody(row.html_body ?? "", {
    proxyRemoteImages: true,
    allowRemoteImages: options.allowRemoteImages !== false,
    inlineImageUrls: options.inlineImageUrls,
  });
  return {
    bodyText: normalizeFullEmailBody({ textBody: row.text_body, htmlBody: row.html_body }) || subject,
    bodyHtml: sanitized.html || undefined,
    hasBlockedRemoteImages: sanitized.hasBlockedRemoteImages,
    blockedRemoteImageCount: sanitized.blockedRemoteImageCount,
  };
}
export async function getInboxMessageBody(
  userId: string,
  messageId: string,
  options: { allowRemoteImages?: RemoteImagePolicy } = {},
): Promise<InboxMessageBody> {
  const db = createSupabaseAdmin();
  const { data, error } = await db.from("email_messages")
    .select("subject,text_body,html_body,sender,normalized_from_email,direction,triage_disposition")
    .eq("user_id", userId)
    .eq("id", messageId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new EmailServiceNotFoundError("Email message not found.");

  const [inlineImageUrls, showImages] = await Promise.all([
    data.html_body ? getEmailInlineImageUrls(userId, messageId, db) : {},
    remoteImageDecider(userId, [data], options.allowRemoteImages ?? "auto", db),
  ]);
  return buildInboxMessageBody(data, data.subject, { allowRemoteImages: showImages(data), inlineImageUrls });
}
export async function getInboxMessageDetail(
  userId: string,
  messageId: string,
  options: { allowRemoteImages?: RemoteImagePolicy; threadOffset?: number } = {}
): Promise<InboxMessageDetail> {
  const supabase = createSupabaseAdmin();
  const { data, error } = await supabase
    .from("email_messages")
    .select("*")
    .eq("user_id", userId)
    .eq("id", messageId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }
  if (!data) {
    throw new EmailServiceNotFoundError("Email message not found.");
  }

  let statusRow = data as EmailMessageRow;
  const headResult = typeof supabase.rpc === "function" ? await supabase.rpc("om_conversation_head_for_message", { p_user: userId, p_message: messageId }) : undefined;
  if (headResult?.error) throw new Error(headResult.error.message);
  const head = Array.isArray(headResult?.data) ? headResult.data[0] as EmailMessageRow | undefined : undefined;
  if (head) statusRow = { ...statusRow, triage_queue: head.triage_queue, triage_disposition: head.triage_disposition, triage_priority: head.triage_priority, triage_due_at: head.triage_due_at, conversation_next_check_at: head.conversation_next_check_at, conversation_activity_at: head.conversation_activity_at, triage_reason: head.triage_reason, triage_updated_at: head.triage_updated_at, triage_flags: head.triage_flags, triage_user_locked_fields: head.triage_user_locked_fields, triage_summary: head.triage_summary, triage_suggested_action: head.triage_suggested_action };
  const [items, inlineImageUrls, notificationRuleProposal] = await Promise.all([
    mapInboxMessageRows(userId, [statusRow], supabase),
    getEmailInlineImageUrls(userId, messageId, supabase),
    readNotificationRuleProposal(data as EmailMessageTriageRow, supabase).catch(() => undefined),
  ]);
  const [item] = items;
  if (head) item.conversationHeadId = head.id;
  const imagePolicy = options.allowRemoteImages ?? "auto";
  const showImages = await remoteImageDecider(userId, [data], imagePolicy, supabase);
  const body = await buildInboxMessageBody(data, item.subject, { allowRemoteImages: showImages(data), inlineImageUrls });
  const thread = await loadEmailThreadItems(userId, data as EmailMessageRow, body, supabase);
  const conversation = await loadEmailConversation(userId, data as EmailMessageRow, thread, supabase, options.threadOffset, imagePolicy, async row => emailThreadItemFromDraftRow(await readableDraft(userId, row, supabase)));
  return {
    ...item,
    ...body,
    thread,
    conversation,
    ...(notificationRuleProposal ? { notificationRuleProposal } : {}),
  };
}
async function loadEmailThreadItems(
  userId: string,
  message: EmailMessageRow,
  body: InboxMessageBody,
  db: ReturnType<typeof createSupabaseAdmin>
): Promise<EmailThreadItem[]> {
  const result = await db
    .from("email_drafts")
    .select("*, email_messages:email_messages!email_drafts_message_id_fkey(*)")
    .eq("user_id", userId)
    .eq("message_id", message.id)
    .order("updated_at", { ascending: true });
  if (result.error) throw new Error(result.error.message);

  const inbound: EmailThreadItem = {
    id: message.id,
    kind: "inbound",
    fromLabel: message.sender || extractEmailAddress(message.sender) || "Sender",
    fromEmail: extractEmailAddress(message.sender) || message.sender,
    toEmails: message.recipients ?? [],
    ccEmails: message.cc ?? [],
    bccEmails: message.bcc ?? [],
    subject: message.subject,
    ...body,
    provider: message.provider ?? undefined,
    occurredAt: message.received_at
  };

  const drafts = await Promise.all(((result.data ?? []) as EmailDraftRow[])
    .filter((draft) => draft.state !== "rejected")
    .map(async row => emailThreadItemFromDraftRow(await readableDraft(userId, row, db))));

  return [inbound, ...drafts].sort((left, right) => {
    const leftTime = Date.parse(left.occurredAt);
    const rightTime = Date.parse(right.occurredAt);
    return (Number.isFinite(leftTime) ? leftTime : 0) - (Number.isFinite(rightTime) ? rightTime : 0);
  });
}
async function readableDraft(userId: string, row: EmailDraftRow, db: ReturnType<typeof createSupabaseAdmin>) {
  return { ...row, suggested_reply: await decryptForUser(userId, row.suggested_reply ?? "", db) };
}
function emailThreadItemFromDraftRow(row: EmailDraftRow): EmailThreadItem {
  return {
    id: row.id,
    kind: row.state === "draft" || row.state === "failed" ? "draft" : "sent",
    draftKind: row.draft_kind ?? "reply",
    state: row.state,
    fromLabel: displayNameFromAddress(row.from_email) || row.from_email || "You",
    fromEmail: row.from_email,
    toEmails: row.to_emails?.length ? row.to_emails : [row.to_email].filter(Boolean),
    ccEmails: row.cc_emails ?? [],
    bccEmails: row.bcc_emails ?? [],
    subject: row.subject,
    bodyText: renderReplyPresentation(row.suggested_reply, row.compose_signature ? normalizeEmailDraftSignature(row.compose_signature as Partial<import("@/lib/types").EmailDraftSignature>) : undefined),
    sendMethod: row.send_method ?? undefined,
    provider: row.provider,
    occurredAt: row.updated_at,
    messageHeaderId: row.send_method === "smtp" ? row.sent_message_id ?? undefined : undefined,
    inReplyTo: (row.draft_kind ?? "reply") === "reply" ? row.email_messages?.message_id : undefined
  };
}
export async function markInboxMessageOpened(userId: string, messageId: string): Promise<{ openedAt: string; changed: boolean }> {
  const supabase = createSupabaseAdmin();
  const { data: existing, error: readError } = await supabase
    .from("email_messages")
    .select("id, opened_at")
    .eq("user_id", userId)
    .eq("id", messageId)
    .maybeSingle();

  if (readError) throw new Error(readError.message);
  if (!existing) throw new EmailServiceNotFoundError("Email message not found.");

  const previousOpenedAt = (existing as { opened_at?: string | null }).opened_at;
  if (previousOpenedAt) return { openedAt: previousOpenedAt, changed: false };

  const openedAt = new Date().toISOString();
  const { data: updated, error: updateError } = await supabase
    .from("email_messages")
    .update({ opened_at: openedAt })
    .eq("user_id", userId)
    .eq("id", messageId)
    .is("opened_at", null)
    .select("opened_at")
    .maybeSingle();

  if (updateError) throw new Error(updateError.message);
  return { openedAt: updated?.opened_at ?? openedAt, changed: Boolean(updated?.opened_at) };
}
async function getEmailInlineImageUrls(userId: string, messageId: string, db: ReturnType<typeof createSupabaseAdmin>): Promise<Record<string, string>> {
  const { data, error } = await db.from("email_attachments").select("id,content_type,content_id,storage_path").eq("user_id", userId).eq("message_id", messageId);
  if (error) throw new Error(error.message);
  const urls: Record<string, string> = {};
  for (const row of (data ?? []) as Array<Pick<EmailAttachmentRow, "id" | "content_type" | "content_id" | "storage_path">>) {
    const contentId = normalizeEmailContentId(row.content_id ?? undefined);
    if (!contentId || !row.storage_path || !isInlineImageType(row.content_type) || urls[contentId]) continue;
    urls[contentId] = "/api/email/messages/" + encodeURIComponent(messageId) + "/attachments/" + encodeURIComponent(row.id) + "?disposition=inline";
  }
  return urls;
}
export async function getEmailAttachmentDownloadUrl(
  userId: string,
  messageId: string,
  attachmentId: string,
  options: { inline?: boolean } = {}
): Promise<{ url: string; filename: string; contentType: string }> {
  const supabase = createSupabaseAdmin();
  const { data, error } = await supabase
    .from("email_attachments")
    .select("id, user_id, message_id, filename, content_type, content_sha256, storage_bucket, storage_path")
    .eq("user_id", userId)
    .eq("message_id", messageId)
    .eq("id", attachmentId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new EmailServiceNotFoundError("Attachment not found.");

  const row = data as EmailAttachmentRow;
  if (!row.storage_path) {
    throw new EmailServiceNotFoundError("Attachment content is not available for download.");
  }

  const cleanBySha = await resolveCleanAttachmentFilenamesByHash(userId, [row], supabase);
  const resolvedFilename =
    (row.content_sha256 ? cleanBySha.get(row.content_sha256) : undefined) ??
    resolveAttachmentFilename(row.filename);

  const signed = await supabase.storage
    .from(row.storage_bucket)
    .createSignedUrl(row.storage_path, 60, options.inline ? undefined : { download: resolvedFilename });
  if (signed.error || !signed.data?.signedUrl) {
    throw new Error(signed.error?.message ?? "Could not create attachment download URL.");
  }

  return {
    url: signed.data.signedUrl,
    filename: resolvedFilename,
    contentType: row.content_type
  };
}
type InboxMarkerSegment = "pinned" | "unpinned";
type InboxCursor = {
  version?: 2;
  segment: InboxMarkerSegment;
  sort?: InboxSort;
  priority?: EmailTriagePriority;
  receivedAt: string;
  id: string;
};
type EmailWorkPacketRow = {
  id: string;
  source_message_id?: string | null;
  status: "pending" | "partially_approved" | "approved" | "rejected" | "superseded";
  updated_at?: string | null;
};
type EmailWorkMutationBatchRow = {
  proposal_batch_id?: string | null;
};
type EmailSourceRefRow = {
  email_message_id?: string | null;
};
function normalizeInboxLimit(limit?: number) {
  return Number.isFinite(limit) ? Math.min(Math.max(Math.floor(limit ?? 30), 1), 50) : 30;
}
export function encodeInboxCursor(message: InboxMessageListItem, sort: InboxSort, segment: InboxMarkerSegment = message.isPinned ? "pinned" : "unpinned") {
  return Buffer.from(JSON.stringify({
    version: 2,
    segment,
    sort,
    ...(sort === "priority" ? { priority: message.triage.priority } : {}),
    receivedAt: message.conversationActivityAt ?? message.receivedAt,
    id: message.id
  } satisfies InboxCursor)).toString("base64url");
}
export function decodeInboxCursor(cursor: string | undefined, sort: InboxSort): InboxCursor | null {
  if (!cursor) return null;
  try {
    const decoded = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as Partial<InboxCursor>;
    if (typeof decoded.receivedAt !== "string" || typeof decoded.id !== "string") return null;
    if (decoded.sort && decoded.sort !== sort) return null;
    if (sort === "priority" && !(decoded.priority === "high" || decoded.priority === "medium" || decoded.priority === "low")) return null;
    const segment = decoded.version === 2
      ? decoded.segment
      : "unpinned";
    if (segment !== "pinned" && segment !== "unpinned") return null;
    return {
      ...(decoded.version === 2 ? { version: 2 as const } : {}),
      segment,
      sort,
      ...(decoded.priority ? { priority: decoded.priority } : {}),
      receivedAt: decoded.receivedAt,
      id: decoded.id
    };
  } catch {
    return null;
  }
}
export function applyEmailFilters(
  query: any,
  filters: { accountId?: string; accountIds?: string[]; priority?: EmailTriagePriority | null; flag?: string | null; flagged?: boolean; unread?: boolean; disposition?: string | null; query?: string | null; workQueue?: EmailWorkQueueStatus | null },
  labelMessageIds?: string[],
  searchMessageIds?: string[]
) {
  const accountIds = inboxAccountIds(filters);
  if (accountIds.length === 1) query = query.eq("account_id", accountIds[0]);
  else if (accountIds.length) query = query.in("account_id", accountIds);
  if (filters.disposition) {
    query = query.eq("triage_disposition", filters.disposition);
  }
  if (filters.priority) {
    query = query.eq("triage_priority", filters.priority);
  }
  if (filters.flag) {
    query = query.contains("triage_flags", [filters.flag]);
  }
  if (filters.flagged) {
    query = query.not("user_flagged_at", "is", null);
  }
  if (filters.unread) {
    query = query.is("opened_at", null);
  }
  if (filters.workQueue) {
    query = query.eq("work_queue_status", filters.workQueue);
  }
  if (labelMessageIds) {
    query = labelMessageIds.length > 0
      ? query.in("id", labelMessageIds)
      : query.eq("id", "00000000-0000-0000-0000-000000000000");
  }
  const search = sanitizeInboxSearchQuery(filters.query);
  if (search) {
    const pattern = `%${escapePostgrestSearchTerm(search)}%`;
    const clauses = [
      `sender.ilike.${pattern}`,
      `normalized_from_email.ilike.${pattern}`,
      `subject.ilike.${pattern}`,
      `card_preview.ilike.${pattern}`,
      `text_body.ilike.${pattern}`,
      `html_body.ilike.${pattern}`
    ];
    if (searchMessageIds && searchMessageIds.length > 0) {
      clauses.push(`id.in.(${searchMessageIds.join(",")})`);
    }
    query = query.or(clauses.join(","));
  }
  return query;
}
function sanitizeInboxSearchQuery(value?: string | null) {
  const parsed = decodeEmailSearch(value ?? "");
  if (!parsed) throw new Error("Invalid search conditions.");
  if (parsed.structured) return "";
  const normalized = value?.trim().replace(/\s+/g, " ");
  return normalized ? normalized.slice(0, 120) : "";
}
function escapePostgrestSearchTerm(value: string) {
  return value.replace(/[%,()]/g, " ").trim();
}
export async function resolveAttachmentSearchMessageIds(
  userId: string,
  query: string,
  db: ReturnType<typeof createSupabaseAdmin>
): Promise<string[]> {
  const search = sanitizeInboxSearchQuery(query);
  if (!search) return [];
  const { data, error } = await db
    .from("email_attachments")
    .select("message_id")
    .eq("user_id", userId)
    .ilike("filename", `%${escapePostgrestSearchTerm(search)}%`)
    .limit(500);
  if (error) throw new Error(error.message);
  return Array.from(new Set(((data ?? []) as { message_id?: string }[]).map((row) => row.message_id).filter(Boolean) as string[]));
}
async function getInboxScopedMarkerPresence(
  userId: string,
  db: ReturnType<typeof createSupabaseAdmin>,
  options: {
    workflows: MailStatus[];
    filters: ListInboxMessagesFilters;
    searchMessageIds?: string[];
  }
) {
  const hasSegment = async (segment: InboxMarkerSegment) => {
    let query = inboxScopedMessagesQuery(userId, { ...options.filters, workflows: options.workflows }, db, options.searchMessageIds);
    query = segment === "pinned"
      ? query.not("user_pinned_at", "is", null)
      : query.is("user_pinned_at", null);
    const result = await query.limit(1);
    if (result.error) throw new Error(result.error.message);
    return (result.data?.length ?? 0) > 0;
  };

  const [hasPinned, hasUnpinned] = await Promise.all([
    hasSegment("pinned"),
    hasSegment("unpinned")
  ]);
  return { hasPinned, hasUnpinned };
}
export async function getInboxUnreadCounts(userId: string): Promise<InboxViewCounts> {
  return (await getInboxCountBundle(userId, { workflows: [] })).unreadCounts;
}
export async function mapInboxMessageRows(
  userId: string,
  rows: EmailMessageRow[],
  db: ReturnType<typeof createSupabaseAdmin>,
  selectedAccountIds: string[] = [],
): Promise<InboxMessageListItem[]> {
  if (rows.length === 0) return [];
  const accountIds = [...new Set(rows.flatMap((row) => row.account_id ? [row.account_id] : []))];
  const accounts = accountIds.length
    ? db.from("email_accounts").select("id,email,transport,encrypted_credentials").eq("user_id", userId).in("id", accountIds)
    : undefined;
  const messageIds = rows.map((message) => message.id);
  const [accountResult, labelsByMessageId, draftsByMessageId, workByMessageId, linkedCounts, attachmentsByMessageId, triageProcessingByMessageId, deliveriesByKey, openRequests] = await Promise.all([
    accounts,
    hydrateEmailLabelsForMessages(userId, messageIds, db),
    loadReplyStateByMessageId(userId, messageIds, db),
    loadWorkStateByMessageId(userId, messageIds, db),
    loadLinkedRecordCountsByMessageId(userId, messageIds, db),
    loadAttachmentRowsByMessageId(userId, messageIds, db),
    loadTriageProcessingStateByMessageId(userId, messageIds, db),
    loadEmailDeliveryCopies(userId, rows, db, selectedAccountIds),
    loadOpenRequestsById(userId, rows, db),
  ]);
  if (accountResult?.error) throw new Error("Unable to load mailbox identities.");
  const accountEmails = new Map((accountResult?.data ?? []).map((account) => [account.id, account.email]));
  const readOnlyAccountIds = new Set((accountResult?.data ?? []).filter((account) => mailAccountReadOnly(account)).map((account) => account.id));

  return rows.map((row) => {
    const draftState = draftsByMessageId.get(row.id);
    const workState = workByMessageId.get(row.id);
    const base = mapEmailMessageRow(row, draftState?.drafts, labelsByMessageId.get(row.id) ?? [], attachmentsByMessageId.get(row.id));
    if(row.account_id)base.accountEmail=accountEmails.get(row.account_id);
    if(row.account_id && readOnlyAccountIds.has(row.account_id))base.accountSendDisabled=true;
    const processing = triageProcessingByMessageId.get(row.id);
    const triage = { ...base.triage };
    triage.reviewState = reviewStateWithJob(triage, processing);
    const replyState = draftState?.replyState ?? "none";
    const currentWorkState = workState?.workState ?? "none";
    const recommendedAction = deriveInboxRecommendedAction(base, replyState, currentWorkState);
    const openRequest = row.conversation_open_request_id ? openRequests.get(row.conversation_open_request_id) : undefined;
    // An open earlier request holds the conversation in Suggestions; the SQL projection decided this.
    const workflowState = openRequest ? "suggestions" : mailStatusFor(triage);
    return {
      ...base,
      ...(openRequest ? { openRequest } : {}),
      ...(base.deliveryKey && deliveriesByKey.has(base.deliveryKey) ? { deliveryCopies: deliveriesByKey.get(base.deliveryKey) } : {}),
      triage,
      workflowState,
      recommendedAction,
      urgencyReasons: deriveInboxUrgencyReasons(triage),
      managerSentence: deriveManagerSentence(base, recommendedAction, workflowState),
      replyState,
      workState: currentWorkState,
      ...(workState?.workPacketId ? { workPacketId: workState.workPacketId } : {}),
      ...(triageProcessingByMessageId.get(row.id)
        ? { triageProcessingState: triageProcessingByMessageId.get(row.id)!.status }
        : {}),
      linkedRecordCount: linkedCounts.get(row.id) ?? 0,
      updatedAt: row.triage_updated_at ?? undefined
    };
  });
}
async function loadOpenRequestsById(
  userId: string,
  rows: EmailMessageRow[],
  db: ReturnType<typeof createSupabaseAdmin>
): Promise<Map<string, InboxOpenRequest>> {
  const ids = [...new Set(rows.flatMap(row => row.conversation_open_request_id ? [row.conversation_open_request_id] : []))];
  if (!ids.length) return new Map();
  const { data, error } = await db.from("email_messages")
    .select("id,subject,sender,received_at,triage_queue,triage_summary,triage_suggested_action")
    .eq("user_id", userId).in("id", ids);
  if (error) throw new Error("Unable to load open conversation requests.");
  const found = new Map<string, InboxOpenRequest>();
  for (const row of data ?? []) {
    if (row.triage_queue !== "needs_reply" && row.triage_queue !== "to_do") continue;
    found.set(row.id, {
      messageId: row.id,
      queue: row.triage_queue,
      subject: row.subject,
      sender: row.sender,
      receivedAt: row.received_at,
      ...(row.triage_summary ? { summary: row.triage_summary } : {}),
      ...(row.triage_suggested_action ? { suggestedAction: row.triage_suggested_action } : {}),
    });
  }
  return found;
}
async function loadTriageProcessingStateByMessageId(
  userId: string,
  messageIds: string[],
  db: ReturnType<typeof createSupabaseAdmin>
) {
  const result = await db.from("email_triage_jobs")
    .select("message_id,status,last_error,created_at,updated_at")
    .eq("user_id", userId).in("message_id", messageIds)
    .order("created_at", { ascending: false }).order("id", { ascending: false });
  if (result.error) throw new Error(result.error.message);
  const byMessageId = new Map<string, { status: NonNullable<RoutedEmailMessage["triageProcessingState"]>; delayed: boolean; updatedAt: string }>();
  for (const row of result.data ?? []) {
    if (row.message_id && !byMessageId.has(row.message_id)) {
      byMessageId.set(row.message_id, { status: row.status as NonNullable<RoutedEmailMessage["triageProcessingState"]>, updatedAt: row.updated_at, delayed: Boolean(row.last_error) || row.status === "failed" || row.status === "dead_lettered" });
    }
  }
  return byMessageId;
}
async function loadReplyStateByMessageId(
  userId: string,
  messageIds: string[],
  db: ReturnType<typeof createSupabaseAdmin>
) {
  const result = await db
    .from("email_drafts")
    .select("*, email_messages:email_messages!email_drafts_message_id_fkey(*)")
    .eq("user_id", userId)
    .in("message_id", messageIds)
    .in("state", activeDraftStates)
    .order("updated_at", { ascending: false });
  if (result.error) throw new Error(result.error.message);

  const byMessageId = new Map<string, { replyState: InboxReplyState; drafts: PendingEmailDraft[] }>();
  const drafts = (result.data ?? []) as EmailDraftRow[];
  const draftAttachments = await loadDraftAttachments(userId, drafts.map(draft => draft.id), db);
  for (const draft of drafts) {
    const messageId = draft.email_messages?.id ?? draft.message_id;
    if (!messageId || draft.draft_kind === "new") continue;
    const current = byMessageId.get(messageId) ?? { replyState: "none" as InboxReplyState, drafts: [] };
    if (current.drafts.some((item) => item.draftKind === draft.draft_kind)) continue;
    const mapped = mapDraftRow(await readableDraft(userId, draft, db), draftAttachments.get(draft.id));
    current.drafts.push(mapped);
    if (mapped.draftKind === "reply") current.replyState = replyStateFromDraftState(draft.state);
    byMessageId.set(messageId, current);
  }
  return byMessageId;
}
async function loadWorkStateByMessageId(
  userId: string,
  messageIds: string[],
  db: ReturnType<typeof createSupabaseAdmin>
) {
  const result = await db
    .from("workspace_proposal_batches")
    .select("id,source_message_id,status,updated_at")
    .eq("user_id", userId)
    .eq("source_type", "email")
    .in("source_message_id", messageIds)
    .order("updated_at", { ascending: false });
  if (result.error) throw new Error(result.error.message);

  const packets = (result.data ?? []) as EmailWorkPacketRow[];
  const pendingPacketIds = packets
    .filter((packet) => packet.status === "pending" || packet.status === "partially_approved")
    .map((packet) => packet.id);
  const pendingPacketIdsWithMutations = new Set<string>();

  if (pendingPacketIds.length > 0) {
    const mutationResult = await db
      .from("pending_workspace_mutations")
      .select("proposal_batch_id")
      .eq("user_id", userId)
      .in("proposal_batch_id", pendingPacketIds);
    if (mutationResult.error) throw new Error(mutationResult.error.message);
    for (const mutation of (mutationResult.data ?? []) as EmailWorkMutationBatchRow[]) {
      if (mutation.proposal_batch_id) pendingPacketIdsWithMutations.add(mutation.proposal_batch_id);
    }
  }

  const byMessageId = new Map<string, { workState: InboxWorkState; workPacketId?: string }>();
  for (const packet of packets) {
    if (!packet.source_message_id || byMessageId.has(packet.source_message_id)) continue;
    if (
      (packet.status === "pending" || packet.status === "partially_approved") &&
      !pendingPacketIdsWithMutations.has(packet.id)
    ) {
      continue;
    }
    byMessageId.set(packet.source_message_id, {
      workState: workStateFromPacketStatus(packet.status),
      workPacketId: packet.id
    });
  }
  return byMessageId;
}
async function loadLinkedRecordCountsByMessageId(
  userId: string,
  messageIds: string[],
  db: ReturnType<typeof createSupabaseAdmin>
) {
  const result = await db
    .from("workspace_object_source_refs")
    .select("email_message_id")
    .eq("user_id", userId)
    .in("email_message_id", messageIds);
  if (result.error) throw new Error(result.error.message);

  const counts = new Map<string, number>();
  for (const row of (result.data ?? []) as EmailSourceRefRow[]) {
    if (!row.email_message_id) continue;
    counts.set(row.email_message_id, (counts.get(row.email_message_id) ?? 0) + 1);
  }
  return counts;
}
async function loadAttachmentRowsByMessageId(
  userId: string,
  messageIds: string[],
  db: ReturnType<typeof createSupabaseAdmin>
) {
  if (messageIds.length === 0) return new Map<string, EmailAttachmentSummary[]>();
  const result = await db
    .from("email_attachments")
    .select("*")
    .eq("user_id", userId)
    .in("message_id", messageIds)
    .order("filename", { ascending: true });
  if (result.error) throw new Error(result.error.message);

  const rows = (result.data ?? []) as EmailAttachmentRow[];
  const cleanBySha = await resolveCleanAttachmentFilenamesByHash(userId, rows, db);

  const byMessageId = new Map<string, EmailAttachmentSummary[]>();
  for (const row of rows) {
    const items = byMessageId.get(row.message_id) ?? [];
    items.push(mapAttachmentRow(row, cleanBySha));
    byMessageId.set(row.message_id, items);
  }
  for (const [messageId, items] of byMessageId.entries()) {
    byMessageId.set(messageId, uniqueEmailAttachments(items));
  }
  return byMessageId;
}
function mapAttachmentRow(
  row: EmailAttachmentRow,
  cleanBySha?: Map<string, string>
): EmailAttachmentSummary {
  const filename =
    (row.content_sha256 ? cleanBySha?.get(row.content_sha256) : undefined) ??
    resolveAttachmentFilename(row.filename);
  return {
    id: row.id,
    providerAttachmentId: row.provider_attachment_id ?? undefined,
    filename,
    contentType: row.content_type,
    contentId: row.content_id ?? undefined,
    size: row.size_bytes ?? undefined,
    disposition: row.disposition ?? undefined,
    downloadUrl: row.storage_path
      ? `/api/email/messages/${row.message_id}/attachments/${row.id}`
      : undefined,
    skippedReason: row.storage_path ? undefined : "Attachment content is not available for download."
  };
}
function replyStateFromDraftState(state: EmailDraftState): InboxReplyState {
  if (state === "draft") return "draft_ready";
  if (state === "sending") return "sending";
  if (state === "sent" || state === "delivered") return "sent";
  if (state === "bounced" || state === "complained" || state === "delivery_unknown") return "delivery_problem";
  if (state === "failed") return "failed";
  return "none";
}
function workStateFromPacketStatus(status: EmailWorkPacketRow["status"]): InboxWorkState {
  if (status === "pending" || status === "partially_approved") return "pending";
  if (status === "approved") return "applied";
  return "rejected";
}
function deriveInboxRecommendedAction(
  message: RoutedEmailMessage,
  replyState: InboxReplyState,
  workState: InboxWorkState
): InboxRecommendedAction {
  const triage = message.triage;
  if (triage.disposition !== "inbox") return "none";
  if (replyState === "delivery_problem" || triage.queue === "needs_reply") return "reply";
  if (triage.queue === "to_do") return workState === "none" ? "create_work" : "review";
  if (triage.queue === "review") return "review";
  return "none";
}
function deriveInboxUrgencyReasons(triage: EmailTriageV2) {
  const reasons: string[] = [];
  if (triage.flags.includes("deadline")) reasons.push(triage.dueAt ? `Due ${formatShortDate(triage.dueAt)}` : "Deadline");
  if (triage.flags.includes("security")) reasons.push("Security");
  if (triage.flags.includes("risk")) reasons.push("Risk");
  if (triage.flags.includes("vip")) reasons.push("VIP");
  if (triage.dueAt && !reasons.some((reason) => reason.startsWith("Due "))) reasons.push(`Due ${formatShortDate(triage.dueAt)}`);
  return reasons;
}
function deriveManagerSentence(
  message: RoutedEmailMessage,
  action: InboxRecommendedAction,
  workflowState?: MailStatus
) {
  const shouldShowSummary = workflowState === "suggestions" || workflowState === "important" || action === "reply" || action === "create_work" || action === "review";
  const summary = message.triage.summary?.trim();
  if (shouldShowSummary && summary) return summary;
  if (action === "reply") return "Alba thinks this needs a reply.";
  if (action === "create_work") return "Alba found work that can be drafted for Review.";
  if (action === "review") return "Alba needs your judgment on this message.";
  return "";
}
function formatShortDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "soon";
  return date.toLocaleDateString("en", { month: "short", day: "numeric" });
}
export function mapEmailMessageRow(
  row: EmailMessageRow,
  drafts: PendingEmailDraft[] | undefined,
  labels: EmailLabelSummary[] = [],
  storedAttachments?: EmailAttachmentSummary[]
): RoutedEmailMessage {
  const body = normalizeFullEmailBody({ textBody: row.text_body, htmlBody: row.html_body });
  const triage = buildEmailTriageFromRow(row, labels);
  const cardPreview = row.card_preview?.trim() || buildEmailCardPreview({
    subject: row.subject,
    textBody: row.text_body,
    htmlBody: row.html_body
  }).preview;

  return {
    id: row.id,
    deliveryKey: emailDeliveryKey(row),
    accountId: row.account_id ?? undefined,
    provider: row.provider ?? undefined,
    ...(row.direction === "outgoing" ? { direction: "outgoing" as const } : {}),
    fromEmail: extractEmailAddress(row.sender),
    sender: row.sender,
    recipients: row.recipients ?? [],
    cc: row.cc ?? [],
    bcc: row.bcc ?? [],
    subject: row.subject,
    normalizedFromEmail: row.normalized_from_email ?? undefined,
    returnPath: row.return_path ?? undefined,
    dkimDomain: row.dkim_domain ?? undefined,
    spfResult: row.spf_result ?? undefined,
    dmarcResult: row.dmarc_result ?? undefined,
    listId: row.list_id ?? undefined,
    listUnsubscribe: row.list_unsubscribe ?? undefined,
    bulkIndicators: Array.isArray(row.bulk_indicators) ? row.bulk_indicators : [],
    forwardingSource: row.forwarding_source ?? undefined,
    gmailLabels: Array.isArray(row.gmail_labels) ? row.gmail_labels : [],
    gmailThreadId: row.gmail_thread_id ?? undefined,
    gmailMessageId: row.gmail_message_id ?? undefined,
    preview: body.slice(0, 360) || row.subject,
    triage,
    cardPreview,
    cardContentFlags: Array.isArray(row.card_content_flags) ? row.card_content_flags : [],
    verificationMatched: Boolean(row.verification_matched),
    ...(drafts?.length ? { drafts } : {}),
    attachments: storedAttachments?.length ? storedAttachments : Array.isArray(row.attachment_summaries) ? row.attachment_summaries : [],
    receivedAt: row.received_at,
    ...(row.conversation_activity_at ? { conversationActivityAt: row.conversation_activity_at } : {}),
    openedAt: row.opened_at ?? undefined,
    isUnread: !row.opened_at,
    isFlagged: Boolean(row.user_flagged_at),
    flaggedAt: row.user_flagged_at ?? undefined,
    isPinned: Boolean(row.user_pinned_at),
    pinnedAt: row.user_pinned_at ?? undefined,
    ...(row.user_snoozed_until ? { snoozedUntil: row.user_snoozed_until } : {}),
    ...(row.user_woken_at ? { wokenAt: row.user_woken_at } : {}),
    ...(row.user_muted_at ? { mutedAt: row.user_muted_at } : {}),
    workQueueStatus: row.work_queue_status === "active" || row.work_queue_status === "deferred" || row.work_queue_status === "done"
      ? row.work_queue_status
      : undefined,
    workQueueAddedAt: row.work_queue_added_at ?? undefined
  };
}
