import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import en from "../../../messages/en.json";
import type { EmailConversationMessage } from "../../lib/types";
import { EmailConversationReader } from "./EmailConversationReader";

const graph = vi.hoisted(() => vi.fn(({ messages, onSelect }: {
  messages: EmailConversationMessage[];
  onSelect: (id: string) => void;
}) => <>{messages.map(m => <button key={m.id} onClick={() => onSelect(m.id)}>{m.id}</button>)}</>));
vi.mock("next/dynamic", () => ({ default: () => graph }));

const reply: EmailConversationMessage = {
  id: "reply", source: "stored", kind: "inbound", inReplyTo: "<sent@example.org>",
  fromEmail: "reader@example.org", fromLabel: "Reader", toEmails: ["writer@example.org"],
  subject: "Re: Fwd: Report", occurredAt: "2026-10-12T04:00:00Z",
  bodyText: "收到。\n请看附件。\n\n2026年10月12日(月) 9:00 Writer <writer@example.org>:\n> Original report",
  bodyHtml: '<div>收到。<span>请看附件。</span></div><br><div class="gmail_quote">' +
    '<div class="gmail_attr">2026年10月12日(月) 9:00 Writer &lt;writer@example.org&gt;:</div>' +
    '<blockquote class="gmail_quote"><b>Original report</b></blockquote></div>',
};

function show(message: EmailConversationMessage) {
  return render(<NextIntlClientProvider locale="en" messages={en}>
    <EmailConversationReader selectedMessageId={message.id} items={[]} conversation={{ messages: [message] }} />
  </NextIntlClientProvider>);
}

it("passes the same excerpt to Graph as Timeline", () => {
  const { container } = show(reply);
  const id = container.querySelector('[data-source="quoted"]')?.getAttribute("data-message-id");
  expect(id).toBeTruthy();
  fireEvent.click(screen.getByRole("tab", { name: "Graph" }));
  fireEvent.click(screen.getByRole("button", { name: id! }));
  const excerpt = container.querySelector('.email-conversation-selected [data-source="quoted"]');
  expect(excerpt).toHaveAttribute("data-message-id", id);
  expect(excerpt).toHaveTextContent("Original report");
});

it("folds Gmail history across plain-text wraps without reporting the readable quote as missing", () => {
  const { container } = show(reply);
  const current = container.querySelector(".email-conversation-body")!;
  expect(current).toHaveTextContent("收到。请看附件。");
  expect(current).not.toHaveTextContent("Original report");
  expect(container.querySelector(".email-conversation-notice")).toBeNull();
  const toggle = screen.getByRole("button", { name: "Show quoted history" });
  fireEvent.click(toggle);
  expect(current.querySelector("b")).toHaveTextContent("Original report");
  fireEvent.click(screen.getByRole("button", { name: "Hide quoted history" }));
  expect(current).not.toHaveTextContent("Original report");
});

it("keeps additional authored HTML visible when only the plain version omits it", () => {
  show({ ...reply, bodyHtml: reply.bodyHtml + "<p>Additional answer</p>" });
  expect(screen.getByText("Additional answer")).toBeVisible();
});

it("uses the same toggle for Japanese Outlook history", () => {
  const { container } = show({
    ...reply,
    bodyText: "Thanks\n\n差出人: Writer <writer@example.org>\n送信日時: 2026-10-12 09:00\n宛先: Reader <reader@example.org>\n件名: Report\n\nPrevious version",
    bodyHtml: "<p>Thanks</p><hr><div>差出人: Writer &lt;writer@example.org&gt;<br>送信日時: 2026-10-12 09:00<br>宛先: Reader &lt;reader@example.org&gt;<br>件名: Report</div><div>Previous version</div>",
  });
  const current = container.querySelector(".email-conversation-body")!;
  expect(current).not.toHaveTextContent("Previous version");
  fireEvent.click(screen.getByRole("button", { name: "Show quoted history" }));
  expect(current).toHaveTextContent("Previous version");
});

it("leaves interleaved answers in the current message", () => {
  show({
    ...reply,
    bodyText: "Responses\nOn Monday, Writer <writer@example.org> wrote:\n> Question?\nAnswer.",
    bodyHtml: "<div>Responses</div><blockquote>Question?</blockquote><div>Answer.</div>",
  });
  expect(screen.getByText("Answer.")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Show quoted history" })).toBeNull();
});

it("still identifies a missing original when there is no quoted reply", () => {
  show({ ...reply, bodyHtml: undefined, bodyText: "See attached." });
  expect(screen.getByText("The message this replies to isn’t in this view.")).toBeVisible();
});
