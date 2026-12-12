import { describe, expect, it } from "vitest";
import { effectLayer, shift, textLayer } from "../layers/model";
import { KINDS, makeWidget } from "../widgets/model";
import type { WidgetKind } from "./api";
import { normalizeCharacter, normalizeTheme } from "./normalize";

describe("stored documents", () => {
  it("leave a valid theme exactly as it was", () => {
    const doc = normalizeTheme({
      references: ["a"], wallpaperId: "a", paletteId: "a", scene: { camera: 1, reach: 0.4, eyes: [{ x: 0.4, y: 0.5, rx: 0.03, ry: 0.05 }], adjust: { brightness: 0.8, contrast: 1, saturation: 1, blur: 2, vignette: 0.4, tint: "#112233", tintAmount: 0.2 } },
      companion: { characterId: "c", clip: 1, side: "left", scale: 3, roam: false },
      widgets: (Object.keys(KINDS) as WidgetKind[]).map((k) => makeWidget(k)), layers: [textLayer(), effectLayer()], icons: [{ slot: "folder", assetId: "a" }, { slot: "music", assetId: "b" }],
      sound: { volume: 0.3, mix: [{ id: "1", kind: "rain", volume: 0.5 }, { id: "2", kind: "file", assetId: "s", volume: 1 }, { id: "3", kind: "drill" }, { id: "4", kind: "file" }], character: { voice: "bell", volume: 0.4, talks: true } },
    });
    expect(normalizeTheme(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
    expect(doc.sound!.mix.map((m) => m.kind)).toEqual(["rain", "file"]);
    expect(doc.widgets).toHaveLength(9);
    expect(doc.layers).toHaveLength(2);
  });
  it("repairs nonsense instead of failing", () => {
    for (const bad of [null, 5, "x", [], { scene: 3, look: [], widgets: {}, layers: [null, 4, { kind: "hologram" }] }]) {
      const d = normalizeTheme(bad);
      expect([d.scene.camera, d.widgets, d.layers, d.companion]).toEqual([1, [], [], null]);
    }
    expect(normalizeCharacter({ recipe: { clips: "no", height: 1e9 } }).recipe).toMatchObject({ height: 256, clips: [{ motion: "idle" }] });
  });
  it("drops values that could carry code or reach the network", () => {
    const d = normalizeTheme({ look: { accent: "url(https://x.test)" }, widgets: [{ kind: "note", style: { fill: "red;}", voice: "constructor" } }, { kind: "toString" }] });
    expect([d.look.accent, d.widgets![0].style.fill, d.widgets![0].style.voice, d.widgets!.length]).toEqual([null, null, null, 1]);
  });
  it("moves layers one step and stops at the ends", () => {
    const l = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(shift(l, "a", 1).map((x) => x.id)).toEqual(["b", "a", "c"]);
    expect(shift(l, "c", 1)).toBe(l);
  });
});
