import { describe, expect, it } from "vitest";
import { contrast, deriveSkin, toHex, toLch, type Mode } from "./skin";
import type { Analysis } from "../lib/api";

const picture = (lightness: number, ...hexes: string[]): Analysis => ({
  swatches: hexes.map((hex, i) => ({ hex, share: 1 / (i + 2) })), lightness, contrast: 0.5, chroma: 0.08, warmth: 0,
});
const pictures = {
  gothicPink: picture(0.3, "#0a0508", "#4a1450", "#ec80a0", "#ffffff", "#a03060"),
  pastelSky: picture(0.88, "#cfe8ff", "#ffe3ee", "#fff7d6"),
  greyscale: picture(0.5, "#111111", "#808080", "#f0f0f0"),
  neon: picture(0.5, "#00ff00", "#ffff00", "#ff00ff"),
  oneColour: picture(0.1, "#000000"),
};

describe("skin", () => {
  it("round-trips colours", () => {
    for (const h of ["#ec80a0", "#123456", "#ffffff"]) expect(toHex(toLch(h))).toBe(h);
  });

  for (const [name, p] of Object.entries(pictures)) {
    for (const mode of ["picture", "light", "dark"] as Mode[]) {
      it(`keeps ${name} readable in ${mode} mode`, () => {
        const c = deriveSkin(p, null, mode).colors;
        for (const bg of [c.ground, c.panel, c.raised]) {
          expect(contrast(c.ink, bg)).toBeGreaterThan(7);
          expect(contrast(c.muted, bg)).toBeGreaterThan(4.5);
        }
        expect(contrast(c["on-accent"], c.accent)).toBeGreaterThan(4.5);
        expect(contrast(c.accent, c.panel)).toBeGreaterThan(3);
      });
    }
  }

  it("takes its accent hue and its light or dark ground from the picture", () => {
    const s = deriveSkin(pictures.gothicPink, null, "picture");
    expect(s.dark).toBe(true);
    const hue = toLch(s.colors.accent)[2];
    expect(hue > -20 && hue < 20).toBe(true);
    expect(deriveSkin(pictures.pastelSky, null, "picture").dark).toBe(false);
  });

  it("respects the person's own choices", () => {
    const s = deriveSkin(pictures.gothicPink, { accent: "#20c080", voice: "pixel", corners: 0 }, "light");
    expect([s.dark, s.voice, s.radius]).toEqual([false, "pixel", 0]);
    expect(Math.abs(toLch(s.colors.accent)[2] - toLch("#20c080")[2])).toBeLessThan(4);
  });
});
