/** Version 1.0's way of working, written down so it can be kept, read and compared against. */
import type { Asset, Character, Theme } from "../lib/api";
import { blankSkill, type SkillDoc, type SnapshotDoc } from "./model";

const fact = (text: string) => ({ text, basis: "fact" as const });

/** Every rule here is wording from the 1.0 prompts (`src-tauri/src/ai/baseline.json`), not an impression. */
export const BASELINE: SkillDoc = {
  ...blankSkill(), category: "Generation Workflows", targets: ["wallpaper", "character", "layer", "icons"], builtin: true,
  description: "The way this studio already makes themes. It is part of every generation, so it is never sent twice. Duplicate it to make your own version.",
  rules: [
    "Study the references first, and plan the wallpaper and the character separately", "Let the brief win over the references where they differ",
    "Show the character looking at the viewer with large, clear irises, right of center", "Keep the left third of the wallpaper quiet for desktop icons",
    "Draw the character as one sheet of six poses, so size, outfit and colors stay the same", "Crisp pixel edges, dark outline, limited palette",
    "Draw layers and icons on a genuinely transparent background, matching the wallpaper", "Give every icon the same folder with one bold emblem",
  ].map(fact),
  avoid: ["Text, numbers, interface, borders and watermarks", "Anything crossing between the cells of a sheet", "Floors and shadows under characters"].map(fact),
  tags: ["workflow"],
  parts: { recipe: { height: 96, colors: 32, outline: false, dither: false, clips: [
    { name: "Idle", motion: "idle", frames: 8, fps: 4, energy: 1 }, { name: "Walk", motion: "walk", frames: 8, fps: 8, energy: 1 }, { name: "Sleep", motion: "sleep", frames: 8, fps: 3, energy: 1 },
    { name: "Jump", motion: "jump", frames: 10, fps: 12, energy: 1 }, { name: "Poke", motion: "poke", frames: 8, fps: 12, energy: 1 },
  ] } },
  made: { about: { provider: "ChatGPT, through Codex" }, prompts: [], brief: "", settings: ["Wallpaper, character, layers and icons each get their own picture request", "Eyes are found in the finished wallpaper", "Image model: not reported by the provider", "Seed: not supported by the provider"] },
};

export function baseline(s: { themes: Theme[]; characters: Character[]; assets: Asset[] }): { skill: { name: string; doc: SkillDoc }; snapshots: { name: string; doc: SnapshotDoc }[] } {
  const snapshots = s.themes.filter((t) => t.doc.generated?.length).map((t) => {
    const character = s.characters.find((c) => c.id === t.doc.companion?.characterId && c.doc.recipe.poses), has = (id: string | null) => !!id && s.assets.some((a) => a.id === id);
    const wallpaper = [...t.doc.generated!].reverse().find(has) ?? null;
    const { aseprite: _, ...doc } = character?.doc ?? { aseprite: undefined };
    return {
      name: `${t.name}, as it was`,
      doc: {
        schemaVersion: 1 as const, saved: true, themeId: t.id, app: "1.0.0", seconds: 0, about: null, calls: [], applied: [],
        order: { brief: t.doc.prompt, references: t.doc.references.filter((r) => !t.doc.generated!.includes(r)), wallpaper: !!wallpaper, character: !!character, shape: "16:10" },
        outputs: { wallpaper, character: character?.doc.assetId ?? null, layer: null, icons: (t.doc.icons ?? []).map((i) => ({ slot: i.slot, assetId: i.assetId })), eyes: t.doc.scene.eyes },
        theme: t.doc, ...(character && { character: { name: character.name, doc: doc as never } }),
        note: "Kept when skills were added. The app didn't record prompts before then, so the wording ChatGPT wrote for this one is unknown.",
      },
    };
  });
  return { skill: { name: "Studio baseline 1.0", doc: BASELINE }, snapshots };
}
