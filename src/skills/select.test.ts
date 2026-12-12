import { describe, expect, it } from "vitest";
import { NO_PLAN } from "../lib/normalize";
import type { SkillPlan } from "../lib/api";
import { blankSkill, type Collection, type Memory, type Skill, type SkillDoc } from "./model";
import { aboutWhat, clash, select, wordsOf, type Situation } from "./select";
import { normalizeSkill } from "./normalize";

const you = (...t: string[]) => t.map((text) => ({ text, basis: "you" as const }));
const skill = (name: string, doc: Partial<SkillDoc>): Skill => ({ id: name, name, created: 0, updated: 0, doc: { ...blankSkill(), rules: you(`${name} rule`), ...doc } });
const memory = (name: string, doc: Partial<Memory["doc"]> = {}): Memory => ({ id: name, name, created: 0, updated: 0, doc: { schemaVersion: 1, kind: "prefer", targets: [], status: "kept", enabled: true, themeId: null, source: "you", ...doc } });
const group = (name: string, skills: string[], active: boolean): Collection => ({ id: name, name, created: 0, updated: 0, doc: { schemaVersion: 1, description: "", skills, active } });
const at = (s: Partial<Situation> = {}, plan: Partial<SkillPlan> = {}): Situation => ({ targets: ["character"], brief: "", context: "", themeId: "t", ...s, plan: { ...NO_PLAN, ...plan } });
const names = (s: ReturnType<typeof select>) => s.chosen.map((c) => c.skill.name);

const crisp = skill("Crisp", { targets: ["character"], rules: you("Clean pixel edges"), avoid: you("Blurry sprite edges") });
const gothic = skill("Gothic pink", { targets: ["wallpaper", "character"], scope: "style", tags: ["gothic", "dark", "pink"], rules: you("Deep shadows with pink light") });
const icons = skill("Icons", { targets: ["icons"] });

