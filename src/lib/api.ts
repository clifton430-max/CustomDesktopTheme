/** Typed mirror of `src-tauri/src/api.rs`, plus the few places the shell and a browser differ. */
import type { Rest } from "../power/power";
import type { Ambience, CharacterVoice } from "../sound/synth";
import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";

export interface Swatch { hex: string; share: number }
export interface Analysis { swatches: Swatch[]; lightness: number; contrast: number; chroma: number; warmth: number }
export interface Asset {
  id: string; kind: "image" | "gif" | "video" | "audio"; name: string; file: string; thumb: string | null;
  width: number; height: number; bytes: number; created: number; analysis: Analysis | null;
}

export type Motion = "idle" | "walk" | "run" | "sleep" | "sit" | "dance" | "jump" | "poke";
export interface Clip { name: string; motion: Motion; frames: number; fps: number; energy: number;
  /** Edited by hand: frames side by side in one picture, and how many steps each one stays. */
  drawn?: { assetId: string; holds: number[] } | null;
}
export interface Recipe {
  lasso: [number, number][]; tolerance: number; height: number; colors: number;
  outline: boolean; dither: boolean; clips: Clip[];
  /** The source is a generated sheet of six poses. */
  poses?: boolean;
  /** Exact colors to use instead of picking them from the picture. */
  palette?: string[];
}
export interface Sprite {
  sheet: string; still: string; stillWidth: number; stillHeight: number; frameWidth: number; frameHeight: number;
}

/** Ellipse over one iris. All values are fractions of the picture's width or height. */
export interface Eye { x: number; y: number; rx: number; ry: number }
export type Voice = "gothic" | "story" | "soft" | "pop" | "pixel" | "plain";
export interface ThemeDoc {
  schemaVersion: 1;
  prompt: string;
  include: string[];
  references: string[];
  wallpaperId: string | null;
  paletteId: string | null;
  scene: { camera: number; reach: number; eyes: Eye[]; adjust?: Adjust };
  look: { accent: string | null; voice: Voice | null; corners: number };
  companion: { characterId: string; clip: number; side: "left" | "right"; scale: number; roam?: boolean; hidden?: boolean;
    /** Walks on the desktop, behind other windows, instead of in front of everything. */
    behind?: boolean } | null;
  collection: string;
  /** References that were made here rather than uploaded. */
  generated?: string[];
  /** Eyes marked on pictures that aren't the current wallpaper. */
  eyesFor?: Record<string, Eye[]>;
  widgets?: Widget[];
  layers?: Layer[];
  icons?: ThemeIcon[];
  sound?: ThemeSound;
  skills?: SkillPlan;
}

/** How saved skills are used in one theme. */
export interface SkillPlan {
  without: boolean;
  /** Always used here, whatever the brief says. */
  locked: string[];
  off: string[];
  collections: string[];
  /** Importance in this theme only, 1 to 5. */
  priority: Record<string, number>;
}

export interface ThemeSound {
  /** Loudness of everything in the background, 0..1. */
  volume: number;
  /** Background sounds that play together. A file has an assetId; the others are made by the app. */
  mix: { id: string; kind: Ambience | "file"; assetId?: string; volume: number }[];
  character: { voice: CharacterVoice | "file" | null; assetId?: string; volume: number; talks: boolean };
}

/** The same nine in every theme, matching `SLOTS` in `icons.rs`. */
export const SLOTS = ["folder", "documents", "pictures", "music", "videos", "downloads", "projects", "games", "favorites"] as const;
export type Slot = (typeof SLOTS)[number];
export interface ThemeIcon { slot: Slot; assetId: string }
/** A real folder whose icon was changed here. */
export interface DressedFolder { path: string; slot: Slot; assetId: string; previous: string | null; missing: boolean }

/** Changes to the wallpaper's look that leave the picture itself alone. 1 is unchanged, except where 0 means none. */
export interface Adjust { brightness: number; contrast: number; saturation: number; blur: number; vignette: number; tint: string | null; tintAmount: number }

