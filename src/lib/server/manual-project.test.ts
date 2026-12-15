// @vitest-environment node
import { expect, it, vi } from "vitest";
import { saveCorrespondenceProject } from "./project-correspondence";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("./supabase-admin", () => ({
  createSupabaseAdmin: () => ({
    rpc,
    from: () => ({
      select() { return this; },
      eq() { return this; },
      maybeSingle: async () => ({ data: null, error: null })
    })
  })
}));

const input = { id: "project", ids: ["one"], title: "Project", description: "Selected mail", locale: "en" as const };

it("uses only the owner's selected mail, in the version returned by storage", async () => {
  rpc.mockReset().mockResolvedValueOnce({ data: [{ id: "one", subject: "Receipt", source_version: "v1" }] })
    .mockResolvedValueOnce({ data: "saved" });
  await expect(saveCorrespondenceProject("owner", input)).resolves.toEqual({ id: "project" });
  expect(rpc).toHaveBeenCalledWith("om_updates_search_email_evidence",
    expect.objectContaining({ p_user_id: "owner", p_ids: ["one"], p_automatic: false }));
  expect(rpc).toHaveBeenCalledWith("om_save_project_correspondence", expect.objectContaining({
    p_user: "owner", p_history: { milestones: [], handoff: null,
      messages: [{ id: "one", version: "v1", accountRevision: null, summary: "Receipt", plain: true }] }
  }));
});

it("does not save when the selected message is no longer readable", async () => {
  rpc.mockReset().mockResolvedValueOnce({ data: [] });
  await expect(saveCorrespondenceProject("owner", input)).rejects.toMatchObject({ status: 409 });
  expect(rpc).toHaveBeenCalledTimes(1);
});
