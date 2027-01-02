import type { EmailConversationPage, EmailThreadItem } from "@/lib/types";
import { defaultUpdatesPreferences, parseUpdatesPreferences } from "@/lib/updates-policy";
import { emailPeople, headerId, withoutSentDraftCopies } from "@/lib/email-conversation";
import { isDegradedAttachmentFilename, resolveAttachmentFilename, uniqueEmailAttachments } from "@/lib/email-attachments";
import { normalizeFullEmailBody } from "@/lib/email-body-text";
import { latestEmailText } from "@/lib/email-latest-text";
import { classifyEmailBroadcast } from "./email-triage-classification";
import { messageRowToInboundEmailEvent } from "./email-triage-message";
import { sanitizeEmailHtmlBody } from "@/lib/email-html-sanitizer";
import { extractEmailAddress } from "./email-routing";
import { findRelatedThreadGroups, rowThreadKey } from "./email-related-threads";
import { normalizeEmailContentId, type EmailMessageRow, type EmailDraftRow } from "./email-service-types";
import { createSupabaseAdmin } from "./supabase-admin";
import { isInlineImageType } from "@/lib/email-inline-types";
import { conversationImagePreferences, type RemoteImagePolicy } from "./email-remote-images";
type DB = ReturnType<typeof createSupabaseAdmin>;
/**
 * Resolves degraded attachment filenames using clean filenames from the same
 * owner's attachments sharing `content_sha256`, querying only when needed.
 */
export async function resolveCleanAttachmentFilenamesByHash(
  userId: string,
  rowsToCheck: ReadonlyArray<{ filename?: string | null; content_sha256?: string | null }>,
  db: DB,
): Promise<Map<string, string>> {
  const cleanBySha = new Map<string, string>();
  const unresolvedHashes = new Set<string>();

  for (const row of rowsToCheck) {
    if (
      row.content_sha256 &&
      !isDegradedAttachmentFilename(row.filename) &&
      !cleanBySha.has(row.content_sha256)
    ) {
      cleanBySha.set(row.content_sha256, row.filename!);
    }
  }

  for (const row of rowsToCheck) {
    if (
      row.content_sha256 &&
      isDegradedAttachmentFilename(row.filename) &&
      !cleanBySha.has(row.content_sha256)
    ) {
      unresolvedHashes.add(row.content_sha256);
    }
  }

  if (unresolvedHashes.size === 0) {
    return cleanBySha;
  }

  const { data } = await db
    .from("email_attachments")
    .select("filename,content_sha256")
    .eq("user_id", userId)
    .in("content_sha256", Array.from(unresolvedHashes))
    .limit(20);

  for (const row of (data ?? []) as Array<{ filename?: string | null; content_sha256?: string | null }>) {
    if (
      row.content_sha256 &&
      !isDegradedAttachmentFilename(row.filename) &&
      !cleanBySha.has(row.content_sha256)
    ) {
      cleanBySha.set(row.content_sha256, row.filename!);
    }
  }

  return cleanBySha;
}
const variants = (ids: string[]) =>
  Array.from(
    new Set(
      ids.flatMap((id) => [headerId(id), `<${headerId(id)}>`]).filter(Boolean),
    ),
  );
