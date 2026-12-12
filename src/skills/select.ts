/**
 * Decides which saved skills and memories help one generation, and says why. Pure, so the same list is
 * shown before generating and sent with it.
 *
 * In order of weight: the person's brief, then skills they locked, then active collections, then relevance.
 */
import type { Applied, Guide, Guides, SkillPlan, Target } from "../lib/api";
import type { Collection, Memory, Skill } from "./model";

const PER_TARGET = 4;
const MEMORIES = 8;
const PICTURES = 2;

export interface Situation {
  targets: Target[];
  /** What the person asked for, in their words. */
  brief: string;
  /** Other words that describe the theme, such as its name. They help find matches but never overrule a skill. */
  context: string;
  themeId: string | null;
  plan: SkillPlan;
}
export interface Chosen { skill: Skill; targets: Target[]; why: string; locked: boolean; priority: number }
export interface Skipped { skill: Skill; why: string }
export interface Selection { chosen: Chosen[]; skipped: Skipped[]; memories: Memory[]; guides: Guides; applied: Applied[] }

const DULL = new Set("a an and are as at be but by can do for from has have i in into is it its like make makes making me my no not of on one or please so some that the their them then there this to up use very want was with you your picture pictures image style theme wallpaper character desktop pixel art pixelart reference references subject sprite sprites skill technique untitled copy feature features shape shapes detail details color colors clean clear".split(" "));

function stem(w: string): string {
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("es")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}
export const wordsOf = (t: string) => new Set((t.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 2 && !DULL.has(w)).map(stem));

/** Looks that can't both be true of one picture. */
const OPPOSITES: [string[], string[]][] = [
  [["dark", "gloomy", "night", "gothic", "moody"], ["bright", "sunny", "cheerful", "daylight", "airy"]],
  [["minimal", "minimalist", "clean", "simple", "sparse"], ["busy", "ornate", "maximalist", "cluttered", "elaborate"]],
  [["pastel", "muted", "soft", "desaturated"], ["neon", "vivid", "saturated", "garish"]],
  [["crisp", "sharp", "hard"], ["blurry", "blurred", "hazy"]],
  [["warm"], ["cold", "cool", "icy"]],
  [["realistic", "photorealistic", "photo"], ["cartoon", "anime", "flat", "chibi"]],
  [["monochrome", "greyscale", "grayscale"], ["colorful", "rainbow", "multicolored"]],
].map((p) => p.map((side) => side.map(stem)) as [string[], string[]]);

/** The two words that clash, if any. A text that mentions both sides takes neither. */
export function clash(a: Set<string>, b: Set<string>): [string, string] | null {
  for (const pair of OPPOSITES) for (const [x, y] of [pair, [pair[1], pair[0]]]) {
    const has = (s: Set<string>, side: string[]) => side.find((w) => s.has(w));
    const p = has(a, x), q = has(b, y);
    if (p && q && !has(a, y) && !has(b, x)) return [p, q];
  }
  return null;
}

function alike(a: string, b: string): boolean {
  const x = wordsOf(a), y = wordsOf(b);
  if (!x.size || !y.size) return false;
  let both = 0;
  x.forEach((w) => { if (y.has(w)) both++; });
  return both / Math.min(x.size, y.size) >= 0.6 && both >= 2;
}

const positive = (s: Skill) => wordsOf([s.name, s.doc.tags.join(" "), ...s.doc.rules.map((r) => r.text)].join(" "));
/** Only words that were chosen to describe the look. A description mentions too much in passing. */
const about = (s: Skill) => wordsOf([s.name, s.doc.tags.join(" ")].join(" "));

function disagree(a: Skill, b: Skill): boolean {
  return !!clash(positive(a), positive(b))
    || a.doc.rules.some((r) => b.doc.avoid.some((x) => alike(r.text, x.text)))
    || a.doc.avoid.some((x) => b.doc.rules.some((r) => alike(r.text, x.text)));
}

