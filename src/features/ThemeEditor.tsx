import {
  ArrowClockwise, ArrowCounterClockwise, ArrowDown, ArrowUp, Copy, Eye, Eyes, EyeSlash, Image, Lock, LockOpen, MagicWand, PersonSimpleRun, Plus, Shapes, Sparkle, Stop, TextT, Trash, UploadSimple, type Icon,
} from "@phosphor-icons/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { drawLayer, useAi, withWallpaper } from "../ai";
import { suggestVoice, VOICES } from "../design/skin";
import { Button, Choice, Group, IconButton, Slider, Toggle } from "../design/ui";
import { EFFECTS, effectLayer, pictureLayer, PLAIN, shapeLayer, shift, textLayer } from "../layers/model";
import { api, fileUrl, pickMedia, type Adjust, type Asset, type Layer, type LayerKind, type LayerOptions, type Theme, type ThemeDoc, type Voice, type Widget } from "../lib/api";
import { activeTheme, assetById, attempt, go, importPaths, useStudio } from "../store";
import { KINDS } from "../widgets/model";
import { useThemeSkin } from "../widgets/WidgetView";
import { Accents, STEPS } from "./Creator";
import { DesktopButton } from "./DesktopButton";
import { openEyes } from "../eyes/store";
import { Plan } from "./skills/Plan";
import { ResultBar } from "./skills/ResultBar";
import { COMPANION, ScreenCanvas } from "./ScreenCanvas";
import { typing, useHistory } from "./useHistory";
import { input, Options, Row, Style, Tint } from "./WidgetPanels";
import { NeedsTheme, twinOf, WIDGET_ICONS } from "./WidgetStudio";

const WALLPAPER = "wallpaper";
const LAYER_ICONS: Record<LayerKind, Icon> = { picture: Image, text: TextT, shape: Shapes, effect: Sparkle };

export function ThemeEditor() {
  const theme = useStudio(activeTheme);
  if (!theme) return <NeedsTheme title="Open a theme to edit its layers" body="Start one from a picture. Then add pictures, text, shapes and falling petals on top of it here." />;
  return <Editor key={theme.id} theme={theme} />;
}

