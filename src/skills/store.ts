import { create } from "zustand";
import { useAi } from "../ai";
import { api, call, pickSave, reveal, SKILL_FILE, type Applied, type Asset, type Entry, type SkillShelf, type Theme } from "../lib/api";
import { NO_PLAN } from "../lib/normalize";
import { claudeReady, readWishes, useEyes } from "../eyes/store";
import { assetById, attempt, editTheme, keepAsset, say, useStudio } from "../store";
import { baseline } from "./baseline";
import { draft, type Result } from "./draft";
import { toMarkdown } from "./markdown";
import { DISLIKED, KINDS, LIKED, type Collection, type CollectionDoc, type Feedback, type FeedbackDoc, type Learning, type Memory, type MemoryDoc, type Skill, type SkillDoc, type Snapshot, type SnapshotDoc } from "./model";
import { normalizeCollection, normalizeFeedback, normalizeMemory, normalizeSkill, normalizeSnapshot } from "./normalize";
import { aboutWhat, select, type Situation } from "./select";

export interface Version { version: number; name: string; note: string; created: number; doc: SkillDoc }
interface State {
  ready: boolean;
  skills: Skill[];
  collections: Collection[];
  memories: Memory[];
  snapshots: Snapshot[];
  feedback: Feedback[];
  usage: Record<string, { uses: number; last: number }>;
  learning: Learning;
  /** Skills ChatGPT is studying right now. */
  studying: string[];
  /** The page to show when something links into Skills & Memory. */
  open: { tab: "skills" | "memory" | "records"; skillId: string | null };
}
export const useSkills = create<State>(() => ({
  ready: false, skills: [], collections: [], memories: [], snapshots: [], feedback: [], usage: {}, learning: "assisted", studying: [], open: { tab: "skills", skillId: null },
}));
const { getState: get, setState: set } = useSkills;

type Lists = { skills: Skill; collections: Collection; memories: Memory; snapshots: Snapshot; feedback: Feedback };
const put = <K extends keyof Lists>(shelf: K, r: Lists[K]) => set((s) => ({ [shelf]: [r, ...(s[shelf] as Lists[K][]).filter((x) => x.id !== r.id)] }) as Partial<State>);
const swap = <K extends keyof Lists>(shelf: K, r: Lists[K]) => set((s) => ({ [shelf]: (s[shelf] as Lists[K][]).map((x) => (x.id === r.id ? r : x)) }) as Partial<State>);

let loading: Promise<void> | null = null;
/** Runs once at a time, so the first start can't write the baseline twice. */
export const loadSkills = () => (loading ??= readSkills().finally(() => { loading = null; }));

async function readSkills() {
  const d = await attempt(() => call<Record<SkillShelf, Entry<unknown>[]> & { usage: State["usage"]; settings: { learning: string | null; baseline: string | null; secondEyes: string | null } }>("loadSkills"));
  if (!d) return;
  const all = <T,>(list: Entry<unknown>[], fix: (v: unknown) => T) => list.map((r) => ({ ...r, doc: fix(r.doc) }));
  readWishes(d.settings.secondEyes);
  set({
    ready: true, usage: d.usage, learning: (["manual", "assisted", "automatic"] as const).find((l) => l === d.settings.learning) ?? "assisted",
    skills: all(d.skills, normalizeSkill), collections: all(d.collections, normalizeCollection), memories: all(d.memories, normalizeMemory),
    snapshots: all(d.snapshots, normalizeSnapshot), feedback: all(d.feedback, normalizeFeedback),
  });
  if (!d.settings.baseline) await attempt(writeBaseline);
}

/** Once: describes the way of working that version 1.0 already had, and records themes made with it. */
async function writeBaseline() {
  const b = baseline(useStudio.getState());
  await saveSkill(null, b.skill.name, b.skill.doc, "How the studio worked when skills were added");
  for (const s of b.snapshots) put("snapshots", { ...(await api.save<SnapshotDoc>("snapshots", null, s.name, s.doc)), doc: s.doc });
  await api.setting("baseline", "1");
}

export function setLearning(learning: Learning) { set({ learning }); void attempt(() => api.setting("learning", learning)); }
export const showSkills = (open: Partial<State["open"]> = {}) => { set({ open: { tab: "skills", skillId: null, ...open } }); useStudio.setState({ view: "skills" }); };

// ---------- skills ----------

/** Saves what a skill says. Every save becomes a version that can be brought back. */
export async function saveSkill(id: string | null, name: string, doc: SkillDoc, note: string): Promise<Skill> {
  const r = await call<Skill>("saveSkill", { id, name, doc, note });
  const skill = { ...r, doc: normalizeSkill(r.doc) };
  put("skills", skill);
  return skill;
}

