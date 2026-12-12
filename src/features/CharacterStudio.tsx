import { ArrowCounterClockwise, ArrowSquareOut, Copy, DownloadSimple, Export, Pause, PencilSimple, Play, Plus, Selection, Trash, X } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { pickAndReceive } from "../App";
import { bringIn } from "../character/incoming";
import { framesOf, type Size } from "../character/pixels";
import { Button, Choice, Confirm, EditableName, Group, IconButton, Slider, Toggle } from "../design/ui";
import { api, fileUrl, pickAnimations, pickPath, reveal, type Asset, type AsepriteStatus, type Character, type Clip, type Motion, type Recipe } from "../lib/api";
import { SpritePlayer, useSprite } from "../stage/SpritePlayer";
import { activeTheme, assetById, attempt, createCharacter, duplicate, editCharacter, go, openCharacter, remove, rename, say, useStudio } from "../store";
import { ResultBar } from "./skills/ResultBar";
import { FrameEditor } from "./FrameEditor";

const MOTIONS: { motion: Motion; label: string; frames: number; fps: number }[] = [
  { motion: "idle", label: "Idle", frames: 6, fps: 6 }, { motion: "walk", label: "Walk", frames: 8, fps: 10 },
  { motion: "run", label: "Run", frames: 8, fps: 14 }, { motion: "sleep", label: "Sleep", frames: 8, fps: 4 },
  { motion: "sit", label: "Sit", frames: 6, fps: 5 }, { motion: "dance", label: "Dance", frames: 8, fps: 10 },
  { motion: "jump", label: "Jump", frames: 10, fps: 12 }, { motion: "poke", label: "Mouse poke", frames: 8, fps: 14 },
];

export function CharacterStudio() {
  const { characters, assets, characterId } = useStudio();
  const character = characters.find((c) => c.id === characterId);
  const asset = assetById({ assets }, character?.doc.assetId);

  if (!character || !asset) {
    return (
      <div className="flex h-full flex-col justify-center px-10">
        <h1 className="max-w-2xl text-5xl">Turn a character into a pixel companion</h1>
        <p className="mt-4 mb-6 max-w-lg text-lg text-muted">Drop a picture of them here, or pick one of your uploads. A clear view with a plain background works best.</p>
        <div><Button look="primary" className="h-11 px-5" icon={<Plus size={18} weight="bold" />} onClick={pickAndReceive}>Choose a picture</Button></div>
        <div className="mt-10 flex gap-3 overflow-x-auto pb-2">
          {assets.map((a) => (
            <button key={a.id} title={`Use ${a.name}`} onClick={() => void createCharacter(a)} className="h-24 w-40 shrink-0 overflow-hidden rounded-ui bg-raised">
              {a.thumb && <img src={fileUrl(a.thumb)} alt={a.name} className="size-full object-cover" />}
            </button>
          ))}
        </div>
      </div>
    );
  }
  return <Workbench key={character.id} character={character} asset={asset} />;
}

