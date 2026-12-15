import type { ManagerChatRun } from "./manager-chat-runs";
import type { ProjectChatState } from "./project-chat";
/**
 * The client's side of a project's chat route (`/api/projects/<id>/chat`): read the chat, submit a
 * message under a request ID, undo an update and read an attached notes file. The request ID comes
 * from the caller (`submission-identity` owns it); this module only carries it. Surfaces reach it
 * through `ProjectChatTransport`.
 */

export type ProjectChatSubmission = { requestId: string; message: string; locale: string; timeZone: string; proposeChanges?: true };
export type ProjectChatTransport = {
  /** The chat as saved now. Throws when it cannot be read. */
  load(projectId: string): Promise<ProjectChatState>;
  /** Submit a message. The run is accepted, not finished; throws (with the route's message) when admission is not confirmed. */
  send(projectId: string, submission: ProjectChatSubmission): Promise<ManagerChatRun>;
  /** Apply the exact saved proposal after review. */
  approve(projectId: string, updateId: string): Promise<void>;
  /** Undo one update of the chat. Throws when the project has changed. */
  undo(projectId: string, updateId: string): Promise<void>;
  /** Read a notes file into text. Throws when it cannot be read in full. */
  readNotes(projectId: string, file: File): Promise<{ filename: string; text: string }>;
};
const route = (projectId: string) => "/api/projects/" + encodeURIComponent(projectId) + "/chat";
/** The production adapter: the project chat route. */
export function createHttpProjectChat(): ProjectChatTransport {
  return {
    async load(projectId) {
      const response = await fetch(route(projectId), { cache: "no-store" });
      if (!response.ok) throw new Error();
      return response.json();
    },
    async send(projectId, submission) {
      const response = await fetch(route(projectId), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(submission) });
      const value = await response.json();
      if (!response.ok) throw new Error(value.error);
      return value.run;
    },
    async approve(projectId, updateId) {
      const response = await fetch(route(projectId) + "/approve", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ updateId }) });
      if (!response.ok) throw new Error();
    },
    async undo(projectId, updateId) {
      const response = await fetch(route(projectId) + "/undo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ updateId }) });
      if (!response.ok) throw new Error();
    },
    async readNotes(projectId, file) {
      const form = new FormData(); form.set("file", file);
      const response = await fetch(route(projectId) + "/notes", { method: "POST", body: form });
      const value = await response.json();
      if (!response.ok) throw new Error();
      return value;
    },
  };
}
