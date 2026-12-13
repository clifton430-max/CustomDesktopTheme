/** Claude's second look, and the restore points that make every change safe to try. */
import { create } from "zustand";
import { findEyes, improveResult } from "../ai";
import { api, call, native, pictureOf, type Entry, type Recipe, type Theme, type ThemeDoc } from "../lib/api";
import { normalizeCharacter, normalizeTheme } from "../lib/normalize";
import { planOf, recordOf, useSkills } from "../skills/store";
import { attempt, editCharacter, editTheme, flushAll, say, useStudio } from "../store";
import { deedOf, isQuick, stateOf, type Finding, type Opinion } from "./fix";

export interface ClaudeStatus { access: "missing" | "signedOut" | "noPlan" | "ready"; plan: string | null }
export interface Point { id: string; name: string; created: number; theme: ThemeDoc; character: { id: string; recipe: Recipe } | null }
interface Wishes { auto: boolean; studies: boolean }
interface State {
  status: ClaudeStatus | null;
  checking: boolean;
  wishes: Wishes;
  /** The theme being looked at, or the last one. */
  themeId: string | null;
  looking: boolean;
  opinion: Opinion | null;
  error: string | null;
  done: number[];
  points: Point[];
}
export const useEyes = create<State>(() => ({ status: null, checking: false, wishes: { auto: true, studies: true }, themeId: null, looking: false, opinion: null, error: null, done: [], points: [] }));
const { getState: get, setState: set } = useEyes;

export async function checkClaude() {
  if (get().checking) return;
  set({ checking: true });
  const status = await attempt(() => call<ClaudeStatus>("claudeStatus"));
  set((s) => ({ checking: false, status: status ?? s.status }));
}
export function readWishes(raw: string | null | undefined) {
  try { const w = JSON.parse(raw ?? "{}") as Partial<Wishes>; set({ wishes: { auto: w.auto !== false, studies: w.studies !== false } }); } catch { /* keep the defaults */ }
}
export function setWishes(w: Partial<Wishes>) {
  const wishes = { ...get().wishes, ...w };
  set({ wishes });
  void attempt(() => api.setting("secondEyes", JSON.stringify(wishes)));
}
export const claudeReady = () => get().status?.access === "ready";

// ---------- restore points ----------

const characterOf = (doc: ThemeDoc) => useStudio.getState().characters.find((c) => c.id === doc.companion?.characterId) ?? null;

/** Remembers a theme as it is now. Called before anything big changes it. */
export async function keepPoint(themeId: string, why: string) {
  const theme = useStudio.getState().themes.find((t) => t.id === themeId);
  if (!theme) return;
  const c = characterOf(theme.doc);
  await attempt(() => call("keepPoint", { themeId, name: why, doc: { theme: theme.doc, character: c && { id: c.id, recipe: c.doc.recipe } } }));
  if (get().themeId === themeId) await loadPoints(themeId);
}

export async function loadPoints(themeId: string): Promise<Point[]> {
  const list = (await attempt(() => call<Entry<{ state?: { theme?: unknown; character?: { id?: unknown; recipe?: unknown } | null } }>[]>("points", { themeId }))) ?? [];
  const points = list.map((p) => {
    const c = p.doc.state?.character;
    return { id: p.id, name: p.name, created: p.created, theme: normalizeTheme(p.doc.state?.theme), character: typeof c?.id === "string" ? { id: c.id, recipe: normalizeCharacter({ recipe: c.recipe }).recipe } : null };
  }).sort((a, b) => b.created - a.created);
  set({ points });
  return points;
}

/** Brings an earlier state back. How it was just before is kept too, so going back can be undone. */
export async function goBack(themeId: string, pointId: string) {
  const p = get().points.find((x) => x.id === pointId), { assets, characters } = useStudio.getState();
  if (!p) return;
  if (p.theme.wallpaperId && !assets.some((a) => a.id === p.theme.wallpaperId)) { say("That version's wallpaper has been deleted", { bad: true }); return; }
  await keepPoint(themeId, "Before going back");
  // References and their order are a collection, not a state: keep whatever has been added since.
  const now = useStudio.getState().themes.find((t) => t.id === themeId)!.doc, references = [...new Set([...now.references, ...p.theme.references])];
  const companion = p.theme.companion && characters.some((c) => c.id === p.theme.companion!.characterId) ? p.theme.companion : now.companion;
  editTheme(themeId, { ...p.theme, references, generated: [...new Set([...(now.generated ?? []), ...(p.theme.generated ?? [])])], companion });
  if (p.character && characters.some((c) => c.id === p.character!.id)) editCharacter(p.character.id, { recipe: p.character.recipe });
  await flushAll();
  say("Back to how it was", { action: { label: "Undo", run: () => void loadPoints(themeId).then((l) => l[0] && goBack(themeId, l[0].id)) } });
}

// ---------- looking ----------

/** The person's own words for what is on screen now, not what they were turned into. */
export function wordsFor(theme: Theme) {
  const c = characterOf(theme.doc), r = recordOf(theme.doc.wallpaperId, useSkills.getState().snapshots) ?? recordOf(c?.doc.assetId, useSkills.getState().snapshots);
  return { brief: r?.doc.order.brief?.trim() || theme.doc.prompt.trim(), record: r };
}

