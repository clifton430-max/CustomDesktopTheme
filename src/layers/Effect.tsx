import { useEffect, useRef } from "react";
import type { LayerOptions } from "../lib/api";
import { loop, onPhase, phaseOf } from "../power/power";

type Kind = LayerOptions["effect"]["effect"];
interface Bit { x: number; y: number; size: number; pace: number; phase: number; spin: number }

/** Fractions of the screen's height per second, and how many at full amount. */
const KINDS: Record<Kind, { fall: number; drift: number; count: number; size: number }> = {
  petals: { fall: 0.07, drift: 0.05, count: 70, size: 0.013 },
  snow: { fall: 0.06, drift: 0.025, count: 160, size: 0.0035 },
  rain: { fall: 1.5, drift: 0, count: 200, size: 0.03 },
  embers: { fall: -0.07, drift: 0.03, count: 90, size: 0.003 },
  fireflies: { fall: 0, drift: 0.04, count: 45, size: 0.004 },
  stars: { fall: 0, drift: 0, count: 140, size: 0.0022 },
};

function paint(c: CanvasRenderingContext2D, kind: Kind, b: Bit, t: number, h: number) {
  const s = b.size * KINDS[kind].size * h;
  const glow = 0.5 + 0.5 * Math.sin(t * (1 + b.pace) + b.phase);
  if (kind === "petals") {
    c.globalAlpha = 0.9;
    c.rotate(b.phase + t * b.spin);
    c.scale(1, 0.35 + 0.65 * Math.abs(Math.sin(t * b.spin * 1.7 + b.phase))); // tumbling
    c.beginPath(); c.moveTo(-s, 0); c.quadraticCurveTo(0, -s * 0.9, s, 0); c.quadraticCurveTo(0, s * 0.9, -s, 0); c.fill();
  } else if (kind === "rain") {
    c.globalAlpha = 0.18 + 0.22 * b.pace;
    c.fillRect(0, 0, Math.max(1, h * 0.0011), s);
  } else {
    c.globalAlpha = kind === "snow" ? 0.45 + 0.5 * b.pace : kind === "embers" ? 0.35 + 0.65 * glow : glow ** (kind === "fireflies" ? 3 : 1.5);
    if (kind !== "snow") { c.save(); c.globalAlpha *= 0.22; c.beginPath(); c.arc(0, 0, s * 3.2, 0, 7); c.fill(); c.restore(); }
    c.beginPath(); c.arc(0, 0, s, 0, 7); c.fill();
  }
}

/** Weather and light drawn over the wallpaper. Every flake stays where it is while the effect rests. */
export function Effect({ options: o, color }: { options: LayerOptions["effect"]; color: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const live = useRef({ o, color });
  live.current = { o, color };
  useEffect(() => {
    const el = ref.current!, c = el.getContext("2d")!;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let time = Math.random() * 100;
    const r = Math.random;
    const bits: Bit[] = Array.from({ length: KINDS[o.effect].count }, () => ({ x: r(), y: r(), size: 0.6 + r() * 0.8, pace: r(), phase: r() * 6.3, spin: (r() < 0.5 ? -1 : 1) * (0.5 + r()) }));
    const step = (seconds: number): boolean => {
      const { o, color } = live.current, k = KINDS[o.effect];
      const dt = seconds * o.speed;
      time += dt;
      const w = el.clientWidth, h = el.clientHeight;
      if (!w || !h) return !still;
      if (el.width !== w || el.height !== h) { el.width = w; el.height = h; }
      c.clearRect(0, 0, w, h);
      c.fillStyle = color;
      for (const b of bits.slice(0, Math.ceil(bits.length * o.amount))) {
        b.y += k.fall * (0.6 + b.pace * 0.8) * dt;
        b.x += Math.sin(time * 0.7 + b.phase) * k.drift * dt;
        if (o.effect === "fireflies") b.y += Math.cos(time * 0.5 + b.phase * 2) * k.drift * dt;
        if (b.y > 1.04) { b.y = -0.04; b.x = r(); }
        if (b.y < -0.04) { b.y = 1.04; b.x = r(); }
        b.x = (b.x + 1) % 1;
        c.save();
        c.translate(b.x * w, b.y * h);
        paint(c, o.effect, b, time, h);
        c.restore();
      }
      return !still;
    };
    const frames = loop(["effects"], step);
    // Added while resting, for example to save battery: show it once, standing still.
    if (phaseOf("effects") !== "live") step(0);
    frames.start();
    // The canvas is as large as the screen, so give its memory back too. The next frame sizes it again.
    const stop = onPhase("effects", (now) => { if (now === "released") el.width = el.height = 0; });
    return () => { frames.stop(); stop(); };
  }, [o.effect]);
  return <canvas ref={ref} className="absolute inset-0 size-full" />;
}