function Workbench({ character, asset }: { character: Character; asset: Asset }) {
  const { characters } = useStudio();
  // Feedback and remakes belong to a theme: the one this character stands in, or the open one.
  const theme = useStudio((s) => s.themes.find((t) => t.doc.companion?.characterId === character.id) ?? activeTheme(s));
  const { recipe } = character.doc;
  const [selected, select] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [frame, setFrame] = useState(0);
  const [lassoing, setLassoing] = useState(!recipe.poses && !recipe.lasso.length && character.updated === character.created);
  const [doomed, setDoomed] = useState(false);
  const [working, setWorking] = useState(false);
  const [aseprite, setAseprite] = useState<AsepriteStatus | null>(null);
  const { sprite, recipe: shown, busy, error } = useSprite(asset.id, recipe);
  const [editing, setEditing] = useState<{ index: number; pixels: Uint8ClampedArray[]; size: Size } | null>(null);
  const [fresh, setFresh] = useState(false); // saved in Aseprite since we last looked
  const preview = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 400, h: 400 });

  const set = (change: Partial<Recipe>) => editCharacter(character.id, { recipe: { ...recipe, ...change } });
  const index = Math.min(selected, recipe.clips.length - 1);
  const clip = recipe.clips[index];
  const setClip = (change: Partial<Clip>) => set({ clips: recipe.clips.map((c, i) => (i === index ? { ...c, ...change } : c)) });

  useEffect(() => { void api.aseprite().then(setAseprite, () => {}); }, []);
  const opened = character.doc.aseprite;
  useEffect(() => {
    if (!opened) return;
    const look = () => void api.savedAt(opened.file).then((t) => setFresh(t > opened.savedAt), () => setFresh(false));
    look();
    addEventListener("focus", look);
    return () => removeEventListener("focus", look);
  }, [opened?.file, opened?.savedAt]);
  const onClip = useCallback((c: Clip) => {
    const now = useStudio.getState().characters.find((x) => x.id === character.id)?.doc.recipe;
    if (now && editing) editCharacter(character.id, { recipe: { ...now, clips: now.clips.map((x, i) => (i === editing.index ? c : x)) } });
  }, [character.id, editing]);
  useEffect(() => {
    if (editing) return;
    const watch = new ResizeObserver(([e]) => setRoom({ w: e.contentRect.width, h: e.contentRect.height }));
    watch.observe(preview.current!);
    const keys = (e: KeyboardEvent) => {
      if (e.code !== "Space" || (e.target as HTMLElement).closest("input, textarea, button, select")) return;
      e.preventDefault();
      setPlaying((p) => !p);
    };
    addEventListener("keydown", keys);
    return () => { watch.disconnect(); removeEventListener("keydown", keys); };
  }, [editing]);

  // Whole-number scaling only, so every sprite pixel stays the same size.
  const scale = sprite ? Math.max(1, Math.floor(Math.min(room.w / sprite.frameWidth, room.h / sprite.frameHeight))) : 1;
  // While a new sheet renders, play the one on screen with the timing it was made for.
  const timed = shown ? shown.clips.map((c, i) => ({ ...c, fps: recipe.clips[i]?.fps ?? c.fps })) : recipe.clips;
  const playable = Math.min(index, timed.length - 1);

  async function save() {
    const dir = await pickPath("Choose a folder for the character", true);
    if (!dir) return;
    setWorking(true);
    const out = await attempt(() => api.exportSprite(asset.id, recipe, character.name, dir));
    setWorking(false);
    if (out) say(`Exported ${out.files.length} files`, { action: { label: "Show files", run: () => void reveal(out.dir) } });
  }
  async function openAseprite() {
    if (!aseprite?.found) { go("settings"); return; }
    setWorking(true);
    const copy = await attempt(() => api.openInAseprite(character.id, asset.id, recipe, character.name));
    if (copy) { editCharacter(character.id, { aseprite: copy }); say("Opened in Aseprite. Save there, then come back here to use your changes"); }
    setWorking(false);
  }
  async function bring(path: string) {
    setWorking(true);
    await attempt(() => bringIn(character, busy ? null : sprite, path));
    if (path === opened?.file) editCharacter(character.id, { aseprite: { file: path, savedAt: await api.savedAt(path).catch(() => Date.now()) } });
    setWorking(false);
  }
  const edit = () => attempt(async () => {
    if (!sprite) return;
    setEditing({ index, pixels: await framesOf(sprite, index, clip.frames), size: { w: sprite.frameWidth, h: sprite.frameHeight } });
  });

  if (editing) {
    return <FrameEditor clip={recipe.clips[editing.index]} pixels={editing.pixels} size={editing.size} onClip={onClip} onClose={() => { setEditing(null); setFrame(0); }} />;
  }

  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-14 shrink-0 items-center gap-2 px-4">
          <select aria-label="Character" value={character.id} onChange={(e) => openCharacter(e.target.value)} className="h-9 max-w-56 rounded-ui border border-line bg-panel px-2 text-ink">
            {characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <Button look="quiet" icon={<Plus size={16} />} onClick={pickAndReceive}>New</Button>
          <Button look="quiet" icon={<DownloadSimple size={16} />} disabled={working} onClick={() => void attempt(async () => { for (const p of await pickAnimations()) await bring(p); })}>Open animation</Button>
          <span className="flex-1" />
          <ResultBar result={{ kind: "character", theme, character }} />
          {fresh && opened && <Button look="primary" disabled={working || busy || !sprite} onClick={() => void bring(opened.file)}>Use changes from Aseprite</Button>}
          <Button icon={<ArrowSquareOut size={18} />} disabled={working || !sprite} onClick={openAseprite}>{aseprite && !aseprite.found ? "Set up Aseprite" : "Open in Aseprite"}</Button>
          <Button look={fresh ? "solid" : "primary"} icon={<Export size={18} />} disabled={working || !sprite} onClick={save}>Export</Button>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-2 gap-4 px-4">
          <figure className="flex min-h-0 flex-col">
            <SourceView asset={asset} lasso={recipe.lasso} active={lassoing} onDone={(lasso) => { set({ lasso }); setLassoing(false); }} />
            <figcaption className="flex h-12 items-center gap-2">
              {recipe.poses ? <span className="text-muted">Six poses drawn by ChatGPT</span> : <Button look={lassoing ? "primary" : "solid"} icon={<Selection size={18} />} onClick={() => setLassoing(!lassoing)}>{lassoing ? "Skip outline" : recipe.lasso.length ? "Redraw outline" : "Draw around character"}</Button>}
              {recipe.lasso.length > 0 && !lassoing && <Button look="quiet" onClick={() => set({ lasso: [] })}>Use whole picture</Button>}
              {lassoing && <span className="truncate text-muted">Hold and draw a loop around them</span>}
            </figcaption>
          </figure>
          <figure className="flex min-h-0 flex-col">
            <div ref={preview} className="checker relative grid min-h-0 flex-1 place-items-center overflow-hidden rounded-ui">
              {sprite && <SpritePlayer sprite={sprite} clips={timed} clip={playable} scale={scale} playing={playing} frame={frame} onFrame={setFrame} className={busy ? "opacity-70" : ""} />}
              {busy && <div className="absolute inset-x-0 top-0 h-1 overflow-hidden bg-line"><div className="sweep h-full w-1/3 bg-accent" /></div>}
              {error && <p role="alert" className="absolute inset-x-4 bottom-4 rounded-ui bg-panel p-3 text-danger">{error}</p>}
            </div>
            <figcaption className="flex h-12 items-center gap-2">
              <IconButton label={playing ? "Pause (Space)" : "Play (Space)"} onClick={() => setPlaying(!playing)}>{playing ? <Pause size={18} weight="fill" /> : <Play size={18} weight="fill" />}</IconButton>
              <div className="flex flex-1 gap-1" role="group" aria-label="Frames">
                {Array.from({ length: timed[playable].frames }, (_, i) => (
                  <button key={i} aria-label={`Frame ${i + 1}`} onClick={() => { setPlaying(false); setFrame(i); }} className="group h-6 flex-1 py-2">
                    <span className={`block h-2 rounded-[2px] ${i === frame % timed[playable].frames ? "bg-accent" : "bg-raised group-hover:bg-line"}`} />
                  </button>
                ))}
              </div>
              <Button look="quiet" icon={<PencilSimple size={16} />} disabled={!sprite || busy || working || playable !== index} onClick={() => void edit()}>Edit frames</Button>
              {sprite && <span className="text-muted [font-variant-numeric:lining-nums_tabular-nums]">{sprite.stillWidth} × {sprite.stillHeight} px</span>}
            </figcaption>
          </figure>
        </div>

        <div className="flex shrink-0 gap-2 overflow-x-auto border-t border-line/60 p-4" role="tablist" aria-label="Animations">
          {recipe.clips.map((c, i) => (
            <button key={i} role="tab" aria-selected={i === index} onClick={() => { select(i); setFrame(0); }}
              className={`h-14 w-32 shrink-0 rounded-ui border px-3 text-left leading-tight transition-colors ${i === index ? "border-accent bg-raised" : "border-line hover:bg-panel"}`}>
              <span className="block truncate">{c.name}</span>
              <span className="text-sm text-muted [font-variant-numeric:lining-nums_tabular-nums]">{c.frames} at {c.fps} fps</span>
            </button>
          ))}
          <label className="relative grid h-14 w-32 shrink-0 cursor-pointer place-items-center rounded-ui border border-dashed border-line text-muted focus-within:outline-2 focus-within:outline-accent hover:text-ink">
            <span className="flex items-center gap-1.5"><Plus size={16} />Animation</span>
            <select aria-label="Add an animation" value="" className="absolute inset-0 cursor-pointer opacity-0" onChange={(e) => {
              const m = MOTIONS.find((x) => x.motion === e.target.value)!;
              set({ clips: [...recipe.clips, { name: m.label, motion: m.motion, frames: m.frames, fps: m.fps, energy: 1 }] });
              select(recipe.clips.length); setFrame(0);
            }}>
              <option value="" disabled>Add an animation</option>
              {MOTIONS.map((m) => <option key={m.motion} value={m.motion}>{m.label}</option>)}
            </select>
          </label>
        </div>
      </div>

      <aside className="w-[320px] shrink-0 overflow-y-auto border-l border-line/60 bg-panel">
        <div className="flex items-center gap-1 px-3 pt-4">
          <EditableName value={character.name} onChange={(n) => rename("characters", character.id, n)} className="px-2 py-1 text-3xl" />
          <IconButton label="Duplicate character" onClick={() => void duplicate("characters", character.id)}><Copy size={17} /></IconButton>
          <IconButton label="Delete character" onClick={() => setDoomed(true)}><Trash size={17} /></IconButton>
        </div>
        {!recipe.poses && <Group title="Cutout">
          <Slider label="Background removal" min={0} max={1} value={recipe.tolerance} show={(v) => v ? `${Math.round(v * 100)}%` : "Off"} onChange={(tolerance) => set({ tolerance })} />
        </Group>}
        <Group title="Pixel art">
          <Choice label="Sprite height" value={String(recipe.height)} options={["32", "48", "64", "96", "128"].map((v) => ({ value: v, label: v }))} onChange={(v) => set({ height: Number(v) })} />
          <Slider label="Colors" min={3} max={48} step={1} value={recipe.colors} onChange={(colors) => set({ colors })} />
          <Toggle label="Dark outline" checked={recipe.outline} onChange={(outline) => set({ outline })} />
          <Toggle label="Dithered shading" checked={recipe.dither} onChange={(dither) => set({ dither })} />
          {recipe.clips.some((c) => c.drawn) && <p className="text-sm text-muted">Animations you edited by hand keep their own size and colors.</p>}
        </Group>
        <Group title="Animation" aside={<div className="flex"><ResultBar result={{ kind: "animation", theme, character, clip }} /><IconButton label="Remove this animation" disabled={recipe.clips.length < 2} onClick={() => { set({ clips: recipe.clips.filter((_, i) => i !== index) }); select(Math.max(0, index - 1)); }}><X size={17} /></IconButton></div>}>
          <EditableName value={clip.name} onChange={(name) => setClip({ name })} className="-mx-2 px-2 py-1 text-lg" />
          <label className="flex items-center justify-between gap-3">Motion
            <select value={clip.motion} onChange={(e) => setClip({ motion: e.target.value as Motion })} className="h-9 w-36 rounded-ui border border-line bg-ground px-2 text-ink">
              {MOTIONS.map((m) => <option key={m.motion} value={m.motion}>{m.label}</option>)}
            </select>
          </label>
          {!clip.drawn && <Slider label="Frames" min={2} max={16} step={1} value={clip.frames} onChange={(frames) => setClip({ frames })} />}
          <Slider label="Speed" min={1} max={24} step={1} value={clip.fps} show={(v) => `${v} fps`} onChange={(fps) => setClip({ fps })} />
          {!clip.drawn && <Slider label="Strength" min={0} max={2} step={0.05} value={clip.energy} show={(v) => `${Math.round(v * 100)}%`} onChange={(energy) => setClip({ energy })} />}
          {clip.drawn && (
            <Button className="w-full" icon={<ArrowCounterClockwise size={16} />} onClick={() => {
              const mine = clip;
              setClip({ drawn: null, frames: Math.min(16, Math.max(2, clip.frames)) });
              say("Back to the generated frames", { action: { label: "Use my frames", run: () => onClipAt(character.id, mine) } });
            }}>Go back to generated frames</Button>
          )}
          <p className="text-sm text-muted">{clip.drawn ? "These frames are edited by hand. Motion only decides when the desktop character uses this animation." : recipe.poses ? "Walking, jumping, sleeping and blinking use their own drawings. Fine-tune any frame in Aseprite." : "Motions pose the whole sprite. To redraw arms, legs or a blink, open it in Aseprite."}</p>
        </Group>
      </aside>
      {doomed && <Confirm title="Delete this character?" body={`${character.name} and its settings will be gone. Files you exported stay where they are.`} action="Delete character" onConfirm={() => void remove("characters", character.id)} onClose={() => setDoomed(false)} />}
    </div>
  );
}