function Editor({ theme }: { theme: Theme }) {
  const { assets, characters } = useStudio();
  const { doc } = theme;
  const skin = useThemeSkin(theme, assetById({ assets }, doc.paletteId));
  const history = useHistory(theme);
  const { set, undo, redo, canUndo, canRedo } = history;
  const [id, select] = useState<string | null>(null);
  const [picking, setPicking] = useState<((a: Asset) => void) | null>(null);
  const layers = doc.layers ?? [], widgets = doc.widgets ?? [];
  const layer = layers.find((l) => l.id === id), widget = widgets.find((w) => w.id === id);
  const character = characters.find((c) => c.id === doc.companion?.characterId);

  const allLayers = () => history.now.current.layers ?? [], allWidgets = () => history.now.current.widgets ?? [];
  const setLayer = (lid: string, c: Partial<Layer>, key?: string) => set({ layers: allLayers().map((l) => (l.id === lid ? { ...l, ...c } as Layer : l)) }, key);
  const setWidget = (wid: string, c: Partial<Widget>, key?: string) => set({ widgets: allWidgets().map((w) => (w.id === wid ? { ...w, ...c } as Widget : w)) }, key);
  const add = (l: Layer) => { set({ layers: [...allLayers(), l] }); select(l.id); };
  const choose = (then: (a: Asset) => void) => setPicking(() => then);

  function removeSelected() {
    if (layer) set({ layers: allLayers().filter((l) => l.id !== layer.id) });
    else if (widget) set({ widgets: allWidgets().filter((w) => w.id !== widget.id) });
    else return;
    select(null);
  }
  function copySelected() {
    if (layer) add({ ...structuredClone(layer), id: crypto.randomUUID(), name: `${layer.name} copy`.slice(0, 60), x: layer.x + 0.03, y: layer.y + 0.03, locked: false });
    else if (widget && widget.kind !== "dialogue") { const twin = twinOf(widget); set({ widgets: [...allWidgets(), twin] }); select(twin.id); }
  }
  const reorder = (by: 1 | -1) => {
    if (layer) set({ layers: shift(allLayers(), layer.id, by) });
    if (widget) set({ widgets: shift(allWidgets(), widget.id, by) });
  };

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (typing(e)) return;
      const command = e.metaKey || e.ctrlKey, key = e.key.toLowerCase();
      if (command && key === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (command && key === "d") { e.preventDefault(); copySelected(); return; }
      if (command && (key === "]" || key === "[")) { e.preventDefault(); reorder(key === "]" ? 1 : -1); return; }
      if (command) return;
      if (e.key === "Escape") { select(null); (document.activeElement as HTMLElement | null)?.blur(); }
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); removeSelected(); }
      const step = e.shiftKey ? 0.05 : 0.005;
      const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      const item = layer ?? widget;
      if (!move || !item || item.locked) return;
      e.preventDefault();
      const [lo, hi] = layer ? [-0.5, 1.5] : [0, 1], c = (v: number) => Math.min(hi, Math.max(lo, v));
      (layer ? setLayer : setWidget)(item.id, { x: c(item.x + move[0]), y: c(item.y + move[1]) }, `nudge${item.id}`);
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  });

  return (
    <div className="flex h-full">
      <aside className="flex w-[264px] shrink-0 flex-col border-r border-line/60 bg-panel">
        <div className="px-4 pt-4 pb-3">
          <h1 className="text-3xl">Layers</h1>
          <div className="mt-3 grid grid-cols-4 gap-1">
            {([["picture", "Picture", () => choose((a) => add(pictureLayer(a)))], ["text", "Text", () => add(textLayer())], ["shape", "Shape", () => add(shapeLayer())], ["effect", "Effect", () => add(effectLayer())]] as const).map(([kind, label, run]) => {
              const Sign = LAYER_ICONS[kind];
              return <button key={kind} aria-label={`Add ${label.toLowerCase()}`} onClick={run} className="flex flex-col items-center gap-1 rounded-ui bg-raised py-2 text-sm transition-colors hover:bg-line"><Sign size={20} weight="duotone" className="text-accent" />{label}</button>;
            })}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          <Section title="Above the icons">
            {character && doc.companion && (
              <Item icon={PersonSimpleRun} name={character.name} on={id === COMPANION} hidden={!!doc.companion.hidden} onSelect={() => select(COMPANION)}
                onHide={() => set({ companion: { ...doc.companion!, hidden: !doc.companion!.hidden } })} />
            )}
            {[...widgets].reverse().map((w) => (
              <Item key={w.id} icon={WIDGET_ICONS[w.kind]} name={KINDS[w.kind].label} on={id === w.id} hidden={!!w.hidden} locked={!!w.locked} onSelect={() => select(w.id)}
                onHide={() => setWidget(w.id, { hidden: !w.hidden })} onLock={() => setWidget(w.id, { locked: !w.locked })} />
            ))}
            <li><Button look="quiet" className="w-full justify-start px-2" icon={<Plus size={16} />} onClick={() => go("widgets")}>Add widgets</Button></li>
          </Section>
          <Section title="Behind the icons">
            {[...layers].reverse().map((l) => (
              <Item key={l.id} icon={LAYER_ICONS[l.kind]} name={l.name} on={id === l.id} hidden={l.hidden} locked={l.locked} onSelect={() => select(l.id)}
                onRename={(name) => setLayer(l.id, { name })} onHide={() => setLayer(l.id, { hidden: !l.hidden })} onLock={() => setLayer(l.id, { locked: !l.locked })} />
            ))}
            <Item icon={Image} name="Wallpaper" on={id === WALLPAPER} onSelect={() => select(WALLPAPER)} />
          </Section>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <ScreenCanvas theme={theme} skin={skin} selected={id} onSelect={select} onWidget={setWidget} onLayer={setLayer} />
        <div className="flex h-14 shrink-0 items-center gap-1 border-t border-line/60 px-4">
          <IconButton label="Undo" disabled={!canUndo} onClick={undo}><ArrowCounterClockwise size={18} /></IconButton>
          <IconButton label="Redo" disabled={!canRedo} onClick={redo}><ArrowClockwise size={18} /></IconButton>
          <p className="truncate pl-2 text-muted">{id ? "The view holds still while you edit. Press Esc to see it move." : "Pick a layer to change it."}</p>
          <span className="flex-1" />
          {layer && (layer.kind === "picture" || layer.kind === "effect") && <ResultBar result={{ kind: layer.kind === "effect" ? "effect" : "layer", theme, layer }} />}
          <IconButton label="Let Claude look at this" onClick={() => openEyes(theme, false)}><Eyes size={19} /></IconButton>
          {!id && <ResultBar result={{ kind: "layout", theme }} />}
          <DesktopButton theme={theme} />
        </div>
      </div>

      <aside className="w-[320px] shrink-0 overflow-y-auto border-l border-line/60 bg-panel">
        {layer || widget ? (
          <div className="flex items-center gap-1 px-5 pt-4">
            <h1 className="min-w-0 flex-1 truncate text-3xl">{layer ? layer.name : KINDS[widget!.kind].label}</h1>
            <IconButton label="Bring forward (⌘])" onClick={() => reorder(1)}><ArrowUp size={17} /></IconButton>
            <IconButton label="Send backward (⌘[)" onClick={() => reorder(-1)}><ArrowDown size={17} /></IconButton>
            {widget?.kind !== "dialogue" && <IconButton label="Duplicate (⌘D)" onClick={copySelected}><Copy size={17} /></IconButton>}
            <IconButton label="Remove" onClick={removeSelected}><Trash size={17} /></IconButton>
          </div>
        ) : null}
        {layer && <LayerPanel key={layer.id} layer={layer} accent={skin.colors.accent} ink={skin.colors.ink} choose={choose}
          set={(c, key) => setLayer(layer.id, c, `${key}${layer.id}`)}
          option={(o, key) => setLayer(layer.id, { options: { ...layer.options, ...o } } as Partial<Layer>, `${key}${layer.id}`)} />}
        {widget && (
          <>
            <div className="space-y-3 border-b border-line/60 px-5 py-5">
              <Options key={widget.id} widget={widget} theme={theme} set={(o) => setWidget(widget.id, { options: { ...widget.options, ...o } } as Partial<Widget>, `options${widget.id}`)} />
            </div>
            <Style widget={widget} skinRadius={skin.radius} fills={[skin.colors.panel, skin.colors.accent]} scale={(scale) => setWidget(widget.id, { scale }, `scale${widget.id}`)}
              set={(s) => setWidget(widget.id, { style: { ...widget.style, ...s } }, `style${widget.id}${Object.keys(s)}`)} />
          </>
        )}
        {id === WALLPAPER && <WallpaperPanel doc={doc} set={set} choose={choose} accent={skin.colors.accent} />}
        {id === COMPANION && doc.companion && character && (
          <Group title={character.name}>
            <Choice label="Corner" value={doc.companion.side} options={[{ value: "left", label: "Bottom left" }, { value: "right", label: "Bottom right" }]} onChange={(side) => set({ companion: { ...doc.companion!, side } })} />
            <Slider label="Size" min={1} max={8} step={1} value={doc.companion.scale} show={(v) => `${v}×`} onChange={(scale) => set({ companion: { ...doc.companion!, scale } }, "companion")} />
            <Choice label="Where it walks" value={doc.companion.behind ? "behind" : "front"} options={[{ value: "front", label: "Always visible" }, { value: "behind", label: "Behind windows" }]} onChange={(v) => set({ companion: { ...doc.companion!, behind: v === "behind" } })} />
            <Toggle label="Walks around" checked={doc.companion.roam ?? true} onChange={(roam) => set({ companion: { ...doc.companion!, roam } })} />
            <Button onClick={() => go("character")}>Open Character Studio</Button>
          </Group>
        )}
        {!layer && !widget && id !== WALLPAPER && !(id === COMPANION && character) && <ThemePanel theme={theme} set={set} palette={assetById({ assets }, doc.paletteId)} />}
      </aside>
      {picking && <AssetPicker onPick={(a) => { picking(a); setPicking(null); }} onClose={() => setPicking(null)} />}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="mt-3"><h2 className="px-2 pb-1 text-base text-muted">{title}</h2><ul>{children}</ul></section>;
}

