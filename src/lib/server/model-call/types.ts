import type { TriageRejectionCode } from "@/lib/agent-policy";
import type { LlmSelection } from "@/lib/llm-routing";
/** How hard the model should think. Each workflow has a default (see `workflowEffort`). */
export type ModelEffort = "low" | "medium" | "high";
export type ModelJsonSchema = { name: string; schema: Record<string, unknown> };
export type ModelToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type ModelTool = { type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } };
/**
 * What a provider needs back to continue a tool loop it started: Anthropic's
 * thinking and tool blocks, or the Responses output items. Opaque to callers:
 * they append `reply.assistantMessage` to their history and never read it.
 */
export type ProviderReplay = { format: "anthropic" | "responses"; items: Array<Record<string, unknown>> };
export type ModelMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string | Array<Record<string, unknown>> | null;
  tool_calls?: ModelToolCall[];
  tool_call_id?: string;
  reasoning_content?: string;
  replay?: ProviderReplay;
};
/**
 * The reply format: a JSON object ("json", the default), free text, or a JSON
 * object that must match a schema. A schema or JSON format applies only to a
 * request that offers no tools.
 */
export type ModelOutput = "json" | "text" | ModelJsonSchema;
/** One request in a conversation. */
export type ModelTurn = {
  messages: ModelMessage[];
  tools?: ModelTool[];
  output?: ModelOutput;
  /** The provider's own web search. Only Responses and Claude on the Anthropic format have one. */
  webSearch?: { maxResults: number };
};
/**
 * Why the model stopped, in one vocabulary for every provider:
 * `end` it finished; `tool_use` it wants tools run; `truncated` it hit the
 * output limit; `refused` it declined; `other` anything else (treat as invalid).
 */
export type ModelStopReason = "end" | "tool_use" | "truncated" | "refused" | "other";
/**
 * Tokens for one call, split the way providers bill them. Input is the sum of
 * fresh input, cache reads and cache writes. `cacheWrite12hTokens` is the part
 * of the cache writes kept for 12 hours (the rest are short-lived). Reasoning
 * tokens are part of the output tokens.
 */
export type ModelUsage = {
  freshInputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  cacheWrite12hTokens?: number;
  outputTokens: number;
  reasoningTokens: number;
};
export type SearchHit = { title: string; url: string; snippet: string };
export type ModelReply = {
  text: string;
  toolCalls: ModelToolCall[];
  stopReason: ModelStopReason;
  /** Absent when the provider did not report complete counts. */
  usage?: ModelUsage;
  responseId?: string;
  /** The reply as an assistant message, ready to append to the history for the next turn. */
  assistantMessage: ModelMessage;
  /** Pages the provider's web search cited, for a `webSearch` turn. */
  searchResults?: SearchHit[];
};
/** The caller's judgement of the model's answer. */
export type ModelVerdict<T> = {
  value: T;
  valid: boolean;
  rejectionCode?: TriageRejectionCode;
  /** The envelope was valid but its content failed the caller's validator. */
  validationFailure?: "assessment_validation_failed";
  /** For a runtime that called the model itself; direct calls take these from the replies. */
  requestId?: string;
  responseId?: string;
  promptBytes?: number;
};
/** A conversation with one routed model, under one lease. */
export type ModelSession = {
  readonly selection: LlmSelection;
  /** Sends one request. Usage is recorded whether or not the caller accepts the reply. */
  send(turn: ModelTurn): Promise<ModelReply>;
  /** Totals so far; undefined when any reply lacked complete counts. */
  usage(): ModelUsage | undefined;
  /**
   * Records usage reported by a runtime that called the model itself (the
   * OpenClaw gateway), so it is accounted like a direct call.
   */
  record(usage: ModelUsage | undefined): void;
};
