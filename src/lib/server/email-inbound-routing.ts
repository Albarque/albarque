import { MAX_INBOUND_ATTACHMENTS } from "@/lib/email-attachments";
import { buildEmailCardPreview } from "@/lib/email-card-preview";
import type { InboundEmailEvent } from "@/lib/types";
import { parseGmailForwardingConfirmation } from "./email-forwarding";
import { prepareEmailInsert } from "./email-persistence-json";
import { extractEmailAddress } from "./email-routing";
import { searchImportInsertFields, type SearchImport } from "./email-search-import";
import { displayNameFromAddress, normalizeAddress } from "./email-service-types";
import { fallbackEmailTriageV2 } from "./email-triage-classification";
import { deterministicAutoCategoryLabelIds } from "./email-triage-label-policy";
import { triageInsertFields } from "./email-triage-settlement";
import type { EmailTriageClassification } from "./email-triage-types";
import {
  openSupabaseInboundAdmissionStore,
  type AdmissionMailbox,
  type AdmissionRoute,
  type InboundAdmissionStore,
  type ParticipantRow,
  type StoredInboundMessage,
} from "./inbound-admission-store";
import { recordInboundAttachments, sanitizedAttachmentSummaries } from "./inbound-attachments";
import { mailDatabaseFailureMetadata } from "./mail-sync-diagnostics";
import type { ProviderPlacement } from "./provider-placement";
import { smtpSenderCheckTriage } from "./smtp-sender-check-triage";
import { isSupportVerificationForward } from "./support-verification-mail";

/** A message fetched from a known mailbox, as its provider edge describes it. */
export type InboundMessage = Omit<InboundEmailEvent, "userId" | "provider" | "verificationMatched"> & {
  /** Where the provider had already filed it, computed at the provider edge (see provider-placement.ts). */
  providerPlacement?: ProviderPlacement;
};
export type InboundAdmissionOptions = {
  /** The mailbox a sync holds a lease on; the message is attributed to it. */
  account?: AdmissionMailbox;
  /** The pre-account Gmail connector importing for its owner. */
  legacyGmailConnector?: { id: string; userId: string };
  attachmentBytesById?: Map<string, Buffer>;
  /** Older mail fetched by a whole-mailbox search: stored in its provider mailbox state, never triaged. */
  searchImport?: SearchImport;
};
type Admitted = {
  routed: true;
  duplicate: boolean;
  excluded?: undefined;
  searchImport?: true;
  providerConfirmation?: true;
  verificationMatched?: true;
  muted?: true;
  triageRuleMatched?: true;
  triageRuleId?: string;
  organizationRuleMatched?: true;
  organizationRuleIds?: string[];
};
export type InboundAdmissionOutcome = { routed: false; excluded?: "support_verification"; duplicate?: undefined } | Admitted;

/** What every stage of one admission works on. */
type Admission = {
  store: InboundAdmissionStore;
  userId: string;
  message: InboundMessage;
  direction: "incoming" | "outgoing";
  attachments: InboundMessage["attachments"];
  options: InboundAdmissionOptions;
};
type Classification = {
  triage: EmailTriageClassification;
  senderCheck: boolean;
  ownSentCrossAccountCopy: boolean;
  placement: ProviderPlacement | undefined;
};

/**
 * Inbound admission: the one way a message fetched from a known mailbox enters Albarque.
 * It checks the mailbox (route, owner, lease) and admits a duplicate by recording its parts
 * again. Otherwise it confirms forwarding, attributes the message to an account, classifies its
 * arrival, stores it (a lost insert race is admitted as a duplicate), and records participants,
 * attachments and invites. Unless it is a search import or a sender check, it then applies
 * categories and settles the message. Every read and write goes through the store, which is
 * Supabase unless a test opens another.
 */