function Item({ icon: Sign, name, on, hidden, locked, onSelect, onRename, onHide, onLock }: {
  icon: Icon; name: string; on: boolean; hidden?: boolean; locked?: boolean; onSelect: () => void; onRename?: (n: string) => void; onHide?: () => void; onLock?: () => void;
}) {
  const [editing, edit] = useState(false);
  const tool = (active: boolean | undefined) => `size-7 ${active ? "text-ink" : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100"}`;
  return (
    <li className={`group flex items-center rounded-ui pr-1 transition-colors ${on ? "bg-raised" : "hover:bg-raised/50"}`}>
      {editing && onRename ? (
        <input autoFocus aria-label="Layer name" defaultValue={name} maxLength={60} className="m-0.5 h-8 min-w-0 flex-1 rounded-ui bg-ground px-2"
          onBlur={(e) => { if (e.target.value.trim()) onRename(e.target.value.trim()); edit(false); }}
          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") edit(false); }} />
      ) : (
        <button aria-pressed={on} onClick={onSelect} onDoubleClick={() => onRename && edit(true)} title={onRename ? "Double-click to rename" : undefined} className={`flex h-9 min-w-0 flex-1 items-center gap-2.5 px-2 text-left ${hidden ? "text-muted" : ""}`}>
          <Sign size={18} className={`shrink-0 ${on ? "text-accent" : "text-muted"}`} /><span className="truncate">{name}</span>
        </button>
      )}
      {onLock && <IconButton label={locked ? `Unlock ${name}` : `Lock ${name}`} className={tool(locked)} onClick={onLock}>{locked ? <Lock size={15} /> : <LockOpen size={15} />}</IconButton>}
      {onHide && <IconButton label={hidden ? `Show ${name}` : `Hide ${name}`} className={tool(hidden)} onClick={onHide}>{hidden ? <EyeSlash size={15} /> : <Eye size={15} />}</IconButton>}
    </li>
  );
}

