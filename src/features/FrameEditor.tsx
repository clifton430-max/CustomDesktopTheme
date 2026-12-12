import {
  ArrowClockwise, ArrowCounterClockwise, ArrowLeft, ArrowRight, ArrowsOutCardinal, Copy, Eraser, Eyedropper, PaintBucket, PencilSimple, Plus, Trash, type Icon,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as Press } from "react";
import { blank, colorsIn, dab, fill, fit, fromHex, line, moved, newId, strip, tight, toHex, type Frame, type Size } from "../character/pixels";
import { Button, Group, IconButton, Slider, Toggle } from "../design/ui";
import { api, type Clip } from "../lib/api";
import { attempt, flushAll, keepAsset } from "../store";
import { typing } from "./useHistory";

type Tool = "pencil" | "eraser" | "fill" | "picker" | "move";
const TOOLS: { tool: Tool; label: string; key: string; icon: Icon }[] = [
  { tool: "pencil", label: "Pencil", key: "b", icon: PencilSimple }, { tool: "eraser", label: "Eraser", key: "e", icon: Eraser },
  { tool: "fill", label: "Fill", key: "g", icon: PaintBucket }, { tool: "picker", label: "Pick a color", key: "i", icon: Eyedropper },
  { tool: "move", label: "Move the whole frame", key: "v", icon: ArrowsOutCardinal },
];
/** Room added around the sprite so there is space to draw a raised arm or a hat. */
const ROOM = 10;
const MAX_FRAMES = 60;

