import { expect, it } from "vitest";
import { load } from "cheerio";
import { sanitizeEmailHtmlBody } from "./email-html-sanitizer";

it("matches nested selectors when parsing and styling incoming HTML mail", async () => {
  const body = '<div class="order"><p>Tea &amp; coffee</p><p>Total</p></div>';
  const $ = load(body);
  expect($(".order > p:first-child").text()).toBe("Tea & coffee");

  const result = await sanitizeEmailHtmlBody(
    "<style>.order > p + p { color: green; }</style>" + body,
  );
  expect(result.html).toContain("color: green");
  expect(result.html).not.toContain("<style");
});
