// Isolated smoke test of the compiled local app. Never open a real profile.
// The shared setup in harness.mjs saves a screenshot and trace on failure.
import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { openWorkspace, ROUTES, withApp } from "./harness.mjs";

await withApp("desktop-smoke", async ({ page, origin, errors, failures }) => {
  await openWorkspace(page, origin, expect);
  await page.evaluate(async () => {
    for (const mutation of [
      { kind: "create_note", title: "Seminar checklist", folderPath: "Notes", noteType: "user", bodyMd: "Carry spare pens." },
      { kind: "create_plan", plan: { title: "Seminar series", kind: "project", status: "active", goalIds: [], summary: "Plan next sessions" } },
      { kind: "create_contact", contact: { label: "Jules Stone", kind: "collaborator", entityType: "person", status: "active" } },
    ]) {
      const response = await fetch("/api/workspace/mutations", { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "apply", mutation }) });
      if (!response.ok) throw new Error("Fixture creation failed: " + mutation.kind);
    }
  });
  for (const route of ROUTES) {
    await page.goto(origin + "/" + route);
    await page.waitForTimeout(1500);
    assert.ok(new URL(page.url()).pathname.endsWith("/"+route));
    await expect(page.locator("main").first()).toBeVisible();
    if (route === "knowledge" || route === "relationships") {
      const name = route === "knowledge" ? "Seminar checklist" : "Jules Stone";
      await expect(page.getByText(name, { exact: true }).first()).toBeVisible();
      await expect(page.getByRole("button", { name: /^Suggestions/ })).toHaveCount(0);
    }
    if (route === "knowledge") await expect(page.getByRole("button", { name: "AI", exact: true })).toHaveCount(0);
    if (route === "projects") {
      await page.getByText("Seminar series", { exact: true }).first().click();
      await expect(page.getByText("Seminar series", { exact: true }).last()).toBeVisible();
    }
    if (["knowledge", "calendar", "relationships", "projects"].includes(route)) {
      await expect(page.getByRole("button", { name: /^Chat with / })).toHaveCount(0);
    }
    if (route === "projects") {
      const result = await page.evaluate(async () => {
        const res = await fetch("/api/projects/email-matches", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: "sample", seeds: [], offset: 0, locale: "en" })
        });
        return { status: res.status, body: await res.json() };
      });
      assert.equal(result.status, 200);
      assert.deepEqual(result.body.matches, []);
    }
    console.log("Opened", route);
  }
  await page.locator("a.om-brand-mark").first().click();
  await expect(page).toHaveURL(/\/today$/);
  assert.deepEqual([...failures], []);
  assert.deepEqual(errors, []);
});
