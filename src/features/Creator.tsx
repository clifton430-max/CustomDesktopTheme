import { ArrowCounterClockwise, Eye as EyeIcon, Eyes, MagicWand, Plus, Stop, Trash, X } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type PointerEvent as Drag } from "react";
import { connect, createWithAi, findEyes, stopWaiting, targetsOf, useAi, withWallpaper } from "../ai";
import { pickAndReceive } from "../App";
import { bestAccent, suggestVoice, toLch, VOICES } from "../design/skin";
import { Button, Choice, EditableName, Group, IconButton, Slider, Toggle } from "../design/ui";
import { api, fileUrl, type Analysis, type Asset, type Eye, type Step, type Theme, type ThemeDoc, type Voice } from "../lib/api";
import { activeTheme, assetById, attempt, createTheme, editTheme, go, rename, useStudio } from "../store";
import { DesktopButton } from "./DesktopButton";
import { openEyes } from "../eyes/store";
import { Plan } from "./skills/Plan";
import { ResultBar } from "./skills/ResultBar";
import { ThemeStage } from "./ThemeStage";

const PARTS = [["wallpaper", "Wallpaper"], ["companion", "Desktop character"]];

export function Creator() {
  const theme = useStudio(activeTheme);
  const assets = useStudio((s) => s.assets);
  const [marking, setMarking] = useState(false);
  const ready = useAi((s) => s.account?.access === "ready");
  const busy = useAi((s) => !!s.job);

  if (!theme) {
    return (
      <div className="flex h-full flex-col justify-center px-10">
        <h1 className="text-5xl">Add your references</h1>
        <p className="mt-4 mb-6 max-w-lg text-lg text-muted">Drop pictures, GIFs or videos here. The first one becomes the wallpaper, and you can change that at any time.</p>
        <div><Button look="primary" className="h-11 px-5" icon={<Plus size={18} weight="bold" />} onClick={pickAndReceive}>Choose files</Button></div>
        {assets.length > 0 && (
          <div className="mt-10 flex gap-3 overflow-x-auto pb-2">
            {assets.map((a) => (
              <button key={a.id} title={`Make a theme from ${a.name}`} onClick={() => void createTheme([a])} className="h-24 w-40 shrink-0 overflow-hidden rounded-ui bg-raised">
                {a.thumb && <img src={fileUrl(a.thumb)} alt={a.name} className="size-full object-cover" />}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  const wallpaper = assetById({ assets }, theme.doc.wallpaperId);
  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="relative min-h-0 flex-1 overflow-hidden bg-ground">
          {marking && wallpaper ? <EyeMarker theme={theme} asset={wallpaper} /> : <ThemeStage key={theme.id} theme={theme} />}
        </div>
        <div className="flex h-14 shrink-0 items-center gap-3 border-t border-line/60 px-4">
          {marking ? (
            <>
              <p className="text-muted">Click the center of each iris, then drag its edge until the ring fits.</p>
              <span className="flex-1" />
              {ready && <Button look="quiet" icon={<MagicWand size={17} />} disabled={busy} onClick={() => void findEyes(theme)}>{busy ? "Looking" : "Find eyes"}</Button>}
              <Button look="quiet" disabled={!theme.doc.scene.eyes.length} onClick={() => editTheme(theme.id, { scene: { ...theme.doc.scene, eyes: [] } })}>Clear all</Button>
              <Button look="primary" onClick={() => setMarking(false)}>Done</Button>
            </>
          ) : (
            <>
              <p className="truncate text-muted">{theme.doc.scene.eyes.length ? "Move the cursor. The view turns and the eyes follow." : "Move the cursor to turn the view. Mark the eyes to make them follow it."}</p>
              <span className="flex-1" />
              {wallpaper && <IconButton label="Let Claude look at this" onClick={() => openEyes(theme, false)}><Eyes size={19} /></IconButton>}
              {wallpaper && <ResultBar result={{ kind: wallpaper.kind === "image" ? "wallpaper" : "video", theme, assetId: wallpaper.id }} />}
              <Button look="quiet" icon={<EyeIcon size={18} />} disabled={!wallpaper} onClick={() => setMarking(true)}>{theme.doc.scene.eyes.length ? "Adjust eyes" : "Mark eyes"}</Button>
              <DesktopButton theme={theme} />
            </>
          )}
        </div>
      </div>
      <Panel key={theme.id} theme={theme} />
    </div>
  );
}

function Panel({ theme }: { theme: Theme }) {
  const { assets, characters } = useStudio();
  const { doc } = theme;
  const set = (change: Partial<ThemeDoc>) => editTheme(theme.id, change);
  const look = (change: Partial<ThemeDoc["look"]>) => set({ look: { ...doc.look, ...change } });
  const palette = assetById({ assets }, doc.paletteId);
  const character = characters.find((c) => c.id === doc.companion?.characterId);

  function drop(id: string) {
    const references = doc.references.filter((r) => r !== id);
    const wallpaperId = doc.wallpaperId === id ? references[0] ?? null : doc.wallpaperId;
    const { [id]: _, ...eyesFor } = doc.eyesFor ?? {};
    set({
      ...(wallpaperId !== doc.wallpaperId && { ...withWallpaper(doc, wallpaperId) }), eyesFor,
      references, generated: doc.generated?.filter((r) => r !== id), paletteId: doc.paletteId === id ? references[0] ?? null : doc.paletteId,
    });
  }

  return (
    <aside className="w-[372px] shrink-0 overflow-y-auto border-l border-line/60 bg-panel">
      <div className="px-3 pt-4"><EditableName value={theme.name} onChange={(n) => rename("themes", theme.id, n)} className="px-2 py-1 text-3xl" /></div>

      <Group title="References" aside={<Button look="quiet" icon={<Plus size={16} />} onClick={pickAndReceive}>Add</Button>}>
        <ul className="space-y-1.5">
          {doc.references.map((id) => assetById({ assets }, id)).filter((a): a is Asset => !!a).map((a) => (
            <li key={a.id} className="group flex items-center gap-3">
              <img src={a.thumb ? fileUrl(a.thumb) : ""} alt="" className="h-12 w-18 rounded-ui object-cover" />
              <span className="min-w-0 flex-1">
                <span className="block truncate" title={a.name}>{a.name}</span>
                <span className="flex gap-3 text-sm">
                  <Use on={doc.wallpaperId === a.id} label="Wallpaper" onClick={() => a.id !== doc.wallpaperId && set(withWallpaper(doc, a.id))} />
                  <Use on={doc.paletteId === a.id} label="Colors" onClick={() => set({ paletteId: a.id, look: { ...doc.look, accent: null } })} />
                </span>
              </span>
              <IconButton label={`Remove ${a.name} from this theme`} onClick={() => drop(a.id)}><X size={16} /></IconButton>
            </li>
          ))}
        </ul>
        {!doc.references.length && <p className="text-muted">Drop a picture here to begin.</p>}
      </Group>

      <Group title="Brief">
        <textarea value={doc.prompt} onChange={(e) => set({ prompt: e.target.value })} rows={4} aria-label="Describe the theme"
          placeholder="Describe the mood, the details to keep, and what should change."
          className="block w-full resize-y rounded-ui border border-line bg-ground px-3 py-2 placeholder:text-muted" />
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="What to create">
          {PARTS.map(([id, label]) => {
            const on = doc.include.includes(id);
            return (
              <button key={id} aria-pressed={on} onClick={() => set({ include: on ? doc.include.filter((x) => x !== id) : [...doc.include, id] })}
                className={`rounded-ui border px-2.5 py-1 transition-colors ${on ? "border-accent bg-raised text-ink" : "border-line text-muted hover:text-ink"}`}>{label}</button>
            );
          })}
        </div>
        <Make theme={theme} />
      </Group>

      {palette?.analysis && (
        <Group title="Look" aside={(doc.look.accent || doc.look.voice) && (
          <Button look="quiet" icon={<ArrowCounterClockwise size={16} />} onClick={() => look({ accent: null, voice: null })}>Match picture</Button>
        )}>
          <Accents analysis={palette.analysis} value={doc.look.accent} onChange={(accent) => look({ accent })} />
          <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Lettering">
            {(Object.keys(VOICES) as Voice[]).map((v) => {
              const on = v === (doc.look.voice ?? suggestVoice(palette.analysis!, palette));
              return (
                <button key={v} role="radio" aria-checked={on} onClick={() => look({ voice: v })}
                  className={`h-11 truncate rounded-ui border px-1 transition-colors ${on ? "border-accent bg-raised" : "border-line hover:bg-raised"}`}
                  style={{ fontFamily: VOICES[v].display, fontWeight: VOICES[v].weight, fontSize: { gothic: 19, story: 15, soft: 13, pop: 13, pixel: 17, plain: 16 }[v] }}>{VOICES[v].label}</button>
              );
            })}
          </div>
          <Slider label="Corners" min={0} max={1} value={doc.look.corners} show={(v) => `${Math.round(v * 16)} px`} onChange={(corners) => look({ corners })} />
          <p className="text-sm text-muted">{describe(palette.analysis)}</p>
          <div className="flex items-center justify-between"><span className="text-muted">These colors</span><ResultBar result={{ kind: "palette", theme, colors: [...new Set([doc.look.accent ?? bestAccent(palette.analysis), ...palette.analysis.swatches.map((s) => s.hex)])] }} /></div>
        </Group>
      )}

      <Group title="Movement">
        <Slider label="Camera turn" min={0} max={1.6} value={doc.scene.camera} show={(v) => v ? `${Math.round(v * 100)}%` : "Off"} onChange={(camera) => set({ scene: { ...doc.scene, camera } })} />
        {doc.scene.eyes.length > 0 && (
          <Slider label="Eye movement" min={0} max={0.6} value={doc.scene.reach} show={(v) => v ? `${Math.round((v / 0.6) * 100)}%` : "Off"} onChange={(reach) => set({ scene: { ...doc.scene, reach } })} />
        )}
      </Group>

      <Group title="Desktop character">
        {characters.length ? (
          <>
            <Toggle label="Show on this theme" checked={!!character} onChange={(on) => set({ companion: on ? { characterId: characters[0].id, clip: 0, side: "right", scale: Math.max(1, Math.round(192 / characters[0].doc.recipe.height)) } : null })} />
            {character && doc.companion && (
              <>
                <Picker label="Character" value={character.id} options={characters.map((c) => [c.id, c.name])} onChange={(characterId) => set({ companion: { ...doc.companion!, characterId, clip: 0 } })} />
                <Picker label="Animation" value={String(doc.companion.clip)} options={character.doc.recipe.clips.map((c, i) => [String(i), c.name])} onChange={(v) => set({ companion: { ...doc.companion!, clip: Number(v) } })} />
                <Choice label="Corner" value={doc.companion.side} options={[{ value: "left", label: "Bottom left" }, { value: "right", label: "Bottom right" }]} onChange={(side) => set({ companion: { ...doc.companion!, side } })} />
                <Choice label="Where it walks" value={doc.companion.behind ? "behind" : "front"} options={[{ value: "front", label: "Always visible" }, { value: "behind", label: "Behind windows" }]} onChange={(v) => set({ companion: { ...doc.companion!, behind: v === "behind" } })} />
                <Toggle label="Walks around" checked={doc.companion.roam ?? true} onChange={(roam) => set({ companion: { ...doc.companion!, roam } })} />
                <Slider label="Size" min={1} max={8} step={1} value={doc.companion.scale} show={(v) => `${v}×`} onChange={(scale) => set({ companion: { ...doc.companion!, scale } })} />
              </>
            )}
          </>
        ) : <Button onClick={() => go("character")}>Make a character</Button>}
      </Group>
    </aside>
  );
}

export const STEPS: Record<Step, string> = { study: "Studying your pictures", wallpaper: "Painting the wallpaper", eyes: "Finding the eyes", character: "Drawing the character", layer: "Drawing the layer", icons: "Drawing nine icons", first: "Making the first version", second: "Making the second version" };

function Make({ theme }: { theme: Theme }) {
  const { account, checking, waiting, job, startedAt } = useAi();
  const [now, tick] = useState(Date.now());
  const running = job?.id;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);

  if (job) {
    const s = Math.max(0, Math.round((now - startedAt) / 1000));
    return (
      <div role="status" className="space-y-3">
        <ol className="space-y-1.5">
          {job.steps.map((step, i) => (
            <li key={step} className={i === job.current ? "" : "text-muted"}>
              <span className="flex justify-between gap-3">{STEPS[step]}<span className="text-sm">{i < job.current ? "Done" : i === job.current ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : ""}</span></span>
              {i === job.current && <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-line"><span className="sweep block h-full w-1/3 bg-accent" /></span>}
            </li>
          ))}
        </ol>
        <Button icon={<Stop size={16} weight="fill" />} onClick={() => void attempt(api.stopGeneration)}>Stop</Button>
      </div>
    );
  }
  if (!account) return <p className="text-sm text-muted">{checking ? "Checking your ChatGPT connection" : "Couldn't reach ChatGPT. Open Settings to try again."}</p>;
  if (account.access === "missing") {
    return <p className="text-sm text-muted">Pictures are made with your own ChatGPT plan. Install the ChatGPT app from chatgpt.com/download, sign in, then check again in <button className="text-accent underline" onClick={() => go("settings")}>Settings</button>.</p>;
  }
  if (account.access === "signedOut") {
    return waiting
      ? <div className="flex items-center justify-between gap-3 text-sm text-muted">Finish signing in in your browser.<Button look="quiet" onClick={stopWaiting}>Cancel</Button></div>
      : <div className="space-y-2"><Button look="primary" className="w-full" onClick={() => void connect()}>Connect ChatGPT</Button><p className="text-sm text-muted">Uses your own plan. No API key and no extra charge from this app.</p></div>;
  }
  const nothing = !theme.doc.include.some((p) => p === "wallpaper" || p === "companion");
  const empty = !theme.doc.references.length && !theme.doc.prompt.trim();
  return (
    <div className="space-y-2">
      <Plan theme={theme} targets={targetsOf(theme)} brief={theme.doc.prompt} />
      <Button look="primary" className="w-full" icon={<MagicWand size={18} />} disabled={nothing || empty} onClick={() => void createWithAi(theme)}>Create with ChatGPT</Button>
      <p className="text-sm text-muted">Sends this brief and your references to OpenAI. Takes a minute or two and counts toward your plan{account.usedPercent !== null ? `, ${Math.round(account.usedPercent)}% used now` : ""}.</p>
    </div>
  );
}

function Use({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) {
  return <button aria-pressed={on} onClick={onClick} title={on ? `Used for ${label.toLowerCase()}` : `Use for ${label.toLowerCase()}`}
    className={on ? "text-accent" : "text-muted opacity-70 hover:text-ink hover:opacity-100"}>{label}</button>;
}

function Picker({ label, value, options, onChange }: { label: string; value: string; options: string[][]; onChange: (v: string) => void }) {
  return (
    <label className="flex items-center justify-between gap-3">{label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className="h-9 w-48 rounded-ui border border-line bg-ground px-2 text-ink">
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

export function Accents({ analysis, value, onChange }: { analysis: Analysis; value: string | null; onChange: (hex: string) => void }) {
  const current = value ?? bestAccent(analysis);
  const custom = value && !analysis.swatches.some((s) => s.hex === value);
  return (
    <div className="flex gap-1.5" role="radiogroup" aria-label="Accent color">
      {analysis.swatches.map((s) => (
        <button key={s.hex} role="radio" aria-checked={s.hex === current} aria-label={`Accent ${s.hex}`} title={`${s.hex}, ${Math.round(s.share * 100)}% of the picture`}
          onClick={() => onChange(s.hex)} style={{ background: s.hex }}
          className={`h-9 min-w-0 flex-1 rounded-ui border border-line ${s.hex === current ? "outline-2 outline-offset-2 outline-accent" : ""}`} />
      ))}
      <label title="Pick any color" className={`grid h-9 min-w-9 cursor-pointer place-items-center rounded-ui border border-line ${custom ? "outline-2 outline-offset-2 outline-accent" : ""}`} style={custom ? { background: value } : undefined}>
        {!custom && <Plus size={15} />}
        <input type="color" aria-label="Pick any accent color" value={current} onChange={(e) => onChange(e.target.value)} className="sr-only" />
      </label>
    </div>
  );
}

/** Plain-language reading of the local measurements. */
function describe(a: Analysis): string {
  const light = a.lightness < 0.3 ? "Very dark" : a.lightness < 0.5 ? "Dark" : a.lightness < 0.72 ? "Mid-toned" : "Bright";
  const depth = a.contrast > 0.65 ? "strong contrast" : a.contrast > 0.35 ? "moderate contrast" : "soft contrast";
  const [, c] = toLch(bestAccent(a));
  const tint = a.chroma < 0.02 && c < 0.06 ? "almost no color" : `${a.chroma > 0.1 ? "vivid" : "restrained"}, ${a.warmth > 0.012 ? "warm" : a.warmth < -0.012 ? "cool" : "balanced"} color`;
  return `Measured from the picture: ${light.toLowerCase()}, ${depth}, ${tint}.`;
}

function EyeMarker({ theme, asset }: { theme: Theme; asset: Asset }) {
  const [selected, select] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const eyes = theme.doc.scene.eyes;
  const set = (next: Eye[]) => editTheme(theme.id, { scene: { ...theme.doc.scene, eyes: next } });
  const at = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  };
  const change = (i: number, c: Partial<Eye>) => set(eyes.map((e, n) => (n === i ? { ...e, ...c } : e)));

  function drag(e: Drag, i: number, part: "move" | "rx" | "ry") {
    e.stopPropagation();
    select(i);
    const start = at(e), eye = eyes[i];
    const move = (m: PointerEvent) => {
      const p = at(m), clamp = (v: number) => Math.min(1, Math.max(0, v));
      if (part === "move") change(i, { x: clamp(eye.x + p.x - start.x), y: clamp(eye.y + p.y - start.y) });
      if (part === "rx") change(i, { rx: Math.min(0.3, Math.max(0.004, Math.abs(p.x - eye.x))) });
      if (part === "ry") change(i, { ry: Math.min(0.3, Math.max(0.004, Math.abs(p.y - eye.y))) });
    };
    const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  }

  return (
    <div className="grid size-full place-items-center p-6 [container-type:size]" tabIndex={-1} onKeyDown={(e) => {
      if ((e.key === "Delete" || e.key === "Backspace") && selected !== null) { set(eyes.filter((_, n) => n !== selected)); select(null); }
    }}>
      <div ref={box} className="relative cursor-crosshair" style={{ aspectRatio: `${asset.width}/${asset.height}`, width: `min(100cqw, 100cqh * ${asset.width / asset.height})` }}
        onPointerDown={(e) => {
          if (eyes.length >= 8) return;
          const rx = eyes.at(-1)?.rx ?? 0.03, ry = eyes.at(-1)?.ry ?? (0.03 * asset.width) / asset.height;
          set([...eyes, { ...at(e), rx, ry }]);
          select(eyes.length);
        }}>
        <img src={fileUrl(asset.kind === "video" && asset.thumb ? asset.thumb : asset.file)} alt="" draggable={false} className="size-full" />
        {eyes.map((eye, i) => (
          <div key={i} tabIndex={0} role="group" aria-label={`Eye ${i + 1}`} onFocus={() => select(i)} onPointerDown={(e) => drag(e, i, "move")}
            className={`absolute cursor-move rounded-[50%] border-2 ${selected === i ? "border-accent" : "border-ink"} shadow-[0_0_0_1px_var(--ground)]`}
            style={{ left: `${(eye.x - eye.rx) * 100}%`, top: `${(eye.y - eye.ry) * 100}%`, width: `${eye.rx * 200}%`, height: `${eye.ry * 200}%` }}>
            {selected === i && (
              <>
                <span onPointerDown={(e) => drag(e, i, "rx")} className="absolute top-1/2 -right-2 size-3.5 -translate-y-1/2 cursor-ew-resize bg-accent" />
                <span onPointerDown={(e) => drag(e, i, "ry")} className="absolute -bottom-2 left-1/2 size-3.5 -translate-x-1/2 cursor-ns-resize bg-accent" />
                <button aria-label="Remove this eye" onPointerDown={(e) => e.stopPropagation()} onClick={() => { set(eyes.filter((_, n) => n !== i)); select(null); }}
                  className="absolute -top-9 left-1/2 grid size-7 -translate-x-1/2 cursor-pointer place-items-center rounded-ui bg-panel text-ink"><Trash size={15} /></button>
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