/** What each kind of layer remembers. Colors are null when they follow the theme. */
export interface LayerOptions {
  picture: { assetId: string; flip: boolean; pixelated: boolean; blend: "normal" | "screen" | "multiply" | "overlay" };
  text: { text: string; voice: Voice | null; color: string | null; shadow: number };
  shape: { form: "box" | "ellipse"; ratio: number; fill: string | null; corners: number; outline: number };
  effect: { effect: "petals" | "snow" | "rain" | "embers" | "fireflies" | "stars"; amount: number; speed: number; color: string | null };
}
export type LayerKind = keyof LayerOptions;
export type LayerMotion = "none" | "float" | "breathe" | "sway";
export type Layer = { [K in LayerKind]: {
  id: string; kind: K; name: string; options: LayerOptions[K]; opacity: number; hidden: boolean; locked: boolean; motion: LayerMotion;
  /** Centre, as fractions of the screen. Effects fill the screen and ignore place, size and turn. */
  x: number; y: number;
  /** Width, or letter size for text, as a fraction of the screen's width. */
  size: number; rotation: number;
  /** 0 is painted on the wallpaper, 1 is close to the viewer, -1 doesn't move with the camera at all. */
  depth: number;
} }[LayerKind];

export interface Place { name: string; region: string; latitude: number; longitude: number }
/** What each kind of widget remembers. */
export interface WidgetOptions {
  clock: { layout: "line" | "stacked"; hour24: boolean; seconds: boolean; date: boolean };
  calendar: { monday: boolean };
  weather: { place: Place | null; fahrenheit: boolean; days: boolean };
  music: Record<string, never>;
  system: { disk: boolean };
  todo: { title: string; hideDone: boolean };
  countdown: { title: string; date: string };
  dialogue: { lines: string[]; minutes: number };
  note: { text: string };
}
export type WidgetKind = keyof WidgetOptions;
export interface WidgetStyle {
  /** Null follows the theme. */
  fill: string | null; text: string | null; accent: string | null; voice: Voice | null; corners: number | null;
  opacity: number; border: number; shadow: number; align: "left" | "center" | "right"; motion: "none" | "float" | "breathe";
}
export type Widget = { [K in WidgetKind]: {
  id: string; kind: K; options: WidgetOptions[K]; style: WidgetStyle; scale: number;
  /** 0 is flush with the left or top edge and 1 with the right or bottom, so nothing can end up off screen. */
  x: number; y: number;
  hidden?: boolean; locked?: boolean;
} }[WidgetKind];
export interface Forecast { temperature: number; code: number; day: boolean; days: { day: string; code: number; high: number; low: number }[] }
export interface Playing { state: "playing" | "paused" | "nothing" | "denied" | "unsupported"; app?: string; title?: string; artist?: string }
export interface Todo { id: string; text: string; done: boolean }
export type TodoChange = { do: "add"; text: string } | { do: "toggle"; id: string } | { do: "remove"; id: string } | { do: "clearDone" };
export interface Account { access: "missing" | "signedOut" | "ready"; plan: string | null; usedPercent: number | null; resetsAt: number | null }
export type Step = "study" | "wallpaper" | "eyes" | "character" | "layer" | "icons" | "first" | "second";
export interface Generation {
  id: string; themeId: string; steps: Step[]; current: number; done: boolean; error: string | null;
  name: string | null; wallpaper: Asset | null; eyes: Eye[] | null; character: Asset | null; layer: Asset | null; icons: { slot: Slot; asset: Asset }[];
  compared: Asset[]; recorded: boolean;
}

export type Target = "wallpaper" | "character" | "layer" | "icons";
export interface Guide { prefer: string[]; avoid: string[]; pictures: { assetId: string; qualities: string; likeness: boolean }[] }
export type Guides = Partial<Record<Target | "study", Guide>>;
export interface Applied { kind: "skill" | "memory"; id: string; name: string; version?: number; targets: Target[] }
/** One request as it was really sent. */
export interface Call { step: string; schema: unknown; prompt: string; pictures: [string, string][]; answer: unknown; revised: string | null }
export interface Order {
  themeId: string; brief: string; references: string[]; wallpaper: boolean; character: boolean; shape: string;
  findEyes: string | null; drawLayer: string | null; icons: string | null;
  guides: Guides; applied: Applied[];
  replay?: { calls: Call[]; vary: boolean };
  improve?: { target: Target; assetId: string; what: string };
  compare?: { target: Target; sides: [Guides, Guides] };
}
export interface CharacterDoc {
  schemaVersion: 1; assetId: string; recipe: Recipe;
  /** The last copy opened in Aseprite, and when it had last been saved as far as we know. */
  aseprite?: { file: string; savedAt: number };
}
export interface IncomingClip { name: string; fps: number; holds: number[]; asset: Asset }
export interface Entry<D> { id: string; name: string; created: number; updated: number; doc: D }
export type Theme = Entry<ThemeDoc>;
export type Character = Entry<CharacterDoc>;
export type Shelf = "themes" | "characters";
export type SkillShelf = "skills" | "collections" | "memories" | "snapshots" | "feedback";
export interface AsepriteStatus { found: { path: string; version: string } | null; configured: string | null }

