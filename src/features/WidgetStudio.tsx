import {
  ArrowClockwise, ArrowCounterClockwise, CalendarBlank, ChatCircle, Clock, CloudSun, Copy, Cpu, HourglassMedium, ListChecks, MagicWand, MusicNote, Note, Plus, Trash, X, type Icon,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { pickAndReceive } from "../App";
import { useAi } from "../ai";
import { VOICES } from "../design/skin";
import { Button, Choice, Group, IconButton, Slider, Toggle } from "../design/ui";
import { api, fileUrl, type Place, type Theme, type Voice, type Widget, type WidgetKind, type WidgetOptions, type WidgetStyle } from "../lib/api";
import { useSprite } from "../stage/SpritePlayer";
import { Stage } from "../stage/Stage";
import { activeTheme, assetById, attempt, editTheme, useStudio } from "../store";
import { useTodos } from "../widgets/live";
import { KINDS, makeWidget, snap, starterSet } from "../widgets/model";
import { Bubble, Field, Placed, placedWidgets, speechOf, useThemeSkin, WidgetView } from "../widgets/WidgetView";
import { DesktopButton } from "./DesktopButton";

const ICONS: Record<WidgetKind, Icon> = {
  clock: Clock, calendar: CalendarBlank, weather: CloudSun, music: MusicNote, todo: ListChecks, countdown: HourglassMedium, system: Cpu, dialogue: ChatCircle, note: Note,
};
const MENU_BAR = 34;

export function WidgetStudio() {
  const theme = useStudio(activeTheme);
  if (!theme) {
    return (
      <div className="flex h-full flex-col justify-center px-10">
        <h1 className="text-5xl">Widgets belong to a theme</h1>
        <p className="mt-4 mb-6 max-w-lg text-lg text-muted">They take their colors and lettering from its picture. Start a theme first, then come back here.</p>
        <div><Button look="primary" className="h-11 px-5" icon={<Plus size={18} weight="bold" />} onClick={pickAndReceive}>Choose a picture</Button></div>
      </div>
    );
  }
  return <Workspace key={theme.id} theme={theme} />;
}

/** Undo for one theme's widgets. Quick changes to the same thing, like dragging, count as one step. */
function useWidgets(theme: Theme) {
  const widgets = theme.doc.widgets ?? [];
  const past = useRef<Widget[][]>([]), future = useRef<Widget[][]>([]), last = useRef({ key: "", at: 0 });
  const now = useRef(widgets);
  now.current = widgets;
  const write = useCallback((next: Widget[]) => { now.current = next; editTheme(theme.id, { widgets: next }); }, [theme.id]);
  const set = useCallback((next: Widget[], key = "") => {
    const t = Date.now();
    if (!key || key !== last.current.key || t - last.current.at > 900) past.current = [...past.current.slice(-60), now.current];
    last.current = { key, at: t };
    future.current = [];
    write(next);
  }, [write]);
  const step = useCallback((from: typeof past, to: typeof past) => {
    const target = from.current.at(-1);
    if (!target) return;
    from.current = from.current.slice(0, -1);
    to.current = [...to.current, now.current];
    last.current = { key: "", at: 0 };
    write(target);
  }, [write]);
  return {
    widgets, now, set, undo: () => step(past, future), redo: () => step(future, past),
    canUndo: past.current.length > 0, canRedo: future.current.length > 0,
  };
}

function Workspace({ theme }: { theme: Theme }) {
  const assets = useStudio((s) => s.assets);
  const characters = useStudio((s) => s.characters);
  const wallpaper = assetById({ assets }, theme.doc.wallpaperId);
  const skin = useThemeSkin(theme, assetById({ assets }, theme.doc.paletteId));
  const { widgets, now, set, undo, redo, canUndo, canRedo } = useWidgets(theme);
  const [id, select] = useState<string | null>(null);
  const selected = widgets.find((w) => w.id === id) ?? null;
  const speech = speechOf(theme);
  const character = characters.find((c) => c.id === theme.doc.companion?.characterId);
  const { sprite } = useSprite(character?.doc.assetId, character?.doc.recipe, 0);

  // A true-size screen, shrunk to fit, so what you arrange is what the desktop shows.
  const room = useRef<HTMLDivElement>(null), field = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(0.5);
  const size = { w: screen.width, h: screen.height };
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setFit(Math.min(e.contentRect.width / size.w, e.contentRect.height / size.h)));
    watch.observe(room.current!);
    return () => watch.disconnect();
  }, [size.w, size.h]);

  const change = (wid: string, c: Partial<Widget>, key?: string) => set(now.current.map((w) => (w.id === wid ? { ...w, ...c } as Widget : w)), key);
  const add = (kind: WidgetKind) => { const w = makeWidget(kind); set([...widgets, w]); select(w.id); };
  const removeOne = (wid: string) => { set(now.current.filter((w) => w.id !== wid)); select(null); };
  const copy = (w: Widget) => {
    const twin = { ...structuredClone(w), id: crypto.randomUUID(), x: Math.min(1, w.x + 0.06), y: Math.min(1, w.y + 0.06) };
    set([...now.current, twin]); select(twin.id);
  };

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select")) return;
      const command = e.metaKey || e.ctrlKey;
      if (command && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (e.key === "Escape") select(null);
      if (!selected) return;
      if (command && e.key === "d" && selected.kind !== "dialogue") { e.preventDefault(); copy(selected); }
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); removeOne(selected.id); }
      const step = e.shiftKey ? 0.05 : 0.005;
      const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (move) {
        e.preventDefault();
        const c = (v: number) => Math.min(1, Math.max(0, v));
        change(selected.id, { x: c(selected.x + move[0]), y: c(selected.y + move[1]) }, `nudge${selected.id}`);
      }
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  });

  function drag(e: React.PointerEvent<HTMLDivElement>, w: Widget) {
    e.stopPropagation();
    select(w.id);
    const area = field.current!.getBoundingClientRect(), box = e.currentTarget.getBoundingClientRect();
    const free = { x: area.width - box.width, y: area.height - box.height };
    const from = { x: e.clientX, y: e.clientY }, key = `drag${w.id}${Date.now()}`;
    const move = (m: PointerEvent) => {
      const at = (start: number, delta: number, space: number) => (space > 1 ? snap(start + delta / space, space) : start);
      change(w.id, { x: at(w.x, m.clientX - from.x, free.x), y: at(w.y, m.clientY - from.y, free.y) }, key);
    };
    const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  }

  const ring = (on: boolean) => (on ? "outline-3 outline-offset-8 outline-accent" : "outline-accent/60 outline-offset-8 hover:outline-2");
  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 p-6" onPointerDown={() => select(null)}>
          <div ref={room} className="grid size-full place-items-center overflow-hidden">
            <div style={{ width: size.w * fit, height: size.h * fit }} className="relative overflow-hidden rounded-ui bg-ground">
              <div className="absolute top-0 left-0 origin-top-left" style={{ width: size.w, height: size.h, transform: `scale(${fit})` }}>
                {wallpaper && <Stage src={fileUrl(wallpaper.file)} video={wallpaper.kind === "video"} scene={theme.doc.scene} />}
                <Field skin={skin} top={MENU_BAR}>
                  <div ref={field} className="absolute inset-0">
                    {placedWidgets(theme).map((w) => (
                      <Placed key={w.id} widget={w} onPointerDown={(e) => drag(e, w)} onFocus={() => select(w.id)} tabIndex={0} role="group" aria-label={KINDS[w.kind].label}
                        className={`cursor-move rounded-[2px] ${ring(w.id === id)}`}>
                        <div className="pointer-events-none" inert><WidgetView widget={w} skin={skin} always /></div>
                      </Placed>
                    ))}
                  </div>
                </Field>
                {sprite && theme.doc.companion && (
                  <div className={`absolute bottom-0 ${theme.doc.companion.side === "left" ? "left-0" : "right-0"} grid place-items-center`} style={{ width: sprite.frameWidth * theme.doc.companion.scale }}>
                    {speech && (
                      <div role="group" aria-label="Speech" tabIndex={0} onFocus={() => select(speech.id)} onPointerDown={(e) => { e.stopPropagation(); select(speech.id); }}
                        className={`absolute cursor-pointer ${theme.doc.companion.side === "left" ? "left-[var(--in)]" : "right-[var(--in)]"} ${ring(speech.id === id)}`}
                        style={{ ...({ "--in": `${16 / speech.scale}px` } as object), bottom: sprite.stillHeight * theme.doc.companion.scale + 18, zoom: speech.scale, ...({
                          "--radius": `${skin.radius}px`,
                          "--tail": ((x) => (theme.doc.companion!.side === "left" ? `${x}px` : `calc(100% - ${x}px)`))((sprite.frameWidth * theme.doc.companion.scale) / 2 / speech.scale - 16 / speech.scale),
                        } as object) }}>
                        <Bubble widget={speech} skin={skin} always />
                      </div>
                    )}
                    <img src={sprite.still} alt="" style={{ width: sprite.stillWidth * theme.doc.companion.scale, imageRendering: "pixelated" }} />
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
        <div className="flex h-14 shrink-0 items-center gap-1 border-t border-line/60 px-4">
          <IconButton label="Undo" disabled={!canUndo} onClick={undo}><ArrowCounterClockwise size={18} /></IconButton>
          <IconButton label="Redo" disabled={!canRedo} onClick={redo}><ArrowClockwise size={18} /></IconButton>
          <p className="truncate pl-2 text-muted">{widgets.length ? "Drag to arrange. Arrow keys nudge." : "This is your screen at its real proportions."}</p>
          <span className="flex-1" />
          <DesktopButton theme={theme} />
        </div>
      </div>
      <aside className="w-[340px] shrink-0 overflow-y-auto border-l border-line/60 bg-panel">
        {selected ? (
          <>
            <div className="flex items-center gap-1 px-5 pt-4">
              <h1 className="flex-1 text-3xl">{KINDS[selected.kind].label}</h1>
              {selected.kind !== "dialogue" && <IconButton label="Duplicate" onClick={() => copy(selected)}><Copy size={17} /></IconButton>}
              <IconButton label="Remove" onClick={() => removeOne(selected.id)}><Trash size={17} /></IconButton>
              <IconButton label="Back to all widgets" onClick={() => select(null)}><X size={17} /></IconButton>
            </div>
            <div className="space-y-3 border-b border-line/60 px-5 py-5">
              <Options key={selected.id} widget={selected} theme={theme} set={(o) => change(selected.id, { options: { ...selected.options, ...o } } as Partial<Widget>, `options${selected.id}`)} />
            </div>
            <Style widget={selected} skinRadius={skin.radius} fills={[skin.colors.panel, skin.colors.accent]}
              scale={(scale) => change(selected.id, { scale }, `scale${selected.id}`)}
              set={(s) => change(selected.id, { style: { ...selected.style, ...s } }, `style${selected.id}${Object.keys(s)}`)} />
          </>
        ) : (
          <div className="px-5 py-5">
            <h1 className="text-3xl">Widgets</h1>
            {!widgets.length && <Button look="primary" className="mt-4 w-full" onClick={() => set(starterSet())}>Add clock, calendar and to-do</Button>}
            <ul className="mt-4 -mx-2">
              {(Object.keys(KINDS) as WidgetKind[]).map((kind) => {
                const Sign = ICONS[kind];
                const existing = kind === "dialogue" ? widgets.find((w) => w.kind === "dialogue") : null;
                return (
                  <li key={kind}>
                    <button onClick={() => (existing ? select(existing.id) : add(kind))} className="group flex w-full items-center gap-3.5 rounded-ui px-2 py-2.5 text-left transition-colors hover:bg-raised">
                      <Sign size={26} weight="duotone" className="shrink-0 text-accent" />
                      <span className="min-w-0 flex-1"><span className="block">{KINDS[kind].label}</span><span className="block truncate text-sm text-muted">{KINDS[kind].hint}</span></span>
                      <Plus size={17} className="text-muted opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </aside>
    </div>
  );
}

const input = "h-9 w-full rounded-ui border border-line bg-ground px-3 placeholder:text-muted";

function Options({ widget: w, theme, set }: { widget: Widget; theme: Theme; set: (o: Partial<WidgetOptions[WidgetKind]>) => void }) {
  switch (w.kind) {
    case "clock": return (
      <>
        <Choice label="Layout" value={w.options.layout} options={[{ value: "stacked", label: "Stacked" }, { value: "line", label: "One line" }]} onChange={(layout) => set({ layout })} />
        <Toggle label="24-hour time" checked={w.options.hour24} onChange={(hour24) => set({ hour24 })} />
        <Toggle label="Seconds" checked={w.options.seconds} onChange={(seconds) => set({ seconds })} />
        <Toggle label="Date" checked={w.options.date} onChange={(date) => set({ date })} />
      </>
    );
    case "calendar": return <Choice label="Week starts on" value={w.options.monday ? "m" : "s"} options={[{ value: "s", label: "Sunday first" }, { value: "m", label: "Monday first" }]} onChange={(v) => set({ monday: v === "m" })} />;
    case "weather": return (
      <>
        <PlacePicker value={w.options.place} onChange={(place) => set({ place })} />
        <Choice label="Unit" value={w.options.fahrenheit ? "f" : "c"} options={[{ value: "f", label: "Fahrenheit" }, { value: "c", label: "Celsius" }]} onChange={(v) => set({ fahrenheit: v === "f" })} />
        <Toggle label="Next three days" checked={w.options.days} onChange={(days) => set({ days })} />
        <p className="text-sm text-muted">Weather data by Open-Meteo.com. Only the place you choose is sent to them.</p>
      </>
    );
    case "music": return <p className="text-muted">Follows Music and Spotify while they're open. Your Mac will ask once for permission to let this app control each one.</p>;
    case "system": return <Toggle label="Disk space" checked={w.options.disk} onChange={(disk) => set({ disk })} />;
    case "todo": return (
      <>
        <input aria-label="Title" className={input} value={w.options.title} maxLength={40} onChange={(e) => set({ title: e.target.value })} />
        <TodoEditor />
        <Toggle label="Hide finished tasks" checked={w.options.hideDone} onChange={(hideDone) => set({ hideDone })} />
      </>
    );
    case "countdown": return (
      <>
        <input aria-label="What you're counting down to" className={input} value={w.options.title} maxLength={60} onChange={(e) => set({ title: e.target.value })} />
        <input aria-label="Date" type="date" className={input} value={w.options.date} onChange={(e) => set({ date: e.target.value })} />
      </>
    );
    case "dialogue": return <Lines options={w.options} theme={theme} set={set} />;
    case "note": return <textarea aria-label="Text" rows={4} className={`${input} h-auto resize-y py-2`} value={w.options.text} maxLength={600} onChange={(e) => set({ text: e.target.value })} />;
  }
}

function PlacePicker({ value, onChange }: { value: Place | null; onChange: (p: Place) => void }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Place[] | null>(null);
  useEffect(() => {
    if (query.trim().length < 2) { setFound(null); return; }
    let stale = false;
    const t = setTimeout(() => void attempt(() => api.places(query)).then((r) => !stale && setFound(r)), 350);
    return () => { stale = true; clearTimeout(t); };
  }, [query]);
  return (
    <div>
      <input type="search" aria-label="City" className={input} placeholder={value ? `${value.name}. Search to change` : "Search for a city"} value={query} onChange={(e) => setQuery(e.target.value)} />
      {found && (
        <ul className="mt-1 rounded-ui border border-line bg-ground py-1">
          {found.map((p) => (
            <li key={`${p.latitude},${p.longitude}`}><button className="w-full px-3 py-1.5 text-left hover:bg-raised" onClick={() => { onChange(p); setQuery(""); }}>{p.name} <span className="text-sm text-muted">{p.region}</span></button></li>
          ))}
          {!found.length && <li className="px-3 py-1.5 text-muted">No place by that name.</li>}
        </ul>
      )}
    </div>
  );
}

function TodoEditor() {
  const [list, change] = useTodos();
  const [draft, setDraft] = useState("");
  return (
    <div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) void attempt(() => change({ do: "add", text: draft })).then(() => setDraft("")); }}>
        <input aria-label="New task" className={input} placeholder="New task" value={draft} maxLength={200} onChange={(e) => setDraft(e.target.value)} />
        <Button type="submit">Add</Button>
      </form>
      <ul className="mt-2">
        {list.map((t) => (
          <li key={t.id} className="flex items-center gap-2">
            <label className="flex min-w-0 flex-1 items-center gap-2 py-1"><input type="checkbox" checked={t.done} className="accent-accent" onChange={() => void attempt(() => change({ do: "toggle", id: t.id }))} /><span className={`truncate ${t.done ? "text-muted line-through" : ""}`}>{t.text}</span></label>
            <IconButton label={`Remove ${t.text}`} onClick={() => void attempt(() => change({ do: "remove", id: t.id }))}><X size={15} /></IconButton>
          </li>
        ))}
      </ul>
      {list.some((t) => t.done) && <Button look="quiet" className="mt-1" onClick={() => void attempt(() => change({ do: "clearDone" }))}>Remove finished</Button>}
    </div>
  );
}

function Lines({ options, theme, set }: { options: WidgetOptions["dialogue"]; theme: Theme; set: (o: Partial<WidgetOptions["dialogue"]>) => void }) {
  const ready = useAi((s) => s.account?.access === "ready");
  const character = useStudio((s) => s.characters.find((c) => c.id === theme.doc.companion?.characterId));
  const [writing, setWriting] = useState(false);
  const write = async () => {
    setWriting(true);
    const lines = await attempt(() => api.writeLines(character?.doc.assetId ?? null, theme.doc.prompt));
    setWriting(false);
    if (lines?.length) set({ lines });
  };
  return (
    <>
      <textarea aria-label="Lines, one per row" rows={8} className={`${input} h-auto resize-y py-2`} value={options.lines.join("\n")} onChange={(e) => set({ lines: e.target.value.split("\n").slice(0, 40) })} />
      <p className="text-sm text-muted">One line per row.{theme.doc.companion ? "" : " Add a desktop character in Theme Creator and it will say these."}</p>
      {ready && <Button className="w-full" icon={<MagicWand size={17} />} disabled={writing} onClick={() => void write()}>{writing ? "Writing" : "Write new lines with ChatGPT"}</Button>}
      <Slider label="Quiet time between lines" min={1} max={60} step={1} value={options.minutes} show={(v) => `${v} min`} onChange={(minutes) => set({ minutes })} />
    </>
  );
}

function Style({ widget: w, skinRadius, fills, scale, set }: {
  widget: Widget; skinRadius: number; fills: [string, string]; scale: (v: number) => void; set: (s: Partial<WidgetStyle>) => void;
}) {
  const s = w.style;
  const changed = s.fill || s.text || s.accent || s.voice || s.corners !== null;
  return (
    <>
      <Group title="Size and place">
        <Slider label="Size" min={0.5} max={2.5} step={0.05} value={w.scale} show={(v) => `${Math.round(v * 100)}%`} onChange={scale} />
        <Choice label="Text alignment" value={s.align} options={[{ value: "left", label: "Left" }, { value: "center", label: "Center" }, { value: "right", label: "Right" }]} onChange={(align) => set({ align })} />
      </Group>
      <Group title="Surface">
        <Slider label="Background" min={0} max={1} value={s.opacity} show={(v) => (v ? `${Math.round(v * 100)}%` : "None")} onChange={(opacity) => set({ opacity })} />
        <Slider label="Border" min={0} max={6} step={1} value={s.border} show={(v) => (v ? `${v} px` : "None")} onChange={(border) => set({ border })} />
        <Slider label="Corners" min={0} max={40} step={1} value={s.corners ?? skinRadius} show={(v) => `${v} px`} onChange={(corners) => set({ corners })} />
        <Slider label="Shadow" min={0} max={1} value={s.shadow} show={(v) => (v ? `${Math.round(v * 100)}%` : "None")} onChange={(shadow) => set({ shadow })} />
      </Group>
      <Group title="Color and lettering" aside={changed && <Button look="quiet" onClick={() => set({ fill: null, text: null, accent: null, voice: null, corners: null })}>Match theme</Button>}>
        <Tint label="Background" value={s.fill} fallback={fills[0]} onChange={(fill) => set({ fill })} />
        <Tint label="Text" value={s.text} fallback="#ffffff" onChange={(text) => set({ text })} />
        <Tint label="Accent" value={s.accent} fallback={fills[1]} onChange={(accent) => set({ accent })} />
        <Row label="Lettering">
          <select value={s.voice ?? ""} onChange={(e) => set({ voice: (e.target.value || null) as Voice | null })} className="h-9 w-40 rounded-ui border border-line bg-ground px-2 text-ink">
            <option value="">Match theme</option>
            {(Object.keys(VOICES) as Voice[]).map((v) => <option key={v} value={v}>{VOICES[v].label}</option>)}
          </select>
        </Row>
      </Group>
      <Group title="Movement">
        <Choice label="Movement" value={s.motion} options={[{ value: "none", label: "Still" }, { value: "float", label: "Float" }, { value: "breathe", label: "Breathe" }]} onChange={(motion) => set({ motion })} />
      </Group>
    </>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => <label className="flex items-center justify-between gap-3">{label}{children}</label>;

function Tint({ label, value, fallback, onChange }: { label: string; value: string | null; fallback: string; onChange: (v: string) => void }) {
  return (
    <Row label={label}>
      <span className="relative flex h-9 w-40 items-center gap-2 rounded-ui border border-line bg-ground px-2 focus-within:outline-2 focus-within:outline-accent">
        <span className="size-5 rounded-[min(var(--radius),5px)] border border-line" style={value ? { background: value } : undefined} />
        {value ?? "Automatic"}
        <input type="color" value={value ?? fallback} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 size-full cursor-pointer opacity-0" />
      </span>
    </Row>
  );
}
