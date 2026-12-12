import { describe, expect, it } from "vitest";
import { blank, colorsIn, dab, fill, fit, fromHex, line, moved, same, tight, toHex, type Rgb } from "./pixels";

const red: Rgb = [200, 10, 10], size = { w: 8, h: 6 };
const alpha = (p: Uint8ClampedArray, x: number, y: number, w = 8) => p[(y * w + x) * 4 + 3];

describe("frame editing", () => {
  it("draws lines without gaps and stays inside the frame", () => {
    const seen: string[] = [];
    line(0, 0, 5, 2, (x, y) => seen.push(`${x},${y}`));
    expect([seen[0], seen.at(-1), seen.length]).toEqual(["0,0", "5,2", 6]);
    const p = blank(size);
    dab(p, size, 0, 0, 3, red); dab(p, size, 7, 5, 4, red);
    expect([alpha(p, 1, 1), alpha(p, 2, 2), alpha(p, 7, 5)]).toEqual([255, 0, 255]);
  });
  it("fills only the connected area, and erases with no colour", () => {
    const p = blank(size);
    for (let y = 0; y < 6; y++) dab(p, size, 3, y, 1, red);
    fill(p, size, 0, 0, [1, 2, 3]);
    expect([alpha(p, 2, 5), alpha(p, 4, 0)]).toEqual([255, 0]);
    fill(p, size, 3, 2, null);
    expect([alpha(p, 3, 0), alpha(p, 2, 0)]).toEqual([0, 255]);
  });
  it("trims around the middle and the ground, and fits back without moving anything", () => {
    const p = blank(size);
    dab(p, size, 2, 4, 1, red);
    const small = tight([p], size);
    expect(small).toEqual({ w: 4, h: 2 });
    expect(same(fit(fit(p, size, small), small, size), p)).toBe(true);
  });
  it("moves, compares and lists colours", () => {
    const p = blank(size);
    dab(p, size, 1, 1, 1, red);
    const m = moved(p, size, 2, -1);
    expect([alpha(m, 3, 0), alpha(m, 1, 1), same(p, m), same(moved(m, size, -2, 1), p)]).toEqual([255, 0, false, true]);
    expect(colorsIn([p])).toEqual([toHex(red)]);
    expect(fromHex(toHex(red))).toEqual(red);
  });
});
