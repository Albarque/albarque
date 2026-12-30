"use client";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Eraser, Highlighter, PenLine, Trash2, Undo2 } from "lucide-react";
import type { Copy } from "../copy";
import { Dialog } from "./Dialog";
import styles from "./journal.module.css";
const WIDTH = 1200, HEIGHT = 900;
const COLOURS = [
  { value: "#1f2328", name: ["Black", "黑色", "黒"] }, { value: "#d1495b", name: ["Red", "红色", "赤"] }, { value: "#edae49", name: ["Yellow", "黄色", "黄"] },
  { value: "#3d9970", name: ["Green", "绿色", "緑"] }, { value: "#2e86de", name: ["Blue", "蓝色", "青"] }, { value: "#8e6cc9", name: ["Purple", "紫色", "紫"] },
] as const;
const SIZES = [3, 6, 12];
type Tool = "pen" | "highlighter" | "eraser";
/**
 * A page to draw on with a pen, a highlighter and an eraser. Works with a
 * mouse, a pen or a finger. Saves a PNG the diary keeps like a photo. `onSave`
 * resolves to whether it was kept, or to why not, and closing asks first when there are strokes.
 */
export function DrawingCanvas({ copy, onSave, onClose }: { copy: Copy; onSave: (png: Blob) => Promise<boolean | string>; onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const history = useRef<{ image: ImageData; drawn: boolean }[]>([]);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [tool, setTool] = useState<Tool>("pen");
  const [colour, setColour] = useState<string>(COLOURS[0].value);
  const [size, setSize] = useState(SIZES[1]);
  const [drawn, setDrawn] = useState(false);
  const [saving, setSaving] = useState(false);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const context = canvasRef.current?.getContext("2d");
    if (!context) return;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, WIDTH, HEIGHT);
  }, []);
  const close = () => { if (drawn) setAsking(true); else onClose(); };
  /** Remember the page as it is, for Undo. */
  const remember = (context: CanvasRenderingContext2D) => { history.current = [...history.current.slice(-19), { image: context.getImageData(0, 0, WIDTH, HEIGHT), drawn }]; };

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
  // A drawing on its way to the entry stays as it was sent.
  const down = (event: PointerEvent<HTMLCanvasElement>) => {
    if (saving) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const context = canvasRef.current!.getContext("2d")!;
    remember(context);
    setAsking(false);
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
    if (saving) return;
    const previous = history.current.pop();
    if (!previous) return;
    canvasRef.current!.getContext("2d")!.putImageData(previous.image, 0, 0);
    setDrawn(previous.drawn);
  };
  const clear = () => {
    if (saving) return;
    const context = canvasRef.current!.getContext("2d")!;
    remember(context);
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, WIDTH, HEIGHT);
    setDrawn(false);
  };
  const save = () => {
    setSaving(true);
    setProblem(null);
    const failed = copy("The drawing couldn't be added. Try again.", "无法添加这幅画，请重试。", "絵を追加できませんでした。もう一度お試しください。");
    canvasRef.current!.toBlob(async (blob) => {
      const kept = blob ? await onSave(blob).catch(() => false) : false;
      setSaving(false);
      setProblem(kept === true ? null : kept || failed);
    }, "image/png");
  };

  const toolButton = (value: Tool, label: string, Icon: typeof PenLine) => (
    <button type="button" className={styles.tool} aria-pressed={tool === value} title={label} aria-label={label} onClick={() => setTool(value)}><Icon size={16} aria-hidden="true" /></button>
  );

  return (
    <Dialog label={copy("Draw", "画画", "絵を描く")} className={styles.drawing} onClose={close}>
      <div className={styles.drawBar} onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); } }}>
        {toolButton("pen", copy("Pen", "笔", "ペン"), PenLine)}
        {toolButton("highlighter", copy("Highlighter", "荧光笔", "蛍光ペン"), Highlighter)}
        {toolButton("eraser", copy("Eraser", "橡皮擦", "消しゴム"), Eraser)}
        <span className={styles.rule} />
        {COLOURS.map(({ value, name }) => (
          <button key={value} type="button" className={styles.colour} style={{ background: value }} aria-pressed={colour === value && tool !== "eraser"} title={copy(name[0], name[1], name[2])} aria-label={copy(name[0], name[1], name[2])} onClick={() => { setColour(value); if (tool === "eraser") setTool("pen"); }} />
        ))}
        <span className={styles.rule} />
        {SIZES.map((s, i) => {
          const label = [copy("Thin", "细", "細い"), copy("Medium", "中", "ふつう"), copy("Thick", "粗", "太い")][i];
          return (
            <button key={s} type="button" className={styles.tool} aria-pressed={size === s} title={label} aria-label={label} onClick={() => setSize(s)}>
              <span className={styles.sizeDot} style={{ inlineSize: s + 2, blockSize: s + 2 }} />
            </button>
          );
        })}
        <span className={styles.rule} />
        <button type="button" className={styles.tool} title={copy("Undo", "撤销", "元に戻す")} aria-label={copy("Undo", "撤销", "元に戻す")} onClick={undo}><Undo2 size={16} aria-hidden="true" /></button>
        <button type="button" className={styles.tool} title={copy("Clear", "清空", "クリア")} aria-label={copy("Clear", "清空", "クリア")} onClick={clear}><Trash2 size={16} aria-hidden="true" /></button>
      </div>
      <canvas ref={canvasRef} width={WIDTH} height={HEIGHT} className={styles.canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
      <div className={styles.drawFoot}>
        {asking ? (
          <>
            <span role="alert">{copy("Throw this drawing away?", "放弃这幅画？", "この絵を破棄しますか？")}</span>
            <button type="button" className="om-button om-button-danger" onClick={onClose}>{copy("Throw away", "放弃", "破棄")}</button>
            <button type="button" className="om-button om-button-secondary" autoFocus onClick={() => setAsking(false)}>{copy("Keep drawing", "继续画", "描き続ける")}</button>
          </>
        ) : (
          <>
            {problem ? <span className={styles.error} role="alert">{problem}</span> : null}
            <button type="button" className="om-button om-button-secondary" onClick={close}>{copy("Cancel", "取消", "キャンセル")}</button>
            <button type="button" className="om-button om-button-primary" disabled={!drawn || saving} onClick={save}>{saving ? copy("Adding…", "添加中…", "追加中…") : copy("Add to entry", "加入日记", "日記に追加")}</button>
          </>
        )}
      </div>
    </Dialog>
  );
}
