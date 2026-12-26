// Cheerio 1.2 uses cheerio-select 2 and css-select 5. Both use isTag
// through domutils, which stopped exporting it in v4. Remove this step
// once Cheerio supports the patched major directly.
import { appendFileSync, readFileSync } from "node:fs";

const root = new URL("../node_modules/domutils/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("package.json", root), "utf8"));
if (manifest.name !== "domutils" || manifest.version !== "4.1.2") {
  throw new Error("Review Cheerio compatibility before changing domutils");
}
const entry = new URL("dist/index.js", root);
const predicate = 'export { isTag } from "domhandler";';
if (!readFileSync(entry, "utf8").includes(predicate)) {
  appendFileSync(entry, "\n" + predicate + "\n");
}
