import { describe, expect, it } from "vitest";
import { gmailProviderPlacement } from "./provider-placement";

describe("gmailProviderPlacement", () => {
  it("reads Trash and Spam from Gmail labels, Trash first", () => {
    expect(gmailProviderPlacement(["INBOX", "TRASH"])).toBe("trash");
    expect(gmailProviderPlacement(["SPAM", "UNREAD"])).toBe("spam");
    expect(gmailProviderPlacement(["SPAM", "TRASH"])).toBe("trash");
  });

  it("reports no placement for other labels or none", () => {
    expect(gmailProviderPlacement(["INBOX", "CATEGORY_PROMOTIONS"])).toBeUndefined();
    expect(gmailProviderPlacement([])).toBeUndefined();
    expect(gmailProviderPlacement(undefined)).toBeUndefined();
    expect(gmailProviderPlacement(null)).toBeUndefined();
  });
});
