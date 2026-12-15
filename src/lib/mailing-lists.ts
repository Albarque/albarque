export type MailingListMetadata = {
  listId: string | null;
  unsubscribe: string | null;
  unsubscribePost: string | null;
  oneClickVerified: boolean;
  authentication: string | null;
};
export type MailingListAction = "one_click" | "email" | "website" | "manual" | "unavailable";
export type UnsubscribeMethod = "one_click" | "email";
export type UnsubscribeReason = "destination" | "dns" | "timeout" | "connection" | "http" | "account" | "provider";
export type UnsubscribeOutcome = {
  status: "request_sent" | "failed" | "unknown";
  reason?: UnsubscribeReason;
  httpStatus?: number;
};
export type MailingListRow = {
  id: string; accountId: string; accountEmail: string; name: string; sender: string;
  listId: string | null; evidence: "headers" | "likely"; recentCount: number;
  lastReceivedAt: string; messageId: string | null; action: MailingListAction;
  canBlockSender?: boolean;
  senderBlocked?: boolean;
  attempt?: {id: string; method: UnsubscribeMethod | null; reason: UnsubscribeReason | null; httpStatus: number | null; canConfirm: boolean};
  fallbackWebsite?: string;
  manualUrl?: string; status: "detected" | "pending" | "request_sent" | "failed" | "unknown" | "confirmed";
};
export type MailingListScan = {
  account_id: string; status: "queued" | "running" | "complete" | "failed";
  inspected: number; updated_at: string; last_error: string | null;
};
export type MailingListActivityMessage = {
  id: string; subject: string; sender: string; receivedAt: string;
};
export type MailingListActivity = {
  messages: MailingListActivityMessage[];
  nextOffset?: number;
};
export type MailingListsResponse = {
  lists: MailingListRow[]; scans: MailingListScan[];
  accounts: Array<{id: string; email: string; status: string; enabled?: boolean; scanSupported: boolean}>;
};
export function inboxReturnHref(value: string | null) {
  if (!value || /[\\\r\n]/.test(value)) return "/inbox";
  try { const url = new URL(value, "https://albarque.invalid");
    return url.origin === "https://albarque.invalid" && url.pathname === "/inbox" ? url.pathname + url.search : "/inbox";
  } catch { return "/inbox"; }
}
export function mailingListNavigation(inboxParams: {toString(): string}, accountScope: string | string[]) {
  const accountIds=Array.isArray(accountScope)?[...new Set(accountScope)]:accountScope?[accountScope]:[];
  const accountId=accountIds.length===1?accountIds[0]:undefined;
  const previous=new URLSearchParams(inboxParams.toString());
  previous.delete("accountId");
  for(const id of accountIds)previous.append("accountId",id);
  return {...(accountId?{accountId}:{}),returnTo:"/inbox"+(previous.size?"?"+previous:"")};
}
