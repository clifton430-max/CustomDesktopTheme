import { api, fileUrl, type Character, type Clip, type Motion, type Sprite } from "../lib/api";
import { editCharacter, keepAsset, say } from "../store";
import { cut, framesOf, load, same } from "./pixels";

const GUESS: [RegExp, Motion][] = [
  [/walk|step/i, "walk"], [/run|dash/i, "run"], [/sleep|nap/i, "sleep"], [/sit/i, "sit"], [/danc/i, "dance"], [/jump|hop/i, "jump"], [/poke|click|hit|touch/i, "poke"],
];

/**
 * Brings animations from a file into a character. Same names replace, new names are added.
 * Anything that looks exactly as it already does is left alone, so it keeps its sliders.
 */
export async function bringIn(character: Character, sprite: Sprite | null, path: string): Promise<void> {
  const incoming = await api.openAnimations(path);
  const clips: Clip[] = [...character.doc.recipe.clips];
  let replaced = 0, added = 0;
  for (const c of incoming) {
    const at = clips.findIndex((x) => x.name.trim().toLowerCase() === c.name.trim().toLowerCase());
    const now = clips[at];
    const size = { w: c.asset.width / c.holds.length, h: c.asset.height };
    if (now && sprite && now.fps === c.fps && now.frames === c.holds.length && String(now.drawn?.holds ?? c.holds.map(() => 1)) === String(c.holds)
      && size.w === sprite.frameWidth && size.h === sprite.frameHeight) {
      const [mine, theirs] = [await framesOf(sprite, at, now.frames), cut(await load(fileUrl(c.asset.file)), size, c.holds.length)];
      if (mine.every((p, i) => same(p, theirs[i]))) { void api.deleteAsset(c.asset.id).catch(() => {}); continue; }
    }
    keepAsset(c.asset);
    const clip: Clip = {
      name: now?.name ?? c.name, motion: now?.motion ?? GUESS.find(([r]) => r.test(c.name))?.[1] ?? "idle",
      frames: c.holds.length, fps: c.fps, energy: now?.energy ?? 1, drawn: { assetId: c.asset.id, holds: c.holds },
    };
    if (now) { clips[at] = clip; replaced++; } else { clips.push(clip); added++; }
  }
  const before = character.doc.recipe;
  if (!replaced && !added) { say("Nothing has changed in that file"); return; }
  editCharacter(character.id, { recipe: { ...before, clips: clips.slice(0, 40) } });
  const parts = [replaced && `${replaced} updated`, added && `${added} added`].filter(Boolean).join(", ");
  say(`Animations: ${parts}`, { action: { label: "Undo", run: () => editCharacter(character.id, { recipe: before }) } });
}