export async function routeInboundEmail(
  message: InboundMessage,
  options: InboundAdmissionOptions = {},
  openStore: () => InboundAdmissionStore = openSupabaseInboundAdmissionStore,
): Promise<InboundAdmissionOutcome> {
  if (message.direction !== "outgoing" && isSupportVerificationForward(message)) {
    return { routed: false, excluded: "support_verification" };
  }
  const attachments = message.attachments.slice(0, MAX_INBOUND_ATTACHMENTS);
  const store = openStore();
  const route = await store.findRoute(message.routeKey);
  if (!route) return { routed: false };
  await checkMailbox(store, route.user_id, options);

  const admission: Admission = { store, userId: route.user_id, message, direction: message.direction ?? "incoming", attachments, options };
  const duplicate = await store.findStoredMessage(route.user_id, message.resendEmailId);
  if (duplicate) return admitDuplicate(admission, duplicate);

  const verificationMatched = await confirmForwarding(store, route, message);
  const { provider, accountId } = await attributeAccount(store, route.user_id, options);
  const classification = await classifyArrival(admission, verificationMatched);
  const row = newMessageRow(admission, { provider, accountId, verificationMatched, classification });
  const stored = await storeMessage(admission, row, accountId);
  if ("outcome" in stored) return stored.outcome;

  await recordParticipants(admission, stored.message.id);
  await recordAttachmentsAndInvites(admission, stored.message.id, accountId);
  // Older mail fetched by search skips sent-mail learning, rules, triage, work extraction, Updates and Today.
  if (options.searchImport) {
    await store.finishSearchImport(route.user_id, stored.message.id);
    return { routed: true, duplicate: false, searchImport: true };
  }
  // A delivery check stays reviewable and is not a sent-mail writing sample or a conversation obligation.
  if (classification.senderCheck) return { routed: true, duplicate: false };
  return settleArrival(admission, stored.message, classification, verificationMatched);
}

/** The route's owner must own the mailbox, and a sync must still hold its lease. */
async function checkMailbox(store: InboundAdmissionStore, ownerId: string, options: InboundAdmissionOptions) {
  if (options.account) {
    if (options.account.userId !== ownerId) throw new Error("Mailbox owner mismatch.");
    if (!await store.holdsMailboxLease(options.account, ownerId)) throw new Error("Mailbox lease expired.");
  }
  if (options.legacyGmailConnector && options.legacyGmailConnector.userId !== ownerId) {
    throw new Error("Mailbox owner mismatch.");
  }
}

/** A message stored before: claim it for this mailbox if unattributed, and record its parts again. */
async function admitDuplicate(
  admission: Admission,
  duplicate: { id: string; account_id?: string | null; direction?: string | null },
): Promise<InboundAdmissionOutcome> {
  const { store, userId, message, options } = admission;
  if (duplicate.direction !== admission.direction) throw new Error("Message direction mismatch.");
  if (options.account) {
    if (duplicate.account_id && duplicate.account_id !== options.account.id) throw new Error("Message belongs to another mailbox.");
    if (!duplicate.account_id && !await store.attachToMailbox(userId, duplicate.id, options.account.id)) {
      throw new Error("Unable to associate imported message.");
    }
  }
  await recordAttachmentsAndInvites(admission, duplicate.id, inviteAccount(duplicate.account_id, options.account?.id));
  // Gmail supplies the real transport headers for our confirmed sent snapshot.
  if (message.direction === "outgoing") {
    await store.fillSentSnapshotHeaders(userId, duplicate.id, {
      message_id: message.messageId,
      ...(message.gmailMessageId ? { gmail_message_id: message.gmailMessageId } : {}),
      gmail_thread_id: message.gmailThreadId ?? null,
      references_header: message.references,
      in_reply_to: message.inReplyTo ?? null,
    });
  }
  return { routed: true, duplicate: true };
}

/** Whether the message carries the route's verification token; the first one verifies forwarding. */
async function confirmForwarding(store: InboundAdmissionStore, route: AdmissionRoute, message: InboundMessage) {
  const verificationMatched = Boolean(route.verification_token && bodyContains(message, route.verification_token));
  if (verificationMatched && !route.forwarding_verified) await store.markForwardingVerified(route.user_id);
  return verificationMatched;
}

/**
 * The provider and account the message is stored under. A sync names its mailbox. With
 * multi-account mail on, a legacy import goes to the account made from its connector.
 */
async function attributeAccount(store: InboundAdmissionStore, userId: string, options: InboundAdmissionOptions) {
  const connector = options.account || options.legacyGmailConnector
    ? null
    : await store.firstConfiguredConnector(userId);
  const provider = options.account?.provider ?? (options.legacyGmailConnector ? "gmail" : connector?.provider ?? null);
  let accountId = options.account?.id;
  if (!options.account && process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL === "true") {
    const legacy = await store.findLegacyAccount(userId, provider, options.legacyGmailConnector ? options.legacyGmailConnector.id : null);
    if (legacy.failed) throw new Error("Could not resolve the legacy mailbox account.");
    if (legacy.account?.enabled === false) throw new Error("Email account is paused.");
    if (legacy.account) accountId = legacy.account.id;
  }
  return { provider, accountId };
}

