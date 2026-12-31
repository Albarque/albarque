import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";
import ja from "@/messages/ja.json";
import zh from "@/messages/zh-CN.json";
import { diaryExtension } from "@/lib/extensions/bundled/diary";
import { expensesExtension } from "@/lib/extensions/bundled/expenses";
import { nutritionExtension } from "@/lib/extensions/bundled/nutrition";
import { workoutExtension } from "@/lib/extensions/bundled/workout";
import type { ExtensionManifest } from "@/lib/extensions/manifest";
import type { ExtensionListing } from "./extensions-client";
import { usedPermissions } from "./copy";
import { ExtensionsPage } from "./ExtensionsPage";

vi.mock("next/navigation", async (original) => ({ ...await original<object>(), useRouter: () => ({ push: vi.fn() }) }));
const MESSAGES = { en, ja, "zh-CN": zh };
const EXTENSIONS = { diary: diaryExtension, nutrition: nutritionExtension, expenses: expensesExtension };
type Name = keyof typeof EXTENSIONS;
const LOCALES = ["en", "ja", "zh-CN"] as const;
type Locale = typeof LOCALES[number];
/** An edition with an assistant sets its own instructions, or none. */
const withAssistant = (manifest: ExtensionManifest) => ({ ...manifest, skill: "" });

type Install = NonNullable<ExtensionListing["install"]>;
const installed = (manifest: ExtensionManifest, settings: Install["settings"]): Install => ({
  extensionId: manifest.id, version: manifest.version, schemaVersion: manifest.schemaVersion, enabled: true, pinned: false, pinOrder: 0,
  grantedPermissions: manifest.permissions, settings, installedAt: "2026-12-30T00:00:00Z",
});
/** What the page sent when the person pressed the install or save button. */
let sent: { setup: Record<string, unknown> } | undefined;
async function open(manifest: ExtensionManifest, locale: Locale, settings?: Install["settings"], partner?: { manifest: ExtensionManifest; settings: Install["settings"] }) {
  const listing = (m: ExtensionManifest, s?: Install["settings"]) => ({ manifest: m, install: s ? installed(m, s) : null, state: s ? "ready" : "available" });
  const extensions = [listing(manifest, settings), ...(partner ? [listing(partner.manifest, partner.settings)] : [])];
  sent = undefined;
  window.history.replaceState(null, "", `/extensions?manage=${manifest.id}`);
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") sent = JSON.parse(String(init.body));
    return new Response(JSON.stringify({ extensions }));
  }));
  render(<NextIntlClientProvider locale={locale} messages={MESSAGES[locale]}><ExtensionsPage /></NextIntlClientProvider>);
  const dialog = await screen.findByRole("dialog");
  const [list] = within(dialog).getAllByRole("list");
  const [details] = dialog.querySelectorAll("details");
  return {
    dialog, card: screen.getAllByRole("button").find((b) => b.querySelector("ul"))!,
    listed: [...list.querySelectorAll("strong")].map((e) => e.textContent),
    detailed: [...details.querySelectorAll("strong")].map((e) => e.textContent),
    switches: within(dialog).queryAllByRole("switch").map((e) => e.closest("label")!.querySelector("span")!.firstChild!.textContent),
    // Without "About", the extension's own description.
    text: [...dialog.querySelectorAll("li, p, small")].filter((e) => !e.closest("details") || details.contains(e)).map((e) => e.textContent).join("\n"),
  };
}
async function save() {
  fireEvent.submit(screen.getByRole("dialog"));
  await waitFor(() => expect(sent).toBeDefined());
  return sent!.setup;
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });

