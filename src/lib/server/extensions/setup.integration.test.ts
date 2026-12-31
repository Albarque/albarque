// @vitest-environment node
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { accessKey, type SetupChoice } from "@/lib/extensions/access";
import { nutritionExtension } from "@/lib/extensions/bundled/nutrition";
import { workoutExtension } from "@/lib/extensions/bundled/workout";
import type { ExtensionManifest } from "@/lib/extensions/manifest";
import { LOCAL_USER_ID } from "@/lib/local-user";
import { createLocalSupabaseClient } from "@/lib/server/local-db/client";
import { openLocalDatabase, type LocalDatabase } from "@/lib/server/local-db/database";
import { newLock } from "./lock";
import { openExtension } from "./runtime";
import { configureExtension } from "./setup";
import { getInstall, updateLock } from "./store";
import { trainingOverview } from "./training";

let database: LocalDatabase;
/** What the running edition puts in place of "Manual entry only.". */
const edition = vi.hoisted(() => ({ assistant: false }));
const inEdition = (manifest: ExtensionManifest) => edition.assistant ? { ...manifest, skill: "" } : manifest;
vi.mock("@/lib/server/supabase-admin", () => ({
  createSupabaseAdmin: () => createLocalSupabaseClient("service_role", async () => database),
}));
vi.mock("./catalog", () => ({
  catalogExtension: (id: string) => { const found = [nutritionExtension, workoutExtension].find((m) => m.id === id); return found && inEdition(found); },
}));

const request = new NextRequest("http://localhost/api/extensions");
const configure = async (manifest: ExtensionManifest, choice: Partial<SetupChoice> = {}) => {
  const prior = await getInstall(LOCAL_USER_ID, manifest.id);
  return configureExtension(request, LOCAL_USER_ID, inEdition(manifest), {
    version: manifest.version, expected: prior ? accessKey(prior) : null, read: false, log: false, ...(manifest === workoutExtension ? { chat: false } : {}), ...choice,
  }, false, "UTC");
};
const overview = async () => trainingOverview(await openExtension(LOCAL_USER_ID, nutritionExtension.id));

beforeAll(async () => {
  vi.stubEnv("ALBARQUE_ENCRYPTION_KEY", Buffer.alloc(32, 7).toString("base64"));
  database = await openLocalDatabase({ migrationsDir: path.join(process.cwd(), "db/migrations") });
}, 120_000);
afterAll(async () => { vi.unstubAllEnvs(); await database?.close(); });
beforeEach(async () => {
  edition.assistant = false;
  await database.pg.query("delete from public.extension_installs");
});

describe("connecting Nutrition and Workout", () => {
  it("works with every assistant choice off where there is no assistant", async () => {
    const nutrition = await configure(nutritionExtension);
    expect(await overview()).toBeUndefined();
    const workout = await configure(workoutExtension, { partner: accessKey(nutrition) });
    expect(nutrition.settings.access).toMatchObject({ read: false, log: false });
    expect(workout.settings.access).toMatchObject({ read: false, chat: false, log: false, partner: accessKey(nutrition) });
    expect((await overview())?.weeks).toHaveLength(4);
  });
  it("pauses while one is locked", async () => {
    const nutrition = await configure(nutritionExtension);
    const workout = await configure(workoutExtension, { partner: accessKey(nutrition) });
    const { lock } = await newLock("4711");
    await updateLock(LOCAL_USER_ID, workout, () => lock);
    expect(await overview()).toBeUndefined();
  });
  it("gives an assistant nothing: there it still needs chat access on both", async () => {
    const nutrition = await configure(nutritionExtension);
    await configure(workoutExtension, { partner: accessKey(nutrition) });
    edition.assistant = true;
    expect(await overview()).toBeUndefined();
    await expect(configure(workoutExtension, { partner: accessKey(nutrition) })).rejects.toMatchObject({ code: "needs_consent" });
    await expect(configure(workoutExtension, { chat: true, partner: accessKey(nutrition) })).rejects.toMatchObject({ code: "needs_consent" });
    const on = await configure(nutritionExtension, { read: true });
    await configure(workoutExtension, { chat: true, partner: accessKey(on) });
    expect(await overview()).toBeDefined();
  });
});

describe("measurements of one's own", () => {
  it("go with all their readings when deleted, and leave the others alone", async () => {
    await configure(nutritionExtension);
    const { records } = await openExtension(LOCAL_USER_ID, nutritionExtension.id);
    const pulse = await records.insert("measures", { key: "a", name: "Pulse" });
    await records.insert("measures", { key: "b", name: "Sleep" });
    const first = await records.insert("measure_entries", { measure: "a", date: "2026-12-30", value: 60 });
    await records.insert("measure_entries", { measure: "b", date: "2026-12-30", value: 7 });
    // More than one read returns.
    const more = Array.from({ length: 2300 }, () => ({ ...first, id: crypto.randomUUID() }));
    for (let i = 0; i < more.length; i += 100) await records.restore(more.slice(i, i + 100));
    await records.remove("measures", pulse.id);
    expect((await records.list("measures")).map((r) => r.data.name)).toEqual(["Sleep"]);
    expect((await records.list("measure_entries")).map((r) => r.data)).toMatchObject([{ measure: "b", value: 7 }]);
  });
  it("refuse a target that ends before it starts", async () => {
    await configure(nutritionExtension);
    const { records } = await openExtension(LOCAL_USER_ID, nutritionExtension.id);
    await expect(records.insert("measures", { key: "a", name: "Pulse", low: 60, high: 50 })).rejects.toThrow();
    const row = await records.insert("measures", { key: "a", name: "Pulse", low: 50, high: 60 });
    await expect(records.update("measures", row.id, { high: 40 })).rejects.toThrow();
  });
});
