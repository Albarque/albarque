import type { EmailLabelSummary, EmailTriageFlag, EmailTriagePriority, InboxSort, MailStatus } from "@/lib/types";
import { decodeEmailSearch, encodeEmailSearch } from "./email-search";
export type InboxQuery = {
  accountId?: string;
  accountIds?: string[];
  workflows: MailStatus[];
  category: string[];
  flag: EmailTriageFlag | "all";
  flagged: boolean;
  unread: boolean;
  priority: EmailTriagePriority | "all";
  q: string;
  sort: InboxSort;
  includeOutgoing?: boolean;
  conversations?: boolean;
  /** The Snoozed view: only conversations that are snoozed now. */
  snoozed?: boolean;
  /** The Muted view: only muted conversations, archived or not. */
  muted?: boolean;
};
export type SavedInboxQuery = InboxQuery & {
  // Older saved searches only contain the effective workflows.
  statusSelection?: string[];
};
export const inboxNeedsActionWorkflow = "suggestions";
export const regularMailStatuses: MailStatus[] = ["suggestions", "important", "waiting", "fyi", "done"];
export const visibleMailStatuses = regularMailStatuses.filter(status => status !== "waiting");
export function visibleInboxSelection(selection: string[]): string[] {
  // An explicit FYI selection wins when an older filter selected the two queues differently.
  const hasFyi = selection.includes("fyi") || selection.includes("!fyi");
  return [...new Set(selection.flatMap(token => {
    if (token === "waiting" || token === "!waiting") return hasFyi ? [] : [token.replace("waiting", "fyi")];
    return [token];
  }))];
}
export function resolveInboxStatusSelection(selection: string[]): MailStatus[] {
  const folder = selection.find((value) => value === "spam" || value === "trash");
  if (folder === "spam" || folder === "trash") return [folder];
  const normalized = visibleInboxSelection(selection);
  const included = visibleMailStatuses.filter(status => normalized.includes(status));
  const visible = (included.length ? included : visibleMailStatuses).filter(status => !normalized.includes("!" + status));
  return visible.length === visibleMailStatuses.length ? regularMailStatuses : visible;
}
export function storedInboxWorkflows(workflows: MailStatus[] = []): MailStatus[] {
  return [...new Set(workflows.includes("fyi") ? [...workflows, "waiting" as const] : workflows)];
}
export function resolveInboxCategorySelection(workflows: MailStatus[], categories: string[]): string[] {
  if (workflows.includes("spam") || workflows.includes("trash")) return [];
  return workflows.length ? categories : [...categories, "!"];
}
const workflows = new Set<MailStatus>(["suggestions", "important", "waiting", "fyi", "done", "spam", "trash"]);
export const MAX_INBOX_CATEGORIES = 16;
/** Category tokens a query may carry: up to 16 picks plus every category hidden from the Inbox. */
export const MAX_INBOX_CATEGORY_TOKENS = 64;
const priorities = new Set<InboxQuery["priority"]>(["all", "high", "medium", "low"]);
const flags = new Set<InboxQuery["flag"]>(["all", "risk", "deadline", "security", "vip"]);
const accountIdPattern = /^[0-9a-f-]{36}$/i;
export function importLegacyInboxExclusions(categories: string[], labels: EmailLabelSummary[]) {
  const selected = new Set(categories.map(value => value.replace(/^!/, "")));
  const exclusions = labels
    .filter(label => label.kind === "custom" && label.status === "active" &&
      label.showInUnfilteredInbox === false && !selected.has(label.slug) && !selected.has(label.id))
    .map(label => "!" + label.slug);
  return [...categories, ...exclusions.slice(0, Math.max(0, MAX_INBOX_CATEGORIES - categories.length))];
}
export function conversationInboxCategoryTokens(categories: string[] = []) {
  // Private RPC token. It disables the legacy per-label default without adding a filter.
  return [...categories, "!!"];
}
export function normalizeInboxQuery(input: Partial<InboxQuery>): InboxQuery | null {
  const normalizedWorkflows = normalizeMailStatuses(input.workflows ?? []);
  if (!normalizedWorkflows || !priorities.has(input.priority ?? "all") || !flags.has(input.flag ?? "all")) return null;
  if (input.accountIds !== undefined && (!Array.isArray(input.accountIds) || input.accountIds.length > 100)) return null;
  if (input.accountId && input.accountIds?.length) return null;
  const accountIds = inboxAccountIds(input);
  if (accountIds.some(id => typeof id !== "string" || !accountIdPattern.test(id))) return null;
  const category = normalizeTokens(input.category ?? []);
  const search = typeof (input.q ?? "") === "string" ? decodeEmailSearch(input.q ?? "") : null;
  if (!search) return null;
  const categorySelections = category.filter(entry => entry !== "!" || !input.conversations);
  if (categorySelections.some(entry => entry.replace(/^!/, "").length > 120) || categorySelections.length > MAX_INBOX_CATEGORY_TOKENS) return null;
  return {
    ...inboxAccountScope(accountIds),
    workflows: normalizedWorkflows,
    category,
    priority: input.priority ?? "all",
    flag: input.flag ?? "all",
    flagged: input.flagged === true,
    unread: input.unread === true,
    q: search.structured ? encodeEmailSearch(search.spec) : search.spec.text,
    sort: input.sort === "priority" ? "priority" : "newest",
    ...(input.includeOutgoing ? { includeOutgoing: true } : {}),
    ...(input.conversations ? { conversations: true } : {}),
    ...(input.snoozed ? { snoozed: true } : {}),
    ...(input.muted ? { muted: true } : {})
  };
}
export function normalizeSavedInboxQuery(input: Partial<SavedInboxQuery>): SavedInboxQuery | null {
  const query = normalizeInboxQuery(input);
  if (!query) return null;
  if (input.statusSelection === undefined) return { ...query, workflows: [...new Set(query.workflows.map(status => status === "waiting" ? "fyi" : status))] };

  const selection = input.statusSelection;
  if (!Array.isArray(selection) || selection.length > regularMailStatuses.length ||
      !selection.every(token => typeof token === "string" &&
        regularMailStatuses.some(status => token === status || token === "!" + status))) return null;
  if (new Set(selection.map(token => token.replace(/^!/, ""))).size !== selection.length) return null;

  const effective = resolveInboxStatusSelection(selection);
  const legacyIncluded = regularMailStatuses.filter(status => selection.includes(status));
  const legacy = (legacyIncluded.length ? legacyIncluded : regularMailStatuses).filter(status => !selection.includes("!" + status));
  if (![effective, legacy].some(scope => scope.length === query.workflows.length && scope.every(status => query.workflows.includes(status)))) return null;
  return { ...query, workflows: effective, statusSelection: visibleInboxSelection(selection) };
}
export function normalizeMailStatuses(input: unknown): MailStatus[] | null {
  if (input === undefined) return [];
  const values = typeof input === "string" ? input.split(",") : input;
  if (!Array.isArray(values) || values.length > workflows.size) return null;
  const result = normalizeTokens(values).filter((value): value is MailStatus => workflows.has(value as MailStatus));
  return result.length === normalizeTokens(values).length ? result : null;
}
export function normalizeTokens(values: unknown[]): string[] {
  // Keep the caller's order for URL/request compatibility. Identity helpers
  // canonicalize separately, so equivalent selections still share a cache.
  return Array.from(new Set(values.flatMap((value) => typeof value === "string" ? value.split(",") : []).map((value) => value.trim()).filter(Boolean)));
}
export function inboxQueryKey(query: InboxQuery) {
  return [canonicalTokens(query.workflows).join(",") || "all-workflows", query.sort, query.priority, query.flag, query.flagged ? "flagged" : "all-markers", query.unread ? "unread" : "all-read-states", canonicalTokens(query.category).join(",") || "all", query.q, ...accountScopeKey(query), ...(query.includeOutgoing ? ["outgoing"] : []), ...(query.conversations ? ["conversations"] : []), ...(query.snoozed ? ["snoozed"] : []), ...(query.muted ? ["muted"] : [])].join("|");
}
/** The scope a count bundle depends on: the query without its workflows, read filter or sort. */
export function inboxCountScopeKey(userId: string, query: InboxQuery) {
  return [userId, query.priority, query.flag, query.flagged ? "flagged" : "all-markers", canonicalTokens(query.category).join(",") || "all", query.q, ...accountScopeKey(query), ...(query.includeOutgoing ? ["outgoing"] : []), ...(query.conversations ? ["conversations"] : []), ...(query.snoozed ? ["snoozed"] : []), ...(query.muted ? ["muted"] : [])].join("|");
}
/**
 * The filters a server list, count or all-matching selection applies for a query. Every server path
 * derives its scope from here, so "select all matching" covers exactly what the list shows.
 */
