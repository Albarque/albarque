import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NotificationDock, NotificationSlot, useNotificationDockCrowded } from "./NotificationDock";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

let box = new DOMRect();
beforeEach(() => {
  vi.stubGlobal("innerWidth", 1200);
  vi.stubGlobal("innerHeight", 900);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => box);
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockImplementation(() => [box] as unknown as DOMRectList);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function Crowded() { return <output>{useNotificationDockCrowded() ? "crowded" : "clear"}</output>; }
function open(left: number, right: number) {
  box = new DOMRect(left, 18, right - left, 864);
  render(<NotificationDock>
    <div role="dialog" aria-modal="true">Email</div>
    <Crowded />
    <NotificationSlot order={0}><button type="button">Undo</button></NotificationSlot>
  </NotificationDock>);
}
const dock = () => screen.getByRole("region", { name: "notifications" });

it("shows every notice over a window that leaves no room beside it", async () => {
  open(12, 1188);
  await waitFor(() => expect(screen.getByText("crowded")).toBeInTheDocument());
  expect(screen.getByRole("button", { name: "Undo" })).toBeVisible();
  expect(screen.getAllByRole("button")).toHaveLength(1);
});

it.each([[700, "16px"], [808, "8px"]])("uses the free space right of a window ending at %i", async (right, offset) => {
  open(12, right);
  await waitFor(() => expect(dock()).toHaveStyle({ right: offset }));
  expect(screen.getByText("clear")).toBeInTheDocument();
});

it("treats a gap narrower than the dock as no room", async () => {
  open(12, 809);
  await waitFor(() => expect(screen.getByText("crowded")).toBeInTheDocument());
});
