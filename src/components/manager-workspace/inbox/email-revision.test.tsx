import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { EmailRevision } from "./email-revision";

const mocks = vi.hoisted(() => ({ revise: vi.fn(), locale: "en" }));
vi.mock("next-intl", () => ({ useLocale: () => mocks.locale }));
vi.mock("@/lib/product-transport/context", () => ({ useProductTransport: () => ({ emailTools: { revise: mocks.revise } }) }));
beforeEach(() => { mocks.revise.mockReset(); mocks.locale = "en"; });

function Composer({ initial }: { initial: string }) {
  const [text, setText] = useState(initial);
  return <><textarea aria-label="Message" value={text} onChange={(event) => setText(event.target.value)} /><EmailRevision text={text} onApply={setText} /></>;
}
async function revise(before: string, after: string) {
  mocks.revise.mockResolvedValue({ revision: after });
  const user = userEvent.setup();
  render(<Composer initial={before} />);
  await user.click(screen.getByRole("button", { name: "Revise with AI" }));
  return { user, panel: await screen.findByRole("region", { name: "Suggested revision" }) };
}

it("marks a Japanese revision, names each mark for screen readers and applies only the clean text", async () => {
  const before = "お世話になっております。\n\n明日の午後に会議をお願いします。";
  const after = "お世話になっております。\n\n明日の午前に会議をお願いします。";
  const { user, panel } = await revise(before, after);
  expect(panel.querySelector("del")).toHaveTextContent("[Removed: 午後]");
  expect(panel.querySelector("ins")).toHaveTextContent("[Added: 午前]");
  expect(screen.getByLabelText("Message")).toHaveValue(before);
  await user.click(within(panel).getByRole("button", { name: "Use revision" }));
  expect(screen.getByLabelText("Message")).toHaveValue(after);
  expect(screen.queryByRole("region", { name: "Suggested revision" })).not.toBeInTheDocument();
});

it("switches between the marked and the clean revision", async () => {
  const { user, panel } = await revise("See you on Friday.", "See you on Monday.");
  await user.click(within(panel).getByRole("button", { name: "Hide changes" }));
  expect(panel.querySelector("ins, del")).toBeNull();
  expect(within(panel).getByText("See you on Monday.")).toBeInTheDocument();
  await user.click(within(panel).getByRole("button", { name: "Show changes" }));
  expect(panel.querySelector("del")).toHaveTextContent("Friday");
});

it("starts with the clean text when nearly everything was rewritten", async () => {
  const { user, panel } = await revise("First paragraph.", "Could we meet tomorrow?");
  expect(within(panel).getByText("Could we meet tomorrow?")).toBeInTheDocument();
  expect(within(panel).getByText(/Most of the text was rewritten/)).toBeInTheDocument();
  expect(panel.querySelector("ins, del")).toBeNull();
  await user.click(within(panel).getByRole("button", { name: "Show changes" }));
  expect(panel.querySelector("ins")).toHaveTextContent("Could we meet tomorrow");
});

it("shows a removed line break", async () => {
  const { panel } = await revise("Thanks for the notes.\nSee you soon.", "Thanks for the notes. See you soon.");
  expect(panel.querySelector("del")).toHaveTextContent("↵");
});

it("withdraws the revision when the draft is edited, and leaves the draft alone on Dismiss", async () => {
  const { user, panel } = await revise("See you on Friday.", "See you on Monday.");
  await user.type(screen.getByLabelText("Message"), " Ken");
  expect(panel).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Revise with AI" }));
  await user.click(within(await screen.findByRole("region", { name: "Suggested revision" })).getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByRole("region", { name: "Suggested revision" })).not.toBeInTheDocument();
  expect(screen.getByLabelText("Message")).toHaveValue("See you on Friday. Ken");
});

it.each([["ja", "修正案", "変更箇所を隠す"], ["zh-CN", "建议的修改", "隐藏修改标记"]])("localizes the panel in %s", async (locale, title, hide) => {
  mocks.locale = locale;
  mocks.revise.mockResolvedValue({ revision: "See you on Monday." });
  render(<Composer initial="See you on Friday." />);
  await userEvent.click(screen.getByRole("button"));
  expect(within(await screen.findByRole("region", { name: title })).getByRole("button", { name: hide })).toBeInTheDocument();
});
