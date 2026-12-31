import { expect, it } from "vitest";
import { currencyDigits } from "@/lib/extensions/ledger";
import { currencyChoices, currencyLabel, guessCurrency } from "./format";

it("starts with the currency of the app's language, whatever the device is set to", () => {
  expect(guessCurrency("ja", ["en-US", "en"])).toBe("JPY");
  expect(guessCurrency("zh-CN", ["en-US", "ja-JP"])).toBe("CNY");
  expect(guessCurrency("en", ["ja-JP"])).toBe("USD");
  expect(guessCurrency("en", ["en-GB"])).toBe("USD");
  expect(guessCurrency("fr", [])).toBe("USD");
});
it("tells the kinds of Chinese apart", () => {
  expect(guessCurrency("zh-CN", ["zh-TW", "zh", "en"])).toBe("TWD");
  expect(guessCurrency("zh-CN", ["en-US", "zh-Hant-HK"])).toBe("HKD");
  expect(guessCurrency("zh-CN", ["zh-CN"])).toBe("CNY");
  expect(guessCurrency("zh-CN", ["zh-SG"])).toBe("CNY");
  // Once the app itself is in one of these, that decides.
  expect(guessCurrency("zh-TW", ["zh-CN"])).toBe("TWD");
  expect(guessCurrency("zh-HK", [])).toBe("HKD");
  expect(guessCurrency("zh-Hant", [])).toBe("TWD");
});
it("offers every currency once, by name, and keeps a saved one it doesn't know", () => {
  const { common, others } = currencyChoices("JPY"), all = [...common, ...others];
  expect(new Set(all).size).toBe(all.length);
  expect(all.every(code => /^[A-Z]{3}$/.test(code))).toBe(true);
  for (const code of all) expect(() => currencyDigits(code)).not.toThrow();
  expect(all).toEqual(expect.arrayContaining(["USD", "VND", "BRL", "ZAR"]));
  expect(currencyChoices("QQQ").common[0]).toBe("QQQ");
  expect(currencyLabel("JPY", "zh-CN")).toBe("JPY · 日元");
  expect(currencyLabel("QQQ", "en")).toBe("QQQ");
});
