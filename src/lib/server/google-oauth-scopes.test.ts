import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET as authorizeCalendar } from "@/app/api/calendar/connectors/google/oauth/authorize/route";
import { GET as authorizeGmail } from "@/app/api/email/connectors/gmail/oauth/authorize/route";
import { GET as authorizePhotos } from "@/app/api/photos/google/oauth/authorize/route";
import { googlePhotosAvailable } from "@/lib/google-photos-availability";
import { getGmailAccessToken } from "./gmail-inbound";
import { beginMailOAuth } from "./mail-oauth";
import { encryptSecret } from "./secret-crypto";

vi.mock("./supabase-server", () => ({ requireAuthenticatedUser: async () => ({ id: "owner" }) }));
vi.mock("./mail-accounts", async (original) => ({
  ...await original<typeof import("./mail-accounts")>(),
  requireMailAccounts: () => undefined,
}));
vi.mock("./legacy-mail-account-policy", async (original) => ({
  ...await original<typeof import("./legacy-mail-account-policy")>(),
  assertLegacyMailEnabled: async () => undefined,
}));

const ORIGIN = "http://localhost:3000";
const auth = (name: string) => `https://www.googleapis.com/auth/${name}`;
/** The permissions submitted to Google's OAuth verification and described in the privacy policy. */
const SUBMITTED = ["gmail.modify", "calendar.events", "calendar.calendars.readonly", "calendar.calendarlist.readonly", "tasks"].map(auth);
/** In the source, but switched off in released builds. */
const UNSUBMITTED = [auth("photospicker.mediaitems.readonly")];

const scopes = (location: string | null) => (new URL(location ?? "").searchParams.get("scope") ?? "").split(" ").sort();

beforeEach(() => {
  vi.stubEnv("GOOGLE_CLIENT_ID", "client");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
  vi.stubEnv("ALBARQUE_ENCRYPTION_KEY", Buffer.alloc(32, 1).toString("base64"));
  vi.stubEnv("ALBARQUE_APP_URL", ORIGIN);
});
afterEach(() => vi.unstubAllEnvs());

it("asks for gmail.modify alone on both Gmail sign-ins", async () => {
  const wanted = ["email", auth("gmail.modify"), "openid"];
  const connector = await authorizeGmail(new NextRequest(`${ORIGIN}/api/email/connectors/gmail/oauth/authorize`));
  expect(scopes(connector.headers.get("location"))).toEqual(wanted);
  expect(scopes(beginMailOAuth("owner", "gmail", ORIGIN).url)).toEqual(wanted);
});

it("asks for the submitted calendar and tasks permissions", async () => {
  const response = await authorizeCalendar(new NextRequest(`${ORIGIN}/api/calendar/connectors/google/oauth/authorize`));
  expect(scopes(response.headers.get("location"))).toEqual(["email", "openid", ...SUBMITTED.slice(1)].sort());
});

it.each([
  ["the new permission", auth("gmail.modify")],
  ["the earlier, wider permissions", [auth("gmail.send"), auth("gmail.readonly"), auth("gmail.modify")].join(" ")],
])("keeps a Gmail connection working with %s", async (_name, granted) => {
  const connector = {
    user_id: "owner", provider: "gmail" as const, status: "configured", oauth_scopes: `openid email ${granted}`,
    encrypted_oauth_refresh_token: encryptSecret("refresh"),
    encrypted_oauth_access_token: encryptSecret("access"),
    oauth_access_token_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
  };
  await expect(getGmailAccessToken("owner", connector as Parameters<typeof getGmailAccessToken>[1])).resolves.toBe("access");
});

it("does not send released builds to Google for Photos", async () => {
  const request = () => new NextRequest(`${ORIGIN}/api/photos/google/oauth/authorize?return=/extensions/diary`);
  expect(new URL((await authorizePhotos(request())).headers.get("location")!).hostname).toBe("accounts.google.com");
  vi.stubEnv("NODE_ENV", "production");
  expect(googlePhotosAvailable()).toBe(false);
  const response = await authorizePhotos(request());
  expect(response.headers.get("location")).toBe(`${ORIGIN}/extensions/diary?photos_oauth=error&reason=config`);
  expect(response.headers.get("set-cookie")).toBeNull();
});

it("names no other Google permission anywhere in the source", () => {
  const root = path.join(process.cwd(), "src");
  const found = new Set<string>();
  for (const file of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    if (!/\.(ts|tsx|mjs)$/.test(file) || /\.test\.tsx?$/.test(file)) continue;
    const source = readFileSync(path.join(root, file), "utf8");
    for (const [scope] of source.matchAll(/https:\/\/(?:www\.googleapis\.com\/auth\/[\w.]+|mail\.google\.com\/(?=["'\s]))/g)) found.add(scope);
  }
  expect([...found].sort()).toEqual([...SUBMITTED, ...UNSUBMITTED].sort());
});
