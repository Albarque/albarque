import { expect, it } from "vitest";
import { conversationMessages, displayEmailSegments } from "./email-conversation";
import { graphParticipantLabel } from "./email-conversation-graph";
import type { EmailConversationMessage } from "./types";

const address = "writer@example.org";
const original: EmailConversationMessage = {
  id: "original", source: "stored", kind: "inbound", subject: "Report",
  fromEmail: address, fromLabel: address, toEmails: ["reader@example.org"],
  occurredAt: "2026-10-12T00:00:00Z", bodyText: "First version",
};
const date = "2026 年 10 月 12 日 (月曜日) 9:00";
const reply: EmailConversationMessage = {
  ...original, id: "reply", kind: "sent", occurredAt: "2026-10-12T01:00:00Z",
  fromEmail: "reader@example.org", fromLabel: "Reader", toEmails: [address],
  bodyText: [
    "Thanks", "", `差出人: ${address} <${address}>`, `送信: ${date}`,
    "宛先: Reader <reader@example.org>", "件名: Report", "", original.bodyText,
  ].join("\n"),
};

it("keeps a Japanese Outlook sent time out of every saved sender label", () => {
  const other = { ...original, id: "other", bodyText: "Next version" };
  const saved = conversationMessages([original, reply, other]).filter(m => m.fromEmail === address);
  expect(saved.map(m => m.fromLabel)).toEqual([address, address]);
  expect(displayEmailSegments(reply.bodyText)[1]).toMatchObject({ fromLabel: address, dateLabel: date });
});

it("preserves a name before a full-width Japanese sent field in nested history", () => {
  const nested = reply.bodyText.replace("差出人: writer@example.org", "差出人: 山田 花子")
    .replace("送信:", "送信：").replace(/^/gm, "> ");
  expect(displayEmailSegments(nested)[1]).toMatchObject({ fromLabel: "山田 花子", dateLabel: date });
});

const signed = {
  ...original,
  bodyText: "お世話になっております。山田です。\n報告書を送ります。\n----------\n事務所\n山田　花子\nPhone: 000\n----------",
};

it("uses a matching introduction and signature for address-only graph cards and replies", () => {
  const messages = conversationMessages([signed, reply]);
  const label = graphParticipantLabel(messages);
  expect(label(address, address)).toBe("山田　花子");
  expect(label(address.toUpperCase(), "")).toBe("山田　花子");
  expect(label(address, "Hanako")).toBe("Hanako");
  expect(label(reply.fromEmail, reply.fromEmail)).toBe("Reader");
  expect(messages[0].fromLabel).toBe(address);
  const withHeader = graphParticipantLabel([signed, { ...original, id: "named", fromLabel: "H. Yamada" }]);
  expect(withHeader(address, address)).toBe("H. Yamada");
});

it("ignores quoted, mismatched and ambiguous signatures", () => {
  const quoted = { ...original, bodyText: "Thanks\n\nOn Monday, Reader <reader@example.org> wrote:\n" + signed.bodyText };
  const mismatch = { ...signed, bodyText: signed.bodyText.replace("山田です", "田中です") };
  const colleague = { ...signed, id: "other", bodyText: signed.bodyText.replace("花子", "太郎") };
  for (const messages of [[quoted], [mismatch], [signed, colleague]]) {
    expect(graphParticipantLabel(messages)(address, address)).toBe(address);
  }
});
