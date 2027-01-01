import { describe, expect, it } from "vitest";
import { nutritionExtension } from "./bundled/nutrition";
import { ManifestError, validateManifest, type ExtensionCollection, type ExtensionMeasure } from "./manifest";

const label = { en: "x" };
/** What is wrong with a manifest whose readings declare this measure. */
function problems(measure: Partial<ExtensionMeasure>, collection: Partial<ExtensionCollection> = {}) {
  const readings: ExtensionCollection = {
    id: "readings", label, dateField: "date", measures: [{ id: "pulse", fields: ["value"], ...measure }],
    fields: [{ name: "date", type: "date", label }, { name: "value", type: "number", label }, { name: "second", type: "integer", label }, { name: "note", type: "string", label }, { name: "unit", type: "enum", options: ["a", "b"], label }], ...collection,
  };
  const settings: ExtensionCollection = { id: "sharing", label, single: true, fields: [{ name: "pulse", type: "boolean", label }, { name: "all", type: "boolean", label }, { name: "times", type: "integer", label }] };
  try { validateManifest({ ...nutritionExtension, collections: [...nutritionExtension.collections, readings, settings] }); return []; }
  catch (error) { return (error as ManifestError).problems; }
}
describe("measures in a manifest", () => {
  it("accepts one or two numbers, units with a factor each, and a yes/no setting", () => {
    expect(problems({ fields: ["value", "second"], label, unit: { field: "unit", values: { a: 1, b: 18 }, usual: { en: "b" } }, share: { collection: "sharing", field: "pulse", also: ["all"] } })).toEqual([]);
    expect(problems({ fields: ["value", "second"], descending: true })).toEqual([]);
  });
  it.each([
    ["a field that isn't a number", { fields: ["note"] }, {}],
    ["the same number twice", { fields: ["value", "value"] }, {}],
    ["a unit without a factor", { unit: { field: "unit", values: { a: 1 } } }, {}],
    ["a factor of nothing", { unit: { field: "unit", values: { a: 1, b: 0 } } }, {}],
    ["a usual unit that isn't one", { unit: { field: "unit", values: { a: 1, b: 2 }, usual: { en: "c" } } }, {}],
    ["a setting that isn't one", { share: { collection: "readings", field: "note" } }, {}],
    ["another setting that isn't a yes/no one", { share: { collection: "sharing", field: "pulse", also: ["times"] } }, {}],
    ["an order for one number", { descending: true }, {}],
    ["a name another measure has", { id: "weight" }, {}],
    ["records without a date", {}, { dateField: undefined }],
  ])("refuses %s", (_, measure, collection) => {
    expect(problems(measure as Partial<ExtensionMeasure>, collection)).toHaveLength(1);
  });
});
