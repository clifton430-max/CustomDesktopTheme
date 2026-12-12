/** Plays a theme's background mix and the character's noises. Holds no audio hardware while silent. */
import { fileUrl, type Asset, type ThemeSound } from "../lib/api";
import { ambience, effect, type Ambience, type CharacterVoice, type Moment, type Stereo } from "./synth";

const RATE = 22050;
const FADE = 1.2;
/** Seconds. Longer files are streamed. */
const SHORT = 120;
const made = new Map<string, Stereo>();

/** Ears hear loudness in ratios, so sliders feel even when squared. */
const loud = (v: number) => v * v;

function samples(kind: Ambience, dark: boolean): Stereo {
  const key = kind === "musicbox" ? `${kind}${dark}` : kind;
  let s = made.get(key);
  if (!s) made.set(key, (s = ambience(kind, RATE, dark)));
  return s;
}

interface Part { gain: GainNode; stop: () => void }

/** The background. Give it the whole sound whenever something changes; it fades from one to the other. */
export class Soundscape {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private parts = new Map<string, Part>();
  private resting = 0;

  update(sound: ThemeSound | null, assets: Asset[], dark: boolean) {
    const mix = (sound?.mix ?? []).filter((m) => m.volume > 0 && (m.kind !== "file" || assets.some((a) => a.id === m.assetId)));
    const on = !!sound && sound.volume > 0 && mix.length > 0;
    clearTimeout(this.resting);
    if (on && !this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0;
      this.master.connect(this.ctx.destination);
    }
    const { ctx, master } = this;
    if (!ctx || !master) return;
    void ctx.resume().catch(() => {});
    const glide = (g: GainNode, v: number) => g.gain.setTargetAtTime(v, ctx.currentTime, FADE / 4);
    glide(master, on ? loud(sound.volume) * 1.6 : 0);
    if (!on) { this.resting = window.setTimeout(() => this.close(), FADE * 1500); return; }

    const wanted = new Map(mix.map((m) => [`${m.id}|${m.kind}|${m.assetId ?? ""}|${m.kind === "musicbox" ? dark : ""}`, m]));
    for (const [key, p] of this.parts) if (!wanted.has(key)) { glide(p.gain, 0); setTimeout(p.stop, FADE * 1500); this.parts.delete(key); }
    for (const [key, m] of wanted) {
      let p = this.parts.get(key);
      if (!p) {
        const gain = ctx.createGain();
        gain.gain.value = 0;
        gain.connect(master);
        this.parts.set(key, (p = m.kind === "file" ? this.file(ctx, gain, assets.find((a) => a.id === m.assetId)!) : this.loop(ctx, gain, samples(m.kind, dark))));
      }
      glide(p.gain, loud(m.volume) * (m.kind === "file" ? 0.8 : 2));
    }
  }

  private loop(ctx: AudioContext, gain: GainNode, s: Stereo): Part {
    const buffer = ctx.createBuffer(2, s[0].length, RATE);
    s.forEach((c, i) => buffer.copyToChannel(c, i));
    const node = new AudioBufferSourceNode(ctx, { buffer, loop: true });
    node.connect(gain);
    node.start(0, Math.random() * buffer.duration);
    return { gain, stop: () => { node.stop(); gain.disconnect(); } };
  }

  /**
   * Streams from disk, so an hour of music costs no more memory than a minute. The system leaves a
   * gap when it repeats a stream, so anything short is loaded whole and looped without one instead.
   */
  private file(ctx: AudioContext, gain: GainNode, asset: Asset): Part {
    const url = fileUrl(asset.file);
    const el = Object.assign(new Audio(), { crossOrigin: "anonymous", loop: true, src: url });
    const stream = ctx.createMediaElementSource(el);
    stream.connect(gain);
    let whole: AudioBufferSourceNode | null = null, over = false, last = -1;
    const start = () => void el.play().catch(() => {});
    start();
    // A stream can stall for good, for example after the computer wakes up. Notice and start it again.
    const watch = setInterval(() => {
      if (el.paused || el.ended || el.currentTime === last) { if (el.error) el.load(); start(); }
      last = el.currentTime;
    }, 4000);
    const release = () => { clearInterval(watch); el.pause(); el.removeAttribute("src"); el.load(); stream.disconnect(); };
    el.addEventListener("loadedmetadata", () => {
      if (!(el.duration < SHORT) || over || whole) return;
      void fetch(url).then((r) => r.arrayBuffer()).then((d) => ctx.decodeAudioData(d)).then((buffer) => {
        if (over) return;
        whole = new AudioBufferSourceNode(ctx, { buffer, loop: true });
        whole.connect(gain);
        whole.start(0, el.currentTime % buffer.duration);
        release();
      }).catch(() => {}); // the stream carries on
    });
    return { gain, stop: () => { over = true; if (whole) whole.stop(); else release(); gain.disconnect(); } };
  }

  /** For tests: how loud the output is right now. */
  get state() { return this.ctx ? { state: this.ctx.state, parts: this.parts.size, gain: this.master!.gain.value } : null; }

  close() {
    clearTimeout(this.resting);
    this.parts.forEach((p) => p.stop());
    this.parts.clear();
    void this.ctx?.close();
    this.ctx = this.master = null;
  }
}

let ctx: AudioContext | null = null;
let idle = 0;
let seed = 0;
function output(): AudioContext {
  ctx ??= new AudioContext();
  clearTimeout(idle);
  idle = window.setTimeout(() => { void ctx?.close(); ctx = null; }, 15_000);
  void ctx.resume().catch(() => {});
  return ctx;
}

type Character = ThemeSound["character"];

function play(c: Character, moment: Moment, delay = 0) {
  if (!c.voice || c.voice === "file" || !c.volume) return;
  const ctx = output(), data = effect(c.voice as CharacterVoice, moment, RATE, ++seed);
  const buffer = ctx.createBuffer(1, data.length, RATE);
  buffer.copyToChannel(data, 0);
  const gain = new GainNode(ctx, { gain: loud(c.volume) }), node = new AudioBufferSourceNode(ctx, { buffer });
  node.connect(gain).connect(ctx.destination);
  node.start(ctx.currentTime + delay);
}

/** A noise for something that happened. A person's own file plays for clicks only. */
export function react(c: Character | undefined, moment: "poke" | "lift" | "drop", assets: Asset[]) {
  if (!c?.voice) return;
  if (c.voice !== "file") { play(c, moment); return; }
  const asset = assets.find((a) => a.id === c.assetId);
  if (asset && moment === "poke") void Object.assign(new Audio(fileUrl(asset.file)), { volume: loud(c.volume) }).play().catch(() => {});
}

/** A little babble, one syllable for every few letters. */
export function babble(c: Character | undefined, text: string) {
  if (!c?.talks || !c.voice) return;
  const voice: Character = c.voice === "file" ? { ...c, voice: "pop" } : c;
  const syllables = Math.min(12, Math.max(2, Math.round(text.replace(/\s/g, "").length / 4)));
  for (let i = 0; i < syllables; i++) play(voice, "talk", i * 0.11 + Math.random() * 0.03);
}