/** The first placement: a sender check, a copy of the user's own sent mail, provider Trash or Spam, or the fallback. */
async function classifyArrival({ store, userId, message }: Admission, verificationMatched: boolean): Promise<Classification> {
  const senderCheck = !verificationMatched && process.env.ALBARQUE_INDEPENDENT_SMTP === "true" &&
    await store.isSenderCheck(userId, {
      sender: message.from, subject: message.subject, textBody: message.text, htmlBody: message.html, recipients: message.to,
      direction: message.direction, gmailLabels: message.gmailLabels,
    });
  const fallback = fallbackEmailTriageV2(message, {
    verificationMatched,
    providerConfirmation: false,
  });
  // The verification token wins over where the provider filed the message.
  const placement = verificationMatched ? undefined : message.providerPlacement;
  const ownSentCrossAccountCopy = message.direction !== "outgoing" && !verificationMatched && !placement &&
    await store.isOwnSentCrossAccountCopy(userId, {
      sender: message.from,
      normalized_from_email: normalizedFromEmail(message),
      recipients: message.to,
      cc: message.cc,
    });

  const triage = senderCheck ? smtpSenderCheckTriage : ownSentCrossAccountCopy ? {
    ...fallback, queue: "fyi" as const, priority: "low" as const,
    disposition: "inbox" as const, flags: [], labelSlugs: [], dueAt: undefined,
    confidence: undefined, reason: "Copy of an email sent from another of your connected accounts.",
    source: "system" as const, summary: message.subject, suggestedAction: "No action needed; sent from another connected account.",
  } : placement === "trash" ? {
    // Only Gmail reports Trash placement today, so the stored reason and source name it.
    ...fallback, disposition: "trash" as const, queue: "fyi" as const, priority: "low" as const,
    reason: "Gmail moved this message to Trash.", source: "gmail_label" as const,
    flags: [], labelSlugs: [], dueAt: undefined, summary: message.subject, suggestedAction: "",
  } : placement === "spam" ? { ...fallback, disposition: "spam" as const } : fallback;
  return { triage, senderCheck, ownSentCrossAccountCopy, placement };
}

function newMessageRow(
  { userId, message, direction, attachments, options }: Admission,
  { provider, accountId, verificationMatched, classification }: {
    provider: string | null;
    accountId: string | undefined;
    verificationMatched: boolean;
    classification: Classification;
  },
) {
  const { triage } = classification;
  const now = new Date().toISOString();
  const card = buildEmailCardPreview({
    subject: message.subject,
    textBody: message.text,
    htmlBody: message.html
  });
  const { payload, repairedFields } = prepareEmailInsert({
    user_id: userId,
    route_key: message.routeKey,
    resend_email_id: message.resendEmailId,
    provider,
    ...(accountId ? { account_id: accountId } : {}),
    sender: message.from,
    recipients: message.to,
    cc: message.cc,
    bcc: message.bcc,
    subject: message.subject,
    text_body: message.text,
    html_body: message.html,
    message_id: message.messageId,
    references_header: message.references,
    ...(process.env.ALBARQUE_INDEPENDENT_SMTP === "true" && accountId && message.originalRecipientHints?.length
      ? { original_recipient_hints: message.originalRecipientHints } : {}),
    in_reply_to: message.inReplyTo,
    attachment_summaries: sanitizedAttachmentSummaries(attachments),
    verification_matched: verificationMatched,
    normalized_from_email: normalizedFromEmail(message),
    return_path: message.returnPath ?? null,
    dkim_domain: message.dkimDomain ?? null,
    spf_result: message.spfResult ?? null,
    dmarc_result: message.dmarcResult ?? null,
    list_id: message.listId ?? null,
    list_unsubscribe: message.listUnsubscribe ?? null,
    ...(message.mailingListMetadata ? { mailing_list_metadata: message.mailingListMetadata } : {}),
    bulk_indicators: message.bulkIndicators ?? [],
    forwarding_source: message.forwardingSource ?? "unknown",
    gmail_labels: message.gmailLabels ?? [],
    gmail_thread_id: message.gmailThreadId ?? null,
    gmail_message_id: message.gmailMessageId ?? null,
    direction,
    classifier_source: classification.ownSentCrossAccountCopy ? "policy_guard" : triage.source,
    matched_rule_id: null,
    llm_called: false,
    triage_decision_evidence: { source: triage.source, skippedLlm: true },
    ...triageInsertFields(triage, now),
    card_preview: card.preview,
    card_content_flags: card.flags,
    card_updated_at: now,
    received_at: message.receivedAt,
    // Mail already read in the provider arrives read. The receive time stands in for the
    // unknown read time so imports do not look like reads that happened today.
    ...(message.providerRead ? { opened_at: message.receivedAt } : {}),
    ...(options.searchImport ? searchImportInsertFields(message, options.searchImport, now) : {})
  });
  if (card.unicodeBoundaryAdjusted || repairedFields.length) {
    console.warn("[mail-import] repaired unicode", {
      previewBoundaryAdjusted: Boolean(card.unicodeBoundaryAdjusted),
      normalizedFieldCount: repairedFields.length,
      sourceBodyRepaired: repairedFields.includes("text_body") || repairedFields.includes("html_body"),
      previewRepaired: repairedFields.includes("card_preview"),
      metadataRepaired: repairedFields.some(field => !["text_body", "html_body", "card_preview"].includes(field)),
    });
  }
  return payload;
}

