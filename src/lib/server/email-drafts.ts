import { mergeSmtpSenderOptions, suggestReplySender, type ReplySenderSuggestion } from "@/lib/smtp-sender-options";
import { hydrateSentFollowUpContext } from "./email-sent-follow-up-context";
import { mergeAccountDraftingPreferences } from "@/lib/email-account-preferences";
import { nativeSendId } from "@/lib/email-accounts";
import { MailAccountReadOnlyError, connectorForAccount, loadMailAccount, mailAccountReadOnly } from "./mail-accounts";
import { gmailMailSenders, requireMailSender } from "./mail-senders";
import { authorizedSmtpSender } from "./independent-smtp";
import { assertSameSmtpDraftSender, bindSmtpDraftSender } from "./email-draft-sender";
import { profileSelfEmails } from "@/lib/email-self-identities";
import { renderReplyPresentation, normalizeReplyGreeting } from "@/lib/email-reply-presentation";
import { validateRecipientAddresses } from "@/lib/email-draft-recipients";
import { randomUUID } from "crypto";
import { contactEmails } from "@/lib/contact-emails";
import { normalizeFullEmailBody } from "@/lib/email-body-text";
import { joinForwardDraft, splitForwardDraft } from "@/lib/email-forward-draft-body";
import { renderBasicEmailFormatting } from "@/lib/email-basic-format";
import { sanitizeEmailHtmlBody } from "@/lib/email-html-sanitizer";
import { appendEmailDraftSignature, greetingTemplateForLanguage, normalizeEmailDraftSignature, normalizeEmailDraftingPreferences, renderEmailReplyHtml, sanitizeDraftReplyBody } from "@/lib/email-drafting-preferences";
import { normalizeEmailLanguage, REPLY_NAME_PLACEHOLDERS } from "@/lib/email-language";
import { hasSavedReplyPlaceholder } from "@/lib/email-saved-replies";
import type { EmailDraftSignature, EmailDraftingPreferences, EmailDraftState, EmailAttachmentSummary, EmailProvider, PendingEmailDraft, EmailRecipientSuggestion, Workspace } from "@/lib/types";
import { EmailServiceConfigError, getEmailDomain } from "./email-config";
import { extractEmailAddress } from "./email-routing";
import { createSupabaseAdmin } from "./supabase-admin";
import { listMailboxSentMessages } from "./email-sent-mailbox";
import { decryptForUser, encryptForUser } from "./user-data-keys";
import { getWorkspaceForUser } from "./workspace-store";
import { activeDraftStates, isEditableDraftState, inboundDraftState, inboxVisibleDraftStates, rejectDraftUpdate, saveDraftUpdate } from "./email-draft-lifecycle";
import { recordDraftFailureEvent } from "./draft-failure-telemetry";
import { writeEmailTriage } from "./email-triage-settlement";
import { EmailServiceConflictError, EmailServiceNotFoundError, displayNameFromAddress, normalizeAddress, normalizeEmailContentId, normalizeEmailList } from "./email-service-types";
import type { EmailAttachmentRow, EmailConnectorRow, EmailDraftAttachmentRow, EmailDraftRow, EmailDraftStateRow, EmailMessageRow, EmailSendClaimRow, EmailSendResult } from "./email-service-types";
import { getFirstConfiguredConnector, getFirstConfiguredConnectorForUser } from "./email-connectors";
import { applySentCalendarReply, calendarReplyForDraft } from "./calendar-invite-reply";
import { claimDraftSend, deliverClaimedSend, emailSendWorkflowError, failClaimedEmailSend } from "./email-send-workflow";
import { OutboundSendFailure, type OutboundMessage, type OutboundSender } from "./outbound-sender";
import { draftSendingProvider, resolveOutboundSender, type ResolvedOutboundSender } from "./outbound-sender-resolver";
import { isInlineImageType } from "@/lib/email-inline-types";
type DraftRecipients = {
  toEmail: string;
  ccEmails: string[];
  bccEmails: string[];
  replyMode: "reply_all" | "sender_only" | "custom";
};
function draftRecipientsForMessage(
  row: EmailMessageRow,
  connector?: Pick<EmailConnectorRow, "from_email"> | null,
  replyMode: "reply_all" | "sender_only" | "custom" = "reply_all",
  selfEmails: string[] = []
): DraftRecipients {
  const ownAddresses = new Set([...selfEmails.map(normalizeAddress), normalizeAddress(connector?.from_email), row.direction === "outgoing" ? normalizeAddress(extractEmailAddress(row.sender)) : undefined]);
  const toEmail = row.direction === "outgoing" ? normalizeEmailList(row.recipients ?? []).find(email => !ownAddresses.has(normalizeAddress(email))) ?? "" : extractEmailAddress(row.sender);
  const excluded = new Set(
    [
      normalizeAddress(toEmail),
      ...ownAddresses,
      ...normalizeEmailList([...(row.bcc ?? [])]).map(normalizeAddress)
    ].filter((value): value is string => Boolean(value))
  );

  const ccEmails = normalizeEmailList([...(row.recipients ?? []), ...(row.cc ?? [])]).filter((email) => {
    const normalized = normalizeAddress(email);
    return normalized ? !excluded.has(normalized) && !isAlbarqueRouteAddress(normalized) : false;
  });

  return {
    toEmail,
    ccEmails: replyMode === "sender_only" ? [] : ccEmails,
    bccEmails: [],
    replyMode
  };
}
function isAlbarqueRouteAddress(email?: string) {
  if (!email) return false;
  return email.endsWith(`@${getEmailDomain().toLowerCase()}`);
}
export type EmailDraftRevisionReason = "initial" | "thread_reply" | "manual_revise" | "queue_change" | "regeneration";
function assertReceivingAccountKnown(message: Pick<EmailMessageRow, "account_id">) {
  if (process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL === "true" && !message.account_id) {
    throw new EmailServiceConflictError("The original receiving account could not be identified. Reconnect the original mailbox in Settings before replying.");
  }
}
async function appendEmailDraftRevision(
  supabase: ReturnType<typeof createSupabaseAdmin>,
  userId: string,
  draft: Pick<EmailDraftRow, "id" | "subject" | "summary" | "action_items" | "compose_signature">,
  plaintextReply: string,
  revision: number,
  reason: EmailDraftRevisionReason
) {
  const renderedBody = renderReplyPresentation(plaintextReply, parseComposeSignature(draft.compose_signature));
  const { error } = await supabase
    .from("email_draft_revisions")
    .insert({
      draft_id: draft.id,
      user_id: userId,
      revision,
      subject: draft.subject,
      body: await encryptForUser(userId, renderedBody, supabase),
      summary: draft.summary,
      action_items: draft.action_items,
      reason
    });
  if (error) throw new Error(error.message);
}
export async function listPendingEmailDrafts(userId: string): Promise<PendingEmailDraft[]> {
  const supabase = createSupabaseAdmin();
  const { data, error } = await supabase
    .from("email_drafts")
    .select("*, email_messages:email_messages!email_drafts_message_id_fkey(*)")
    .eq("user_id", userId)
    // RSVP drafts are sent from the invite card and never shown as editable drafts.
    .not("draft_kind", "in", "(new,calendar_reply)")
    .in("state", inboxVisibleDraftStates)
    .order("updated_at", { ascending: false });

  if (error) {
    throw new Error(error.message);
  }

  const rows = (data ?? []) as EmailDraftRow[];
  return mapOwnedDraftRows(userId, rows, await loadDraftAttachments(userId, rows.map(row => row.id), supabase));
}
export async function listEmailMailboxDrafts(userId: string, mailbox: "drafts" | "sent"): Promise<PendingEmailDraft[]> {
  const supabase = createSupabaseAdmin();
  const states = mailbox === "drafts" ? inboxVisibleDraftStates : ["sent", "delivered", "delivery_unknown"];
  const { data, error } = await supabase.from("email_drafts")
    // Original email bodies/HTML and provider payloads are not used by this list
    // or its compose/sent detail. Keep only the source envelope for reply defaults.
    .select("id,account_id,provider,draft_kind,from_email,to_email,to_emails,cc_emails,bcc_emails,reply_mode,subject,summary,suggested_reply,compose_signature,high_priority,reply_language,action_items,state,last_error,send_method,sent_message_id,created_at,updated_at,email_messages:email_messages!email_drafts_message_id_fkey(sender,recipients,cc,bcc,direction,received_at,attachment_summaries)")
    .eq("user_id", userId).neq("draft_kind", "calendar_reply").in("state", states).order("updated_at", { ascending: false });
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as EmailDraftRow[];
  const sentIds = rows.filter(row => ["sent", "delivered"].includes(row.state)).map(row => row.id);
  const [attachmentMap, mapped, attempts] = await Promise.all([
    loadDraftAttachments(userId, rows.map(row => row.id), supabase),
    mapOwnedDraftRows(userId, rows),
    sentIds.length ? supabase.from("email_send_attempts").select("draft_id,completed_at")
      .eq("user_id", userId).eq("status", "succeeded").in("draft_id", sentIds)
      .order("completed_at", { ascending: false }) : Promise.resolve({ data: [], error: null }),
  ]);
  if (attempts.error) throw new Error(attempts.error.message);
  const sentTimes = new Map<string, string>();
  for (const attempt of attempts.data ?? []) {
    if (attempt.completed_at && !sentTimes.has(attempt.draft_id)) sentTimes.set(attempt.draft_id, attempt.completed_at);
  }
  const items = mapped.map(item => ({ ...item, attachments: attachmentMap.get(item.id) ?? item.attachments, sentAt: sentTimes.get(item.id) }));
  if (mailbox !== "sent") return items;
  // Mail sent from Gmail, Outlook or another app arrives through mailbox sync.
  // A sync read failure must not hide the user's Albarque sends.
  const external = await listMailboxSentMessages(userId, rows.map(row => ({ ...row, sentAt: sentTimes.get(row.id) })), supabase).catch(error => {
    console.error("[mailbox-sent] could not load provider-synced sent mail:", error instanceof Error ? error.message : String(error));
    return [];
  });
  const sentTime = (item: PendingEmailDraft) => Date.parse(item.sentAt ?? item.updatedAt) || 0;
  return [...items, ...external].sort((left, right) => sentTime(right) - sentTime(left));
}
export async function getEmailComposeContext(input: {
  userId: string;
  query?: string;
  accountId?: string;
  emails?: string[];
  recipientLookup?: "prefetch" | "search";
  signatureOnly?: boolean;
}): Promise<{ signature: EmailDraftSignature; recipients: EmailRecipientSuggestion[] }> {
  const supabase = createSupabaseAdmin();
  const query = input.query?.trim().toLocaleLowerCase() ?? "";
  const requestedEmails = new Set(
    (input.emails ?? []).map((email) => normalizeAddress(extractEmailAddress(email))).filter((email): email is string => Boolean(email))
  );
  const context = Promise.all([
    getWorkspaceForUser(input.userId, supabase),
    input.accountId ? connectorForAccount(input.userId,input.accountId) : process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL === "true" ? Promise.resolve(null) : getFirstConfiguredConnector(input.userId),
  ]);
  if (input.signatureOnly) {
    const [workspace, connector] = await context;
    const signature = normalizeEmailDraftSignature(await resolveEmailDraftingPreferences(input.userId, workspace, connector, supabase));
    return { signature, recipients: [] };
  }
  const [[workspace, connector], contactsResult, participantsResult, draftsResult, routeResult] = await Promise.all([
    context,
    supabase.from("workspace_contacts").select("email,label,updated_at").eq("user_id", input.userId).not("email", "is", null).order("updated_at", { ascending: false }).limit(120),
    supabase.from("email_message_participants").select("email,email_normalized,display_name,created_at").eq("user_id", input.userId).order("created_at", { ascending: false }).limit(500),
    supabase.from("email_drafts").select("to_email,to_emails,cc_emails,bcc_emails,updated_at").eq("user_id", input.userId).neq("state", "rejected").order("updated_at", { ascending: false }).limit(300),
    supabase.from("email_routes").select("agent_email").eq("user_id", input.userId).maybeSingle()
  ]);
  for (const result of [contactsResult, participantsResult, draftsResult, routeResult]) {
    if (result.error) throw new Error(result.error.message);
  }

  const signature = input.recipientLookup
    ? normalizeEmailDraftSignature(undefined)
    : normalizeEmailDraftSignature(await resolveEmailDraftingPreferences(input.userId, workspace, connector, supabase));
  const excluded = new Set(
    [connector?.from_email, routeResult.data?.agent_email]
      .map((email) => normalizeAddress(email))
      .filter((email): email is string => Boolean(email))
  );
  const candidates = new Map<string, { email: string; displayName?: string; contactName?: string; lastUsedAt?: string; uses: number }>();
  const add = (rawEmail: string | null | undefined, displayName?: string | null, lastUsedAt?: string | null, source: "contact" | "history" | "draft" = "history") => {
    const email = normalizeAddress(extractEmailAddress(rawEmail ?? ""));
    if (!email || !email.includes("@") || excluded.has(email) || isAlbarqueRouteAddress(email)) return;
    const current = candidates.get(email) ?? { email, uses: 0 };
    const name = displayName?.trim().slice(0, 160);
    if (source === "contact" && name) current.contactName = name;
    if (!current.displayName && name) current.displayName = name;
    if (lastUsedAt && (!current.lastUsedAt || lastUsedAt > current.lastUsedAt)) current.lastUsedAt = lastUsedAt;
    current.uses += 1;
    candidates.set(email, current);
  };

  for (const contact of (contactsResult.data ?? []) as Array<{ email?: string | null; label?: string | null; updated_at?: string | null }>) add(contact.email, contact.label, contact.updated_at, "contact");
  for (const contact of workspace.contacts ?? []) for (const email of contactEmails(contact)) add(email, contact.label, contact.updatedAt, "contact");
  for (const participant of (participantsResult.data ?? []) as Array<{ email?: string | null; email_normalized?: string | null; display_name?: string | null; created_at?: string | null }>) add(participant.email_normalized ?? participant.email, participant.display_name, participant.created_at, "history");
  for (const draft of (draftsResult.data ?? []) as Array<{ to_email?: string | null; to_emails?: string[] | null; cc_emails?: string[] | null; bcc_emails?: string[] | null; updated_at?: string | null }>) {
    for (const email of [...(draft.to_emails?.length ? draft.to_emails : [draft.to_email]), ...(draft.cc_emails ?? []), ...(draft.bcc_emails ?? [])]) add(email, undefined, draft.updated_at, "draft");
  }

  const recipients = Array.from(candidates.values())
    .map((candidate) => ({ ...candidate, displayName: candidate.contactName ?? candidate.displayName }))
    .filter((candidate) => !requestedEmails.size || requestedEmails.has(candidate.email))
    .filter((candidate) => !query || candidate.email.includes(query) || candidate.displayName?.toLocaleLowerCase().includes(query))
    .sort((left, right) => {
      const rank = (candidate: typeof left) => {
        if (!query) return 4;
        const name = candidate.displayName?.toLocaleLowerCase() ?? "";
        if (name.startsWith(query)) return 0;
        if (candidate.email.startsWith(query)) return 1;
        if (name.includes(query)) return 2;
        return 3;
      };
      return rank(left) - rank(right)
        || (right.uses - left.uses)
        || String(right.lastUsedAt ?? "").localeCompare(String(left.lastUsedAt ?? ""))
        || left.email.localeCompare(right.email);
    })
    .slice(0, input.recipientLookup === "prefetch" ? 120 : 8)
    .map(({ email, displayName, lastUsedAt }) => ({ email, ...(displayName ? { displayName } : {}), ...(lastUsedAt ? { lastUsedAt } : {}) }));
  return { signature, recipients };
}
/** Owner-scoped read for reopening a chat-created standalone draft. */
export async function getStandaloneEmailDraft(userId: string, draftId: string): Promise<PendingEmailDraft | null> {
  const db = createSupabaseAdmin();
  const { data, error } = await db.from("email_drafts").select("*, email_messages:email_messages!email_drafts_message_id_fkey(*)")
    .eq("user_id", userId).eq("id", draftId).eq("draft_kind", "new").maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const attachments = await loadDraftAttachments(userId, [draftId], db);
  return mapOwnedDraftRow(userId, data as EmailDraftRow, attachments.get(draftId) ?? []);
}
export async function getEmailDraftSnapshot(userId: string, draftId: string): Promise<PendingEmailDraft | null> {
  const db = createSupabaseAdmin();
  const { data, error } = await db.from("email_drafts")
    .select("*, email_messages:email_messages!email_drafts_message_id_fkey(*)")
    .eq("user_id", userId).eq("id", draftId)
    .eq("email_messages.user_id", userId)
    .maybeSingle();
  if (error) throw new Error("Could not read draft.");
  if (!data) return null;
  const attachments = await loadDraftAttachments(userId, [draftId], db);
  return mapOwnedDraftRow(userId, data as EmailDraftRow, attachments.get(draftId) ?? []);
}
async function rememberNativeAlias(userId:string,accountId:string,email:string) {
  const {error} = await createSupabaseAdmin().from("email_account_verified_reply_aliases").upsert(
    {user_id:userId,account_id:accountId,email:email.toLowerCase()},
    {onConflict:"user_id,account_id,email",ignoreDuplicates:true}
  );
  if (error) throw new EmailServiceConflictError("Unable to bind this verified Gmail alias.");
}
export async function createStandaloneEmailDraft(input: {
  clientDraftId?: string;
  smtpIdentityId?: string;
  userId: string;
  accountId?: string;
  fromEmail?: string;
  toEmail?: string;
  toEmails?: string[];
  ccEmails?: string[];
  bccEmails?: string[];
  subject?: string;
  body?: string;
  highPriority?: boolean;
  composeSignature?: EmailDraftSignature;
  outreachCandidateId?: string;
  outreachOpportunityId?: string | null;
}): Promise<PendingEmailDraft> {
  const supabase = createSupabaseAdmin();
  validateHighPriority(input.highPriority);
  if (input.clientDraftId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.clientDraftId)) throw new EmailServiceConflictError("Invalid draft request ID.");
  const smtp = await bindSmtpDraftSender(input.userId, input.smtpIdentityId, input.accountId || null, input.fromEmail ?? "");
  if(process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL === "true" && !input.accountId && !smtp) throw new EmailServiceConflictError("Select a sending account before composing mail.");
  const connector = input.accountId ? await connectorForAccount(input.userId,input.accountId) : smtp ? {provider:"imap" as const,from_email:smtp.fromEmail} : await getFirstConfiguredConnector(input.userId);
  if (!connector) throw new EmailServiceConfigError("Connect an email account before composing mail.");
  const fromEmail = smtp ? String(smtp.fromEmail) : input.fromEmail === undefined ? connector.from_email : input.accountId
    ? await requireMailSender(await loadMailAccount(input.userId, input.accountId), input.fromEmail)
    : input.fromEmail.toLowerCase() === connector.from_email.toLowerCase() ? connector.from_email
    : (() => { throw new EmailServiceConflictError("Select a connected Gmail account to use an alias."); })();
  if (!smtp && input.accountId && fromEmail.toLowerCase() !== connector.from_email.toLowerCase()) await rememberNativeAlias(input.userId,input.accountId,fromEmail);
  const defaultSignature = smtp?.signature ?? input.composeSignature ?? (input.accountId ? normalizeEmailDraftSignature(await resolveEmailDraftingPreferences(input.userId, await getWorkspaceForUser(input.userId, supabase), connector, supabase)) : undefined);
  const now = new Date().toISOString();
  const toEmails = normalizeEmailList(input.toEmails ?? (input.toEmail ? [input.toEmail] : []));
  const { data, error } = await supabase
    .from("email_drafts")
    .insert({
      ...smtp?.columns,
      ...(input.clientDraftId ? { id: input.clientDraftId } : {}),
      user_id: input.userId,
      message_id: null,
      ...(input.accountId ? {account_id:input.accountId} : {}),
      provider: connector.provider,
      draft_kind: "new",
      to_email: toEmails[0] ?? "",
      to_emails: toEmails,
      cc_emails: normalizeEmailList(input.ccEmails ?? []),
      bcc_emails: normalizeEmailList(input.bccEmails ?? []),
      reply_mode: "sender_only",
      from_email: fromEmail,
      subject: input.subject?.trim() ?? "",
      high_priority: input.highPriority ?? false,
      summary: "New email",
      suggested_reply: await encryptForUser(input.userId, input.body ?? "", supabase),
      compose_signature: defaultSignature ? normalizeEmailDraftSignature(defaultSignature) : null,
      outreach_candidate_id: input.outreachCandidateId ?? null,
      outreach_opportunity_id: input.outreachOpportunityId ?? null,
      action_items: ["Review and send the composed email."],
      state: inboundDraftState,
      last_error: null,
      sent_message_id: null,
      send_method: null,
      updated_at: now
    })
    .select("*, email_messages:email_messages!email_drafts_message_id_fkey(*)")
    .single();
  if (error?.code === "23505" && input.clientDraftId) {
    const existing = await getStandaloneEmailDraft(input.userId, input.clientDraftId);
    const same = existing && existing.smtpIdentityId === input.smtpIdentityId && existing.state === "draft" && existing.suggestedReply === (input.body ?? "")
      && existing.subject === (input.subject?.trim() ?? "")
      && Boolean(existing.highPriority) === (input.highPriority ?? false)
      && (!input.composeSignature || JSON.stringify(existing.composeSignature) === JSON.stringify(normalizeEmailDraftSignature(input.composeSignature)))
      && (!input.accountId || existing.accountId === input.accountId)
      && (existing.senderEmail ?? existing.fromEmail).toLowerCase() === fromEmail.toLowerCase()
      && JSON.stringify(existing.toEmails ?? []) === JSON.stringify(toEmails)
      && JSON.stringify(existing.ccEmails ?? []) === JSON.stringify(normalizeEmailList(input.ccEmails ?? []))
      && JSON.stringify(existing.bccEmails ?? []) === JSON.stringify(normalizeEmailList(input.bccEmails ?? []));
    if (same) return existing;
    throw new EmailServiceConflictError("This draft already exists or has changed. Open Inbox drafts to review it before saving again.");
  }
  if (error || !data) throw new Error(error?.message ?? "Could not create email draft.");
  return mapOwnedDraftRow(input.userId, data as EmailDraftRow, []);
}
type EmailDraftUpdateInput = string | {
  smtpIdentityId?: string;
  highPriority?: boolean;
  accountId?: string;
  fromEmail?: string;
  suggestedReply?: string;
  recipientName?: string;
  recipientLanguage?: string;
  toEmail?: string;
  toEmails?: string[];
  subject?: string;
  replyMode?: "reply_all" | "sender_only" | "custom";
  ccEmails?: string[];
  bccEmails?: string[];
  composeSignature?: EmailDraftSignature;
  expectedUpdatedAt?: string;
};
export async function updateEmailDraft(userId: string, draftId: string, input: EmailDraftUpdateInput) {
  const supabase = createSupabaseAdmin();
  const { data: draft, error: draftError } = await supabase
    .from("email_drafts")
    .select("id,state,draft_kind,revision_count,suggested_reply,to_email,to_emails,reply_language,updated_at,account_id,smtp_identity_id,from_email,provider,forward_html_body")
    .eq("user_id", userId)
    .eq("id", draftId)
    .maybeSingle();

  if (draftError) {
    throw new Error(draftError.message);
  }
  if (!draft) {
    throw new EmailServiceNotFoundError("Draft not found.");
  }
  if (!isEditableDraftState((draft as EmailDraftStateRow).state)) {
    throw new EmailServiceConflictError(`Draft is ${(draft as EmailDraftStateRow).state} and cannot be edited.`);
  }

  let normalizedInput = typeof input === "string" ? { suggestedReply: input } : input;
  validateHighPriority(normalizedInput.highPriority);
  if ((normalizedInput.smtpIdentityId !== undefined && normalizedInput.smtpIdentityId !== draft.smtp_identity_id) ||
      (draft.smtp_identity_id && normalizedInput.fromEmail !== undefined && normalizedInput.fromEmail.toLowerCase() !== draft.from_email.toLowerCase())) {
    throw new EmailServiceConflictError("This draft is bound to its original sending identity.");
  }
  const bindingAccount = Boolean(normalizedInput.accountId && !draft.account_id);
  if (normalizedInput.accountId && normalizedInput.accountId !== draft.account_id) {
    if (draft.account_id) throw new EmailServiceConflictError("Draft sending identity cannot be changed. Create a new draft.");
    const account = await loadMailAccount(userId, normalizedInput.accountId);
    if (account.status !== "connected" || account.enabled === false) throw new EmailServiceConflictError("Connect and enable this email account before sending.");
    if (account.email.toLowerCase() !== String(draft.from_email).toLowerCase() || account.provider !== draft.provider) {
      throw new EmailServiceConflictError("Select the original sending address and provider for this draft.");
    }
  }
  let fromEmail: string | undefined;
  if (normalizedInput.fromEmail !== undefined && normalizedInput.fromEmail !== draft.from_email) {
    if (draft.draft_kind !== "new") throw new EmailServiceConflictError("The sender of this reply or forward is fixed to its original identity.");
    const boundAccountId = draft.account_id ?? normalizedInput.accountId;
    if (!boundAccountId) throw new EmailServiceConflictError("Select a connected Gmail account to use an alias.");
    const account = await loadMailAccount(userId, boundAccountId);
    fromEmail = await requireMailSender(account, normalizedInput.fromEmail);
    if (fromEmail.toLowerCase() !== account.email.toLowerCase()) await rememberNativeAlias(userId,boundAccountId,fromEmail);
  }
  const decryptedDraftReply = await decryptForUser(userId, String((draft as { suggested_reply?: string | null }).suggested_reply ?? ""), supabase);
  const recipientName = typeof normalizedInput.recipientName === "string" ? normalizedInput.recipientName.trim() : "";
  if (recipientName) {
    const currentBody = decryptedDraftReply;
    const language =
      normalizeEmailLanguage(normalizedInput.recipientLanguage) ||
      normalizeEmailLanguage((draft as { reply_language?: string | null }).reply_language) ||
      "en";
    const workspace = await getWorkspaceForUser(userId, supabase);
    const preferences = await resolveEmailDraftingPreferences(userId, workspace, draft.account_id ? await connectorForAccount(userId, String(draft.account_id)) : undefined, supabase);
    normalizedInput = { ...normalizedInput, suggestedReply: replaceReplyGreetingName(currentBody, recipientName, preferences, language) };
    const contactEmail = normalizeEmailList(
      (draft as { to_emails?: string[] | null }).to_emails?.length
        ? (draft as { to_emails: string[] }).to_emails
        : [(draft as { to_email?: string | null }).to_email ?? ""]
    )[0];
    if (contactEmail) {
      await rememberRecipientContactName(userId, contactEmail, recipientName, language);
    }
  }
  const checkedRecipients = (value: unknown, label: string) => {
    try { return validateRecipientAddresses(value, label); }
    catch (error) { throw new EmailServiceConflictError(error instanceof Error ? error.message : "Invalid email recipients."); }
  };
  const toEmails = normalizedInput.toEmails !== undefined
    ? checkedRecipients(normalizedInput.toEmails, "To")
    : normalizedInput.toEmail !== undefined ? checkedRecipients([normalizedInput.toEmail], "To") : undefined;
  const ccEmails = normalizedInput.ccEmails !== undefined ? checkedRecipients(normalizedInput.ccEmails, "Cc") : undefined;
  const bccEmails = normalizedInput.bccEmails !== undefined ? checkedRecipients(normalizedInput.bccEmails, "Bcc") : undefined;
  if (normalizedInput.replyMode && !["reply_all", "sender_only", "custom"].includes(normalizedInput.replyMode)) throw new EmailServiceConflictError("Invalid reply recipient mode.");
  const bodyEdited = normalizedInput.suggestedReply !== undefined || normalizedInput.composeSignature !== undefined;
  const recipientsEdited = toEmails !== undefined || ccEmails !== undefined || bccEmails !== undefined || normalizedInput.replyMode !== undefined;
  if (normalizedInput.expectedUpdatedAt && (draft as { updated_at?: string }).updated_at !== normalizedInput.expectedUpdatedAt) throw new EmailServiceConflictError("Draft changed. Refresh and review before saving.");
  const forwardHtmlBody = draft.draft_kind === "forward" && draft.forward_html_body && normalizedInput.suggestedReply !== undefined
    ? updateForwardNoteHtml(draft.forward_html_body, decryptedDraftReply, normalizedInput.suggestedReply)
    : undefined;
  const draftUpdate = normalizedInput.suggestedReply !== undefined ? saveDraftUpdate(normalizedInput.suggestedReply) : undefined;
  const updatePayload = {
    ...(forwardHtmlBody !== undefined ? { forward_html_body: forwardHtmlBody } : {}),
    ...(bindingAccount ? { account_id: normalizedInput.accountId } : {}),
    ...(fromEmail !== undefined ? { from_email: fromEmail } : {}),
    ...(draftUpdate ? { ...draftUpdate, suggested_reply: await encryptForUser(userId, draftUpdate.suggested_reply, supabase) } : {}),
    ...(toEmails !== undefined ? { to_email: toEmails[0] ?? "", to_emails: toEmails } : {}),
    ...(normalizedInput.subject !== undefined ? { subject: normalizedInput.subject.trim() } : {}),
    ...(normalizedInput.replyMode ? { reply_mode: normalizedInput.replyMode } : {}),
    ...(ccEmails !== undefined ? { cc_emails: ccEmails } : {}),
    ...(bccEmails !== undefined ? { bcc_emails: bccEmails } : {}),
    ...(normalizedInput.highPriority !== undefined ? { high_priority: normalizedInput.highPriority } : {}),
    ...(normalizedInput.composeSignature !== undefined ? { compose_signature: normalizeEmailDraftSignature(normalizedInput.composeSignature) } : {}),
    ...(bodyEdited || recipientsEdited ? { state: "draft", revision_count: ((draft as { revision_count?: number | null }).revision_count ?? 0) + 1, stale_reason: null, stale_at: null } : {}),
    updated_at: new Date().toISOString()
  };

  let updateQuery = supabase.from("email_drafts").update(updatePayload).eq("user_id", userId).eq("id", draftId);
  if (bindingAccount) updateQuery = updateQuery.is("account_id", null).eq("updated_at", draft.updated_at);
  if (normalizedInput.expectedUpdatedAt) updateQuery = updateQuery.eq("updated_at", normalizedInput.expectedUpdatedAt);
  const { data: updated, error } = await updateQuery
    .select("*, email_messages:email_messages!email_drafts_message_id_fkey(*)")
    .eq("email_messages.user_id", userId)
    .single();

  if (error || !updated) {
    if ((normalizedInput.expectedUpdatedAt || bindingAccount) && (!updated || error?.code === "PGRST116")) throw new EmailServiceConflictError("Draft changed. Refresh and review before saving.");
    throw new Error(error?.message ?? "Could not update draft.");
  }

  if (bodyEdited || recipientsEdited) {
    const row = updated as EmailDraftRow & { revision_count: number };
    const plainSuggestedReply = await decryptForUser(userId, row.suggested_reply ?? "", supabase);
    await appendEmailDraftRevision(supabase, userId, row, plainSuggestedReply, row.revision_count, "manual_revise");
  }
  const attachments = await loadDraftAttachments(userId, [draftId], supabase);
  return mapOwnedDraftRow(userId, updated as EmailDraftRow, attachments.get(draftId));
}
/**
 * Refuses, before anything is claimed or queued, a draft whose sending account
 * is an Outlook account connected read-only. A draft that sends through an
 * independent SMTP identity does not use the account's own sending.
 */
