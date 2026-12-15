/**
 * The client's side of the project routes: the list, one project with its activity and
 * correspondence, status changes, deletion, email matching, correspondence edits and creation. Each
 * operation throws an `Error` carrying the route's message (or "Projects is temporarily unavailable.")
 * and returns the parsed body; the Projects surface owns the body types (`T`). Surfaces reach it
 * through `ProjectsTransport`.
 */

export type ProjectsTransport = {
  list<T = any>(signal?: AbortSignal): Promise<T>;
  read<T = any>(projectId: string, signal?: AbortSignal): Promise<T>;
  /** `locale` is the language for summaries of new replies the server writes while loading. */
  correspondence<T = any>(projectId: string, signal?: AbortSignal, locale?: string): Promise<T>;
  /** Archive or restore a project against the version that was reviewed. */
  setStatus<T = any>(projectId: string, body: { status: string; expectedUpdatedAt: string }): Promise<T>;
  remove(projectId: string): Promise<void>;
  matchEmails<T = any>(body: Record<string, unknown>): Promise<T>;
  saveCorrespondence(projectId: string, body: Record<string, unknown>): Promise<void>;
  create<T = any>(body: Record<string, unknown>): Promise<T>;
};
const MESSAGE = "Projects is temporarily unavailable.";
async function request(path: string, options?: RequestInit) {
  const response = await fetch(path, { cache: "no-store", ...options });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || MESSAGE);
  return value;
}
const json = (method: string, value: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(value) });
const project = (id: string) => "/api/projects/" + encodeURIComponent(id);
/** The production adapter. */
export function createHttpProjects(): ProjectsTransport {
  return {
    list: signal => request("/api/projects?summary=1", { signal }),
    read: (projectId, signal) => request(project(projectId), { signal }),
    correspondence: (projectId, signal, locale) => request(project(projectId) + "/correspondence" + (locale ? "?locale=" + encodeURIComponent(locale) : ""), { signal }),
    setStatus: (projectId, body) => request(project(projectId), json("PATCH", body)),
    remove: async projectId => { await request(project(projectId), { method: "DELETE" }); },
    matchEmails: body => request("/api/projects/email-matches", json("POST", body)),
    saveCorrespondence: async (projectId, body) => { await request("/api/projects/" + projectId + "/correspondence", json("PATCH", body)); },
    create: body => request("/api/projects", json("POST", body)),
  };
}