/** Inserts the message. Losing a race to another writer of the same message admits it as a duplicate. */
async function storeMessage(
  admission: Admission,
  row: Record<string, unknown>,
  accountId: string | undefined,
): Promise<{ message: StoredInboundMessage } | { outcome: InboundAdmissionOutcome }> {
  const { store, userId, message, options } = admission;
  const inserted = await store.insertMessage(row);
  if (!inserted.failure) return { message: inserted.message };
  const failure = inserted.failure;
  if (failure.code === "23505" && failure.message.includes("email_messages_user_id_resend_email_id_key")) {
    const raced = await store.findRacedMessage(userId, message.resendEmailId);
    if (raced) {
      if (raced.direction !== admission.direction) throw new Error("Message direction mismatch.");
      await recordAttachmentsAndInvites(admission, raced.id, inviteAccount(raced.account_id, accountId));
      return { outcome: { routed: true, duplicate: true } };
    }
  }
  if (message.gmailMessageId && failure.code === "23505" && failure.message.includes("email_messages_gmail_message_idx")) {
    // The Gmail ID may already be stored under a different import key (by native sync, or as
    // Albarque's own sent copy). The index is owner-wide, so leave that copy intact.
    if (options.legacyGmailConnector && await store.hasGmailMessage(userId, message.gmailMessageId)) {
      return { outcome: { routed: true, duplicate: true } };
    }
    // A sync admits only its own mailbox's copy: another mailbox's row is not this message.
    const copy = options.account && await store.findMailboxGmailMessage(userId, options.account.id, message.gmailMessageId);
    if (copy) {
      if (copy.direction !== admission.direction) throw new Error("Message direction mismatch.");
      return { outcome: { routed: true, duplicate: true } };
    }
  }
  console.error("[mail-import-store] failed", { ...mailDatabaseFailureMetadata(failure) });
  throw new Error(failure.message);
}

async function recordParticipants({ store, userId, message }: Admission, messageId: string) {
  const rows = [
    ...participantRows(userId, messageId, "from", [message.from]),
    ...participantRows(userId, messageId, "to", message.to),
    ...participantRows(userId, messageId, "cc", message.cc),
    ...participantRows(userId, messageId, "bcc", message.bcc)
  ];
  if (rows.length === 0) return;
  const failure = await store.upsertParticipants(rows);
  if (failure) {
    console.error("[email-service] email participant persistence failed:", failure.message);
  }
}

/**
 * The account a stored message's invites are recorded under, on every path that records parts on a
 * row already stored: the row's own account once it has one (the invite store refuses another
 * account for an attributed row), else the account this admission attributes the message to.
 */
function inviteAccount(storedAccountId: string | null | undefined, attributedAccountId: string | undefined) {
  return storedAccountId ?? attributedAccountId;
}

async function recordAttachmentsAndInvites(
  { store, userId, attachments, options }: Admission,
  messageId: string,
  accountId: string | null | undefined,
) {
  await recordInboundAttachments(store.attachments, userId, messageId, attachments, options.attachmentBytesById);
  await store.recordCalendarInvites({ userId, messageId, accountId, attachments, bytesById: options.attachmentBytesById });
}

