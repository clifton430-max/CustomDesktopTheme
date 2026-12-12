/**
 * Turns whatever is stored in a theme into a complete, valid document. Themes can be old, edited by
 * hand, or come from a stranger, and one bad value must not stop the studio from opening.
 */
import { VOICES } from "../design/skin";
import { EFFECTS, PLAIN } from "../layers/model";
import { KINDS, makeWidget } from "../widgets/model";
import { SLOTS } from "./api";
import { AMBIENCE, VOICES_OF } from "../sound/synth";
import type { Adjust, CharacterDoc, Clip, Eye, Layer, LayerOptions, Motion, SkillPlan, ThemeDoc, ThemeSound, Widget, WidgetKind } from "./api";

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});
const arr = (v: unknown, max = 200): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const str = (v: unknown, max: number, d = "") => (typeof v === "string" ? v.slice(0, max) : d);
const flag = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
const one = <T extends string>(v: unknown, of: readonly T[], d: T): T => (of.includes(v as T) ? (v as T) : d);
const hex = (v: unknown) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : null);
const id = (v: unknown) => (typeof v === "string" && v.length < 80 ? v : null);
/** For the other validators. */
export const read = { obj, arr, num, str, flag, one, id };
export const hexOf = hex;
const voices = Object.keys(VOICES) as (keyof typeof VOICES)[];
const voice = (v: unknown) => (voices.includes(v as never) ? (v as keyof typeof VOICES) : null);

function eyes(v: unknown): Eye[] {
  return arr(v, 8).map(obj).map((e) => ({ x: num(e.x, 0, 1, 0.5), y: num(e.y, 0, 1, 0.5), rx: num(e.rx, 0.002, 0.3, 0.03), ry: num(e.ry, 0.002, 0.3, 0.03) }));
}

function adjust(v: unknown): Adjust | undefined {
  if (!v) return undefined;
  const a = obj(v);
  return {
    brightness: num(a.brightness, 0.3, 1.7, PLAIN.brightness), contrast: num(a.contrast, 0.3, 1.7, PLAIN.contrast), saturation: num(a.saturation, 0, 2, PLAIN.saturation),
    blur: num(a.blur, 0, 30, 0), vignette: num(a.vignette, 0, 1, 0), tint: hex(a.tint), tintAmount: num(a.tintAmount, 0, 1, 0),
  };
}

function layer(v: unknown): Layer | null {
  const l = obj(v), o = obj(l.options);
  const kind = one(l.kind, ["picture", "text", "shape", "effect"] as const, "shape");
  if (kind !== l.kind) return null; // from a newer version
  const options: LayerOptions = {
    picture: { assetId: id(o.assetId) ?? "", flip: flag(o.flip, false), pixelated: flag(o.pixelated, false), blend: one(o.blend, ["normal", "screen", "multiply", "overlay"], "normal") },
    text: { text: str(o.text, 500), voice: voice(o.voice), color: hex(o.color), shadow: num(o.shadow, 0, 1, 0.5) },
    shape: { form: one(o.form, ["box", "ellipse"], "box"), ratio: num(o.ratio, 0.05, 20, 1.5), fill: hex(o.fill), corners: num(o.corners, 0, 0.5, 0.08), outline: num(o.outline, 0, 24, 0) },
    effect: { effect: one(o.effect, Object.keys(EFFECTS) as (keyof typeof EFFECTS)[], "petals"), amount: num(o.amount, 0.02, 1, 0.4), speed: num(o.speed, 0.1, 3, 1), color: hex(o.color) },
  };
  return {
    id: id(l.id) ?? crypto.randomUUID(), kind, name: str(l.name, 60, "Layer") || "Layer", options: options[kind], opacity: num(l.opacity, 0, 1, 1),
    hidden: flag(l.hidden, false), locked: flag(l.locked, false), motion: one(l.motion, ["none", "float", "breathe", "sway"], "none"),
    x: num(l.x, -0.5, 1.5, 0.5), y: num(l.y, -0.5, 1.5, 0.5), size: num(l.size, 0.005, 3, 0.25), rotation: num(l.rotation, -180, 180, 0), depth: num(l.depth, -1, 2, 0),
  } as Layer;
}

