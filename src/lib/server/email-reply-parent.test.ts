import { createClient } from "@supabase/supabase-js";
import { expect, it } from "vitest";
import { conversationParent } from "../email-conversation";
import { loadEmailConversation } from "./email-conversation";
import type { EmailMessageRow } from "./email-service-types";

const reply = {
  id: "reply", user_id: "owner", account_id: "account", provider: "gmail",
  gmail_thread_id: "current", message_id: "reply@example.org", in_reply_to: "<sent@example.org>",
  sender: "reader@example.org", recipients: ["writer@example.org"], subject: "Re: Report",
  text_body: "Thank you", received_at: "2026-10-12T04:00:00Z", references_header: [], attachment_summaries: [],
} as EmailMessageRow;
const sent = {
  ...reply, id: "sent", direction: "outgoing", gmail_thread_id: "other", message_id: "sent@example.org",
  sender: "writer@example.org", in_reply_to: null, received_at: "2026-10-12T01:00:00Z",
} as EmailMessageRow;

async function load(matches: EmailMessageRow[]) {
  const db = createClient("https://example.invalid", "test", {
    global: { fetch: async input => {
      const url = new URL(String(input));
      expect(url.searchParams.get("user_id")).toBe("eq.owner");
      if (url.pathname.endsWith("/email_accounts")) return Response.json([{ id: "account", email: sent.sender }]);
      if (url.pathname.endsWith("/email_messages")) {
        const ids = url.searchParams.get("id");
        if (ids) return Response.json([reply, ...matches].filter(m => ids.slice(4, -1).split(",").includes(m.id)));
        if (url.searchParams.has("gmail_thread_id")) return Response.json([reply]);
        if (url.searchParams.get("message_id")?.includes("sent@example.org")) return Response.json(matches);
      }
      return Response.json([]);
    } },
  });
  return (await loadEmailConversation("owner", reply, [], db)).messages;
}

it("links an exact sent parent outside the recent Gmail threads and keeps it separable", async () => {
  const messages = await load([sent]);
  expect(conversationParent(messages[0], messages)).toBe("sent");
  expect(messages[1]).toMatchObject({ relatedTopic: true, threadKey: "gmail:other" });
});

it("does not import ambiguous, foreign or paginated matches", async () => {
  for (const matches of [
    [sent, { ...sent, id: "duplicate" }],
    [{ ...sent, user_id: "another" }],
    [{ ...sent, gmail_thread_id: "current" }],
  ]) expect(await load(matches)).toHaveLength(1);
});
