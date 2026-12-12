import { describe, expect, it } from "vitest";
import { daysUntil, monthGrid, snap } from "./model";

describe("widgets", () => {
  it("counts calendar days, even late at night and across clock changes", () => {
    expect(daysUntil("2026-12-13", new Date(2026, 11, 12, 23, 59))).toBe(1);
    expect(daysUntil("2026-03-30", new Date(2026, 2, 1, 12))).toBe(29);
    expect(daysUntil("2026-12-01", new Date(2026, 11, 12))).toBe(-11);
    expect(daysUntil("")).toBeNull();
  });
  it("lays out months from either first day", () => {
    const sunday = monthGrid(2026, 10, false), monday = monthGrid(2026, 10, true); // 1 Nov 2026 is a Sunday
    expect(sunday[0]).toBe(1);
    expect(monday.indexOf(1)).toBe(6);
    expect([sunday.length % 7, monday.length % 7]).toEqual([0, 0]);
    expect(sunday.filter(Boolean)).toHaveLength(30);
  });
  it("snaps near edges and the centre and stays on screen", () => {
    expect([snap(0.004, 1000), snap(0.503, 1000), snap(1.7, 1000), snap(0.3, 1000)]).toEqual([0, 0.5, 1, 0.3]);
  });
});
