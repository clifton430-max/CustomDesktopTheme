import type { Adjust, Asset, Layer, LayerKind, LayerOptions } from "../lib/api";

export const PLAIN: Adjust = { brightness: 1, contrast: 1, saturation: 1, blur: 0, vignette: 0, tint: null, tintAmount: 0 };

export const EFFECTS: Record<LayerOptions["effect"]["effect"], string> = {
  petals: "Petals", snow: "Snow", rain: "Rain", embers: "Embers", fireflies: "Fireflies", stars: "Stars",
};

const make = <K extends LayerKind>(kind: K, name: string, options: LayerOptions[K], rest: Partial<Layer> = {}) => ({
  id: crypto.randomUUID(), kind, name, options, opacity: 1, hidden: false, locked: false, motion: "none",
  x: 0.5, y: 0.5, size: 0.25, rotation: 0, depth: 0.4, ...rest,
}) as Layer;

export const pictureLayer = (a: Asset) => make("picture", a.name.replace(/\.[^.]+$/, "").slice(0, 40) || "Picture", { assetId: a.id, flip: false, pixelated: false, blend: "normal" });
export const textLayer = () => make("text", "Text", { text: "Your text", voice: null, color: null, shadow: 0.5 }, { size: 0.05, depth: 0 });
export const shapeLayer = () => make("shape", "Shape", { form: "box", ratio: 1.5, fill: null, corners: 0.08, outline: 0 }, { size: 0.2, opacity: 0.6, depth: 0 });
export const effectLayer = () => make("effect", "Petals", { effect: "petals", amount: 0.4, speed: 1, color: null });

/** Moves one item a step within its list. Later items are drawn in front. */
export function shift<T extends { id: string }>(list: T[], id: string, by: 1 | -1): T[] {
  const at = list.findIndex((l) => l.id === id), to = at + by;
  if (at < 0 || to < 0 || to >= list.length) return list;
  const next = [...list];
  [next[at], next[to]] = [next[to], next[at]];
  return next;
}