export type InboxQueryFilters = {
  accountId?: string;
  accountIds?: string[];
  workflows: MailStatus[];
  label: string[];
  priority?: EmailTriagePriority;
  flag?: EmailTriageFlag;
  flagged: boolean;
  unread: boolean;
  query?: string;
  includeOutgoing: boolean;
  conversations?: true;
  snoozed?: true;
  muted?: true;
};
export function inboxQueryFilters(query: InboxQuery): InboxQueryFilters {
  return {
    ...inboxAccountScope(inboxAccountIds(query)),
    workflows: query.workflows,
    label: query.category,
    ...(query.priority !== "all" ? { priority: query.priority } : {}),
    ...(query.flag !== "all" ? { flag: query.flag } : {}),
    flagged: query.flagged,
    unread: query.unread,
    ...(query.q ? { query: query.q } : {}),
    includeOutgoing: query.includeOutgoing === true,
    ...(query.conversations ? { conversations: true as const } : {}),
    ...(query.snoozed ? { snoozed: true as const } : {}),
    ...(query.muted ? { muted: true as const } : {}),
  };
}
/** Ordinary Inbox count filters. Snoozed and Muted counts use the conversation list query. */
export function inboxCountFilters(query: InboxQuery): Omit<InboxQueryFilters, "unread" | "snoozed" | "muted"> {
  const { unread: _unread, snoozed: _snoozed, muted: _muted, ...filters } = inboxQueryFilters(query);
  return filters;
}
type InboxSearchParams = { get(key: string): string | null; getAll(key: string): string[] };
export type InboxQueryParse = { ok: true; query: InboxQuery } | { ok: false; error: string };
/**
 * Reads an Inbox query from request parameters, the inverse of `serializeInboxQuery`. Routes use it
 * strictly: any unsupported value is an error. It also accepts the older spellings: a `view`
 * parameter, a `label` parameter, and `q:<status>` category tokens, which all select a Mail status.
 */