function encodeReferenceFilter(ids: string[]) {
  return `{${ids.map(id =>
    `"${id.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`,
  ).join(",")}}`;
}
async function rows(
  query: PromiseLike<{ data: unknown; error: { message: string } | null }>,
) {
  const result = await query;
  if (result.error) throw new Error(result.error.message);
  return (result.data ?? []) as EmailMessageRow[];
}
// A bulk announcement can carry a decision or a change that matters to the whole list.
const consequentialUpdates = [
  /\b(?:deadline|due date|submission window|schedule|venue|meeting|appointment|class|session|event)\b[^.!?\n]{0,65}\b(?:changed|updated|moved|extended|shortened|postponed|rescheduled|cancelled|canceled|closed|confirmed)\b/iu,
  /\b(?:changed|moved|extended|postponed|rescheduled|cancelled|canceled)\b[^.!?\n]{0,45}\b(?:deadline|due date|submission window|meeting|appointment|class|session|event)\b/iu,
  /\b(?:submission|application|registration) deadline\b|\b(?:decision|proposal|application|request)\b[^.!?\n]{0,45}\b(?:approved|rejected|accepted|denied)\b/iu,
  /\b(?:action required|security incident|data breach|service outage|campus closure|recall notice|please (?:submit|sign|upload|review))\b/iu,
  /(?:締切|締め切り|提出期限|申請期限|日程|会場|授業|会議).{0,22}(?:変更|延長|延期|中止|確定)|(?:締切|締め切り|提出期限|申請期限).{0,16}(?:まで|です)|休講|臨時休校|要対応|不審なログイン/u,
  /(?:截止日期?|提交期限|日程|地点|地點|课程|課程|会议|會議).{0,22}(?:变更|變更|改期|延期|延长|延長|取消|调整|調整|确认|確認)|(?:延长|延長|推迟|推遲).{0,18}(?:截止日期?|提交期限)|停课|停課|服务中断|服務中斷|安全事件/u,
];
const socialRecap = /\b(?:stories[-_ ]recap|story recap|recent stories|catch up on stories)\b|最近のストーリーズ|ストーリーズを(?:チェック|見ましょう)|最新快拍|近期快拍|限時動態回顧/iu;
const routineDigest = /\b(?:newsletter|digest|roundup|round-up|weekly recap|daily recap)\b|メールマガジン|メルマガ|新闻简报|新聞簡報|每周摘要|每週摘要/iu;
const retailOffer = /\b(?:\d+\s*%\s*off|save \d+%|coupon code|free shipping|shop now)\b|\d+\s*%\s*(?:オフ|割引)|クーポンコード|送料無料|优惠券|優惠券/u;
function shouldOmitGraphSummary(message: EmailMessageRow, bodyText: string) {
  if (message.direction === "outgoing") return false;
  const text = latestEmailText(bodyText).normalize("NFKC");
  const subject = message.subject.normalize("NFKC");
  const headline = `${subject}\n${text.slice(0, 240)}`;
  const event = { ...messageRowToInboundEmailEvent(message, message.user_id), subject, text, html: undefined };
  const lead = classifyEmailBroadcast({ ...event, text: text.slice(0, 240) });
  const likelyRoutine = socialRecap.test(headline) || socialRecap.test(event.from) ||
    routineDigest.test(subject) ||
    (lead.signals.includes("promotion_or_campaign") &&
      (retailOffer.test(headline.toLowerCase()) || event.gmailLabels?.includes("CATEGORY_PROMOTIONS") ||
        lead.signals.some(signal => signal !== "promotion_or_campaign")));
  if (!likelyRoutine) return false;

  const content = `${subject}\n${text}`;
  return !consequentialUpdates.some(pattern => pattern.test(content)) &&
    !classifyEmailBroadcast(event).personalActionException;
}
export async function loadEmailConversation(
  userId: string,
  source: EmailMessageRow,
  legacy: EmailThreadItem[],
  db: DB,
  offset = 0,
  imagePolicy: RemoteImagePolicy = true,
  mapDraft?: (row: EmailDraftRow) => EmailThreadItem | Promise<EmailThreadItem>,
): Promise<EmailConversationPage> {
  if (source.user_id !== userId)
    throw new Error("Conversation source ownership mismatch");
  let page: EmailMessageRow[];
  let nextOffset: number | undefined;
  let truncated = false;
  const scoped = (columns = "*") => {
    let query = db.from("email_messages").select(columns).eq("user_id", userId);
    if (source.account_id) query = query.eq("account_id", source.account_id);
    else if (source.account_id === null && source.gmail_thread_id) query = query.is("account_id", null);
    if (source.gmail_thread_id && source.provider) query = query.eq("provider", source.provider);
    return query;
  };
  const headers = () => scoped("id,user_id,gmail_thread_id,message_id,in_reply_to,references_header,received_at");
  // A subject change can split a reply chain across Gmail threads. Walk both
  // kinds of link before paging, fetching bodies only for the requested page.
  const seeds = source.gmail_thread_id
    ? await rows(headers().eq("gmail_thread_id", source.gmail_thread_id).limit(1000))
    : [source];
  if (source.gmail_thread_id && seeds.length >= 1000) {
    // Preserve native pagination if the thread alone exhausts the traversal budget.
    truncated = true;
    const query = scoped().eq("gmail_thread_id", source.gmail_thread_id);
    page = await rows(
      query
        .order("received_at", { ascending: false })
        .order("id", { ascending: false })
        .range(offset, offset + 50),
    );
    if (page.length > 50) {
      nextOffset = offset + 50;
      page = page.slice(0, 50);
    }
  } else {
    const found = new Map(seeds.map(m => [m.id, m]));
    const searched = new Set<string>();
    const threads = new Set([source.gmail_thread_id]);
    let frontier = seeds;
    for (
      let depth = 0;
      frontier.length && depth < 20 && found.size < 1000;
      depth++
    ) {
      const ids = variants(
        frontier
          .flatMap((m) => [
            m.message_id,
            m.in_reply_to ?? "",
            ...(m.references_header ?? []).slice(-100),
            m.references_header?.[0] ?? "",
          ])
          .filter(Boolean),
      ).filter(id => !searched.has(id));
      frontier = [];
      const collect = (matches: EmailMessageRow[]) => {
        for (const row of matches) {
          if (found.size >= 1000) break;
          if (found.has(row.id)) continue;
          found.set(row.id, row);
          frontier.push(row);
        }
      };
      if (ids.length > 1000) {
        truncated = true;
      }
      const chunks: string[][] = [];
      let chunk: string[] = [];
      // The gateway bounds encoded request size, including escaped legacy IDs.
      const fits = (values: string[]) => new URLSearchParams({
        references_header: `ov.${encodeReferenceFilter(values)}`,
      }).toString().length <= 6000;
      for (const id of ids.slice(0, 1000)) {
        if (!fits([id])) {
          truncated = true;
          continue;
        }
        if (chunk.length === 50 || !fits([...chunk, id])) {
          chunks.push(chunk);
          chunk = [];
        }
        searched.add(id);
        chunk.push(id);
      }
      if (chunk.length) chunks.push(chunk);
      for (const chunk of chunks) {
        const referenceFilter = encodeReferenceFilter(chunk);
        const results = await Promise.all([
          rows(headers().in("message_id", chunk).limit(1000)),
          rows(headers().in("in_reply_to", chunk).limit(1000)),
          rows(headers().overlaps("references_header", referenceFilter).limit(1000)),
        ]);
        const [parents, replies, references] = results;
        if (source.gmail_thread_id) {
          // Only an unambiguous saved original can connect another thread.
          // The seed already covers the entire opened thread.
          const counts = new Map<string, number>();
          for (const parent of parents) {
            const id = headerId(parent.message_id);
            counts.set(id, (counts.get(id) ?? 0) + 1);
          }
          collect(parents.filter(parent => parent.user_id === userId &&
            parent.gmail_thread_id !== source.gmail_thread_id && counts.get(headerId(parent.message_id)) === 1));
        } else collect(parents);
        collect(replies);
        collect(references);
        if (found.size >= 1000) break;
      }
      if (source.gmail_thread_id) {
        // Keep siblings whose own reply headers were stripped by a mail client.
        const pending: string[] = [];
        for (const row of frontier) {
          const thread = row.gmail_thread_id;
          if (thread && !threads.has(thread)) {
            threads.add(thread);
            pending.push(thread);
          }
        }
        for (let i = 0; i < pending.length && found.size < 1000; i += 50) {
          collect(await rows(headers().in("gmail_thread_id", pending.slice(i, i + 50)).limit(1000)));
        }
      }
      if (depth === 19 && frontier.length) truncated = true;
    }
    if (found.size >= 1000) truncated = true;
    const all = [...found.values()].sort(
      (a, b) =>
        b.received_at.localeCompare(a.received_at) || b.id.localeCompare(a.id),
    );
    page = all.slice(offset, offset + 50);
    if (all.length > offset + 50) nextOffset = offset + 50;
    page = page.length
      ? await rows(
          scoped().in(
            "id",
            page.map((m) => m.id),
          ),
        )
      : [];
  }
  if (!page.some((m) => m.id === source.id)) page.push(source);
  if (page.some((m) => m.user_id !== userId))
    throw new Error("Conversation source ownership mismatch");
  const localIds = page.map(m => m.id);
  const accountEmails = new Map<string, string>();
  if (source.account_id) {
    const loaded = new Set(page.map(m => headerId(m.message_id)));
    const missing = [...new Set(page.map(m => headerId(m.in_reply_to) || headerId(m.references_header?.at(-1))))]
      .filter(id => id && !loaded.has(id) && /^[\x21-\x7e]{1,500}$/.test(id));
    // Follow exact parent IDs, never provider thread IDs or subjects across accounts.
    // Keep requests bounded for legacy headers and preserve mailbox pagination.
    const batches: string[][] = [];
    let batch: string[] = [];
    for (const id of missing) {
      const next = [...batch, ...variants([id])];
      if (new URLSearchParams({ message_id: `in.${encodeReferenceFilter(next)}` }).toString().length > 6000) {
        batches.push(batch);
        batch = variants([id]);
      } else {
        batch = next;
      }
    }
    if (batch.length) batches.push(batch);
    const matches = (await Promise.all(batches.map(ids => rows(db.from("email_messages")
      .select("*").eq("user_id", userId).in("message_id", ids).limit(100)))))
      .flatMap(batch => batch.length < 100 ? batch : []);
    const parents = missing.flatMap(id => {
      const candidates = matches.filter(m => m.user_id === userId && headerId(m.message_id) === id);
      if (candidates.length !== 1 || !candidates[0].account_id) return [];
      const parent = candidates[0];
      return parent.account_id !== source.account_id ? [parent] : [];
    });
    const accountIds = [...new Set(parents.flatMap(m => m.account_id ? [m.account_id] : []))];
    if (accountIds.length) {
      const accounts = await db.from("email_accounts").select("id,email")
        .eq("user_id", userId).in("id", accountIds);
      if (accounts.error) throw new Error(accounts.error.message);
      for (const account of accounts.data ?? []) accountEmails.set(account.id, account.email);
      page.push(...parents.filter(m => m.account_id && accountEmails.has(m.account_id)));
    }
  }
  // Keep other Gmail threads separable even when they were found by exact headers.
  const relatedTopicIds = new Set(page.filter(m => source.gmail_thread_id &&
    m.account_id === source.account_id && m.gmail_thread_id !== source.gmail_thread_id).map(m => m.id));
  const primaryThreadKey = rowThreadKey(source, `msg:${source.id}`);
  if (
    offset === 0 &&
    !nextOffset &&
    page.length > 0 &&
    page.length < 50 &&
    !page.every((m) =>
      shouldOmitGraphSummary(
        m,
        normalizeFullEmailBody({ textBody: m.text_body, htmlBody: m.html_body }),
      ),
    )
  ) {
    let recentQuery = scoped()
      .order("received_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(100);
    if (!source.gmail_thread_id && source.provider) recentQuery = recentQuery.eq("provider", source.provider);
    // Related-topic discovery is optional. The primary thread can still be read
    // when the recent-message lookup fails.
    const recent = await rows(recentQuery).catch(() => []);
    const primaryRows = [...page];
    const primaryIdSet = new Set(page.map((m) => m.id));
    const byThread = new Map<string, EmailMessageRow[]>();
    for (const r of recent) {
      if (primaryIdSet.has(r.id) || r.user_id !== userId) continue;
      if (source.account_id && r.account_id !== source.account_id) continue;
      const bodyText = normalizeFullEmailBody({ textBody: r.text_body, htmlBody: r.html_body });
      if (shouldOmitGraphSummary(r, bodyText)) continue;
      const key = rowThreadKey(r);
      if (key === primaryThreadKey) continue;
      const group = byThread.get(key) ?? [];
      group.push(r);
      byThread.set(key, group);
    }
    // Rules only compare against recent mail; their indexes are fixed here.
    const linked = new Set(findRelatedThreadGroups(primaryRows, [...byThread.values()]));

    const candidateGroups = [...byThread.values()];

    for (const index of [...linked].sort((a, b) => a - b)) {
      for (const r of candidateGroups[index]) {
        if (page.length >= 50) break;
        relatedTopicIds.add(r.id);
        page.push(r);
      }
    }
  }
  const ids = page.map((m) => m.id);
  const [languageSettings, attachments] = await Promise.all([
    db.from("manager_proactive_settings").select("connected_preferences").eq("user_id", userId).limit(1),
    db.from("email_attachments")
      .select(
        "id,message_id,filename,content_type,content_id,storage_path,size_bytes,provider_attachment_id,content_sha256",
      )
      .eq("user_id", userId)
      .in("message_id", ids),
  ]);
  const contentPreferences = parseUpdatesPreferences(languageSettings.data?.[0]?.connected_preferences) ??
    defaultUpdatesPreferences;
  if (attachments.error) throw new Error(attachments.error.message);
  const cleanBySha = await resolveCleanAttachmentFilenamesByHash(
    userId,
    (attachments.data ?? []) as Array<{
      filename?: string | null;
      content_sha256?: string | null;
    }>,
    db,
  );
  const { showImages, senderException } = await conversationImagePreferences(userId, page, imagePolicy, db);
  const messages: EmailConversationPage["messages"] = [];
  for (const m of page) {
    const files = (attachments.data ?? []).filter((a) => a.message_id === m.id);
    const inlineImageUrls: Record<string, string> = {};
    for (const a of files) {
      const cid = normalizeEmailContentId(a.content_id ?? undefined);
      if (cid && a.storage_path && isInlineImageType(a.content_type))
        inlineImageUrls[cid] =
          `/api/email/messages/${m.id}/attachments/${a.id}?disposition=inline`;
    }
    const html = await sanitizeEmailHtmlBody(m.html_body ?? "", {
      proxyRemoteImages: true,
      allowRemoteImages: showImages(m),
      inlineImageUrls,
    });
    const bodyText = normalizeFullEmailBody({ textBody: m.text_body, htmlBody: m.html_body });
    const isRelated = relatedTopicIds.has(m.id);
    messages.push({
      id: m.id,
      kind:
        m.direction === "outgoing" ? ("sent" as const) : ("inbound" as const),
      source: "stored" as const,
      outgoingDraftId: m.direction === "outgoing" ? m.outgoing_draft_id ?? undefined : undefined,
      summary: m.triage_summary?.trim() || undefined,
      omitGraphSummary: shouldOmitGraphSummary(m, bodyText) ? (true as const) : undefined,
      ...(relatedTopicIds.size > 0
        ? {
            threadKey: isRelated ? rowThreadKey(m) : primaryThreadKey,
            ...(isRelated ? { relatedTopic: true as const } : {}),
          }
        : {}),
      accountEmail: m.account_id ? accountEmails.get(m.account_id) : undefined,
      fromLabel: emailPeople([m.sender])[0]?.label || m.sender,
      fromEmail: extractEmailAddress(m.sender) || m.sender,
      toEmails: m.recipients ?? [],
      ccEmails: m.cc ?? [],
      subject: m.subject,
      bodyText,
      bodyHtml: html.html || undefined,
      occurredAt: m.received_at,
      messageHeaderId: m.message_id,
      inReplyTo: m.in_reply_to ?? undefined,
      references: m.references_header ?? [],
      hasBlockedRemoteImages: html.hasBlockedRemoteImages,
      senderImageException: senderException(m),
      attachments: uniqueEmailAttachments(
        files.map((a) => {
          const sha = (a as { content_sha256?: string | null }).content_sha256;
          return {
            id: a.id,
            providerAttachmentId: a.provider_attachment_id ?? undefined,
            filename: (sha ? cleanBySha.get(sha) : undefined) ?? resolveAttachmentFilename(a.filename),
            contentType: a.content_type,
            contentId: a.content_id ?? undefined,
            size: a.size_bytes ?? undefined,
            downloadUrl: a.storage_path
              ? `/api/email/messages/${m.id}/attachments/${a.id}`
              : undefined,
            skippedReason: a.storage_path
              ? undefined
              : "Attachment content is not available for download.",
          };
        }),
      ),
    });
  }
  // Legacy compose records are separate: never count drafts as received/sent replies.
  let compose = legacy.filter((m) => m.id !== source.id);
  if (mapDraft) {
    const drafts = await db
      .from("email_drafts")
      .select("*, email_messages:email_messages!email_drafts_message_id_fkey(*)")
      .eq("user_id", userId)
      .in("message_id", localIds);
    if (drafts.error) throw new Error(drafts.error.message);
    const active = ((drafts.data ?? []) as EmailDraftRow[]).filter(d => d.state !== "rejected");
    // Older snapshots can lack the draft link. Match the exact account-scoped
    // receipt used by mail sync, never just the subject, participants or time.
    const byReceipt = new Map<string, EmailDraftRow>(active.flatMap(d => d.account_id && d.sent_message_id
      ? [[`account-sent:${d.account_id}:${d.sent_message_id}`, d] as const] : []));
    for (const [index, row] of page.entries()) {
      if (row.direction !== "outgoing" || row.outgoing_draft_id || !row.resend_email_id) continue;
      const draft = byReceipt.get(row.resend_email_id);
      if (draft && draft.account_id === row.account_id) messages[index].outgoingDraftId = draft.id;
    }
    compose = await Promise.all(active.map(mapDraft));
  }
  const extra = compose
    .filter(
      (m) =>
        !m.messageHeaderId ||
        !messages.some(
          (s) =>
            s.messageHeaderId &&
            headerId(s.messageHeaderId) === headerId(m.messageHeaderId),
        ),
    )
    .map((m) => ({
      ...m,
      source:
        m.kind === "sent" &&
        ["sent", "delivered", "bounced", "complained"].includes(m.state ?? "")
          ? ("stored" as const)
          : ("draft" as const),
    }));
  return {
    messages: withoutSentDraftCopies([...messages, ...extra]),
    nextOffset,
    truncated,
    ...(imagePolicy === "auto" ? {} : { allowRemoteImages: imagePolicy }),
    contentLanguage: { mode: contentPreferences.languageMode, language: contentPreferences.language },
  };
}