export function select(now: Situation, skills: Skill[], collections: Collection[], memories: Memory[]): Selection {
  const { plan } = now, chosen: Chosen[] = [], skipped: Skipped[] = [];
  const brief = wordsOf(now.brief), wanted = new Set([...brief, ...wordsOf(now.context)]);
  const active = collections.filter((c) => c.doc.active || plan.collections.includes(c.id));

  if (!plan.without) {
    const ranked = skills.filter((s) => s.doc.enabled && !s.doc.builtin && (s.doc.rules.length || s.doc.avoid.length || s.doc.references.length || s.doc.parts.palette))
      .map((skill) => ({ skill, targets: skill.doc.targets.filter((t) => now.targets.includes(t)) })).filter((x) => x.targets.length)
      .map((x) => {
        const locked = plan.locked.includes(x.skill.id), group = active.find((c) => c.doc.skills.includes(x.skill.id));
        const shared = [...about(x.skill)].filter((w) => wanted.has(w)), priority = plan.priority[x.skill.id] ?? x.skill.doc.priority;
        const score = (locked ? 100 : 0) + (group ? 50 : 0) + priority * 2 + Math.min(shared.length, 4) * 1.5 + (x.skill.doc.favorite ? 1 : 0);
        return { ...x, locked, group, shared, priority, score };
      })
      .sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name));
    for (const r of ranked) {
      const { skill, locked, group, shared, priority } = r;
      const skip = (why: string) => skipped.push({ skill, why });
      if (plan.off.includes(skill.id)) { skip("Turned off for this theme"); continue; }
      const against = clash(brief, positive(skill));
      if (against && !locked) { skip(`Your brief says ${against[0]}`); continue; }
      if (!locked && !group && skill.doc.scope === "style" && !shared.length) { skip("Suits a different look"); continue; }
      const other = locked ? null : chosen.find((c) => c.targets.some((t) => r.targets.includes(t)) && disagree(c.skill, skill));
      if (other) { skip(`Disagrees with ${other.skill.name}`); continue; }
      const open = r.targets.filter((t) => locked || chosen.filter((c) => c.targets.includes(t)).length < PER_TARGET);
      if (!open.length) { skip("Enough other skills already"); continue; }
      const why = locked ? "Locked to this theme" : group ? `In ${group.name}` : shared.length ? `Matches ${shared.slice(0, 3).join(", ")}` : "Helps with any subject";
      chosen.push({ skill, targets: open, why, locked, priority });
    }
  }

  const kept = plan.without ? [] : memories
    .filter((m) => m.doc.enabled && m.doc.status === "kept" && (!m.doc.themeId || m.doc.themeId === now.themeId))
    .filter((m) => !m.doc.targets.length || m.doc.targets.some((t) => now.targets.includes(t as Target)))
    .filter((m) => m.doc.kind === "avoid" || !clash(brief, wordsOf(m.name)))
    .filter((m, i, all) => all.findIndex((x) => x.name.toLowerCase() === m.name.toLowerCase()) === i)
    .sort((a, b) => Number(!!b.doc.themeId) - Number(!!a.doc.themeId) || b.updated - a.updated).slice(0, MEMORIES);

  const guides: Guides = {};
  for (const t of now.targets) {
    const here = chosen.filter((c) => c.targets.includes(t)), mine = kept.filter((m) => !m.doc.targets.length || m.doc.targets.includes(t));
    const g: Guide = {
      prefer: [
        ...here.flatMap((c) => [...c.skill.doc.rules.map((r) => r.text), ...(c.skill.doc.parts.palette?.length ? [`Build the colors around ${c.skill.doc.parts.palette.slice(0, 8).join(", ")}`] : [])]),
        ...mine.filter((m) => m.doc.kind === "prefer").map((m) => m.name),
      ],
      avoid: [...here.flatMap((c) => c.skill.doc.avoid.map((r) => r.text)), ...mine.filter((m) => m.doc.kind === "avoid").map((m) => m.name)],
      pictures: here.flatMap((c) => c.skill.doc.references.map(({ assetId, qualities, likeness }) => ({ assetId, qualities, likeness }))).slice(0, PICTURES),
    };
    g.prefer = [...new Set(g.prefer)]; g.avoid = [...new Set(g.avoid)];
    if (g.prefer.length || g.avoid.length || g.pictures.length) guides[t] = g;
  }
  // The plan for a whole theme is written once for both parts, so it needs to hear about both.
  const both = (["wallpaper", "character"] as const).filter((t) => guides[t]);
  if (both.length) {
    const say = (k: "prefer" | "avoid") => both.flatMap((t) => guides[t]![k].slice(0, 8).map((r) => `${t === "wallpaper" ? "Wallpaper" : "Companion"}: ${r}`));
    guides.study = { prefer: say("prefer"), avoid: say("avoid"), pictures: [] };
  }
  const applied: Applied[] = [
    ...chosen.map((c) => ({ kind: "skill" as const, id: c.skill.id, name: c.skill.name, version: c.skill.doc.version, targets: c.targets })),
    ...kept.map((m) => ({ kind: "memory" as const, id: m.id, name: m.name, targets: now.targets.filter((t) => !m.doc.targets.length || m.doc.targets.includes(t)) })),
  ];
  return { chosen, skipped, memories: kept, guides, applied };
}

/** Which work a remembered sentence is about, from the words in it. */
export function aboutWhat(text: string): (Target | "interface")[] {
  const t = text.toLowerCase(), found: (Target | "interface")[] = [];
  if (/\b(sprites?|pixels?|pixel.?art|characters?|companions?|poses?|animat\w*|proportions?|outfits?)\b/.test(t)) found.push("character");
  if (/\b(wallpapers?|backgrounds?|scenes?|compositions?)\b/.test(t)) found.push("wallpaper");
  if (/\b(icons?|folders?)\b/.test(t)) found.push("icons");
  if (!found.length && /\b(interfaces?|widgets?|layouts?|menus?|buttons?|windows?|fonts?|lettering)\b/.test(t)) return ["interface"];
  return found;
}