/** Puts a clip back by name, wherever it is by now. */
function onClipAt(id: string, clip: Clip) {
  const recipe = useStudio.getState().characters.find((c) => c.id === id)?.doc.recipe;
  if (recipe) editCharacter(id, { recipe: { ...recipe, clips: recipe.clips.map((c) => (c.name === clip.name ? clip : c)) } });
}

function SourceView({ asset, lasso, active, onDone }: { asset: Asset; lasso: [number, number][]; active: boolean; onDone: (l: [number, number][]) => void }) {
  const [draft, setDraft] = useState<[number, number][] | null>(null);
  const points = draft ?? (active ? [] : lasso);
  const path = points.map(([x, y]) => `${x},${y}`).join(" ");
  const at = (e: React.PointerEvent): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect(), c = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 1e4) / 1e4;
    return [c((e.clientX - r.left) / r.width), c((e.clientY - r.top) / r.height)];
  };
  return (
    <div className="grid min-h-0 flex-1 place-items-center overflow-hidden rounded-ui bg-panel [container-type:size]">
      <div className={`relative touch-none ${active ? "cursor-crosshair" : ""}`} style={{ aspectRatio: `${asset.width}/${asset.height}`, width: `min(100cqw, 100cqh * ${asset.width / asset.height})` }}
        onPointerDown={(e) => { if (active) { e.currentTarget.setPointerCapture(e.pointerId); setDraft([at(e)]); } }}
        onPointerMove={(e) => {
          if (!draft) return;
          const p = at(e), last = draft[draft.length - 1];
          if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.004) setDraft([...draft, p]);
        }}
        onPointerUp={() => {
          if (!draft) return;
          const xs = draft.map((p) => p[0]), ys = draft.map((p) => p[1]);
          const big = Math.max(...xs) - Math.min(...xs) > 0.02 && Math.max(...ys) - Math.min(...ys) > 0.02;
          if (draft.length > 5 && big) onDone(draft);
          setDraft(null);
        }}>
        <img src={fileUrl(asset.kind === "video" && asset.thumb ? asset.thumb : asset.file)} alt={asset.name} draggable={false} className="size-full" />
        <svg viewBox="0 0 1 1" preserveAspectRatio="none" className="absolute inset-0 size-full">
          {points.length > 2 && !draft && <path d={`M0 0H1V1H0Z M${path.replaceAll(" ", " L")}Z`} fillRule="evenodd" fill="var(--ground)" opacity="0.7" />}
          <polygon points={path} fill="none" stroke="var(--accent)" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
        </svg>
      </div>
    </div>
  );
}