const MEDIA = { en: "Keeps photos and drawings you add", ja: "追加した写真や絵を保存", "zh-CN": "保存你添加的照片和手绘" };
const MAPS = { en: "Shows places on an OpenStreetMap map", ja: "OpenStreetMap の地図に場所を表示", "zh-CN": "在 OpenStreetMap 地图上显示地点" };
const MAIL = { en: "Read-only email access", ja: "メールの読み取り専用アクセス", "zh-CN": "只读邮件权限" };
const STORAGE = { en: "Storage", ja: "保存先", "zh-CN": "存储" };
const AI = { en: "Your AI provider", ja: "AI プロバイダー", "zh-CN": "你的 AI 服务" };
const TARGETS = { en: "Set up daily targets", ja: "1日の目標を設定", "zh-CN": "设置每日目标" };
const LIMIT = { en: "Notify me when a category nears its limit", ja: "カテゴリが上限に近づいたら通知", "zh-CN": "类别接近上限时通知我" };
const READ = { en: "Let Alba read my records in chat", ja: "チャットで Alba が記録を読む", "zh-CN": "允许 Alba 在聊天时读取记录" };
const PROPOSE = { en: "Suggests calendar events, contacts and memories", ja: "カレンダーの予定、連絡先、メモリーを提案", "zh-CN": "建议日历事件、联系人和记忆" };
const NOTIFY = { en: "Can show notifications", ja: "通知を表示できます", "zh-CN": "可以显示通知" };
const FILES = { en: "Chat attachments", ja: "チャットの添付ファイル", "zh-CN": "聊天附件" };
const AI_LONG = { en: "Uses your AI provider", ja: "あなたの AI プロバイダーを使用", "zh-CN": "使用你的 AI 服务" };
const VISION = { en: "Sends photos you share to your AI provider", ja: "共有した写真を AI プロバイダーに送信", "zh-CN": "把你分享的照片发送给你的 AI 服务" };
const FILES_LONG = { en: "Reads what you attach in chat", ja: "チャットの添付ファイルを読み取り", "zh-CN": "读取你在对话中附加的内容" };
const MAIL_LONG = { en: "Reads only the mail you choose", ja: "選んだメールだけを読み取り", "zh-CN": "只读取你选择的邮件" };
/** Words for the assistant, its provider, reminders, approvals and online lookup. */
const ASSISTANT_CLAIMS = /Alba(?!rque)|\bAI\b|notifications|Approvals|search provider|承認|検索サービス|待批准|搜索服务/;

describe("the install dialog without an assistant", () => {
  const expected: Record<Name, { listed: (typeof AI)[]; detailed: (typeof AI)[]; switches: (typeof AI)[] }> = {
    diary: { listed: [MEDIA, MAPS, STORAGE], detailed: [MEDIA, MAPS], switches: [] },
    nutrition: { listed: [STORAGE], detailed: [], switches: [TARGETS] },
    expenses: { listed: [MAIL, STORAGE], detailed: [MAIL], switches: [] },
  };
  for (const name of Object.keys(expected) as Name[]) for (const locale of LOCALES) {
    it(`lists only what ${name} does here (${locale})`, async () => {
      const shown = await open(EXTENSIONS[name], locale);
      expect(shown.listed).toEqual(expected[name].listed.map((t) => t[locale]));
      expect(shown.detailed).toEqual(expected[name].detailed.map((t) => t[locale]));
      expect(shown.switches).toEqual(expected[name].switches.map((t) => t[locale]));
      expect(shown.text).not.toMatch(ASSISTANT_CLAIMS);
      expect(shown.card.textContent).not.toMatch(/Alba(?!rque)|Photos$|写真$|照片$/);
    });
  }
  it("stores limit alerts as off, and offers them only with an assistant", async () => {
    await open(expensesExtension, "en");
    expect(await save()).toMatchObject({ initial: { limit_alerts: false } });
    cleanup();
    expect((await open(withAssistant(expensesExtension), "en")).switches).toContain(LIMIT.en);
  });
  it.each([diaryExtension, nutritionExtension, expensesExtension, workoutExtension])("describes $name.en without an assistant", (manifest) => {
    const empty = manifest.views.flatMap((v) => v.blocks.flatMap((b) => ("empty" in b ? [b.empty] : [])));
    expect(JSON.stringify([manifest.summary, manifest.description, empty])).not.toMatch(ASSISTANT_CLAIMS);
  });
  it("says what still happens with mail", async () => {
    const { text } = await open(expensesExtension, "en");
    expect(text).toContain("This edition doesn't add records from your mail. For records that already came from mail, it looks up only the sender's address.");
    expect(text).not.toMatch(/selected senders|recent mail/);
  });
  it.each([["nutrition", nutritionExtension], ["expenses", expensesExtension], ["workout", workoutExtension]])("stores the choices it doesn't show as off for %s", async (_name, manifest) => {
    await open(manifest, "en");
    const setup = await save();
    expect(setup).toMatchObject({ read: false, log: false });
    expect(setup.chat ?? false).toBe(false);
  });
  it.each([["en", "Currency", "USD"], ["ja", "通貨", "JPY"], ["zh-CN", "货币", "CNY"]] as const)("starts a new Expense book in the currency of %s", async (locale, label, currency) => {
    await open(expensesExtension, locale);
    expect(screen.getByLabelText(label)).toHaveProperty("value", currency);
    expect(await save()).toMatchObject({ initial: { currency } });
  });
  it("starts it in the currency someone chose instead", async () => {
    await open(expensesExtension, "ja");
    fireEvent.change(screen.getByLabelText("通貨"), { target: { value: "VND" } });
    expect(await save()).toMatchObject({ initial: { currency: "VND" } });
  });
  it("stores Diary's reading, chat and reminder as off", async () => {
    await open(diaryExtension, "en");
    const setup = await save() as { read: boolean; companion: Record<string, unknown> };
    expect(setup).toMatchObject({ read: false, companion: { learning: false, reminder: false } });
    expect(setup.companion.chatSearch).toBeFalsy();
  });
  it("keeps the choices of an extension that is already installed", async () => {
    await open(nutritionExtension, "en", { access: { read: true, log: true, revision: "r1" } });
    expect(await save()).toMatchObject({ read: true, log: true });
    cleanup();
    await open(expensesExtension, "en", { access: { read: false, chat: true, log: false, revision: "r1" } });
    expect(await save()).toMatchObject({ read: false, chat: true, log: false });
  });
  it("connects Nutrition and Workout without chat access", async () => {
    const off = { access: { read: false, log: false, revision: "r1" } };
    const shown = await open(workoutExtension, "en", undefined, { manifest: nutritionExtension, settings: off });
    expect(shown.text).not.toMatch(ASSISTANT_CLAIMS);
    fireEvent.click(screen.getByRole("switch", { name: /Show training and meals together/ }));
    const setup = await save();
    expect(setup).toMatchObject({ read: false, chat: false });
    expect(setup.partner).toContain(nutritionExtension.id);
  });
  it("keeps every permission that stores or sends something", () => {
    expect(usedPermissions(diaryExtension)).toEqual(["media", "maps"]);
    expect(usedPermissions(expensesExtension)).toEqual(["mail.match"]);
    expect(usedPermissions(nutritionExtension)).toEqual([]);
    expect(usedPermissions(workoutExtension)).toEqual([]);
  });
});