/** Waits for the preview to finish drawing, then takes its picture. */
async function photograph(): Promise<string | null> {
  // A hidden window draws nothing, so there would be no picture to wait for.
  if (!native || document.hidden) return null;
  await new Promise((r) => setTimeout(r, 1500));
  const r = document.querySelector("[data-screen]")?.getBoundingClientRect();
  if (!r || r.width < 100) return null;
  document.documentElement.dataset.photo = "1"; // hides messages that float over the preview
  try {
    await new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); setTimeout(done, 1000); });
    return await pictureOf(r).catch(() => null);
  } finally { delete document.documentElement.dataset.photo; }
}

export async function look(theme: Theme, focus = "") {
  if (get().looking) return;
  set({ looking: true, themeId: theme.id, opinion: null, error: null, done: [] });
  try {
    await flushAll();
    const points = await loadPoints(theme.id), desktop = await photograph();
    const now = useStudio.getState().themes.find((t) => t.id === theme.id) ?? theme, { doc } = now, c = characterOf(doc), { assets } = useStudio.getState();
    const { brief, record } = wordsFor(now), uploads = doc.references.filter((r) => !doc.generated?.includes(r)), has = (id?: string | null): id is string => !!id && assets.some((a) => a.id === id);
    // Earlier wallpapers worth comparing: different from now and from each other, newest first.
    const older = points.filter((p, i) => has(p.theme.wallpaperId) && p.theme.wallpaperId !== doc.wallpaperId && points.findIndex((q) => q.theme.wallpaperId === p.theme.wallpaperId) === i).slice(0, 2);
    const pictures = [
      ...(has(doc.wallpaperId) ? [{ label: "The wallpaper on its own", assetId: doc.wallpaperId }] : []),
      ...(has(c?.doc.assetId) ? [{ label: "The desktop character's pose sheet", assetId: c.doc.assetId }] : []),
      ...uploads.filter(has).slice(0, 3).map((assetId) => ({ label: "A reference the person uploaded", assetId })),
      ...older.map((p) => ({ label: `The wallpaper of the earlier state ${p.id}`, assetId: p.theme.wallpaperId! })),
    ];
    const prompts = Object.fromEntries((record?.doc.calls ?? []).filter((x) => !x.schema).map((x) => [x.step, x.prompt.slice(0, 2500)]));
    const opinion = await call<Opinion>("review", { question: {
      brief, focus, prompts: Object.keys(prompts).length ? prompts : "Not recorded",
      preferences: planOf(now).without ? [] : (record?.doc.applied ?? []).map((a) => a.name),
      state: stateOf(doc, c?.doc.recipe ?? null, points.slice(0, 8).map((p) => ({ id: p.id, name: p.name, when: new Date(p.created).toLocaleString() }))), pictures, desktop,
    } });
    set({ opinion: { ...opinion, findings: (opinion.findings ?? []).slice(0, 6), good: opinion.good ?? [] } });
  } catch (e) {
    set({ error: e instanceof Error ? e.message : String(e) });
  } finally { set({ looking: false }); }
}

export function deedFor(theme: Theme, f: Finding) {
  return deedOf(f.change, theme.doc, characterOf(theme.doc)?.doc.recipe ?? null, get().points.map((p) => p.id));
}

/** Carries out accepted suggestions, after one restore point for all of them. */
export async function accept(themeId: string, which: number[]) {
  const { opinion } = get();
  if (!opinion || !which.length) return;
  await keepPoint(themeId, which.length === 1 ? `Before: ${opinion.findings[which[0]].title}` : "Before Claude's fixes");
  let changed = 0;
  for (const i of which) {
    const theme = useStudio.getState().themes.find((t) => t.id === themeId), f = opinion.findings[i];
    if (!theme || !f) continue;
    const deed = deedFor(theme, f), c = characterOf(theme.doc);
    if (!deed) continue;
    if (deed.do === "edit") { if (deed.doc) editTheme(themeId, deed.doc); if (deed.recipe && c) editCharacter(c.id, { recipe: deed.recipe }); changed++; }
    if (deed.do === "goBack") { await goBack(themeId, deed.pointId); }
    if (deed.do === "eyes") void findEyes(theme);
    if (deed.do === "redraw") void improveResult(theme, deed.target, deed.target === "character" ? c?.doc.assetId ?? "" : deed.assetId, deed.instruction);
    set((s) => ({ done: [...s.done, i] }));
  }
  if (changed) say(changed === 1 ? "Changed" : `${changed} things changed`, { action: { label: "Undo", run: () => void loadPoints(themeId).then((l) => l[0] && goBack(themeId, l[0].id)) } });
}
export const quickOnes = (o: Opinion, done: number[], theme: Theme) => o.findings.flatMap((f, i) => (isQuick(f.change) && !done.includes(i) && deedFor(theme, f) ? [i] : []));

export function openEyes(theme: Theme, start: boolean) {
  useStudio.setState({ view: "eyes", activeId: theme.id });
  if (get().themeId !== theme.id) set({ themeId: theme.id, opinion: null, error: null, done: [], points: [] });
  if (start) void look(theme);
  else void loadPoints(theme.id);
}

/** After a generation, if the person wants that. It only takes over the screen they were waiting on. */
export function offerLook(themeId: string) {
  const s = useStudio.getState(), theme = s.themes.find((t) => t.id === themeId);
  if (!theme || !claudeReady() || !get().wishes.auto) return;
  if (s.view === "eyes" || (s.view === "creator" && s.activeId === themeId)) openEyes(theme, true);
  else say(`${theme.name} is finished`, { action: { label: "Let Claude look", run: () => openEyes(theme, true) } });
}
