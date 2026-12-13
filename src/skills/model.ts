/** What a skill, a memory and a record of a generation are. Shared by selection, storage and the UI. */
import type { Applied, Call, CharacterDoc, Clip, Entry, Eye, Layer, Order, Recipe, Slot, Target, ThemeDoc, ThemeSound, Widget } from "../lib/api";

export const CATEGORIES = [
  "Desktop Themes", "Wallpapers", "Character Design", "Pixel Art", "Animation", "Aseprite", "Widgets", "UI & UX Design", "Color Palettes",
  "Lighting", "Composition", "Visual Effects", "Desktop Behavior", "Generation Workflows", "Negative Preferences",
] as const;

/** Where a rule comes from. Facts are recorded by the app; readings are Claude's or ChatGPT's view of a picture. */
export type Basis = "fact" | "reading" | "you";
export interface Rule { text: string; basis: Basis }
export const BASIS: Record<Basis, string> = { fact: "Recorded by the app", reading: "Read from the pictures by Claude or ChatGPT", you: "Written by you" };

export interface Reference {
  assetId: string;
  /** Which qualities to reuse, such as "line work, lighting". */
  qualities: string;
  /** Who to draw rather than how to draw. */
  likeness: boolean;
  label: string;
}

/** Settings that can be put to work directly, without generating anything. */
export interface Parts {
  recipe?: Pick<Recipe, "height" | "colors" | "outline" | "dither"> & { clips: Clip[]; palette?: string[] };
  palette?: string[];
  look?: ThemeDoc["look"];
  widgets?: Widget[];
  layers?: Layer[];
  adjust?: ThemeDoc["scene"]["adjust"];
  camera?: number;
  sound?: ThemeSound;
}

export interface SkillDoc {
  schemaVersion: 1;
  version: number;
  description: string;
  category: string;
  /** A technique helps almost any subject; a style only suits work that asks for that look. */
  scope: "technique" | "style";
  /** Which generations it can advise. Empty for skills that only carry settings, such as a widget. */
  targets: Target[];
  rules: Rule[];
  avoid: Rule[];
  tags: string[];
  /** Traits of the original subject that were kept out on purpose. */
  leftOut: string[];
  references: Reference[];
  good: string[];
  bad: string[];
  parts: Parts;
  /** What is known for certain about how the original was made. Missing for skills written by hand. */
  made: { about: Record<string, unknown> | null; prompts: { step: string; prompt: string }[]; brief: string; settings: string[] } | null;
  /** Lua for Aseprite. Runs only while `approved` is the fingerprint of `source`. */
  script: { source: string; approved: string | null } | null;
  priority: number;
  enabled: boolean;
  favorite: boolean;
  /** Describes what the app already does on its own, so it is never sent twice. */
  builtin: boolean;
  from: { kind: SaveKind; snapshotId: string | null; themeName: string } | null;
}
export type Skill = Entry<SkillDoc>;

export interface CollectionDoc { schemaVersion: 1; description: string; skills: string[]; active: boolean }
export type Collection = Entry<CollectionDoc>;

export interface MemoryDoc {
  schemaVersion: 1;
  kind: "prefer" | "avoid";
  /** Empty means everything. "interface" is for wishes no generation can use. */
  targets: (Target | "interface")[];
  status: "kept" | "suggested";
  enabled: boolean;
  /** Only for this theme, or everywhere. */
  themeId: string | null;
  source: "you" | "feedback" | "reading";
}
export type Memory = Entry<MemoryDoc>;

export interface SnapshotDoc {
  schemaVersion: 1;
  saved: boolean;
  themeId: string;
  app: string;
  seconds: number;
  order: Partial<Order>;
  about: { provider?: string; model?: string; effort?: string; software?: string; imageModel?: string | null; seed?: number | null } | null;
  calls: Call[];
  applied: Applied[];
  outputs: { wallpaper: string | null; character: string | null; layer: string | null; icons: { slot: Slot; assetId: string }[]; eyes: Eye[] | null };
  /** Added when the person saves it: how everything was set up at that moment. */
  theme?: ThemeDoc;
  character?: { name: string; doc: CharacterDoc };
  note?: string;
}
export type Snapshot = Entry<SnapshotDoc>;

