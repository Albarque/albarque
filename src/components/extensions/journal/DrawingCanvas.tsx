"use client";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Eraser, Highlighter, PenLine, Trash2, Undo2, X } from "lucide-react";
import type { Copy } from "../copy";
import styles from "./journal.module.css";
const WIDTH = 1200, HEIGHT = 900;
const COLOURS = ["#1f2328", "#d1495b", "#edae49", "#3d9970", "#2e86de", "#8e6cc9"];
const SIZES = [3, 6, 12];
type Tool = "pen" | "highlighter" | "eraser";
/**
 * A page to draw on with a pen, a highlighter and an eraser. Works with a
 * mouse, a pen or a finger. Saves a PNG the diary keeps like a photo.
 */
export function DrawingCanvas({ copy, onSave, onClose }: { copy: Copy; onSave: (png: Blob) => Promise<void> | void; onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const history = useRef<ImageData[]>([]);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [tool, setTool] = useState<Tool>("pen");
  const [colour, setColour] = useState(COLOURS[0]);
  const [size, setSize] = useState(SIZES[1]);
  const [drawn, setDrawn] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const context = canvasRef.current?.getContext("2d");
    if (!context) return;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, WIDTH, HEIGHT);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const point = (event: PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: ((event.clientX - rect.left) / rect.width) * WIDTH, y: ((event.clientY - rect.top) / rect.height) * HEIGHT };
  };
  const stroke = (from: { x: number; y: number }, to: { x: number; y: number }, pressure: number) => {
    const context = canvasRef.current!.getContext("2d")!;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.globalCompositeOperation = "source-over";
    context.globalAlpha = tool === "highlighter" ? 0.3 : 1;
    context.strokeStyle = tool === "eraser" ? "#ffffff" : colour;
    const width = tool === "highlighter" ? size * 3 : tool === "eraser" ? size * 4 : size;
    context.lineWidth = width * (pressure > 0 && pressure !== 0.5 ? 0.5 + pressure : 1);
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x, to.y);
    context.stroke();
    context.globalAlpha = 1;
  };
  const down = (event: PointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    const context = canvasRef.current!.getContext("2d")!;
    history.current = [...history.current.slice(-19), context.getImageData(0, 0, WIDTH, HEIGHT)];
    last.current = point(event);
    stroke(last.current, last.current, event.pressure);
    setDrawn(true);
  };
  const move = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!last.current) return;
    const next = point(event);
    stroke(last.current, next, event.pressure);
    last.current = next;
  };
  const up = () => { last.current = null; };
  const undo = () => {
    const previous = history.current.pop();
    if (previous) canvasRef.current!.getContext("2d")!.putImageData(previous, 0, 0);
    if (!history.current.length) setDrawn(false);
  };
  const clear = () => {
    const context = canvasRef.current!.getContext("2d")!;
    history.current = [...history.current.slice(-19), context.getImageData(0, 0, WIDTH, HEIGHT)];
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, WIDTH, HEIGHT);
  };
  const save = () => {
    setSaving(true);
    canvasRef.current!.toBlob(async (blob) => {
      try { if (blob) await onSave(blob); } finally { setSaving(false); }
    }, "image/png");
  };

  const toolButton = (value: Tool, label: string, Icon: typeof PenLine) => (
    <button type="button" className={styles.toolButton} aria-pressed={tool === value} title={label} aria-label={label} onClick={() => setTool(value)}><Icon size={16} aria-hidden="true" /></button>
  );

  return (
    <div className={styles.overlay} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={styles.drawSheet} role="dialog" aria-modal="true" aria-label={copy("Draw", "画画", "絵を描く")}>
        <div className={styles.drawBar}>
          {toolButton("pen", copy("Pen", "笔", "ペン"), PenLine)}
          {toolButton("highlighter", copy("Highlighter", "荧光笔", "蛍光ペン"), Highlighter)}
          {toolButton("eraser", copy("Eraser", "橡皮擦", "消しゴム"), Eraser)}
          <span className={styles.toolGap} />
          {COLOURS.map((c) => (
            <button key={c} type="button" className={styles.swatch} style={{ background: c }} aria-pressed={colour === c && tool !== "eraser"} aria-label={c} onClick={() => { setColour(c); if (tool === "eraser") setTool("pen"); }} />
          ))}
          <span className={styles.toolGap} />
          {SIZES.map((s) => (
            <button key={s} type="button" className={styles.toolButton} aria-pressed={size === s} aria-label={copy(`Size ${s}`, `粗细 ${s}`, `太さ ${s}`)} onClick={() => setSize(s)}>
              <span className={styles.sizeDot} style={{ inlineSize: s + 2, blockSize: s + 2 }} />
            </button>
          ))}
          <span className={styles.toolGap} />
          <button type="button" className={styles.toolButton} title={copy("Undo", "撤销", "元に戻す")} aria-label={copy("Undo", "撤销", "元に戻す")} onClick={undo}><Undo2 size={16} aria-hidden="true" /></button>
          <button type="button" className={styles.toolButton} title={copy("Clear", "清空", "クリア")} aria-label={copy("Clear", "清空", "クリア")} onClick={clear}><Trash2 size={16} aria-hidden="true" /></button>
          <button type="button" className={`${styles.toolButton} ${styles.drawClose}`} aria-label={copy("Close", "关闭", "閉じる")} onClick={onClose}><X size={16} aria-hidden="true" /></button>
        </div>
        <canvas ref={canvasRef} width={WIDTH} height={HEIGHT} className={styles.canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
        <div className={styles.drawFoot}>
          <button type="button" className="om-button om-button-secondary" onClick={onClose}>{copy("Cancel", "取消", "キャンセル")}</button>
          <button type="button" className="om-button om-button-primary" disabled={!drawn || saving} onClick={save}>{saving ? copy("Adding…", "添加中…", "追加中…") : copy("Add to entry", "加入日记", "日記に追加")}</button>
        </div>
      </div>
    </div>
  );
}
