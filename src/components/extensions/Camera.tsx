"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import { onWindowPutAway } from "@/lib/window-put-away";
import type { Copy } from "./copy";
import { Dialog } from "./journal/Dialog";
import styles from "./camera.module.css";
const MAX_SIDE = 2048;
/** The picture on screen now, as a JPEG no larger than a photo is kept. */
function still(video: HTMLVideoElement): Promise<Blob | null> {
  const scale = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
  return new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.9));
}
/** Shows the camera and takes one picture. The camera is on only while this is open and can be seen. */
function CameraDialog({ copy, onPhoto, onClose }: { copy: Copy; onPhoto: (photo: File) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<"starting" | "ready" | "failed">("starting");
  useEffect(() => {
    let stream: MediaStream | undefined, gone = false;
    navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "environment", width: { ideal: 1920 } } }).then(async (opened) => {
      stream = opened;
      if (gone || !video.current) { stop(); return; }
      video.current.srcObject = opened;
      await video.current.play();
      if (!gone) setState("ready");
    }).catch(() => { if (!gone) setState("failed"); });
    const stop = () => stream?.getTracks().forEach((track) => track.stop());
    return () => { gone = true; stop(); };
  }, []);
  useEffect(() => onWindowPutAway(onClose), [onClose]);
  const take = async () => {
    const photo = video.current && await still(video.current);
    if (!photo) { setState("failed"); return; }
    onPhoto(new File([photo], "photo.jpg", { type: "image/jpeg" }));
    onClose();
  };
  return (
    <Dialog label={copy("Take a photo", "拍照", "写真を撮る")} className={styles.dialog} onClose={onClose}>
      {state === "failed" ? <p role="alert">{copy("The camera couldn't be opened. Check that one is connected and that your system lets Albarque use it.", "无法打开相机。请检查是否已连接，并在系统设置中允许 Albarque 使用。", "カメラを開けませんでした。接続と、システム設定で Albarque に許可されているかを確認してください。")}</p>
        : <video ref={video} className={styles.video} muted playsInline aria-label={copy("What the camera sees", "相机画面", "カメラの映像")} />}
      <div className={styles.actions}>
        <button type="button" className="om-button om-button-secondary" onClick={onClose}>{copy("Cancel", "取消", "キャンセル")}</button>
        {state === "failed" ? null : <button type="button" className="om-button om-button-primary" disabled={state !== "ready"} onClick={() => void take()}><Camera size={15} aria-hidden="true" />{copy("Take photo", "拍照", "撮影")}</button>}
      </div>
    </Dialog>
  );
}
/** A button that takes a picture. Where a page can't show the camera itself, the phone's own camera opens. */
export function CameraButton({ copy, className, disabled, label = true, onPhoto }: { copy: Copy; className?: string; disabled?: boolean; label?: boolean; onPhoto: (photo: File) => void }) {
  const [open, setOpen] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const name = copy("Take photo", "拍照", "写真を撮る");
  return <>
    <input ref={file} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { const photo = e.target.files?.[0]; e.target.value = ""; if (photo) onPhoto(photo); }} />
    <button type="button" className={className} disabled={disabled} data-wide={label ? "" : undefined} aria-label={label ? undefined : name} title={label ? undefined : name}
      onClick={() => { if ("mediaDevices" in navigator) setOpen(true); else file.current?.click(); }}><Camera size={16} aria-hidden="true" />{label ? <span>{name}</span> : null}</button>
    {open ? <CameraDialog copy={copy} onPhoto={onPhoto} onClose={close} /> : null}
  </>;
}
