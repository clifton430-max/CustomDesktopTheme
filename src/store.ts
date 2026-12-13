import { create } from "zustand";
import {
  api, captureStill, fileUrl, pickSave, reveal, THEME_FILE,
  type Asset, type Character, type CharacterDoc, type Entry, type Motion, type Recipe, type Shelf, type Theme, type ThemeDoc, type ThemeSound,
} from "./lib/api";
import type { Mode } from "./design/skin";
import { readPower, usePower, type PowerSettings } from "./power/power";
import { pictureLayer } from "./layers/model";
import { normalizeCharacter, normalizeTheme, QUIET } from "./lib/normalize";

export type View = "home" | "creator" | "character" | "widgets" | "editor" | "icons" | "sounds" | "skills" | "eyes" | "library" | "settings";
export interface Toast { id: number; text: string; bad: boolean; action?: { label: string; run: () => void } }

interface State {
  ready: boolean;
  failed: string | null;
  view: View;
  themes: Theme[];
  characters: Character[];
  /** Pictures and videos. */
  assets: Asset[];
  sounds: Asset[];
  activeId: string | null;
  characterId: string | null;
  mode: Mode;
  importing: { done: number; total: number; name: string } | null;
  saving: boolean;
  toasts: Toast[];
}

export const useStudio = create<State>(() => ({
  ready: false, failed: null, view: "home", themes: [], characters: [], assets: [], sounds: [], activeId: null, characterId: null,
  mode: "picture", importing: null, saving: false, toasts: [],
}));

const { getState: get, setState: set } = useStudio;

export const activeTheme = (s: State) => s.themes.find((t) => t.id === s.activeId) ?? null;
export const assetById = (s: Pick<State, "assets">, id: string | null | undefined) => s.assets.find((a) => a.id === id) ?? null;

// ---------- messages ----------

let toastId = 0;
export function say(text: string, opts: { bad?: boolean; action?: Toast["action"] } = {}) {
  const toast = { id: ++toastId, text, bad: opts.bad ?? false, action: opts.action };
  set((s) => ({ toasts: [...s.toasts.slice(-2), toast] }));
  setTimeout(() => dismiss(toast.id), toast.bad || toast.action ? 9000 : 4000);
}
export const dismiss = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
const apart = (all: Asset[]) => ({ assets: all.filter((a) => a.kind !== "audio"), sounds: all.filter((a) => a.kind === "audio") });
const complain = (e: unknown) => say(e instanceof Error ? e.message : String(e), { bad: true });

/** Runs an action and reports a failure instead of losing it. */
export async function attempt<T>(work: () => Promise<T>): Promise<T | null> {
  try { return await work(); } catch (e) { complain(e); return null; }
}

// ---------- loading and navigation ----------

export async function load() {
  set({ failed: null });
  try {
    const { settings, ...data } = await api.load();
    data.themes = data.themes.map((t) => ({ ...t, doc: normalizeTheme(t.doc) }));
    data.characters = data.characters.map((c) => ({ ...c, doc: normalizeCharacter(c.doc) }));
    const activeId = data.themes.some((t) => t.id === settings.activeTheme) ? settings.activeTheme : data.themes[0]?.id ?? null;
    usePower.setState({ settings: readPower(settings.power) });
    set({ ...data, ...apart(data.assets), activeId, characterId: data.characters[0]?.id ?? null, mode: (settings.mode as Mode) ?? "picture", ready: true });
  } catch (e) {
    set({ failed: e instanceof Error ? e.message : String(e) });
  }
}

export const go = (view: View) => set({ view });
export function setMode(mode: Mode) { set({ mode }); void attempt(() => api.setting("mode", mode)); }
let powerTimer = 0;
/** Performance settings. The desktop follows them at once. */
export function setPower(change: Partial<PowerSettings>) {
  const settings = { ...usePower.getState().settings, ...change };
  usePower.setState({ settings });
  clearTimeout(powerTimer);
  powerTimer = window.setTimeout(() => void attempt(() => api.setting("power", JSON.stringify(settings))), 200);
}
export function activate(id: string | null) { set({ activeId: id }); void attempt(() => api.setting("activeTheme", id)); }

// ---------- records, autosaved ----------

const timers = new Map<string, ReturnType<typeof setTimeout>>();

async function flush(shelf: Shelf, id: string) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  const entry = (get()[shelf] as Entry<unknown>[]).find((r) => r.id === id);
  if (entry) await attempt(() => api.save(shelf, id, entry.name, entry.doc));
  if (!timers.size) set({ saving: false });
}

export async function flushAll() {
  await Promise.all([...timers.keys()].map((id) => flush(get().themes.some((t) => t.id === id) ? "themes" : "characters", id)));
}