const percent = (v: number) => `${Math.round(v * 100)}%`;
type Choose = (then: (a: Asset) => void) => void;

function VoiceSelect({ value, onChange }: { value: Voice | null; onChange: (v: Voice | null) => void }) {
  return (
    <Row label="Lettering">
      <select value={value ?? ""} onChange={(e) => onChange((e.target.value || null) as Voice | null)} className="h-9 w-40 rounded-ui border border-line bg-ground px-2 text-ink">
        <option value="">Match theme</option>
        {(Object.keys(VOICES) as Voice[]).map((v) => <option key={v} value={v}>{VOICES[v].label}</option>)}
      </select>
    </Row>
  );
}

function LayerPanel({ layer: l, accent, ink, choose, set, option }: {
  layer: Layer; accent: string; ink: string; choose: Choose;
  set: (c: Partial<Layer>, key: string) => void; option: (o: Partial<LayerOptions[LayerKind]>, key: string) => void;
}) {
  const picture = useStudio((s) => (l.kind === "picture" ? assetById(s, l.options.assetId) : null));
  return (
    <>
      <div className="space-y-3 border-b border-line/60 px-5 py-5">
        {l.kind === "picture" && (
          <>
            <div className="flex items-center gap-3">
              <span className="checker grid h-16 w-24 place-items-center overflow-hidden rounded-ui">{picture?.thumb && <img src={fileUrl(picture.thumb)} alt="" className="max-h-full max-w-full object-contain" />}</span>
              <Button onClick={() => choose((a) => option({ assetId: a.id }, "asset"))}>Replace</Button>
            </div>
            <Toggle label="Mirror" checked={l.options.flip} onChange={(flip) => option({ flip }, "flip")} />
            <Toggle label="Keep hard pixels" checked={l.options.pixelated} onChange={(pixelated) => option({ pixelated }, "pixel")} />
            <Choice label="Blending" value={l.options.blend} options={[{ value: "normal", label: "Plain" }, { value: "screen", label: "Glow" }, { value: "multiply", label: "Darken" }, { value: "overlay", label: "Soak" }]} onChange={(blend) => option({ blend }, "blend")} />
          </>
        )}
        {l.kind === "text" && (
          <>
            <textarea aria-label="Text" rows={2} maxLength={500} className={`${input} h-auto resize-y py-2`} value={l.options.text} onChange={(e) => option({ text: e.target.value }, "text")} />
            <VoiceSelect value={l.options.voice} onChange={(voice) => option({ voice }, "voice")} />
            <Tint label="Color" value={l.options.color} fallback={ink} onChange={(color) => option({ color }, "color")} />
            <Slider label="Shadow" min={0} max={1} value={l.options.shadow} show={percent} onChange={(shadow) => option({ shadow }, "shadow")} />
          </>
        )}
        {l.kind === "shape" && (
          <>
            <Choice label="Form" value={l.options.form} options={[{ value: "box", label: "Box" }, { value: "ellipse", label: "Ellipse" }]} onChange={(form) => option({ form }, "form")} />
            <Tint label="Color" value={l.options.fill} fallback={accent} onChange={(fill) => option({ fill }, "fill")} />
            <Slider label="Proportions" min={-3} max={3} step={0.05} value={Math.log2(l.options.ratio)} show={() => (l.options.ratio >= 1 ? `${l.options.ratio.toFixed(1)} wide` : `${(1 / l.options.ratio).toFixed(1)} tall`)} onChange={(v) => option({ ratio: 2 ** v }, "ratio")} />
            {l.options.form === "box" && <Slider label="Corners" min={0} max={0.5} value={l.options.corners} show={(v) => percent(v * 2)} onChange={(corners) => option({ corners }, "corners")} />}
            <Slider label="Outline only" min={0} max={24} step={1} value={l.options.outline} show={(v) => (v ? `${v} px` : "Filled")} onChange={(outline) => option({ outline }, "outline")} />
          </>
        )}
        {l.kind === "effect" && (
          <>
            <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Effect">
              {(Object.keys(EFFECTS) as (keyof typeof EFFECTS)[]).map((e) => (
                <button key={e} role="radio" aria-checked={l.options.effect === e} onClick={() => set({ options: { ...l.options, effect: e }, ...(Object.values(EFFECTS).includes(l.name) && { name: EFFECTS[e] }) } as Partial<Layer>, "effect")}
                  className={`h-9 rounded-ui border transition-colors ${l.options.effect === e ? "border-accent bg-raised" : "border-line hover:bg-raised"}`}>{EFFECTS[e]}</button>
              ))}
            </div>
            <Slider label="Amount" min={0.02} max={1} value={l.options.amount} show={percent} onChange={(amount) => option({ amount }, "amount")} />
            <Slider label="Speed" min={0.1} max={3} step={0.1} value={l.options.speed} show={(v) => `${v.toFixed(1)}×`} onChange={(speed) => option({ speed }, "speed")} />
            <Tint label="Color" value={l.options.color} fallback={accent} onChange={(color) => option({ color }, "color")} />
          </>
        )}
      </div>
      <Group title="Place and motion">
        <Slider label="Opacity" min={0} max={1} value={l.opacity} show={percent} onChange={(opacity) => set({ opacity }, "opacity")} />
        {l.kind !== "effect" && (
          <>
            <Slider label="Size" min={0.01} max={l.kind === "text" ? 0.3 : 1.5} step={0.005} value={Math.min(l.size, l.kind === "text" ? 0.3 : 1.5)} show={(v) => `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}% of screen`} onChange={(size) => set({ size }, "size")} />
            <Slider label="Turn" min={-180} max={180} step={1} value={l.rotation} show={(v) => `${v}°`} onChange={(rotation) => set({ rotation }, "turn")} />
            <Slider label="Depth" min={-1} max={2} step={0.1} value={l.depth} show={(v) => (v <= -1 ? "Fixed to the screen" : Math.abs(v) < 0.05 ? "On the wallpaper" : v < 0 ? "Behind" : v > 1.2 ? "Very close" : "Closer to you")} onChange={(depth) => set({ depth }, "depth")} />
            <Choice label="Motion" value={l.motion} options={[{ value: "none", label: "Still" }, { value: "float", label: "Float" }, { value: "breathe", label: "Breathe" }, { value: "sway", label: "Sway" }]} onChange={(motion) => set({ motion }, "motion")} />
            <p className="text-sm text-muted">Closer layers slide further when the view turns.</p>
          </>
        )}
      </Group>
    </>
  );
}

