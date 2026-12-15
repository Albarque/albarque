// @ts-check
/**
 * The small window Albarque shows while it can't show the app itself: while
 * it starts (the local server takes a few seconds, longer after an update)
 * and while it quits to install a downloaded update. Without it the app looks
 * frozen or gone. Kept free of Electron imports so the text can be tested.
 */

/** @typedef {"en" | "zh" | "ja"} StatusLocale */
/**
 * @typedef {{ kind: "starting" }
 *   | { kind: "updated", version: string }
 *   | { kind: "installing", version: string, restart: boolean }} StatusKind
 */

/**
 * The language for the window: the one the user picked in the app (saved in
 * desktop.json), otherwise the system's.
 * @param {string | null | undefined} saved
 * @param {readonly string[]} system
 * @returns {StatusLocale}
 */
export function statusLocale(saved, system) {
  for (const value of [saved, ...system]) {
    const tag = String(value ?? "").toLowerCase();
    if (tag.startsWith("zh")) return "zh";
    if (tag.startsWith("ja")) return "ja";
    if (tag.startsWith("en")) return "en";
  }
  return "en";
}

/**
 * Whether `next` is a newer version than `previous` ("0.1.8" > "0.1.7",
 * "0.2.0" > "0.2.0-beta.3"). Used to tell a start after an update from a
 * start of an older build on the same data.
 * @param {string} next
 * @param {string | null | undefined} previous
 */
export function isNewerVersion(next, previous) {
  if (!previous) return false;
  const parse = (/** @type {string} */ version) => {
    const [main, pre = ""] = version.split("+")[0].split("-", 2);
    return { parts: main.split(".").map((part) => Number.parseInt(part, 10) || 0), pre };
  };
  const a = parse(next);
  const b = parse(previous);
  for (let index = 0; index < 3; index++) {
    const diff = (a.parts[index] ?? 0) - (b.parts[index] ?? 0);
    if (diff) return diff > 0;
  }
  if (a.pre === b.pre) return false;
  if (!a.pre) return true;
  if (!b.pre) return false;
  const [aId, aNumber] = a.pre.split(".");
  const [bId, bNumber] = b.pre.split(".");
  if (aId !== bId) return aId > bId;
  return (Number.parseInt(aNumber, 10) || 0) > (Number.parseInt(bNumber, 10) || 0);
}

const TEXT = {
  en: {
    starting: "Starting Albarque…",
    updated: (/** @type {string} */ v) => `Albarque is updated to ${v}`,
    updatedDetail: "Starting…",
    installing: (/** @type {string} */ v) => `Updating Albarque to ${v}…`,
    restartDetail: "Albarque opens again by itself when it's done. This can take up to a minute.",
    quitDetail: "This can take up to a minute. Albarque closes when it's done."
  },
  zh: {
    starting: "正在启动 Albarque…",
    updated: (/** @type {string} */ v) => `Albarque 已更新到 ${v}`,
    updatedDetail: "正在启动…",
    installing: (/** @type {string} */ v) => `正在将 Albarque 更新到 ${v}…`,
    restartDetail: "完成后 Albarque 会自动重新打开，最多需要一分钟。",
    quitDetail: "最多需要一分钟，完成后 Albarque 会关闭。"
  },
  ja: {
    starting: "Albarque を起動しています…",
    updated: (/** @type {string} */ v) => `Albarque を ${v} に更新しました`,
    updatedDetail: "起動しています…",
    installing: (/** @type {string} */ v) => `Albarque を ${v} に更新しています…`,
    restartDetail: "完了すると Albarque が自動で開きます。最大で 1 分ほどかかります。",
    quitDetail: "最大で 1 分ほどかかります。完了すると Albarque は閉じます。"
  }
};

/**
 * The window's words.
 * @param {StatusKind} status
 * @param {StatusLocale} locale
 * @returns {{ title: string, detail: string }}
 */
export function statusText(status, locale) {
  const text = TEXT[locale] ?? TEXT.en;
  if (status.kind === "updated") return { title: text.updated(status.version), detail: text.updatedDetail };
  if (status.kind === "installing") return { title: text.installing(status.version), detail: status.restart ? text.restartDetail : text.quitDetail };
  return { title: text.starting, detail: "" };
}

/** @param {string} value */
function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

export const STATUS_WINDOW_SIZE = Object.freeze({ width: 380, height: 150 });

/**
 * The window's page: the logo, a title, a line of detail and a moving bar.
 * No script runs in it.
 * @param {StatusKind} status
 * @param {StatusLocale} locale
 * @param {string} [iconDataUrl] the app logo as a data: URL
 */
export function statusWindowHtml(status, locale, iconDataUrl = "") {
  const { title, detail } = statusText(status, locale);
  const lang = locale === "zh" ? "zh-CN" : locale;
  const icon = iconDataUrl.startsWith("data:image/png;base64,") ? `<img src="${iconDataUrl}" alt="" width="40" height="40">` : "";
  return `<!DOCTYPE html><html lang="${lang}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>Albarque</title><style>
:root{color-scheme:light dark;--bg:#faf7f2;--fg:#1f2933;--muted:#5b6670;--track:#e6e0d6;--bar:#b2512f}
@media (prefers-color-scheme:dark){:root{--bg:#1d2226;--fg:#eef1f3;--muted:#a7b0b8;--track:#333b41;--bar:#e08a64}}
html,body{margin:0;height:100%;background:var(--bg);color:var(--fg);font:14px/1.4 system-ui,-apple-system,"Segoe UI","Microsoft YaHei","Yu Gothic UI",sans-serif;-webkit-user-select:none;user-select:none;cursor:default;overflow:hidden}
body{-webkit-app-region:drag;box-sizing:border-box;border:1px solid var(--track);display:flex;flex-direction:column;justify-content:center;gap:12px;padding:20px 24px}
.head{display:flex;align-items:center;gap:14px}
img{flex:none;border-radius:9px}
h1{font-size:15px;font-weight:600;margin:0}
p{margin:2px 0 0;color:var(--muted);font-size:12.5px}
.track{height:4px;border-radius:2px;background:var(--track);overflow:hidden}
.bar{width:35%;height:100%;border-radius:2px;background:var(--bar);animation:move 1.4s ease-in-out infinite}
@keyframes move{0%{transform:translateX(-100%)}100%{transform:translateX(290%)}}
@media (prefers-reduced-motion:reduce){.bar{animation:none;width:100%;opacity:.5}}
</style></head><body><div class="head">${icon}<div><h1>${escapeHtml(title)}</h1>${detail ? `<p>${escapeHtml(detail)}</p>` : ""}</div></div>
<div class="track" role="progressbar" aria-label="${escapeHtml(title)}"><div class="bar"></div></div></body></html>`;
}