/** Switches and stars. They say how a skill is used, not what it says, so they make no version. */
export async function setSkill(skill: Skill, change: Partial<Pick<SkillDoc, "enabled" | "favorite" | "priority" | "category">>) {
  const now = get().skills.find((s) => s.id === skill.id) ?? skill, next = { ...now, doc: { ...now.doc, ...change } };
  swap("skills", next);
  if (!(await attempt(() => api.save("skills", next.id, next.name, next.doc)))) swap("skills", now);
}

export const versionsOf = async (id: string): Promise<Version[]> => (await call<Version[]>("skillVersions", { id })).map((v) => ({ ...v, doc: normalizeSkill(v.doc) }));

export async function duplicateSkill(s: Skill) {
  return attempt(() => saveSkill(null, `${s.name} copy`, { ...s.doc, builtin: false, enabled: !s.doc.builtin && s.doc.enabled, favorite: false, script: s.doc.script && { ...s.doc.script, approved: null } }, `Copied from ${s.name}`));
}

export async function removeEntry(shelf: keyof Lists, id: string) {
  if ((await attempt(async () => { await api.remove(shelf, id); return true; })) === null) return;
  set((s) => ({ [shelf]: (s[shelf] as Entry<unknown>[]).filter((x) => x.id !== id) }) as Partial<State>);
  if (shelf === "skills") for (const c of get().collections) if (c.doc.skills.includes(id)) void saveCollection({ ...c, doc: { ...c.doc, skills: c.doc.skills.filter((x) => x !== id) } });
}

/** Who studies results: Claude if it's there and wanted, otherwise ChatGPT. */
export function reader(): { name: string; claude: boolean } | null {
  if (claudeReady() && useEyes.getState().wishes.studies) return { name: "Claude", claude: true };
  return useAi.getState().account?.access === "ready" ? { name: "ChatGPT", claude: false } : null;
}

/** One click: keep the result as a skill now, and let ChatGPT study it while you carry on. */
export async function saveAsSkill(result: Result, liked: string[], comment: string, name?: string): Promise<Skill | null> {
  const d = draft(result, liked, comment, context());
  const first = await attempt(() => saveSkill(null, name?.trim() || d.name, d.doc, "Saved from a result"));
  if (!first) return null;
  const show = { label: "Open", run: () => showSkills({ skillId: first.id }) };
  void keepRecord(d.snapshotId);
  const who = reader();
  if (who) { say(`Saved as a skill. ${who.name} is studying why it works`, { action: show }); void studySkill(first, d, !!name?.trim()); }
  else say("Saved as a skill with the settings the app recorded", { action: show });
  return first;
}

