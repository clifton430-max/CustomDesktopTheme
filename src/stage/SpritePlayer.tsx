import { useEffect, useRef, useState } from "react";
import { later } from "../power/power";
import { api, type Character, type Clip, type Recipe, type Sprite } from "../lib/api";

/** How long one round of a clip takes, in milliseconds. */
export const clipTime = (c: Clip) => ((c.drawn?.holds.reduce((a, b) => a + b, 0) ?? c.frames) / c.fps) * 1000;

/** Draws one clip of a sprite sheet with hard pixels. The sheet has one row per clip. */
export function SpritePlayer({ sprite, clips, clip, scale, playing = true, frame: fixed, onFrame, flip, className }: {
  sprite: Sprite; clips: Clip[]; clip: number; scale: number; playing?: boolean; frame?: number;
  onFrame?: (n: number) => void; flip?: boolean; className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const report = useRef(onFrame);
  report.current = onFrame;
  const current = clips[clip];
  const { frameWidth: w, frameHeight: h } = sprite;

  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx || !current) return;
    const sheet = new Image();
    let cancel = () => {}, n = fixed ?? 0;
    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(sheet, (n % current.frames) * w, clip * h, w, h, 0, 0, w, h);
    };
    sheet.onload = () => {
      draw();
      const next = () => {
        cancel = later("character", () => { n = (n + 1) % current.frames; draw(); report.current?.(n); next(); }, (1000 / current.fps) * (current.drawn?.holds[n % current.frames] ?? 1));
      };
      if (playing) next();
    };
    sheet.src = sprite.sheet;
    return () => { sheet.onload = null; cancel(); };
  }, [sprite, clip, current?.frames, current?.fps, current?.drawn, playing, playing ? 0 : fixed, w, h]);

  return <canvas ref={ref} width={w} height={h} className={className} style={{ width: w * scale, height: h * scale, imageRendering: "pixelated", transform: flip ? "scaleX(-1)" : undefined }} />;
}

const cache = new Map<string, Promise<Sprite>>();

/** Renders a sprite natively, waiting for a pause in changes. Keeps the last good result on error. */
export function useSprite(assetId: string | undefined, recipe: Recipe | undefined, delay = 250) {
  const [state, set] = useState<{ sprite: Sprite | null; recipe: Recipe | null; busy: boolean; error: string | null }>(
    { sprite: null, recipe: null, busy: false, error: null });
  // Speed is applied during playback, so changing it must not trigger a new render.
  const key = assetId && recipe && JSON.stringify([assetId, { ...recipe, clips: recipe.clips.map((c) => ({ ...c, fps: 1, name: "" })) }]);
  useEffect(() => { set({ sprite: null, recipe: null, busy: false, error: null }); }, [assetId]);
  useEffect(() => {
    if (!key || !assetId || !recipe) return;
    let stale = false;
    set((s) => ({ ...s, busy: true }));
    const timer = setTimeout(() => {
      let job = cache.get(key);
      if (!job) {
        if (cache.size > 30) cache.delete(cache.keys().next().value!);
        job = api.render(assetId, recipe);
        job.catch(() => cache.delete(key));
        cache.set(key, job);
      }
      job.then(
        (sprite) => !stale && set({ sprite, recipe, busy: false, error: null }),
        (e: Error) => !stale && set((s) => ({ ...s, busy: false, error: e.message })));
    }, cache.has(key) ? 0 : delay);
    return () => { stale = true; clearTimeout(timer); };
  }, [key]);
  return state;
}

/** The desktop companion as it appears over a wallpaper. */
export function Companion({ character, clip, side, scale }: { character: Character; clip: number; side: "left" | "right"; scale: number }) {
  const { recipe } = character.doc;
  const { sprite, recipe: shown } = useSprite(character.doc.assetId, recipe, 0);
  if (!sprite || !shown) return null;
  return (
    <div className={`pointer-events-none absolute bottom-0 ${side === "left" ? "left-0" : "right-0"}`}>
      <SpritePlayer sprite={sprite} clips={recipe.clips} clip={Math.min(clip, shown.clips.length - 1)} scale={scale} />
    </div>
  );
}
