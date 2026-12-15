/**
 * The client's side of the manager desk's workflow routes: the email setup (connectors, forwarding,
 * verification, drafts, summaries), triage and draft generation for a message, the agent request,
 * label proposals, memory entry edits, the workspace (mutations, content, profile, sessions,
 * context, manual setup) and the calendar connector. These workflows read the answer themselves
 * (status, body, a setup-required flag), so each operation returns the response with a typed
 * body. Surfaces reach it through `DeskTransport`.
 */

/** A response whose body type is known. A real `Response` satisfies it. */
export type ApiResponse<T = any> = Omit<Response, "json"> & { json(): Promise<T> };
type Init = { signal?: AbortSignal; cache?: RequestCache };
export type DeskTransport = {
  emailSetup: {
    connectors: {
      list(init?: Init): Promise<ApiResponse>;
      save(body: { provider: string; fromEmail: string; smtpUsername: string; smtpPassword: string }): Promise<ApiResponse>;
      remove(provider: string): Promise<ApiResponse>;
    };
    forwardingConfirmation(init?: Init): Promise<ApiResponse>;
    drafts: {
      list(init?: Init): Promise<ApiResponse>;
      /** Change one draft: its reply mode, its text and recipients, or reject it. */
      patch(draftId: string, body: Record<string, unknown>): Promise<ApiResponse>;
      send(draftId: string, body: { expectedUpdatedAt?: string }): Promise<ApiResponse>;
    };
    messages: {
      list(): Promise<ApiResponse>;
      patchTriage(messageId: string, update: unknown): Promise<ApiResponse>;
      generateDraft(messageId: string, body: Record<string, unknown>, init?: Init): Promise<ApiResponse>;
    };
    summaries: { list(): Promise<ApiResponse>; generate(): Promise<ApiResponse> };
    verification: { start(): Promise<ApiResponse>; sendEmail(): Promise<ApiResponse> };
  };
  agent: { run(body: Record<string, unknown>): Promise<ApiResponse> };
  labels: {
    listActive(): Promise<ApiResponse>;
    propose(body: { name: string; definition: string }): Promise<ApiResponse>;
    decideProposal(labelId: string, action: "approve" | "reject", body: Record<string, unknown>): Promise<ApiResponse>;
  };
  memoryEntry: { patch(entryId: string, patch: Record<string, unknown>): Promise<ApiResponse> };
  workspace: {
    mutate(body: unknown): Promise<ApiResponse>;
    content(init: Init): Promise<ApiResponse>;
    /** The startup projection. Retries a failed or lost request (see `fetchWithRetry`) before answering. */
    startup(): Promise<ApiResponse>;
    /** Save workspace settings, with the same retries. */
    patchSettings(settings: Record<string, unknown>): Promise<ApiResponse>;
    manualSetup(): Promise<ApiResponse>;
    patchSessions(body: Record<string, unknown>): Promise<ApiResponse>;
    context: { rotate(): Promise<ApiResponse>; read(): Promise<ApiResponse> };
  };
  profile: { read(): Promise<ApiResponse>; save(body: { displayName: string }): Promise<ApiResponse> };
  calendarConnector: { googleStatus(init?: Init): Promise<ApiResponse> };
};
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const enc = encodeURIComponent;
const retryableMessage = (message: string | undefined) => Boolean(message && /fetch failed|connect timeout|und_err_connect_timeout|network|aborted/i.test(message));
const retryableError = (error: unknown) => error instanceof DOMException && error.name === "AbortError" ? true : retryableMessage(error instanceof Error ? error.message : String(error));
/**
 * The workspace requests' retry policy: each attempt is cut off after 30 seconds; a 5xx answer, or an
 * error that names a network failure, is tried again (up to three attempts, waiting 0.5 s, then 1 s);
 * the last answer is returned as it is, and a lost request rejects with its error.
 */
async function fetchWithRetry(input: string, init?: RequestInit, attempts = 3): Promise<ApiResponse> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    try {
      const response = await fetch(input, { ...init, signal: controller.signal });
      // The body is read once here, so the returned response hands the same parsed body back.
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!(response.status >= 500 || retryableMessage(payload.error)) || attempt === attempts) return Object.assign(response, { json: async () => payload });
      lastError = new Error(payload.error ?? `Workspace request failed with ${response.status}.`);
    } catch (error) {
      lastError = error;
      if (!retryableError(error) || attempt === attempts) throw error;
    } finally {
      clearTimeout(timeout);
    }
    await new Promise(resolveDelay => setTimeout(resolveDelay, attempt * 500));
  }
  throw lastError instanceof Error ? lastError : new Error("Could not load workspace.");
}
const get = (url: string, init?: Init) => (init ? fetch(url, init) : fetch(url)) as Promise<ApiResponse>;
/** The production adapter. */
export function createHttpDesk(): DeskTransport {
  return {
    emailSetup: {
      connectors: {
        list: init => get("/api/email/connectors", init),
        save: body => fetch("/api/email/connectors", json("POST", body)),
        remove: provider => fetch(`/api/email/connectors/${provider}`, { method: "DELETE" }),
      },
      forwardingConfirmation: init => get("/api/email/forwarding/confirmation?provider=gmail", init),
      drafts: {
        list: init => get("/api/email/drafts", init),
        patch: (draftId, body) => fetch(`/api/email/drafts/${draftId}`, json("PATCH", body)),
        send: (draftId, body) => fetch(`/api/email/drafts/${enc(draftId)}/send`, json("POST", body)),
      },
      messages: {
        list: () => get("/api/email/messages"),
        patchTriage: (messageId, update) => fetch(`/api/email/messages/${messageId}/triage`, json("PATCH", update)),
        generateDraft: (messageId, body, init) => fetch(`/api/email/messages/${messageId}/draft`, { ...json("POST", body), ...(init?.signal ? { signal: init.signal } : {}) }),
      },
      summaries: { list: () => get("/api/email/summaries"), generate: () => fetch("/api/email/summaries", { method: "POST" }) },
      verification: { start: () => fetch("/api/email/verification", { method: "POST" }), sendEmail: () => fetch("/api/email/verification/send", { method: "POST" }) },
    },
    agent: { run: body => fetch("/api/agent", json("POST", body)) },
    labels: {
      listActive: () => get("/api/email/labels?status=active"),
      propose: body => fetch("/api/email/labels/propose", json("POST", body)),
      decideProposal: (labelId, action, body) => fetch(`/api/email/labels/proposals/${labelId}/${action}`, json("PATCH", body)),
    },
    memoryEntry: { patch: (entryId, patch) => fetch(`/api/memory/entries/${entryId}`, json("PATCH", patch)) },
    workspace: {
      mutate: body => fetch("/api/workspace/mutations", json("POST", body)),
      startup: () => fetchWithRetry("/api/workspace?projection=startup"),
      patchSettings: settings => fetchWithRetry("/api/workspace", json("PATCH", { settings })),
      content: init => fetch("/api/workspace?projection=content", init) as Promise<ApiResponse>,
      manualSetup: () => fetch("/api/workspace/manual-setup", { method: "POST" }),
      patchSessions: body => fetch("/api/workspace/sessions", json("POST", body)),
      context: { rotate: () => fetch("/api/manager/context", { method: "POST" }), read: () => get("/api/manager/context") },
    },
    profile: { read: () => get("/api/account/profile"), save: body => fetch("/api/account/profile", json("PATCH", body)) },
    calendarConnector: { googleStatus: init => get("/api/calendar/connectors/google", init) },
  };
}
