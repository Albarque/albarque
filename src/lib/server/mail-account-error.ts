/** A mail-account failure with the HTTP status the routes answer with (see mailAccountError). */
export class MailAccountError extends Error {
  constructor(
    message: string,
    readonly status = 400,
    readonly retryAfterMs = 120000,
    readonly code?: string,
    /** The provider's own HTTP status, when the error came from a provider response. */
    readonly providerStatus?: number,
  ) {
    super(message);
  }
}
