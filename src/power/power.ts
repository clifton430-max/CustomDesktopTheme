/**
 * Lets everything that moves stop for real while nobody can see it. The native side watches the
 * screen and gives each desktop window a phase; the studio window goes by whether it's visible.
 * Anything animated runs through `loop` or `later`, so it stops, and later carries on, by itself.
 */
import { create } from "zustand";
import { desktop, native } from "../lib/api";

/** Paused keeps the last picture up. Released gives memory back as well. */
export type Phase = "live" | "paused" | "released";
export type Part = "wallpaper" | "video" | "effects" | "character" | "widgets" | "sound";
export const PARTS: Part[] = ["wallpaper", "video", "effects", "character", "widgets", "sound"];

/** The same record as `Settings` in `desktop/power.rs`. */
export type PowerSettings = Record<Part, boolean> & {
  enabled: boolean; delay: number; release: number; cover: number; fullscreen: boolean;
  fps: number; effectsFps: number; saver: "never" | "lowPower" | "battery"; saverFps: number; saverStill: boolean;
};
export const USUAL: PowerSettings = {
  enabled: true, wallpaper: true, video: true, effects: true, character: true, widgets: true, sound: false,
  delay: 3, release: 5, cover: 95, fullscreen: false, fps: 60, effectsFps: 30, saver: "lowPower", saverFps: 20, saverStill: true,
};
export interface Rest { phases: Record<string, Phase>; saving: boolean; settings: PowerSettings }

export function readPower(text: string | null | undefined): PowerSettings {
  let given: Record<string, unknown> = {};
  try { given = JSON.parse(text ?? "{}") ?? {}; } catch { /* the usual settings */ }
  return Object.fromEntries(Object.entries(USUAL).map(([k, v]) => [k, typeof given[k] === typeof v ? given[k] : v])) as PowerSettings;
}

interface Power {
  settings: PowerSettings;
  /** What this window should be doing. */
  phase: Phase;
  /** Nobody can see any wallpaper, which is when the theme's background sound may stop. */
  nobody: boolean;
  /** Saving battery. Only the desktop does; a preview someone is editing should look right. */
  saving: boolean;
  /** The whole desktop, for showing in Settings. */
  desk: Rest | null;
}
export const usePower = create<Power>(() => ({ settings: USUAL, phase: "live", nobody: false, saving: false, desk: null }));

export function phaseOf(part: Part, s: Power = usePower.getState()): Phase {
  const { settings: o } = s;
  const phase = !o.enabled || !o[part] ? "live" : part === "sound" ? (s.nobody ? "paused" : "live") : s.phase;
  return phase === "live" && s.saving && o.saverStill && (part === "video" || part === "effects") ? "paused" : phase;
}
export const usePhase = (part: Part) => usePower((s) => phaseOf(part, s));

/** Calls back when a part starts, pauses or is released. */
export function onPhase(part: Part, run: (now: Phase, before: Phase) => void): () => void {
  return usePower.subscribe((s, old) => { const a = phaseOf(part, s), b = phaseOf(part, old); if (a !== b) run(a, b); });
}

const rate = (part: Part) => {
  const { settings: o, saving } = usePower.getState();
  // Thirty steps a second is plenty for pixel art and halves the cost of compositing a whole screen.
  const fps = part === "effects" ? o.effectsFps : part === "character" ? Math.min(30, o.fps) : o.fps;
  return saving ? Math.min(fps, o.saverFps) : fps;
};

/**
 * Animation frames, no more often than the settings allow and none while every given part rests.
 * `step` gets the seconds since the last frame, never counting a rest, and returns whether to go on.
 */
export function loop(parts: Part[], step: (seconds: number, now: number) => boolean) {
  let frame = 0, timer = 0, last = 0, wanted = false, over = false;
  const may = () => !over && parts.some((p) => phaseOf(p) === "live");
  const tick = (now: number) => {
    frame = 0;
    const gap = 1000 / rate(parts[0]);
    // Screens refresh at their own pace, so a frame that is a hair early is still on time.
    if (last && now - last < gap - 3) { frame = requestAnimationFrame(tick); return; }
    const seconds = last ? Math.min((now - last) / 1000, 0.1) : 1 / 60;
    last = now;
    wanted = false;
    if (step(seconds, now)) start(); else last = 0;
  };
  const start = () => {
    wanted = true;
    if (frame || timer || !may()) return;
    // Slow rates wait on a timer, because asking for every frame and skipping most costs nearly as much.
    const wait = last ? 1000 / rate(parts[0]) - 11 : 0;
    if (wait > 8) timer = window.setTimeout(() => { timer = 0; if (may()) frame = requestAnimationFrame(tick); }, wait);
    else frame = requestAnimationFrame(tick);
  };
  const halt = () => { cancelAnimationFrame(frame); clearTimeout(timer); frame = timer = last = 0; };
  const stops = parts.map((p) => onPhase(p, () => { if (!may()) halt(); else if (wanted) start(); }));
  return { start, /** Stops until the next start. */ halt: () => { wanted = false; halt(); }, stop: () => { over = true; halt(); stops.forEach((f) => f()); } };
}

/** A timeout that stands still while the part rests and then waits only for what was left. */
export function later(part: Part, run: () => void, ms: number): () => void {
  let timer = 0, left = ms, since = 0;
  const go = () => { since = performance.now(); timer = window.setTimeout(() => { stop(); run(); }, left); };
  const stop = onPhase(part, (now, before) => {
    if (now === "live") go();
    else if (before === "live") { clearTimeout(timer); left = Math.max(0, left - (performance.now() - since)); }
  });
  if (phaseOf(part) === "live") go();
  return () => { stop(); clearTimeout(timer); };
}

/** Tells the stylesheet which parts rest, for animations the browser runs by itself. */
const mark = () => { document.documentElement.dataset.rest = PARTS.filter((p) => phaseOf(p) !== "live").join(" "); };

function take(label: string, rest: Rest | null) {
  if (!rest) return;
  if (label === "main") { usePower.setState({ desk: rest }); return; }
  const walls = Object.entries(rest.phases).filter(([k]) => k.startsWith("wallpaper-"));
  usePower.setState({ settings: rest.settings, saving: rest.saving, phase: rest.phases[label] ?? "live", nobody: walls.length > 0 && walls.every(([, p]) => p !== "live") });
}

/** Starts following the native side. Call once, with this window's name. */
export function followPower(label: string) {
  usePower.subscribe(mark);
  if (native) {
    desktop.onRest((rest) => take(label, rest));
    void desktop.state().then((s) => take(label, s.rest));
  }
  if (label !== "main") return;
  let timer = 0;
  const look = () => {
    clearTimeout(timer);
    const { release } = usePower.getState().settings;
    usePower.setState({ phase: document.hidden ? "paused" : "live" });
    if (document.hidden && release) timer = window.setTimeout(() => usePower.setState({ phase: "released" }), release * 60_000);
  };
  document.addEventListener("visibilitychange", look);
  look();
}
