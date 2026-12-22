import { render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LegacyReviewRedirect } from "./LegacyReviewRedirect";

const transport = vi.hoisted(() => ({ approvalsApi: { getApprovalDetail: vi.fn() } }));
const getApprovalDetail = transport.approvalsApi.getApprovalDetail;
const search = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({ usePathname: () => window.location.pathname, useSearchParams: () => search.params }));
vi.mock("@/lib/product-transport/context", () => ({ useProductTransport: () => transport }));
vi.mock("./ApprovalInbox", () => ({ ApprovalInbox: () => null }));

afterEach(() => {
  window.history.replaceState(null, "", "/");
  getApprovalDetail.mockReset();
});

describe("LegacyReviewRedirect", () => {
  it.each(["/proposals", "/review"])("opens the proposal named on %s where it now lives", async (path) => {
    getApprovalDetail.mockResolvedValue({ proposal: { mutations: [{ kind: "contact" }] } });
    window.history.replaceState(null, "", `${path}?proposal=p1`);
    search.params = new URLSearchParams(window.location.search);
    render(<LegacyReviewRedirect />);
    await waitFor(() => expect(window.location.pathname).not.toBe(path));
    expect(getApprovalDetail).toHaveBeenCalledWith("proposal", "p1");
  });

  it("no longer serves the retired /approvals path", async () => {
    window.history.replaceState(null, "", "/approvals?proposal=p1");
    search.params = new URLSearchParams(window.location.search);
    render(<LegacyReviewRedirect />);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(getApprovalDetail).not.toHaveBeenCalled();
    expect(window.location.pathname + window.location.search).toBe("/approvals?proposal=p1");
  });
});