function edit(shelf: Shelf, id: string, change: { name?: string; doc?: object }) {
  set((s) => ({
    saving: true,
    [shelf]: (s[shelf] as Entry<object>[]).map((r) =>
      r.id === id ? { ...r, name: change.name ?? r.name, updated: Date.now(), doc: { ...r.doc, ...change.doc } } : r),
  }));
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => void flush(shelf, id), 500));
}

export const editTheme = (id: string, doc: Partial<ThemeDoc>) => edit("themes", id, { doc });
export const editCharacter = (id: string, doc: Partial<CharacterDoc>) => edit("characters", id, { doc });
export function rename(shelf: Shelf, id: string, name: string) {
  if (name.trim()) edit(shelf, id, { name: name.trim() });
}

export async function duplicate(shelf: Shelf, id: string) {
  const entry = (get()[shelf] as Entry<unknown>[]).find((r) => r.id === id);
  if (!entry) return;
  const copy = await attempt(() => api.save(shelf, null, `${entry.name} copy`, entry.doc));
  if (copy) set((s) => ({ [shelf]: [copy, ...s[shelf]] }));
}

export async function remove(shelf: Shelf, id: string) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  if (!timers.size) set({ saving: false });
  if ((await attempt(async () => { await api.remove(shelf, id); return true; })) === null) return;
  if (shelf === "characters") {
    for (const t of get().themes) if (t.doc.companion?.characterId === id) editTheme(t.id, { companion: null });
  }
  set((s) => ({ [shelf]: (s[shelf] as Entry<unknown>[]).filter((r) => r.id !== id) }));
  if (get().activeId === id) activate(get().themes[0]?.id ?? null);
  if (get().characterId === id) set((s) => ({ characterId: s.characters[0]?.id ?? null }));
}

// ---------- uploads ----------

export async function importPaths(paths: string[]): Promise<Asset[]> {
  const added: Asset[] = [];
  for (const [i, path] of paths.entries()) {
    const name = path.split(/[\\/]/).pop() ?? path;
    set({ importing: { done: i, total: paths.length, name } });
    await attempt(async () => {
      let asset = await api.importAsset(path);
      if (asset.kind === "video") {
        try {
          asset = await api.setStill(asset.id, await captureStill(fileUrl(asset.file)));
        } catch (e) {
          await api.deleteAsset(asset.id);
          throw new Error(`Can't add ${name}: ${(e as Error).message}`);
        }
      }
      added.push(asset);
      set((s) => ({ assets: [asset, ...s.assets] }));
    });
  }
  set({ importing: null });
  return added;
}

export async function deleteAsset(id: string) {
  await flushAll();
  if ((await attempt(async () => { await api.deleteAsset(id); return true; })) !== null) {
    set((s) => ({ assets: s.assets.filter((a) => a.id !== id) }));
  }
}

/** "night_market-02.png" becomes "Night market 02"; camera and hash names become the fallback. */
export function nameFrom(file: string, fallback: string): string {
  const words = file.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  const letters = words.replace(/[^\p{L}]/gu, "");
  if (letters.length < 3 || /^(img|dsc|screenshot|image|download)\b/i.test(words) || /^[0-9a-f ]{16,}$/i.test(words)) return fallback;
  return (words[0].toUpperCase() + words.slice(1)).slice(0, 48);
}

export async function createTheme(assets: Asset[]) {
  if (!assets.length) return;
  const doc: ThemeDoc = {
    schemaVersion: 1, prompt: "", include: ["wallpaper", "companion"],
    references: assets.map((a) => a.id), wallpaperId: assets[0].id, paletteId: assets[0].id,
    scene: { camera: 1, reach: 0.4, eyes: [] }, look: { accent: null, voice: null, corners: 0.4 },
    companion: null, collection: "",
  };
  const theme = await attempt(() => api.save("themes", null, nameFrom(assets[0].name, "Untitled theme"), doc));
  if (!theme) return;
  set((s) => ({ themes: [theme, ...s.themes], view: "creator" }));
  activate(theme.id);
}

export function addReferences(theme: Theme, assets: Asset[]) {
  const ids = assets.map((a) => a.id).filter((id) => !theme.doc.references.includes(id));
  if (!ids.length) return;
  editTheme(theme.id, {
    references: [...theme.doc.references, ...ids],
    wallpaperId: theme.doc.wallpaperId ?? ids[0], paletteId: theme.doc.paletteId ?? ids[0],
  });
}

export const defaultRecipe: Recipe = {
  lasso: [], tolerance: 0.35, height: 64, colors: 16, outline: true, dither: false,
  clips: [
    { name: "Idle", motion: "idle", frames: 6, fps: 6, energy: 1 },
    { name: "Walk", motion: "walk", frames: 8, fps: 10, energy: 1 },
    { name: "Sleep", motion: "sleep", frames: 8, fps: 4, energy: 1 },
  ],
};