/** Edits one animation's frames. Work is kept as you go; Cancel puts back what was there before. */
export function FrameEditor({ clip, pixels, size: original, onClip, onClose }: {
  clip: Clip; pixels: Uint8ClampedArray[]; size: Size; onClip: (c: Clip) => void; onClose: () => void;
}) {
  const size = useMemo<Size>(() => ({ w: original.w + ROOM * 2, h: original.h + ROOM }), [original]);
  const [frames, setFrames] = useState<Frame[]>(() => pixels.map((p, i) => ({ id: newId(), pixels: fit(p, original, size), hold: clip.drawn?.holds[i] ?? 1 })));
  const [at, setAt] = useState(0);
  const [tool, setTool] = useState<Tool>("pencil");
  const [brush, setBrush] = useState(1);
  const [palette, setPalette] = useState(() => colorsIn(pixels));
  const [color, setColor] = useState(palette[0] ?? "#000000");
  const [onion, setOnion] = useState(true);
  const [grid, setGrid] = useState(true);
  const [zoom, setZoom] = useState<number | null>(null);
  const [fitted, setFitted] = useState(6);
  const past = useRef<Frame[][]>([]), future = useRef<Frame[][]>([]);
  const canvas = useRef<HTMLCanvasElement>(null), ghost = useRef<HTMLCanvasElement>(null), room = useRef<HTMLDivElement>(null);
  const index = Math.min(at, frames.length - 1), frame = frames[index];
  const scale = zoom ?? fitted;

  // ---------- keeping the work ----------
  const start = useRef(clip); // for Cancel
  const kept = useRef(clip.drawn?.assetId ?? null);
  const dirty = useRef(false), live = useRef(frames), saving = useRef(Promise.resolve());
  live.current = frames;
  const drop = (id: string | null) => { if (id && id !== start.current.drawn?.assetId) void api.deleteAsset(id).catch(() => {}); };
  const save = useCallback(() => {
    saving.current = saving.current.then(async () => {
      if (!dirty.current) return;
      dirty.current = false;
      const now = live.current, all = now.map((f) => f.pixels), small = tight(all, size);
      const done = await attempt(async () => {
        const asset = await api.keepFrames(start.current.name, strip(all.map((p) => fit(p, size, small)), small));
        keepAsset(asset);
        onClip({ ...start.current, frames: now.length, drawn: { assetId: asset.id, holds: now.map((f) => f.hold) } });
        await flushAll();
        drop(kept.current);
        kept.current = asset.id;
        return true;
      });
      if (!done) dirty.current = true;
    });
    return saving.current;
  }, [size, onClip]);
  useEffect(() => {
    if (!dirty.current) return;
    const t = setTimeout(() => void save(), 2500);
    return () => clearTimeout(t);
  }, [frames, save]);
  useEffect(() => () => { void save(); }, [save]); // leaving the screen counts as keeping

  const commit = (next: Frame[]) => { past.current = [...past.current.slice(-100), live.current]; future.current = []; dirty.current = true; setFrames(next); };
  const step = (from: typeof past, to: typeof past) => {
    const target = from.current.at(-1);
    if (!target) return;
    from.current = from.current.slice(0, -1);
    to.current = [...to.current, live.current];
    dirty.current = true;
    setFrames(target);
  };
  async function cancel() {
    dirty.current = false;
    await saving.current;
    if (kept.current !== (start.current.drawn?.assetId ?? null)) { onClip(start.current); await flushAll(); drop(kept.current); }
    onClose();
  }

  // ---------- drawing ----------
  const paint = useCallback((p: Uint8ClampedArray) => canvas.current?.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(p), size.w, size.h), 0, 0), [size]);
  useEffect(() => paint(frame.pixels), [frame.pixels, paint]);
  useEffect(() => {
    const c = ghost.current?.getContext("2d");
    if (!c) return;
    c.clearRect(0, 0, size.w, size.h);
    const before = onion && frames.length > 1 ? frames[(index - 1 + frames.length) % frames.length] : null;
    if (before) c.putImageData(new ImageData(new Uint8ClampedArray(before.pixels), size.w, size.h), 0, 0);
  }, [frames, index, onion, size]);
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setFitted(Math.max(1, Math.floor(Math.min(e.contentRect.width / size.w, e.contentRect.height / size.h)))));
    watch.observe(room.current!);
    return () => watch.disconnect();
  }, [size]);

  const replace = (p: Uint8ClampedArray) => commit(live.current.map((f, i) => (i === index ? { ...f, pixels: p } : f)));
  function press(e: Press<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    const box = canvas.current!.getBoundingClientRect();
    const spot = (m: { clientX: number; clientY: number }) => [Math.floor((m.clientX - box.left) / scale), Math.floor((m.clientY - box.top) / scale)] as const;
    const [x, y] = spot(e), doing: Tool = e.altKey ? "picker" : tool, rgb = fromHex(color);
    if (doing === "picker") {
      const i = (y * size.w + x) * 4;
      if (x >= 0 && y >= 0 && x < size.w && y < size.h && frame.pixels[i + 3]) setColor(toHex([frame.pixels[i], frame.pixels[i + 1], frame.pixels[i + 2]]));
      return;
    }
    if (doing === "fill") {
      const p = new Uint8ClampedArray(frame.pixels);
      fill(p, size, x, y, rgb);
      replace(p);
      return;
    }
    let work = new Uint8ClampedArray(frame.pixels), last = [x, y] as const;
    const ink = doing === "eraser" ? null : rgb;
    if (doing !== "move") { dab(work, size, x, y, brush, ink); paint(work); }
    const move = (m: PointerEvent) => {
      const [nx, ny] = spot(m);
      if (doing === "move") work = moved(frame.pixels, size, nx - x, ny - y) as typeof work;
      else line(last[0], last[1], nx, ny, (px, py) => dab(work, size, px, py, brush, ink));
      last = [nx, ny];
      paint(work);
    };
    const up = () => {
      removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up);
      if (doing !== "move" || last[0] !== x || last[1] !== y) replace(work);
    };
    addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", up);
  }

  // ---------- frames ----------
  const add = (pixels: Uint8ClampedArray) => { const n = [...frames]; n.splice(index + 1, 0, { id: newId(), pixels, hold: 1 }); commit(n); setAt(index + 1); };
  const remove = () => { commit(frames.filter((_, i) => i !== index)); setAt(Math.max(0, index - 1)); };
  const shift = (by: 1 | -1) => { const to = index + by, n = [...frames]; [n[index], n[to]] = [n[to], n[index]]; commit(n); setAt(to); };
  const full = frames.length >= MAX_FRAMES;

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (typing(e)) return;
      const k = e.key.toLowerCase();
      if (e.metaKey || e.ctrlKey) {
        if (k === "z") { e.preventDefault(); if (e.shiftKey) step(future, past); else step(past, future); }
        return;
      }
      const t = TOOLS.find((x) => x.key === k);
      if (t) setTool(t.tool);
      if (k === "[") setBrush((b) => Math.max(1, b - 1));
      if (k === "]") setBrush((b) => Math.min(8, b + 1));
      if (k === "," || k === "arrowleft") setAt((index - 1 + frames.length) % frames.length);
      if (k === "." || k === "arrowright") setAt((index + 1) % frames.length);
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  });

  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-14 shrink-0 items-center gap-1 px-4">
          <h1 className="mr-3 truncate text-2xl">{clip.name}</h1>
          <IconButton label="Undo" disabled={!past.current.length} onClick={() => step(past, future)}><ArrowCounterClockwise size={18} /></IconButton>
          <IconButton label="Redo" disabled={!future.current.length} onClick={() => step(future, past)}><ArrowClockwise size={18} /></IconButton>
          <span className="flex-1" />
          <Button look="quiet" onClick={() => void cancel()}>Cancel</Button>
          <Button look="primary" onClick={() => void save().then(onClose)}>Done</Button>
        </div>
        <div className="flex min-h-0 flex-1 gap-3 px-4">
          <div className="flex flex-col gap-1" role="radiogroup" aria-label="Tools">
            {TOOLS.map(({ tool: t, label, key, icon: Sign }) => (
              <IconButton key={t} role="radio" aria-checked={tool === t} label={`${label} (${key.toUpperCase()})`} onClick={() => setTool(t)} className={`size-10 ${tool === t ? "bg-accent text-on-accent hover:bg-accent hover:text-on-accent" : ""}`}><Sign size={20} /></IconButton>
            ))}
          </div>
          <div ref={room} className="grid min-w-0 flex-1 place-items-center overflow-auto rounded-ui bg-ground">
            <div onPointerDown={press} role="img" aria-label={`Frame ${index + 1}`} className={`checker relative touch-none ${tool === "move" ? "cursor-move" : "cursor-crosshair"}`} style={{ width: size.w * scale, height: size.h * scale, backgroundSize: `${scale * 8}px ${scale * 8}px` }}>
              <canvas ref={ghost} width={size.w} height={size.h} className="absolute inset-0 size-full opacity-25" style={{ imageRendering: "pixelated" }} />
              <canvas ref={canvas} width={size.w} height={size.h} className="absolute inset-0 size-full" style={{ imageRendering: "pixelated" }} />
              {grid && scale >= 5 && <div className="pointer-events-none absolute inset-0 opacity-20" style={{ backgroundImage: "linear-gradient(to right, var(--muted) 1px, transparent 1px), linear-gradient(to bottom, var(--muted) 1px, transparent 1px)", backgroundSize: `${scale}px ${scale}px` }} />}
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 p-4">
          <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto p-1" role="listbox" aria-label="Frames">
            {frames.map((f, i) => (
              <button key={f.id} role="option" aria-selected={i === index} aria-label={`Frame ${i + 1}`} onClick={() => setAt(i)} className={`checker relative h-20 shrink-0 overflow-hidden rounded-ui ${i === index ? "outline-2 outline-accent" : ""}`}>
                <Thumb pixels={f.pixels} size={size} />
                {f.hold > 1 && <span className="absolute right-1 bottom-0.5 text-sm">×{f.hold}</span>}
              </button>
            ))}
          </div>
          <IconButton label="Move frame earlier" disabled={index === 0} onClick={() => shift(-1)}><ArrowLeft size={17} /></IconButton>
          <IconButton label="Move frame later" disabled={index === frames.length - 1} onClick={() => shift(1)}><ArrowRight size={17} /></IconButton>
          <IconButton label="Copy frame" disabled={full} onClick={() => add(new Uint8ClampedArray(frame.pixels))}><Copy size={17} /></IconButton>
          <IconButton label="Add empty frame" disabled={full} onClick={() => add(blank(size))}><Plus size={17} /></IconButton>
          <IconButton label="Delete frame" disabled={frames.length < 2} onClick={remove}><Trash size={17} /></IconButton>
        </div>
      </div>

      <aside className="w-[300px] shrink-0 overflow-y-auto border-l border-line/60 bg-panel">
        <div className="checker m-5 grid h-44 place-items-center overflow-hidden rounded-ui"><Playback frames={frames} size={size} fps={clip.fps} /></div>
        <Group title="Color">
          <div className="grid grid-cols-8 gap-1" role="radiogroup" aria-label="Colors">
            {palette.map((c) => <button key={c} role="radio" aria-checked={c === color} aria-label={c} title={c} onClick={() => { setColor(c); if (tool === "eraser" || tool === "picker") setTool("pencil"); }} style={{ background: c }} className={`aspect-square rounded-[min(var(--radius),5px)] border border-line ${c === color ? "outline-2 outline-offset-1 outline-accent" : ""}`} />)}
          </div>
          <label className="relative flex h-9 items-center gap-2.5 rounded-ui border border-line bg-ground px-2.5 focus-within:outline-2 focus-within:outline-accent">
            <span className="size-5 rounded-[min(var(--radius),5px)] border border-line" style={{ background: color }} />{color}
            <input type="color" aria-label="Any color" value={color} onChange={(e) => setColor(e.target.value)} onBlur={(e) => { const c = e.target.value; if (!palette.includes(c)) setPalette([...palette, c].slice(-48)); }} className="absolute inset-0 size-full cursor-pointer opacity-0" />
          </label>
          <Slider label="Brush" min={1} max={8} step={1} value={brush} show={(v) => `${v} px`} onChange={setBrush} />
        </Group>
        <Group title={`Frame ${index + 1}`}>
          <Slider label="Stays for" min={1} max={24} step={1} value={frame.hold} show={(v) => `${((v * 1000) / clip.fps / 1000).toFixed(2)} s`} onChange={(hold) => commit(frames.map((f, i) => (i === index ? { ...f, hold } : f)))} />
        </Group>
        <Group title="View">
          <Slider label="Zoom" min={1} max={24} step={1} value={scale} show={(v) => `${v}×`} onChange={setZoom} />
          <Toggle label="Show the frame before" checked={onion} onChange={setOnion} />
          <Toggle label="Pixel grid" checked={grid} onChange={setGrid} />
        </Group>
      </aside>
    </div>
  );
}

function Thumb({ pixels, size }: { pixels: Uint8ClampedArray; size: Size }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { ref.current!.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(pixels), size.w, size.h), 0, 0); }, [pixels, size]);
  return <canvas ref={ref} width={size.w} height={size.h} className="h-full" style={{ imageRendering: "pixelated" }} />;
}

function Playback({ frames, size, fps }: { frames: Frame[]; size: Size; fps: number }) {
  const ref = useRef<HTMLCanvasElement>(null), live = useRef(frames);
  live.current = frames;
  useEffect(() => {
    let n = 0, timer = 0;
    const step = () => {
      const f = live.current[n % live.current.length];
      ref.current?.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(f.pixels), size.w, size.h), 0, 0);
      n = (n + 1) % live.current.length;
      timer = window.setTimeout(step, (1000 / fps) * f.hold);
    };
    step();
    return () => clearTimeout(timer);
  }, [size, fps]);
  return <canvas ref={ref} width={size.w} height={size.h} className="max-h-full" style={{ imageRendering: "pixelated", height: Math.max(1, Math.floor(168 / size.h)) * size.h }} />;
}
