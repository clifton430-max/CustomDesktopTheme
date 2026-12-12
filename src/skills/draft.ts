/**
 * The certain half of a skill: what the app itself recorded. Nothing here is guessed. Anything that
 * isn't known is left out or named as unknown, and ChatGPT's reading is added separately.
 */
import type { Asset, Character, Clip, Layer, Theme, Widget } from "../lib/api";
import { blankSkill, KINDS, LIKED, type Parts, type SaveKind, type SkillDoc, type Snapshot } from "./model";

/** Something on screen that can be liked or saved. */
export interface Result {
  kind: SaveKind;
  theme: Theme | null;
  assetId?: string | null;
  character?: Character;
  clip?: Clip;
  widget?: Widget;
  layer?: Layer;
  colors?: string[];
}
interface Context { snapshots: Snapshot[]; assets: Asset[]; characters: Character[] }

export function assetsOf(r: Result): string[] {
  const d = r.theme?.doc;
  const list = r.kind === "icons" ? (d?.icons ?? []).slice(0, 3).map((i) => i.assetId)
    : r.kind === "theme" ? [d?.wallpaperId, r.character?.doc.assetId]
    : r.character ? [r.character.doc.assetId] : r.layer?.kind === "picture" ? [r.layer.options.assetId] : [r.assetId ?? d?.wallpaperId];
  return [...new Set(list.filter((x): x is string => !!x))];
}

function partsOf(r: Result): Parts {
  const d = r.theme?.doc, recipe = r.character?.doc.recipe;
  const clips = (list: Clip[]) => list.map(({ drawn: _, ...c }) => c);
  // Places and personal text stay behind; a layout is about where things go.
  const widgets = (list: Widget[] = []) => list.map((w) => (w.kind === "weather" ? { ...w, options: { ...w.options, place: null } } : w) as Widget);
  switch (r.kind) {
    case "character": case "animation": return recipe ? { recipe: { height: recipe.height, colors: recipe.colors, outline: recipe.outline, dither: recipe.dither, clips: clips(r.kind === "animation" && r.clip ? [r.clip] : recipe.clips) } } : {};
    case "widget": return r.widget ? { widgets: widgets([r.widget]) } : {};
    case "effect": return r.layer ? { layers: [r.layer] } : {};
    case "palette": return { palette: (r.colors ?? []).slice(0, 12), ...(d && { look: d.look }) };
    case "layout": return { widgets: widgets(d?.widgets), layers: (d?.layers ?? []).filter((l) => l.kind !== "picture") };
    case "theme": return d ? { look: d.look, widgets: widgets(d.widgets), layers: (d.layers ?? []).filter((l) => l.kind !== "picture"), camera: d.scene.camera, ...(d.scene.adjust && { adjust: d.scene.adjust }), ...(recipe && { recipe: { height: recipe.height, colors: recipe.colors, outline: recipe.outline, dither: recipe.dither, clips: clips(recipe.clips) } }) } : {};
    default: return {};
  }
}

