import assert from "node:assert/strict";
import { readFileSync, statSync, readdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
const json = path => JSON.parse(readFileSync(new URL(path, root), "utf8"));
const features = json("docs/feature-registry/features.json");
const ids = new Set();
const active = [];
for (const feature of features) {
  const { id, status, availability, source, test, route } = feature;
  assert.match(id, /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/);
  assert(!ids.has(id), `Duplicate feature: ${id}`);
  ids.add(id);
  if (status === "retired") {
    assert(feature.reason?.trim(), `Missing retirement reason: ${id}`);
    continue;
  }
  assert.equal(status, "active", id);
  assert(["all", "local", "hosted"].includes(availability), id);
  assert.match(route, /^\/(?:[a-z0-9-]+\/)*[a-z0-9-]+$/);
  for (const path of [source, test, `src/app/[locale]/(app)${route}/page.tsx`]) {
    assert(statSync(new URL(path, root), { throwIfNoEntry: false })?.isFile(), `${id}: missing ${path}`);
  }
  active.push(id);
}
for (const file of readdirSync(new URL("messages/", root)).filter(name => name.endsWith(".json"))) {
  const { featureHelp, settings } = json(`messages/${file}`);
  assert(settings.layout.sections.help?.trim(), `${file}: missing Help navigation label`);
  for (const key of ["title", "search", "empty", "browse", "matches", "open"]) assert(featureHelp[key]?.trim(), `${file}: ${key}`);
  for (const group of ["mail", "assistant", "workspace", "extensions", "settings"]) assert(featureHelp.groups[group]?.trim(), `${file}: ${group}`);
  assert.deepEqual(Object.keys(featureHelp.topics).sort(), [...active].sort(), `${file}: topic IDs`);
  for (const id of active) {
    const { title, body } = featureHelp.topics[id];
    assert(title?.trim() && body?.trim(), `${file}: incomplete topic ${id}`);
  }
}
console.log(`Checked ${active.length} active Help topics and ${ids.size} feature IDs.`);

// Pages that redirect, resolve a selected item, or share their parent's guide.
const related = json("docs/feature-registry/related-routes.json");
const app = new URL("src/app/[locale]/(app)/", root);
function pageRoutes(directory, prefix = "") {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    if (entry.isDirectory()) return pageRoutes(new URL(entry.name + "/", directory), prefix + "/" + entry.name);
    return entry.name === "page.tsx" ? [prefix] : [];
  });
}
const destinations = new Set(features.filter(feature => feature.status === "active").map(feature => feature.route));
for (const [route, id] of Object.entries(related)) {
  assert(!destinations.has(route), `Redundant related route: ${route}`);
  assert(active.includes(id), `Missing guide for ${route}: ${id}`);
}
const routes = pageRoutes(app).sort();
assert.deepEqual([...destinations, ...Object.keys(related)].sort(), routes,
  "Account for each workspace page with a feature or a related route");
console.log(`Accounted for ${routes.length} workspace page routes.`);
