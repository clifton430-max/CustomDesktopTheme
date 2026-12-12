import { Campfire, CloudRain, MoonStars, MusicNote, MusicNotes, Play, Plus, SpeakerHigh, SpeakerSlash, Stop, Waves, Wind, X, type Icon } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { Button, Group, IconButton, Slider, Toggle } from "../design/ui";
import { api, desktop, native, pickSounds, type DesktopState, type Theme, type ThemeSound } from "../lib/api";
import { QUIET } from "../lib/normalize";
import { babble, react, Soundscape } from "../sound/player";
import { AMBIENCE, VOICES_OF, type Ambience } from "../sound/synth";
import { activeTheme, assetById, attempt, editTheme, fileSound, flushAll, importSounds, useStudio } from "../store";
import { useThemeSkin } from "../widgets/WidgetView";
import { DesktopButton } from "./DesktopButton";
import { NeedsTheme } from "./WidgetStudio";

const PLACES: Record<Ambience, { label: string; hint: string; icon: Icon }> = {
  rain: { label: "Rain", hint: "Steady, with drops close by", icon: CloudRain },
  fire: { label: "Fireplace", hint: "Low warmth and crackles", icon: Campfire },
  wind: { label: "Wind", hint: "Slow gusts outside", icon: Wind },
  waves: { label: "Waves", hint: "Rolling in and out", icon: Waves },
  night: { label: "Night", hint: "Crickets in still air", icon: MoonStars },
  musicbox: { label: "Music box", hint: "A wandering tune", icon: MusicNotes },
};
const NOISES: Record<(typeof VOICES_OF)[number], string> = { squeak: "Squeak", bell: "Bell", retro: "Retro", pop: "Pop", purr: "Purr" };
const percent = (v: number) => `${Math.round(v * 100)}%`;

export function SoundStudio() {
  const theme = useStudio(activeTheme);
  if (!theme) return <NeedsTheme title="Sounds belong to a theme" body="Give a theme rain on the window, a crackling fire, or your own music. Start a theme first, then come back here." />;
  return <Studio key={theme.id} theme={theme} />;
}