function settingsOf(r: Result, snap: Snapshot | null): string[] {
  const out: string[] = [], recipe = r.character?.doc.recipe, d = r.theme?.doc, about = snap?.doc.about;
  if (about) {
    if (about.provider) out.push(`Made with ${about.provider}`);
    if (about.model) out.push(`Model: ${about.model}${about.effort ? `, ${about.effort} effort` : ""}`);
    if (about.software) out.push(`Software: ${about.software}`);
    out.push(about.imageModel ? `Image model: ${about.imageModel}` : "Image model: not reported by the provider", about.seed != null ? `Seed: ${about.seed}` : "Seed: not supported by the provider");
  } else if (d?.generated?.includes(r.assetId ?? d.wallpaperId ?? "") || recipe?.poses) out.push("Made before the app kept records, so its exact prompt is unknown");
  if (recipe && ["character", "animation", "theme"].includes(r.kind)) {
    out.push(`Sprite height ${recipe.height} px, up to ${recipe.colors} colors, ${recipe.outline ? "with" : "without"} an added outline, ${recipe.dither ? "dithered" : "no dithering"}`);
    out.push(recipe.poses ? "Drawn as one sheet of six poses, then reduced to pixels with one shared palette" : "Cut out from a picture, then reduced to pixels");
    for (const c of r.kind === "animation" && r.clip ? [r.clip] : recipe.clips) out.push(`${c.name}: ${c.frames} frames at ${c.fps} a second${c.drawn ? ", edited by hand" : ""}`);
  }
  if (d?.scene.adjust && ["wallpaper", "video", "theme"].includes(r.kind)) out.push(`Wallpaper adjusted by hand: ${Object.entries(d.scene.adjust).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  return out;
}

export function draft(r: Result, liked: string[], comment: string, c: Context) {
  const k = KINDS[r.kind], results = assetsOf(r), d = r.theme?.doc;
  const snap = c.snapshots.find((s) => results.some((id) => [s.doc.outputs.wallpaper, s.doc.outputs.character, s.doc.outputs.layer].includes(id) || s.doc.outputs.icons.some((i) => i.assetId === id))) ?? null;
  const chosen = liked.filter((l) => LIKED[l]), settings = settingsOf(r, snap), parts = partsOf(r);
  const steps: Record<string, string[]> = { wallpaper: ["wallpaper"], video: ["wallpaper"], character: ["character"], animation: ["character"], icons: ["icons"], layer: ["layer"], palette: [] };
  const prompts = (snap?.doc.calls ?? []).filter((x) => !x.schema && (!steps[r.kind] || steps[r.kind].includes(x.step))).map((x) => ({ step: x.step, prompt: x.prompt }));
  const references = (snap?.doc.order.references ?? d?.references.filter((x) => !d.generated?.includes(x)) ?? []).filter((id) => c.assets.some((a) => a.id === id));
  // With nothing ticked, the person liked all of it: the usual qualities of this kind stand in until it has been studied.
  const usual: Partial<Record<SaveKind, string[]>> = { character: ["Character accuracy", "Pixel-art quality", "Animation quality"], animation: ["Animation quality"], wallpaper: ["Overall aesthetic", "Art style", "Lighting"], icons: ["Overall aesthetic", "Art style"], theme: ["Overall aesthetic", "Color palette"], layer: ["Art style"] };
  const doc: SkillDoc = {
    ...blankSkill(), category: k.category, targets: k.targets, scope: k.scope, parts,
    rules: [...(comment.trim() ? [{ text: comment.trim().slice(0, 300), basis: "you" as const }] : []), ...(chosen.length ? chosen : usual[r.kind] ?? []).map((l) => ({ text: LIKED[l], basis: "you" as const }))],
    tags: d?.collection ? [d.collection.toLowerCase()] : [],
    good: results,
    made: { about: (snap?.doc.about as Record<string, unknown> | undefined) ?? null, prompts, brief: snap?.doc.order.brief ?? d?.prompt ?? "", settings },
    from: { kind: r.kind, snapshotId: snap?.id ?? null, themeName: r.theme?.name ?? "" },
  };
  const what = r.kind === "animation" && r.clip ? r.clip.name : r.character?.name ?? r.layer?.name ?? r.theme?.name ?? "";
  return {
    name: `${what ? `${what}: ` : ""}${k.label.toLowerCase()}`.slice(0, 80), doc, snapshotId: snap?.id ?? null,
    ask: {
      kind: k.label, liked: liked.filter((l) => l !== "Everything"), comment, results, references,
      facts: { brief: doc.made!.brief, prompts: prompts.map((p) => ({ ...p, prompt: p.prompt.slice(0, 3000) })), settings, handMade: r.kind === "palette" ? parts.palette : r.widget?.style ?? null },
    },
  };
}
