/** Pixel operations for the frame editor. A frame's pixels are never changed in place once stored. */
import type { Sprite } from "../lib/api";

export interface Frame { id: string; pixels: Uint8ClampedArray; hold: number }
export interface Size { w: number; h: number }
export type Rgb = [number, number, number];

export const blank = ({ w, h }: Size) => new Uint8ClampedArray(w * h * 4);
export const newId = () => crypto.randomUUID();

export function load(src: string): Promise<HTMLImageElement> {
  return new Promise((done, fail) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => done(img);
    img.onerror = () => fail(new Error("These frames can't be opened"));
    img.src = src;
  });
}

/** Cuts equal frames out of a row of a picture. */
export function cut(img: HTMLImageElement, { w, h }: Size, count: number, row = 0): Uint8ClampedArray[] {
  const c = Object.assign(document.createElement("canvas"), { width: w * count, height: h });
  const x = c.getContext("2d", { willReadFrequently: true })!;
  x.drawImage(img, 0, -row * h);
  return Array.from({ length: count }, (_, i) => x.getImageData(i * w, 0, w, h).data as Uint8ClampedArray);
}

export const framesOf = async (s: Sprite, row: number, count: number) => cut(await load(s.sheet), { w: s.frameWidth, h: s.frameHeight }, count, row);

/** Copies a frame onto another canvas size, standing on the same ground line. */
export function fit(p: Uint8ClampedArray, from: Size, to: Size): Uint8ClampedArray {
  const out = blank(to), dx = Math.floor((to.w - from.w) / 2), dy = to.h - from.h;
  for (let y = Math.max(0, -dy); y < from.h; y++) for (let x = Math.max(0, -dx); x < from.w && x + dx < to.w; x++) {
    const a = (y * from.w + x) * 4;
    out.set(p.subarray(a, a + 4), ((y + dy) * to.w + x + dx) * 4);
  }
  return out;
}

/** The smallest canvas that holds every frame, keeping the middle and the ground line where they are. */
export function tight(frames: Uint8ClampedArray[], { w, h }: Size): Size {
  let reach = 1, top = h - 1;
  for (const p of frames) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!p[(y * w + x) * 4 + 3]) continue;
    reach = Math.max(reach, x < w / 2 ? Math.ceil(w / 2 - x) : Math.ceil(x + 1 - w / 2));
    top = Math.min(top, y);
  }
  return { w: Math.min(w, reach * 2), h: h - top };
}

export function same(a: Uint8ClampedArray, b: Uint8ClampedArray): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3] !== b[i + 3]) return false;
    if (a[i + 3] && (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2])) return false;
  }
  return true;
}

export function dab(p: Uint8ClampedArray, { w, h }: Size, x: number, y: number, size: number, color: Rgb | null) {
  const o = Math.floor((size - 1) / 2);
  for (let py = y - o; py < y - o + size; py++) for (let px = x - o; px < x - o + size; px++) {
    if (px < 0 || py < 0 || px >= w || py >= h) continue;
    p.set(color ? [...color, 255] : [0, 0, 0, 0], (py * w + px) * 4);
  }
}

/** Every pixel on the way, so quick strokes have no gaps. */
export function line(x0: number, y0: number, x1: number, y1: number, each: (x: number, y: number) => void) {
  const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  for (let e = dx + dy; ;) {
    each(x0, y0);
    if (x0 === x1 && y0 === y1) return;
    const d = 2 * e;
    if (d >= dy) { e += dy; x0 += sx; }
    if (d <= dx) { e += dx; y0 += sy; }
  }
}

/** Recolours the connected area around a point. */
export function fill(p: Uint8ClampedArray, { w, h }: Size, x: number, y: number, color: Rgb | null) {
  if (x < 0 || y < 0 || x >= w || y >= h) return;
  const key = (i: number) => (p[i * 4 + 3] ? (p[i * 4] << 16) | (p[i * 4 + 1] << 8) | p[i * 4 + 2] : -1);
  const start = y * w + x, from = key(start), to = color ? (color[0] << 16) | (color[1] << 8) | color[2] : -1;
  if (from === to) return;
  const queue = [start];
  while (queue.length) {
    const i = queue.pop()!;
    if (key(i) !== from) continue;
    p.set(color ? [...color, 255] : [0, 0, 0, 0], i * 4);
    const cx = i % w;
    if (cx > 0) queue.push(i - 1);
    if (cx < w - 1) queue.push(i + 1);
    if (i >= w) queue.push(i - w);
    if (i < w * (h - 1)) queue.push(i + w);
  }
}

export function moved(p: Uint8ClampedArray, { w, h }: Size, dx: number, dy: number): Uint8ClampedArray {
  const out = blank({ w, h });
  for (let y = Math.max(0, dy); y < Math.min(h, h + dy); y++) for (let x = Math.max(0, dx); x < Math.min(w, w + dx); x++) {
    const a = ((y - dy) * w + x - dx) * 4;
    out.set(p.subarray(a, a + 4), (y * w + x) * 4);
  }
  return out;
}

export const toHex = (c: Rgb) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
export const fromHex = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;

/** The colours in use, most common first. */
export function colorsIn(frames: Uint8ClampedArray[], max = 40): string[] {
  const count = new Map<number, number>();
  for (const p of frames) for (let i = 0; i < p.length; i += 4) if (p[i + 3]) { const k = (p[i] << 16) | (p[i + 1] << 8) | p[i + 2]; count.set(k, (count.get(k) ?? 0) + 1); }
  return [...count].sort((a, b) => b[1] - a[1]).slice(0, max).map(([k]) => `#${k.toString(16).padStart(6, "0")}`);
}

/** All frames side by side as PNG data. */
export function strip(frames: Uint8ClampedArray[], { w, h }: Size): string {
  const c = Object.assign(document.createElement("canvas"), { width: w * frames.length, height: h });
  const x = c.getContext("2d")!;
  frames.forEach((p, i) => x.putImageData(new ImageData(new Uint8ClampedArray(p), w, h), i * w, 0));
  return c.toDataURL("image/png").split(",")[1];
}