describe("the install dialog with an assistant", () => {
  const expected: Record<Name, { listed: (typeof AI)[]; detailed: (typeof AI)[] }> = {
    diary: { listed: [MEDIA, AI, PROPOSE, NOTIFY, MAPS, STORAGE], detailed: [MEDIA, AI_LONG, PROPOSE, NOTIFY, MAPS] },
    nutrition: { listed: [AI, FILES, STORAGE], detailed: [AI_LONG, VISION, FILES_LONG] },
    expenses: { listed: [MAIL, AI, FILES, STORAGE], detailed: [AI_LONG, VISION, FILES_LONG, MAIL_LONG] },
  };
  for (const name of Object.keys(expected) as Name[]) for (const locale of LOCALES) {
    it(`still lists everything ${name} asks for (${locale})`, async () => {
      const shown = await open(withAssistant(EXTENSIONS[name]), locale);
      expect(shown.listed).toEqual(expected[name].listed.map((t) => t[locale]));
      expect(shown.detailed).toEqual(expected[name].detailed.map((t) => t[locale]));
      expect(shown.text).toMatch(/Alba(?!rque)/);
    });
  }
  it.each([["nutrition", nutritionExtension], ["expenses", expensesExtension], ["workout", workoutExtension]])("still asks about chat for %s", async (_name, manifest) => {
    const { switches } = await open(withAssistant(manifest), "en");
    expect(switches[0]).toBe(READ.en);
    expect(await save()).toMatchObject(manifest === nutritionExtension ? { read: true } : { read: false, chat: true });
  });
  it("still needs chat access on both to connect them", async () => {
    await open(withAssistant(workoutExtension), "en", undefined, { manifest: withAssistant(nutritionExtension), settings: { access: { read: false, log: false, revision: "r1" } } });
    expect(screen.queryByRole("switch", { name: /Connect for combined advice/ })).toBeNull();
    expect(screen.getByText(/Both extensions need Alba reading enabled/)).toBeInTheDocument();
  });
  it("keeps the notes about reading, mail and online lookup", async () => {
    expect((await open(withAssistant(diaryExtension), "en")).text).toContain("Alba reads eligible text through your AI provider after you opt in.");
    cleanup();
    const { text } = await open(withAssistant(expensesExtension), "en");
    expect(text).toContain("Reads mail from selected senders only. Checks recent senders and subjects for suggestions.");
    expect(text).toContain("Sender suggestions only look at who recent mail is from and its subject.");
    expect(text).toContain("Optional online lookup sends only the billing domain to your search provider.");
    expect(text).toContain("Turning off Alba stops future reads.");
  });
});
