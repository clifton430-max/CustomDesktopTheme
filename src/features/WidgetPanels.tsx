/** Settings for widgets, used by Widget Studio and the Theme Editor. */
import { MagicWand, X } from "@phosphor-icons/react";
import { useEffect, useState, type ReactNode } from "react";
import { useAi } from "../ai";
import { VOICES } from "../design/skin";
import { Button, Choice, Group, IconButton, Slider, Toggle } from "../design/ui";
import { api, type Place, type Theme, type Voice, type Widget, type WidgetKind, type WidgetOptions, type WidgetStyle } from "../lib/api";
import { attempt, useStudio } from "../store";
import { useTodos } from "../widgets/live";

export const input = "h-9 w-full rounded-ui border border-line bg-ground px-3 placeholder:text-muted";

export function Options({ widget: w, theme, set }: { widget: Widget; theme: Theme; set: (o: Partial<WidgetOptions[WidgetKind]>) => void }) {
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

export function Style({ widget: w, skinRadius, fills, scale, set }: {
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

export const Row = ({ label, children }: { label: string; children: ReactNode }) => <label className="flex items-center justify-between gap-3">{label}{children}</label>;

export function Tint({ label, value, fallback, onChange }: { label: string; value: string | null; fallback: string; onChange: (v: string) => void }) {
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
