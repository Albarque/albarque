// Accessibility check of the compiled local app: axe-core on every main
// route at desktop and phone widths, plus keyboard checks.
//
// Serious and critical axe results are compared with
// tests/desktop/accessibility-baseline.json. A new rule on a route, or more
// elements failing a rule than the baseline records, fails the check. Fewer
// is reported so the baseline can be lowered. Run with --update-baseline
// only after fixing issues or reviewing new ones (see docs/ci.md).
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { expect } from "@playwright/test";
import { appDir, openWorkspace, ROUTES, withApp } from "./harness.mjs";

const require = createRequire(import.meta.url);
const axeSource = await readFile(require.resolve("axe-core/axe.min.js"), "utf8");
const baselinePath = path.join(appDir, "tests/desktop/accessibility-baseline.json");
const update = process.argv.includes("--update-baseline");
const desktopOnly = process.argv.includes("--desktop-only");
if (update && desktopOnly) throw new Error("Updating the baseline requires all viewports.");
const VIEWPORTS = { desktop: { width: 1280, height: 800 }, phone: { width: 390, height: 844 } };
const IMPACTS = new Set(["serious", "critical"]);

const found = {};
// One app server per process: Next cannot be started twice in one process,
// so both widths are checked on the same page by resizing it.
await withApp("accessibility", async ({ page, origin, errors }) => {
  await openWorkspace(page, origin, expect);
  for (const [viewportName, viewport] of Object.entries(VIEWPORTS)) {
    if (desktopOnly && viewportName !== "desktop") continue;
    await page.setViewportSize(viewport);
    for (const route of ROUTES) {
      await page.goto(origin + "/" + route);
      await expect(page.locator("main").first()).toBeVisible();
      await page.waitForTimeout(1000);
      await page.addScriptTag({ content: axeSource });
      const violations = await page.evaluate(async () => {
        const result = await window.axe.run(document, { resultTypes: ["violations"], runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"] } });
        return result.violations.map(v => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length, sample: v.nodes[0]?.target?.join(" ") ?? "" }));
      });
      for (const violation of violations.filter(v => IMPACTS.has(v.impact))) {
        found[`${viewportName} /${route} ${violation.id}`] = violation;
      }
    }
  }
  await page.setViewportSize(VIEWPORTS.desktop);
  await keyboardChecks(page, origin);
  expect(errors).toEqual([]);
});

/** The workspace can be opened and the app navigated with the keyboard alone. */
async function keyboardChecks(page, origin) {
  await page.goto(origin + "/today");
  await expect(page.locator("main").first()).toBeVisible();
  // The navigation shell mounts before Today. Start the Tab sequence when
  // there are controls beyond the theme switch and the initial load is done.
  await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeEnabled();
  const seen = new Set();
  for (let step = 0; step < 15; step++) {
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return null;
      const box = el.getBoundingClientRect();
      const name = el.getAttribute("aria-label") || el.textContent?.trim() || el.getAttribute("title") || "";
      return { tag: el.tagName, name: name.slice(0, 60), visible: box.width > 0 && box.height > 0 };
    });
    expect(focused, `Tab ${step + 1} should move focus to an element`).not.toBeNull();
    expect(focused.visible, `focused ${focused.tag} "${focused.name}" should be visible`).toBe(true);
    seen.add(`${focused.tag}:${focused.name}`);
  }
  expect(seen.size, "Tab should reach several different controls").toBeGreaterThan(3);
}

let baseline = null;
try {
  baseline = JSON.parse(await readFile(baselinePath, "utf8")).violations;
} catch {
  if (!update) {
    console.error(`Missing ${path.relative(appDir, baselinePath)}; run npm run check:a11y -- --update-baseline`);
    process.exitCode = 1;
  }
}

if (process.exitCode) {
  console.error("The accessibility check did not finish; its results are incomplete.");
} else if (update) {
  const violations = Object.fromEntries(Object.entries(found).sort().map(([key, v]) => [key, { nodes: v.nodes, impact: v.impact, help: v.help }]));
  await writeFile(baselinePath, JSON.stringify({
    description: "Known serious and critical axe-core results. Lower these as issues are fixed; see docs/ci.md#accessibility.",
    violations,
  }, null, 2) + "\n");
  console.log(`Wrote ${Object.keys(violations).length} known results to ${path.relative(appDir, baselinePath)}`);
} else {
  const lines = [];
  for (const [key, v] of Object.entries(found)) {
    const known = baseline[key];
    if (!known) lines.push(`NEW  ${key}: ${v.help} (${v.nodes} elements, e.g. ${v.sample})`);
    else if (v.nodes > known.nodes) lines.push(`MORE ${key}: ${v.help} (${known.nodes} -> ${v.nodes} elements, e.g. ${v.sample})`);
  }
  const fixed = Object.keys(baseline).filter(key =>
    (!desktopOnly || key.startsWith("desktop ")) && (!found[key] || found[key].nodes < baseline[key].nodes)
  );
  console.log(`Accessibility: ${Object.keys(found).length} known-impact results, ${lines.length} regressions, ${fixed.length} improvements.`);
  for (const key of fixed) console.log(`Improved ${key}; lower the baseline with npm run check:a11y -- --update-baseline`);
  if (lines.length) {
    console.error(lines.join("\n"));
    process.exitCode = 1;
  }
}
