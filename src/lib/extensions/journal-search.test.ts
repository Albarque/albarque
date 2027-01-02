import { describe, expect, it } from "vitest";
import { matchesTerms, matchRanges, searchTerms, snippetOf } from "./journal-search";

const marked = (text: string, query: string) => matchRanges(text, searchTerms(query)).map(([from, to]) => text.slice(from, to));

describe("diary search", () => {
  it("needs every word, in any order, and a quoted phrase as written", () => {
    const text = "Walked to the harbour before breakfast.";
    expect(matchesTerms(text, searchTerms("breakfast harbour"))).toBe(true);
    expect(matchesTerms(text, searchTerms("breakfast museum"))).toBe(false);
    expect(matchesTerms(text, searchTerms('"harbour before"'))).toBe(true);
    expect(matchesTerms(text, searchTerms('"harbour breakfast"'))).toBe(false);
  });
  it("ignores case, Latin accents and full width, and keeps Japanese voicing", () => {
    expect(marked("Lunch at the CAFÉ", "café")).toEqual(["CAFÉ"]);
    expect(marked("Lunch at the CAFÉ", "cafe")).toEqual(["CAFÉ"]);
    expect(marked("ＴＯＫＹＯ駅で", "tokyo")).toEqual(["ＴＯＫＹＯ"]);
    expect(matchesTerms("かき", searchTerms("がき"))).toBe(false);
  });
  it("matches kana whose voicing mark is a character of its own", () => {
    const apart = (text: string) => text.normalize("NFD");
    expect(marked("昨日ｶﾞﾑを買った", "ガム")).toEqual(["ｶﾞﾑ"]);
    expect(marked("昨日ガムを買った", "ｶﾞﾑ")).toEqual(["ガム"]);
    expect(marked("ﾊﾟﾝとﾊﾞﾀｰ", "パン バター")).toEqual(["ﾊﾟﾝ", "ﾊﾞﾀｰ"]);
    expect(marked(apart("かぎを失くした"), "かぎ")).toEqual([apart("かぎ")]);
    expect(marked("かぎを失くした", apart("ぎ"))).toEqual(["ぎ"]);
    expect(matchesTerms(apart("かぎ"), searchTerms("かき"))).toBe(false);
    expect(matchesTerms("ｶﾞﾑ", searchTerms("カム"))).toBe(false);
  });
  it("marks matches at the right place after characters that change length", () => {
    expect(marked("ﬁne 😀 day, a fine day", "fine day")).toEqual(["ﬁne", "day", "fine", "day"]);
  });
  it("shows the words around the first match of a long entry", () => {
    const text = `${"Nothing much. ".repeat(60)}Made marmalade with Mara. ${"And so on. ".repeat(40)}`;
    const snippet = snippetOf(text, searchTerms("marmalade"));
    expect(snippet).toContain("Made marmalade with Mara.");
    expect(snippet.length).toBeLessThan(190);
    expect(snippet.startsWith("…") && snippet.endsWith("…")).toBe(true);
  });
});