export async function assertEmailDraftAccountCanSend(userId: string, draftId: string) {
  if (process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL !== "true") return;
  const { data, error } = await createSupabaseAdmin().from("email_drafts")
    .select("account_id,smtp_identity_id").eq("id", draftId).eq("user_id", userId).maybeSingle();
  if (error || !data?.account_id || data.smtp_identity_id) return;
  const account = await loadMailAccount(userId, data.account_id).catch(() => null);
  if (account && mailAccountReadOnly(account)) throw new EmailServiceConflictError(new MailAccountReadOnlyError().message);
}
async function assertStandaloneEmailDraftReadyToSend(userId: string, draftId: string) {
  const supabase = createSupabaseAdmin();
  const { data, error } = await supabase
    .from("email_drafts")
    .select("to_email, to_emails, subject, draft_kind, account_id,smtp_identity_id,smtp_profile_revision,from_email")
    .eq("user_id", userId)
    .eq("id", draftId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new EmailServiceNotFoundError("Draft not found.");
  if (process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL === "true" && !data.account_id && !data.smtp_identity_id) {
    throw new EmailServiceConflictError("Select the original sending account for this draft before sending.");
  }
  if (data.smtp_identity_id) await authorizedSmtpSender(userId,data.smtp_identity_id,data.account_id ?? null,data.from_email,data.smtp_profile_revision);
  if (data.draft_kind !== "new") return data.smtp_identity_id as string | null;
  if (!normalizeEmailList(data.to_emails?.length ? data.to_emails : [data.to_email]).length) throw new EmailServiceConflictError("A recipient is required before sending.");
  if (!String(data.subject ?? "").trim()) throw new EmailServiceConflictError("A subject is required before sending.");
  return data.smtp_identity_id as string | null;
}
const MAX_OUTBOUND_DRAFT_ATTACHMENT_BYTES = 25 * 1024 * 1024;
function draftUploadPrefix(userId: string, draftId: string) {
  return `${userId}/drafts/${draftId}/`;
}
export async function uploadEmailDraftAttachment(input: {
  userId: string;
  draftId: string;
  filename: string;
  contentType: string;
  bytes: Buffer;
}): Promise<EmailAttachmentSummary> {
  if (!input.filename.trim() || input.bytes.length === 0) throw new EmailServiceConflictError("Choose a non-empty attachment.");
  const supabase = createSupabaseAdmin();
  const { data: draft, error: draftError } = await supabase
    .from("email_drafts")
    .select("id,state")
    .eq("user_id", input.userId)
    .eq("id", input.draftId)
    .maybeSingle();
  if (draftError) throw new Error(draftError.message);
  if (!draft) throw new EmailServiceNotFoundError("Email draft not found.");
  if (!isEditableDraftState(draft.state as EmailDraftState)) throw new EmailServiceConflictError("This draft can no longer accept attachments.");
  const { data: existing, error: existingError } = await supabase
    .from("email_draft_attachments")
    .select("size_bytes")
    .eq("user_id", input.userId)
    .eq("draft_id", input.draftId);
  if (existingError) throw new Error(existingError.message);
  const total = (existing ?? []).reduce((sum, row) => sum + Number(row.size_bytes ?? 0), 0) + input.bytes.length;
  if (total > MAX_OUTBOUND_DRAFT_ATTACHMENT_BYTES) {
    throw new EmailServiceConflictError("Attachments cannot exceed 25 MB per email.");
  }
  const filename = input.filename.trim().replace(/[\\/]/g, "_");
  const storagePath = `${draftUploadPrefix(input.userId, input.draftId)}${randomUUID()}`;
  const bucket = "email-attachments";
  const { error: uploadError } = await supabase.storage.from(bucket).upload(storagePath, input.bytes, {
    contentType: input.contentType || "application/octet-stream",
    upsert: false
  });
  if (uploadError) throw new Error(uploadError.message);
  const { data: inserted, error: insertError } = await supabase
    .from("email_draft_attachments")
    .insert({ user_id: input.userId, draft_id: input.draftId, filename, content_type: input.contentType || "application/octet-stream", size_bytes: input.bytes.length, storage_bucket: bucket, storage_path: storagePath })
    .select("id,filename,content_type,size_bytes")
    .single();
  if (insertError || !inserted) {
    await supabase.storage.from(bucket).remove([storagePath]);
    throw new Error(insertError?.message ?? "Could not save attachment.");
  }
  return { id: inserted.id, filename: inserted.filename, contentType: inserted.content_type, size: inserted.size_bytes ?? undefined };
}
export async function removeEmailDraftAttachment(userId: string, draftId: string, attachmentId: string) {
  const supabase = createSupabaseAdmin();
  const { data, error } = await supabase
    .from("email_draft_attachments")
    .select("id,storage_bucket,storage_path,email_drafts!inner(state)")
    .eq("user_id", userId)
    .eq("draft_id", draftId)
    .eq("id", attachmentId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new EmailServiceNotFoundError("Attachment not found.");
  const ownerDraft = (data as { email_drafts?: { state?: EmailDraftState } }).email_drafts;
  if (!ownerDraft?.state || !isEditableDraftState(ownerDraft.state)) {
    throw new EmailServiceConflictError("This draft can no longer change attachments.");
  }
  if (!data.storage_path.startsWith(draftUploadPrefix(userId, draftId))) {
    throw new EmailServiceConflictError("Original attachments are included with the forwarded message.");
  }
  const { error: deleteError } = await supabase.from("email_draft_attachments").delete().eq("id", attachmentId).eq("user_id", userId);
  if (deleteError) throw new Error(deleteError.message);
  await supabase.storage.from(data.storage_bucket).remove([data.storage_path]);
}
async function loadManualReplySource(userId: string, messageId: string, supabase = createSupabaseAdmin()) {
  const { data: message, error } = await supabase
    .from("email_messages")
    .select("*")
    .eq("user_id", userId)
    .eq("id", messageId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!message) throw new EmailServiceNotFoundError("Email message not found.");

  const row = message as EmailMessageRow;
  assertReceivingAccountKnown(row);
  return row;
}
async function resolveManualReplySenders(userId: string, row: EmailMessageRow, primary: string | null): Promise<ReplySenderSuggestion> {
  const primaryOnly = { fromEmail: primary, senders: primary ? [primary] : [] };
  if (!row.account_id || !primary) return primaryOnly;
  const account = await loadMailAccount(userId, row.account_id);
  if (account.status !== "connected" || account.enabled === false) {
    throw new EmailServiceConflictError("Connect and enable the receiving mailbox before replying.");
  }
  if (process.env.ALBARQUE_INDEPENDENT_SMTP === "true") {
    const { smtpSettings } = await import("./independent-smtp");
    const settings = await smtpSettings(userId);
    const native = [{email: primary, displayName: "", isPrimary: true, isDefault: false, verified: true}];
    let aliasDiscoveryFailed = false;
    if (account.provider === "gmail" && account.transport === "gmail_api") {
      try { native.splice(0, native.length, ...await gmailMailSenders(account)); }
      catch { aliasDiscoveryFailed = true; }
    }
    const choices = mergeSmtpSenderOptions(account.id, native, settings.identities, settings.profiles);
    const recipients = row.direction === "outgoing" ? [row.sender] :
      [...(row.recipients ?? []), ...(row.cc ?? []), ...(row.bcc ?? []), ...(row.original_recipient_hints ?? [])];
    return suggestReplySender(primary, choices, normalizeEmailList(recipients), aliasDiscoveryFailed);
  }
  if (account.provider !== "gmail" || account.transport !== "gmail_api") return primaryOnly;

  const senders = (await gmailMailSenders(account)).filter(sender => sender.verified);
  const recipients = normalizeEmailList([...(row.recipients ?? []), ...(row.cc ?? []), ...(row.bcc ?? [])]);
  const originalAddresses = row.direction === "outgoing" ? normalizeEmailList([row.sender]) : recipients;
  const matched = originalAddresses.find(email => senders.some(sender => sender.email === email));
  return { fromEmail: matched ?? primary, senders: senders.map(sender => sender.email) };
}
export async function getManualReplySender(userId: string, messageId: string): Promise<ReplySenderSuggestion> {
  const row = await loadManualReplySource(userId, messageId);
  const connector = row.account_id
    ? await connectorForAccount(userId, row.account_id)
    : await getFirstConfiguredConnectorForUser(userId);
  const primary = connector?.from_email ?? null;
  try {
    return await resolveManualReplySenders(userId, row, primary);
  } catch {
    return {
      fromEmail: null,
      senders: primary ? [primary] : [],
      warning: "Could not verify aliases. Choose the mailbox address explicitly or retry.",
    };
  }
}
export async function savePendingEmailDraftFromManual(input: {
  userId: string;
  messageId: string;
  createOnly?: boolean;
  suggestedReply: string;
  subject?: string;
  toEmail?: string;
  toEmails?: string[];
  ccEmails?: string[];
  bccEmails?: string[];
  replyMode?: "reply_all" | "sender_only" | "custom";
  composeSignature?: EmailDraftSignature;
  expectedFromEmail?: string;
  smtpIdentityId?: string;
  fromEmail?: string;
  connectorFromEmail?: string;
  provider?: EmailProvider;
}): Promise<PendingEmailDraft> {
  const supabase = createSupabaseAdmin();
  const messageRow = await loadManualReplySource(input.userId, input.messageId, supabase);
  const now = new Date().toISOString();
  const sourceConnector = messageRow.account_id ? await connectorForAccount(input.userId, messageRow.account_id) : null;
  // An account-bound reply must never consult the ambiguous legacy default.
  const legacyConnector = !messageRow.account_id && !input.connectorFromEmail
    ? await getFirstConfiguredConnectorForUser(input.userId)
    : null;
  const primary = sourceConnector?.from_email ?? input.connectorFromEmail ?? legacyConnector?.from_email ?? extractEmailAddress(messageRow.sender);
  let smtp = await bindSmtpDraftSender(input.userId, input.smtpIdentityId, messageRow.account_id ?? null, input.fromEmail ?? "");
  let fromEmail = smtp ? String(smtp.fromEmail) : primary;
  let selfEmails = [primary];
  if (messageRow.account_id && sourceConnector) {
    if (smtp) {
      selfEmails = [primary,fromEmail];
    } else if (input.fromEmail !== undefined) {
      fromEmail = await requireMailSender(await loadMailAccount(input.userId, messageRow.account_id), input.fromEmail);
    } else if (input.expectedFromEmail === undefined) {
      const defaults = await resolveManualReplySenders(input.userId, messageRow, primary);
      if (!defaults.fromEmail) throw new EmailServiceConflictError("Choose a verified sender for this reply.");
      fromEmail = defaults.fromEmail;
      if ("smtpIdentityId" in defaults && typeof defaults.smtpIdentityId === "string") smtp = await bindSmtpDraftSender(input.userId, defaults.smtpIdentityId, messageRow.account_id, fromEmail);
      selfEmails = defaults.senders;
    }
    if (!smtp && normalizeAddress(fromEmail) !== normalizeAddress(primary)) {
      await rememberNativeAlias(input.userId,messageRow.account_id,fromEmail);
    }
  } else if (input.fromEmail !== undefined && normalizeAddress(input.fromEmail) !== normalizeAddress(primary)) {
    throw new EmailServiceConflictError("Choose the configured sending address for this mailbox.");
  }
  if (input.expectedFromEmail && normalizeAddress(input.expectedFromEmail) !== normalizeAddress(fromEmail)) {
    throw new EmailServiceConflictError("The sending address changed. Close and reopen the reply before sending.");
  }
  const replyMode = input.replyMode === "sender_only" || input.replyMode === "custom" ? input.replyMode : "reply_all";
  const defaultRecipients = draftRecipientsForMessage(messageRow, { from_email: fromEmail }, replyMode, selfEmails);
  const toEmails = normalizeEmailList(
    input.toEmails ?? (input.toEmail ? [input.toEmail] : [defaultRecipients.toEmail]),
  ).filter((email) => !isAlbarqueRouteAddress(email));
  if (!toEmails.length && fromEmail) toEmails.push(fromEmail);
  const toEmail = toEmails[0] ?? "";
  const recipientExclusions = new Set(
    [...toEmails, normalizeAddress(fromEmail), ...selfEmails.map(normalizeAddress)].filter((email): email is string => Boolean(email))
  );
  const ccEmails = (input.ccEmails === undefined ? defaultRecipients.ccEmails : normalizeEmailList(input.ccEmails))
    .filter((email) => !recipientExclusions.has(normalizeAddress(email) ?? "") && !isAlbarqueRouteAddress(email));
  const bccEmails = normalizeEmailList(input.bccEmails ?? [])
    .filter((email) => !recipientExclusions.has(normalizeAddress(email) ?? "") && !ccEmails.includes(email) && !isAlbarqueRouteAddress(email));
  const provider = draftSendingProvider(sourceConnector?.provider, input.provider, legacyConnector?.provider);
  const defaultSignature = smtp?.signature ?? input.composeSignature ?? (sourceConnector ? normalizeEmailDraftSignature(await resolveEmailDraftingPreferences(input.userId, await getWorkspaceForUser(input.userId, supabase), sourceConnector, supabase)) : undefined);
  const subject = replySubjectForEmail(input.subject ?? messageRow.subject);

  const draftPayload = {
    ...smtp?.columns,
    ...(messageRow.account_id ? { account_id: messageRow.account_id } : {}),
    provider,
    draft_kind: "reply",
    to_email: toEmail,
    to_emails: toEmails,
    cc_emails: ccEmails,
    bcc_emails: bccEmails,
    reply_mode: replyMode,
    from_email: fromEmail,
    subject,
    summary: messageRow.triage_summary || "Manual reply",
    suggested_reply: await encryptForUser(input.userId, input.suggestedReply, supabase),
    compose_signature: defaultSignature ? normalizeEmailDraftSignature(defaultSignature) : null,
    action_items: ["Review and send the manual reply."],
    state: inboundDraftState,
    last_error: null,
    sent_message_id: null,
    send_method: null,
    updated_at: now
  };

  const { data: existingDraft, error: existingDraftError } = await supabase
    .from("email_drafts")
    .select("id,state,smtp_identity_id,smtp_profile_revision")
    .eq("user_id", input.userId)
    .eq("message_id", input.messageId)
    .eq("draft_kind", "reply")
    .in("state", activeDraftStates)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existingDraftError) throw new Error(existingDraftError.message);

  if (existingDraft?.id) {
    if (input.createOnly) throw new EmailServiceConflictError("A reply draft already exists. Open it in Drafts to edit it.");
    assertSameSmtpDraftSender(existingDraft, smtp);
    const existing = existingDraft as EmailDraftStateRow;
    if (!isEditableDraftState(existing.state)) {
      throw new EmailServiceConflictError(`Draft is ${existing.state} and cannot be replaced yet.`);
    }
    const { data: updated, error: updateError } = await supabase
      .from("email_drafts")
      .update(draftPayload)
      .eq("id", existing.id)
      .eq("user_id", input.userId)
      .select("*, email_messages:email_messages!email_drafts_message_id_fkey(*)")
      .single();

    if (updateError || !updated) {
      await recordDraftFailureEvent({
        userId: input.userId,
        messageId: input.messageId,
        draftId: existing.id,
        stage: "draft_manual_write",
        error: updateError ?? new Error("Could not update manual draft.")
      });
      throw new Error(updateError?.message ?? "Could not update manual draft.");
    }

    const attachments = await loadDraftAttachments(input.userId, [existing.id], supabase);
    return mapOwnedDraftRow(input.userId, updated as EmailDraftRow, attachments.get(existing.id));
  }

  const { data: inserted, error: insertError } = await supabase
    .from("email_drafts")
    .insert({
      user_id: input.userId,
      message_id: input.messageId,
      ...draftPayload
    })
    .select("*, email_messages:email_messages!email_drafts_message_id_fkey(*)")
    .single();

  if (insertError || !inserted) {
    await recordDraftFailureEvent({
      userId: input.userId,
      messageId: input.messageId,
      stage: "draft_manual_write",
      error: insertError ?? new Error("Could not create manual draft.")
    });
    throw new Error(insertError?.message ?? "Could not create manual draft.");
  }

  return mapOwnedDraftRow(input.userId, inserted as EmailDraftRow);
}
export async function savePendingEmailDraftFromForward(input: {
  userId: string;
  messageId: string;
  toEmail?: string;
  toEmails?: string[];
  ccEmails?: string[];
  bccEmails?: string[];
  note?: string;
  smtpIdentityId?: string;
  fromEmail?: string;
  composeSignature?: EmailDraftSignature;
  connectorFromEmail?: string;
  provider?: EmailProvider;
  allowMissingRecipient?: boolean;
  expectedUpdatedAt?: string;
}): Promise<PendingEmailDraft> {
  const toEmails = normalizeEmailList(
    input.toEmails?.length
      ? input.toEmails
      : input.toEmail
        ? [input.toEmail]
        : [],
  ).filter((email) => !isAlbarqueRouteAddress(email));
  if (!toEmails.length && !input.allowMissingRecipient) {
    throw new EmailServiceConflictError("Forward requires a recipient email address.");
  }
  const toEmail = toEmails[0] ?? "";
  const recipientExclusions = new Set(toEmails);
  const ccEmails = normalizeEmailList(input.ccEmails ?? []).filter(
    (email) =>
      !recipientExclusions.has(email) && !isAlbarqueRouteAddress(email),
  );
  const bccEmails = normalizeEmailList(input.bccEmails ?? []).filter(
    (email) =>
      !recipientExclusions.has(email) &&
      !ccEmails.includes(email) &&
      !isAlbarqueRouteAddress(email),
  );

  const supabase = createSupabaseAdmin();
  const { data: message, error: messageError } = await supabase
    .from("email_messages")
    .select("*")
    .eq("user_id", input.userId)
    .eq("id", input.messageId)
    .maybeSingle();

  if (messageError) throw new Error(messageError.message);
  if (!message) throw new EmailServiceNotFoundError("Email message not found.");

  const messageRow = message as EmailMessageRow;
  assertReceivingAccountKnown(messageRow);
  const forwardAttachments = await getForwardDraftAttachments(
    input.userId,
    input.messageId,
    Array.isArray(messageRow.attachment_summaries) ? messageRow.attachment_summaries.length : 0,
    supabase
  );
  const now = new Date().toISOString();
  const sourceConnector = messageRow.account_id ? await connectorForAccount(input.userId,messageRow.account_id) : null;
  const smtp = await bindSmtpDraftSender(input.userId, input.smtpIdentityId, messageRow.account_id ?? null, input.fromEmail ?? "");
  const fromEmail = smtp ? String(smtp.fromEmail) : input.fromEmail && messageRow.account_id ? await requireMailSender(await loadMailAccount(input.userId,messageRow.account_id),input.fromEmail) : sourceConnector?.from_email ?? input.connectorFromEmail ?? (await getFirstConfiguredConnector(input.userId))?.from_email ?? "";
  const defaultSignature = smtp?.signature ?? input.composeSignature ?? (sourceConnector ? normalizeEmailDraftSignature(await resolveEmailDraftingPreferences(input.userId, await getWorkspaceForUser(input.userId, supabase), sourceConnector, supabase)) : undefined);
  if (!smtp && sourceConnector && messageRow.account_id && fromEmail.toLowerCase() !== sourceConnector.from_email.toLowerCase()) await rememberNativeAlias(input.userId,messageRow.account_id,fromEmail);
  const provider = draftSendingProvider(sourceConnector?.provider, input.provider, messageRow.provider);
  const subject = messageRow.subject.toLowerCase().startsWith("fwd:")
    ? messageRow.subject
    : `Fwd: ${messageRow.subject || "(no subject)"}`;
  const body = buildForwardDraftBody(messageRow, input.note);
  const forwardHtmlBody = await buildForwardDraftHtml(messageRow, input.note, forwardAttachments);

  const draftPayload = {
    ...smtp?.columns,
    provider,
    draft_kind: "forward",
    ...(messageRow.account_id ? { account_id: messageRow.account_id } : {}),
    to_email: toEmail,
    to_emails: toEmails,
    cc_emails: ccEmails,
    bcc_emails: bccEmails,
    reply_mode: "sender_only",
    from_email: fromEmail,
    subject,
    summary: messageRow.triage_summary || "Forward message",
    suggested_reply: await encryptForUser(input.userId, body, supabase),
    forward_html_body: forwardHtmlBody,
    compose_signature: defaultSignature ? normalizeEmailDraftSignature(defaultSignature) : null,
    action_items: ["Forward this email and its available attachments."],
    state: inboundDraftState,
    last_error: null,
    sent_message_id: null,
    send_method: null,
    updated_at: now
  };

  const { data: existingDraft, error: existingDraftError } = await supabase
    .from("email_drafts")
    .select("id,state,updated_at,smtp_identity_id,smtp_profile_revision")
    .eq("user_id", input.userId)
    .eq("message_id", input.messageId)
    .eq("draft_kind", "forward")
    .in("state", activeDraftStates)
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existingDraftError) throw new Error(existingDraftError.message);
  if (input.expectedUpdatedAt && existingDraft?.updated_at !== input.expectedUpdatedAt) {
    throw new EmailServiceConflictError("Forward draft changed. Refresh and review before saving.");
  }

  if (existingDraft?.id) {
    assertSameSmtpDraftSender(existingDraft, smtp);
    const existing = existingDraft as EmailDraftStateRow;
    if (!isEditableDraftState(existing.state)) {
      throw new EmailServiceConflictError(`Draft is ${existing.state} and cannot be replaced yet.`);
    }
    const { data: updated, error: updateError } = await supabase
      .from("email_drafts")
      .update(draftPayload)
      .eq("id", existing.id)
      .eq("user_id", input.userId)
      .eq("state", existing.state)
      .eq("updated_at", existingDraft.updated_at)
      .select("*, email_messages:email_messages!email_drafts_message_id_fkey(*)")
      .single();

    if (updateError || !updated) {
      if (updateError?.code === "PGRST116" || !updateError) {
        throw new EmailServiceConflictError("Forward draft changed. Refresh and review before saving.");
      }
      throw new Error(updateError.message);
    }

    await upsertForwardDraftAttachments(input.userId, existing.id, forwardAttachments, supabase);
    const attachments = await loadDraftAttachments(input.userId, [existing.id], supabase);
    return mapOwnedDraftRow(input.userId, updated as EmailDraftRow, attachments.get(existing.id));
  }

  const { data: inserted, error: insertError } = await supabase
    .from("email_drafts")
    .insert({
      user_id: input.userId,
      message_id: input.messageId,
      ...draftPayload
    })
    .select("*, email_messages:email_messages!email_drafts_message_id_fkey(*)")
    .single();

  if (insertError || !inserted) {
    throw new Error(insertError?.message ?? "Could not create forward draft.");
  }

  const draftId = (inserted as EmailDraftRow).id;
  await upsertForwardDraftAttachments(input.userId, draftId, forwardAttachments, supabase);
  const attachments = await loadDraftAttachments(input.userId, [draftId], supabase);
  return mapOwnedDraftRow(input.userId, inserted as EmailDraftRow, attachments.get(draftId));
}
type ForwardDraftAttachment = Pick<EmailAttachmentRow, "filename" | "content_type" | "size_bytes" | "storage_bucket" | "storage_path"> & {
  storage_path: string;
  sourceContentId?: string;
  contentId?: string;
};
async function getForwardDraftAttachments(
  userId: string,
  messageId: string,
  declaredAttachmentCount: number,
  db: ReturnType<typeof createSupabaseAdmin>
): Promise<ForwardDraftAttachment[]> {
  const { data, error } = await db
    .from("email_attachments")
    .select("filename,content_type,size_bytes,content_id,storage_bucket,storage_path")
    .eq("user_id", userId)
    .eq("message_id", messageId)
    .order("filename", { ascending: true });
  if (error) throw new Error(error.message);

  const attachments = (data ?? []) as Array<Pick<EmailAttachmentRow, "filename" | "content_type" | "size_bytes" | "content_id" | "storage_bucket" | "storage_path">>;
  if (attachments.length < declaredAttachmentCount) {
    throw new EmailServiceConflictError("Cannot forward because Albarque cannot retrieve every original attachment.");
  }
  const unavailable = attachments.filter((attachment) => !attachment.storage_path);
  if (unavailable.length > 0) {
    throw new EmailServiceConflictError(
      `Cannot forward because attachment content is unavailable: ${unavailable.map((attachment) => attachment.filename).join(", ")}.`
    );
  }
  const totalBytes = attachments.reduce((total, attachment) => total + Number(attachment.size_bytes ?? 0), 0);
  if (totalBytes > MAX_OUTBOUND_DRAFT_ATTACHMENT_BYTES) {
    throw new EmailServiceConflictError("Forward attachments cannot exceed 25 MB.");
  }

  return attachments.map((attachment) => ({
    ...attachment,
    sourceContentId: normalizeEmailContentId(attachment.content_id ?? undefined)
  })) as ForwardDraftAttachment[];
}
const FORWARD_HTML_OPEN = '<div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;font-size:14px;line-height:1.5;color:#111827;">';
const FORWARD_HTML_DIVIDER = '<hr style="border:0;border-top:1px solid #d1d5db;margin:16px 0;">';
function renderForwardNoteHtml(note?: string) {
  return note?.trim()
    ? '<p style="margin:0 0 16px 0;">' + escapeForwardHtml(note.trim()).replace(/\r?\n/g, "<br>") + "</p>"
    : "";
}
function updateForwardNoteHtml(html: string, previousBody: string, nextBody: string) {
  const before = splitForwardDraft(previousBody);
  const after = splitForwardDraft(nextBody);
  if (!before || !after || before.original !== after.original || before.note === after.note) return undefined;
  const prefix = FORWARD_HTML_OPEN + renderForwardNoteHtml(before.note);
  if (!html.startsWith(prefix + FORWARD_HTML_DIVIDER)) return undefined;
  return FORWARD_HTML_OPEN + renderForwardNoteHtml(after.note) + html.slice(prefix.length);
}
async function buildForwardDraftHtml(message: EmailMessageRow, note: string | undefined, attachments: ForwardDraftAttachment[]) {
  const sourceContentIds = extractForwardInlineContentIds(message.html_body ?? "");
  const forwardInlineImageContentIds: Record<string, string> = {};

  for (const attachment of attachments) {
    const sourceContentId = attachment.sourceContentId;
    if (
      !sourceContentId ||
      !sourceContentIds.has(sourceContentId) ||
      !isInlineImageType(attachment.content_type) ||
      forwardInlineImageContentIds[sourceContentId]
    ) continue;
    const contentId = "forward-" + randomUUID() + "@albarque.local";
    attachment.contentId = contentId;
    forwardInlineImageContentIds[sourceContentId] = contentId;
  }

  const { html: bodyHtml } = await sanitizeEmailHtmlBody(message.html_body ?? "", {
    forwardInlineImageContentIds
  });
  if (!bodyHtml) return null;

  const headers = [
    "<strong>From:</strong> " + escapeForwardHtml(message.sender),
    "<strong>Date:</strong> " + escapeForwardHtml(new Date(message.received_at).toLocaleString("en")),
    "<strong>Subject:</strong> " + escapeForwardHtml(message.subject || "(no subject)"),
    "<strong>To:</strong> " + escapeForwardHtml((message.recipients ?? []).join(", ") || "Unknown")
  ].map((line) => '<p style="margin:0 0 4px 0;">' + line + "</p>").join("");

  return FORWARD_HTML_OPEN + renderForwardNoteHtml(note) + FORWARD_HTML_DIVIDER
    + '<div style="margin:0 0 16px 0;">' + headers + "</div>"
    + '<div class="albarque-forwarded-email">' + bodyHtml + "</div></div>";
}
function extractForwardInlineContentIds(html: string) {
  const contentIds = new Set<string>();
  const pattern = /<img\b[^>]*\bsrc\s*=\s*(?:"cid:([^"]*)"|'cid:([^']*)'|cid:([^\s>]+))/gi;
  for (const match of html.matchAll(pattern)) {
    const contentId = normalizeEmailContentId(match[1] ?? match[2] ?? match[3] ?? undefined);
    if (contentId) contentIds.add(contentId);
  }
  return contentIds;
}
function escapeForwardHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char] ?? char));
}
async function upsertForwardDraftAttachments(
  userId: string,
  draftId: string,
  attachments: ForwardDraftAttachment[],
  db: ReturnType<typeof createSupabaseAdmin>
) {
  // The original message owns these objects. Upsert its references without
  // replacing any uploads that belong to the outbound draft.
  if (attachments.length === 0) return;

  const { error: insertError } = await db
    .from("email_draft_attachments")
    .upsert(attachments.map((attachment) => ({
      user_id: userId,
      draft_id: draftId,
      filename: attachment.filename,
      content_type: attachment.content_type,
      size_bytes: attachment.size_bytes ?? null,
      content_id: attachment.contentId ?? null,
      storage_bucket: attachment.storage_bucket,
      storage_path: attachment.storage_path
    })), { onConflict: "user_id,draft_id,storage_path" });
  if (insertError) throw new Error(insertError.message);
}
export async function forwardEmailMessage(input: {
  userId: string;
  messageId: string;
  toEmail?: string;
  toEmails?: string[];
  ccEmails?: string[];
  bccEmails?: string[];
  note?: string;
  smtpIdentityId?: string;
  fromEmail?: string;
  composeSignature?: EmailDraftSignature;
  expectedUpdatedAt?: string;
}): Promise<EmailSendResult> {
  const draft = await savePendingEmailDraftFromForward(input);
  return sendEmailDraft(input.userId, draft.id, { expectedUpdatedAt: draft.updatedAt });
}
function replySubjectForEmail(subject?: string | null) {
  const cleanSubject = subject?.trim() || "(no subject)";
  return /^re:/iu.test(cleanSubject) ? cleanSubject : "Re: " + cleanSubject;
}
function buildForwardDraftBody(message: EmailMessageRow, note?: string) {
  const intro = note?.trim() ? `${note.trim()}\n\n` : "";
  const body = normalizeFullEmailBody({ textBody: message.text_body, htmlBody: message.html_body });
  return [
    intro.trimEnd(),
    intro ? "" : undefined,
    "---------- Forwarded message ---------",
    `From: ${message.sender}`,
    `Date: ${new Date(message.received_at).toLocaleString("en")}`,
    `Subject: ${message.subject || "(no subject)"}`,
    `To: ${(message.recipients ?? []).join(", ") || "Unknown"}`,
    "",
    body || message.subject || ""
  ].filter((line): line is string => line !== undefined).join("\n");
}
export async function rejectEmailDraft(userId: string, draftId: string) {
  const supabase = createSupabaseAdmin();
  const { data: draft, error: draftError } = await supabase
    .from("email_drafts")
    .select("id,state,updated_at,draft_kind")
    .eq("user_id", userId)
    .eq("id", draftId)
    .maybeSingle();

  if (draftError) {
    throw new Error(draftError.message);
  }
  if (!draft) {
    throw new EmailServiceNotFoundError("Draft not found.");
  }
  if (!isEditableDraftState((draft as EmailDraftStateRow).state)) {
    throw new EmailServiceConflictError(`Draft is ${(draft as EmailDraftStateRow).state} and cannot be rejected.`);
  }

  if ((draft as { draft_kind?: string }).draft_kind === "reply") {
    const { data: meta, error: metaError } = await supabase
      .from("approval_queue_state")
      .select("updated_at")
      .eq("user_id", userId)
      .eq("kind", "email_reply")
      .eq("item_id", draftId)
      .maybeSingle();
    if (metaError) throw new Error(metaError.message);
    const { data, error } = await supabase.rpc("om_approval_action", {
      p_user_id: userId,
      p_kind: "email_reply",
      p_id: draftId,
      p_expected: (draft as { updated_at: string }).updated_at,
      p_queue_expected: meta?.updated_at ?? null,
      p_action: "dismiss",
    });
    if (error) throw new Error(error.message);
    if (data?.outcome !== "dismissed")
      throw new EmailServiceConflictError("Draft changed. Refresh and retry.");
    return;
  }
  const { data: updated, error } = await supabase
    .from("email_drafts")
    .update(rejectDraftUpdate())
    .eq("user_id", userId)
    .eq("id", draftId)
    .select("id")
    .single();

  if (error || !updated) {
    throw new Error(error?.message ?? "Could not reject draft.");
  }
}
/**
 * Sends a draft once. The draft is claimed, checked and composed here; the outbound sender chosen by
 * `resolveOutboundSender` delivers it, and the send workflow records the attempt.
 */
