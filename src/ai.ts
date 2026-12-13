/** Follows theme generation and puts finished parts into the theme as they arrive. */
import { create } from "zustand";
import { api, type Account, type Applied, type Generation, type Guides, type Layer, type Order, type Target, type Theme, type ThemeDoc } from "./lib/api";
import type { Snapshot } from "./skills/model";
import { keepPoint, offerLook } from "./eyes/store";
import { choose, recipeFrom, record, recordOf } from "./skills/store";
import { pictureLayer } from "./layers/model";
import { addCharacter, attempt, editTheme, keepAsset, rename, say, useStudio } from "./store";

interface AiState { account: Account | null; checking: boolean; waiting: boolean; job: Generation | null; startedAt: number;
  /** The last one that finished, for screens that wait for it. */
  finished: Generation | null }
export const useAi = create<AiState>(() => ({ account: null, checking: false, waiting: false, job: null, startedAt: 0, finished: null }));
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

/** Skills behind the running job, for settings that apply to what it makes. */
let using: Applied[] = [];
/** The picture being redrawn, so the new one can take its place. */
let improving: string | null = null;

async function start(order: Partial<Order> & { themeId: string }) {
  using = order.applied ?? [];
  improving = order.improve?.assetId ?? null;
  const job = await attempt(() => api.generate(order));
  if (!job) return null;
  set({ job, startedAt: Date.now(), finished: null });
  void follow();
  return job.id;
}

/** What the person's uploads are, leaving out pictures made here. */
const uploads = (theme: Theme) => theme.doc.references.filter((r) => !theme.doc.generated?.includes(r));
const backdrop = (theme: Theme) => (theme.doc.wallpaperId ? [theme.doc.wallpaperId] : theme.doc.references.slice(0, 1));

export const targetsOf = (theme: Theme): Target[] => [...(theme.doc.include.includes("wallpaper") ? ["wallpaper" as const] : []), ...(theme.doc.include.includes("companion") ? ["character" as const] : [])];

export function createWithAi(theme: Theme) {
  const targets = targetsOf(theme), { guides, applied } = choose(theme, targets, theme.doc.prompt);
  return start({
    themeId: theme.id, brief: theme.doc.prompt, references: uploads(theme), wallpaper: targets.includes("wallpaper"), character: targets.includes("character"), shape: shape(), guides, applied,
  });
}

export function findEyes(theme: Theme) {
  if (!theme.doc.wallpaperId) return;
  return start({ themeId: theme.id, findEyes: theme.doc.wallpaperId });
}

/** One see-through picture that matches the wallpaper, added as a layer. */
export function drawLayer(theme: Theme, what: string) {
  const { guides, applied } = choose(theme, ["layer"], what);
  return start({ themeId: theme.id, references: backdrop(theme), drawLayer: what, guides, applied });
}

/** A family of folder icons in the wallpaper's style. */
export function drawIcons(theme: Theme, wishes: string) {
  const { guides, applied } = choose(theme, ["icons"], wishes);
  return start({ themeId: theme.id, references: backdrop(theme), icons: wishes, guides, applied });
}

/** Redraws one result with a change, keeping the rest. */
export function improveResult(theme: Theme, target: Target, assetId: string, what: string) {
  const { guides, applied } = choose(theme, [target], what);
  // Carried along, so a picture that was improved twice still knows what was asked for first.
  const brief = recordOf(assetId)?.doc.order.brief || theme.doc.prompt;
  return start({ themeId: theme.id, brief, shape: shape(), improve: { target, assetId, what }, guides, applied });
}

/**
 * Makes a recorded generation again. With its prompts on record they are sent word for word; older ones
 * start over from the same brief and references.
 */
export function makeAgain(snapshot: Snapshot, themeId: string, vary: boolean) {
  const { order, calls } = snapshot.doc, drawn = calls.filter((c) => !c.schema);
  if (drawn.length) return start({ themeId, brief: order.brief, references: order.references, shape: order.shape, applied: snapshot.doc.applied, replay: { calls, vary } });
  const brief = `${order.brief ?? ""}${vary ? "\nMake a new variation: same style and mood, different pose and composition." : ""}`;
  return start({ themeId, brief, references: order.references ?? [], wallpaper: !!order.wallpaper, character: !!order.character, shape: order.shape ?? shape() });
}

/** The same request twice, changed only by the skills on each side. Uses two generations. */
export const compare = (theme: Theme, target: Target, brief: string, sides: [Guides, Guides]) =>
  start({ themeId: theme.id, brief, references: target === "layer" || target === "icons" ? backdrop(theme) : uploads(theme), shape: shape(), compare: { target, sides } });

/** Puts a finished set in the theme, keeping the old one a click away. */
export function putIcons(theme: Theme, made: Generation["icons"]) {
  made.forEach((m) => keepAsset(m.asset));
  const before = theme.doc.icons ?? [];
  editTheme(theme.id, { icons: made.map((m) => ({ slot: m.slot, assetId: m.asset.id })) });
  say("New icons are in the theme", before.length ? { action: { label: "Use the old ones", run: () => editTheme(theme.id, { icons: before }) } } : {});
}

const applied = new Set<string>();

async function apply(job: Generation) {
  // Before the first picture changes the theme, remember how it was.
  if ((job.wallpaper || job.character || job.layer || job.icons.length) && !applied.has(`${job.id}:point`)) { applied.add(`${job.id}:point`); await keepPoint(job.themeId, "Before new pictures"); }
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
    const layers = t?.doc.layers ?? [], old = layers.find((l) => l.kind === "picture" && l.options.assetId === improving);
    if (t && old?.kind === "picture") {
      // Same place and settings, with the earlier one hidden underneath in case it was better.
      const next = { ...structuredClone(old), id: crypto.randomUUID(), options: { ...old.options, assetId: job.layer.id } };
      editTheme(t.id, { layers: layers.flatMap((l) => (l.id === old.id ? [{ ...l, hidden: true } as Layer, next as Layer] : [l])) });
    } else if (t) editTheme(t.id, { layers: [...layers, { ...pictureLayer(job.layer), size: 0.22 } as Layer] });
  }
  if (job.icons.length && once("icons")) {
    const t = theme();
    if (t) putIcons(t, job.icons);
  }
  if (job.character && once("character")) {
    keepAsset(job.character);
    const c = await addCharacter(job.character, theme()?.name ?? "Companion", "poses", recipeFrom(using));
    if (c && theme()) {
      const side = theme()!.doc.companion?.side ?? "right";
      const behind = theme()!.doc.companion?.behind;
      editTheme(job.themeId, { companion: { characterId: c.id, clip: 0, side, scale: 2, roam: true, ...(behind && { behind }) } });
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
        if (job.recorded) await record(job.id);
        set({ job: null, startedAt: 0, finished: job });
        // A whole new wallpaper or character deserves a second look; a single layer can wait to be asked.
        if (!job.error && (job.wallpaper || job.character)) offerLook(job.themeId);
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
