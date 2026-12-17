import { expect, it } from "vitest";
import { emailDeliveryStatus, sentMailStatus } from "./email-delivery-status";

it("labels an Albarque send as Sent and keeps the delivery caveat in the hint", () => {
  const status = sentMailStatus({ state: "sent" }, "en");
  expect(status.label).toBe("Sent");
  expect(status.detail).toBeUndefined();
  expect(status.hint).toContain("does not confirm delivery");
});

it("keeps visible detail for mailbox mail and for sends that need attention", () => {
  expect(sentMailStatus({ origin: "mailbox", state: "sent" }, "en").detail).toBeTruthy();
  for (const state of ["sending", "delivery_unknown", "failed"] as const) {
    expect(emailDeliveryStatus(state, "en").detail).toBeTruthy();
    expect(emailDeliveryStatus(state, "en").hint).toBeUndefined();
  }
});
