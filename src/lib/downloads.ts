export type DownloadState = "downloading" | "saving" | "completed" | "handed-off" | "cancelled" | "failed";
export type DownloadItem = {
  id: string; filename: string; state: DownloadState; received: number; total?: number;
  native?: boolean; retryable?: boolean; url?: string; source?: string; error?: string; previewable?: boolean;
};
export type DownloadWriter = { write: (chunk: Uint8Array) => Promise<void>; close: () => Promise<void>; abort: () => Promise<void> };
export type DownloadHandle = { readonly name?: string; createWritable: () => Promise<DownloadWriter>; getFile: () => Promise<File> };
export type SavePicker = (options: { suggestedName: string; id: string; startIn: "downloads" }) => Promise<DownloadHandle>;
export type DesktopBridge = {
  postMessage: (message: unknown) => void;
  addEventListener: (name: "message", callback: (event: MessageEvent) => void) => void;
  removeEventListener: (name: "message", callback: (event: MessageEvent) => void) => void;
};
export function desktopDownloadBridge(): DesktopBridge | undefined {
  if (typeof window === "undefined" || !/\bAlbarqueDownloads\/1\b/.test(navigator.userAgent)) return;
  return (window as Window & { chrome?: { webview?: DesktopBridge } }).chrome?.webview;
}
export function safeDownloadName(name: string) {
  return name.replace(/[<>:"/\\|?*\x00-\x1f\x7f]/g, "_") || "attachment";
}
export function downloadPercent(item: Pick<DownloadItem, "received" | "total" | "state">) {
  if (!item.total || item.total <= 0) return undefined;
  return Math.min(item.state === "completed" ? 100 : 99, Math.floor(item.received / item.total * 100));
}
/** Resolves only after the destination is closed. Failed writes never report completion. */
export async function streamDownload(response: Response, writer: DownloadWriter, signal: AbortSignal, onProgress: (received: number, total?: number) => void, beforeClose?: () => void) {
  if (!response.ok || !response.body) { await writer.abort().catch(() => {}); throw new Error("Download unavailable"); }
  // Fetch exposes decoded bytes; Content-Length describes the encoded body.
  const encoding = response.headers.get("Content-Encoding")?.trim().toLowerCase();
  const total = !encoding || encoding === "identity" ? Number(response.headers.get("Content-Length")) || undefined : undefined;
  const reader = response.body.getReader();
  let received = 0, reportedAt = 0;
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
      const chunk = await reader.read();
      if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
      if (chunk.done) break;
      await writer.write(chunk.value);
      received += chunk.value.byteLength;
      if (Date.now() - reportedAt >= 100) { onProgress(received, total); reportedAt = Date.now(); }
    }
    if (total && received !== total) throw new Error("Incomplete download");
    if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
    onProgress(received, total);
    beforeClose?.();
    await writer.close();
    if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
  } catch (error) {
    await reader.cancel().catch(() => {});
    await writer.abort().catch(() => {});
    throw error;
  } finally { signal.removeEventListener("abort", cancel); reader.releaseLock(); }
}
/** Browser previews are inert DOM content, never a navigation to downloaded bytes. */
export async function browserDownloadPreview(file: File): Promise<{ kind: "image" | "text"; mime: string } | undefined> {
  const mime = file.type.toLowerCase().split(";")[0].trim();
  const extension = file.name.toLowerCase().split(".").pop();
  if (mime === "text/plain" && extension === "txt" && file.size <= 2 * 1024 * 1024) return { kind: "text", mime };
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (mime === "image/png" && extension === "png" && [137,80,78,71,13,10,26,10].every((byte, i) => bytes[i] === byte)) return { kind: "image", mime };
  if (mime === "image/jpeg" && ["jpg", "jpeg"].includes(extension ?? "") && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return { kind: "image", mime };
  if (mime === "image/webp" && extension === "webp" && [82,73,70,70].every((byte, i) => bytes[i] === byte) && [87,69,66,80].every((byte, i) => bytes[i + 8] === byte)) return { kind: "image", mime };
  return undefined;
}