export interface FeedbackDoc {
  schemaVersion: 1;
  kind: SaveKind | "test";
  verdict: "like" | "dislike" | "test";
  reasons: string[];
  comment: string;
  assets: string[];
  themeId: string | null;
  /** For tests: which side won, and what the sides were. */
  test?: { skillId: string; sides: [string, string]; better: "first" | "second" | "same" };
}
export type Feedback = Entry<FeedbackDoc>;
export type Learning = "manual" | "assisted" | "automatic";

// ---------- kinds of results ----------

export type SaveKind = "theme" | "wallpaper" | "video" | "character" | "animation" | "widget" | "icons" | "palette" | "layout" | "effect" | "layer";
export const KINDS: Record<SaveKind, { label: string; category: string; targets: Target[]; scope: SkillDoc["scope"] }> = {
  theme: { label: "Desktop theme", category: "Desktop Themes", targets: ["wallpaper", "character", "icons"], scope: "style" },
  wallpaper: { label: "Wallpaper", category: "Wallpapers", targets: ["wallpaper"], scope: "style" },
  video: { label: "Animated wallpaper", category: "Wallpapers", targets: ["wallpaper"], scope: "style" },
  character: { label: "Pixel-art character", category: "Pixel Art", targets: ["character"], scope: "technique" },
  animation: { label: "Character animation", category: "Animation", targets: ["character"], scope: "technique" },
  widget: { label: "Widget", category: "Widgets", targets: [], scope: "technique" },
  icons: { label: "Icon set", category: "UI & UX Design", targets: ["icons"], scope: "style" },
  palette: { label: "Color palette", category: "Color Palettes", targets: ["wallpaper", "icons", "layer"], scope: "style" },
  layout: { label: "Desktop layout", category: "Composition", targets: [], scope: "technique" },
  effect: { label: "Visual effect", category: "Visual Effects", targets: [], scope: "style" },
  layer: { label: "Layer", category: "Visual Effects", targets: ["layer"], scope: "style" },
};

/** What someone can say they liked, and the plain rule it becomes if nothing better is known. */
export const LIKED: Record<string, string> = {
  "Overall aesthetic": "Keep one consistent mood across the whole picture",
  "Character accuracy": "Stay faithful to the reference character's recognizable features",
  "Art style": "Match the line work, shading and texture of the references",
  "Color palette": "Keep to a small, related set of colors",
  "Lighting": "Use one clear light source and let it shape the scene",
  "Animation quality": "Keep proportions and outfit identical in every pose",
  "Pixel-art quality": "Draw clean, hard pixel edges without smoothing",
  "Widget design": "Let widgets share the theme's colors and lettering",
  "Layout": "Leave calm, empty space around what matters",
  "Visual effects": "Keep effects subtle and in the theme's colors",
  "Generation technique": "Follow the recorded steps and settings",
};
export const DISLIKED: Record<string, string> = {
  "Blurry edges": "Blurry or smoothed sprite edges",
  "Wrong proportions": "Proportions that change between poses",
  "Not like the reference": "Redesigning the reference character",
  "Too busy": "Crowded layouts and backgrounds",
  "Too many effects": "Excessive visual effects",
  "Colors are off": "Colors that clash with the theme",
  "Flat lighting": "Flat, directionless lighting",
  "Strange details": "Malformed details, stray text and leftover shapes",
};

export const blankSkill = (): SkillDoc => ({
  schemaVersion: 1, version: 0, description: "", category: "Wallpapers", scope: "technique", targets: ["wallpaper"], rules: [], avoid: [], tags: [], leftOut: [],
  references: [], good: [], bad: [], parts: {}, made: null, script: null, priority: 3, enabled: true, favorite: false, builtin: false, from: null,
});

/** The picture ids a skill holds on to. */
export const picturesOf = (d: SkillDoc) => [...new Set([...d.references.map((r) => r.assetId), ...d.good, ...d.bad])];

export async function fingerprint(source: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(source));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
