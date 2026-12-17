import { describe, expect, it } from "vitest";
import { groupTodayThreadRows, leadThreadEmail, newestEmailIds, proposalSubject, sortThreadEntries, todayProposalState, withProposalOutcomes, type TodayThreadEntry } from "./today-thread";

const email = (key: string, at: string, ...emailIds: string[]) => ({ key, kind: "email" as const, at, emailIds });
const proposal = (key: string, at: string, ...emailIds: string[]) => ({ key, kind: "proposal" as const, at, emailIds });
const groups = (rows: Parameters<typeof groupTodayThreadRows>[0], threads: string[][] = []) =>
  Object.fromEntries(groupTodayThreadRows(rows, threads));

describe("groupTodayThreadRows", () => {
  it("gives an email and the proposals it led to one row", () => {
    expect(groups([proposal("p1", "2026-01-02", "a"), email("a-row", "2026-01-01", "a"), proposal("p2", "2026-01-03", "a")]))
      .toEqual({ "a-row": ["a-row", "p2", "p1"] });
  });
  it("joins separate emails only when the server says they are one correspondence", () => {
    const rows = [email("a-row", "2026-01-01", "a"), email("b-row", "2026-01-02", "b"), proposal("p1", "2026-01-01", "a"), proposal("p2", "2026-01-02", "b")];
    expect(groups(rows)).toEqual({ "a-row": ["a-row", "p1"], "b-row": ["b-row", "p2"] });
    expect(groups(rows, [["a", "b"]])).toEqual({ "b-row": ["b-row", "a-row", "p2", "p1"] });
  });
  it("never joins two unrelated emails through a proposal that cites both", () => {
    expect(groups([email("a-row", "2026-01-01", "a"), email("b-row", "2026-01-02", "b"), proposal("p", "2026-01-03", "a", "b")]))
      .toEqual({ "b-row": ["b-row"], "a-row": ["a-row", "p"] });
  });
  it("lets the newest proposal lead when no email needs attention, and keeps unrelated proposals apart", () => {
    expect(groups([proposal("old", "2026-01-01", "a"), proposal("new", "2026-01-02", "b"), proposal("other", "2026-01-03", "c"), proposal("chat", "2026-01-01")], [["a", "b"]]))
      .toEqual({ other: ["other"], new: ["new", "old"], chat: ["chat"] });
  });
  it("asks about the newest emails when there are too many, in a stable order", () => {
    const items = [{ ids: ["a"], at: "2026-01-01" }, { ids: ["z", "c"], at: "2026-01-03" }, { ids: ["b"], at: "2026-01-02" }, { ids: ["c"], at: "2026-01-01" }];
    expect(newestEmailIds(items, 3)).toEqual(["b", "c", "z"]);
    expect(newestEmailIds([...items].reverse(), 3)).toEqual(["b", "c", "z"]);
  });
  it("represents every row exactly once", () => {
    const rows = [email("e1", "2026-01-01", "a", "a2"), email("e2", "2026-01-02", "b"), proposal("p1", "2026-01-01", "a2"), proposal("p2", "2026-01-02", "b", "a"), proposal("p3", "2026-01-02")];
    expect(Object.values(groups(rows, [["b", "z"]])).flat().sort()).toEqual(rows.map(row => row.key).sort());
  });
});

describe("a Today item's history", () => {
  const entries: TodayThreadEntry[] = [
    { type: "proposal", id: "p", kind: "create_contact", title: "Create relationship: Robin", state: "open", at: "2026-01-01T10:00:00Z" },
    { type: "email", id: "m1", direction: "incoming", person: "Robin", subject: "Hello", at: "2026-01-01T10:00:00Z" },
    { type: "email", id: "m3", direction: "incoming", person: "Robin", subject: "Dinner", at: "2026-01-01T12:00:00Z" },
    { type: "email", id: "m2", direction: "outgoing", person: "Robin", subject: "Re: Hello", at: "2026-01-01T11:00:00Z" },
  ];
  it("reads in the order things happened, with a proposal after the email that caused it", () => {
    expect(sortThreadEntries(entries).map(entry => entry.id)).toEqual(["m1", "p", "m2", "m3"]);
  });
  it("is about the newest email the other person sent, unless one was opened", () => {
    expect(leadThreadEmail(sortThreadEntries(entries))?.id).toBe("m3");
    expect(leadThreadEmail(entries, "m1")?.id).toBe("m1");
  });
  it("shows a decision at once and never reopens a decided proposal", () => {
    const state = (history: TodayThreadEntry[], outcome: "applied" | "rejected") =>
      withProposalOutcomes({ entries: history }, new Map([["p", outcome]])).entries.find(entry => entry.id === "p");
    expect(state(entries, "rejected")).toMatchObject({ state: "rejected" });
    expect(state([{ ...entries[0], state: "applied" } as TodayThreadEntry], "rejected")).toMatchObject({ state: "applied" });
  });
  it("names statuses and drops the action from a saved title", () => {
    expect(["pending", "partially_approved", "approved", "rejected", "superseded"].map(todayProposalState))
      .toEqual(["open", "open", "applied", "rejected", "closed"]);
    expect(proposalSubject("Create calendar item: Dinner: Robin")).toBe("Dinner: Robin");
    expect(proposalSubject("Create relationship: ")).toBe("Create relationship:");
    expect(proposalSubject("Update the budget")).toBe("Update the budget");
  });
});