type Set = (c: Partial<ThemeDoc>, key?: string) => void;

function WallpaperPanel({ doc, set, choose, accent }: { doc: ThemeDoc; set: Set; choose: Choose; accent: string }) {
  const picture = useStudio((s) => assetById(s, doc.wallpaperId));
  const a = doc.scene.adjust ?? PLAIN;
  const adjust = (c: Partial<Adjust>) => set({ scene: { ...doc.scene, adjust: { ...a, ...c } } }, `adjust${Object.keys(c)}`);
  const changed = JSON.stringify(a) !== JSON.stringify(PLAIN);
  return (
    <>
      <div className="px-5 pt-4"><h1 className="text-3xl">Wallpaper</h1></div>
      <div className="space-y-3 border-b border-line/60 px-5 py-5">
        {picture?.thumb && <img src={fileUrl(picture.thumb)} alt="" className="aspect-16/10 w-full rounded-ui object-cover" />}
        <Button className="w-full" onClick={() => choose((x) => set({ ...withWallpaper(doc, x.id), references: doc.references.includes(x.id) ? doc.references : [...doc.references, x.id] }))}>Replace picture</Button>
        <Slider label="Camera turn" min={0} max={1.6} value={doc.scene.camera} show={(v) => (v ? percent(v) : "Off")} onChange={(camera) => set({ scene: { ...doc.scene, camera } }, "camera")} />
      </div>
      <Group title="Adjust" aside={changed && <Button look="quiet" onClick={() => set({ scene: { ...doc.scene, adjust: undefined } })}>Reset</Button>}>
        <Slider label="Brightness" min={0.3} max={1.7} value={a.brightness} show={percent} onChange={(brightness) => adjust({ brightness })} />
        <Slider label="Contrast" min={0.3} max={1.7} value={a.contrast} show={percent} onChange={(contrast) => adjust({ contrast })} />
        <Slider label="Color" min={0} max={2} value={a.saturation} show={percent} onChange={(saturation) => adjust({ saturation })} />
        <Slider label="Blur" min={0} max={30} step={1} value={a.blur} show={(v) => (v ? `${v} px` : "None")} onChange={(blur) => adjust({ blur })} />
        <Slider label="Dark edges" min={0} max={1} value={a.vignette} show={(v) => (v ? percent(v) : "None")} onChange={(vignette) => adjust({ vignette })} />
        <Slider label="Tint" min={0} max={1} value={a.tintAmount} show={(v) => (v ? percent(v) : "None")} onChange={(tintAmount) => adjust({ tintAmount })} />
        {a.tintAmount > 0 && <Tint label="Tint color" value={a.tint} fallback={accent} onChange={(tint) => adjust({ tint })} />}
      </Group>
    </>
  );
}

