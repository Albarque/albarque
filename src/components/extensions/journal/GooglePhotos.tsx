"use client";
import { useBrowserState } from "@/lib/use-render-inputs";
import { useEffect, useRef, useState } from "react";
import { Images } from "lucide-react";
import type { Copy } from "../copy";
import styles from "./journal.module.css";
/**
 * "From Google Photos": the user picks photos in Google Photos (it opens in the
 * browser, since Google doesn't allow the picker inside apps), and the page
 * waits until they press Done there. The picked photos are then copied into
 * the entry like uploads. Albarque never sees the rest of the library.
 */

type Status = { connected: boolean; email?: string; reauthRequired: boolean };
type Started = { sessionId: string; pickerUri: string; pollMs: number; timeoutMs: number };
type Polled = { done: false; pollMs: number } | { done: true; media: { id: string }[]; skipped: number; failed: number };
const base = (id: string) => `/api/extensions/${encodeURIComponent(id)}/photos/google`;
async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error((body as { error?: string }).error ?? "failed"), { code: (body as { error?: string }).error ?? "failed" });
  return body as T;
}
const post = <T,>(id: string, body: unknown) => call<T>(base(id), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
export const googlePhotosApi = {
  status: (id: string) => call<Status>(base(id)),
  start: (id: string, max: number) => post<Started>(id, { action: "start", max }),
  poll: (id: string, sessionId: string, max: number) => post<Polled>(id, { action: "poll", sessionId, max }),
  cancel: (id: string, sessionId: string) => post<{ ok: true }>(id, { action: "cancel", sessionId }),
  disconnect: (id: string) => call<{ ok: true }>(base(id), { method: "DELETE" }),
  signInHref: (slug: string) => `/api/photos/google/oauth/authorize?return=${encodeURIComponent(`/extensions/${slug}`)}`,
};
type Panel =
  | { kind: "connect"; again: boolean }
  | { kind: "waiting"; session: Started; email?: string }
  | { kind: "message"; text: string; tone?: "error" };
export function GooglePhotosButton({ extensionId, slug, room, copy: c, onPicked, beforeLeave }: {
  extensionId: string; slug: string; room: number; copy: Copy;
  onPicked: (ids: string[]) => void;
  /** Save the draft before the page goes to Google to sign in. */
  beforeLeave: () => Promise<unknown>;
}) {
  const [panel, setPanel] = useBrowserState<Panel | null>(null, () => {
    const outcome = new URLSearchParams(window.location.search).get("photos_oauth");
    if (!outcome) return null;
    return outcome === "connected"
      ? { kind: "message", text: c("Google Photos is connected. Press Google Photos again to pick photos.", "已连接 Google 相册。再点一次「Google 相册」即可选照片。", "Google フォトに接続しました。もう一度「Google フォト」を押して写真を選んでください。") }
      : { kind: "message", tone: "error", text: c("Google Photos wasn't connected. Try again.", "未能连接 Google 相册，请重试。", "Google フォトに接続できませんでした。もう一度お試しください。") };
  });
  const [busy, setBusy] = useState(false);
  const stop = useRef<(() => void) | null>(null);

  // Back from signing in: say so once, and tidy the address.
  useEffect(() => {
    const url = new URL(window.location.href);
    const outcome = url.searchParams.get("photos_oauth");
    if (!outcome) return;
    url.searchParams.delete("photos_oauth");
    url.searchParams.delete("reason");
    window.history.replaceState(window.history.state, "", url.pathname + url.search);
  }, []);

  useEffect(() => () => stop.current?.(), []);

  const failed = (error: unknown) => {
    const code = (error as { code?: string }).code;
    if (code === "not_connected" || code === "reauth") setPanel({ kind: "connect", again: code === "reauth" });
    else setPanel({ kind: "message", tone: "error", text: c("Google Photos didn't respond. Try again in a moment.", "Google 相册没有响应，请稍后再试。", "Google フォトが応答しません。しばらくしてからお試しください。") });
  };

  const wait = (session: Started, email?: string) => {
    let active = true, timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = Date.now() + session.timeoutMs;
    stop.current = () => { active = false; if (timer) clearTimeout(timer); };
    setPanel({ kind: "waiting", session, email });
    const tick = (delay: number) => {
      timer = setTimeout(() => {
        if (!active) return;
        if (Date.now() > deadline) { stop.current?.(); setPanel({ kind: "message", text: c("Picking timed out. Press Google Photos to start again.", "选择已超时，请重新点击「Google 相册」。", "時間切れです。もう一度「Google フォト」を押してください。") }); return; }
        googlePhotosApi.poll(extensionId, session.sessionId, room).then((result) => {
          if (!active) return;
          if (!result.done) return tick(result.pollMs);
          stop.current = null;
          const ids = result.media.map((m) => m.id);
          if (ids.length) onPicked(ids);
          const notes = [
            ids.length ? c(`Added ${ids.length} photo${ids.length === 1 ? "" : "s"} from Google Photos.`, `已从 Google 相册添加 ${ids.length} 张照片。`, `Google フォトから${ids.length}枚追加しました。`) : c("No photos were picked.", "没有选择照片。", "写真は選ばれませんでした。"),
            result.skipped ? c(`${result.skipped} left out (videos, or over the 12-photo limit).`, `${result.skipped} 项未添加（视频或超过 12 张上限）。`, `${result.skipped}件は追加しませんでした（動画、または12枚の上限超え）。`) : "",
            result.failed ? c(`${result.failed} couldn't be copied.`, `${result.failed} 张无法复制。`, `${result.failed}枚はコピーできませんでした。`) : "",
          ].filter(Boolean);
          setPanel(ids.length && !result.skipped && !result.failed ? null : { kind: "message", text: notes.join(" "), tone: result.failed ? "error" : undefined });
        }).catch((error) => { if (active) { stop.current = null; failed(error); } });
      }, delay);
    };
    tick(session.pollMs);
  };

  const begin = async () => {
    if (room <= 0) { setPanel({ kind: "message", tone: "error", text: c("An entry holds up to 12 photos.", "一篇日记最多 12 张照片。", "1つの日記に写真は12枚までです。") }); return; }
    stop.current?.();
    setBusy(true);
    try {
      const status = await googlePhotosApi.status(extensionId);
      if (!status.connected || status.reauthRequired) { setPanel({ kind: "connect", again: status.reauthRequired }); return; }
      const session = await googlePhotosApi.start(extensionId, room);
      window.open(session.pickerUri, "_blank", "noopener");
      wait(session, status.email);
    } catch (error) {
      failed(error);
    } finally {
      setBusy(false);
    }
  };

  const cancel = () => {
    if (panel?.kind === "waiting") void googlePhotosApi.cancel(extensionId, panel.session.sessionId).catch(() => undefined);
    stop.current?.();
    stop.current = null;
    setPanel(null);
  };

  return (
    <>
      <button type="button" className="om-button om-button-secondary" onClick={() => void begin()} disabled={busy || panel?.kind === "waiting"}>
        <Images size={15} aria-hidden="true" />{c("Google Photos", "Google 相册", "Google フォト")}
      </button>
      {panel ? (
        <div className={styles.pickerPanel} role="status" aria-live="polite">
          {panel.kind === "connect" ? <>
            <p><strong>{panel.again ? c("Sign in to Google Photos again", "重新登录 Google 相册", "Google フォトに再ログイン") : c("Connect Google Photos", "连接 Google 相册", "Google フォトに接続")}</strong></p>
            <p className={styles.muted}>{c("You'll sign in with Google and come back here. Albarque gets only the photos you pick each time, never your whole library, and keeps its own copies in your data folder.", "你会用 Google 登录后回到这里。Albarque 每次只拿到你选的照片，看不到整个相册，并会在你的数据文件夹里保存副本。", "Google でログインして、ここに戻ります。Albarque が受け取るのは毎回選んだ写真だけで、ライブラリ全体は見えません。写真のコピーはデータフォルダーに保存されます。")}</p>
            <span className={styles.actions}>
              <button type="button" className="om-button om-button-primary" onClick={() => { void beforeLeave().finally(() => window.location.assign(googlePhotosApi.signInHref(slug))); }}>{c("Continue to Google", "前往 Google", "Google へ進む")}</button>
              <button type="button" className="om-button om-button-quiet" onClick={cancel}>{c("Not now", "暂不", "今はしない")}</button>
            </span>
          </> : panel.kind === "waiting" ? <>
            <p><strong>{c(`Pick up to ${room} photo${room === 1 ? "" : "s"} in Google Photos`, `在 Google 相册中最多选 ${room} 张照片`, `Google フォトで${room}枚まで選んでください`)}</strong></p>
            <p className={styles.muted}>{c("It opened in your browser. Press Done there, and the photos appear here.", "已在浏览器中打开。在那里点「完成」，照片就会出现在这里。", "ブラウザで開きました。そこで「完了」を押すと、ここに写真が表示されます。")}</p>
            <span className={styles.actions}>
              <a className="om-button om-button-secondary" href={panel.session.pickerUri} target="_blank" rel="noopener noreferrer">{c("Open Google Photos again", "再次打开 Google 相册", "Google フォトをもう一度開く")}</a>
              <button type="button" className="om-button om-button-quiet" onClick={cancel}>{c("Cancel", "取消", "キャンセル")}</button>
              <button type="button" className={styles.linkButton} onClick={() => { cancel(); void googlePhotosApi.disconnect(extensionId).then(() => setPanel({ kind: "message", text: c("Google Photos is disconnected. Photos already added stay.", "已断开 Google 相册。已添加的照片会保留。", "Google フォトの接続を解除しました。追加済みの写真は残ります。") })).catch(() => undefined); }}>
                {panel.email ? c(`Signed in as ${panel.email}. Disconnect`, `已登录 ${panel.email}。断开连接`, `${panel.email} でログイン中。接続を解除`) : c("Disconnect", "断开连接", "接続を解除")}
              </button>
            </span>
          </> : <>
            <p className={panel.tone === "error" ? styles.error : undefined}>{panel.text}</p>
            <span className={styles.actions}><button type="button" className="om-button om-button-quiet" onClick={() => setPanel(null)}>{c("OK", "好", "OK")}</button></span>
          </>}
        </div>
      ) : null}
    </>
  );
}
