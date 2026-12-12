/** Puts a skill's saved settings straight to work, without generating anything. */
import type { Character, Clip, Recipe, Theme } from "../lib/api";
import { editCharacter, editTheme, say } from "../store";
import type { Parts } from "./model";

/** Takes over settings and timing. Frames drawn by hand stay, matched by name. */
export function withRecipe(now: Recipe, r: NonNullable<Parts["recipe"]>): Recipe {
  const clips: Clip[] = r.clips.map((c) => {
    const mine = now.clips.find((x) => x.name.toLowerCase() === c.name.toLowerCase());
    return mine?.drawn ? { ...c, frames: mine.frames, drawn: mine.drawn } : c;
  });
  const extra = now.clips.filter((x) => !clips.some((c) => c.name.toLowerCase() === x.name.toLowerCase()));
  return { ...now, height: r.height, colors: r.colors, outline: r.outline, dither: r.dither, palette: r.palette ?? now.palette, clips: [...clips, ...extra] };
}

const fresh = <T extends { id: string }>(list: T[]) => list.map((x) => ({ ...structuredClone(x), id: crypto.randomUUID() }));

export function describeParts(p: Parts): string[] {
  const n = (c: number, one: string, many: string) => `${c} ${c === 1 ? one : many}`;
  return [
    p.recipe && `pixel settings and ${n(p.recipe.clips.length, "animation", "animations")}`, p.palette?.length && n(p.palette.length, "color", "colors"), p.look && "theme colors and lettering",
    p.widgets?.length && n(p.widgets.length, "widget", "widgets"), p.layers?.length && n(p.layers.length, "layer", "layers"), p.adjust && "wallpaper adjustments", p.sound && "sounds",
  ].filter((x): x is string => !!x);
}

export function putParts(p: Parts, theme: Theme | null, character: Character | null) {
  const before = theme?.doc, recipe = character?.doc.recipe;
  if (theme) {
    const d = theme.doc, accent = p.palette?.length && !p.look ? p.palette[0] : undefined;
    editTheme(theme.id, {
      ...(p.look && { look: p.look }), ...(accent && { look: { ...d.look, accent } }), ...(p.widgets?.length && { widgets: [...(d.widgets ?? []), ...fresh(p.widgets)] }),
      ...(p.layers?.length && { layers: [...(d.layers ?? []), ...fresh(p.layers)] }), ...(p.sound && { sound: p.sound }),
      ...((p.adjust || p.camera !== undefined) && { scene: { ...d.scene, ...(p.adjust && { adjust: p.adjust }), ...(p.camera !== undefined && { camera: p.camera }) } }),
    });
  }
  if (character && p.recipe) editCharacter(character.id, { recipe: withRecipe(character.doc.recipe, p.recipe) });
  say("Settings applied", { action: { label: "Undo", run: () => { if (theme && before) editTheme(theme.id, before); if (character && recipe && p.recipe) editCharacter(character.id, { recipe }); } } });
}
