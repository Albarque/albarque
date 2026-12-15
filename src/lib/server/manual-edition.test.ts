// @vitest-environment node
import { expect, it } from "vitest";
import { existsSync } from "node:fs";
import { BACKGROUND_DRAIN_SCHEDULE } from "./background-drain/schedule";
import { fallbackEmailTriageV2 } from "./manual-email-triage-classification";
import { getAiCapabilities } from "./ai-capabilities";

it("ships manual mail processing without an assistant runtime", async () => {
  expect(BACKGROUND_DRAIN_SCHEDULE.map(q => q.name).sort()).toEqual(["email-send-queue","mail-sync"]);
  expect(await getAiCapabilities("local")).toMatchObject({ available: false, permitted: false });
  for (const file of ["src/lib/agent-runtime.ts", "src/app/api/agent/route.ts",
    "src/lib/server/native-agent-runtime.ts", "src/lib/server/workflow-instructions.ts",
    "src/lib/server/discovery-ideas.ts", "src/lib/server/agent-product-tools.ts",
    "desktop/decision-modules.json"]) expect(existsSync(file), file).toBe(false);
});

it("keeps provider placement and leaves ordinary messages for the user", () => {
  const mail = {from:"sender@example.invalid", subject:"Question", text:"A new message", html:""};
  const opts = { verificationMatched:false, providerConfirmation:false };
  expect(fallbackEmailTriageV2(mail,opts)).toMatchObject({queue:"review", disposition:"inbox",suggestedAction:""});
  for (const label of ["TRASH","SPAM"]) {
    expect(fallbackEmailTriageV2({...mail,gmailLabels:[label]},opts).disposition).toBe(label.toLowerCase());
  }
});