function ThemePanel({ theme, set, palette }: { theme: Theme; set: Set; palette: Asset | null }) {
  const { look } = theme.doc;
  const ready = useAi((s) => s.account?.access === "ready"), job = useAi((s) => s.job);
  const [what, setWhat] = useState("");
  return (
    <>
      <div className="px-5 pt-4"><h1 className="truncate text-3xl">{theme.name}</h1></div>
      {ready && (
        <Group title="Draw a new layer">
          {job ? (
            <div role="status" className="space-y-3">
              <p>{STEPS[job.steps[job.current]]}</p>
              <div className="h-1 overflow-hidden rounded-full bg-line"><div className="sweep h-full w-1/3 bg-accent" /></div>
              <Button icon={<Stop size={16} weight="fill" />} onClick={() => void attempt(api.stopGeneration)}>Stop</Button>
            </div>
          ) : (
            <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (what.trim()) void drawLayer(theme, what).then(() => setWhat("")); }}>
              <textarea aria-label="What to draw" rows={2} maxLength={600} value={what} onChange={(e) => setWhat(e.target.value)} placeholder="A black cat curled up on a cushion" className={`${input} h-auto resize-y py-2`} />
              <Button type="submit" className="w-full" icon={<MagicWand size={17} />} disabled={!what.trim()}>Draw with ChatGPT</Button>
              <Plan theme={theme} targets={["layer"]} brief={what} />
              <p className="text-sm text-muted">Sends your words and the wallpaper to OpenAI. It comes back see-through, in the same style.</p>
            </form>
          )}
        </Group>
      )}
      <Group title="Theme colors and lettering" aside={(look.accent || look.voice) && <Button look="quiet" onClick={() => set({ look: { ...look, accent: null, voice: null } })}>Match picture</Button>}>
        {palette?.analysis && <Accents analysis={palette.analysis} value={look.accent} onChange={(accent) => set({ look: { ...look, accent } }, "accent")} />}
        <Row label="Lettering">
          <select value={look.voice ?? ""} onChange={(e) => set({ look: { ...look, voice: (e.target.value || null) as Voice | null } })} className="h-9 w-40 rounded-ui border border-line bg-ground px-2 text-ink">
            <option value="">{palette?.analysis ? `Match picture: ${VOICES[suggestVoice(palette.analysis, palette)].label}` : "Match picture"}</option>
            {(Object.keys(VOICES) as Voice[]).map((v) => <option key={v} value={v}>{VOICES[v].label}</option>)}
          </select>
        </Row>
        <Slider label="Corners" min={0} max={1} value={look.corners} show={(v) => `${Math.round(v * 16)} px`} onChange={(corners) => set({ look: { ...look, corners } }, "corners")} />
      </Group>
    </>
  );
}