export const native = isTauri();
const BRIDGE = "http://localhost:1421";

export async function call<T>(op: string, args: object = {}): Promise<T> {
  const request = { op, ...args };
  if (native) {
    return invoke<T>("studio", { request }).catch((e) => { throw new Error(String(e)); });
  }
  let res: Response;
  try {
    res = await fetch(BRIDGE, { method: "POST", body: JSON.stringify(request) });
  } catch {
    throw new Error("The development bridge isn't running. Start it with: npm run bridge");
  }
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

export const api = {
  load: () => call<{
    themes: Theme[]; characters: Character[]; assets: Asset[];
    settings: { mode: string | null; activeTheme: string | null; power: string | null };
  }>("load"),
  importAsset: (path: string) => call<Asset>("importAsset", { path }),
  importSound: (path: string) => call<Asset>("importSound", { path }),
  setStill: (assetId: string, pngBase64: string) => call<Asset>("setStill", { assetId, pngBase64 }),
  deleteAsset: (assetId: string) => call<null>("deleteAsset", { assetId }),
  save: <D,>(shelf: Shelf | SkillShelf, id: string | null, name: string, doc: D) =>
    call<Entry<D>>("saveRecord", { shelf, id, name, doc }),
  remove: (shelf: Shelf | SkillShelf, id: string) => call<null>("deleteRecord", { shelf, id }),
  cropAsset: (assetId: string, r: { x: number; y: number; width: number; height: number }) => call<Asset>("cropAsset", { assetId, ...r }),
  runScript: (assetId: string, recipe: Recipe, source: string, approved: string) => call<string>("runScript", { assetId, recipe, source, approved }),
  writeText: (path: string, text: string) => call<null>("writeText", { path, text }),
  exportTheme: (id: string, path: string) => call<null>("exportTheme", { id, path }),
  importTheme: (path: string) => call<{ theme: Theme; characters: Character[]; assets: Asset[] }>("importTheme", { path }),
  keepIcon: (slot: Slot, pngBase64: string) => call<{ slot: Slot; asset: Asset }>("keepIcon", { slot, pngBase64 }),
  folders: () => call<DressedFolder[]>("folders"),
  dressFolders: (folders: { path: string; slot: Slot; assetId: string }[]) => call<DressedFolder[]>("dressFolders", { folders }),
  undressFolders: (paths: string[] | null) => call<DressedFolder[]>("undressFolders", { paths }),
  render: (assetId: string, recipe: Recipe) => call<Sprite>("renderSprite", { assetId, recipe }),
  exportSprite: (assetId: string, recipe: Recipe, name: string, dir: string) =>
    call<{ dir: string; files: string[] }>("exportSprite", { assetId, recipe, name, dir }),
  openInAseprite: (characterId: string, assetId: string, recipe: Recipe, name: string) =>
    call<{ file: string; savedAt: number }>("openInAseprite", { characterId, assetId, recipe, name }),
  keepFrames: (name: string, pngBase64: string) => call<Asset>("keepFrames", { name, pngBase64 }),
  openAnimations: (path: string) => call<IncomingClip[]>("openAnimations", { path }),
  savedAt: (path: string) => call<number>("savedAt", { path }),
  setting: (key: "mode" | "activeTheme" | "learning" | "baseline" | "secondEyes" | "power", value: string | null) => call<null>("setSetting", { key, value }),
  aseprite: () => call<AsepriteStatus>("aseprite"),
  aiAccount: () => call<Account>("aiAccount"),
  aiSignIn: () => call<string>("aiSignIn"),
  generate: (order: Partial<Order> & { themeId: string }) => call<Generation>("generate", { order }),
  generation: () => call<Generation | null>("generation"),
  stopGeneration: () => call<null>("stopGeneration"),
  writeLines: (characterAssetId: string | null, brief: string) => call<string[]>("writeLines", { characterAssetId, brief }),
  systemLoad: () => call<{ cpu: number; memory: number; disk: number | null }>("systemLoad"),
  places: (query: string) => call<Place[]>("places", { query }),
  weather: (p: Place, fahrenheit: boolean) => call<Forecast>("weather", { latitude: p.latitude, longitude: p.longitude, fahrenheit }),
  playing: () => call<Playing>("playing"),
  controlMusic: (app: string, control: "toggle" | "next" | "previous") => call<null>("controlMusic", { app, control }),
  todos: (change: TodoChange | null = null) => call<Todo[]>("todos", { change }),
  setAsepritePath: (path: string | null) => call<AsepriteStatus>("setAsepritePath", { path }),
};

export interface DesktopState { supported: boolean; themeId: string | null; muted: boolean; asleep: boolean; rest: Rest | null }

export function listen<T>(event: string, run: (payload: T) => void): () => void {
  if (!native) return () => {};
  const stop = import("@tauri-apps/api/webviewWindow").then(({ getCurrentWebviewWindow }) =>
    getCurrentWebviewWindow().listen<T>(event, (e) => run(e.payload)));
  return () => void stop.then((f) => f());
}

/** The real desktop. A browser has none, so there it reports itself unsupported. */
export const desktop = {
  state: () => (native ? invoke<DesktopState>("desktop_state") : Promise.resolve<DesktopState>({ supported: false, themeId: null, muted: false, asleep: false, rest: null })),
  show: (themeId: string) => invoke<null>("desktop_show", { themeId }).catch((e) => { throw new Error(String(e)); }),
  hide: () => invoke<null>("desktop_hide"),
  mute: (muted: boolean) => invoke<null>("set_muted", { muted }),
  front: (front: boolean) => invoke<null>("desktop_front", { front }),
  grab: (on: boolean) => invoke<null>("desktop_grab", { on }),
  onChange: (run: (s: DesktopState) => void) => listen("desktop-changed", run),
  onRest: (run: (r: Rest) => void) => listen("power", run),
  /** Where this window's contents are, so it can rest when just those spots are covered. */
  areas: (areas: [number, number, number, number][]) => (native ? invoke<null>("desktop_areas", { areas }) : Promise.resolve(null)),
  onCursor: (run: (x: number, y: number) => void) => listen<[number, number]>("cursor", ([x, y]) => run(x, y)),
};

/** A picture of part of this window, as base64 PNG. */
export const pictureOf = (r: { x: number; y: number; width: number; height: number }) => invoke<string>("picture_of", { x: r.x, y: r.y, width: r.width, height: r.height });

export const atLogin = {
  get: async () => (await import("@tauri-apps/plugin-autostart")).isEnabled(),
  set: async (on: boolean) => { const p = await import("@tauri-apps/plugin-autostart"); await (on ? p.enable() : p.disable()); },
};

export function fileUrl(path: string): string {
  if (native) return convertFileSrc(path);
  return `${BRIDGE}/file/${path.slice(path.lastIndexOf("/assets/") + 1)}`;
}

const MEDIA = ["png", "jpg", "jpeg", "webp", "bmp", "gif", "mp4", "mov", "m4v", "webm"];

export const THEME_FILE = "cdtheme";
export const SKILL_FILE = "cdskill";

/** Returns paths the native side can read. */
export const pickMedia = () => pickFiles("Pictures and video", MEDIA);
export const pickSounds = () => pickFiles("Sounds", ["mp3", "m4a", "wav", "ogg", "flac"]);
export const pickAnimations = () => pickFiles("Animations", ["aseprite", "ase", "json", "gif"]);
export const pickSkills = () => pickFiles("Skills", [SKILL_FILE, "zip", "json", "md"]);
export const pickThemes = () => pickFiles("Themes", [THEME_FILE, "zip"]);

async function pickFiles(name: string, extensions: string[]): Promise<string[]> {
  if (native) {
    const { open } = await import("@tauri-apps/plugin-dialog");
    return (await open({ multiple: true, filters: [{ name, extensions }] })) ?? [];
  }
  const files = await new Promise<File[]>((done) => {
    const input = Object.assign(document.createElement("input"), {
      type: "file", multiple: true, accept: extensions.map((e) => `.${e}`).join(),
    });
    input.onchange = () => done([...(input.files ?? [])]);
    input.oncancel = () => done([]);
    input.click();
  });
  return sendFiles(files);
}

function sendFiles(files: File[]): Promise<string[]> {
  return Promise.all(files.map(async (f) =>
    (await fetch(`${BRIDGE}/upload/${encodeURIComponent(f.name)}`, { method: "POST", body: f })).json()));
}

export async function pickPath(title: string, directory: boolean): Promise<string | null> {
  if (!native) return window.prompt(title);
  const { open } = await import("@tauri-apps/plugin-dialog");
  return open({ title, directory, multiple: false });
}

export async function pickFolders(title: string): Promise<string[]> {
  if (!native) return (window.prompt(title) ?? "").split(",").filter(Boolean);
  const { open } = await import("@tauri-apps/plugin-dialog");
  return (await open({ title, directory: true, multiple: true })) ?? [];
}

export async function pickSave(title: string, name: string, ext = THEME_FILE, kind = "Theme"): Promise<string | null> {
  if (!native) return window.prompt(title);
  const { save } = await import("@tauri-apps/plugin-dialog");
  return save({ title, defaultPath: `${name}.${ext}`, filters: [{ name: kind, extensions: [ext] }] });
}

export async function reveal(path: string) {
  if (!native) return;
  const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
  await revealItemInDir(path);
}

/** Files dropped anywhere on the window. The shell reports real paths; a browser needs an upload. */
export function onFileDrop(hover: (over: boolean) => void, drop: (paths: string[]) => void): () => void {
  if (native) {
    const stop = import("@tauri-apps/api/webview").then(({ getCurrentWebview }) =>
      getCurrentWebview().onDragDropEvent(({ payload }) => {
        if (payload.type === "enter") hover(payload.paths.length > 0);
        if (payload.type === "leave") hover(false);
        if (payload.type === "drop") { hover(false); if (payload.paths.length) drop(payload.paths); }
      }));
    return () => void stop.then((f) => f());
  }
  const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes("Files")) { e.preventDefault(); hover(true); } };
  const leave = (e: DragEvent) => { if (!e.relatedTarget) hover(false); };
  const dropped = (e: DragEvent) => {
    e.preventDefault(); hover(false);
    const files = [...(e.dataTransfer?.files ?? [])];
    if (files.length) void sendFiles(files).then(drop);
  };
  addEventListener("dragover", over); addEventListener("dragleave", leave); addEventListener("drop", dropped);
  return () => { removeEventListener("dragover", over); removeEventListener("dragleave", leave); removeEventListener("drop", dropped); };
}

/** Grabs a representative frame using the system's own video decoder. */
export function captureStill(url: string): Promise<string> {
  return new Promise((done, fail) => {
    const v = Object.assign(document.createElement("video"), { crossOrigin: "anonymous", muted: true, playsInline: true, preload: "auto" });
    const stop = setTimeout(() => fail(new Error("The video took too long to open")), 20_000);
    v.onerror = () => { clearTimeout(stop); fail(new Error("This system can't play that video format")); };
    v.onloadeddata = () => { v.currentTime = Math.min(v.duration * 0.1 || 0, 3) + 0.01; };
    v.onseeked = () => {
      clearTimeout(stop);
      const c = document.createElement("canvas");
      const s = Math.min(1, 1920 / Math.max(v.videoWidth, v.videoHeight));
      c.width = v.videoWidth * s; c.height = v.videoHeight * s;
      c.getContext("2d")!.drawImage(v, 0, 0, c.width, c.height);
      try { done(c.toDataURL("image/png").split(",")[1]); } catch (e) { fail(e as Error); }
    };
    v.src = url;
  });
}
