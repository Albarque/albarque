import { ImapFlow } from "imapflow";
import { MailAccountError, type MailCredentials } from "./mail-accounts";
import { resolveMailEndpoints } from "./mail-network";
const MiB = 1024 * 1024;
// SEARCH can return many UIDs on one line. A FETCH response needs room for
// the requested source literal plus flags and framing.
// Keep the literal cap at least as large as the adapter's 25 MiB partial FETCH.
const mailboxResponseLimits = {
  maxLineLength: 4 * MiB,
  maxLiteralSize: 25 * MiB,
  maxResponseSize: 26 * MiB,
};
const verificationResponseLimits = {
  maxLineLength: 256 * 1024,
  maxLiteralSize: 256 * 1024,
  maxResponseSize: 512 * 1024,
};
const CONNECT_BUDGET_MS = 15_000;
// Leave time for cleanup inside the 90-second lease, while allowing both
// connection attempts and the normal 40-second folder work budget.
const IMAP_SYNC_DEADLINE_MS = 75_000;
export function imapSyncSignal(transport: string): AbortSignal | undefined {
  return transport === "imap_smtp" ? AbortSignal.timeout(IMAP_SYNC_DEADLINE_MS) : undefined;
}
const transientCodes = new Set([
  "CONNECT_TIMEOUT", "GREETING_TIMEOUT", "ETIMEOUT", "ETIMEDOUT",
  "ECONNRESET", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "EPIPE",
  "ClosedAfterConnectTLS", "ClosedAfterConnectText", "NoConnection",
]);
/** A fresh client per checked address; at most 30 seconds of connection attempts.
 * Authentication and certificate failures fail immediately. Only establishing the
 * connection is retried: callers must never replay a send or another mail action.
 */
export async function connectImap(
  credentials: MailCredentials,
  options?: AbortSignal | { signal?: AbortSignal; verifyOnly?: boolean },
): Promise<ImapFlow> {
  const signal = options && "aborted" in options ? options : options?.signal;
  const verifyOnly = options && !("aborted" in options) ? Boolean(options.verifyOnly) : false;
  if (!signal) return connect(credentials, undefined, undefined, verifyOnly);
  signal.throwIfAborted();
  let active: ImapFlow | undefined;
  const { promise: aborted, reject } = Promise.withResolvers<never>();
  const onAbort = () => {
    active?.close();
    reject(signal.reason);
  };
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([connect(credentials, signal, client => { active = client; }, verifyOnly), aborted]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}
async function connect(
  credentials: MailCredentials,
  signal?: AbortSignal,
  track?: (client: ImapFlow) => void,
  verifyOnly = false,
): Promise<ImapFlow> {
  const endpoints = await resolveMailEndpoints(credentials.imapHost!, credentials.imapPort!, "imap");
  let lastFailure: unknown;
  for (const endpoint of endpoints.slice(0, 2)) {
    signal?.throwIfAborted(); // DNS can finish after the deadline; never open a late socket.
    const client = new ImapFlow({
      host: endpoint.host,
      port: endpoint.port,
      secure: endpoint.port === 993,
      doSTARTTLS: endpoint.port === 143,
      tls: { servername: endpoint.servername, rejectUnauthorized: true },
      auth: { user: credentials.username!, pass: credentials.password! },
      logger: false,
      clientInfo: { name: "Albarque", version: "1.0", vendor: "Albarque" },
      connectionTimeout: CONNECT_BUDGET_MS,
      greetingTimeout: CONNECT_BUDGET_MS,
      socketTimeout: 20_000,
      disableAutoIdle: true,
      // Apply to parser input, including decompressed bytes, before FETCH consumers run.
      ...(verifyOnly
        ? { ...verificationResponseLimits, verifyOnly: true, disableCompression: true }
        : mailboxResponseLimits),
    });
    track?.(client);
    let emittedFailure: unknown;
    let handledSocketError = false;
    // ImapFlow errors can be emitted after connect() resolves. A listener keeps
    // a dropped socket from becoming an uncaught process error; pending commands
    // still reject, and the adapter replaces the now-unusable client next time.
    client.on("error", error => {
      if (handledSocketError) return;
      handledSocketError = true;
      emittedFailure = error;
      client.close();
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        client.connect(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(Object.assign(new Error("Mail connection timed out."), { code: "CONNECT_TIMEOUT" })), CONNECT_BUDGET_MS);
        }),
      ]);
      return client;
    } catch (error) {
      const failures = emittedFailure === undefined ? [error] : [error, emittedFailure];
      client.close();
      signal?.throwIfAborted();
      if (failures.some(failure => (failure as { authenticationFailed?: boolean })?.authenticationFailed))
        throw new MailAccountError("Reconnect this account.", 401);
      // A secondary socket error must not hide a certificate, authentication,
      // or programming failure from the rejected connect promise.
      for (const failure of failures) {
        const code = failure instanceof Error && "code" in failure ? failure.code : undefined;
        if (typeof code !== "string" || !transientCodes.has(code)) throw failure;
      }
      lastFailure = emittedFailure ?? error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastFailure;
}
