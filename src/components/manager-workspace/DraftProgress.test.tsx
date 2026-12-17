import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ProactiveDraftJob, ProactiveDraftJobStatus } from "@/lib/proactive-draft-jobs";
import { DraftProgressProvider, useDraftProgress } from "./DraftProgress";

const fixture = vi.hoisted(() => ({ crowded: false, list: vi.fn(), enqueue: vi.fn() }));
const transport = vi.hoisted(() => ({ updateActions: { draftJobs: { list: fixture.list, enqueue: fixture.enqueue } } }));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("@/lib/product-transport/context", () => ({ useProductTransport: () => transport }));
vi.mock("./UpdatesContextActions", () => ({ UpdatesDraftWindow: () => null }));
vi.mock("@/components/primitives/NotificationDock", () => ({
  NotificationSlot: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useNotificationDockCrowded: () => fixture.crowded,
}));

const job = (status: ProactiveDraftJobStatus, second = 0): ProactiveDraftJob => ({
  id: "j", eventId: "e", messageId: "m", subject: "Reply to Maya", status,
  draftId: status === "succeeded" ? "d" : undefined,
  createdAt: "2026-12-17T00:00:00Z", updatedAt: new Date(Date.UTC(2026, 11, 17, 0, 0, second)).toISOString(),
});
const serve = (value: ProactiveDraftJob) => fixture.list.mockResolvedValue({ ok: true, value: { jobs: [value] } });
function Start() { const { makeDraft } = useDraftProgress(); return <button type="button" onClick={() => void makeDraft("e")}>Start</button>; }
const tree = () => <DraftProgressProvider userId="u"><Start /></DraftProgressProvider>;
const heading = () => screen.getByRole("button", { name: /draftProgress/ });
const expectOpen = (open: boolean) => expect(heading()).toHaveAttribute("aria-expanded", String(open));
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); fixture.crowded = false; });
afterEach(() => { vi.useRealTimers(); });

it("shrinks to its heading while a window needs the space and returns afterwards", async () => {
  serve(job("succeeded"));
  const view = render(tree());
  await advance(0);
  expectOpen(true);
  fixture.crowded = true; view.rerender(tree());
  expectOpen(false);
  expect(heading()).toBeVisible();
  fixture.crowded = false; view.rerender(tree());
  expectOpen(true);
});

it("shows a started draft briefly, then opens again when it finishes", async () => {
  fixture.crowded = true;
  fixture.list.mockResolvedValue({ ok: true, value: { jobs: [] } });
  fixture.enqueue.mockResolvedValue({ ok: true, value: { job: job("queued") } });
  render(tree());
  await advance(0);
  serve(job("running", 1));
  fireEvent.click(screen.getByRole("button", { name: "Start" }));
  await advance(0);
  expectOpen(true);
  await advance(4000);
  expectOpen(false);
  serve(job("succeeded", 2));
  await advance(2000);
  expectOpen(true);
  await advance(10000);
  expectOpen(true);
});

it("keeps the manager's choice until the draft finishes", async () => {
  fixture.crowded = true;
  serve(job("queued"));
  const view = render(tree());
  await advance(0);
  expectOpen(false);
  fireEvent.click(heading());
  expectOpen(true);
  fireEvent.click(heading());
  serve(job("running", 1));
  await advance(2000);
  fixture.crowded = false; view.rerender(tree());
  expectOpen(false);
  serve(job("failed", 2));
  await advance(2000);
  expectOpen(true);
});
