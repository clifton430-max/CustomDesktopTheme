/**
 * Derives the whole interface from one picture's measurements. Pure, so any picture can be
 * tested. The hues are the picture's; the lightness steps are fixed so text stays readable.
 */
import type { Analysis, ThemeDoc, Voice } from "../lib/api";

export type Mode = "picture" | "light" | "dark";
type Lch = [l: number, c: number, h: number];

const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const gam = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

function rgb(hex: string): number[] {
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
}

export function toLch(hex: string): Lch {
  const [r, g, b] = rgb(hex).map(lin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, B), (Math.atan2(B, A) * 180) / Math.PI];
}

/** Lowers chroma until the colour exists on screen, so hue and lightness never shift. */
export function toHex([L, C, H]: Lch): string {
  for (let c = C; ; c -= 0.005) {
    const a = Math.max(c, 0) * Math.cos((H * Math.PI) / 180), b = Math.max(c, 0) * Math.sin((H * Math.PI) / 180);
    const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const out = [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
    if (c <= 0 || out.every((v) => v >= -0.0005 && v <= 1.0005)) {
      return "#" + out.map((v) => Math.round(gam(Math.min(1, Math.max(0, v))) * 255).toString(16).padStart(2, "0")).join("");
    }
  }
}

export function contrast(a: string, b: string): number {
  const y = (h: string) => { const [r, g, bl] = rgb(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
  const [hi, lo] = [y(a), y(b)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}

export const VOICES: Record<Voice, { label: string; display: string; body: string; weight: number }> = {
  gothic: { label: "Gothic", display: "'Grenze Gotisch'", body: "'Alegreya Sans'", weight: 500 },
  story: { label: "Storybook", display: "'Young Serif'", body: "'Alegreya Sans'", weight: 400 },
  soft: { label: "Soft", display: "'Mochiy Pop One'", body: "'M PLUS Rounded 1c'", weight: 400 },
  pop: { label: "Poster", display: "'Dela Gothic One'", body: "'Instrument Sans Variable'", weight: 400 },
  pixel: { label: "Pixel", display: "'Pixelify Sans'", body: "'Instrument Sans Variable'", weight: 500 },
  plain: { label: "Plain", display: "'Instrument Sans Variable'", body: "'Instrument Sans Variable'", weight: 600 },
};

export interface Skin {
  dark: boolean; voice: Voice; radius: number;
  colors: Record<"ground" | "panel" | "raised" | "line" | "ink" | "muted" | "accent" | "on-accent" | "second" | "danger", string>;
}

/** The studio before any picture: a cool light table with a cobalt marker. */
const BLANK: Analysis = {
  swatches: [{ hex: "#dbe2e8", share: 0.9 }, { hex: "#2b50c8", share: 0.1 }],
  lightness: 0.9, contrast: 0.4, chroma: 0.01, warmth: 0,
};

export function suggestVoice(a: Analysis, size?: { width: number; height: number }): Voice {
  if (size && Math.max(size.width, size.height) <= 320) return "pixel";
  if (a.lightness < 0.42) return a.chroma > 0.035 ? "gothic" : "story";
  if (a.lightness > 0.72 && a.chroma > 0.03) return "soft";
  return a.chroma > 0.11 ? "pop" : "story";
}

export function bestAccent(a: Analysis): string {
  const score = (s: Analysis["swatches"][0]) => {
    const [l, c] = toLch(s.hex);
    // A tiny vivid area is often the point of the picture, so area counts only a little,
    // and near-black or near-white colours carry no visible hue.
    return c * s.share ** 0.2 * (1 - Math.abs(l - 0.65));
  };
  return a.swatches.reduce((best, s) => (score(s) > score(best) ? s : best)).hex;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const hueGap = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

export function deriveSkin(
  analysis: Analysis | null, look: ThemeDoc["look"] | null, mode: Mode, size?: { width: number; height: number },
): Skin {
  const a = analysis?.swatches.length ? analysis : BLANK;
  const dark = mode === "picture" ? a.lightness < 0.55 : mode === "dark";
  const accentSource = toLch(look?.accent ?? bestAccent(a));
  const swatches = a.swatches.map((s) => ({ lch: toLch(s.hex), share: s.share }));

  // The room's colour: the biggest area that is tinted and on the right side of mid-grey.
  const ground = swatches
    .filter((s) => s.lch[1] > 0.012 && (dark ? s.lch[0] < 0.55 : s.lch[0] > 0.6))
    .sort((p, q) => q.share * q.lch[1] - p.share * p.lch[1])[0]?.lch ?? accentSource;
  const tint = (l: number, max: number): string => toHex([l, Math.min(ground[1], max), ground[2]]);

  const accent = toHex([clamp(accentSource[0], dark ? 0.7 : 0.42, dark ? 0.84 : 0.54), clamp(accentSource[1], 0, 0.21), accentSource[2]]);
  const inkDark = tint(0.17, 0.05), inkLight = tint(0.985, 0.01);
  const second = swatches
    .filter((s) => s.lch[1] > 0.045)
    .sort((p, q) => hueGap(q.lch[2], accentSource[2]) * q.lch[1] - hueGap(p.lch[2], accentSource[2]) * p.lch[1])[0]?.lch ?? accentSource;

  return {
    dark,
    voice: look?.voice ?? (analysis?.swatches.length ? suggestVoice(a, size) : "plain"),
    radius: Math.round((look?.corners ?? 0.4) * 16),
    colors: {
      ground: dark ? tint(0.155, 0.045) : tint(0.935, 0.025),
      panel: dark ? tint(0.205, 0.055) : tint(0.972, 0.014),
      raised: dark ? tint(0.275, 0.07) : tint(0.895, 0.035),
      line: dark ? tint(0.37, 0.07) : tint(0.8, 0.04),
      ink: dark ? toHex([0.955, 0.018, accentSource[2]]) : tint(0.23, 0.05),
      muted: dark ? toHex([0.77, 0.035, accentSource[2]]) : tint(0.44, 0.05),
      accent,
      "on-accent": contrast(accent, inkDark) >= contrast(accent, inkLight) ? inkDark : inkLight,
      second: toHex([dark ? 0.62 : 0.6, Math.min(second[1], 0.19), second[2]]),
      danger: dark ? "#ff8a73" : "#b3261e",
    },
  };
}

export function voiceVars(v: Voice): Record<string, string> {
  const voice = VOICES[v];
  return {
    "--face-display": `${voice.display}, serif`, "--face-body": `${voice.body}, system-ui, sans-serif`,
    "--display-weight": String(voice.weight),
  };
}

export function skinVars(skin: Skin): Record<string, string> {
  const colors = Object.fromEntries(Object.entries(skin.colors).map(([k, v]) => [`--${k}`, v]));
  return { ...colors, "--radius": `${skin.radius}px`, ...voiceVars(skin.voice) };
}

export function applySkin(skin: Skin, root: HTMLElement = document.documentElement) {
  for (const [k, v] of Object.entries(skinVars(skin))) root.style.setProperty(k, v);
  root.style.colorScheme = skin.dark ? "dark" : "light";
}
