import nodemailer, { type SMTPTransportOptions, type SMTPSentMessageInfo, type Transport } from "nodemailer";
import SMTPConnection from "nodemailer/lib/smtp-connection";
// Bound all decrypted reply bytes for the session, including queued replies,
// partial lines, and empty lines. This also caps the number of retained entries.
const MAX_REPLY_BYTES = 1024 * 1024;
const MAX_PENDING_REPLY_LINES = 1024;
const VERIFY_TIMEOUT_MS = 60_000;
const SEND_TIMEOUT_MS = 120_000;
// Nodemailer 10.2.1 routes both implicit TLS and STARTTLS replies through
// this method. Guard the input before the parser can put it in its queue.
const parser = SMTPConnection.prototype as SMTPConnection & { _onData(chunk: Buffer): void };
class BoundedSmtpConnection extends SMTPConnection {
  // Initialized by Nodemailer; its public types omit this parser field.
  declare private _responseQueue: string[];
  private remainingReplyBytes: number;

  constructor(options: SMTPConnection.Options, replyBytes: number, private readonly pendingReplyLines: number) {
    super(options);
    this.remainingReplyBytes = replyBytes;
  }

  _onData(chunk: Buffer) {
    if (this.destroyed) return;
    this.remainingReplyBytes -= chunk.length;
    if (this.remainingReplyBytes < 0) {
      this.abort("SMTP reply budget exceeded.", "EPROTOCOL");
      return;
    }
    // Each new line can add at most one queue entry. Check before splitting
    // the chunk, including while Nodemailer is waiting on a continuation.
    let pending = this._responseQueue.length;
    for (let index = chunk.indexOf(10); index !== -1; index = chunk.indexOf(10, index + 1)) {
      if (++pending > this.pendingReplyLines) {
        this.abort("Too many pending SMTP replies.", "EPROTOCOL");
        return;
      }
    }
    parser._onData.call(this, chunk);
  }

  close() {
    this._responseQueue.length = 0;
    super.close();
  }

  abort(message: string, code: string) {
    if (this.destroyed) return;
    const socket = this._socket;
    // Signal the cause first; close() emits 'end' and releases any DATA stream.
    this.emit("error", Object.assign(new Error(message), { code }));
    this.close();
    if (socket) socket.destroy();
  }
}
export function createBoundedSmtpTransport(
  options: SMTPConnection.Options & { auth: { user: string; pass: string }; getSocket?: SMTPTransportOptions["getSocket"] },
  { replyBytes = MAX_REPLY_BYTES, pendingReplyLines = MAX_PENDING_REPLY_LINES, verifyMs = VERIFY_TIMEOUT_MS, sendMs = SEND_TIMEOUT_MS } = {},
) {
  const { auth, getSocket, ...connectionOptions } = options;
  const active = new Set<BoundedSmtpConnection>();

  async function run<T>(timeout: number, operation: (connection: BoundedSmtpConnection) => Promise<T>) {
    let resolvedSocket: { connection?: import("node:net").Socket } | undefined;
    if (getSocket) {
      resolvedSocket = await new Promise((resolve, reject) => {
        getSocket(connectionOptions as SMTPTransportOptions, (err, socketOptions) => {
          if (err) reject(err);
          else resolve(socketOptions ? { connection: socketOptions.connection } : undefined);
        });
      });
    }
    const connection = new BoundedSmtpConnection(
      resolvedSocket?.connection ? { ...connectionOptions, connection: resolvedSocket.connection } : connectionOptions,
      replyBytes,
      pendingReplyLines,
    );
    active.add(connection);
    const timer = setTimeout(() => connection.abort("SMTP operation timed out.", "ETIMEDOUT"), timeout);
    timer.unref();
    try {
      return await new Promise<T>((resolve, reject) => {
        connection.on("error", reject);
        connection.once("end", () => reject(new Error("SMTP connection closed.")));
        connection.connect(error => {
          if (error) return reject(error);
          const execute = () => {
            if (!connection.destroyed) operation(connection).then(resolve, reject);
          };
          if (!connection.allowsAuth) return execute();
          connection.login({ credentials: auth }, error => error ? reject(error) : execute());
        });
      });
    } finally {
      clearTimeout(timer);
      active.delete(connection);
      connection.close();
    }
  }

  const transport: Transport<SMTPSentMessageInfo, SMTPTransportOptions> = {
    name: "Bounded SMTP",
    version: "1",
    send(mail, callback) {
      void run(sendMs, async connection => {
        const envelope = mail.message.getEnvelope();
        const messageId = mail.message.messageId();
        return new Promise<SMTPSentMessageInfo>((resolve, reject) => {
          connection.send(envelope, mail.message.createReadStream(), (error, info) => {
            if (error) return reject(error);
            resolve({ ...info, envelope, messageId });
          });
        });
      }).then(info => callback(null, info), error => callback(error));
    },
  };
  const mailer = nodemailer.createTransport(transport);
  return {
    sendMail: mailer.sendMail.bind(mailer),
    verify: () => run(verifyMs, async connection => {
      connection.quit();
      return true;
    }),
    close: () => {
      for (const connection of active) connection.abort("SMTP transport closed.", "ECONNECTION");
      mailer.close();
    },
  };
}
