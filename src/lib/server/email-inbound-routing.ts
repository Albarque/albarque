import { smtpSenderCheckPendingReason } from "@/lib/smtp-sender-check";
import { isSmtpSenderCheck, smtpSenderCheckTriage } from "./smtp-sender-check-triage";
import { prepareEmailInsert } from "./email-persistence-json";
import { mailDatabaseFailureMetadata } from "./mail-sync-diagnostics";
import { createHash } from "crypto";
import { buildEmailCardPreview } from "@/lib/email-card-preview";
import { MAX_INBOUND_ATTACHMENTS, decodeMimeAttachmentHeaderFilename, isDegradedAttachmentFilename, resolveAttachmentFilename } from "@/lib/email-attachments";
import type { EmailAttachmentSummary, InboundEmailEvent } from "@/lib/types";
import { extractEmailAddress } from "./email-routing";
import { createSupabaseAdmin } from "./supabase-admin";
import { fallbackEmailTriageV2 } from "./email-triage-classification";
import { deterministicAutoCategoryLabelIds } from "./email-triage-label-policy";
import { ensureDefaultEmailLabels, getEmailLabelIdsForSlugs, hydrateEmailLabelsForMessages, listEmailLabels } from "./email-triage-label-store";
import { settleEmailTriage, triageInsertFields, writeEmailTriage } from "./email-triage-settlement";
import { isOwnSentCrossAccountCopy } from "./email-triage-message";
import type { EmailMessageTriageRow } from "./email-triage-types";
import { displayNameFromAddress, normalizeAddress, normalizeEmailContentId } from "./email-service-types";
import type { EmailAttachmentRow, EmailMessageRow } from "./email-service-types";
import { findRouteByKey, getFirstConfiguredConnector } from "./email-connectors";
import { parseGmailForwardingConfirmation } from "./email-forwarding";
import { isSupportVerificationForward } from "./support-verification-mail";
import { persistEmailCalendarInvites } from "./email-calendar-invites";
import { routeMutedConversationArrival } from "./email-mute";
import { finishSearchImport, searchImportInsertFields, type SearchImport } from "./email-search-import";
const ATTACHMENT_WORK_BUDGET_MS = 10_000;
const NO_STORED_CONTENT = { storagePath: null, contentSha256: null };
type RouteInboundEmailOptions = {
  sentReceipt?: string;
  legacyGmailConnector?: { id: string; userId: string };
  onTriageJobEnqueued?: (job: { userId: string; messageId: string }) => void | Promise<void>;
  attachmentBytesById?: Map<string, Buffer>;
  account?: { id: string; userId: string; provider: import("@/lib/email-accounts").MailProvider; generation: number; leaseId: string };
  /** Older mail fetched by a whole-mailbox search: stored in its provider mailbox state, never triaged. */
  searchImport?: SearchImport;
};
export async function routeInboundEmail(
  event: Omit<InboundEmailEvent, "userId" | "provider" | "verificationMatched">,
  options: RouteInboundEmailOptions = {}
) {
  if (event.direction !== "outgoing" && isSupportVerificationForward(event)) {
    return { routed: false as const, excluded: "support_verification" as const };
  }
  const attachments = event.attachments.slice(0, MAX_INBOUND_ATTACHMENTS);
  const supabase = createSupabaseAdmin();
  const route = await findRouteByKey(event.routeKey);

  if (!route) {
    return { routed: false as const };
  }

  if (options.account) {
    if (options.account.userId !== route.user_id) throw new Error("Mailbox owner mismatch.");
    const { data, error } = await supabase.from("email_accounts").select("id").eq("id",options.account.id).eq("user_id",route.user_id).eq("status","connected").eq("enabled",true).eq("generation",options.account.generation).eq("lease_id",options.account.leaseId).gt("lease_until",new Date().toISOString()).maybeSingle();
    if(error || !data) throw new Error("Mailbox lease expired.");
  }
  if (options.legacyGmailConnector && options.legacyGmailConnector.userId !== route.user_id) {
    throw new Error("Mailbox owner mismatch.");
  }
  const svixOrEmailId = event.resendEmailId;
  const direction = event.direction ?? "incoming";
  const duplicate = await supabase
    .from("email_messages")
    .select("id,account_id,direction,classifier_source,triage_decision_evidence,triage_reason")
    .eq("user_id", route.user_id)
    .eq("resend_email_id", event.resendEmailId)
    .maybeSingle();

  if (duplicate.data) {
    if (duplicate.data.direction !== direction) throw new Error("Message direction mismatch.");
    if(options.account) {
      if(duplicate.data.account_id && duplicate.data.account_id !== options.account.id) throw new Error("Message belongs to another mailbox.");
      if(!duplicate.data.account_id) {const {error}=await supabase.from("email_messages").update({account_id:options.account.id}).eq("user_id",route.user_id).eq("id",duplicate.data.id).is("account_id",null);if(error)throw new Error("Unable to associate imported message.");}
    }
    await persistEmailAttachmentRows(route.user_id, duplicate.data.id, attachments, supabase, options.attachmentBytesById);
    await persistEmailCalendarInvites({ db: supabase, userId: route.user_id, messageId: duplicate.data.id, accountId: duplicate.data.account_id ?? options.account?.id, attachments, bytesById: options.attachmentBytesById });
    // Gmail supplies the real transport headers for our confirmed sent snapshot.
    if (event.direction === "outgoing") await supabase.from("email_messages").update({ message_id: event.messageId, ...(event.gmailMessageId ? {gmail_message_id:event.gmailMessageId} : {}), gmail_thread_id: event.gmailThreadId ?? null, references_header: event.references, in_reply_to: event.inReplyTo ?? null }).eq("user_id", route.user_id).eq("id", duplicate.data.id).like("message_id", "<albarque-review-%");
    if (duplicate.data.triage_reason === smtpSenderCheckPendingReason || options.searchImport) return { routed: true as const, duplicate: true as const };


    return { routed: true as const, duplicate: true as const };
  }

  const verificationMatched = Boolean(route.verification_token && bodyContains(event, route.verification_token));

  if (verificationMatched && !route.forwarding_verified) {
    await supabase
      .from("email_routes")
      .update({
        forwarding_verified: true,
        verified_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      })
      .eq("user_id", route.user_id);
  }

  const connector = options.account || options.legacyGmailConnector
    ? null
    : await getFirstConfiguredConnector(route.user_id);
  const provider = options.account?.provider ?? (options.legacyGmailConnector ? "gmail" : connector?.provider ?? null);
  let attributedAccountId = options.account?.id;
  if (!options.account && process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL === "true") {
    const accounts = supabase.from("email_accounts")
      .select("id,enabled")
      .eq("user_id", route.user_id)
      .eq("provider", provider);
    const legacy = await (options.legacyGmailConnector
      ? accounts.eq("legacy_connector_id", options.legacyGmailConnector.id)
      : accounts.not("legacy_connector_id", "is", null)).maybeSingle();
    if (legacy.error) throw new Error("Could not resolve the legacy mailbox account.");
    if (legacy.data?.enabled === false) throw new Error("Email account is paused.");
    if (legacy.data) attributedAccountId = legacy.data.id;
  }

  const senderCheck = !verificationMatched && process.env.ALBARQUE_INDEPENDENT_SMTP === "true" &&
    await isSmtpSenderCheck(route.user_id, {
      sender: event.from, subject: event.subject, textBody: event.text, htmlBody: event.html, recipients: event.to,
      direction: event.direction, gmailLabels: event.gmailLabels,
    }, supabase);
  const fallback = fallbackEmailTriageV2(event, {
    verificationMatched,
    providerConfirmation: false,
  });
  const providerTrash = event.gmailLabels?.includes("TRASH");
  const providerPlacement = !verificationMatched &&
    (providerTrash || event.gmailLabels?.includes("SPAM"));
  const ownSentCrossAccountCopy = event.direction !== "outgoing" && !verificationMatched && !providerPlacement &&
    await isOwnSentCrossAccountCopy(route.user_id, {
      sender: event.from,
      normalized_from_email: event.normalizedFromEmail ?? extractEmailAddress(event.from).toLowerCase(),
      recipients: event.to,
      cc: event.cc,
    }, supabase);

  const triage = senderCheck ? smtpSenderCheckTriage : ownSentCrossAccountCopy ? {
    ...fallback, queue: "fyi" as const, priority: "low" as const,
    disposition: "inbox" as const, flags: [], labelSlugs: [], dueAt: undefined,
    confidence: undefined, reason: "Copy of an email sent from another of your connected accounts.",
    source: "system" as const, summary: event.subject, suggestedAction: "No action needed; sent from another connected account.",

  } : providerPlacement && providerTrash ? {
    ...fallback, disposition: "trash" as const, queue: "fyi" as const, priority: "low" as const,
    reason: "Gmail moved this message to Trash.", source: "gmail_label" as const,
    flags: [], labelSlugs: [], dueAt: undefined, summary: event.subject, suggestedAction: "",
  } : fallback;

  const now = new Date().toISOString();
  const card = buildEmailCardPreview({
    subject: event.subject,
    textBody: event.text,
    htmlBody: event.html
  });
  const { payload: messageInsert, repairedFields } = prepareEmailInsert({
      user_id: route.user_id,
      route_key: event.routeKey,
      resend_email_id: svixOrEmailId,
      provider,
      ...(attributedAccountId ? {account_id:attributedAccountId} : {}),
      sender: event.from,
      recipients: event.to,
      cc: event.cc,
      bcc: event.bcc,
      subject: event.subject,
      text_body: event.text,
      html_body: event.html,
      message_id: event.messageId,
      references_header: event.references,
      ...(process.env.ALBARQUE_INDEPENDENT_SMTP === "true" && attributedAccountId && event.originalRecipientHints?.length
        ? {original_recipient_hints: event.originalRecipientHints} : {}),
      in_reply_to: event.inReplyTo,
      attachment_summaries: sanitizedAttachmentSummaries(attachments),
      verification_matched: verificationMatched,
      normalized_from_email: event.normalizedFromEmail ?? extractEmailAddress(event.from).toLowerCase(),
      return_path: event.returnPath ?? null,
      dkim_domain: event.dkimDomain ?? null,
      spf_result: event.spfResult ?? null,
      dmarc_result: event.dmarcResult ?? null,
      list_id: event.listId ?? null,
      list_unsubscribe: event.listUnsubscribe ?? null,
      ...(event.mailingListMetadata ? {mailing_list_metadata:event.mailingListMetadata} : {}),
      bulk_indicators: event.bulkIndicators ?? [],
      forwarding_source: event.forwardingSource ?? "unknown",
      gmail_labels: event.gmailLabels ?? [],
      gmail_thread_id: event.gmailThreadId ?? null,
      gmail_message_id: event.gmailMessageId ?? null,
      direction,
      classifier_source: ownSentCrossAccountCopy ? "policy_guard" : triage.source,
      matched_rule_id: null,
      llm_called: false,
      triage_decision_evidence: { source: triage.source, skippedLlm: true },
      ...triageInsertFields(triage, now),
      card_preview: card.preview,
      card_content_flags: card.flags,
      card_updated_at: now,
      received_at: event.receivedAt,
      // Mail already read in the provider arrives read. The receive time stands in for the
      // unknown read time so imports do not look like reads that happened today.
      ...(event.providerRead ? { opened_at: event.receivedAt } : {}),
      ...(options.searchImport ? searchImportInsertFields(event, options.searchImport, now) : {})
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
  const { data: message, error: messageError } = await supabase
    .from("email_messages")
    .insert(messageInsert)
    .select("*")
    .single();

  if (messageError) {
    if (messageError.code === "23505" && messageError.message.includes("email_messages_user_id_resend_email_id_key")) {
      const recovered = await supabase
        .from("email_messages")
        .select("id,direction,classifier_source,triage_decision_evidence")
        .eq("user_id", route.user_id)
        .eq("resend_email_id", event.resendEmailId)
        .maybeSingle();
      if (recovered.data) {
        if (recovered.data.direction !== direction) throw new Error("Message direction mismatch.");
        await persistEmailAttachmentRows(route.user_id, recovered.data.id, attachments, supabase, options.attachmentBytesById);
        await persistEmailCalendarInvites({ db: supabase, userId: route.user_id, messageId: recovered.data.id, accountId: attributedAccountId, attachments, bytesById: options.attachmentBytesById });

        return { routed: true as const, duplicate: true as const };
      }
    }
    if (options.legacyGmailConnector && event.gmailMessageId &&
        messageError.code === "23505" && messageError.message.includes("email_messages_gmail_message_idx")) {
      // Native sync may already have stored this Gmail ID under a different
      // import key. The index is owner-wide, so leave that mailbox's copy intact.
      const stored = await supabase.from("email_messages")
        .select("id")
        .eq("user_id", route.user_id)
        .eq("gmail_message_id", event.gmailMessageId)
        .maybeSingle();
      if (!stored.error && stored.data) return { routed: true as const, duplicate: true as const };
    }
    console.error("[mail-import-store] failed", { ...mailDatabaseFailureMetadata(messageError) });
    throw new Error(messageError.message);
  }

  await persistEmailMessageParticipants(route.user_id, message.id, event, supabase);
  await persistEmailAttachmentRows(route.user_id, message.id, attachments, supabase, options.attachmentBytesById);
  await persistEmailCalendarInvites({ db: supabase, userId: route.user_id, messageId: message.id, accountId: attributedAccountId, attachments, bytesById: options.attachmentBytesById });
  // Older mail fetched by search skips sent-mail learning, rules, triage, work extraction, Updates and Today.
  if (options.searchImport) {
    await finishSearchImport(route.user_id, message.id, supabase);
    return { routed: true as const, duplicate: false as const, searchImport: true as const };
  }
  // A delivery check stays reviewable and is not a sent-mail writing sample or a conversation obligation.
  if (senderCheck) return { routed: true as const, duplicate: false as const };

  await applyDeterministicInboundCategoryMatches(route.user_id, message as EmailMessageTriageRow, supabase);

  const providerConfirmation = parseGmailForwardingConfirmation(message as EmailMessageRow);
  if (providerConfirmation) {
    const setupTriage = fallbackEmailTriageV2(event, {
      verificationMatched: false,
      providerConfirmation: true
    });
    await writeEmailTriage(route.user_id, message.id, {
      queue: setupTriage.queue, priority: setupTriage.priority, disposition: setupTriage.disposition,
      flags: setupTriage.flags, dueAt: setupTriage.dueAt ?? null, confidence: setupTriage.confidence ?? null,
      reason: setupTriage.reason,
    }, setupTriage.source === "agent" || setupTriage.source === "fallback" ? setupTriage.source : "system", supabase, {
      summary: setupTriage.summary, suggestedAction: setupTriage.suggestedAction, systemReason: setupTriage.systemReason ?? null,
    });
    return { routed: true as const, duplicate: false as const, providerConfirmation: true as const };
  }

  if (triage.labelSlugs.length > 0) {
    try {
      await ensureDefaultEmailLabels(route.user_id, supabase);
      const labelIds = await getEmailLabelIdsForSlugs(route.user_id, triage.labelSlugs, supabase);
      if (labelIds.length > 0) {
        await supabase.from("email_message_labels").insert(labelIds.map((labelId) => ({
          user_id: route.user_id,
          message_id: message.id,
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

  if (verificationMatched) {
    return { routed: true as const, duplicate: false as const, verificationMatched: true as const };
  }
  if (providerPlacement) return { routed: true as const, duplicate: false as const };

  // A muted conversation keeps later mail out of the Inbox: it is stored archived and skips
  // rules, triage, work extraction and Updates. Being newly added to To unmutes it instead.
  if (await routeMutedConversationArrival(route.user_id, message as EmailMessageRow, supabase) === "muted") {
    return { routed: true as const, duplicate: false as const, muted: true as const };
  }


  const settlement = await settleEmailTriage({ userId: route.user_id, messageId: message.id, db: supabase });
  const matchedRuleId = settlement?.personalRule?.ruleId;
  const ruleOutcome = matchedRuleId ? { triageRuleMatched: true as const, triageRuleId: matchedRuleId } : {};

  if (settlement?.settledBy === "rules") {
    return settlement.organizationRule
      ? { routed: true as const, duplicate: false as const, organizationRuleMatched: true as const, organizationRuleIds: settlement.organizationRule.ruleIds }
      : { routed: true as const, duplicate: false as const, ...ruleOutcome };
  }

  return { routed: true as const, duplicate: false as const, ...ruleOutcome };
}
async function applyDeterministicInboundCategoryMatches(
  userId: string,
  message: EmailMessageTriageRow,
  supabase: ReturnType<typeof createSupabaseAdmin>
) {
  try {
    const labels = await listEmailLabels(userId, { status: "active" }, supabase);
    const currentAssignments = (await hydrateEmailLabelsForMessages(userId, [message.id], supabase)).get(message.id) ?? [];
    const labelIds = deterministicAutoCategoryLabelIds(labels, currentAssignments, message);
    if (labelIds.length === 0) return;
    const { error } = await supabase.from("email_message_labels").upsert(
      labelIds.map((labelId) => ({
        user_id: userId,
        message_id: message.id,
        label_id: labelId,
        source: "system",
        confidence: 1,
        reason: "Matched active automatic category by visible sender domain."
      })),
      { onConflict: "message_id,label_id", ignoreDuplicates: true }
    );
    if (error) throw new Error(error.message);
  } catch (error) {
    console.error("[email-service] deterministic inbound category assignment failed:", error);
  }
}
async function persistEmailMessageParticipants(
  userId: string,
  messageId: string,
  event: Pick<InboundEmailEvent, "from" | "to" | "cc" | "bcc">,
  db: ReturnType<typeof createSupabaseAdmin>
) {
  const rows = [
    ...emailParticipantRows(userId, messageId, "from", [event.from]),
    ...emailParticipantRows(userId, messageId, "to", event.to),
    ...emailParticipantRows(userId, messageId, "cc", event.cc),
    ...emailParticipantRows(userId, messageId, "bcc", event.bcc)
  ];
  if (rows.length === 0) return;
  const { error } = await db
    .from("email_message_participants")
    .upsert(rows, { onConflict: "user_id,message_id,role,email_normalized" });
  if (error) {
    console.error("[email-service] email participant persistence failed:", error.message);
  }
}
async function persistEmailAttachmentRows(
  userId: string,
  messageId: string,
  attachments: EmailAttachmentSummary[],
  db: ReturnType<typeof createSupabaseAdmin>,
  bytesByAttachmentId?: Map<string, Buffer>
) {
  if (!Array.isArray(attachments) || attachments.length === 0) return;
  const deadline = Date.now() + ATTACHMENT_WORK_BUDGET_MS;
  const signal = AbortSignal.timeout(ATTACHMENT_WORK_BUDGET_MS);
  const expired = () => signal.aborted || Date.now() >= deadline;
  const { data: existingData } = await db
    .from("email_attachments")
    .select("id, filename, content_id, content_sha256, provider_attachment_id, storage_path")
    .eq("user_id", userId)
    .eq("message_id", messageId);
  const existingRows = (existingData ?? []) as Array<Pick<EmailAttachmentRow, "id" | "filename" | "content_id" | "content_sha256" | "provider_attachment_id" | "storage_path">>;

  // Seed only from stored rows for this owner and message. Cache failed attempts
  // as well, so repeated parts cannot multiply writes during a storage failure.
  const storedPathsByHash = new Map<string, string | null>();
  for (const row of existingRows) {
    if (row.content_sha256 && row.storage_path) storedPathsByHash.set(row.content_sha256, row.storage_path);
  }
  let storage: ReturnType<typeof createSupabaseAdmin>["storage"] | undefined;
  const rows = [];
  // Past the time budget, still record each attachment without its content so
  // the message never silently loses attachments; a later resync can fill them in.
  let withoutContent = 0;
  for (const attachment of attachments) {
    const overBudget = expired();
    if (overBudget) withoutContent += 1;
    let filename = resolveAttachmentFilename(
      attachment.filename,
      decodeMimeAttachmentHeaderFilename(attachment.disposition, ["filename", "name"]),
    );
    const contentType = attachment.contentType || "application/octet-stream";
    const bytes = attachment.id ? bytesByAttachmentId?.get(attachment.id) : undefined;
    const storedContent = overBudget ? NO_STORED_CONTENT : await storeInboundAttachmentContent({
      userId,
      messageId,
      contentType,
      downloadUrl: attachment.downloadUrl,
      bytes,
      storedPathsByHash,
      signal,
      expired,
      storage: () => storage ??= createSupabaseAdmin({ signal }).storage,
    });
    const contentId = normalizeEmailContentId(attachment.contentId) ?? null;
    const providerAttachmentId = attachment.id ?? null;

    const matchingExisting = existingRows.filter(
      (existing) =>
        (storedContent.contentSha256 && existing.content_sha256 === storedContent.contentSha256) ||
        (providerAttachmentId && existing.provider_attachment_id === providerAttachmentId),
    );
    if (
      overBudget &&
      (matchingExisting.length > 0 ||
        existingRows.some((existing) => existing.filename === filename && (existing.content_id ?? null) === contentId))
    ) {
      // Already recorded; never replace a stored row with an empty one.
      withoutContent -= 1;
      continue;
    }
    if (isDegradedAttachmentFilename(filename)) {
      const cleanExisting = matchingExisting.find(
        (existing) => !isDegradedAttachmentFilename(existing.filename),
      );
      if (cleanExisting) {
        filename = cleanExisting.filename;
      } else if (storedContent.contentSha256) {
        const { data: sameHashRows } = await db
          .from("email_attachments")
          .select("filename,content_sha256")
          .eq("user_id", userId)
          .eq("content_sha256", storedContent.contentSha256)
          .limit(10);
        const cleanMatch = ((sameHashRows ?? []) as Array<{ filename?: string | null }>).find(
          (row) => !isDegradedAttachmentFilename(row.filename),
        );
        if (cleanMatch?.filename) {
          filename = cleanMatch.filename;
        }
      }
    } else {
      for (const existing of matchingExisting) {
        const isStalePlaceholder = Boolean(storedContent.storagePath && !existing.storage_path);
        if (!isStalePlaceholder && isDegradedAttachmentFilename(existing.filename)) {
          await db
            .from("email_attachments")
            .update({ filename })
            .eq("user_id", userId)
            .eq("id", existing.id);
          existing.filename = filename;
        }
      }
    }

    if (storedContent.storagePath) {
      const stalePlaceholders = existingRows.filter(
        (existing) =>
          !existing.storage_path &&
          ((providerAttachmentId && existing.provider_attachment_id === providerAttachmentId) ||
           (existing.filename === filename && (existing.content_id ?? null) === contentId))
      );
      if (stalePlaceholders.length > 0) {
        await db
          .from("email_attachments")
          .delete()
          .eq("user_id", userId)
          .in("id", stalePlaceholders.map((p) => p.id));
      }
    } else {
      const hasStoredMatch = existingRows.some(
        (existing) =>
          Boolean(existing.storage_path) &&
          existing.filename === filename &&
          (existing.content_id ?? null) === contentId
      );
      if (hasStoredMatch) continue;

      const hasExistingPlaceholder = existingRows.some(
        (existing) =>
          !existing.storage_path &&
          ((providerAttachmentId && existing.provider_attachment_id === providerAttachmentId) ||
           (existing.filename === filename && (existing.content_id ?? null) === contentId))
      );
      if (hasExistingPlaceholder) continue;
    }

    rows.push({
      user_id: userId,
      message_id: messageId,
      filename,
      content_type: contentType,
      size_bytes: typeof attachment.size === "number" ? attachment.size : null,
      disposition: attachment.disposition ?? null,
      content_id: contentId,
      provider_attachment_id: providerAttachmentId,
      storage_bucket: "email-attachments",
      storage_path: storedContent.storagePath,
      content_sha256: storedContent.contentSha256
    });
  }
  if (withoutContent > 0) {
    console.warn(
      `[email-service] attachment time budget ran out; ${withoutContent} attachment(s) recorded without stored content`,
    );
  }
  // Gmail can give a replayed byte stream a fresh attachment id. A verified
  // content hash is therefore the primary identity whenever bytes are stored.
  const fingerprintedRows = rows.filter((row) => row.content_sha256);
  const identifiedRows = rows.filter((row) => !row.content_sha256 && row.provider_attachment_id);
  const unidentifiedRows = rows.filter((row) => !row.content_sha256 && !row.provider_attachment_id);
  const results = await Promise.all([
    fingerprintedRows.length > 0
      ? db.from("email_attachments").upsert(fingerprintedRows, {
        onConflict: "user_id,message_id,content_sha256",
        ignoreDuplicates: true
      })
      : Promise.resolve({ error: null }),
    identifiedRows.length > 0
      ? db.from("email_attachments").upsert(identifiedRows, { onConflict: "user_id,message_id,provider_attachment_id" })
      : Promise.resolve({ error: null }),
    unidentifiedRows.length > 0
      ? db.from("email_attachments").upsert(unidentifiedRows, { onConflict: "user_id,message_id,filename,content_id" })
      : Promise.resolve({ error: null })
  ]);
  for (const result of results) {
    if (result.error) {
      console.error("[email-service] email attachment metadata persistence failed:", result.error.message);
    }
  }
}
function sanitizedAttachmentSummaries(attachments: EmailAttachmentSummary[]) {
  return attachments.map(({ downloadUrl: _downloadUrl, ...attachment }) => ({
    ...attachment,
    filename: resolveAttachmentFilename(
      attachment.filename,
      decodeMimeAttachmentHeaderFilename(attachment.disposition, ["filename", "name"]),
    ),
  }));
}
async function storeInboundAttachmentContent({
  userId,
  messageId,
  contentType,
  downloadUrl,
  bytes,
  storedPathsByHash,
  signal,
  expired,
  storage,
}: {
  userId: string;
  messageId: string;
  contentType: string;
  downloadUrl?: string;
  bytes?: Buffer;
  storedPathsByHash: Map<string, string | null>;
  signal: AbortSignal;
  expired: () => boolean;
  storage: () => ReturnType<typeof createSupabaseAdmin>["storage"];
}) {
  try {
    let buffer: Buffer | undefined = bytes;
    if (!buffer && downloadUrl) {
      const response = await fetch(downloadUrl, { signal });
      if (!response.ok) return NO_STORED_CONTENT;
      buffer = Buffer.from(await response.arrayBuffer());
    }
    if (!buffer || expired()) return NO_STORED_CONTENT;
    const contentSha256 = createHash("sha256").update(buffer).digest("hex");
    // The fingerprint is intentionally independent of Gmail's mutable
    // attachment id and filename, which may both differ across replayed API
    // deliveries of the same message bytes.
    const path = `${userId}/${messageId}/${contentSha256}`;
    const storedPath = storedPathsByHash.get(contentSha256);
    if (storedPath !== undefined) {
      return storedPath ? { storagePath: storedPath, contentSha256 } : NO_STORED_CONTENT;
    }
    if (expired()) return NO_STORED_CONTENT;
    storedPathsByHash.set(contentSha256, null);
    const { error } = await storage().from("email-attachments").upload(path, buffer, {
      contentType,
      upsert: true
    });
    if (error) {
      console.error("[email-service] email attachment content persistence failed:", error.message);
      return NO_STORED_CONTENT;
    }
    storedPathsByHash.set(contentSha256, path);
    return { storagePath: path, contentSha256 };
  } catch (error) {
    console.error(
      "[email-service] email attachment content persistence failed:",
      error instanceof Error ? error.message : "unknown error"
    );
    return NO_STORED_CONTENT;
  }
}
function emailParticipantRows(
  userId: string,
  messageId: string,
  role: "from" | "to" | "cc" | "bcc",
  values: string[]
) {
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
function bodyContains(event: Omit<InboundEmailEvent, "userId" | "provider" | "verificationMatched">, token: string) {
  return event.subject.includes(token) || event.text.includes(token) || Boolean(event.html?.includes(token));
}
