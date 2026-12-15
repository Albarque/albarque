/**
 * The private adapters behind model-call.ts, one per wire format, all with
 * one contract: a request in, a ModelReply out. The fetcher they get already
 * retries and maps every non-2xx reply and network error to a failure
 * (transport.ts), so an adapter only reads a successful body and throws
 * LlmCallFailure("invalid_output") for one it cannot read.
 */
export type Protocol = "openai" | "anthropic" | "openai-responses";
