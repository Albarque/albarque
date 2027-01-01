"use client";
import { useEffect, useRef, useState } from "react";
import { Mic, Square, X } from "lucide-react";
import { onWindowPutAway } from "@/lib/window-put-away";
import type { Copy } from "../copy";
import { stayOpen } from "../Lock";
import styles from "./journal.module.css";
const MAX_SECONDS = 300;
const RATE = 16_000;
const base = (id: string) => `/api/extensions/${encodeURIComponent(id)}`;
const available = new Map<string, Promise<boolean>>();
function voiceAvailable(extensionId: string) {
  if (!available.has(extensionId)) {
    available.set(extensionId, fetch(`${base(extensionId)}/voice`, { cache: "no-store" }).then((r) => r.ok ? r.json() : { voice: false })
      .then((b: { voice?: boolean }) => b.voice === true).catch(() => false)
      // Only a yes is kept: someone sent to Settings by a no comes back expecting it to work.
      .then((yes) => { if (!yes) available.delete(extensionId); return yes; }));
  }
  return available.get(extensionId)!;
}
/** A recording as 16 kHz mono 16-bit WAV: small, and every speech service takes it. */
export async function toWav(recording: Blob): Promise<Blob> {
  const decoder = new AudioContext();
  try {
    const decoded = await decoder.decodeAudioData(await recording.arrayBuffer());
    const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * RATE)), RATE);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    return wavOf((await offline.startRendering()).getChannelData(0), RATE);
  } finally {
    void decoder.close();
  }
}
export function wavOf(samples: Float32Array, rate: number) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const ascii = (at: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)); };
  ascii(0, "RIFF"); view.setUint32(4, 36 + samples.length * 2, true); ascii(8, "WAVE");
  ascii(12, "fmt "); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  ascii(36, "data"); view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
  return new Blob([buffer], { type: "audio/wav" });
}
/**
 * Speak an entry: records up to five minutes, then the user's AI provider writes it
 * down and the words join the page. The recording itself is never kept. The
 * microphone is on only while the controls are on screen: once they go, what
 * was said so far is written down.
 */
export function VoiceButton({ extensionId, locale, copy: c, onText, onLocked }: {
  extensionId: string; locale: string; copy: Copy; onText: (text: string) => void;
  /** The pages were locked before the words were written down. Resolves once they are open, to whether the words still have a place. */
  onLocked?: () => Promise<boolean>;
}) {
  const [state, setState] = useState<"idle" | "recording" | "writing">("idle");
  const [seconds, setSeconds] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const cancelled = useRef(false), opening = useRef(false), gone = useRef(false), putAway = useRef(0);
  const controls = useRef<HTMLButtonElement & HTMLSpanElement>(null);
  const seen = () => !gone.current && controls.current?.checkVisibility?.() !== false;

  useEffect(() => { gone.current = false; return () => { gone.current = true; recorder.current?.stop(); }; }, []);
  // Closing the desktop window counts as leaving too, though it stays loaded behind the tray.
  useEffect(() => onWindowPutAway(() => { putAway.current += 1; recorder.current?.stop(); }), []);
  useEffect(() => {
    if (state !== "recording") return;
    const started = Date.now();
    const tick = window.setInterval(() => {
      const s = Math.floor((Date.now() - started) / 1000);
      setSeconds(s);
      // Speaking is using the page, though no key is pressed.
      stayOpen();
      if (s >= MAX_SECONDS || !seen()) recorder.current?.stop();
    }, 250);
    return () => window.clearInterval(tick);
  }, [state]);

  const listen = async () => {
    setProblem(null);
    const asked = putAway.current, wanted = () => seen() && asked === putAway.current;
    const able = await voiceAvailable(extensionId);
    if (!wanted()) return;
    if (!able) {
      setProblem(c("Voice entries need OpenAI, Google, Groq or Mistral as your AI provider (Settings › AI).", "语音日记需要在“设置 › AI”里使用 OpenAI、Google、Groq 或 Mistral。", "音声の日記には、設定 › AI で OpenAI、Google、Groq、Mistral のいずれかが必要です。"));
      return;
    }
    let stream: MediaStream | undefined, media: MediaRecorder;
    const off = () => stream?.getTracks().forEach((t) => t.stop());
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      // Allowing it can take a while, and by now there may be nothing on screen to stop it with.
      if (!wanted()) { off(); return; }
      media = new MediaRecorder(stream);
      media.start(1000);
    } catch {
      off();
      setProblem(c("Albarque couldn't use the microphone. Check that it's allowed in your system settings.", "无法使用麦克风，请在系统设置中允许。", "マイクを使えませんでした。システム設定で許可されているか確認してください。"));
      return;
    }
    const chunks: Blob[] = [];
    recorder.current = media;
    cancelled.current = false;
    media.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    media.onstop = async () => {
      off();
      recorder.current = null;
      if (cancelled.current || !chunks.length) { setState("idle"); return; }
      setState("writing");
      try {
        const wav = await toWav(new Blob(chunks, { type: media.mimeType }));
        const send = () => fetch(`${base(extensionId)}/voice?locale=${encodeURIComponent(locale)}`, { method: "POST", headers: { "Content-Type": "audio/wav" }, body: wav });
        let response = await send();
        while (response.status === 423 && await onLocked?.()) response = await send();
        const body = await response.json().catch(() => ({})) as { text?: string };
        if (!response.ok) throw new Error(String(response.status));
        if (body.text) onText(body.text);
        else setProblem(c("Nothing was heard. Try again a little closer to the microphone.", "没有听到内容，请靠近麦克风再试一次。", "何も聞き取れませんでした。マイクに近づいてもう一度お試しください。"));
      } catch {
        setProblem(c("Your AI provider couldn't write this down. Try again in a moment.", "AI 服务商暂时无法转写，请稍后再试。", "AI プロバイダーが書き起こせませんでした。少し待ってからお試しください。"));
      } finally {
        setState("idle");
      }
    };
    setSeconds(0);
    setState("recording");
  };
  /** One microphone at a time, however often the button is pressed while it opens. */
  const start = async () => {
    if (opening.current || recorder.current) return;
    opening.current = true;
    await listen().finally(() => { opening.current = false; });
  };
  const stop = (cancel = false) => { cancelled.current = cancel; recorder.current?.stop(); };
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

  return (
    <>
      {state === "recording" ? (
        <span ref={controls} className={styles.voice} role="status">
          <span className={styles.voiceDot} aria-hidden="true" />
          <span>{c(`Listening ${clock}`, `正在听 ${clock}`, `録音中 ${clock}`)}</span>
          <button type="button" className="om-button om-button-primary" onClick={() => stop()}><Square size={13} aria-hidden="true" />{c("Done", "说完了", "完了")}</button>
          <button type="button" className="om-button om-button-quiet" onClick={() => stop(true)} aria-label={c("Cancel recording", "取消录音", "録音をやめる")}><X size={14} aria-hidden="true" /></button>
        </span>
      ) : (
        <button ref={controls} type="button" className={styles.tool} data-wide="" disabled={state === "writing"} onClick={() => void start()}
          title={c("Speak your entry. Your AI provider writes it down; the recording isn't kept.", "说出你的日记，由 AI 服务商转成文字；录音不会保存。", "話した日記を AI プロバイダーが文字にします。録音は保存されません。")}>
          <Mic size={15} aria-hidden="true" />{state === "writing" ? c("Writing it down…", "正在转成文字…", "文字にしています…") : c("Speak", "语音", "話す")}
        </button>
      )}
      {problem ? <p className={styles.voiceProblem} role="alert">{problem}</p> : null}
    </>
  );
}
