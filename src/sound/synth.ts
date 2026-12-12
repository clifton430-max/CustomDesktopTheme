/**
 * Makes every built-in sound from arithmetic, so the app ships no recordings and needs no licences.
 * Pure functions over sample arrays: the same seed always gives the same sound, and tests can measure it.
 */
export const AMBIENCE = ["rain", "fire", "wind", "waves", "night", "musicbox"] as const;
export type Ambience = (typeof AMBIENCE)[number];
export const VOICES_OF = ["squeak", "bell", "retro", "pop", "purr"] as const;
export type CharacterVoice = (typeof VOICES_OF)[number];
export type Moment = "poke" | "lift" | "drop" | "talk";
export type Stereo = [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>];

const TAU = Math.PI * 2;

function random(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
}

/** Second-order filter (RBJ cookbook). Frequency may change per call to `at`. */
function filter(type: "low" | "high" | "band", rate: number, q = 0.7) {
  let b0 = 0, b1 = 0, b2 = 0, a1 = 0, a2 = 0, x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  const at = (hz: number) => {
    const w = (TAU * Math.min(hz, rate * 0.45)) / rate, c = Math.cos(w), a = Math.sin(w) / (2 * q), n = 1 + a;
    if (type === "band") { b0 = a / n; b1 = 0; b2 = -a / n; }
    else { const k = type === "low" ? 1 - c : 1 + c; b0 = b2 = k / 2 / n; b1 = (type === "low" ? k : -k) / n; }
    a1 = (-2 * c) / n; a2 = (1 - a) / n;
  };
  const run = (x: number) => { const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
  return { at, run };
}

function brown(r: () => number) {
  let v = 0;
  return () => (v = v * 0.985 + (r() * 2 - 1) * 0.12);
}

/** Adds a sound at a place in a loop, wrapping past the end so the loop has no seam. */
function wrapIn(out: Float32Array, start: number, length: number, value: (i: number) => number) {
  for (let i = 0; i < length; i++) out[(start + i) % out.length] += value(i);
}

/** Plays `make` a little too long and fades the extra into the beginning. */
function seamless(n: number, fade: number, make: (i: number) => number): Float32Array<ArrayBuffer> {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = make(i);
  for (let i = 0; i < fade; i++) {
    const t = i / fade;
    // At the first sample the tail is at full strength, which continues the last sample exactly.
    out[i] = out[i] * Math.sqrt(t) + make(n + i) * Math.sqrt(1 - t);
  }
  return out;
}

function level(s: Stereo, rms: number): Stereo {
  let sum = 0, peak = 0;
  for (const c of s) for (const v of c) { sum += v * v; peak = Math.max(peak, Math.abs(v)); }
  const now = Math.sqrt(sum / (s[0].length * 2)) || 1;
  const gain = Math.min(rms / now, 0.95 / (peak || 1));
  for (const c of s) for (let i = 0; i < c.length; i++) c[i] *= gain;
  return s;
}

const SECONDS: Record<Ambience, number> = { rain: 14, fire: 18, wind: 24, waves: 28, night: 16, musicbox: 38.4 };

/** `dark` picks a minor scale for the music box and a lower voice. */
export function ambience(kind: Ambience, rate: number, dark = true): Stereo {
  const n = Math.round(SECONDS[kind] * rate), fade = Math.round(rate * 1.5);
  if (kind === "musicbox") return musicBox(n, rate, dark);
  const side = (seed: number): Float32Array<ArrayBuffer> => {
    const r = random(seed), noise = () => r() * 2 - 1, rumble = brown(r);
    // Slow movement has to finish a whole number of turns per loop.
    const turn = (i: number, times: number, shift = 0) => Math.sin((TAU * times * i) / n + shift);
    switch (kind) {
      case "rain": {
        const hiss = filter("high", rate, 0.6), soft = filter("low", rate, 0.6);
        hiss.at(900); soft.at(6500);
        const out = seamless(n, fade, () => soft.run(hiss.run(noise())) * 0.5 + rumble() * 0.12);
        for (let d = 0; d < 260; d++) {
          const hz = 1400 + r() * 2600, len = Math.round(rate * (0.012 + r() * 0.03)), v = 0.1 + r() * 0.35;
          wrapIn(out, Math.floor(r() * n), len, (i) => Math.sin((TAU * hz * i) / rate) * v * Math.exp((-6 * i) / len));
        }
        return out;
      }
      case "fire": {
        const warm = filter("low", rate, 0.7);
        warm.at(420);
        const out = seamless(n, fade, (i) => warm.run(noise()) * 0.55 * (1 + 0.25 * turn(i, 7, seed)) + rumble() * 0.3);
        for (let d = 0; d < 150; d++) {
          const snap = filter("band", rate, 1.2), len = Math.round(rate * (0.004 + r() ** 3 * 0.05)), v = 0.3 + r() ** 2 * 2.2;
          snap.at(900 + r() * 3600);
          wrapIn(out, Math.floor(r() * n), len, (i) => snap.run(noise()) * v * Math.exp((-5 * i) / len));
        }
        return out;
      }
      case "wind": {
        const gust = filter("band", rate, 1.6), soft = filter("low", rate, 0.6);
        soft.at(1100);
        return seamless(n, fade, (i) => {
          const g = 0.5 + 0.28 * turn(i, 2, seed % 3) + 0.22 * turn(i, 5, 1.3);
          if (i % 32 === 0) gust.at(220 + 520 * g);
          return soft.run(gust.run(noise())) * (0.25 + g) + rumble() * 0.1;
        });
      }
      case "waves": {
        const water = filter("low", rate, 0.6);
        return seamless(n, fade, (i) => {
          const swell = (0.5 + 0.5 * turn(i, 4, seed % 2 ? 0.35 : 0)) ** 2.2;
          if (i % 32 === 0) water.at(380 + 2600 * swell);
          return water.run(noise()) * (0.14 + swell) + rumble() * 0.14;
        });
      }
      case "night": {
        const air = filter("low", rate, 0.6);
        air.at(700);
        const out = seamless(n, fade, () => air.run(noise()) * 0.1 + rumble() * 0.05);
        for (let c = 0; c < 4; c++) {
          const hz = 3600 + c * 340 + r() * 160, v = 0.05 + r() * 0.06, every = 0.9 + r() * 0.9;
          for (let t = r() * every; t < SECONDS.night; t += every + r() * 0.25) for (let p = 0; p < 3; p++) {
            const len = Math.round(rate * 0.032);
            wrapIn(out, Math.floor((t + p * 0.052) * rate) % n, len, (i) => Math.sin((TAU * hz * i) / rate) * v * Math.sin((Math.PI * i) / len));
          }
        }
        return out;
      }
    }
  };
  // Two different streams, so it surrounds instead of sitting in the middle.
  return level([side(11), side(23)], kind === "night" ? 0.05 : kind === "fire" ? 0.08 : 0.1);
}

function musicBox(n: number, rate: number, dark: boolean): Stereo {
  const r = random(dark ? 77 : 31), out: Stereo = [new Float32Array(n), new Float32Array(n)];
  const scale = dark ? [0, 3, 5, 7, 10] : [0, 2, 4, 7, 9], root = dark ? 293.66 : 349.23;
  const beat = 0.6, beats = Math.round(n / rate / beat);
  const pluck = (at: number, step: number, loud: number) => {
    const hz = root * 2 ** ((scale[((step % 5) + 5) % 5] + 12 * Math.floor(step / 5)) / 12);
    const len = Math.round(rate * 3.2), pan = 0.3 + r() * 0.4;
    for (let c = 0; c < 2; c++) {
      const v = loud * (c ? pan : 1 - pan);
      // A struck metal tooth: a clear note, a fainter octave, and a bright edge that dies at once.
      const ring = (i: number) => {
        const t = i / rate, start = Math.min(1, t * 400);
        return start * v * (Math.sin(TAU * hz * t) * Math.exp(-2.1 * t) + 0.35 * Math.sin(TAU * hz * 2.003 * t) * Math.exp(-4 * t) + 0.12 * Math.sin(TAU * hz * 5.4 * t) * Math.exp(-14 * t));
      };
      wrapIn(out[c], Math.floor(at * rate) % n, len, ring);
      wrapIn(out[1 - c], Math.floor((at + beat * 0.75) * rate) % n, len, (i) => ring(i) * 0.28); // echo, other side
    }
  };
  let step = 5;
  for (let b = 0; b < beats; b++) {
    if (b % 8 === 0) pluck(b * beat, dark ? [0, -2, 1, -1][(b / 8) % 4] : [0, 2, -1, 1][(b / 8) % 4], 0.5);
    if (r() < (b % 2 ? 0.45 : 0.75)) {
      step = Math.max(2, Math.min(11, step + Math.round((r() - 0.5) * 4)));
      pluck(b * beat + (r() < 0.2 ? beat / 2 : 0), step, 0.28 + r() * 0.18);
    }
  }
  return level(out, 0.07);
}

/** Short noises for the character. `seed` varies them a little so repeats don't feel mechanical. */
export function effect(voice: CharacterVoice, moment: Moment, rate: number, seed = 1): Float32Array<ArrayBuffer> {
  const r = random(seed * 97 + 5), bend = 0.94 + r() * 0.12;
  const up = moment === "lift" ? 1.25 : moment === "drop" ? 0.75 : moment === "talk" ? 1.1 + r() * 0.5 : 1;
  const make = (seconds: number, f: (t: number, k: number) => number) => {
    const n = Math.round(seconds * rate), out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = f(i / rate, i / n);
    return out;
  };
  // Adds up tiny steps of phase, so a gliding note stays smooth.
  const glide = (hz: (k: number) => number) => { let p = 0; return (k: number) => Math.sin((p += (TAU * hz(k) * bend * up) / rate)); };
  const shape = (k: number, attack = 0.04) => Math.min(1, k / attack) * (1 - k) ** 1.6;
  const short = moment === "talk" ? 0.5 : 1;
  let out: Float32Array<ArrayBuffer>;
  switch (voice) {
    case "squeak": { const s = glide((k) => 620 + 700 * Math.sin(Math.PI * Math.min(1, k * 1.25))), h = glide((k) => 1240 + 1400 * Math.sin(Math.PI * Math.min(1, k * 1.25))); out = make(0.19 * short, (_, k) => (s(k) + 0.3 * h(k)) * shape(k, 0.12)); break; }
    case "bell": { const hz = 1046 * bend * up; out = make(0.9 * short, (t) => Math.min(1, t * 600) * (Math.sin(TAU * hz * t) * Math.exp(-6 * t) + 0.5 * Math.sin(TAU * hz * 2.76 * t) * Math.exp(-11 * t) + 0.25 * Math.sin(TAU * hz * 5.4 * t) * Math.exp(-19 * t)) * Math.min(1, (0.9 * short - t) * 30)); break; }
    case "retro": { const s = glide((k) => (k < 0.4 ? 523 : 784)); out = make(0.16 * short, (_, k) => Math.sign(s(k)) * 0.5 * shape(k, 0.02)); break; }
    case "pop": { const s = glide((k) => 900 - 640 * Math.sqrt(k)); out = make(0.09, (_, k) => s(k) * shape(k, 0.03)); break; }
    case "purr": { const low = filter("low", rate, 0.8); low.at(520 * up); out = make(0.75 * short, (t, k) => low.run(r() * 2 - 1) * (0.5 + 0.5 * Math.sin(TAU * 26 * bend * t)) ** 2 * 3 * shape(k, 0.2)); break; }
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  const gain = (moment === "talk" ? 0.3 : 0.6) / (peak || 1);
  for (let i = 0; i < out.length; i++) out[i] *= gain;
  return out;
}