export function AssetPicker({ onPick, onClose, extra }: { onPick: (a: Asset) => void; onClose: () => void; extra?: ReactNode }) {
  const assets = useStudio((s) => s.assets);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  const upload = () => attempt(async () => { const [first] = await importPaths(await pickMedia()); if (first) onPick(first); });
  return (
    <dialog ref={ref} onClose={onClose} aria-label="Choose a picture" className="rise h-[560px] w-[760px] rounded-ui border border-line bg-panel p-0 text-ink">
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-2 px-6 pt-5 pb-4">
          <h2 className="mr-auto text-2xl">Choose a picture</h2>
          {extra}
          <Button icon={<UploadSimple size={17} />} onClick={() => void upload()}>Upload</Button>
          <Button look="quiet" onClick={() => ref.current?.close()}>Cancel</Button>
        </div>
        <div className="grid min-h-0 flex-1 auto-rows-[126px] grid-cols-4 content-start gap-3 overflow-y-auto px-6 pt-1 pb-6">
          {assets.map((a) => (
            <button key={a.id} onClick={() => onPick(a)} title={a.name} className="checker min-w-0 overflow-hidden rounded-ui hover:outline-2 hover:outline-accent">
              {a.thumb && <img src={fileUrl(a.thumb)} alt={a.name} loading="lazy" className="size-full object-contain" />}
            </button>
          ))}
          {!assets.length && <p className="col-span-4 text-muted">Nothing uploaded yet.</p>}
        </div>
      </div>
    </dialog>
  );
}
