import { describe, expect, it } from "vitest";
import { pictureLayer, textLayer } from "../layers/model";
import type { Asset, ThemeDoc } from "../lib/api";
import { normalizeCharacter, normalizeTheme } from "../lib/normalize";
import { makeWidget } from "../widgets/model";
import { deedOf, stateOf, type Change } from "./fix";

const text = { ...textLayer(), id: "title" }, cat = { ...pictureLayer({ id: "pic", name: "cat.png" } as Asset), id: "cat" }, note = { ...makeWidget("note"), id: "note" };
if (note.kind === "note") note.options.text = "my secret";
const doc: ThemeDoc = normalizeTheme({ wallpaperId: "w", companion: { characterId: "c", side: "right", scale: 2 }, layers: [text, cat], widgets: [note], icons: [{ slot: "folder", assetId: "i" }] });
const recipe = normalizeCharacter({ recipe: { height: 96 } }).recipe;
const run = (c: Partial<Change> & Pick<Change, "kind">) => deedOf({ ...c }, doc, recipe, ["p1"]);
const edited = (c: Partial<Change> & Pick<Change, "kind">) => { const d = run(c); return d?.do === "edit" ? d : null; };

describe("Claude's suggestions", () => {
  it("change only what they name", () => {
    const d = edited({ kind: "moveLayer", id: "title", x: 0.4, y: null })!.doc!;
    expect([d.layers![0].x, d.layers![0].y, d.layers![1]]).toEqual([0.4, text.y, doc.layers![1]]);
    expect({ ...d, layers: 0 }).toEqual({ ...doc, layers: 0 });
    expect(edited({ kind: "hideLayer", id: "cat" })!.doc!.layers![1].hidden).toBe(true);
    expect(edited({ kind: "text", id: "title", text: "Sweet dreams" })!.doc!.layers![0].options).toMatchObject({ text: "Sweet dreams", color: null });
    expect(edited({ kind: "widgetStyle", id: "note", opacity: 1, color: "#ffffff" })!.doc!.widgets![0].style).toMatchObject({ opacity: 1, text: "#ffffff" });
    expect(edited({ kind: "wallpaper", brightness: 0.8 })!.doc!.scene.adjust).toMatchObject({ brightness: 0.8, contrast: 1 });
    expect(edited({ kind: "character", behind: true })!.doc!.companion).toMatchObject({ behind: true, side: "right", scale: 2 });
    expect(edited({ kind: "pixels", height: 64 })!.recipe).toEqual({ ...recipe, height: 64 });
  });
  it("can't leave the limits of a theme", () => {
    const d = edited({ kind: "moveLayer", id: "cat", x: 99, size: -4, opacity: NaN as number })!.doc!.layers![1];
    expect([d.x, d.size, d.opacity]).toEqual([1.5, 0.005, 1]);
    expect(edited({ kind: "accent", color: "url(x)" })!.doc!.look.accent).toBeNull();
    expect(edited({ kind: "character", side: "up" })!.doc!.companion!.side).toBe("right");
  });
  it("are refused when they point at nothing", () => {
    for (const c of [{ kind: "moveLayer", id: "gone", x: 0 }, { kind: "moveLayer", id: "title" }, { kind: "text", id: "cat", text: "x" }, { kind: "goBack", id: "p2" }, { kind: "redraw", part: "moon", instruction: "x" }, { kind: "redraw", part: "wallpaper" }, { kind: "none" }] as Change[]) expect(run(c), JSON.stringify(c)).toBeNull();
  });
  it("know what to draw again and where to go back to", () => {
    expect(run({ kind: "redraw", part: "layer", id: "cat", instruction: "wake it" })).toEqual({ do: "redraw", target: "layer", assetId: "pic", instruction: "wake it" });
    expect(run({ kind: "redraw", part: "wallpaper", instruction: "darker" })).toMatchObject({ target: "wallpaper", assetId: "w" });
    expect(run({ kind: "goBack", id: "p1" })).toEqual({ do: "goBack", pointId: "p1" });
  });
  it("never see what is written in widgets", () => {
    const s = JSON.stringify(stateOf(doc, recipe, []));
    expect(s).not.toContain("secret");
    expect(s).toContain('"id":"note"');
  });
});
