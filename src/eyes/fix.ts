/** Claude's suggestions, and the plain changes to a theme they stand for. Pure, so each kind can be tested. */
import type { Recipe, Target, ThemeDoc } from "../lib/api";
import { normalizeCharacter, normalizeTheme } from "../lib/normalize";
import { PLAIN } from "../layers/model";

export type ChangeKind = "none" | "redraw" | "goBack" | "wallpaper" | "moveLayer" | "hideLayer" | "text" | "moveWidget" | "hideWidget" | "widgetStyle" | "accent" | "character" | "pixels" | "eyes";
export interface Change {
  kind: ChangeKind;
  id?: string | null; part?: string | null; instruction?: string | null; text?: string | null; color?: string | null; background?: string | null; side?: string | null;
  x?: number | null; y?: number | null; size?: number | null; rotation?: number | null; opacity?: number | null; depth?: number | null; scale?: number | null;
  brightness?: number | null; contrast?: number | null; saturation?: number | null; blur?: number | null; vignette?: number | null;
  height?: number | null; colors?: number | null; outline?: boolean | null; behind?: boolean | null;
}
export interface Finding { title: string; why: string; weight: "important" | "minor"; change: Change }
export interface Opinion { summary: string; matches: number; good: string[]; findings: Finding[]; model: string | null }

/** What happens when a suggestion is accepted. */
export type Deed =
  | { do: "edit"; doc?: ThemeDoc; recipe?: Recipe }
  | { do: "redraw"; target: Target; assetId: string; instruction: string }
  | { do: "goBack"; pointId: string }
  | { do: "eyes" }
  | null;

/** Only the fields that were really given. */
const given = <K extends keyof Change>(c: Change, ...keys: K[]) => Object.fromEntries(keys.filter((k) => c[k] !== null && c[k] !== undefined).map((k) => [k, c[k]]));
const some = (o: object) => Object.keys(o).length > 0;

/**
 * Null when a suggestion can't be carried out, for example because the layer is gone. Every value goes
 * through the same checks as a stored theme, so nothing Claude says can put a theme out of bounds.
 */
export function deedOf(c: Change, doc: ThemeDoc, recipe: Recipe | null, points: string[]): Deed {
  const layers = doc.layers ?? [], widgets = doc.widgets ?? [], layer = layers.find((l) => l.id === c.id), widget = widgets.find((w) => w.id === c.id);
  const edit = (change: Partial<ThemeDoc>): Deed => ({ do: "edit", doc: normalizeTheme({ ...doc, ...change }) });
  const onLayer = (change: object) => edit({ layers: layers.map((l) => (l.id === c.id ? { ...l, ...change } : l)) as ThemeDoc["layers"] });
  const onWidget = (change: object) => edit({ widgets: widgets.map((w) => (w.id === c.id ? { ...w, ...change } : w)) as ThemeDoc["widgets"] });
  switch (c.kind) {
    case "moveLayer": { const v = given(c, "x", "y", "size", "rotation", "opacity", "depth"); return layer && some(v) ? onLayer(v) : null; }
    case "hideLayer": return layer ? onLayer({ hidden: true }) : null;
    case "text": { const v = given(c, "text", "color"); return layer?.kind === "text" && some(v) ? onLayer({ options: { ...layer.options, ...v } }) : null; }
    case "moveWidget": { const v = given(c, "x", "y", "scale"); return widget && some(v) ? onWidget(v) : null; }
    case "hideWidget": return widget ? onWidget({ hidden: true }) : null;
    case "widgetStyle": {
      const v = { ...given(c, "opacity"), ...(c.color && { text: c.color }), ...(c.background && { fill: c.background }) };
      return widget && some(v) ? onWidget({ style: { ...widget.style, ...v } }) : null;
    }
    case "wallpaper": { const v = given(c, "brightness", "contrast", "saturation", "blur", "vignette"); return some(v) ? edit({ scene: { ...doc.scene, adjust: { ...(doc.scene.adjust ?? PLAIN), ...v } } }) : null; }
    case "accent": return c.color ? edit({ look: { ...doc.look, accent: c.color } }) : null;
    case "character": { const v = given(c, "side", "scale", "behind"); return doc.companion && some(v) ? edit({ companion: { ...doc.companion, ...v } as ThemeDoc["companion"] }) : null; }
    case "pixels": { const v = given(c, "height", "colors", "outline"); return recipe && some(v) ? { do: "edit", recipe: normalizeCharacter({ recipe: { ...recipe, ...v } }).recipe } : null; }
    case "eyes": return doc.wallpaperId ? { do: "eyes" } : null;
    case "goBack": return c.id && points.includes(c.id) ? { do: "goBack", pointId: c.id } : null;
    case "redraw": {
      const instruction = c.instruction?.trim();
      const picture = layer?.kind === "picture" ? layer.options.assetId : null;
      const of: Record<string, [Target, string | null | undefined]> = { wallpaper: ["wallpaper", doc.wallpaperId], layer: ["layer", picture], icons: ["icons", doc.icons?.[0]?.assetId], character: ["character", null] };
      const [target, assetId] = of[c.part ?? ""] ?? [];
      if (!instruction || !target) return null;
      // The caller knows which picture the character is drawn from.
      return target === "character" ? (doc.companion ? { do: "redraw", target, assetId: "", instruction } : null) : assetId ? { do: "redraw", target, assetId, instruction } : null;
    }
    default: return null;
  }
}

export const LABELS: Record<ChangeKind, string> = {
  none: "", redraw: "Draw it again", goBack: "Go back to it", wallpaper: "Adjust it", moveLayer: "Move it", hideLayer: "Hide it", text: "Change the text", moveWidget: "Move it", hideWidget: "Hide it",
  widgetStyle: "Restyle it", accent: "Change the color", character: "Change it", pixels: "Change the pixels", eyes: "Find the eyes again",
};
/** Small fixes the app makes itself, at once and without a new picture. */
export const isQuick = (c: Change) => !["none", "redraw", "goBack", "eyes"].includes(c.kind);

/** What Claude is told about the theme: everything it may change, and nothing personal from widgets. */
export function stateOf(doc: ThemeDoc, recipe: Recipe | null, earlier: { id: string; name: string; when: string }[]) {
  const n = (v: number) => Math.round(v * 1000) / 1000;
  return {
    layers: (doc.layers ?? []).map((l) => ({ id: l.id, kind: l.kind, name: l.name, hidden: l.hidden, ...(l.kind === "text" && { text: l.options.text }), ...(l.kind === "effect" ? {} : { x: n(l.x), y: n(l.y), size: n(l.size), rotation: l.rotation, depth: l.depth }), opacity: l.opacity })),
    widgets: (doc.widgets ?? []).map((w) => ({ id: w.id, kind: w.kind, hidden: !!w.hidden, x: n(w.x), y: n(w.y), scale: w.scale, backgroundOpacity: w.style.opacity })),
    wallpaper: doc.scene.adjust ?? PLAIN, accent: doc.look.accent ?? "from the picture", eyesMarked: doc.scene.eyes.length,
    character: doc.companion ? { side: doc.companion.side, scale: doc.companion.scale, behindWindows: !!doc.companion.behind } : null,
    pixels: recipe ? { height: recipe.height, colors: recipe.colors, outline: recipe.outline } : null,
    earlier,
  };
}
