import { describe, expect, it } from "vitest";
import { ambience, AMBIENCE, effect, VOICES_OF, type Moment } from "./synth";

const RATE = 22050;
const rms = (a: ArrayLike<number>, from = 0, to = a.length) => { let s = 0; for (let i = from; i < to; i++) s += a[i] ** 2; return Math.sqrt(s / (to - from)); };
const peak = (a: Float32Array) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

describe("built-in sounds", () => {
  for (const kind of AMBIENCE) {
    it(`${kind} is clean, gentle and loops without a seam`, () => {
      const [l, r] = ambience(kind, RATE);
      for (const c of [l, r]) {
        expect(c.every(Number.isFinite)).toBe(true);
        expect(peak(c)).toBeLessThanOrEqual(0.96);
        expect(rms(c)).toBeGreaterThan(0.015);
        expect(rms(c)).toBeLessThan(0.14);
        // The jump from the last sample to the first is no bigger than jumps inside the sound.
        const jumps = Array.from({ length: 4000 }, (_, i) => Math.abs(c[i * 40 + 1] - c[i * 40])).sort((a, b) => a - b);
        expect(Math.abs(c[0] - c[c.length - 1])).toBeLessThanOrEqual(jumps[3990] + 0.01);
        // Loudness right after the loop point matches right before it.
        const w = Math.round(RATE * 0.5), ratio = rms(c, 0, w) / rms(c, c.length - w);
        expect(ratio).toBeGreaterThan(0.25);
        expect(ratio).toBeLessThan(4);
      }
      expect(l).not.toEqual(r);
    });
  }
  it("gives the same sound every time, and a different tune for bright themes", () => {
    expect(ambience("musicbox", 8000)[0]).toEqual(ambience("musicbox", 8000)[0]);
    expect(ambience("musicbox", 8000, true)[0]).not.toEqual(ambience("musicbox", 8000, false)[0]);
  });
  it("character noises are short, start and end silent, and never clip", () => {
    for (const v of VOICES_OF) for (const m of ["poke", "lift", "drop", "talk"] as Moment[]) {
      const e = effect(v, m, RATE, 3);
      expect(e.every(Number.isFinite), `${v} ${m}`).toBe(true);
      expect(e.length / RATE).toBeLessThan(1);
      expect(peak(e)).toBeCloseTo(m === "talk" ? 0.3 : 0.6, 2);
      expect(Math.abs(e[0]), `${v} ${m} start`).toBeLessThan(0.08);
      expect(Math.abs(e[e.length - 1]), `${v} ${m} end`).toBeLessThan(0.05);
    }
  });
});