function widget(v: unknown): Widget | null {
  const w = obj(v);
  if (typeof w.kind !== "string" || !Object.hasOwn(KINDS, w.kind)) return null;
  const fresh = makeWidget(w.kind as WidgetKind), o = obj(w.options), s = obj(w.style), b = fresh.style;
  // Keep a stored option only if it has the same type as the default it replaces.
  const options: Raw = { ...fresh.options };
  for (const [k, d] of Object.entries(fresh.options)) {
    if (k === "place" || k === "lines" || !(k in o)) continue;
    if (typeof o[k] === typeof d) options[k] = typeof d === "string" ? str(o[k], 600) : typeof d === "number" ? num(o[k], 1, 600, d) : o[k];
  }
  if (w.kind === "clock") options.layout = one(o.layout, ["line", "stacked"], "stacked");
  if (w.kind === "dialogue") options.lines = arr(o.lines, 40).map((l) => str(l, 200));
  if (w.kind === "weather" && o.place) {
    const p = obj(o.place);
    const ok = typeof p.latitude === "number" && typeof p.longitude === "number";
    options.place = ok ? { name: str(p.name, 80), region: str(p.region, 120), latitude: num(p.latitude, -90, 90, 0), longitude: num(p.longitude, -180, 180, 0) } : null;
  }
  return {
    id: id(w.id) ?? fresh.id, kind: w.kind, options, scale: num(w.scale, 0.5, 2.5, 1), x: num(w.x, 0, 1, 0.5), y: num(w.y, 0, 1, 0.5),
    ...(flag(w.hidden, false) && { hidden: true }), ...(flag(w.locked, false) && { locked: true }),
    style: {
      fill: hex(s.fill), text: hex(s.text), accent: hex(s.accent), voice: voice(s.voice), corners: s.corners == null ? null : num(s.corners, 0, 40, 8),
      opacity: num(s.opacity, 0, 1, b.opacity), border: num(s.border, 0, 6, b.border), shadow: num(s.shadow, 0, 1, b.shadow),
      align: one(s.align, ["left", "center", "right"], b.align), motion: one(s.motion, ["none", "float", "breathe"], b.motion),
    },
  } as Widget;
}

export const NO_PLAN: SkillPlan = { without: false, locked: [], off: [], collections: [], priority: {} };

function skillPlan(v: unknown): SkillPlan {
  const p = obj(v), ids = (x: unknown) => [...new Set(arr(x, 100).map(id).filter((i): i is string => !!i))];
  return {
    without: flag(p.without, false), locked: ids(p.locked), off: ids(p.off), collections: ids(p.collections),
    priority: Object.fromEntries(Object.entries(obj(p.priority)).slice(0, 100).map(([k, n]) => [k, Math.round(num(n, 1, 5, 3))])),
  };
}

export const QUIET: ThemeSound = { volume: 0.5, mix: [], character: { voice: null, volume: 0.5, talks: false } };

function sound(v: unknown): ThemeSound {
  const s = obj(v), c = obj(s.character), assetId = id(c.assetId);
  const voice = one(c.voice, [...VOICES_OF, "file"] as const, "file");
  return {
    volume: num(s.volume, 0, 1, QUIET.volume),
    mix: arr(s.mix, 12).map(obj).flatMap((m): ThemeSound["mix"] => {
      const base = { id: id(m.id) ?? crypto.randomUUID(), volume: num(m.volume, 0, 1, 0.6) }, file = id(m.assetId);
      if (m.kind === "file") return file ? [{ ...base, kind: "file", assetId: file }] : [];
      return AMBIENCE.includes(m.kind as never) ? [{ ...base, kind: m.kind as (typeof AMBIENCE)[number] }] : [];
    }),
    character: { voice: voice === c.voice && (voice !== "file" || assetId) ? voice : null, ...(assetId && { assetId }), volume: num(c.volume, 0, 1, 0.5), talks: flag(c.talks, false) },
  };
}

