// @vitest-environment node
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { LOCAL_USER_ID } from "@/lib/local-user";
import { createLocalSupabaseClient } from "@/lib/server/local-db/client";
import { openLocalDatabase, type LocalDatabase } from "@/lib/server/local-db/database";
import { POST } from "./route";

let database: LocalDatabase;
let principal: string = LOCAL_USER_ID;
vi.mock("@/lib/server/supabase-admin", () => ({
  createSupabaseAdmin: () => createLocalSupabaseClient("service_role", async () => database),
}));
vi.mock("@/lib/server/supabase-server", () => ({
  requireAuthenticatedUser: async () => ({ id: principal }),
  authApiErrorResponse: () => null,
}));

beforeAll(async () => {
  database = await openLocalDatabase({ migrationsDir: path.join(process.cwd(), "db/migrations") });
}, 120_000);
afterAll(async () => { await database?.close(); });

const project = {
  id: "0df93e0b-6d47-44c0-9beb-dd0b02094226", locale: "en",
  title: "Pilot", description: "Organize a pilot", manual: true, ids: [],
};
function post(fields: Record<string, unknown> = {}) {
  return POST(new Request("http://localhost/api/projects", {
    method: "POST", body: JSON.stringify({ ...project, ...fields }),
  }));
}

it("persists a manual project without mail and retries without duplicating it or overwriting a different owner", async () => {
  const response = await post();
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ id: project.id });
  expect((await post()).status).toBe(201);
  expect((await post({ title: "Other" })).status).toBe(409);
  principal = "0df93e0b-6d47-44c0-9beb-dd0b02094225";
  try {
    expect((await post()).ok).toBe(false);
  } finally {
    principal = LOCAL_USER_ID;
  }
  const { rows } = await database.pg.query(
    "select user_id, title, status, summary, correspondence from public.workspace_plans where id = $1", [project.id]);
  expect(rows).toEqual([{
    user_id: LOCAL_USER_ID, title: project.title, status: "active", summary: project.description, correspondence: null,
  }]);
});

it("distinguishes a manual save from a missing or inconsistent mail selection", async () => {
  expect((await post({ manual: false })).status).toBe(400);
  expect((await post({ manual: undefined })).status).toBe(400);
  expect((await post({ ids: [project.id] })).status).toBe(400);
  expect((await post({ title: "   " })).status).toBe(400);
});
