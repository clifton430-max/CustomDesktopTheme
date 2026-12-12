/** Skills can be old, hand-edited or from a stranger. Whatever is stored comes out complete and valid. */
import { hexOf, normalizeCharacter, normalizeTheme, read } from "../lib/normalize";
import type { Target } from "../lib/api";
import { blankSkill, KINDS, type CollectionDoc, type FeedbackDoc, type MemoryDoc, type Parts, type Rule, type SaveKind, type SkillDoc, type SnapshotDoc } from "./model";

const { obj, arr, num, str, flag, one, id } = read;
const TARGETS: readonly Target[] = ["wallpaper", "character", "layer", "icons"];
const kinds = Object.keys(KINDS) as SaveKind[];
const texts = (v: unknown, most: number, long: number) => arr(v, most).map((t) => str(t, long).trim()).filter(Boolean);
const ids = (v: unknown, most = 60) => [...new Set(arr(v, most).map(id).filter((x): x is string => !!x))];
const targets = (v: unknown) => TARGETS.filter((t) => arr(v).includes(t));

function rules(v: unknown): Rule[] {
  return arr(v, 40).map((r) => (typeof r === "string" ? { text: r, basis: "you" } : obj(r)))
    .map((r) => ({ text: str(r.text, 300).trim(), basis: one(r.basis, ["fact", "reading", "you"] as const, "you") })).filter((r) => r.text);
}

/** Settings go through the same checks as a theme's, by way of a theme. */
function parts(v: unknown): Parts {
  const p = obj(v), t = normalizeTheme({ look: p.look, widgets: p.widgets, layers: p.layers, scene: { camera: p.camera, adjust: p.adjust }, sound: p.sound });
  const r = p.recipe ? normalizeCharacter({ recipe: p.recipe }).recipe : null, palette = arr(p.palette, 32).map(hexOf).filter((c): c is string => !!c);
  return {
    ...(r && { recipe: { height: r.height, colors: r.colors, outline: r.outline, dither: r.dither, clips: r.clips.map(({ drawn: _, ...c }) => c), ...(r.palette && { palette: r.palette }) } }),
    ...(palette.length && { palette }), ...(p.look ? { look: t.look } : {}), ...(t.widgets?.length && { widgets: t.widgets }), ...(t.layers?.length && { layers: t.layers }),
    ...(t.scene.adjust && { adjust: t.scene.adjust }), ...(typeof p.camera === "number" && { camera: t.scene.camera }), ...(t.sound && { sound: t.sound }),
  };
}

export function normalizeSkill(raw: unknown): SkillDoc {
  const d = obj(raw), b = blankSkill(), made = obj(d.made), script = obj(d.script), from = obj(d.from);
  return {
    schemaVersion: 1, version: Math.round(num(d.version, 0, 1e6, 0)), description: str(d.description, 400), category: str(d.category, 40).trim() || b.category,
    scope: one(d.scope, ["technique", "style"], "technique"), targets: targets(d.targets), rules: rules(d.rules), avoid: rules(d.avoid),
    tags: texts(d.tags, 20, 30), leftOut: texts(d.leftOut, 20, 160),
    references: arr(d.references, 24).map(obj).flatMap((r) => {
      const assetId = id(r.assetId);
      return assetId ? [{ assetId, qualities: str(r.qualities, 160), likeness: flag(r.likeness, false), label: str(r.label, 80) }] : [];
    }),
    good: ids(d.good, 24), bad: ids(d.bad, 24), parts: parts(d.parts),
    made: d.made ? {
      about: made.about ? obj(made.about) : null, brief: str(made.brief, 8000), settings: texts(made.settings, 40, 200),
      prompts: arr(made.prompts, 12).map(obj).map((p) => ({ step: str(p.step, 40), prompt: str(p.prompt, 12000) })),
    } : null,
    script: typeof script.source === "string" && script.source.trim() ? { source: str(script.source, 100_000), approved: typeof script.approved === "string" ? script.approved : null } : null,
    priority: Math.round(num(d.priority, 1, 5, 3)), enabled: flag(d.enabled, true), favorite: flag(d.favorite, false), builtin: flag(d.builtin, false),
    from: d.from ? { kind: one(from.kind, kinds, "theme"), snapshotId: id(from.snapshotId), themeName: str(from.themeName, 80) } : null,
  };
}

export const normalizeCollection = (raw: unknown): CollectionDoc => {
  const d = obj(raw);
  return { schemaVersion: 1, description: str(d.description, 300), skills: ids(d.skills, 200), active: flag(d.active, false) };
};

export function normalizeMemory(raw: unknown): MemoryDoc {
  const d = obj(raw);
  return {
    schemaVersion: 1, kind: one(d.kind, ["prefer", "avoid"], "prefer"), targets: ([...TARGETS, "interface"] as const).filter((t) => arr(d.targets).includes(t)),
    status: one(d.status, ["kept", "suggested"], "kept"), enabled: flag(d.enabled, true), themeId: id(d.themeId), source: one(d.source, ["you", "feedback", "reading"], "you"),
  };
}

export function normalizeFeedback(raw: unknown): FeedbackDoc {
  const d = obj(raw), t = obj(d.test), sides = arr(t.sides, 2).map((s) => str(s, 60));
  return {
    schemaVersion: 1, kind: one(d.kind, [...kinds, "test"] as const, "theme"), verdict: one(d.verdict, ["like", "dislike", "test"], "like"), reasons: texts(d.reasons, 20, 80),
    comment: str(d.comment, 2000), assets: ids(d.assets), themeId: id(d.themeId),
    ...(id(t.skillId) && sides.length === 2 && { test: { skillId: id(t.skillId)!, sides: sides as [string, string], better: one(t.better, ["first", "second", "same"], "same") } }),
  };
}

/** Records are written by the app itself, so this only guards the parts the screen reads. */
export function normalizeSnapshot(raw: unknown): SnapshotDoc {
  const d = obj(raw), o = obj(d.outputs);
  return {
    ...(d as unknown as SnapshotDoc), schemaVersion: 1, saved: flag(d.saved, false), themeId: str(d.themeId, 80), app: str(d.app, 20), seconds: num(d.seconds, 0, 1e6, 0),
    order: obj(d.order), about: d.about ? obj(d.about) : null, calls: arr(d.calls, 40).map(obj).filter((c) => typeof c.prompt === "string" && Array.isArray(c.pictures)) as unknown as SnapshotDoc["calls"],
    applied: arr(d.applied, 60).map(obj).filter((a) => typeof a.name === "string") as unknown as SnapshotDoc["applied"],
    outputs: { wallpaper: id(o.wallpaper), character: id(o.character), layer: id(o.layer), icons: arr(o.icons, 20).map(obj).filter((i) => id(i.assetId)) as never, eyes: Array.isArray(o.eyes) ? (o.eyes as never) : null },
    ...(d.theme ? { theme: normalizeTheme(d.theme) } : {}),
  };
}