export function parseInboxQueryParams(params: InboxSearchParams): InboxQueryParse {
  const fields = readInboxQueryFields(params);
  if (fields.error) return { ok: false, error: fields.error };
  const query = normalizeInboxQuery(fields.input);
  return query ? { ok: true, query } : { ok: false, error: "Invalid inbox query." };
}
/**
 * Reads an Inbox query from a page address. A hand-edited or outdated address never fails: each
 * unsupported value is dropped and that part of the query keeps its default.
 */
export function readInboxQueryParams(params: InboxSearchParams): InboxQuery {
  const { input } = readInboxQueryFields(params);
  const search = decodeEmailSearch(input.q ?? "");
  return normalizeInboxQuery({
    ...input,
    q: search ? input.q : "",
    category: (input.category ?? []).filter(entry => entry.replace(/^!/, "").length <= 120).slice(0, MAX_INBOX_CATEGORY_TOKENS),
  }) ?? normalizeInboxQuery({})!;
}
/**
 * Reads an Inbox query sent as JSON, as an all-matching selection carries it. The query object
 * the client holds is its own JSON form; the older `view` field and `q:` tokens are still read.
 */
export function parseInboxQueryBody(value: unknown): InboxQuery | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  const booleans = ["flagged", "unread", "includeOutgoing", "conversations", "snoozed", "muted"] as const;
  if (booleans.some(key => body[key] !== undefined && typeof body[key] !== "boolean")) return null;
  for (const key of ["priority", "flag", "sort", "q", "view", "accountId"] as const) {
    if (body[key] !== undefined && typeof body[key] !== "string") return null;
  }
  const rawCategories = typeof body.category === "string" ? body.category.split(",") : body.category ?? [];
  const rawWorkflows = typeof body.workflows === "string" ? body.workflows.split(",") : body.workflows ?? [];
  if (!Array.isArray(rawCategories) || !Array.isArray(rawWorkflows)) return null;
  if (rawCategories.some(entry => typeof entry !== "string") || rawWorkflows.some(entry => typeof entry !== "string")) return null;
  const { statuses, categories } = splitLegacyStatusTokens(normalizeTokens(rawCategories));
  const workflowTokens = [...normalizeTokens(rawWorkflows), ...(body.view ? [body.view as string] : []), ...statuses];
  const workflows = normalizeMailStatuses(workflowTokens);
  const priority = (body.priority ?? "all") as InboxQuery["priority"];
  const flag = (body.flag ?? "all") as InboxQuery["flag"];
  const sort = body.sort ?? "newest";
  if (!workflows || !priorities.has(priority) || !flags.has(flag) || (sort !== "newest" && sort !== "priority")) return null;
  return normalizeInboxQuery({
    ...(body.accountId !== undefined ? { accountId: body.accountId as string } : {}),
    ...(body.accountIds !== undefined ? { accountIds: body.accountIds as string[] } : {}),
    workflows,
    category: categories,
    priority,
    flag,
    flagged: body.flagged === true,
    unread: body.unread === true,
    q: (body.q as string | undefined) ?? "",
    sort,
    includeOutgoing: body.includeOutgoing === true,
    conversations: body.conversations === true,
    snoozed: body.snoozed === true,
    muted: body.muted === true,
  });
}
/** `q:<status>` category tokens are the older way of selecting a Mail status. */
export function splitLegacyStatusTokens(tokens: string[]): { statuses: string[]; categories: string[] } {
  return {
    statuses: tokens.filter(token => token.startsWith("q:")).map(token => token.slice(2)),
    categories: tokens.filter(token => !token.startsWith("q:")),
  };
}
function readInboxQueryFields(params: InboxSearchParams): { input: Partial<InboxQuery>; error?: string } {
  const errors: string[] = [];
  const categoryValues = params.getAll("category");
  const legacyLabel = params.get("label");
  const { statuses: legacyStatuses, categories } = splitLegacyStatusTokens(
    normalizeTokens(categoryValues.length ? categoryValues : legacyLabel ? [legacyLabel] : []));
  const view = params.get("view");
  const statusTokens = normalizeTokens([...params.getAll("workflow"), ...(view !== null ? [view] : []), ...legacyStatuses]);
  const workflowValues = statusTokens.filter((token): token is MailStatus => workflows.has(token as MailStatus));
  if (view !== null && !workflows.has(view as MailStatus)) errors.push("Unsupported inbox view.");
  if (workflowValues.length !== statusTokens.length) errors.push("Unsupported inbox workflow.");
  const priority = params.get("priority") ?? "all";
  if (!priorities.has(priority as InboxQuery["priority"])) errors.push("Unsupported inbox priority.");
  const flag = params.get("flag") ?? "all";
  if (!flags.has(flag as InboxQuery["flag"])) errors.push("Unsupported inbox flag.");
  const sort = params.get("sort") ?? "newest";
  if (sort !== "newest" && sort !== "priority") errors.push("Unsupported inbox sort.");
  const accountIds = [...new Set(params.getAll("accountId"))];
  const validAccountIds = accountIds.filter(id => accountIdPattern.test(id));
  if (validAccountIds.length !== accountIds.length) errors.push("Invalid inbox account.");
  return {
    input: {
      ...inboxAccountScope(validAccountIds),
      workflows: workflowValues,
      category: categories,
      priority: priorities.has(priority as InboxQuery["priority"]) ? priority as InboxQuery["priority"] : "all",
      flag: flags.has(flag as InboxQuery["flag"]) ? flag as InboxQuery["flag"] : "all",
      flagged: params.get("flagged") === "true",
      unread: params.get("unread") === "true",
      q: params.get("q") ?? "",
      sort: sort === "priority" ? "priority" : "newest",
      includeOutgoing: params.get("includeOutgoing") === "true",
      conversations: params.get("conversations") === "true",
      snoozed: params.get("snoozed") === "true",
      muted: params.get("muted") === "true",
    },
    ...(errors.length ? { error: errors[0] } : {}),
  };
}
export function serializeInboxQuery(query: InboxQuery, includeCounts = true) {
  const params = new URLSearchParams({ inbox: "true", limit: "50" });
  query.workflows.forEach((workflow) => params.append("workflow", workflow));
  query.category.forEach((category) => params.append("category", category));
  if (query.sort !== "newest") params.set("sort", query.sort);
  if (query.priority !== "all") params.set("priority", query.priority);
  if (query.flag !== "all") params.set("flag", query.flag);
  if (query.flagged) params.set("flagged", "true");
  if (query.unread) params.set("unread", "true");
  if (query.q) params.set("q", query.q);
  inboxAccountIds(query).forEach(id => params.append("accountId", id));
  if (query.includeOutgoing) params.set("includeOutgoing", "true");
  if (query.conversations) params.set("conversations", "true");
  if (query.snoozed) params.set("snoozed", "true");
  if (query.muted) params.set("muted", "true");
  if (!includeCounts) params.set("includeCounts", "false");
  return params;
}
function canonicalTokens(values: string[]) {
  return [...values].sort();
}
export function inboxAccountIds(query: { accountId?: string; accountIds?: string[] }): string[] {
  return [...new Set(query.accountIds ?? (query.accountId ? [query.accountId] : []))].sort();
}
export function inboxAccountScope(ids: string[]): { accountId?: string; accountIds?: string[] } {
  const unique = [...new Set(ids)].sort();
  return unique.length === 1 ? { accountId: unique[0] } : unique.length ? { accountIds: unique } : {};
}
function accountScopeKey(query: { accountId?: string; accountIds?: string[] }) {
  const ids = inboxAccountIds(query);
  return ids.length ? [ids.join(",")] : [];
}
