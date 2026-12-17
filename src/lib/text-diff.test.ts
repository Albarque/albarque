import { afterEach, describe, expect, it, vi } from "vitest";
import { diffText, isMostlyRewritten, type TextChange } from "./text-diff";

const marked = (changes: TextChange[]) => changes.map(({ kind, text }) => kind === "added" ? `{+${text}+}` : kind === "removed" ? `[-${text}-]` : text).join("");
const side = (changes: TextChange[], drop: TextChange["kind"]) => changes.filter((change) => change.kind !== drop).map((change) => change.text).join("");

afterEach(() => vi.unstubAllGlobals());

describe("diffText", () => {
  it("marks changed words inside an English line", () => {
    expect(marked(diffText("Please send the report by Friday.", "Please send the final report by Monday.")))
      .toBe("Please send the {+final +}report by [-Friday-]{+Monday+}.");
  });

  it("marks changed words inside Japanese and Chinese lines", () => {
    expect(marked(diffText("明日の午後に会議をお願いします。", "明日の午前に会議をお願いします。")))
      .toBe("明日の[-午後-]{+午前+}に会議をお願いします。");
    expect(marked(diffText("我们明天下午开会。", "我们明天上午开会。"))).toBe("我们明天[-下午-]{+上午+}开会。");
  });

  it("reads a reworded phrase as one replacement", () => {
    const changes = diffText("資料を送ってください。よろしくお願いします。", "書類をご送付いただけますと幸いです。よろしくお願いします。");
    expect(changes.filter((change) => change.kind !== "same")).toHaveLength(2);
    expect(changes.at(-1)).toEqual({ kind: "same", text: "。よろしくお願いします。" });
  });

  it("keeps paragraphs apart when both were reworded", () => {
    expect(marked(diffText("Hello Ken,\n\nThanks!", "Dear Professor,\n\nRegards!")))
      .toBe("[-Hello Ken-]{+Dear Professor+},\n\n[-Thanks-]{+Regards+}!");
  });

  it("gives back both texts exactly, apart from line endings", () => {
    const before = "お世話になっております。\r\n\r\n12月18日（金）に伺います。\r\n山田 👩‍💻";
    const after = "お世話になっております。\n\n12月21日（月）の午後に伺います。\n\n山田 👨‍💻\n";
    const changes = diffText(before, after);
    expect(side(changes, "added")).toBe(before.replaceAll("\r\n", "\n"));
    expect(side(changes, "removed")).toBe(after);
    expect(diffText("a\r\nb", "a\nb")).toEqual([{ kind: "same", text: "a\nb" }]);
  });

  it("still marks words in a very long message", () => {
    const body = Array.from({ length: 900 }, (_, index) => `Line ${index} stays as it was.`);
    const before = body.join("\n");
    const after = body.with(0, "Line 0 stays as it is.").with(899, "Line 899 changed as it was.").join("\n");
    const changes = diffText(before, after);
    expect(changes.filter((change) => change.kind !== "same").map((change) => change.text)).toEqual(["was", "is", "stays", "changed"]);
    expect(side(changes, "removed")).toBe(after);
  });

  it("still marks words at the size where line matching takes over", () => {
    const body = Array.from({ length: 499 }, (_, index) => `a${index} b${index}`);
    const before = [...body, "x y."].join("\n"); // 2,000 tokens
    const after = ["first b0", ...body.slice(1), "x y!"].join("\n");
    expect(diffText(before, after).filter((change) => change.kind !== "same").map((change) => change.text)).toEqual(["a0", "first", ".", "!"]);
  });

  it("folds the space between two reworded words into one change", () => {
    expect(marked(diffText("Send big files today.", "Send small images today."))).toBe("Send [-big files-]{+small images+} today.");
  });

  it("works without Intl.Segmenter", () => {
    vi.stubGlobal("Intl", { ...Intl, Segmenter: undefined });
    expect(marked(diffText("See you Friday.\nKen", "See you Monday.\nKen"))).toBe("See you [-Friday-]{+Monday+}.\nKen");
  });
});

describe("isMostlyRewritten", () => {
  it("is true only when little of the shorter text survives", () => {
    expect(isMostlyRewritten(diffText("First paragraph.", "Could we meet tomorrow?"))).toBe(true);
    expect(isMostlyRewritten(diffText("明日行けません。", "大変恐れ入りますが、別の日程をご提案いただけますでしょうか。"))).toBe(true);
    expect(isMostlyRewritten(diffText("See you Friday.", "See you Friday. I will bring the slides, the budget and a printed copy of the plan."))).toBe(false);
    expect(isMostlyRewritten(diffText("Same.", "Same."))).toBe(false);
  });
});
