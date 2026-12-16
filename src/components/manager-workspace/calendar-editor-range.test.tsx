import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { useState } from "react";
import { expect, it, vi } from "vitest";
import messages from "../../../messages/en.json";
import { CalendarEventEditor, type CalendarEventFormValue } from "./work-calendar-surface";

function Editor({ googleEvent, allDay, submit }: { googleEvent: boolean; allDay: boolean; submit: () => void }) {
  const [value, setValue] = useState<CalendarEventFormValue>({
    title: "Class", location: "", notes: "", colorId: "", reminderMinutes: "", allDay,
    startsAt: allDay ? "2026-12-16" : new Date(2026, 11, 16, 10).toISOString(),
    endsAt: allDay ? "2026-12-16" : new Date(2026, 11, 16, 11).toISOString(),
  });
  return <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <CalendarEventEditor editing googleEvent={googleEvent} value={value} onSubmit={submit}
      onChange={(field, next) => setValue(current => ({ ...current, [field]: next }))} />
  </NextIntlClientProvider>;
}

it.each([
  ["End time", false], ["End date", false], ["End date", true],
] as const)("blocks a Google save after clearing %s (all-day %s) until restored", (field, allDay) => {
  const submit = vi.fn();
  render(<Editor googleEvent allDay={allDay} submit={submit} />);
  const save = screen.getByRole("button", { name: "Save changes" });
  expect(save).toBeEnabled();
  fireEvent.change(screen.getByLabelText(field), { target: { value: "" } });
  expect(screen.getByRole("alert")).toHaveTextContent("Google Calendar requires an end");
  expect(save).toBeDisabled();
  fireEvent.submit(save.closest("form")!);
  expect(submit).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(field), { target: { value: field === "End time" ? "11:30" : "2026-12-17" } });
  expect(save).toBeEnabled();
  fireEvent.click(save);
  expect(submit).toHaveBeenCalledOnce();
});

it("allows a local event to be saved without an end", () => {
  const submit = vi.fn();
  render(<Editor googleEvent={false} allDay={false} submit={submit} />);
  fireEvent.change(screen.getByLabelText("End time"), { target: { value: "" } });
  expect(screen.queryByRole("alert")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  expect(submit).toHaveBeenCalledOnce();
});
