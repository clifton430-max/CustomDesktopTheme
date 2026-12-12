import {
  ArrowClockwise, ArrowCounterClockwise, CalendarBlank, ChatCircle, Clock, CloudSun, Copy, Cpu, HourglassMedium, ListChecks, MusicNote, Note, Plus, Trash, X, type Icon,
} from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { pickAndReceive } from "../App";
import { Button, IconButton } from "../design/ui";
import type { Theme, Widget, WidgetKind } from "../lib/api";
import { activeTheme, assetById, useStudio } from "../store";
import { KINDS, makeWidget, starterSet } from "../widgets/model";
import { useThemeSkin } from "../widgets/WidgetView";
import { DesktopButton } from "./DesktopButton";
import { ResultBar } from "./skills/ResultBar";
import { ScreenCanvas } from "./ScreenCanvas";
import { typing, useHistory } from "./useHistory";
import { Options, Style } from "./WidgetPanels";

export const WIDGET_ICONS: Record<WidgetKind, Icon> = {
  clock: Clock, calendar: CalendarBlank, weather: CloudSun, music: MusicNote, todo: ListChecks, countdown: HourglassMedium, system: Cpu, dialogue: ChatCircle, note: Note,
};

export function NeedsTheme({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex h-full flex-col justify-center px-10">
      <h1 className="text-5xl">{title}</h1>
      <p className="mt-4 mb-6 max-w-lg text-lg text-muted">{body}</p>
      <div><Button look="primary" className="h-11 px-5" icon={<Plus size={18} weight="bold" />} onClick={pickAndReceive}>Choose a picture</Button></div>
    </div>
  );
}

export function WidgetStudio() {
  const theme = useStudio(activeTheme);
  if (!theme) return <NeedsTheme title="Widgets belong to a theme" body="They take their colors and lettering from its picture. Start a theme first, then come back here." />;
  return <Workspace key={theme.id} theme={theme} />;
}

const nudge = (v: number) => Math.min(1, Math.max(0, v));
export const twinOf = (w: Widget): Widget => ({ ...structuredClone(w), id: crypto.randomUUID(), x: nudge(w.x + 0.06), y: nudge(w.y + 0.06) });

function Workspace({ theme }: { theme: Theme }) {
  const assets = useStudio((s) => s.assets);
  const skin = useThemeSkin(theme, assetById({ assets }, theme.doc.paletteId));
  const history = useHistory(theme);
  const { undo, redo, canUndo, canRedo } = history;
  const widgets = theme.doc.widgets ?? [];
  const [id, select] = useState<string | null>(null);
  const selected = widgets.find((w) => w.id === id) ?? null;

  const list = () => history.now.current.widgets ?? [];
  const set = (next: Widget[], key?: string) => history.set({ widgets: next }, key);
  const change = (wid: string, c: Partial<Widget>, key?: string) => set(list().map((w) => (w.id === wid ? { ...w, ...c } as Widget : w)), key);
  const add = (kind: WidgetKind) => { const w = makeWidget(kind); set([...list(), w]); select(w.id); };
  const removeOne = (wid: string) => { set(list().filter((w) => w.id !== wid)); select(null); };
  const copy = (w: Widget) => { const twin = twinOf(w); set([...list(), twin]); select(twin.id); };

  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (typing(e)) return;
      const command = e.metaKey || e.ctrlKey;
      if (command && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (e.key === "Escape") { select(null); (document.activeElement as HTMLElement | null)?.blur(); }
      if (!selected) return;
      if (command && e.key === "d" && selected.kind !== "dialogue") { e.preventDefault(); copy(selected); }
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); removeOne(selected.id); }
      const step = e.shiftKey ? 0.05 : 0.005;
      const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
      if (move) { e.preventDefault(); change(selected.id, { x: nudge(selected.x + move[0]), y: nudge(selected.y + move[1]) }, `nudge${selected.id}`); }
    };
    addEventListener("keydown", keys);
    return () => removeEventListener("keydown", keys);
  });

  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col">
        <ScreenCanvas theme={theme} skin={skin} selected={id} onSelect={select} onWidget={change} />
        <div className="flex h-14 shrink-0 items-center gap-1 border-t border-line/60 px-4">
          <IconButton label="Undo" disabled={!canUndo} onClick={undo}><ArrowCounterClockwise size={18} /></IconButton>
          <IconButton label="Redo" disabled={!canRedo} onClick={redo}><ArrowClockwise size={18} /></IconButton>
          <p className="truncate pl-2 text-muted">{widgets.length ? "Drag to arrange. Arrow keys nudge." : "This is your screen at its real proportions."}</p>
          <span className="flex-1" />
          {widgets.length > 0 && <ResultBar result={selected ? { kind: "widget", theme, widget: selected } : { kind: "layout", theme }} />}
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
                const Sign = WIDGET_ICONS[kind];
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