export async function createCharacter(asset: Asset) {
  if (await addCharacter(asset, nameFrom(asset.name, "Untitled character"), "picture")) go("character");
}
/** Adds a character without leaving the current screen. */
export async function addCharacter(asset: Asset, name: string, source: "picture" | "poses", settings?: Partial<Recipe> | null) {
  const clip = (name: string, motion: Motion, frames: number, fps: number) => ({ name, motion, frames, fps, energy: 1 });
  const recipe: Recipe = source === "picture" ? defaultRecipe : {
    lasso: [], tolerance: 0, height: 96, colors: 32, outline: false, dither: false, poses: true,
    clips: [clip("Idle", "idle", 8, 4), clip("Walk", "walk", 8, 8), clip("Sleep", "sleep", 8, 3), clip("Jump", "jump", 10, 12), clip("Poke", "poke", 8, 12)],
  };
  const c = await attempt(() => api.save<CharacterDoc>("characters", null, name, { schemaVersion: 1, assetId: asset.id, recipe: { ...recipe, ...settings } }));
  if (c) set((s) => ({ characters: [c, ...s.characters], characterId: c.id }));
  return c;
}
export const keepAsset = (asset: Asset) => set((s) => ({ assets: [asset, ...s.assets.filter((a) => a.id !== asset.id)] }));
export const openCharacter = (id: string) => set({ characterId: id, view: "character" });

/** Opens theme files, showing the last one. */
export async function importThemes(paths: string[]) {
  let last: Theme | null = null;
  for (const [i, path] of paths.entries()) {
    set({ importing: { done: i, total: paths.length, name: path.split(/[\\/]/).pop() ?? path } });
    await attempt(async () => {
      const r = await api.importTheme(path);
      const theme: Theme = { ...r.theme, doc: normalizeTheme(r.theme.doc) };
      const characters = r.characters.map((c) => ({ ...c, doc: normalizeCharacter(c.doc) }));
      set((s) => ({ themes: [theme, ...s.themes], characters: [...characters, ...s.characters], assets: [...apart(r.assets).assets, ...s.assets], sounds: [...apart(r.assets).sounds, ...s.sounds] }));
      last = theme;
    });
  }
  set({ importing: null });
  if (last) { activate((last as Theme).id); go("home"); say(`Added ${(last as Theme).name}`); }
}

export async function exportTheme(theme: Theme) {
  const path = await pickSave("Save the theme", nameFrom(theme.name, "Theme").replace(/[\\/:*?"<>|]/g, " "));
  if (!path) return;
  await flushAll();
  if ((await attempt(async () => { await api.exportTheme(theme.id, path); return true; })) !== null) {
    say("Theme saved", { action: { label: "Show file", run: () => void reveal(path) } });
  }
}

/** Adds sound files to the library. */
export async function importSounds(paths: string[]): Promise<Asset[]> {
  const added: Asset[] = [];
  for (const path of paths) await attempt(async () => { added.push(await api.importSound(path)); });
  set((s) => ({ sounds: [...added, ...s.sounds] }));
  return added;
}

export const fileSound = (a: Asset): ThemeSound["mix"][number] => ({ id: crypto.randomUUID(), kind: "file", assetId: a.id, volume: 0.7 });

/** Uploads land wherever the person is working. */
export async function receive(paths: string[]) {
  const themes = paths.filter((p) => p.toLowerCase().endsWith(`.${THEME_FILE}`));
  if (themes.length) { if (!get().importing) await importThemes(themes); return; }
  const audio = paths.filter((p) => /\.(mp3|m4a|wav|ogg|flac)$/i.test(p)), active = activeTheme(get());
  if (audio.length) {
    if (!active) { say("Open a theme first, then add sounds to it", { bad: true }); return; }
    const added = await importSounds(audio), sound = activeTheme(get())?.doc.sound ?? QUIET;
    if (added.length) { editTheme(active.id, { sound: { ...sound, mix: [...sound.mix, ...added.map(fileSound)] } }); go("sounds"); }
    return;
  }
  if (!paths.length || get().importing) return;
  const startedIn = get().view, theme = activeTheme(get());
  const assets = await importPaths(paths);
  if (!assets.length) return;
  const current = activeTheme(get());
  if (startedIn === "editor" && current) editTheme(current.id, { layers: [...(current.doc.layers ?? []), ...assets.map(pictureLayer)] });
  else if (startedIn === "character") await createCharacter(assets[0]);
  else if (startedIn === "creator" && theme) addReferences(activeTheme(get()) ?? theme, assets);
  else await createTheme(assets);
}
