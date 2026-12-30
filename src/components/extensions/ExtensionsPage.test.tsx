import { cleanup, render, screen, within } from "@testing-library/react";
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

async function open(manifest: ExtensionManifest, locale: Locale) {
  window.history.replaceState(null, "", `/extensions?manage=${manifest.id}`);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ extensions: [{ manifest, install: null, state: "available" }] }))));
  render(<NextIntlClientProvider locale={locale} messages={MESSAGES[locale]}><ExtensionsPage /></NextIntlClientProvider>);
  const dialog = await screen.findByRole("dialog");
  const [list] = within(dialog).getAllByRole("list");
  const [details] = dialog.querySelectorAll("details");
  return {
    dialog, card: screen.getAllByRole("button").find((b) => b.querySelector("ul"))!,
    listed: [...list.querySelectorAll("strong")].map((e) => e.textContent),
    detailed: [...details.querySelectorAll("strong")].map((e) => e.textContent),
    // Without the setup switches (SetupChoices) and "About", the extension's own description.
    text: [...dialog.querySelectorAll("li, p")].filter((e) => !e.closest("details") || details.contains(e)).map((e) => e.textContent).join("\n"),
  };
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });

const MEDIA = { en: "Keeps photos and drawings you add", ja: "追加した写真や絵を保存", "zh-CN": "保存你添加的照片和手绘" };
const MAPS = { en: "Shows places on an OpenStreetMap map", ja: "OpenStreetMap の地図に場所を表示", "zh-CN": "在 OpenStreetMap 地图上显示地点" };
const MAIL = { en: "Read-only email access", ja: "メールの読み取り専用アクセス", "zh-CN": "只读邮件权限" };
const STORAGE = { en: "Storage", ja: "保存先", "zh-CN": "存储" };
const AI = { en: "Your AI provider", ja: "AI プロバイダー", "zh-CN": "你的 AI 服务" };
const PROPOSE = { en: "Suggests calendar events, contacts and memories", ja: "カレンダーの予定、連絡先、メモリーを提案", "zh-CN": "建议日历事件、联系人和记忆" };
const NOTIFY = { en: "Can show notifications", ja: "通知を表示できます", "zh-CN": "可以显示通知" };
const FILES = { en: "Chat attachments", ja: "チャットの添付ファイル", "zh-CN": "聊天附件" };
const AI_LONG = { en: "Uses your AI provider", ja: "あなたの AI プロバイダーを使用", "zh-CN": "使用你的 AI 服务" };
const VISION = { en: "Sends photos you share to your AI provider", ja: "共有した写真を AI プロバイダーに送信", "zh-CN": "把你分享的照片发送给你的 AI 服务" };
const FILES_LONG = { en: "Reads what you attach in chat", ja: "チャットの添付ファイルを読み取り", "zh-CN": "读取你在对话中附加的内容" };
const MAIL_LONG = { en: "Reads only the mail you choose", ja: "選んだメールだけを読み取り", "zh-CN": "只读取你选择的邮件" };
/** Words for the assistant, its provider, reminders, approvals and online lookup. */
const ASSISTANT_CLAIMS = /Alba(?!rque)|\bAI\b|notifications|Approvals|search provider|通知|承認|検索サービス|待批准|搜索服务/;

describe("the install dialog without an assistant", () => {
  const expected: Record<Name, { listed: (typeof AI)[]; detailed: (typeof AI)[] }> = {
    diary: { listed: [MEDIA, MAPS, STORAGE], detailed: [MEDIA, MAPS] },
    nutrition: { listed: [STORAGE], detailed: [] },
    expenses: { listed: [MAIL, STORAGE], detailed: [MAIL] },
  };
  for (const name of Object.keys(expected) as Name[]) for (const locale of LOCALES) {
    it(`lists only what ${name} does here (${locale})`, async () => {
      const shown = await open(EXTENSIONS[name], locale);
      expect(shown.listed).toEqual(expected[name].listed.map((t) => t[locale]));
      expect(shown.detailed).toEqual(expected[name].detailed.map((t) => t[locale]));
      expect(shown.text).not.toMatch(ASSISTANT_CLAIMS);
      expect(shown.card.textContent).not.toMatch(/Alba(?!rque)|Photos$|写真$|照片$/);
    });
  }
  it("says what still happens with mail", async () => {
    const { text } = await open(expensesExtension, "en");
    expect(text).toContain("This edition doesn't add records from your mail. For records that already came from mail, it looks up only the sender's address.");
    expect(text).not.toMatch(/selected senders|recent mail/);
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