describe("choosing skills", () => {
  it("takes techniques for the work at hand and leaves the rest out", () => {
    const s = select(at(), [crisp, gothic, icons], [], []);
    expect(names(s)).toEqual(["Crisp"]);
    expect(s.skipped).toEqual([{ skill: gothic, why: "Suits a different look" }]);
    expect(Object.keys(s.guides).sort()).toEqual(["character", "study"]);
  });
  it("finds a style when the brief or theme sounds like it", () => {
    const s = select(at({ brief: "A gothic bar at night" }), [gothic], [], []);
    expect([names(s), s.chosen[0].why]).toEqual([["Gothic pink"], "Matches gothic"]);
  });
  it("isn't fooled by everyday words", () => {
    const s = skill("Bold sprites", { targets: ["character"], scope: "style", tags: ["pixelart", "bold"], description: "Turns a reference into a clean character" });
    expect(names(select(at({ brief: "a pixel-art character", context: "Reference copy, a clean theme" }), [s], [], []))).toEqual([]);
  });
  it("a disabled skill never has any effect, however hard it is asked for", () => {
    const off = { ...crisp, doc: { ...crisp.doc, enabled: false } };
    const s = select(at({ brief: "crisp" }, { locked: ["Crisp"], collections: ["G"] }), [off], [group("G", ["Crisp"], true)], []);
    expect([s.chosen, s.guides, s.applied]).toEqual([[], {}, []]);
  });
  it("turning skills off for a theme, or all of them, works", () => {
    expect(names(select(at({}, { off: ["Crisp"] }), [crisp], [], []))).toEqual([]);
    const none = select(at({}, { without: true, locked: ["Crisp"] }), [crisp], [group("G", ["Crisp"], true)], [memory("Likes pink")]);
    expect([none.guides, none.applied]).toEqual([{}, []]);
  });
  it("the brief beats a saved style", () => {
    const s = select(at({ brief: "A bright sunny garden", targets: ["wallpaper"] }), [skill("Night", { targets: ["wallpaper"], tags: ["dark"] })], [], [memory("Dark scenes"), memory("Soft light")]);
    expect([names(s), s.skipped[0].why, s.memories.map((m) => m.name)]).toEqual([[], "Your brief says bright", ["Soft light"]]);
  });
  it("skills that disagree aren't sent together; the more important one stays", () => {
    const soft = skill("Soft", { targets: ["character"], priority: 2, rules: you("Blurry sprite edges for a dreamy look") });
    const s = select(at(), [soft, crisp], [], []);
    expect([names(s), s.skipped[0].why]).toEqual([["Crisp"], "Disagrees with Crisp"]);
    expect(names(select(at({}, { priority: { Soft: 5 } }), [soft, crisp], [], []))).toEqual(["Soft"]);
  });
  it("collections and locks bring in styles that wouldn't match", () => {
    expect(select(at(), [gothic], [group("Mood", ["Gothic pink"], true)], []).chosen[0].why).toBe("In Mood");
    expect(names(select(at(), [gothic], [group("Mood", ["Gothic pink"], false)], []))).toEqual([]);
    expect(names(select(at({}, { collections: ["Mood"] }), [gothic], [group("Mood", ["Gothic pink"], false)], []))).toEqual(["Gothic pink"]);
    expect(select(at({}, { locked: ["Gothic pink"] }), [gothic], [], []).chosen[0].locked).toBe(true);
  });
  it("never sends everything", () => {
    const many = Array.from({ length: 12 }, (_, i) => skill(`S${i}`, { targets: ["character"], rules: you(`thing${i} other${i}`) }));
    const s = select(at(), many, [], Array.from({ length: 20 }, (_, i) => memory(`m${i}`)));
    expect([s.chosen.length, s.skipped.length, s.memories.length]).toEqual([4, 8, 8]);
  });
  it("what the app already does by itself isn't sent again", () => {
    expect(names(select(at(), [skill("Built in", { targets: ["character"], builtin: true })], [], []))).toEqual([]);
  });
  it("memories reach the right work, and suggestions wait for approval", () => {
    const list = [memory("Blurry sprites", { kind: "avoid", targets: ["character"] }), memory("Clean menus", { targets: ["interface"] }), memory("Maybe", { status: "suggested" }), memory("Elsewhere", { themeId: "other" }), memory("Everywhere")];
    const g = select(at({ targets: ["character", "wallpaper"] }), [], [], list).guides;
    expect(g.character).toEqual({ prefer: ["Everywhere"], avoid: ["Blurry sprites"], pictures: [] });
    expect(g.wallpaper).toEqual({ prefer: ["Everywhere"], avoid: [], pictures: [] });
    expect(g.study!.avoid).toEqual(["Companion: Blurry sprites"]);
    expect([aboutWhat("I dislike blurry pixel art"), aboutWhat("Clean, minimal interfaces"), aboutWhat("Subtle pink lighting")]).toEqual([["character"], ["interface"], []]);
  });
  it("understands opposites only when a text takes one side", () => {
    expect(clash(wordsOf("dark scene"), wordsOf("sunny day"))).toEqual(["dark", "sunny"]);
    expect(clash(wordsOf("dark room, bright window"), wordsOf("sunny day"))).toBeNull();
  });
});

describe("stored skills", () => {
  it("survive a round trip and are repaired when damaged", () => {
    const d = normalizeSkill({ ...gothic.doc, parts: { palette: ["#112233", "red"], recipe: { height: 64, clips: [] }, look: { accent: "#ff0000" } }, script: { source: "print(1)", approved: null } });
    expect(normalizeSkill(JSON.parse(JSON.stringify(d)))).toEqual(d);
    expect(d.parts.palette).toEqual(["#112233"]);
    expect(normalizeSkill({ rules: ["plain text", 4, null], targets: ["character", "moon"], priority: 99 })).toMatchObject({ rules: [{ text: "plain text", basis: "you" }], targets: ["character"], priority: 5 });
    expect(normalizeSkill(null).rules).toEqual([]);
  });
});