export async function sendEmailDraft(
  userId: string,
  draftId: string,
  options: { afterSend?: "waiting" | "done"; expectedUpdatedAt?: string } = {}
): Promise<EmailSendResult> {
  const startedAt = performance.now();
  const supabase = createSupabaseAdmin();
  let smtpIdentityId: string | null;
  try {
    smtpIdentityId = await assertStandaloneEmailDraftReadyToSend(userId, draftId);
  } catch (error) {
    throw emailSendWorkflowError(error);
  }
  const afterSend = options.afterSend === "done" ? "done" : "waiting";
  let claim: EmailSendClaimRow;
  try {
    claim = await claimDraftSend(userId, draftId, afterSend, supabase, options.expectedUpdatedAt, Boolean(smtpIdentityId));
  } catch (error) {
    throw emailSendWorkflowError(error);
  }
  const claimedAt = performance.now();
  try {
    const to = validateRecipientAddresses(claim.to_emails?.length ? claim.to_emails : claim.to_email ? [claim.to_email] : [], "To");
    if (!to.length) throw new EmailServiceConflictError("A To recipient is required before sending.");
    validateRecipientAddresses(outboundEmailsForClaim(claim, claim.cc_emails), "Cc");
    validateRecipientAddresses(outboundEmailsForClaim(claim, claim.bcc_emails), "Bcc");
  } catch (error) {
    const failure = new EmailServiceConflictError(error instanceof Error ? error.message : "Invalid email recipients.");
    await failClaimedEmailSend(claim, failure, supabase);
    throw failure;
  }
  claim.suggested_reply = await decryptForUser(userId, claim.suggested_reply ?? "", supabase);
  if (hasUnresolvedDraftPlaceholder(claim.suggested_reply ?? "")) {
    const error = new EmailServiceConflictError(
      'This reply still contains an unresolved placeholder such as "Hi [Name],". Fill in the missing recipient name or your decision before sending.'
    );
    await failClaimedEmailSend(claim, error, supabase);
    throw error;
  }
  let sender: OutboundSender;
  let identity: ResolvedOutboundSender["identity"];
  try {
    ({ sender, identity } = await resolveOutboundSender({ userId, draftId, claim }, supabase));
  } catch (error) {
    if (!(error instanceof OutboundSendFailure)) throw error;
    await failClaimedEmailSend(claim, error.recordedError, supabase);
    throw error.userError;
  }
  const { draftPresentation, preferences, attachments } = await (async () => {
    try {
      const [workspace, draftPresentation] = await Promise.all([
        getWorkspaceForUser(userId, supabase),
        getDraftPresentationForClaim(userId, draftId, supabase)
      ]);
      const [preferences, attachments] = await Promise.all([
        resolveEmailDraftingPreferences(userId, workspace, identity, supabase),
        loadDraftAttachmentContent(userId, draftId, supabase)
      ]);
      return { draftPresentation, preferences, attachments };
    } catch (error) {
      await failClaimedEmailSend(claim,error,supabase);
      throw emailSendWorkflowError(error);
    }
  })();
  let calendarReply: Awaited<ReturnType<typeof calendarReplyForDraft>> | undefined;
  if (draftPresentation.draftKind === "calendar_reply") {
    try {
      // An invite reply goes out only from its receiving mailbox account (step 7d).
      if (!sender.sendsCalendarReplies) throw new EmailServiceConflictError("Responses can be sent only from a connected mailbox account.");
      calendarReply = await calendarReplyForDraft(userId, draftId, supabase);
    } catch (error) {
      await failClaimedEmailSend(claim, error, supabase);
      throw error instanceof EmailServiceConflictError ? error : emailSendWorkflowError(error);
    }
  }
  const draftBody = sanitizeDraftReplyBody(claim.suggested_reply);
  const sendSource = draftPresentation.composeSignature
    ? appendEmailDraftSignature(claim.suggested_reply, draftPresentation.composeSignature)
    : draftBody;
  const forward = draftPresentation.draftKind === "forward" ? splitForwardDraft(draftBody) : null;
  const authored = draftPresentation.draftKind === "forward" ? forward?.note ?? "" : draftBody;
  const formatted = renderBasicEmailFormatting(authored);
  const signature = sendSource.slice(draftBody.length).trim();
  const plainBody = formatted && forward ? joinForwardDraft(formatted.text, forward.original) : formatted?.text ?? draftBody;
  const sendText = formatted ? [plainBody, signature].filter(Boolean).join("\n\n") : sendSource;
  let html: string;
  if (draftPresentation.draftKind === "forward" && draftPresentation.forwardHtmlBody) {
    const originalHtml = draftPresentation.forwardHtmlBody;
    const prefix = FORWARD_HTML_OPEN + renderForwardNoteHtml(authored);
    const forwardHtml = formatted && originalHtml.startsWith(prefix + FORWARD_HTML_DIVIDER)
      ? FORWARD_HTML_OPEN + formatted.html + originalHtml.slice(prefix.length)
      : originalHtml;
    html = appendForwardHtmlSignature(forwardHtml, draftBody, sendSource, preferences);
  } else if (formatted) {
    const suffix = [forward?.original, signature].filter(Boolean).join("\n\n");
    html = renderEmailReplyHtml(suffix, preferences, formatted.html);
  } else {
    html = renderEmailReplyHtml(sendText, preferences);
  }
  const presentedClaim = { ...claim, draft_kind: draftPresentation.draftKind };
  const message: OutboundMessage = {
    kind: draftPresentation.draftKind,
    to: claim.to_emails?.length ? claim.to_emails : [claim.to_email],
    cc: outboundEmailsForClaim(presentedClaim, claim.cc_emails),
    bcc: outboundEmailsForClaim(presentedClaim, claim.bcc_emails),
    subject: claim.subject,
    text: sendText,
    html,
    highPriority: draftPresentation.highPriority,
    attachments,
    original: { messageId: claim.original_message_id, references: claim.original_references_header },
    ...(calendarReply ? { icalEvent: calendarReply.icalEvent } : {}),
  };
  const preparedAt = performance.now();

  const { receipt, sentAt, providerAcceptedAt } = await deliverClaimedSend({
    userId, claim, sender, message, db: supabase,
    beforeContact: async () => {
      if (!draftPresentation.composeSignature && sendSource !== claim.suggested_reply) {
        await updateClaimedDraftSuggestedReply(claim, sendSource, supabase);
      }
    },
  });
  if (calendarReply) {
    // An RSVP is not a written reply: it teaches no writing style and changes no follow-up state.
    const { calendarSync } = await applySentCalendarReply(userId, calendarReply, supabase);
    const done = performance.now();
    return { sentAt, calendarSync, timing: {
      claimMs: roundEmailSendTiming(claimedAt - startedAt),
      preparationMs: roundEmailSendTiming(preparedAt - claimedAt),
      providerMs: roundEmailSendTiming(providerAcceptedAt - preparedAt),
      finalizationMs: roundEmailSendTiming(done - providerAcceptedAt),
      totalMs: roundEmailSendTiming(done - startedAt),
    } };
  }
  // An independent SMTP receipt stores its own submission instead. Review capture failures must never
  // turn a confirmed send into a resend prompt.
  if (!receipt.submission) try {
    const capture = await supabase.rpc("om_capture_sent_review", { p_user_id: userId, p_draft_id: draftId, p_sent_text: sendText });
    if (capture.error) throw new Error(capture.error.message);
  } catch (error) { console.error("[sent-review] capture failed:", error instanceof Error ? error.message : String(error)); }
  const finalizedAt = performance.now();


  try {
    const accountId = sender.accountId;
    const sentMessageId = receipt.providerMessageId;
    const nativeId = accountId ? nativeSendId(accountId, sentMessageId) ?? sentMessageId : sentMessageId;
    const automatic = await supabase.rpc("om_capture_sent_conversation", { p_user: userId, p_draft: draftId, p_sent_text: sendText, p_native_id: nativeId, p_done: afterSend === "done" });
    if (automatic.error) throw new Error(automatic.error.message);
    if (typeof automatic.data === "string") {

      if (sender.transport === "mail_account" && accountId && nativeId) await hydrateSentFollowUpContext(userId, automatic.data, draftId, accountId, nativeId, supabase);
    }
  } catch (error) {
    console.error("[email-conversation] confirmed-send capture failed:", error instanceof Error ? error.message : String(error));
  }

  if (claim.message_id && afterSend === "done") try {
    await writeEmailTriage(
      userId,
      claim.message_id,
      { disposition: "archived", reason: "Reply sent and email marked done." },
      "user",
      supabase
    );
  } catch (error) {
    console.error("[email-service] post-send triage update failed:", error instanceof Error ? error.message : String(error));
  }

  const timing = {
    claimMs: roundEmailSendTiming(claimedAt - startedAt),
    preparationMs: roundEmailSendTiming(preparedAt - claimedAt),
    providerMs: roundEmailSendTiming(providerAcceptedAt - preparedAt),
    finalizationMs: roundEmailSendTiming(finalizedAt - providerAcceptedAt),
    totalMs: roundEmailSendTiming(finalizedAt - startedAt)
  };
  console.info("[email-send-performance]", {
    provider: claim.provider,
    sendMethod: sender.sendMethod,
    draftKind: draftPresentation.draftKind,
    attachmentCount: attachments.length,
    ...timing
  });
  return { timing, sentAt };
}
function roundEmailSendTiming(value: number) {
  return Math.round(value * 10) / 10;
}
async function getDraftPresentationForClaim(
  userId: string,
  draftId: string,
  db: ReturnType<typeof createSupabaseAdmin>
) {
  const { data, error } = await db
    .from("email_drafts")
    .select("draft_kind,forward_html_body,compose_signature,reply_language,high_priority")
    .eq("user_id", userId)
    .eq("id", draftId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const row = data as Pick<EmailDraftRow, "draft_kind" | "forward_html_body" | "compose_signature"> & { reply_language?: string | null; high_priority?: boolean } | null;
  return {
    draftKind: (row?.draft_kind ?? "reply") as "reply" | "forward" | "new" | "calendar_reply",
    forwardHtmlBody: row?.forward_html_body?.trim() || undefined,
    composeSignature: parseComposeSignature(row?.compose_signature),
    highPriority: row?.high_priority === true,
    replyLanguage: row?.reply_language ?? null
  };
}
function appendForwardHtmlSignature(
  forwardHtml: string,
  originalText: string,
  sendText: string,
  preferences: EmailDraftingPreferences
) {
  if (!sendText.startsWith(originalText)) return forwardHtml;
  const suffix = sendText.slice(originalText.length).trim();
  return suffix ? forwardHtml + renderEmailReplyHtml(suffix, preferences) : forwardHtml;
}
async function updateClaimedDraftSuggestedReply(
  claim: EmailSendClaimRow,
  suggestedReply: string,
  db: ReturnType<typeof createSupabaseAdmin>
) {
  const result = await db
    .from("email_drafts")
    .update({
      suggested_reply: await encryptForUser(claim.user_id, suggestedReply, db),
      updated_at: new Date().toISOString()
    })
    .eq("user_id", claim.user_id)
    .eq("id", claim.draft_id);
  if (result.error) throw new Error(result.error.message);
}
function outboundEmailsForClaim(claim: EmailSendClaimRow, emails: string[] | null) {
  if (claim.draft_kind === "new" || claim.draft_kind === "forward") {
    return normalizeEmailList(emails ?? []);
  }
  return claim.reply_mode === "sender_only" ? [] : normalizeEmailList(emails ?? []);
}
async function resolveEmailDraftingPreferences(
  userId: string,
  workspace: Workspace,
  connector?: Pick<EmailConnectorRow,"provider"|"from_email"> | null,
  db = createSupabaseAdmin()
) {
  let configured = normalizeEmailDraftingPreferences(workspace.emailDraftingPreferences);
  if (process.env.ALBARQUE_MULTI_ACCOUNT_EMAIL === "true" && connector?.from_email) {
    const account = await db.from("email_accounts").select("drafting_overrides").eq("user_id", userId).eq("provider", connector.provider).eq("email", connector.from_email.toLowerCase()).maybeSingle();
    if (account.error) throw new Error("Could not resolve account drafting settings.");
    if (account.data?.drafting_overrides) return mergeAccountDraftingPreferences(configured, account.data.drafting_overrides);
  }
  if (configured.signatureText !== undefined || configured.signatureName) return configured;

  const profile = await db
    .from("profiles")
    .select("display_name")
    .eq("user_id", userId)
    .maybeSingle();

  const displayName =
    !profile.error && typeof profile.data?.display_name === "string" ? profile.data.display_name.trim() : "";
  return normalizeEmailDraftingPreferences(workspace.emailDraftingPreferences, {
    signatureName: displayName || displayNameFromAddress(connector?.from_email ?? "") || nameFromEmailAddress(connector?.from_email)
  });
}
function nameFromEmailAddress(value?: string | null) {
  const address = extractEmailAddress(value ?? "");
  const localPart = address.split("@")[0]?.trim();
  return localPart || "";
}
const USER_DECISION_PLACEHOLDERS: Record<string, string> = {
  en: "[Your decision]", ja: "[ご自身の判断を記入]", zh: "[请填写您的决定]", ko: "[본인의 결정을 입력하세요]"
};
function hasUnresolvedDraftPlaceholder(body: string) {
  if (Object.values(USER_DECISION_PLACEHOLDERS).some(token => body.includes(token))) return true;
  if (/\[(?:name|recipient)\]/iu.test(body)) return true;
  // A saved reply inserted with no known recipient keeps its {name} token (email client gaps, step 6).
  if (hasSavedReplyPlaceholder(body)) return true;
  return Object.values(REPLY_NAME_PLACEHOLDERS).some((token) => body.includes(token));
}
function literalContactEmailPattern(email: string) {
  // Keep matching legacy contacts without primary_email_normalized. PostgREST
  // rewrites '*' in LIKE filters, so use a fully escaped, anchored regex.
  return `\\A${email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\Z`;
}
async function rememberRecipientContactName(userId: string, email: string, name: string, language?: string | null) {
  const normalizedEmail = email.trim().toLowerCase();
  const label = name.trim();
  if (!normalizedEmail || !label) return;
  const lang = normalizeEmailLanguage(language);
  const supabase = createSupabaseAdmin();
  const { data: existing, error: lookupError } = await supabase
    .from("workspace_contacts")
    .select("id, localized_labels")
    .eq("user_id", userId)
    .regexIMatch("email", literalContactEmailPattern(normalizedEmail))
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (lookupError) throw new Error(lookupError.message);
  let contactId = (existing as { id?: string } | null)?.id ?? null;
  let existingLocalized = ((existing as { localized_labels?: unknown } | null)?.localized_labels ?? {}) as Record<string, unknown>;
  if (!contactId) {
    // The sender may be known only as a secondary identity of an existing contact.
    const { data: identity, error: identityError } = await supabase
      .from("workspace_contact_identities")
      .select("contact_id")
      .eq("user_id", userId)
      .eq("identity_type", "email")
      .eq("identity_value", normalizedEmail)
      .limit(1)
      .maybeSingle();
    if (identityError) throw new Error(identityError.message);
    contactId = (identity as { contact_id?: string } | null)?.contact_id ?? null;
    if (contactId) {
      const { data: identityContact, error: contactError } = await supabase
        .from("workspace_contacts")
        .select("localized_labels")
        .eq("user_id", userId)
        .eq("id", contactId)
        .maybeSingle();
      if (contactError) throw new Error(contactError.message);
      existingLocalized = ((identityContact as { localized_labels?: unknown } | null)?.localized_labels ?? {}) as Record<string, unknown>;
    }
  }
  const now = new Date().toISOString();
  if (contactId) {
    const patch: Record<string, unknown> = { updated_at: now };
    if (lang) {
      patch.localized_labels = { ...existingLocalized, [lang]: label };
    } else {
      patch.label = label;
    }
    const { error } = await supabase
      .from("workspace_contacts")
      .update(patch)
      .eq("user_id", userId)
      .eq("id", contactId);
    if (error) throw new Error(error.message);
    return;
  }
  const { error } = await supabase.from("workspace_contacts").insert({
    user_id: userId,
    label,
    kind: "other",
    email: normalizedEmail,
    organization: null,
    organization_contact_id: null,
    status: "active",
    notes: "",
    entity_type: "person",
    primary_email_normalized: normalizedEmail,
    localized_labels: lang ? { [lang]: label } : {},
    importance: "normal",
    relationship_summary: "",
    last_interaction_at: null,
    next_follow_up_at: null,
    updated_at: now
  });
  if (error) throw new Error(error.message);
}
function replaceReplyGreetingName(body: string, name: string, preferences: EmailDraftingPreferences, language?: string | null) {
  const greeting = greetingTemplateForLanguage(preferences, language).replaceAll("{name}", name.trim()).replace(/(?:先生|教授)(?:様|さま)$/u, match => match.replace(/(?:様|さま)$/u,""));
  return normalizeReplyGreeting(body,greeting,greeting);
}
async function mapOwnedDraftRows(userId: string, rows: EmailDraftRow[], attachments?: Map<string, EmailAttachmentSummary[]>) {
  const selfEmails = rows.some(row => row.email_messages?.direction === "outgoing") ? profileSelfEmails((await getWorkspaceForUser(userId)).canonicalMemoryEntries) : [];
  const decrypted = await Promise.all(
    rows.map(async (row) => ({
      ...row,
      suggested_reply: await decryptForUser(userId, row.suggested_reply ?? ""),
    })),
  );
  return decrypted.map(row => ({ ...mapDraftRow(row, attachments?.get(row.id), selfEmails), ownerId: userId }));
}
async function mapOwnedDraftRow(userId: string, row: EmailDraftRow, attachments?: EmailAttachmentSummary[]) {
  const selfEmails = row.email_messages?.direction === "outgoing" ? profileSelfEmails((await getWorkspaceForUser(userId)).canonicalMemoryEntries) : [];
  const decrypted = {
    ...row,
    suggested_reply: await decryptForUser(userId, row.suggested_reply ?? ""),
  };
  return { ...mapDraftRow(decrypted, attachments, selfEmails), ownerId: userId };
}
export function mapDraftRow(row: EmailDraftRow, standaloneAttachments?: EmailAttachmentSummary[], selfEmails: string[] = []): PendingEmailDraft {
  const message = row.email_messages;
  const composeSignature = parseComposeSignature(row.compose_signature);
  const replyDefaults = message ? draftRecipientsForMessage(message, { from_email: row.from_email }, "reply_all", selfEmails) : undefined;
  const isTerminalStandaloneDraft = ["new", "forward", "reply"].includes(row.draft_kind ?? "reply") && ["sent", "delivered", "delivery_unknown"].includes(row.state);

  return {
    id: row.id,
    ownerId: row.user_id,
    accountId: row.account_id ?? undefined,
    ...(row.smtp_identity_id ? {smtpIdentityId:row.smtp_identity_id} : {}),
    provider: row.provider,
    draftKind: row.draft_kind ?? "reply",
    fromEmail: message ? extractEmailAddress(message.sender) : row.from_email,
    senderEmail: row.from_email,
    toEmail: row.to_emails?.[0] ?? row.to_email,
    toEmails: normalizeEmailList(row.to_emails?.length ? row.to_emails : [row.to_email ?? ""]),
    ccEmails: row.cc_emails ?? [],
    bccEmails: row.bcc_emails ?? [],
    replyMode: row.reply_mode ?? "reply_all",
    ...(replyDefaults ? { replyRecipients: { toEmails: [replyDefaults.toEmail], ccEmails: replyDefaults.ccEmails } } : {}),
    subject: row.subject,
    summary: row.summary,
    suggestedReply: isTerminalStandaloneDraft && composeSignature
      ? appendEmailDraftSignature(row.suggested_reply, composeSignature)
      : row.suggested_reply,
    composeSignature,
    highPriority: row.high_priority === true,
    replyLanguage: row.reply_language ?? undefined,
    actionItems: row.action_items ?? [],
    state: row.state,
    lastError: row.last_error ?? undefined,
    sendMethod: row.send_method ?? undefined,
    attachments: standaloneAttachments ?? [],
    receivedAt: message?.received_at ?? row.updated_at,
    createdAt: row.created_at ?? undefined,
    updatedAt: row.updated_at
  };
}
function validateHighPriority(value: unknown) {
  if (value !== undefined && typeof value !== "boolean") throw new EmailServiceConflictError("High priority must be true or false.");
}
function parseComposeSignature(value: unknown): EmailDraftSignature | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  return normalizeEmailDraftSignature(value as Partial<EmailDraftSignature>);
}
export async function loadDraftAttachments(
  userId: string,
  draftIds: string[],
  db: ReturnType<typeof createSupabaseAdmin>
) {
  const byDraft = new Map<string, EmailAttachmentSummary[]>();
  if (draftIds.length === 0) return byDraft;
  const { data, error } = await db
    .from("email_draft_attachments")
    .select("id,draft_id,filename,content_type,size_bytes,storage_bucket,storage_path")
    .eq("user_id", userId)
    .in("draft_id", draftIds)
    .order("filename", { ascending: true });
  if (error) throw new Error(error.message);
  for (const row of (data ?? []) as EmailDraftAttachmentRow[]) {
    const attachments = byDraft.get(row.draft_id) ?? [];
    const forwarded = !row.storage_path.startsWith(draftUploadPrefix(userId, row.draft_id));
    attachments.push({
      id: row.id, filename: row.filename, contentType: row.content_type,
      size: row.size_bytes ?? undefined, ...(forwarded ? { forwarded: true } : {}),
    });
    byDraft.set(row.draft_id, attachments);
  }
  return byDraft;
}
async function loadDraftAttachmentContent(
  userId: string,
  draftId: string,
  db: ReturnType<typeof createSupabaseAdmin>
) {
  const { data, error } = await db
    .from("email_draft_attachments")
    .select("filename,content_type,content_id,storage_bucket,storage_path")
    .eq("user_id", userId)
    .eq("draft_id", draftId);
  if (error) throw new Error(error.message);
  const attachments: Array<{ filename: string; content: Buffer; contentType?: string; contentId?: string }> = [];
  let totalBytes = 0;
  for (const row of (data ?? []) as EmailDraftAttachmentRow[]) {
    const result = await db.storage.from(row.storage_bucket).download(row.storage_path);
    if (result.error || !result.data) throw new Error(result.error?.message ?? `Could not load ${row.filename}.`);
    const content = Buffer.from(await result.data.arrayBuffer());
    totalBytes += content.length;
    if (totalBytes > MAX_OUTBOUND_DRAFT_ATTACHMENT_BYTES) {
      throw new EmailServiceConflictError("Attachments cannot exceed 25 MB per email.");
    }
    attachments.push({
      filename: row.filename,
      content,
      contentType: row.content_type,
      contentId: normalizeEmailContentId(row.content_id ?? undefined)
    });
  }
  return attachments;
}