function Studio({ theme }: { theme: Theme }) {
  const { assets, sounds } = useStudio();
  const skin = useThemeSkin(theme, assetById({ assets }, theme.doc.paletteId));
  const sound = theme.doc.sound ?? QUIET, { character } = sound;
  const set = (c: Partial<ThemeSound>) => editTheme(theme.id, { sound: { ...sound, ...c } });
  const setCharacter = (c: Partial<ThemeSound["character"]>) => ({ ...character, ...c });
  const [onDesktop, setDesktop] = useState<DesktopState | null>(null);
  const [listening, listen] = useState(false);
  useEffect(() => { void desktop.state().then(setDesktop, () => {}); return desktop.onChange(setDesktop); }, []);
  const there = onDesktop?.themeId === theme.id, muted = !!onDesktop?.muted;

  // The desktop already plays this theme, so a preview here would double it.
  const player = useRef<Soundscape>(null);
  const audible = listening && !there;
  useEffect(() => {
    if (!audible && !player.current) return;
    player.current ??= new Soundscape();
    player.current.update(audible ? sound : null, sounds, skin.dark);
  }, [audible, sound, sounds, skin.dark]);
  useEffect(() => () => { player.current?.close(); player.current = null; }, []);

  function toggle(kind: Ambience) {
    const on = sound.mix.some((m) => m.kind === kind);
    set({ mix: on ? sound.mix.filter((m) => m.kind !== kind) : [...sound.mix, { id: crypto.randomUUID(), kind, volume: 0.6 }] });
    if (!on) listen(true);
  }
  const volume = (id: string, v: number) => set({ mix: sound.mix.map((m) => (m.id === id ? { ...m, volume: v } : m)) });
  const addFiles = () => attempt(async () => {
    const added = await importSounds(await pickSounds());
    if (added.length) { set({ mix: [...sound.mix, ...added.map(fileSound)] }); listen(true); }
  });
  async function removeFile(id: string, assetId: string) {
    set({ mix: sound.mix.filter((m) => m.id !== id) });
    await flushAll();
    // Still used by another theme? Then the library keeps it.
    if (await api.deleteAsset(assetId).then(() => true, () => false)) useStudio.setState((s) => ({ sounds: s.sounds.filter((a) => a.id !== assetId) }));
  }
  function choose(voice: ThemeSound["character"]["voice"]) {
    const next = setCharacter({ voice });
    set({ character: next });
    react(next, "poke", sounds);
  }
  const ownNoise = () => attempt(async () => {
    const [a] = await importSounds((await pickSounds()).slice(0, 1));
    if (!a) return;
    const next = setCharacter({ voice: "file", assetId: a.id });
    set({ character: next });
    react(next, "poke", [a]);
  });
  const files = sound.mix.filter((m) => m.kind === "file");
  const own = sounds.find((s) => s.id === character.assetId);

  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto px-10 py-8">
          <h1 className="text-5xl">Background</h1>
          <ul className="mt-7 grid max-w-4xl grid-cols-2 gap-3 xl:grid-cols-3">
            {AMBIENCE.map((kind) => {
              const { label, hint, icon: Sign } = PLACES[kind], part = sound.mix.find((m) => m.kind === kind);
              return (
                <li key={kind} className={`rounded-ui border transition-colors ${part ? "border-accent bg-raised" : "border-line hover:bg-panel"}`}>
                  <button aria-pressed={!!part} onClick={() => toggle(kind)} className="flex w-full items-center gap-3.5 p-4 text-left">
                    <Sign size={34} weight="duotone" className={part ? "text-accent" : "text-muted"} />
                    <span className="min-w-0"><span className="block text-lg">{label}</span><span className="block truncate text-sm text-muted">{hint}</span></span>
                  </button>
                  <div className="h-12 px-4">{part && <Slider label="" name={`${label} volume`} min={0} max={1} value={part.volume} show={percent} onChange={(v) => volume(part.id, v)} />}</div>
                </li>
              );
            })}
          </ul>

          <div className="mt-9 flex max-w-4xl items-center justify-between"><h2 className="text-2xl">Your files</h2><Button icon={<Plus size={17} />} onClick={() => void addFiles()}>Add sound files</Button></div>
          <ul className="mt-3 max-w-4xl space-y-1">
            {files.map((m) => {
              const a = sounds.find((s) => s.id === m.assetId), name = a?.name ?? "Missing file";
              return (
                <li key={m.id} className="flex items-center gap-4 border-t border-line/60 py-2.5">
                  <MusicNote size={22} weight="duotone" className="shrink-0 text-accent" />
                  <span className="min-w-0 flex-1 truncate" title={name}>{name}</span>
                  <div className="w-56"><Slider label="" name={`${name} volume`} min={0} max={1} value={m.volume} show={percent} onChange={(v) => volume(m.id, v)} /></div>
                  <IconButton label={`Remove ${name}`} onClick={() => void removeFile(m.id, m.assetId!)}><X size={16} /></IconButton>
                </li>
              );
            })}
            {!files.length && <li className="text-muted">Add music or recordings and they loop along with the rest. MP3, M4A, WAV, OGG and FLAC work.</li>}
          </ul>
        </div>
        <div className="flex h-14 shrink-0 items-center gap-2 border-t border-line/60 px-4">
          {there
            ? <p className="truncate px-2 text-muted">{muted ? "On your desktop, but sounds are muted" : sound.mix.length ? "Playing on your desktop" : "On your desktop, with no background sound"}</p>
            : <Button icon={audible ? <Stop size={17} weight="fill" /> : <Play size={17} weight="fill" />} disabled={!sound.mix.length} onClick={() => listen(!listening)}>{audible ? "Stop" : "Listen"}</Button>}
          <span className="flex-1" />
          {native && <Button look="quiet" icon={muted ? <SpeakerSlash size={18} /> : <SpeakerHigh size={18} />} onClick={() => void attempt(() => desktop.mute(!muted))}>{muted ? "Unmute desktop" : "Mute desktop"}</Button>}
          <DesktopButton theme={theme} />
        </div>
      </div>

      <aside className="w-[320px] shrink-0 overflow-y-auto border-l border-line/60 bg-panel">
        <Group title="Overall">
          <Slider label="Background volume" min={0} max={1} value={sound.volume} show={percent} onChange={(v) => set({ volume: v })} />
          <p className="text-sm text-muted">Sounds play only while the theme is on your desktop. They stop when the display sleeps, and the menu bar can mute them.</p>
        </Group>
        <Group title="Character">
          <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Character noise">
            {([null, ...VOICES_OF] as const).map((v) => (
              <button key={v ?? "none"} role="radio" aria-checked={character.voice === v} onClick={() => choose(v)}
                className={`h-10 rounded-ui border transition-colors ${character.voice === v ? "border-accent bg-raised" : "border-line hover:bg-raised"}`}>{v ? NOISES[v] : "Silent"}</button>
            ))}
          </div>
          <Button className="w-full min-w-0" onClick={() => void ownNoise()}><span className="truncate">{character.voice === "file" && own ? own.name : "Use your own sound"}</span></Button>
          {character.voice && (
            <>
              <Slider label="Volume" min={0} max={1} value={character.volume} show={percent} onChange={(v) => set({ character: setCharacter({ volume: v }) })} />
              <Toggle label="Babbles when speaking" checked={character.talks} onChange={(talks) => { const next = setCharacter({ talks }); set({ character: next }); babble(next, "Hello there, you came back"); }} />
              <Button className="w-full" icon={<Play size={16} weight="fill" />} onClick={() => react(character, "poke", sounds)}>Hear a click</Button>
            </>
          )}
          <p className="text-sm text-muted">Plays when you click, pick up or put down the character on your desktop.</p>
        </Group>
        <p className="px-5 py-5 text-sm text-muted">Saving this theme as a file includes the sound files you added. Share only music you're allowed to pass on.</p>
      </aside>
    </div>
  );
}