/** After storing: categories, then the first exit that applies, else rules and triage settlement. */
async function settleArrival(
  admission: Admission,
  message: StoredInboundMessage,
  { triage, placement }: Classification,
  verificationMatched: boolean,
): Promise<InboundAdmissionOutcome> {
  const { store, userId } = admission;
  await applyCategoryLabels(admission, message);

  if (parseGmailForwardingConfirmation(message)) {
    await recordForwardingSetup(admission, message.id);
    return { routed: true, duplicate: false, providerConfirmation: true };
  }

  await applyClassifierLabels(admission, message.id, triage);

  if (verificationMatched) {
    return { routed: true, duplicate: false, verificationMatched: true };
  }
  // Mail the provider already filed in Trash or Spam stays where it was put.
  if (placement) return { routed: true, duplicate: false };

  // A muted conversation keeps later mail out of the Inbox: it is stored archived and skips
  // rules, triage, work extraction and Updates. Being newly added to To unmutes it instead.
  if (await store.routeMutedArrival(userId, message) === "muted") {
    return { routed: true, duplicate: false, muted: true };
  }

  const settlement = await store.settleTriage(userId, message.id);
  const matchedRuleId = settlement?.personalRule?.ruleId;
  const ruleOutcome = matchedRuleId ? { triageRuleMatched: true as const, triageRuleId: matchedRuleId } : {};

  if (settlement?.settledBy === "rules" && settlement.organizationRule) {
    return { routed: true, duplicate: false, organizationRuleMatched: true, organizationRuleIds: settlement.organizationRule.ruleIds };
  }
  return { routed: true, duplicate: false, ...ruleOutcome };
}

async function applyCategoryLabels({ store, userId }: Admission, message: StoredInboundMessage) {
  try {
    const labels = await store.activeLabels(userId);
    const currentAssignments = await store.labelAssignments(userId, message.id);
    const labelIds = deterministicAutoCategoryLabelIds(labels, currentAssignments, message);
    if (labelIds.length === 0) return;
    const failure = await store.addCategoryLabels(labelIds.map((labelId) => ({
      user_id: userId,
      message_id: message.id,
      label_id: labelId,
      source: "system",
      confidence: 1,
      reason: "Matched active automatic category by visible sender domain."
    })));
    if (failure) throw new Error(failure.message);
  } catch (error) {
    console.error("[email-service] deterministic inbound category assignment failed:", error);
  }
}

/** A provider's forwarding confirmation is mail setup, not mail to sort. */
async function recordForwardingSetup({ store, userId, message }: Admission, messageId: string) {
  const setupTriage = fallbackEmailTriageV2(message, {
    verificationMatched: false,
    providerConfirmation: true
  });
  await store.writeTriage(userId, messageId, {
    queue: setupTriage.queue, priority: setupTriage.priority, disposition: setupTriage.disposition,
    flags: setupTriage.flags, dueAt: setupTriage.dueAt ?? null, confidence: setupTriage.confidence ?? null,
    reason: setupTriage.reason,
  }, setupTriage.source === "agent" || setupTriage.source === "fallback" ? setupTriage.source : "system", {
    summary: setupTriage.summary, suggestedAction: setupTriage.suggestedAction, systemReason: setupTriage.systemReason ?? null,
  });
}

/** Labels the first classification asks for. */
async function applyClassifierLabels({ store, userId }: Admission, messageId: string, triage: EmailTriageClassification) {
  if (triage.labelSlugs.length === 0) return;
  try {
    await store.ensureDefaultLabels(userId);
    const labelIds = await store.labelIdsForSlugs(userId, triage.labelSlugs);
    if (labelIds.length > 0) {
      await store.addClassifierLabels(labelIds.map((labelId) => ({
        user_id: userId,
        message_id: messageId,
        label_id: labelId,
        source: triage.source,
        confidence: triage.confidence ?? null,
        reason: triage.reason
      })));
    }
  } catch (error) {
    console.error("[email-service] fallback label assignment failed:", error);
  }
}

function participantRows(
  userId: string,
  messageId: string,
  role: ParticipantRow["role"],
  values: string[]
): ParticipantRow[] {
  const seen = new Set<string>();
  return values.flatMap((value) => {
    const email = normalizeAddress(extractEmailAddress(value) || value);
    if (!email || seen.has(email)) return [];
    seen.add(email);
    return [{
      user_id: userId,
      message_id: messageId,
      role,
      email,
      email_normalized: email,
      display_name: displayNameFromAddress(value),
      domain: email.split("@")[1] ?? null
    }];
  });
}

function normalizedFromEmail(message: InboundMessage) {
  return message.normalizedFromEmail ?? extractEmailAddress(message.from).toLowerCase();
}

function bodyContains(message: InboundMessage, token: string) {
  return message.subject.includes(token) || message.text.includes(token) || Boolean(message.html?.includes(token));
}
