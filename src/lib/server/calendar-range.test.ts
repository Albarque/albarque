import { expect, it, vi } from "vitest";
import { InvalidCalendarRange, validCalendarRange } from "../calendar-range";
import { applyWorkspaceMutationAction } from "./workspace-mutation-store";

const start = "2026-12-16T16:00:00Z";
const earlier = "2026-12-16T12:00:00Z";

it("accepts missing ends, overnight events and inclusive all-day dates", () => {
  expect(validCalendarRange(start)).toBe(true);
  expect(validCalendarRange(start, "2026-12-17T02:00:00Z")).toBe(true);
  expect(validCalendarRange(start, earlier, true)).toBe(true);
  expect(validCalendarRange(start, "2026-12-15", true)).toBe(false);
  expect(validCalendarRange(start, start)).toBe(false);
});

it("rejects reversed inserts and partial edits before writing", async () => {
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
    single: async () => ({ data: { starts_at: start, ends_at: null, all_day: false } }) };
  const db = { from: vi.fn(() => query) } as unknown as Parameters<typeof applyWorkspaceMutationAction>[2];
  await expect(applyWorkspaceMutationAction("owner", { action: "create_calendar_item",
    calendarItem: { title: "Session", kind: "other", startsAt: start, endsAt: earlier } }, db)).rejects.toThrow(InvalidCalendarRange);
  await expect(applyWorkspaceMutationAction("owner", { action: "update_calendar_item",
    calendarItemId: "one", patch: { endsAt: earlier } }, db)).rejects.toThrow(InvalidCalendarRange);
  expect(query.eq).toHaveBeenCalledWith("user_id", "owner");
});
