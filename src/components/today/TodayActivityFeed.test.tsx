// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";
import { TodayActivityFeed } from "./TodayActivityFeed";

afterEach(cleanup);

function feed(older: { count: number; onOpen: () => void }) {
  return render(<NextIntlClientProvider locale="en" messages={{}}>
    <TodayActivityFeed rows={[]} name="Alba" loading={false} errors={[]} retry={() => {}}
      filter="all" onFilter={() => {}} older={older} />
  </NextIntlClientProvider>);
}

it("offers older items in the footer without an expanded view", () => {
  const onOpen = vi.fn();
  feed({ count: 2, onOpen });
  expect(screen.queryByRole("button", { name: "Show all activity" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Review older items/ }));
  expect(onOpen).toHaveBeenCalledOnce();
});

it("omits the footer when no older items remain", () => {
  const { container } = feed({ count: 0, onOpen: () => {} });
  expect(container.querySelector("footer")).toBeNull();
});