/** These are listed under "Avoid", so saying it again would read as "avoid avoiding". */
export const withoutAvoid = (t: string) => { const r = t.replace(/^(avoid|don't|do not|never)\s+/i, ""); return r.charAt(0).toUpperCase() + r.slice(1); };

const context = () => ({ snapshots: get().snapshots, assets: useStudio.getState().assets, characters: useStudio.getState().characters });

interface Draft { name: string; doc: SkillDoc; snapshotId: string | null; ask: { kind: string; liked: string[]; comment: string; facts: object; results: string[]; references: string[] } }
async function studySkill(first: Skill, d: Draft, named: boolean) {
  set((s) => ({ studying: [...s.studying, first.id] }));
  const who = reader();
  if (who) await attempt(async () => {
    const f = await call<{ name: string; description: string; scope: "technique" | "style"; rules: string[]; avoid: string[]; tags: string[]; leftOut: string[] }>("extractSkill", { liked: d.ask, claude: who.claude });
    const now = get().skills.find((s) => s.id === first.id);
    if (!now) return; // deleted while it was being studied
    const reading = (t: string[]) => t.map((text) => ({ text, basis: "reading" as const }));
    const things = f.avoid.map(withoutAvoid);
    // The plain rules standing in for a study have done their job; the person's own words stay.
    const mine = now.doc.rules.filter((r) => r.basis !== "you" || !Object.values(LIKED).includes(r.text));
    await saveSkill(first.id, named || now.name !== first.name ? now.name : f.name, {
      ...now.doc, description: f.description, scope: f.scope, rules: [...mine, ...reading(f.rules)], avoid: [...now.doc.avoid, ...reading(things)],
      tags: [...new Set([...now.doc.tags, ...f.tags.map((t) => t.toLowerCase())])].slice(0, 16), leftOut: f.leftOut,
    }, `${who.name} studied the result`);
    say(`${named ? now.name : f.name} is ready to use`, { action: { label: "Open", run: () => showSkills({ skillId: first.id }) } });
  });
  set((s) => ({ studying: s.studying.filter((x) => x !== first.id) }));
}

/** Studies a skill that was saved while ChatGPT wasn't connected. */
export async function studyLater(skill: Skill) {
  const d = {
    name: skill.name, doc: skill.doc, snapshotId: null,
    ask: { kind: KINDS[skill.doc.from?.kind ?? "wallpaper"].label, liked: [], comment: "", facts: { brief: skill.doc.made?.brief ?? "", settings: skill.doc.made?.settings ?? [] }, results: skill.doc.good.slice(0, 3), references: [] },
  };
  await studySkill(skill, d, true);
}

export async function exportSkills(skills: Skill[]) {
  const path = await pickSave("Save skills", skills.length === 1 ? skills[0].name.replace(/[\\/:*?"<>|]/g, " ") : "Skills", SKILL_FILE, "Skills");
  if (!path) return;
  const documents = skills.map((s) => ({ name: `${s.name}.md`, text: toMarkdown(s.name, s.doc) }));
  if ((await attempt(async () => { await call("exportSkills", { ids: skills.map((s) => s.id), documents, path }); return true; })) !== null) say("Skills saved", { action: { label: "Show file", run: () => void reveal(path) } });
}

/** Adds skills from files, switched off so they can be read first. */
export async function importSkills(paths: string[]) {
  const { fromMarkdown } = await import("./markdown");
  let count = 0;
  for (const path of paths) await attempt(async () => {
    const f = await call<{ markdown?: string; name?: string; skills?: { name?: unknown; doc?: unknown }[]; assets?: Asset[] }>("openSkills", { path });
    f.assets?.forEach(keepAsset);
    const list = f.markdown !== undefined ? [fromMarkdown(f.markdown, f.name ?? "Skill")] : (f.skills ?? []).map((s) => ({ name: typeof s.name === "string" ? s.name : "Imported skill", doc: normalizeSkill(s.doc) }));
    for (const { name, doc } of list) {
      await saveSkill(null, name.slice(0, 80) || "Imported skill", { ...doc, enabled: false, favorite: false, builtin: false, script: doc.script && { ...doc.script, approved: null } }, "Opened from a file");
      count++;
    }
  });
  if (count) say(`Added ${count} ${count === 1 ? "skill" : "skills"}, switched off. Read ${count === 1 ? "it" : "them"}, then switch ${count === 1 ? "it" : "them"} on`);
}

// ---------- collections, memories, records, feedback ----------

export async function saveCollection(c: { id: string | null; name: string; doc: CollectionDoc }) {
  const r = await attempt(() => api.save("collections", c.id, c.name, c.doc));
  if (!r) return null;
  if (c.id) swap("collections", r); else put("collections", r);
  return r as Collection;
}
export async function saveMemory(m: { id: string | null; name: string; doc: MemoryDoc }) {
  const r = await attempt(() => api.save("memories", m.id, m.name.trim().slice(0, 240), m.doc));
  if (r) { if (m.id) swap("memories", r); else put("memories", r); }
  return r as Memory | null;
}
export const newMemory = (text: string, kind: MemoryDoc["kind"], more: Partial<MemoryDoc> = {}) => ({
  id: null, name: text, doc: { schemaVersion: 1 as const, kind, targets: aboutWhat(text), status: "kept" as const, enabled: true, themeId: null, source: "you" as const, ...more },
});

export async function record(id: string): Promise<void> {
  // The native side writes it when a generation finishes; fetch it and the new counts.
  const d = await call<{ snapshots: Entry<unknown>[]; usage: State["usage"] }>("loadSkills").catch(() => null);
  if (!d) return;
  set({ usage: d.usage, snapshots: d.snapshots.map((r) => ({ ...r, doc: normalizeSnapshot(r.doc) })) });
  void id;
}

export const recordOf = (assetId: string | null | undefined, list = get().snapshots) => !assetId ? null
  : list.find((s) => [s.doc.outputs.wallpaper, s.doc.outputs.character, s.doc.outputs.layer].includes(assetId) || s.doc.outputs.icons.some((i) => i.assetId === assetId)) ?? null;

/** Keeps a record for good, together with how the theme and character were set up at this moment. */
export async function keepRecord(id: string | null, note?: string): Promise<Snapshot | null> {
  const s = get().snapshots.find((x) => x.id === id);
  if (!s) return null;
  const studio = useStudio.getState(), theme = studio.themes.find((t) => t.id === s.doc.themeId);
  const character = studio.characters.find((c) => c.doc.assetId === s.doc.outputs.character);
  const { aseprite: _, ...recipe } = character?.doc ?? { aseprite: undefined };
  const doc: SnapshotDoc = {
    ...s.doc, saved: true, ...(note !== undefined && { note }), theme: s.doc.theme ?? theme?.doc,
    ...(character && !s.doc.character && { character: { name: character.name, doc: recipe as never } }),
  };
  const r = await attempt(() => api.save("snapshots", s.id, theme && s.name === "Generation" ? theme.name : s.name, doc));
  if (r) swap("snapshots", r as Snapshot);
  return r as Snapshot | null;
}

export async function giveFeedback(f: Omit<FeedbackDoc, "schemaVersion">) {
  const r = await attempt(() => api.save<FeedbackDoc>("feedback", null, f.kind, { schemaVersion: 1, ...f }));
  if (r) put("feedback", r);
  return r;
}

/**
 * Learns from a like or dislike, as far as the learning mode allows. Manual learns nothing here,
 * assisted asks first, automatic keeps what the person's own reasons say.
 */
export async function learnFrom(f: { kind: FeedbackDoc["kind"]; liked: boolean; reasons: string[]; comment: string; assets: string[]; themeId: string | null }, always = false) {
  const { learning, memories } = get();
  if (learning === "manual" && !always) return [];
  const status = always || learning === "automatic" ? "kept" as const : "suggested" as const;
  const known = memories.map((m) => m.name), label = f.kind === "test" ? "Test" : KINDS[f.kind].label;
  let found: { text: string; kind: MemoryDoc["kind"]; source: MemoryDoc["source"] }[] = f.reasons
    .map((r) => ({ text: (f.liked ? LIKED : DISLIKED)[r] ?? r, kind: f.liked ? "prefer" as const : "avoid" as const, source: "feedback" as const }));
  if (f.comment.trim() || (always && !f.reasons.length)) {
    const who = reader(), read = who ? await attempt(() => call<{ text: string; kind: MemoryDoc["kind"] }[]>("suggestMemories", { claude: who.claude, reaction: { kind: label, liked: f.liked, reasons: f.reasons, comment: f.comment, results: f.assets, known } })) : null;
    // With nobody to read it, the person's own sentence is the memory.
    found = [...found, ...(read?.map((m) => ({ ...m, source: "reading" as const })) ?? (f.comment.trim() ? [{ text: f.comment.trim(), kind: f.liked ? "prefer" as const : "avoid" as const, source: "feedback" as const }] : []))];
  }
  const fresh = found.filter((m, i) => m.text && !known.some((k) => k.toLowerCase() === m.text.toLowerCase()) && found.findIndex((x) => x.text.toLowerCase() === m.text.toLowerCase()) === i);
  const saved: Memory[] = [];
  for (const m of fresh) {
    const targets = aboutWhat(m.text), own = f.kind !== "test" ? KINDS[f.kind].targets : [];
    const r = await saveMemory(newMemory(m.text, m.kind, { status, source: m.source, targets: targets.length ? targets : own.length === 1 ? own : [] }));
    if (r) saved.push(r);
  }
  if (saved.length) {
    const n = `${saved.length} ${saved.length === 1 ? "preference" : "preferences"}`;
    say(status === "kept" ? `Remembered ${n}` : `${n} to review`, { action: { label: status === "kept" ? "See" : "Review", run: () => showSkills({ tab: "memory" }) } });
  }
  return saved;
}

// ---------- choosing for a generation ----------

export const planOf = (theme: Theme) => theme.doc.skills ?? NO_PLAN;
export const setPlan = (theme: Theme, change: Partial<typeof NO_PLAN>) => editTheme(theme.id, { skills: { ...planOf(theme), ...change } });

export function situation(theme: Theme, targets: Situation["targets"], brief: string): Situation {
  const { assets } = useStudio.getState(), a = assetById({ assets }, theme.doc.paletteId)?.analysis;
  const light = !a ? "" : a.lightness < 0.35 ? "dark" : a.lightness > 0.7 ? "bright" : "";
  return { targets, brief, context: `${theme.name} ${theme.doc.prompt} ${theme.doc.collection} ${light}`, themeId: theme.id, plan: planOf(theme) };
}
export function choose(theme: Theme, targets: Situation["targets"], brief: string) {
  const s = get();
  return select(situation(theme, targets, brief), s.skills, s.collections, s.memories);
}

/** Pixel-art settings the chosen skills bring to a new character. The first one that has any decides. */
export function recipeFrom(applied: Applied[]) {
  for (const a of applied) {
    const r = a.kind === "skill" && a.targets.includes("character") ? get().skills.find((s) => s.id === a.id && s.doc.enabled)?.doc.parts.recipe : undefined;
    if (r) return r;
  }
  return null;
}
