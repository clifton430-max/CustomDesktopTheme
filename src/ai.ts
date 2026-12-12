/** Follows theme generation and puts finished parts into the theme as they arrive. */
import { create } from "zustand";
import { api, type Account, type Generation, type Layer, type Theme, type ThemeDoc } from "./lib/api";
import { pictureLayer } from "./layers/model";
import { addCharacter, attempt, editTheme, keepAsset, rename, say, useStudio } from "./store";

interface AiState { account: Account | null; checking: boolean; waiting: boolean; job: Generation | null; startedAt: number }
export const useAi = create<AiState>(() => ({ account: null, checking: false, waiting: false, job: null, startedAt: 0 }));
const { getState: get, setState: set } = useAi;

export async function checkAccount() {
  if (get().checking) return;
  set({ checking: true });
  const account = await attempt(api.aiAccount);
  set((s) => ({ checking: false, account: account ?? s.account }));
}

export async function connect() {
  if ((await attempt(api.aiSignIn)) === null) return;
  set({ waiting: true });
  const until = Date.now() + 5 * 60_000;
  while (Date.now() < until && get().waiting) {
    await new Promise((r) => setTimeout(r, 3000));
    const account = await api.aiAccount().catch(() => null);
    if (account?.access === "ready") { set({ account, waiting: false }); say("ChatGPT is connected"); return; }
  }
  set({ waiting: false });
}

export const stopWaiting = () => set({ waiting: false });

/** The screen's shape in small whole numbers, which image models follow better than exact pixels. */
function shape(): string {
  const r = screen.width / screen.height;
  return ([["16:10", 1.6], ["16:9", 1.778], ["21:9", 2.333], ["3:2", 1.5], ["4:3", 1.333], ["32:9", 3.556]] as [string, number][])
    .reduce((a, b) => (Math.abs(b[1] - r) < Math.abs(a[1] - r) ? b : a))[0];
}

async function start(order: Parameters<typeof api.generate>[0]) {
  const job = await attempt(() => api.generate(order));
  if (!job) return;
  set({ job, startedAt: Date.now() });
  void follow();
}

export function createWithAi(theme: Theme) {
  const made = theme.doc.generated ?? [];
  return start({
    themeId: theme.id, brief: theme.doc.prompt, references: theme.doc.references.filter((r) => !made.includes(r)),
    wallpaper: theme.doc.include.includes("wallpaper"), character: theme.doc.include.includes("companion"), shape: shape(), findEyes: null, drawLayer: null, icons: null,
  });
}

export function findEyes(theme: Theme) {
  if (!theme.doc.wallpaperId) return;
  return start({ themeId: theme.id, brief: "", references: [], wallpaper: false, character: false, shape: "", findEyes: theme.doc.wallpaperId, drawLayer: null, icons: null });
}

/** One see-through picture that matches the wallpaper, added as a layer. */
export function drawLayer(theme: Theme, what: string) {
  const references = theme.doc.wallpaperId ? [theme.doc.wallpaperId] : theme.doc.references.slice(0, 1);
  return start({ themeId: theme.id, brief: "", references, wallpaper: false, character: false, shape: "", findEyes: null, drawLayer: what, icons: null });
}

/** A family of folder icons in the wallpaper's style. */
export function drawIcons(theme: Theme, wishes: string) {
  const references = theme.doc.wallpaperId ? [theme.doc.wallpaperId] : theme.doc.references.slice(0, 1);
  return start({ themeId: theme.id, brief: "", references, wallpaper: false, character: false, shape: "", findEyes: null, drawLayer: null, icons: wishes });
}

/** Puts a finished set in the theme, keeping the old one a click away. */
export function putIcons(theme: Theme, made: Generation["icons"]) {
  made.forEach((m) => keepAsset(m.asset));
  const before = theme.doc.icons ?? [];
  editTheme(theme.id, { icons: made.map((m) => ({ slot: m.slot, assetId: m.asset.id })) });
  say("New icons are in the theme", before.length ? { action: { label: "Use the old ones", run: () => editTheme(theme.id, { icons: before }) } } : {});
}

const applied = new Set<string>();

async function apply(job: Generation) {
  const once = (part: string) => { const k = `${job.id}:${part}`; return !applied.has(k) && !!applied.add(k); };
  const theme = () => useStudio.getState().themes.find((t) => t.id === job.themeId);
  if (job.name && once("name") && theme()?.name === "Untitled theme") rename("themes", job.themeId, job.name);
  if (job.wallpaper && once("wallpaper")) {
    keepAsset(job.wallpaper);
    const t = theme();
    if (t) {
      editTheme(t.id, {
        ...withWallpaper(t.doc, job.wallpaper.id), paletteId: job.wallpaper.id,
        references: [...t.doc.references, job.wallpaper.id], generated: [...(t.doc.generated ?? []), job.wallpaper.id],
      });
    }
  }
  if (job.eyes && once("eyes")) {
    const t = theme();
    const target = job.wallpaper?.id ?? t?.doc.wallpaperId;
    if (t && target === t.doc.wallpaperId && (job.eyes.length || job.wallpaper)) editTheme(t.id, { scene: { ...t.doc.scene, eyes: job.eyes } });
    if (!job.wallpaper && !job.eyes.length) say("No open eyes found in this picture");
  }
  if (job.layer && once("layer")) {
    keepAsset(job.layer);
    const t = theme();
    if (t) editTheme(t.id, { layers: [...(t.doc.layers ?? []), { ...pictureLayer(job.layer), size: 0.22 } as Layer] });
  }
  if (job.icons.length && once("icons")) {
    const t = theme();
    if (t) putIcons(t, job.icons);
  }
  if (job.character && once("character")) {
    keepAsset(job.character);
    const c = await addCharacter(job.character, theme()?.name ?? "Companion", "poses");
    if (c && theme()) {
      const side = theme()!.doc.companion?.side ?? "right";
      editTheme(job.themeId, { companion: { characterId: c.id, clip: 0, side, scale: 2, roam: true } });
    }
  }
}

let following = false;
/** Also picks up work that was running when the window reloaded. */
export async function follow() {
  if (following) return;
  following = true;
  try {
    for (;;) {
      const job = await api.generation().catch(() => null);
      if (!job) break;
      const resumed = !get().job;
      if (resumed && job.done) break; // finished and applied before this window opened
      set((s) => ({ job, startedAt: s.startedAt || Date.now() }));
      await apply(job);
      if (job.done) {
        if (job.error && job.error !== "Stopped") say(job.error, { bad: true });
        set({ job: null, startedAt: 0 });
        void checkAccount();
        break;
      }
      await new Promise((r) => setTimeout(r, 700));
    }
  } finally {
    following = false;
  }
}

/** Switches pictures while remembering the eyes marked on each. */
export function withWallpaper(doc: ThemeDoc, id: string | null): Partial<ThemeDoc> {
  const eyesFor = { ...doc.eyesFor, ...(doc.wallpaperId ? { [doc.wallpaperId]: doc.scene.eyes } : {}) };
  return { wallpaperId: id, eyesFor, scene: { ...doc.scene, eyes: (id && eyesFor[id]) || [] } };
}
