import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import messages from "../../../messages/en.json";
import { initialWorkspace } from "@/lib/sample-workspace";
import { applyWorkspaceMutationResult } from "@/lib/workspace-mutations";
import { emptyContactForm } from "../manager-desk/shared";
import { useContactWorkflow } from "../manager-desk/use-record-form-workflows";
import { KnowledgeLibrary } from "./KnowledgeLibrary";
import { NoteDraftProvider } from "./NoteDrafts";
import { NotesWorkspace } from "./NotesWorkspace";
import { ProjectsSurface } from "./ProjectsSurface";
import { ObjectRouteSurface } from "./route-surfaces";

const manager = vi.hoisted(() => ({ value: {} }));
vi.mock("./ManagerWorkspaceProvider", () => ({ useManagerWorkspace: () => manager.value }));
vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

function localized(children: ReactNode) {
  return <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">{children}</NextIntlClientProvider>;
}

const workspace = applyWorkspaceMutationResult({ ...initialWorkspace, notes: [], contacts: [] }, {
  action: "apply", mutation: { kind: "create_note", title: "Review", bodyMd: "Saved line", noteType: "user", folderPath: "Notes" },
}, { appliedRefs: [] });

it("keeps a draft through a Notes unmount but clears it on a workspace change", () => {
  manager.value = { workspace };
  const view = (owner: string, open: boolean) => localized(<NoteDraftProvider key={owner}>
    {open && <NotesWorkspace notes={workspace.notes} />}
  </NoteDraftProvider>);
  const app = render(view("a", true));
  const source = () => {
    fireEvent.click(screen.getByRole("button", { name: "Source" }));
    return screen.getByRole("textbox", { name: "Source" });
  };
  fireEvent.change(source(), { target: { value: "Saved line and a new draft" } });
  app.rerender(view("a", false));
  app.rerender(view("a", true));
  expect(source()).toHaveValue("Saved line and a new draft");
  app.rerender(view("b", true));
  expect(source()).toHaveValue("Saved line");
});

it("includes a newly created personal note in the creator filter without a reload", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ items: [], files: [] })));
  render(localized(<KnowledgeLibrary notes={workspace.notes} managerName="Alba" />));
  await userEvent.selectOptions(screen.getByLabelText("Creator"), "user");
  expect(await screen.findByText("Review")).toBeInTheDocument();
  await userEvent.selectOptions(screen.getByLabelText("Creator"), "agent");
  expect(screen.queryByText("Review")).not.toBeInTheDocument();
});

it("allows manual creation after email matching fails and submits no mail", async () => {
  window.history.replaceState(null, "", "/projects?new=1");
  const fetcher = vi.fn(async (path: string, _options?: RequestInit) => {
    if (path === "/api/projects/email-matches") return Response.json({ error: "No provider" }, { status: 503 });
    if (path === "/api/projects") return Response.json({ id: "saved" });
    if (path.includes("/correspondence")) return Response.json({ correspondence: null });
    return Response.json({ project: { id: "saved", title: "Pilot", summary: "Organize" } });
  });
  vi.stubGlobal("fetch", fetcher);
  render(localized(<ProjectsSurface active />));
  const name = screen.getByLabelText("Project name");
  fireEvent.change(name, { target: { value: "Pilot" } });
  fireEvent.change(screen.getByLabelText("What should Alba look for?"), { target: { value: "Organize" } });
  await userEvent.click(screen.getByRole("button", { name: "Find email matches" }));
  expect(await screen.findByText("No provider")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Create without email" })).toBeEnabled();
  await userEvent.type(name, "{Enter}");
  await waitFor(() => expect(window.location.search).toBe("?project=saved"));
  const saves = fetcher.mock.calls.filter(([path]) => path === "/api/projects");
  expect(saves).toHaveLength(1);
  expect(JSON.parse(String(saves[0][1]?.body))).toMatchObject({ manual: true, ids: [], title: "Pilot", description: "Organize" });
});

it("rejects blank names and keeps the organization type when adding a second record", async () => {
  const persistWorkspaceMutation = vi.fn(async () => ({ appliedRefs: [] }));
  function Form() {
    const contacts = useContactWorkflow({ persistWorkspaceMutation } as unknown as Parameters<typeof useContactWorkflow>[0]);
    manager.value = { ...contacts, workspace };
    return <ObjectRouteSurface surface="people" embedded relationshipEntityType="organization" formExpanded />;
  }
  render(localized(<Form />));
  const name = screen.getByLabelText("Name");
  const type = screen.getByLabelText("Type");
  await userEvent.selectOptions(type, "organization");
  expect(name).toBeRequired();
  expect(name).toBeInvalid();
  fireEvent.change(name, { target: { value: "   " } });
  expect(name).toBeInvalid();
  const submit = screen.getByRole("button", { name: "Add relationship" });
  await userEvent.click(submit);
  expect(persistWorkspaceMutation).not.toHaveBeenCalled();
  for (const label of ["First studio", "Second studio"]) {
    fireEvent.change(name, { target: { value: label } });
    await userEvent.click(submit);
    await waitFor(() => expect(name).toHaveValue(""));
    expect(type).toHaveValue("organization");
    expect(persistWorkspaceMutation).toHaveBeenLastCalledWith(expect.objectContaining({
      mutation: expect.objectContaining({ contact: expect.objectContaining({ label, entityType: "organization" }) }),
    }));
  }
});

it.each(["person", "organization"] as const)("distinguishes an empty due filter from an empty %s directory", async entityType => {
  const clear = vi.fn();
  manager.value = { contactForm: emptyContactForm, workspace: { ...workspace, contacts: [{ id: "1", label: "Lee", entityType, status: "active" }] } };
  render(localized(<ObjectRouteSurface surface="people" embedded relationshipEntityType={entityType}
    relationshipFollowUpOnly onClearFollowUp={clear} />));
  expect(screen.getByText("No follow-ups due")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Clear follow-up filter" }));
  expect(clear).toHaveBeenCalledOnce();
});
