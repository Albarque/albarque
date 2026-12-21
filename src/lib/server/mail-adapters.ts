import { mailProviderFailureCode } from "./mail-sync-diagnostics";
import { mailingListHeaders } from "./mailing-list-headers";
import type { MailingListMetadata } from "@/lib/mailing-lists";
import { mailCapabilities, type MailCapabilities } from "@/lib/email-accounts";
import type { ImapFlow } from "imapflow";
import { connectImap } from "./mail-imap-connection";
import nodemailer from "nodemailer";
import { createBoundedSmtpTransport } from "./bounded-smtp";
import { createHash, randomUUID } from "node:crypto";
import type { Socket } from "node:net";
import { resolveMailEndpoint } from "./mail-network";
import { accountCredentials, credentialsReadOnly, mailAccessToken, MailAccountReadOnlyError, MailAccountError, type MailCredentials, type StoredMailAccount } from "./mail-accounts";
import { requireMailSender } from "./mail-senders";
import { sendGmailApiMessage } from "./gmail-outbound";
import { gmailLabelsRead } from "./mail-read-state";
/** `path` is the folder's place in the mailbox's tree, parts joined by "/" ("Projects/2026"). */
export type MailFolder = { id: string; name: string; role: string; path?: string };
/** An IMAP folder's place in the tree. Servers that keep every folder under INBOX (INBOX.Projects) show it at the top. */
export function imapFolderPath(path: string, delimiter: string | undefined, name: string) {
  const parts = delimiter ? path.split(delimiter).filter(Boolean) : [path];
  if (parts.length > 1 && parts[0]!.toUpperCase() === "INBOX") parts.shift();
  return parts.length > 1 ? parts.join("/") : name;
}
export type MailItem = {
  threadId?: string;
  id: string;
  raw?: Buffer;
  flags: string[];
  /** Provider read state: true read, false unread, undefined when the provider did not report it. */
  read?: boolean;
  removed?: boolean;
  receivedAt?: string;
};
/** A whole-mailbox search match, with the provider folder it was found in (Gmail: "all"). */
export type MailSearchItem = MailItem & { raw: Buffer; folderId: string };
/** Folders whose mail never comes back from a whole-mailbox search. */
const SEARCH_SKIPPED_ROLES = new Set(["trash", "junk", "spam", "drafts", "all", "flagged", "important"]);
/** Provider search text: one line, no quotes or backslashes, at most 200 characters. */
export function mailSearchText(query: string) {
  return query.replace(/["\\\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200).trim();
}
/** `oversized` counts messages left out because they exceed the import size limit. */
export type MailBatch = {
  items: MailItem[];
  cursor: Record<string, unknown>;
  oversized?: number;
  /** More mail is waiting in this folder right now; another batch can follow straight away. */
  more?: boolean;
};
/** Which provider IDs are already stored, so their MIME is not downloaded again. */
export type KnownMailIds = (ids: string[]) => Promise<Set<string>>;
export type MailSend = {
  /** The name shown beside the address in From. */
  fromName?: string | null;
  highPriority?: boolean;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  html?: string;
  inReplyTo?: string;
  references: string[];
  attachments: Array<{
    filename: string;
    content: Buffer;
    contentType?: string;
    contentId?: string;
  }>;
  /**
   * An iTIP calendar part (step 7d: a REPLY to an invite). nodemailer adds it as a text/calendar
   * alternative with the method parameter and as an invite.ics attachment, which is what calendar
   * clients look for.
   */
  icalEvent?: { method: "REPLY"; filename?: string; content: string };
};
/** `delete` removes the message for good (Gmail, whose access stops short of that, moves it to Trash). */
export type MailAction = "read" | "unread" | "archive" | "trash" | "flag" | "unflag" | "spam" | "not_spam" | "restore" | "delete";
/** What the caller knows about the message beyond its id, for providers whose ids change on a move. */
export type MailActionHint = {
  /** Search hint only; recovery also requires a digest from the original IMAP import. */
  messageIdHeader?: string | null;
  imapSourceHash?: string | null;
  /** The stored copy is known to have left the folder it was synced from. */
  removed?: boolean;
};
/** Where a moved message now is, when its id changed (IMAP): its new id and the folder's provider id. */
export type MailLanding = { id: string; folderId: string };
export type MailingListBatch = {
 items: Array<{id:string; sender:string; receivedAt:string; messageHeaderId?:string; metadata:MailingListMetadata}>;
 cursor: Record<string,unknown>; complete:boolean;
};
export interface MailAdapter {
  mailingListBatch?(cursor:Record<string,unknown>):Promise<MailingListBatch>;
  capabilities: MailCapabilities;
  folders(): Promise<MailFolder[]>;
  batch(
    folder: MailFolder,
    cursor: Record<string, unknown>,
    since: string,
    known?: KnownMailIds,
  ): Promise<MailBatch>;
  send(
    message: MailSend,
    onPrepared?: (id: string) => Promise<void>,
  ): Promise<{ id: string; accepted: boolean }>;
  action(folder: MailFolder, id: string, action: MailAction, hint?: MailActionHint): Promise<MailLanding | void>;
  /** Moves a message into one of the user's own folders (Gmail: adds the label and leaves the Inbox). */
  /** Returns the message's id in the destination when the mailbox gives it a new one and says which. */
  moveToFolder?(source: MailFolder, id: string, destination: MailFolder): Promise<string | void>;
  /**
   * Deletes one of the user's own folders or labels in the mailbox. Gmail drops the label from its
   * mail; Outlook moves the folder, with its mail, to Deleted Items; IMAP deletes only empty folders.
   */
  deleteFolder?(folder: MailFolder): Promise<void>;
  batchReadState?(ids: string[], action: "read" | "unread"): Promise<void>;
  confirmSent?(id: string): Promise<boolean>;
  /**
   * Searches the whole provider mailbox, ignoring the import window, and returns at most `limit`
   * matches newest first with their MIME. Trash, junk and drafts are left out. Legacy forwarding
   * connections have no mailbox to search and no adapter, so they never offer it.
   */
  search?(query: string, limit: number): Promise<MailSearchItem[]>;
  close(): Promise<void>;
}
async function api(token: string, url: string, options: RequestInit = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      authorization: `Bearer ${token}`,
      Prefer: 'IdType="ImmutableId"',
      ...options.headers,
    },
    signal: AbortSignal.timeout(20000),
    redirect: "error",
  });
  if (!response.ok)
    throw new MailAccountError(
      "Email provider request failed.",
      response.status === 401
        ? 401
        : response.status === 404
          ? 404
          : response.status === 410
            ? 410
            : 503,
      Math.max(
        60000,
        Math.min(
          86400000,
          (Number(response.headers.get("retry-after")) || 120) * 1000,
        ),
      ),
      await mailProviderFailureCode(response),
      response.status,
    );
  return response;
}
/**
 * The provider definitely did not send the message: the request failed before
 * Microsoft was asked to send, or Microsoft refused the send with a 4xx. A
 * timeout, network error or 5xx on the send request is ambiguous and is never
 * reported this way.
 */
export class MailSendNotSent extends Error {
  constructor(readonly providerStatus?: number) {
    super("The email provider did not send this message.");
    this.name = "MailSendNotSent";
  }
}
function isProviderRejection(error: unknown) {
  return error instanceof MailAccountError && typeof error.providerStatus === "number" &&
    error.providerStatus >= 400 && error.providerStatus < 500;
}
/** Graph requests are limited to 4 MB; the MIME draft (base64) keeps its files under this. */
const GRAPH_MIME_ATTACHMENT_BYTES = 2.5 * 1024 * 1024;
/** Files up to this size are added in one request; larger ones through an upload session. */
const GRAPH_SIMPLE_ATTACHMENT_BYTES = 2.5 * 1024 * 1024;
/** Upload session chunks must be multiples of 320 KiB and under 4 MB. */
const GRAPH_UPLOAD_CHUNK_BYTES = 320 * 1024 * 10;
/**
 * Which files ride in the MIME draft (smallest first, while they fit) and which are added to the
 * draft afterwards. Inline images stay in the MIME when they fit so the body keeps its cid links.
 */