export function normalizeTheme(raw: unknown): ThemeDoc {
  const d = obj(raw), scene = obj(d.scene), look = obj(d.look), c = obj(d.companion);
  const ids = (v: unknown) => [...new Set(arr(v).map(id).filter((x): x is string => !!x))];
  const known = <T,>(list: (T | null)[]) => list.filter((x): x is T => x !== null);
  const adj = adjust(scene.adjust), characterId = id(c.characterId);
  return {
    schemaVersion: 1, prompt: str(d.prompt, 8000), include: arr(d.include, 20).map((x) => str(x, 40)), references: ids(d.references),
    wallpaperId: id(d.wallpaperId), paletteId: id(d.paletteId),
    scene: { camera: num(scene.camera, 0, 1.6, 1), reach: num(scene.reach, 0, 0.6, 0.4), eyes: eyes(scene.eyes), ...(adj && { adjust: adj }) },
    look: { accent: hex(look.accent), voice: voice(look.voice), corners: num(look.corners, 0, 1, 0.4) },
    companion: characterId ? {
      characterId, clip: Math.round(num(c.clip, 0, 60, 0)), side: one(c.side, ["left", "right"], "right"), scale: Math.round(num(c.scale, 1, 8, 2)),
      roam: flag(c.roam, true), ...(flag(c.behind, false) && { behind: true }), ...(flag(c.hidden, false) && { hidden: true }),
    } : null,
    collection: str(d.collection, 40), generated: ids(d.generated),
    eyesFor: Object.fromEntries(Object.entries(obj(d.eyesFor)).slice(0, 200).map(([k, v]) => [k, eyes(v)])),
    ...(d.skills ? { skills: skillPlan(d.skills) } : {}),
    ...(d.sound ? { sound: sound(d.sound) } : {}),
    widgets: known(arr(d.widgets, 60).map(widget)), layers: known(arr(d.layers, 60).map(layer)),
    icons: SLOTS.flatMap((slot) => {
      const assetId = id(arr(d.icons, 40).map(obj).find((i) => i.slot === slot)?.assetId);
      return assetId ? [{ slot, assetId }] : [];
    }),
  };
}

const MOTIONS: readonly Motion[] = ["idle", "walk", "run", "sleep", "sit", "dance", "jump", "poke"];

export function normalizeCharacter(raw: unknown): CharacterDoc {
  const d = obj(raw), r = obj(d.recipe);
  const ase = obj(d.aseprite);
  const drawn = (v: unknown): Clip["drawn"] => {
    const x = obj(v), assetId = id(x.assetId), holds = arr(x.holds, 120).map((h) => Math.round(num(h, 1, 24, 1)));
    return assetId && holds.length ? { assetId, holds } : null;
  };
  const clips: Clip[] = arr(r.clips, 40).map(obj).map((c) => ({ c, d: drawn(c.drawn) })).map(({ c, d }) => ({
    name: str(c.name, 60, "Animation") || "Animation", motion: one(c.motion, MOTIONS, "idle"), frames: d ? d.holds.length : Math.round(num(c.frames, 1, 24, 6)), fps: Math.round(num(c.fps, 1, 30, 8)), energy: num(c.energy, 0, 2, 1), ...(d && { drawn: d }),
  }));
  return {
    schemaVersion: 1, assetId: str(d.assetId, 80),
    ...(typeof ase.file === "string" && { aseprite: { file: ase.file, savedAt: num(ase.savedAt, 0, 1e15, 0) } }),
    recipe: {
      lasso: arr(r.lasso, 5000).map((p) => arr(p, 2)).filter((p) => p.length === 2).map(([x, y]) => [num(x, 0, 1, 0), num(y, 0, 1, 0)]),
      tolerance: num(r.tolerance, 0, 1, 0.35), height: Math.round(num(r.height, 16, 256, 64)), colors: Math.round(num(r.colors, 2, 64, 16)),
      outline: flag(r.outline, true), dither: flag(r.dither, false), poses: flag(r.poses, false), ...(arr(r.palette).some(hex) && { palette: arr(r.palette, 64).map(hex).filter((c): c is string => !!c) }),
      clips: clips.length ? clips : [{ name: "Idle", motion: "idle", frames: 6, fps: 6, energy: 1 }],
    },
  };
}
