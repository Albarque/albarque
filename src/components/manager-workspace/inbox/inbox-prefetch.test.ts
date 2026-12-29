import { expect, it } from "vitest";
import { regularMailStatuses } from "@/lib/inbox-query";
import { defaultInboxQuery, inboxCacheKey } from "../inbox-cache";
import { candidateInboxPrefetchQueries, inboxPrefetchQuery } from "./inbox-prefetch";

const labels = ["one", "two", "hidden"].map(slug => ({ kind: "custom" as const, slug, isPinned: false }));
const leftOut = new Set(["status:done", "category:hidden"]);
const base = { ...defaultInboxQuery(regularMailStatuses), conversations: true, flagged: true };

it("prepares single sidebar clicks and the actual reset query, including unpinned and hidden categories", () => {
  const active = inboxPrefetchQuery(base, [], ["one"], leftOut);
  const candidates = candidateInboxPrefetchQueries(active, [], ["one"], labels, leftOut, true);
  expect(candidates).toContainEqual({ ...base, category: ["two", "!hidden"] });
  expect(candidates).toContainEqual({ ...base, workflows: ["suggestions", "important", "fyi"], category: ["!hidden"] });
  expect(candidates).not.toContainEqual(active);
  expect(candidates.every(query => query.category.includes("!hidden"))).toBe(true);
  expect(new Set(candidates.map(inboxCacheKey)).size).toBe(candidates.length);
  expect(candidates.length).toBeLessThanOrEqual(8);
});

it("prepares a replacement status in the sidebar and a combined status for chips", () => {
  const active = { ...base, workflows: ["important" as const], q: "report" };
  const candidates = (sidebar: boolean) => candidateInboxPrefetchQueries(active, ["important"], [], labels, leftOut, sidebar);
  expect(candidates(true)).toContainEqual({ ...active, workflows: ["fyi"] });
  expect(candidates(false)).toContainEqual({ ...active, workflows: ["important", "fyi"] });
  expect(candidates(false)).toContainEqual({ ...active, workflows: regularMailStatuses });
});

it("warms each single reset without issuing a separate request to clear both filters", () => {
  const active = inboxPrefetchQuery(base, ["important"], ["one"], leftOut);
  const candidates = candidateInboxPrefetchQueries(active, ["important"], ["one"], [], leftOut, false);
  expect(candidates).toContainEqual(inboxPrefetchQuery(base, [], ["one"], leftOut));
  expect(candidates).toContainEqual(inboxPrefetchQuery(base, ["important"], [], leftOut));
  expect(candidates).not.toContainEqual(inboxPrefetchQuery(base, [], [], leftOut));
  expect(candidates).toHaveLength(6);
});