export function splitGraphAttachments<T extends { content: Buffer; contentId?: string }>(attachments: T[]) {
  const order = [...attachments.keys()].sort((a, b) =>
    Number(!attachments[a].contentId) - Number(!attachments[b].contentId) || attachments[a].content.length - attachments[b].content.length);
  const keep = new Set<number>();
  let total = 0;
  for (const index of order) {
    const size = attachments[index].content.length;
    if (total + size > GRAPH_MIME_ATTACHMENT_BYTES) continue;
    keep.add(index);
    total += size;
  }
  return {
    inline: attachments.filter((_, index) => keep.has(index)),
    deferred: attachments.filter((_, index) => !keep.has(index)),
  };
}
/** Microsoft Graph accepts at most 20 requests in one JSON batch. */
const GRAPH_BATCH_LIMIT = 20;
const MAX_BATCH_BYTES = 25 * 1024 * 1024;
async function readMailBytes(response: Response) {
  if (Number(response.headers.get("content-length")) > MAX_BATCH_BYTES)
    throw new MailAccountError("Message exceeds the import size limit.", 413);
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Message body unavailable.");
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_BATCH_BYTES) {
        await reader.cancel();
        throw new MailAccountError(
          "Message exceeds the import size limit.",
          413,
        );
      }
      chunks.push(Buffer.from(part.value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}
function graphURL(value: string) {
  const url = new URL(value);
  if (
    url.origin !== "https://graph.microsoft.com" ||
    !url.pathname.startsWith("/v1.0/")
  )
    throw new MailAccountError("Invalid provider checkpoint.");
  return url.toString();
}
export class MailVerificationError extends Error {
  constructor(readonly code: "receiving_auth" | "sending_auth" | "sending_temporary" | "connection") { super("Unable to verify mailbox access."); }
}
export async function verifyImapSmtp(credentials: MailCredentials) {
  function failure(error: unknown, phase: "receiving_auth" | "sending_auth") {
    const value = error as {
      code?: unknown;
      command?: unknown;
      responseCode?: unknown;
      authenticationFailed?: boolean;
      responseStatus?: string;
    };
    const responseCode =
      typeof value?.responseCode === "number" &&
      Number.isInteger(value.responseCode) &&
      value.responseCode >= 100 && value.responseCode <= 599
        ? value.responseCode : undefined;
    const temporary = phase === "sending_auth" && responseCode !== undefined && responseCode >= 400 && responseCode < 500;
    const authenticationFailed = (error instanceof MailAccountError && error.status === 401) || value?.code === "EAUTH" || value?.authenticationFailed || value?.responseStatus === "NO";
    // Provider text and even command/error-code fields can contain credentials.
    // Log only numeric statuses and exact known protocol constants, never the error itself.
    const errorCode = typeof value?.code === "string" && [
      "EAUTH", "ENOAUTH", "ETIMEDOUT", "ECONNECTION", "ESOCKET", "ETLS", "EDNS", "EPROTOCOL",
    ].includes(value.code) ? value.code : "unknown";
    const command = typeof value?.command === "string" && [
      "CONN", "EHLO", "HELO", "STARTTLS", "AUTH PLAIN", "AUTH LOGIN", "AUTH CRAM-MD5", "AUTH XOAUTH2", "API",
    ].includes(value.command) ? value.command : undefined;
    console.warn("[mail-verification]", {
      phase: phase === "sending_auth" ? "smtp" : "imap",
      errorCode,
      ...(responseCode !== undefined ? { responseCode } : {}),
      ...(command ? { command } : {}),
      outcome: temporary ? "temporary_rejection"
        : responseCode !== undefined && responseCode >= 500 ? "permanent_rejection"
        : authenticationFailed ? "authentication_rejected" : "connection_error",
    });
    return new MailVerificationError(temporary ? "sending_temporary" : authenticationFailed ? phase : "connection");
  }
  try {
    // ImapFlow's verification session logs out before connect() resolves.
    const imap = await connectImap(credentials, { verifyOnly: true });
    imap.close();
  } catch (error) { throw failure(error, "receiving_auth"); }
  const smtp = await smtpClient(credentials);
  try { await smtp.verify(); } catch (error) { throw failure(error, "sending_auth"); }
  finally { smtp.close(); }
}
function connectCancellationSocket(
  socket: Socket,
  host: string,
  port: number,
  timeoutMs: number,
  callback: (err: Error | null, socketOptions?: { connection: Socket } | false) => void,
) {
  if (socket.destroyed) {
    callback(new Error("SMTP submission canceled."));
    return;
  }
  let settled = false;
  const cleanup = () => {
    clearTimeout(connectTimer);
    socket.removeListener("connect", onConnect);
    socket.removeListener("error", onError);
    socket.removeListener("close", onClose);
  };
  const finish = (err: Error | null, socketOptions?: { connection: Socket }) => {
    if (settled) return;
    settled = true;
    cleanup();
    callback(err, socketOptions);
  };
  const onConnect = () => {
    if (socket.destroyed) {
      finish(new Error("SMTP submission canceled."));
      return;
    }
    finish(null, { connection: socket });
  };
  const onError = (err: Error) => {
    if (!socket.destroyed) socket.destroy();
    finish(err);
  };
  const onClose = () => {
    finish(new Error("SMTP submission canceled."));
  };
  const connectTimer = setTimeout(() => {
    const err = Object.assign(new Error("Connection timeout"), { code: "ETIMEDOUT", command: "CONN" });
    if (!socket.destroyed) socket.destroy();
    finish(err);
  }, timeoutMs);
  socket.once("connect", onConnect);
  socket.once("error", onError);
  socket.once("close", onClose);
  try {
    socket.connect(port, host);
  } catch (err) {
    if (!socket.destroyed) socket.destroy();
    finish(err instanceof Error ? err : new Error(String(err)));
  }
}
export async function smtpClient(c: MailCredentials, socket?: Socket) {
  const endpoint = await resolveMailEndpoint(c.smtpHost!, c.smtpPort!, "smtp");
  const smtpPort = c.smtpPort ?? endpoint.port;
  return createBoundedSmtpTransport({
    host: endpoint.host,
    port: endpoint.port,
    secure: smtpPort === 465,
    requireTLS: smtpPort === 587,
    tls: { servername: endpoint.servername, rejectUnauthorized: true },
    auth: { user: c.username!, pass: c.password! },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
    // Connect the caller's socket and return { connection } from getSocket without
    // setting `secured`, so Nodemailer performs certificate-verified TLS (465) or
    // STARTTLS (587) while keeping socket.destroy() wired for cancellation.
    getSocket: socket
      ? (options, callback) => {
          const timeoutMs = typeof options.connectionTimeout === "number" && options.connectionTimeout > 0
            ? options.connectionTimeout
            : 15000;
          connectCancellationSocket(socket, endpoint.host, endpoint.port, timeoutMs, callback);
        }
      : undefined,
  });
}
/**
 * Opens an account's mailbox. Modules that sync or change mail take one, defaulting to
 * createMailAdapter, so a test can hand them a fake mailbox.
 */
export type MailAdapterFactory = (
  account: StoredMailAccount,
  fromEmail?: string,
  imapSignal?: AbortSignal,
) => Promise<MailAdapter>;
/**
 * The legacy Gmail connector (email_connectors), which predates mail accounts, behind the same
 * seam: it changes a message's Gmail labels by Gmail message id, with the connector's own sign-in
 * and audit rows. Only the mailbox mirror's changes go through it.
 */
export interface LegacyGmailConnectorAdapter {
  /** Whether the person turned on sending their changes back to Gmail. */
  mirrorsActions(userId: string): Promise<boolean>;
  action(
    userId: string,
    action: MailAction,
    targets: Array<{ emailMessageId: string | null; gmailMessageId: string }>,
  ): Promise<{ successful: string[]; failed: Array<{ gmailMessageId: string; error: string }> }>;
}
export async function createMailAdapter(
  account: StoredMailAccount,
  fromEmail = account.email,
  imapSignal?: AbortSignal,
): Promise<MailAdapter> {
  const senderEmail = await requireMailSender(account, fromEmail);
  const credentials = accountCredentials(account);
  if (account.transport === "imap_smtp" || account.transport === "legacy_smtp")
    return new ImapAdapter(credentials, senderEmail, imapSignal, account.transport);
  if (account.transport !== "gmail_api" && account.transport !== "graph")
    throw new MailAccountError(
      "Reconnect this legacy account for direct synchronization.",
      409,
    );
  const token = await mailAccessToken(account);
  return account.transport === "gmail_api"
    ? new GmailAdapter(token, senderEmail)
    : new GraphAdapter(token, account.email, credentialsReadOnly(credentials));
}
/** Known IMAP mail whose flags are read on each pass when the server has no CONDSTORE. */
const IMAP_FLAG_WINDOW = 2000;
const IMAP_FLAG_INTERVAL_MS = 50_000;
/** UIDs as "1:40,42,50:51": a folder's known UIDs stay small in the stored cursor. */
export function encodeUidRanges(uids: number[]) {
  const sorted = [...new Set(uids)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i];
    while (i + 1 < sorted.length && sorted[i + 1] === sorted[i] + 1) i++;
    parts.push(start === sorted[i] ? String(start) : `${start}:${sorted[i]}`);
  }
  return parts.join(",");
}
export function decodeUidRanges(value: string) {
  const uids: number[] = [];
  for (const part of value.split(",")) {
    if (!part) continue;
    const [from, to] = part.split(":").map(Number);
    if (!Number.isInteger(from)) continue;
    const end = Number.isInteger(to) ? Math.min(to, from + 1_000_000) : from;
    for (let uid = from; uid <= end; uid++) uids.push(uid);
  }
  return uids;
}
/** SMTP servers that file sent mail in the mailbox themselves. */
const SERVERS_THAT_SAVE_SENT = new Set(["smtp.gmail.com", "smtp.office365.com", "smtp-mail.outlook.com", "smtp.mail.yahoo.com"]);
/** Usual folder names, lower case, for servers that do not mark special-use folders. */
const IMAP_FOLDER_NAMES: Record<"archive" | "trash" | "junk" | "inbox", string[]> = {
  archive: ["archive", "archives", "已归档", "归档", "アーカイブ"],
  trash: ["trash", "deleted items", "deleted messages", "deleted", "已删除", "ゴミ箱"],
  junk: ["junk", "spam", "junk e-mail", "junk email", "bulk mail", "垃圾邮件", "迷惑メール"],
  inbox: ["inbox"],
};
/** The From header: the account's name when one is set, else the bare address. */
export function fromHeader(address: string, name?: string | null) {
  const trimmed = name?.replace(/[\r\n]+/g, " ").trim();
  return trimmed ? { name: trimmed, address } : address;
}
class ImapAdapter implements MailAdapter {
  capabilities: MailCapabilities;
  private client?: ImapFlow;
  private connecting?: Promise<ImapFlow>;
  private abort = () => this.client?.close();
  /** A legacy forwarding connection only sends through SMTP; its capabilities say so. */
  constructor(
    private credentials: MailCredentials,
    private email: string,
    private signal?: AbortSignal,
    transport: "imap_smtp" | "legacy_smtp" = "imap_smtp",
  ) {
    this.capabilities = mailCapabilities(transport);
  }
  private async connected() {
    this.signal?.throwIfAborted();
    if (this.client?.usable) return this.client;
    if (!this.connecting) {
      this.client?.close();
      this.client = undefined;
      this.connecting = connectImap(this.credentials, this.signal).then(client => {
        this.client = client;
        this.signal?.addEventListener("abort", this.abort, { once: true });
        return client;
      }).finally(() => { this.connecting = undefined; });
    }
    return this.connecting;
  }
  async folders() {
    return (await (await this.connected()).list())
      .filter((f) => !f.flags?.has("\\Noselect"))
      .map((f) => ({
        id: f.path,
        name: f.name,
        path: imapFolderPath(f.path, f.delimiter, f.name),
        role:
          f.specialUse?.replace(/^\\/, "").toLowerCase() ??
          (f.path.toUpperCase() === "INBOX" ? "inbox" : "custom"),
      }));
  }
  async mailingListBatch(cursor: Record<string,unknown>): Promise<MailingListBatch> {
    const client=await this.connected();
    const folders=Array.isArray(cursor.folders) ? cursor.folders as MailFolder[] : (await this.folders()).filter(f=>!["sent","trash","junk","spam","drafts"].includes(f.role));
    const index=Number(cursor.folder ?? 0), folder=folders[index];
    if(!folder) return {items:[],cursor,complete:true};
    const lock=await client.getMailboxLock(folder.id,{readOnly:true});
    try {
      if(!client.mailbox) throw new Error("Mailbox unavailable.");
      const validity=String(client.mailbox.uidValidity);
      const after=cursor.folderId===folder.id && cursor.uidValidity===validity ? Number(cursor.after ?? 0) : 0;
      const all=(await client.search({uid:(after+1)+":*"},{uid:true})) || [];
      const next=all.filter(uid=>uid>after).sort((a,b)=>a-b).slice(0,25);
      const items:MailingListBatch["items"]=[];
      if(next.length) for await(const message of client.fetch(next,{uid:true,headers:["from","date","message-id","list-id","list-unsubscribe","list-unsubscribe-post","authentication-results","dkim-signature"],internalDate:true},{uid:true})) {
        if(!message.headers || !message.internalDate) continue;
        const raw=message.headers.toString("utf8").replace(/\r?\n[ \t]+/g," ");
        const headers=raw.split(/\r?\n/).flatMap(line=>{const colon=line.indexOf(":");return colon<0?[]:[{name:line.slice(0,colon),value:line.slice(colon+1).trim()}];});
        const value=(key:string)=>headers.find(h=>h.name.toLowerCase()===key)?.value;
        items.push({id:folder.id+":"+validity+":"+message.uid,sender:value("from") ?? "",receivedAt:new Date(message.internalDate).toISOString(),messageHeaderId:value("message-id"),metadata:mailingListHeaders(headers,"imap_smtp")});
      }
      const more=all.filter(uid=>uid>after).length>next.length;
      return {items,cursor:more?{folders,folder:index,folderId:folder.id,uidValidity:validity,after:next[next.length-1]}:{folders,folder:index+1},complete:!more && index+1>=folders.length};
    } finally {lock.release();}
  }
  async batch(
    folder: MailFolder,
    cursor: Record<string, unknown>,
    since: string,
  ): Promise<MailBatch> {
    const client = await this.connected();
    const lock = await client.getMailboxLock(folder.id, { readOnly: true });
    try {
      const mailbox = client.mailbox;
      if (!mailbox) throw new Error("Mailbox unavailable.");
      const validity = String(mailbox.uidValidity);
      const sameMailbox = cursor.uidValidity === validity;
      const all =
        (await client.search({ since: new Date(since) }, { uid: true })) || [];
      const previous = typeof cursor.knownRanges === "string"
        ? decodeUidRanges(cursor.knownRanges)
        : Array.isArray(cursor.knownUids) ? (cursor.knownUids as number[]) : [];
      // `after` is the highest UID already imported. Older cursors reset it to 0 once they had
      // caught up; their known UIDs say how far they got.
      let after = sameMailbox ? Number(cursor.after ?? 0) : 0;
      if (sameMailbox && !after && cursor.caughtUp !== false && previous.length)
        after = Math.max(...previous);
      const pending = all.filter((uid) => uid > after).sort((a, b) => a - b);
      const next = pending.slice(0, 20);
      const items: MailItem[] = [];
      const itemId = (uid: number, uidValidity = validity) =>
        Buffer.from(folder.id).toString("base64url") + ":" + uidValidity + ":" + uid;
      let totalBytes = 0,
        oversized = 0,
        lastUid = after;
      if (next.length)
        for await (const message of client.fetch(
          next,
          {
            source: { maxLength: 25 * 1024 * 1024 },
            flags: true,
            internalDate: true,
            uid: true,
          },
          { uid: true },
        )) {
          if (!message.source) throw new Error("Message source unavailable.");
          // One oversized message must not hold back everything after it.
          if (message.source.length >= 25 * 1024 * 1024) {
            oversized++;
            lastUid = Math.max(lastUid, message.uid);
            continue;
          }
          if (
            totalBytes + message.source.length > MAX_BATCH_BYTES &&
            totalBytes
          )
            break;
          totalBytes += message.source.length;
          lastUid = Math.max(lastUid, message.uid);
          items.push({
            id: itemId(message.uid),
            raw: message.source,
            flags: [...(message.flags ?? [])],
            read: message.flags ? message.flags.has("\\Seen") : undefined,
            receivedAt: message.internalDate
              ? new Date(message.internalDate).toISOString()
              : undefined,
          });
        }
      // Read and flag changes on mail already imported: flags only, never the message again.
      // With CONDSTORE only the messages changed since the last pass are asked for.
      const modseq = mailbox.highestModseq;
      const condstore = sameMailbox && modseq !== undefined && typeof cursor.highestModseq === "string" && cursor.highestModseq !== "0";
      // Without CONDSTORE every flag would be read again on every batch: read the newest mail's
      // flags (older mail rarely changes) and at most once a minute.
      const known = condstore
        ? all.filter((uid) => uid <= after)
        : all.filter((uid) => uid <= after).slice(-IMAP_FLAG_WINDOW);
      const flagsAt = typeof cursor.flagsAt === "number" ? cursor.flagsAt : 0;
      const flagsFresh = !condstore && sameMailbox && Date.now() - flagsAt < IMAP_FLAG_INTERVAL_MS;
      const unchanged = (condstore && String(modseq) === cursor.highestModseq) || flagsFresh;
      if (known.length && !unchanged) {
        const changedSince =
          sameMailbox && modseq !== undefined && typeof cursor.highestModseq === "string" && cursor.highestModseq !== "0"
            ? BigInt(cursor.highestModseq)
            : undefined;
        const knownSet = new Set(known);
        for await (const message of client.fetch(
          known,
          { flags: true, uid: true },
          { uid: true, ...(changedSince !== undefined ? { changedSince } : {}) },
        )) {
          if (!knownSet.has(message.uid)) continue;
          items.push({
            id: itemId(message.uid),
            flags: [...(message.flags ?? [])],
            read: message.flags ? message.flags.has("\\Seen") : undefined,
          });
        }
      }
      const reset = cursor.uidValidity && !sameMailbox;
      const present = new Set(all);
      for (const uid of previous.filter((uid) => reset || !present.has(uid)))
        items.push({
          id: itemId(uid, reset ? String(cursor.uidValidity) : validity),
          flags: [],
          removed: true,
        });
      const remaining = pending.filter((uid) => uid > lastUid).length;
      return {
        items,
        ...(oversized ? { oversized } : {}),
        more: remaining > 0,
        cursor: {
          uidValidity: validity,
          after: lastUid,
          caughtUp: remaining === 0,
          knownRanges: encodeUidRanges(all),
          highestModseq: String(modseq ?? 0),
          flagsAt: known.length && !unchanged ? Date.now() : flagsAt,
        },
      };
    } finally {
      lock.release();
    }
  }
  async search(query: string, limit: number): Promise<MailSearchItem[]> {
    const text = mailSearchText(query);
    if (!text) return [];
    const client = await this.connected();
    // Inbox first, then archive and sent, then the user's own folders; at most 20 folders.
    const order = (role: string) => role === "inbox" ? 0 : role === "archive" ? 1 : role === "sent" ? 2 : 3;
    const folders = (await this.folders())
      .filter((folder) => !SEARCH_SKIPPED_ROLES.has(folder.role))
      .sort((a, b) => order(a.role) - order(b.role))
      .slice(0, 20);
    const items: MailSearchItem[] = [];
    for (const folder of folders) {
      if (items.length >= limit) break;
      const lock = await client.getMailboxLock(folder.id, { readOnly: true });
      try {
        if (!client.mailbox) continue;
        const validity = String(client.mailbox.uidValidity);
        // imapflow sends non-English text with CHARSET UTF-8; a server without UTF-8 search refuses it.
        let found: number[] | false | undefined;
        try {
          found = await client.search({ text }, { uid: true });
        } catch (error) {
          if (/[^\x00-\x7f]/.test(text) && /BADCHARSET|charset/i.test(String((error as { responseText?: unknown })?.responseText ?? (error as Error)?.message ?? "")))
            throw new MailAccountError("This mail server can't search for text outside English letters. Try an English word, or search the mail already in Albarque.", 422);
          throw error;
        }
        const uids = (found || [])
          .sort((a, b) => b - a)
          .slice(0, limit - items.length);
        if (!uids.length) continue;
        for await (const message of client.fetch(
          uids,
          { source: { maxLength: 25 * 1024 * 1024 }, flags: true, internalDate: true, uid: true },
          { uid: true },
        )) {
          if (!message.source || message.source.length >= 25 * 1024 * 1024) continue;
          items.push({
            id: Buffer.from(folder.id).toString("base64url") + ":" + validity + ":" + message.uid,
            raw: message.source,
            flags: [...(message.flags ?? [])],
            read: message.flags ? message.flags.has("\\Seen") : undefined,
            receivedAt: message.internalDate ? new Date(message.internalDate).toISOString() : undefined,
            folderId: folder.id,
          });
        }
      } finally {
        lock.release();
      }
    }
    return newestFirst(items).slice(0, limit);
  }
  async send(m: MailSend) {
    const smtp = await smtpClient(this.credentials);
    const message = {
      from: fromHeader(this.email, m.fromName),
      to: m.to,
      cc: m.cc,
      bcc: m.bcc,
      subject: m.subject,
      ...(m.highPriority ? { priority: "high" as const } : {}),
      text: m.text,
      html: m.html,
      inReplyTo: m.inReplyTo,
      references: m.references,
      attachments: m.attachments.map((a) => ({ ...a, cid: a.contentId })),
      ...(m.icalEvent ? { icalEvent: m.icalEvent } : {}),
      messageId: `<${randomUUID()}@${this.email.split("@")[1] || "albarque.invalid"}>`,
      date: new Date(),
    };
    let id: string;
    try {
      const result = await smtp.sendMail(message);
      id = result.messageId;
    } finally {
      smtp.close();
    }
    // SMTP never files a copy in Sent; most IMAP hosts expect the client to. Best effort only:
    // the message has already gone, so a failure here must not read as a failed send.
    try {
      await this.saveToSent(message);
    } catch {
      console.warn("[mail-send] Sent copy was not saved to the mailbox.");
    }
    return { id, accepted: true };
  }
  /** Files a copy of a sent message in the Sent folder unless the server already did. */
  private async saveToSent(message: Parameters<ReturnType<typeof nodemailer.createTransport>["sendMail"]>[0] & { messageId: string }) {
    if (SERVERS_THAT_SAVE_SENT.has((this.credentials.smtpHost ?? "").toLowerCase())) return;
    const client = await this.connected();
    const sent = (await this.folders()).find((folder) => folder.role === "sent");
    if (!sent) return;
    // Some servers file SMTP mail themselves; give them a moment, then look before adding a second copy.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const lock = await client.getMailboxLock(sent.id);
    try {
      const found = await client.search({ header: { "message-id": message.messageId } }, { uid: true });
      if (found && found.length) return;
      const built = await nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "windows" }).sendMail(message);
      await client.append(sent.id, built.message as Buffer, ["\\Seen"], message.date as Date);
    } finally {
      lock.release();
    }
  }
  /** The folder for a role, by special-use flag first, then by its usual names. */
  private async folderFor(role: "archive" | "trash" | "junk" | "inbox") {
    const folders = await this.folders();
    const byRole = folders.find((f) => f.role === role || (role === "junk" && f.role === "spam"));
    if (byRole) return byRole;
    const names = IMAP_FOLDER_NAMES[role];
    return folders.find((f) => names.includes(f.name.toLowerCase()) || names.includes(f.id.toLowerCase().replace(/^inbox[./]/, "")));
  }
  private async moveMessage(client: ImapFlow, uid: string, destination: string) {
    if (client.capabilities.has("MOVE")) return client.messageMove(uid, destination, { uid: true });
    // Without MOVE: copy, then remove only this message from the source folder.
    if (!client.capabilities.has("UIDPLUS"))
      throw new MailAccountError("This mailbox does not support this action safely.", 409);
    const copied = await client.messageCopy(uid, destination, { uid: true });
    await client.messageDelete(uid, { uid: true });
    return copied;
  }
  /** The new id of a message moved with UIDPLUS, else undefined. */
  private landing(result: Awaited<ReturnType<ImapAdapter["moveMessage"]>>, uid: string, destination: MailFolder): MailLanding | undefined {
    const landed = result ? result.uidMap?.get(Number(uid)) : undefined;
    if (!result || !landed || result.uidValidity === undefined) return undefined;
    return { id: Buffer.from(destination.id).toString("base64url") + ":" + result.uidValidity + ":" + landed, folderId: destination.id };
  }
  private async mappedMessage<T>(client: ImapFlow, folder: MailFolder, id: string, removed: boolean | undefined, apply: (uid: string) => Promise<T>) {
    const [encoded, validity, uid, extra] = id.split(":");
    if (removed || extra !== undefined || encoded !== Buffer.from(folder.id).toString("base64url") ||
        !/^[1-9][0-9]*$/.test(uid ?? "") || Number(uid) > 0xffffffff) return;
    const lock = await client.getMailboxLock(folder.id);
    try {
      if (!client.mailbox || String(client.mailbox.uidValidity) !== validity) return;
      const found = await client.search({ uid }, { uid: true });
      if (found === false) throw new MailAccountError("Unable to verify the mailbox message.", 502);
      if (found?.includes(Number(uid))) return { result: await apply(uid) };
    } finally {
      lock.release();
    }
  }
  /** The header narrows the search; only a unique match to the original MIME can be acted on. */
  private async recoverMessage(client: ImapFlow, hint: MailActionHint, roles: Array<"trash" | "junk">) {
    if (!hint.messageIdHeader || !/^[a-f0-9]{64}$/.test(hint.imapSourceHash ?? "")) return;
    const unverifiable = () => new MailAccountError("The mailbox message could not be identified safely.", 409);
    let match: { folder: MailFolder; id: string } | undefined;
    let remaining = 20;
    const checked = new Set<string>();
    for (const role of roles) {
      const folder = await this.folderFor(role);
      if (!folder || checked.has(folder.id)) continue;
      checked.add(folder.id);
      const lock = await client.getMailboxLock(folder.id, { readOnly: true });
      try {
        if (!client.mailbox) throw unverifiable();
        const validity = String(client.mailbox.uidValidity);
        const found = await client.search({ header: { "message-id": hint.messageIdHeader } }, { uid: true });
        if (!found || found.length > remaining) throw unverifiable();
        if (!found.length) continue;
        remaining -= found.length;
        const pending = new Set(found);
        for await (const message of client.fetch(found, {
          uid: true, size: true, source: { maxLength: MAX_BATCH_BYTES },
        }, { uid: true })) {
          if (!pending.delete(message.uid) || message.size === undefined) throw unverifiable();
          // Import never hashes an oversized message. For smaller messages require a complete fetch.
          if (message.size >= MAX_BATCH_BYTES) continue;
          if (!message.source || message.source.length !== message.size) throw unverifiable();
          if (createHash("sha256").update(message.source).digest("hex") !== hint.imapSourceHash) continue;
          if (match) throw unverifiable();
          match = { folder, id: Buffer.from(folder.id).toString("base64url") + ":" + validity + ":" + message.uid };
        }
        if (pending.size) throw unverifiable();
      } finally {
        lock.release();
      }
    }
    return match;
  }
  private async deleteMessage(client: ImapFlow, folder: MailFolder, id: string, hint: MailActionHint) {
    const remove = async (uid: string) => {
      // ImapFlow otherwise uses plain EXPUNGE, which also deletes unrelated messages.
      if (!client.capabilities.has("UIDPLUS") && !client.enabled.has("IMAP4REV2") &&
          !(client.capabilities.has("IMAP4rev2") && !client.capabilities.has("IMAP4rev1")))
        throw new MailAccountError("This mailbox does not support this action safely.", 409);
      if (!(await client.messageDelete(uid, { uid: true })))
        throw new MailAccountError("Unable to delete the mailbox message.", 502);
    };
    if (await this.mappedMessage(client, folder, id, hint.removed, remove)) return;
    const match = await this.recoverMessage(client, hint, ["trash", "junk"]);
    if (match) await this.mappedMessage(client, match.folder, match.id, false, remove);
  }
  private async restoreMessage(client: ImapFlow, folder: MailFolder, id: string, hint: MailActionHint, inbox: MailFolder, action: "restore" | "not_spam") {
    const move = async (uid: string) => this.landing(await this.moveMessage(client, uid, inbox.id), uid, inbox);
    const mapped = await this.mappedMessage(client, folder, id, hint.removed, async uid => folder.id === inbox.id ? undefined : move(uid));
    if (mapped) return mapped.result;
    const match = await this.recoverMessage(client, hint, action === "not_spam" ? ["junk"] : ["trash", "junk"]);
    if (match && match.folder.id !== inbox.id) {
      const restored = await this.mappedMessage(client, match.folder, match.id, false, move);
      if (restored) return restored.result;
    }
    throw new MailAccountError("The message is no longer in Trash or Junk.", 404);
  }
  async action(folder: MailFolder, id: string, action: MailAction, hint: MailActionHint = {}) {
    const client = await this.connected();
    if (action === "delete") return this.deleteMessage(client, folder, id, hint);
    let destination: MailFolder | undefined;
    if (action === "archive" || action === "trash" || action === "spam" || action === "not_spam" || action === "restore") {
      const role = action === "archive" ? "archive" : action === "trash" ? "trash" : action === "spam" ? "junk" : "inbox";
      destination = await this.folderFor(role);
      if (!destination && role === "archive") {
        // Many hosts have no Archive folder until a client makes one.
        try { await client.mailboxCreate("Archive"); } catch { /* It may already exist under another case. */ }
        destination = await this.folderFor("archive");
      }
      if (!destination)
        throw new MailAccountError("This mailbox has no folder for this action.", 409);
      if (action === "restore" || action === "not_spam")
        return this.restoreMessage(client, folder, id, hint, destination, action);
      if (destination.id === folder.id) return;
    }
    const lock = await client.getMailboxLock(folder.id);
    try {
      const [, validity, uid] = id.split(":");
      if (!client.mailbox || String(client.mailbox.uidValidity) !== validity)
        throw new MailAccountError(
          "Mailbox changed. Synchronize before retrying.",
          409,
        );
      if (action === "read") await client.messageFlagsAdd(uid, ["\\Seen"], { uid: true });
      else if (action === "unread") await client.messageFlagsRemove(uid, ["\\Seen"], { uid: true });
      else if (action === "flag") await client.messageFlagsAdd(uid, ["\\Flagged"], { uid: true });
      else if (action === "unflag") await client.messageFlagsRemove(uid, ["\\Flagged"], { uid: true });
      else return this.landing(await this.moveMessage(client, uid, destination!.id), uid, destination!);
    } finally {
      lock.release();
    }
  }
  async deleteFolder(folder: MailFolder) {
    const client = await this.connected();
    // IMAP deletes a folder's mail with it, for good, so only an empty folder without subfolders goes.
    const status = await client.status(folder.id, { messages: true });
    const children = (await client.list()).some(other => other.parentPath === folder.id);
    if (!status || (status.messages ?? 0) > 0 || children)
      throw new MailAccountError("Move the mail and subfolders out of this folder first. On this mailbox, deleting a folder deletes its mail for good.", 409);
    await client.mailboxDelete(folder.id);
  }
  async moveToFolder(source: MailFolder, id: string, destination: MailFolder) {
    if (destination.id === source.id) return;
    const client = await this.connected();
    const lock = await client.getMailboxLock(source.id);
    try {
      const [, validity, uid] = id.split(":");
      if (!client.mailbox || String(client.mailbox.uidValidity) !== validity)
        throw new MailAccountError("Mailbox changed. Synchronize before retrying.", 409);
      // With UIDPLUS the server says where the message landed, so the copy is known before the next sync.
      return this.landing(await this.moveMessage(client, uid, destination.id), uid, destination)?.id;
    } finally {
      lock.release();
    }
  }
  async batchReadState(ids: string[], action: "read" | "unread") {
    const client = await this.connected();
    const byFolder = new Map<string, { validity: string; uids: string[] }>();
    for (const id of ids) {
      const [encoded, validity, uid] = id.split(":");
      const folder = Buffer.from(encoded, "base64url").toString();
      const entry = byFolder.get(folder) ?? { validity, uids: [] };
      if (entry.validity !== validity) throw new MailAccountError("Mailbox changed. Synchronize before retrying.", 409);
      entry.uids.push(uid);
      byFolder.set(folder, entry);
    }
    for (const [folder, entry] of byFolder) {
      const lock = await client.getMailboxLock(folder);
      try {
        if (!client.mailbox || String(client.mailbox.uidValidity) !== entry.validity)
          throw new MailAccountError("Mailbox changed. Synchronize before retrying.", 409);
        const range = entry.uids.join(",");
        if (action === "read") await client.messageFlagsAdd(range, ["\\Seen"], { uid: true });
        else await client.messageFlagsRemove(range, ["\\Seen"], { uid: true });
      } finally {
        lock.release();
      }
    }
  }
  async close() {
    const client = this.client ?? await this.connecting?.catch(() => undefined);
    try {
      if (client && !this.signal?.aborted) await client.logout();
    } catch {} finally {
      this.client = undefined;
      this.signal?.removeEventListener("abort", this.abort);
      client?.close();
    }
  }
}
function newestFirst<T extends { receivedAt?: string }>(items: T[]) {
  return [...items].sort((a, b) => (Date.parse(b.receivedAt ?? "") || 0) - (Date.parse(a.receivedAt ?? "") || 0));
}
function graphActionPatch(action: MailAction) {
  if (action === "read" || action === "unread") return { isRead: action === "read" };
  if (action === "flag" || action === "unflag") return { flag: { flagStatus: action === "flag" ? "flagged" : "notFlagged" } };
  return undefined;
}
/** Graph accepts these well-known folder names as move destinations. */
function graphMoveDestination(action: MailAction) {
  switch (action) {
    case "trash": return "deleteditems";
    case "archive": return "archive";
    case "spam": return "junkemail";
    case "not_spam":
    case "restore": return "inbox";
    default: throw new MailAccountError("This mailbox does not support this action.", 409);
  }
}
export class GraphAdapter implements MailAdapter {
  capabilities: MailCapabilities;
  constructor(
    private token: string,
    private email: string,
    private readOnly = false,
  ) {
    this.capabilities = mailCapabilities("graph", { readOnly });
  }
  async folders() {
    const result: MailFolder[] = [];
    const queue: Array<{ url: string; parent: string }> = [
      { url: "https://graph.microsoft.com/v1.0/me/mailFolders?includeHiddenFolders=false&$top=100", parent: "" },
    ];
    const roles: Record<string, string> = {};
    for (const role of [
      "inbox",
      "sentitems",
      "archive",
      "deleteditems",
      "junkemail",
      "drafts",
    ]) {
      let data: { id?: string };
      try {
        data = await (
          await api(
            this.token,
            `https://graph.microsoft.com/v1.0/me/mailFolders/${role}?$select=id`,
          )
        ).json();
      } catch (error) {
        // A mailbox can lack a well-known folder (often Archive) until it is first used.
        if (error instanceof MailAccountError && error.status === 404) continue;
        throw error;
      }
      if (!data.id) continue;
      roles[data.id] =
        (
          {
            sentitems: "sent",
            deleteditems: "trash",
            junkemail: "junk",
          } as Record<string, string>
        )[role] ?? role;
    }
    while (queue.length) {
      if (result.length > 2000)
        throw new MailAccountError("Mailbox has too many folders.", 413);
      const { url, parent } = queue.shift()!;
      const data = await (
        await api(this.token, graphURL(url))
      ).json();
      for (const f of data.value ?? []) {
        const path = parent ? `${parent}/${f.displayName}` : f.displayName;
        result.push({
          id: f.id,
          name: f.displayName,
          path,
          role: roles[f.id] ?? "custom",
        });
        if (f.childFolderCount)
          queue.push({
            url: `https://graph.microsoft.com/v1.0/me/mailFolders/${encodeURIComponent(f.id)}/childFolders?$top=100`,
            parent: path,
          });
      }
      if (data["@odata.nextLink"]) queue.push({ url: data["@odata.nextLink"], parent });
    }
    return result;
  }
  async mailingListBatch(cursor: Record<string,unknown>): Promise<MailingListBatch> {
    const folders=Array.isArray(cursor.folders) ? cursor.folders as MailFolder[] : (await this.folders()).filter(f=>!["sent","trash","junk","spam","drafts"].includes(f.role));
    const index=Number(cursor.folder ?? 0),folder=folders[index];
    if(!folder) return {items:[],cursor,complete:true};
    const initial="https://graph.microsoft.com/v1.0/me/mailFolders/"+encodeURIComponent(folder.id)+"/messages?$top=25&$select=id,from,receivedDateTime,internetMessageId,internetMessageHeaders,isDraft";
    const url=cursor.folderId===folder.id && typeof cursor.url==="string" ? graphURL(cursor.url) : initial;
    const data=await(await api(this.token,url)).json();
    const items:MailingListBatch["items"]=(data.value ?? []).filter((m:{isDraft?:boolean;receivedDateTime?:string})=>!m.isDraft && m.receivedDateTime).map((m:{id:string;from?:{emailAddress?:{address?:string;name?:string}};receivedDateTime:string;internetMessageId?:string;internetMessageHeaders?:Array<{name:string;value:string}>})=>{
      const from=m.from?.emailAddress;
      return {id:m.id,sender:from?.name ? from.name+" <"+from.address+">" : from?.address ?? "",receivedAt:m.receivedDateTime,messageHeaderId:m.internetMessageId,metadata:mailingListHeaders(m.internetMessageHeaders ?? [],"graph")};
    });
    const next=data["@odata.nextLink"];
    return {items,cursor:next?{folders,folder:index,folderId:folder.id,url:graphURL(next)}:{folders,folder:index+1},complete:!next && index+1>=folders.length};
  }
  async batch(
    folder: MailFolder,
    cursor: Record<string, unknown>,
    since: string,
    known?: KnownMailIds,
  ): Promise<MailBatch> {
    // Only the import window: without the filter a first sync pages through the whole folder.
    const sinceFilter = encodeURIComponent(`receivedDateTime ge ${new Date(since).toISOString()}`);
    const initial = `https://graph.microsoft.com/v1.0/me/mailFolders/${encodeURIComponent(folder.id)}/messages/delta?$select=id,receivedDateTime,isRead,internetMessageId&$filter=${sinceFilter}&$top=20`;
    let messages: Array<{
      id: string;
      receivedDateTime?: string;
      isRead?: boolean;
      "@removed"?: unknown;
    }>;
    let resume: Record<string, unknown>;
    if (Array.isArray(cursor.pendingMessages)) {
      messages = cursor.pendingMessages as typeof messages;
      resume = cursor.resume as Record<string, unknown>;
    } else {
      let response: Response;
      try {
        response = await api(
          this.token,
          graphURL(typeof cursor.url === "string" ? cursor.url : initial),
        );
      } catch (error) {
        if (
          error instanceof MailAccountError &&
          (error.status === 404 || error.status === 410)
        )
          response = await api(this.token, initial);
        else throw error;
      }
      const data = await response.json();
      messages = data.value ?? [];
      const url = data["@odata.nextLink"] ?? data["@odata.deltaLink"];
      if (typeof url !== "string")
        throw new MailAccountError(
          "Provider returned no synchronization checkpoint.",
          503,
        );
      resume = { url: graphURL(url) };
    }
    const items: MailItem[] = [];
    let processed = 0,
      oversized = 0,
      totalBytes = 0;
    const stored = known ? await known(messages.filter((message) => !message["@removed"]).map((message) => message.id)) : new Set<string>();
    for (const message of messages) {
      if (!message["@removed"] && stored.has(message.id)) {
        // A change to mail already imported (read state, a move back): the delta row says enough.
        processed++;
        items.push({
          id: message.id,
          flags: message.isRead ? ["\\Seen"] : [],
          read: typeof message.isRead === "boolean" ? message.isRead : undefined,
          receivedAt: message.receivedDateTime,
        });
        continue;
      }
      if (message["@removed"]) {
        items.push({ id: message.id, flags: [], removed: true });
        processed++;
        continue;
      }
      if (
        !message.receivedDateTime ||
        Date.parse(message.receivedDateTime) < Date.parse(since)
      ) {
        processed++;
        continue;
      }
      const response = await api(
        this.token,
        `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(message.id)}/$value`,
      );
      let raw: Buffer;
      try {
        raw = await readMailBytes(response);
      } catch (error) {
        if (!(error instanceof MailAccountError) || error.status !== 413) throw error;
        oversized++;
        processed++;
        continue;
      }
      if (totalBytes + raw.length > MAX_BATCH_BYTES && totalBytes) break;
      totalBytes += raw.length;
      processed++;
      items.push({
        id: message.id,
        raw,
        flags: message.isRead ? ["\\Seen"] : [],
        read: typeof message.isRead === "boolean" ? message.isRead : undefined,
        receivedAt: message.receivedDateTime,
      });
    }
    return {
      items,
      ...(oversized ? { oversized } : {}),
      more: processed < messages.length || typeof resume.url === "string" && !resume.url.includes("deltatoken="),
      cursor:
        processed < messages.length
          ? { pendingMessages: messages.slice(processed), resume }
          : resume,
    };
  }

