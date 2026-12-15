import type { ApiResponse } from "./desk-client";
/**
 * The client's side of the settings, account and sign-in routes: update preferences and
 * devices, the Google calendar connector, email settings and sent-email learning, plan, runtime
 * status, the danger zone, requesting access and web release notes. Like the
 * desk family, each operation returns the response with a typed body because the screens read the
 * status and the route's own `error` themselves. Surfaces reach it through `AppTransport`.
 */

type Init = Pick<RequestInit, "signal" | "cache" | "credentials">;
type Body = Record<string, unknown>;
export type AppTransport = {
  updatesPreferences: { read(init?: Init): Promise<ApiResponse>; save(body: Body): Promise<ApiResponse> };
  /** Register a push device (web push or the Android app) or remove devices. */
  devices: { register(body: Body): Promise<ApiResponse>; remove(body: Body): Promise<ApiResponse> };
  calendarGoogle: {
    status(init?: Init): Promise<ApiResponse>;
    disconnect(): Promise<ApiResponse>;
    saveProposalSync(body: { proposalEventSyncEnabled: boolean }): Promise<ApiResponse>;
  };
  emailSettings: {
    connectors(): Promise<ApiResponse>;
    toggleGmailActions(body: { enabled: boolean }): Promise<ApiResponse>;
    patchAccount(accountId: string, body: Body): Promise<ApiResponse>;
    learning: { read(): Promise<ApiResponse>; patch(body: Body): Promise<ApiResponse>; forget(language?: string): Promise<ApiResponse> };
  };
  plan: { matchingEntitlement(init?: Init): Promise<ApiResponse> };
  runtime: { status(): Promise<ApiResponse> };
  /** Tokens and estimated cost of AI work over the last `days` days. */
  usage: { summary(days: number, init?: Init): Promise<ApiResponse> };
  /** Restart automatic AI work that paused after repeated failures. */
  automation: { resume(): Promise<ApiResponse> };
  danger: { resetWorkspace(body: { confirm: string }): Promise<ApiResponse>; deleteAccount(body: { confirm: string }): Promise<ApiResponse>; exportWorkspace(): Promise<ApiResponse> };
  auth: { signUp(body: Body): Promise<ApiResponse>; requestAccess(body: { email: string }): Promise<ApiResponse> };
  workspace: { read(): Promise<ApiResponse> };
};
const upper = (method: string, body?: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const lower = (method: string, body?: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const enc = encodeURIComponent;
const get = (url: string, init?: Init) => (init ? fetch(url, init) : fetch(url)) as Promise<ApiResponse>;
/** The production adapter. */
export function createHttpApp(): AppTransport {
  return {
    updatesPreferences: { read: init => get("/api/manager/updates/preferences", init), save: body => fetch("/api/manager/updates/preferences", lower("PATCH", body)) },
    devices: { register: body => fetch("/api/manager/updates/devices", lower("POST", body)), remove: body => fetch("/api/manager/updates/devices", lower("DELETE", body)) },
    calendarGoogle: {
      status: init => get("/api/calendar/connectors/google", init),
      disconnect: () => fetch("/api/calendar/connectors/google", { method: "DELETE" }),
      saveProposalSync: body => fetch("/api/calendar/connectors/google", upper("PATCH", body)),
    },
    emailSettings: {
      connectors: () => get("/api/email/connectors"),
      toggleGmailActions: body => fetch("/api/email/connectors/gmail/actions-toggle", lower("POST", body)),
      patchAccount: (accountId, body) => fetch(`/api/email/accounts/${accountId}`, lower("PATCH", body)),
      learning: {
        read: () => get("/api/email/learning"),
        patch: body => fetch("/api/email/learning", lower("PATCH", body)),
        forget: language => fetch(`/api/email/learning${language ? `?language=${enc(language)}` : ""}`, { method: "DELETE" }),
      },
    },
    plan: { matchingEntitlement: init => get("/api/email/matching-entitlement", init) },
    runtime: { status: () => get("/api/manager/status") },
    usage: { summary: (days, init) => get(`/api/usage?days=${enc(String(days))}`, { cache: "no-store", ...init }) },
    automation: { resume: () => fetch("/api/manager/updates/resume", { method: "POST" }) },
    danger: {
      resetWorkspace: body => fetch("/api/workspace/reset", upper("POST", body)),
      deleteAccount: body => fetch("/api/account", upper("DELETE", body)),
      exportWorkspace: () => get("/api/workspace/export"),
    },
    auth: { signUp: body => fetch("/api/auth/sign-up", upper("POST", body)), requestAccess: body => fetch("/api/auth/request-access", upper("POST", body)) },
    workspace: { read: () => get("/api/workspace") },
  };
}
