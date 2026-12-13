import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { later, loop, phaseOf, readPower, USUAL, usePower, type Phase } from "./power";

let now = 0, frames = new Map<number, (t: number) => void>(), id = 0;
/** Moves time on, refreshing the pretend screen 60 times a second. */
function pass(ms: number) {
  for (const end = now + ms; now < end;) {
    vi.advanceTimersByTime(1000 / 60);
    now += 1000 / 60;
    const due = [...frames.values()];
    frames.clear();
    due.forEach((f) => f(now));
  }
}
const be = (phase: Phase) => usePower.setState({ phase });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  now = 0; frames = new Map();
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("performance", { now: () => now });
  vi.stubGlobal("requestAnimationFrame", (f: (t: number) => void) => { frames.set(++id, f); return id; });
  vi.stubGlobal("cancelAnimationFrame", (n: number) => frames.delete(n));
  usePower.setState({ settings: USUAL, phase: "live", nobody: false, saving: false, desk: null });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("loop", () => {
  it("keeps to the frame rate in the settings", () => {
    for (const [fps, low, high] of [[60, 58, 61], [30, 28, 31], [15, 13, 16], [10, 9, 11]]) {
      usePower.setState({ settings: { ...USUAL, fps } });
      let n = 0;
      const l = loop(["wallpaper"], () => { n++; return true; });
      l.start(); pass(1000); l.stop();
      expect(n, `${fps} a second`).toBeGreaterThanOrEqual(low);
      expect(n, `${fps} a second`).toBeLessThanOrEqual(high);
    }
  });
  it("asks for nothing at all while resting, then carries on without a jump", () => {
    let n = 0, place = 0, longest = 0;
    const l = loop(["wallpaper"], (s) => { n++; place += s; longest = Math.max(longest, s); return true; });
    l.start(); pass(500); be("paused");
    const was = n, at = place;
    expect(frames.size + vi.getTimerCount()).toBe(0);
    pass(60_000);
    expect(n).toBe(was);
    be("live"); pass(100);
    expect(place - at).toBeLessThan(0.15);
    expect(longest).toBeLessThan(0.06);
    l.stop(); expect(frames.size + vi.getTimerCount()).toBe(0);
  });
  it("doesn't start by itself after finishing, but remembers a start asked for while resting", () => {
    let n = 0;
    const l = loop(["wallpaper"], () => { n++; return false; });
    l.start(); pass(100); expect(n).toBe(1);
    be("paused"); be("live"); pass(100); expect(n).toBe(1);
    be("paused"); l.start(); pass(100); expect(n).toBe(1);
    be("live"); pass(100); expect(n).toBe(2);
  });
  it("runs while any of its parts may", () => {
    usePower.setState({ settings: { ...USUAL, video: false } });
    let n = 0;
    const l = loop(["wallpaper", "video"], () => { n++; return true; });
    l.start(); be("paused"); pass(500); expect(n).toBeGreaterThan(20);
    l.stop();
  });
});

describe("later", () => {
  it("waits only for what was left", () => {
    let done = 0;
    later("character", () => done++, 1000);
    pass(600); be("paused"); pass(5000); be("released"); pass(5000); be("live");
    pass(300); expect(done).toBe(0);
    pass(200); expect(done).toBe(1);
    be("paused"); be("live"); pass(3000); expect(done).toBe(1);
  });
  it("can be called off while resting", () => {
    let done = 0;
    const cancel = later("character", () => done++, 100);
    be("paused"); cancel(); be("live"); pass(1000); expect(done).toBe(0);
  });
});

describe("phases", () => {
  it("leaves alone what was told never to rest", () => {
    be("paused");
    expect(phaseOf("wallpaper")).toBe("paused");
    expect(phaseOf("sound")).toBe("live"); // off unless chosen
    usePower.setState({ settings: { ...USUAL, effects: false } }); expect(phaseOf("effects")).toBe("live");
    usePower.setState({ settings: { ...USUAL, enabled: false } }); expect(phaseOf("wallpaper")).toBe("live");
  });
  it("stops background sound only when no wallpaper can be seen", () => {
    usePower.setState({ settings: { ...USUAL, sound: true }, phase: "paused" }); expect(phaseOf("sound")).toBe("live");
    usePower.setState({ nobody: true }); expect(phaseOf("sound")).toBe("paused");
  });
  it("holds video and effects still to save battery, and nothing else", () => {
    usePower.setState({ saving: true });
    expect((["wallpaper", "video", "effects", "character", "widgets"] as const).map((p) => phaseOf(p))).toEqual(["live", "paused", "paused", "live", "live"]);
    usePower.setState({ settings: { ...USUAL, saverStill: false } }); expect(phaseOf("video")).toBe("live");
  });
  it("reads missing and broken settings", () => {
    expect(readPower(null)).toEqual(USUAL);
    expect(readPower("{oops")).toEqual(USUAL);
    expect(readPower('{"fps":30,"delay":"x","other":1}')).toEqual({ ...USUAL, fps: 30 });
  });
});
