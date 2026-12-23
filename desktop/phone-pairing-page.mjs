// @ts-check
/** The page a phone sees until it is paired (desktop/phone-access.mjs). It stands alone: an unpaired phone gets nothing from the app. */

const TEXT = {
  en: {
    lang: "en", title: "Connect to Albarque",
    body: "On your computer, open Albarque, go to Settings, then Desktop app, and choose Connect a phone. Enter the code it shows.",
    label: "Code", button: "Connect", busy: "Connecting…",
    wrong: "That code doesn't match. Check it and try again.", expired: "That code has expired. Get a new one on your computer.",
    full: "Too many phones are connected. Remove one on your computer.", failed: "Couldn't reach your computer. Check that it's awake, then try again."
  },
  ja: {
    lang: "ja", title: "Albarque に接続",
    body: "パソコンで Albarque を開き、「設定」の「デスクトップアプリ」で「スマートフォンを接続」を選び、表示されたコードを入力してください。",
    label: "コード", button: "接続", busy: "接続中…",
    wrong: "コードが一致しません。確認してもう一度お試しください。", expired: "コードの有効期限が切れました。パソコンで新しいコードを表示してください。",
    full: "接続中のスマートフォンが上限に達しています。パソコンで 1 台削除してください。", failed: "パソコンに接続できませんでした。スリープしていないか確認して、もう一度お試しください。"
  },
  zh: {
    lang: "zh-CN", title: "连接到 Albarque",
    body: "在电脑上打开 Albarque，进入“设置”中的“桌面应用”，选择“连接手机”，然后输入显示的代码。",
    label: "代码", button: "连接", busy: "正在连接…",
    wrong: "代码不正确，请检查后重试。", expired: "代码已过期，请在电脑上获取新代码。",
    full: "已连接的手机过多，请在电脑上移除一部。", failed: "无法连接到你的电脑。请确认电脑没有休眠，然后重试。"
  }
};

/**
 * @param {string | undefined} acceptLanguage
 * @param {string} nonce
 * @param {string} pairPath
 */
export function phonePairingPage(acceptLanguage, nonce, pairPath) {
  const lang = (acceptLanguage ?? "").trim().slice(0, 2).toLowerCase();
  const text = lang === "ja" ? TEXT.ja : lang === "zh" ? TEXT.zh : TEXT.en;
  // Fixed strings only: nothing from the request reaches the page.
  return `<!DOCTYPE html><html lang="${text.lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${text.title}</title>
<style nonce="${nonce}">body{font-family:system-ui,sans-serif;margin:0;min-height:100svh;display:grid;place-items:center;color:#1f2933;background:#faf5ec}main{max-width:24rem;padding:1.5rem}h1{font-size:1.5rem;margin:0 0 .75rem}p{line-height:1.5}label{display:block;font-weight:600;margin:1.25rem 0 .4rem}input{box-sizing:border-box;width:100%;font:600 1.4rem ui-monospace,monospace;letter-spacing:.12em;text-transform:uppercase;padding:.7rem;border:1px solid #8a7f70;border-radius:.6rem;background:#fff;color:inherit}button{width:100%;margin-top:1rem;font:600 1.05rem system-ui,sans-serif;padding:.8rem;border:0;border-radius:.6rem;background:#a84a27;color:#fff}button:disabled{opacity:.6}[role=alert]{color:#9b1c1c;min-height:1.5em}</style></head>
<body><main><h1>${text.title}</h1><p>${text.body}</p><form><label for="code">${text.label}</label><input id="code" name="code" required maxlength="20" autocomplete="off" autocapitalize="characters" spellcheck="false"><button>${text.button}</button><p role="alert"></p></form></main>
<script nonce="${nonce}">
const text = ${JSON.stringify(text)};
const form = document.querySelector("form"), input = form.querySelector("input"), button = form.querySelector("button"), alertLine = form.querySelector("[role=alert]");
const scanned = new URLSearchParams(location.hash.slice(1)).get("pair");
if (scanned) { input.value = scanned; history.replaceState(null, "", location.pathname); }
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  button.disabled = true; button.textContent = text.busy; alertLine.textContent = "";
  try {
    const response = await fetch(${JSON.stringify(pairPath)}, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: input.value }) });
    const { result } = await response.json();
    if (result === "paired") { location.replace("/today"); return; }
    alertLine.textContent = text[result] || text.failed;
  } catch { alertLine.textContent = text.failed; }
  button.disabled = false; button.textContent = text.button;
});
</script></body></html>`;
}