  async send(m: MailSend, onPrepared?: (id: string) => Promise<void>) {
    if (this.readOnly) throw new MailAccountReadOnlyError();
    // Graph takes at most 4 MB per request and the MIME draft is sent base64-encoded, so files that
    // don't fit are added to the draft afterwards, the large ones through an upload session.
    const { inline: mimeAttachments, deferred } = splitGraphAttachments(m.attachments);
    const transport = nodemailer.createTransport({
      streamTransport: true,
      buffer: true,
      newline: "windows",
    });
    const mime = await transport.sendMail({
      from: fromHeader(this.email, m.fromName),
      to: m.to,
      cc: m.cc,
      bcc: m.bcc,
      subject: m.subject,
      ...(m.highPriority ? { priority: "high" as const } : {}),
      text: m.text,
      html: m.html,
      inReplyTo: m.inReplyTo,
      references: m.references,
      attachments: mimeAttachments.map((a) => ({ ...a, cid: a.contentId })),
        ...(m.icalEvent ? { icalEvent: m.icalEvent } : {}),
    });
    // Creating the draft never sends anything, so any failure up to the send request is a clean failure.
    let draftId: string;
    try {
      const draft = await (
        await api(this.token, "https://graph.microsoft.com/v1.0/me/messages", {
          method: "POST",
          headers: { "content-type": "text/plain" },
          body: (mime.message as Buffer).toString("base64"),
        })
      ).json();
      if (typeof draft?.id !== "string" || !draft.id) throw new Error("Provider draft identity missing.");
      draftId = draft.id;
    } catch (error) {
      throw new MailSendNotSent(error instanceof MailAccountError ? error.providerStatus : undefined);
    }
    try {
      for (const attachment of deferred) await this.attachToDraft(draftId, attachment);
    } catch (error) {
      await this.discardDraft(draftId);
      throw new MailSendNotSent(error instanceof MailAccountError ? error.providerStatus : undefined);
    }
    try {
      await onPrepared?.(draftId);
    } catch {
      await this.discardDraft(draftId);
      throw new MailSendNotSent();
    }
    try {
      // Graph answers 202 Accepted once Exchange has taken the message for delivery.
      await api(
        this.token,
        `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(draftId)}/send`,
        { method: "POST" },
      );
    } catch (error) {
      if (!isProviderRejection(error)) throw error;
      await this.discardDraft(draftId);
      throw new MailSendNotSent((error as MailAccountError).providerStatus);
    }
    return { id: draftId, accepted: true };
  }
  /** Adds one file to a draft: in one request when small, else in chunks through an upload session. */
  private async attachToDraft(draftId: string, a: MailSend["attachments"][number]) {
    const base = `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(draftId)}/attachments`;
    const isInline = Boolean(a.contentId);
    if (a.content.length <= GRAPH_SIMPLE_ATTACHMENT_BYTES) {
      await api(this.token, base, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          "@odata.type": "#microsoft.graph.fileAttachment",
          name: a.filename,
          contentType: a.contentType ?? "application/octet-stream",
          contentBytes: a.content.toString("base64"),
          isInline,
          ...(a.contentId ? { contentId: a.contentId } : {}),
        }),
      });
      return;
    }
    const session = await (await api(this.token, base + "/createUploadSession", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ AttachmentItem: {
        attachmentType: "file", name: a.filename, size: a.content.length, isInline,
        ...(a.contentId ? { contentId: a.contentId } : {}),
      } }),
    })).json() as { uploadUrl?: unknown };
    const uploadUrl = typeof session.uploadUrl === "string" ? new URL(session.uploadUrl) : undefined;
    if (!uploadUrl || uploadUrl.protocol !== "https:" || !/(^|\.)(office\.com|office365\.com|outlook\.com|microsoft\.com)$/.test(uploadUrl.hostname))
      throw new MailAccountError("Provider returned no upload address.", 503);
    for (let start = 0; start < a.content.length; start += GRAPH_UPLOAD_CHUNK_BYTES) {
      const chunk = a.content.subarray(start, Math.min(start + GRAPH_UPLOAD_CHUNK_BYTES, a.content.length));
      // The upload address carries its own authorization; Microsoft refuses a bearer token on it.
      const response = await fetch(uploadUrl, {
        method: "PUT",
        headers: {
          "content-type": "application/octet-stream",
          "content-length": String(chunk.length),
          "content-range": `bytes ${start}-${start + chunk.length - 1}/${a.content.length}`,
        },
        body: new Uint8Array(chunk),
        signal: AbortSignal.timeout(60000),
        redirect: "error",
      });
      if (!response.ok) throw new MailAccountError("Email provider request failed.", 503, undefined, undefined, response.status);
      await response.body?.cancel();
    }
  }
  /** Best effort: a refused send leaves no stray copy in Drafts. */
  private async discardDraft(id: string) {
    try {
      await api(this.token, `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(id)}`, { method: "DELETE" });
    } catch {
      // The draft stays in the mailbox's Drafts folder; nothing was sent.
    }
  }
  async action(_folder: MailFolder, id: string, action: MailAction) {
    const url = `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(id)}`;
    if (action === "delete") {
      try {
        await api(this.token, url + "/permanentDelete", { method: "POST" });
      } catch (error) {
        // Already gone from the mailbox.
        if (!(error instanceof MailAccountError && error.status === 404)) throw error;
      }
      return;
    }
    const patch = graphActionPatch(action);
    if (patch)
      await api(this.token, url, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(patch),
      });
    else
      await api(this.token, url + "/move", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ destinationId: graphMoveDestination(action) }),
      });
  }
  async deleteFolder(folder: MailFolder) {
    if (this.readOnly) throw new MailAccountError("This account is read only. Reconnect it to change folders.", 409);
    // Outlook keeps a deleted folder, with its mail and subfolders, in Deleted Items.
    await api(this.token, `https://graph.microsoft.com/v1.0/me/mailFolders/${encodeURIComponent(folder.id)}`, { method: "DELETE" });
  }
  async moveToFolder(_source: MailFolder, id: string, destination: MailFolder) {
    // Outlook gives a moved message a new id and returns it.
    const moved = await (await api(this.token, `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(id)}/move`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ destinationId: destination.id }),
    })).json().catch(() => ({})) as { id?: unknown };
    return typeof moved.id === "string" && moved.id ? moved.id : undefined;
  }
  async batchReadState(ids: string[], action: "read" | "unread") {
    for (let offset = 0; offset < ids.length; offset += GRAPH_BATCH_LIMIT) {
      const chunk = ids.slice(offset, offset + GRAPH_BATCH_LIMIT);
      const data = await (
        await api(this.token, "https://graph.microsoft.com/v1.0/$batch", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            requests: chunk.map((id, index) => ({
              id: String(index + 1),
              method: "PATCH",
              url: `/me/messages/${encodeURIComponent(id)}`,
              headers: { "content-type": "application/json", Prefer: 'IdType="ImmutableId"' },
              body: { isRead: action === "read" },
            })),
          }),
        })
      ).json();
      const responses: Array<{ status?: number; headers?: Record<string, string> }> = Array.isArray(data?.responses) ? data.responses : [];
      const failed = responses.find((response) => typeof response.status !== "number" || response.status >= 400);
      if (responses.length !== chunk.length || failed) {
        const status = failed?.status ?? 503;
        throw new MailAccountError(
          "Email provider request failed.",
          status === 401 ? 401 : status === 404 ? 404 : 503,
          Math.max(60000, Math.min(86400000, (Number(failed?.headers?.["Retry-After"] ?? failed?.headers?.["retry-after"]) || 120) * 1000)),
          undefined,
          status,
        );
      }
    }
  }
  async search(query: string, limit: number): Promise<MailSearchItem[]> {
    const text = mailSearchText(query);
    if (!text) return [];
    // Graph ranks $search results by date, newest first, and allows no $filter or $orderby with it.
    const data = await (
      await api(
        this.token,
        "https://graph.microsoft.com/v1.0/me/messages?$search=" +
          encodeURIComponent(`"${text}"`) +
          `&$top=${Math.max(1, Math.min(limit, 25))}&$select=id,receivedDateTime,isRead,isDraft,parentFolderId`,
      )
    ).json();
    const items: MailSearchItem[] = [];
    for (const message of (data.value ?? []) as Array<{ id?: string; receivedDateTime?: string; isRead?: boolean; isDraft?: boolean; parentFolderId?: string }>) {
      if (items.length >= limit) break;
      if (!message.id || !message.parentFolderId || message.isDraft) continue;
      let raw: Buffer;
      try {
        raw = await readMailBytes(
          await api(this.token, `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(message.id)}/$value`),
        );
      } catch (error) {
        if (error instanceof MailAccountError && (error.status === 413 || error.status === 404)) continue;
        throw error;
      }
      items.push({
        id: message.id,
        raw,
        flags: message.isRead ? ["\\Seen"] : [],
        read: typeof message.isRead === "boolean" ? message.isRead : undefined,
        receivedAt: message.receivedDateTime,
        folderId: message.parentFolderId,
      });
    }
    return newestFirst(items);
  }
  async confirmSent(id: string) {
    try {
      const message = await (
        await api(
          this.token,
          `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(id)}?$select=isDraft,sentDateTime`,
        )
      ).json();
      return message.isDraft === false && Boolean(message.sentDateTime);
    } catch (error) {
      if (error instanceof MailAccountError && error.status === 404)
        return false;
      throw error;
    }
  }
  async close() {}
}
/** The label changes that carry each mailbox action to Gmail. */
const GMAIL_ACTION_LABELS: Record<MailAction, { addLabelIds: string[]; removeLabelIds: string[] }> = {
  read: { addLabelIds: [], removeLabelIds: ["UNREAD"] },
  unread: { addLabelIds: ["UNREAD"], removeLabelIds: [] },
  archive: { addLabelIds: [], removeLabelIds: ["INBOX"] },
  trash: { addLabelIds: ["TRASH"], removeLabelIds: [] },
  flag: { addLabelIds: ["STARRED"], removeLabelIds: [] },
  unflag: { addLabelIds: [], removeLabelIds: ["STARRED"] },
  spam: { addLabelIds: ["SPAM"], removeLabelIds: ["INBOX"] },
  not_spam: { addLabelIds: ["INBOX"], removeLabelIds: ["SPAM"] },
  restore: { addLabelIds: ["INBOX"], removeLabelIds: ["TRASH", "SPAM"] },
  // Deleting for good needs Gmail's full mail access, which Albarque doesn't ask for. Gmail
  // empties its Trash after 30 days.
  delete: { addLabelIds: ["TRASH"], removeLabelIds: ["INBOX", "SPAM"] },
};
class GmailAdapter implements MailAdapter {
  capabilities = mailCapabilities("gmail_api");
  constructor(
    private token: string,
    private email: string,
  ) {}
  async folders() {
    // All mail is read through one "all" folder; the user's own labels are listed for browsing only.
    const data = await (await api(this.token, "https://gmail.googleapis.com/gmail/v1/users/me/labels")).json();
    const labels = ((data.labels ?? []) as Array<{ id?: string; name?: string; type?: string }>)
      .filter((label) => label.type === "user" && label.id && label.name)
      .map((label) => ({ id: label.id!, name: label.name!.split("/").at(-1) || label.name!, path: label.name!, role: "label" }));
    return [{ id: "all", name: "Mail", role: "all" }, ...labels];
  }
  async mailingListBatch(cursor: Record<string,unknown>): Promise<MailingListBatch> {
    const base="https://gmail.googleapis.com/gmail/v1/users/me";
    const before=Number(cursor.before ?? Math.floor(Date.now()/1000)+1);
    const query=new URLSearchParams({q:"-in:spam -in:trash -in:sent -in:drafts before:"+before,maxResults:"20",...(typeof cursor.page==="string"?{pageToken:cursor.page}:{})});
    const data=await(await api(this.token,base+"/messages?"+query)).json();
    const items:MailingListBatch["items"]=[];
    for(const item of data.messages ?? []) {
      let message;
      try {message=await(await api(this.token,base+"/messages/"+encodeURIComponent(item.id)+"?format=metadata")).json();}
      catch(error) {if(error instanceof MailAccountError && error.status===404) continue;throw error;}
      if((message.labelIds ?? []).some((label:string)=>["SENT","SPAM","TRASH","DRAFT"].includes(label))) continue;
      const headers:Array<{name:string;value:string}>=message.payload?.headers ?? [];
      const value=(key:string)=>headers.find(h=>h.name.toLowerCase()===key)?.value;
      items.push({id:item.id,sender:value("from") ?? "",receivedAt:new Date(Number(message.internalDate)).toISOString(),messageHeaderId:value("message-id"),metadata:mailingListHeaders(headers,"gmail_api")});
    }
    return {items,cursor:{before,...(data.nextPageToken?{page:data.nextPageToken}:{})},complete:!data.nextPageToken};
  }
  async batch(
    _folder: MailFolder,
    cursor: Record<string, unknown>,
    since: string,
    known?: KnownMailIds,
  ): Promise<MailBatch> {
    const base = "https://gmail.googleapis.com/gmail/v1/users/me";
    let ids: string[] = [],
      resume: Record<string, unknown> = {};
    if (Array.isArray(cursor.pendingIds)) {
      ids = cursor.pendingIds as string[];
      resume = cursor.resume as Record<string, unknown>;
    } else if (typeof cursor.historyId === "string") {
      const query = new URLSearchParams({
        startHistoryId: cursor.historyId,
        maxResults: "20",
        ...(cursor.historyPage
          ? { pageToken: String(cursor.historyPage) }
          : {}),
      });
      let data;
      try {
        data = await (await api(this.token, base + "/history?" + query)).json();
      } catch (error) {
        if (error instanceof MailAccountError && error.status === 404)
          return this.batch(_folder, {}, since);
        throw error;
      }
      ids = Array.from(
        new Set<string>(
          (data.history ?? []).flatMap(
            (entry: { messages?: Array<{ id: string }> }) =>
              (entry.messages ?? []).map((message) => message.id),
          ),
        ),
      );
      resume = data.nextPageToken
        ? { historyId: cursor.historyId, historyPage: data.nextPageToken }
        : { historyId: data.historyId ?? cursor.historyId };
    } else {
      const historyStart =
        cursor.historyStart ??
        (await (await api(this.token, base + "/profile")).json()).historyId;
      const query = new URLSearchParams({
        q: `after:${Math.floor(Date.parse(since) / 1000)} -in:trash -in:spam -in:drafts`,
        maxResults: "20",
        ...(cursor.page ? { pageToken: String(cursor.page) } : {}),
      });
      const data = await (
        await api(this.token, base + "/messages?" + query)
      ).json();
      ids = (data.messages ?? []).map((message: { id: string }) => message.id);
      resume = data.nextPageToken
        ? { page: data.nextPageToken, historyStart }
        : { historyId: historyStart };
    }
    const items: MailItem[] = [];
    let processed = 0,
      oversized = 0,
      totalBytes = 0;
    const stored = known ? await known(ids.slice(0, 20)) : new Set<string>();
    for (const id of ids.slice(0, 20)) {
      let msg;
      try {
        // Mail already imported only needs its labels; the message itself is not downloaded again.
        msg = await (
          await api(
            this.token,
            base + `/messages/${encodeURIComponent(id)}?format=${stored.has(id) ? "minimal" : "raw"}`,
          )
        ).json();
      } catch (error) {
        if (error instanceof MailAccountError && error.status === 404) {
          items.push({ id, flags: [], removed: true });
          processed++;
          continue;
        }
        throw error;
      }
      const labels: string[] = msg.labelIds ?? [];
      // Mail moved to Trash or Spam in Gmail leaves the mailbox here too. Drafts are never imported.
      if (labels.includes("SPAM") || labels.includes("TRASH")) {
        items.push({ id, flags: labels, removed: true });
        processed++;
        continue;
      }
      if (labels.includes("DRAFT")) {
        processed++;
        continue;
      }
      if (stored.has(id)) {
        items.push({ id, flags: labels, read: gmailLabelsRead(labels), threadId: msg.threadId });
        processed++;
        continue;
      }
      if (Number(msg.internalDate) < Date.parse(since)) {
        processed++;
        continue;
      }
      if (typeof msg.raw !== "string")
        throw new MailAccountError("Message body unavailable.", 502);
      const raw =
        msg.raw.length > Math.ceil((MAX_BATCH_BYTES * 4) / 3) + 8
          ? undefined
          : Buffer.from(msg.raw, "base64url");
      if (!raw || raw.length > MAX_BATCH_BYTES) {
        oversized++;
        processed++;
        continue;
      }
      if (totalBytes + raw.length > MAX_BATCH_BYTES && items.length) break;
      totalBytes += raw.length;
      processed++;
      items.push({
        id,
        raw,
        flags: msg.labelIds ?? [],
        read: gmailLabelsRead(msg.labelIds),
        threadId: msg.threadId,
        receivedAt: new Date(Number(msg.internalDate)).toISOString(),
      });
    }
    return {
      items,
      ...(oversized ? { oversized } : {}),
      more: ids.length > processed || "page" in resume || "historyPage" in resume,
      cursor:
        ids.length > processed
          ? { pendingIds: ids.slice(processed), resume }
          : resume,
    };
  }
  async send(m: MailSend) {
    return {
      id: await sendGmailApiMessage({
        ...(({ fromName: _name, ...rest }) => rest)(m),
        accessToken: this.token,
        from: fromHeader(this.email, m.fromName),
      }),
      accepted: true,
    };
  }
  async search(query: string, limit: number): Promise<MailSearchItem[]> {
    const text = mailSearchText(query);
    if (!text) return [];
    const base = "https://gmail.googleapis.com/gmail/v1/users/me";
    const list = await (
      await api(
        this.token,
        base + "/messages?" + new URLSearchParams({
          q: `${text} -in:trash -in:spam -in:drafts`,
          maxResults: String(Math.max(1, Math.min(limit, 25))),
        }),
      )
    ).json();
    const items: MailSearchItem[] = [];
    for (const { id } of (list.messages ?? []) as Array<{ id: string }>) {
      if (items.length >= limit) break;
      let msg;
      try {
        msg = await (await api(this.token, base + `/messages/${encodeURIComponent(id)}?format=raw`)).json();
      } catch (error) {
        if (error instanceof MailAccountError && error.status === 404) continue;
        throw error;
      }
      const labels: string[] = msg.labelIds ?? [];
      if (labels.some((label) => ["DRAFT", "SPAM", "TRASH"].includes(label)) || typeof msg.raw !== "string") continue;
      if (msg.raw.length > Math.ceil((MAX_BATCH_BYTES * 4) / 3) + 8) continue;
      const raw = Buffer.from(msg.raw, "base64url");
      if (raw.length > MAX_BATCH_BYTES) continue;
      items.push({
        id,
        raw,
        flags: labels,
        read: gmailLabelsRead(labels),
        threadId: msg.threadId,
        receivedAt: Number.isFinite(Number(msg.internalDate)) ? new Date(Number(msg.internalDate)).toISOString() : undefined,
        folderId: "all",
      });
    }
    return newestFirst(items);
  }
  async batchReadState(ids: string[], action: "read" | "unread") {
    await api(this.token, "https://gmail.googleapis.com/gmail/v1/users/me/messages/batchModify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ids,
        addLabelIds: action === "unread" ? ["UNREAD"] : [],
        removeLabelIds: action === "read" ? ["UNREAD"] : [],
      }),
    });
  }

  async deleteFolder(folder: MailFolder) {
    // Gmail removes the label from its mail; the mail itself stays in All Mail.
    await api(this.token, `https://gmail.googleapis.com/gmail/v1/users/me/labels/${encodeURIComponent(folder.id)}`, { method: "DELETE" });
  }
  async moveToFolder(_source: MailFolder, id: string, destination: MailFolder) {
    await api(this.token, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}/modify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ addLabelIds: [destination.id], removeLabelIds: ["INBOX"] }),
    });
    return id;
  }
  async action(_folder: MailFolder, id: string, action: MailAction) {
    const { addLabelIds, removeLabelIds } = GMAIL_ACTION_LABELS[action];
    await api(
      this.token,
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}/modify`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ removeLabelIds, addLabelIds }),
      },
    );
  }
  async close() {}
}
