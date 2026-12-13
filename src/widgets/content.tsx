import { later } from "../power/power";
import {
  Check, Cloud, CloudFog, CloudLightning, CloudMoon, CloudRain, CloudSnow, CloudSun, MoonStars, Pause, Play, SkipBack, SkipForward, Sun, type Icon,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api, type WidgetKind, type WidgetOptions } from "../lib/api";
import { useNow, usePolled, useTodos } from "./live";
import { daysUntil, monthGrid } from "./model";

type Props<K extends WidgetKind> = { options: WidgetOptions[K] };
const two = (n: number) => String(n).padStart(2, "0");

function Clock({ options: o }: Props<"clock">) {
  const now = useNow(o.seconds ? "second" : "minute");
  const h = o.hour24 ? two(now.getHours()) : String(now.getHours() % 12 || 12);
  const s = o.seconds && <span className="ml-[0.2em] text-[0.4em] text-(--w-accent)">{two(now.getSeconds())}</span>;
  return (
    <time dateTime={now.toISOString()} className="block">
      {o.layout === "stacked"
        ? <span className="display block text-[132px] leading-[0.78] whitespace-nowrap"><span className="block">{h}</span><span className="mt-[0.06em] block text-(--w-accent)">{two(now.getMinutes())}{s}</span></span>
        : <span className="display block text-[104px] leading-[0.9] whitespace-nowrap">{h}:{two(now.getMinutes())}{s}</span>}
      {o.date && <span className="mt-4 block text-xl">{now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</span>}
    </time>
  );
}

function Calendar({ options: o }: Props<"calendar">) {
  const now = useNow("minute");
  const names = Array.from({ length: 7 }, (_, i) => new Date(2026, 10, 1 + i + (o.monday ? 1 : 0)).toLocaleDateString(undefined, { weekday: "narrow" }));
  return (
    <div className="w-60">
      <p className="display mb-3 text-2xl">{now.toLocaleDateString(undefined, { month: "long" })}</p>
      <div className="grid grid-cols-7 text-center text-sm">
        {names.map((n, i) => <span key={i} className="pb-1.5 opacity-70">{n}</span>)}
        {monthGrid(now.getFullYear(), now.getMonth(), o.monday).map((d, i) => (
          <span key={i} aria-current={d === now.getDate() ? "date" : undefined}
            className={`grid h-7.5 place-items-center ${d === now.getDate() ? "rounded-[min(var(--w-radius),15px)] bg-(--w-accent) font-bold text-(--w-on-accent)" : ""}`}>{d}</span>
        ))}
      </div>
    </div>
  );
}

/** WMO weather codes, as Open-Meteo reports them. */
function sky(code: number, day: boolean): [Icon, string] {
  if (code <= 1) return day ? [Sun, "Clear"] : [MoonStars, "Clear"];
  if (code === 2) return day ? [CloudSun, "Partly cloudy"] : [CloudMoon, "Partly cloudy"];
  if (code === 3) return [Cloud, "Cloudy"];
  if (code <= 48) return [CloudFog, "Fog"];
  if (code <= 57) return [CloudRain, "Drizzle"];
  if (code <= 67) return [CloudRain, "Rain"];
  if (code <= 77) return [CloudSnow, "Snow"];
  if (code <= 82) return [CloudRain, "Showers"];
  if (code <= 86) return [CloudSnow, "Snow showers"];
  return [CloudLightning, "Thunderstorm"];
}

function Weather({ options: o }: Props<"weather">) {
  if (!o.place) return <p className="w-60">Choose a place for this weather widget in Widget Studio.</p>;
  return <Forecast key={`${o.place.latitude},${o.place.longitude}`} options={o} />;
}

function Forecast({ options: o }: Props<"weather">) {
  const place = o.place!;
  const load = useCallback(() => api.weather(place, o.fahrenheit), [place.latitude, place.longitude, o.fahrenheit]);
  const { value: w, error } = usePolled(load, 15 * 60_000);
  if (!w) return <p className="w-60">{error ?? `Checking the weather in ${place.name}`}</p>;
  const [Now, words] = sky(w.code, w.day);
  return (
    <div className="w-60">
      <div className="flex items-center justify-between gap-4">
        <p className="display text-6xl">{Math.round(w.temperature)}°</p>
        <Now size={54} weight="duotone" className="text-(--w-accent)" />
      </div>
      <p className="mt-1.5 truncate">{words} in {place.name}</p>
      {o.days && (
        <ul className="mt-4 space-y-1.5">
          {w.days.slice(1).map((d) => {
            const [Day, label] = sky(d.code, true);
            return (
              <li key={d.day} className="flex items-center gap-2.5">
                <span className="flex-1">{new Date(`${d.day}T12:00`).toLocaleDateString(undefined, { weekday: "long" })}</span>
                <Day size={19} aria-label={label} /><span className="w-8 text-right">{Math.round(d.high)}°</span><span className="w-8 text-right opacity-70">{Math.round(d.low)}°</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Music() {
  const { value: m, refresh } = usePolled(api.playing, 4000);
  const press = (c: "toggle" | "next" | "previous") => void api.controlMusic(m!.app!, c).then(() => setTimeout(refresh, 250), refresh);
  if (!m || !m.title) {
    const text = !m ? "Looking for music" : m.state === "denied" ? `Allow this app to control ${m.app} in System Settings, under Privacy & Security, Automation.`
      : m.state === "unsupported" ? "Music works on a Mac only, so far." : "Play something in Music or Spotify.";
    return <p className="w-64">{text}</p>;
  }
  return (
    <div className="w-64">
      <p className="display truncate text-2xl leading-tight" title={m.title}>{m.title}</p>
      <p className="mt-1 truncate opacity-80">{m.artist}</p>
      <div className="mt-3.5 flex items-center gap-1">
        <Press label="Previous track" onClick={() => press("previous")}><SkipBack size={20} weight="fill" /></Press>
        <Press label={m.state === "playing" ? "Pause" : "Play"} strong onClick={() => press("toggle")}>{m.state === "playing" ? <Pause size={20} weight="fill" /> : <Play size={20} weight="fill" />}</Press>
        <Press label="Next track" onClick={() => press("next")}><SkipForward size={20} weight="fill" /></Press>
      </div>
    </div>
  );
}

function Press({ label, strong, onClick, children }: { label: string; strong?: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" aria-label={label} onClick={onClick}
    className={`grid size-10 cursor-pointer place-items-center rounded-(--w-radius) transition-[filter,background-color] ${strong ? "bg-(--w-accent) text-(--w-on-accent) hover:brightness-110" : "hover:bg-(--w-track)"}`}>{children}</button>;
}

function SystemLoad({ options: o }: Props<"system">) {
  const { value: s } = usePolled(api.systemLoad, 2500);
  const rows = [["Processor", s?.cpu], ["Memory", s?.memory], ...(o.disk ? [["Disk", s?.disk]] : [])] as [string, number | null | undefined][];
  return (
    <dl className="w-56 space-y-3">
      {rows.map(([label, v]) => (
        <div key={label}>
          <div className="flex justify-between"><dt>{label}</dt><dd className="[font-variant-numeric:lining-nums_tabular-nums]">{v == null ? "" : `${Math.round(v)}%`}</dd></div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-[min(var(--w-radius),3px)] bg-(--w-track)"><div className="h-full bg-(--w-accent) transition-[width] duration-700" style={{ width: `${v ?? 0}%` }} /></div>
        </div>
      ))}
    </dl>
  );
}

function TodoList({ options: o }: Props<"todo">) {
  const [list, change] = useTodos();
  const shown = list.filter((t) => !o.hideDone || !t.done).slice(0, 10);
  return (
    <div className="w-64">
      <p className="display mb-2.5 text-2xl">{o.title}</p>
      {!shown.length && <p>{list.length ? "All done." : "Add your first task in Widget Studio."}</p>}
      <ul className="space-y-0.5">
        {shown.map((t) => (
          <li key={t.id}>
            <button type="button" role="checkbox" aria-checked={t.done} onClick={() => void change({ do: "toggle", id: t.id })} className="flex w-full cursor-pointer items-start gap-2.5 py-1 text-left">
              <span className={`mt-0.5 grid size-4.5 shrink-0 place-items-center rounded-[min(var(--w-radius),9px)] border-2 ${t.done ? "border-(--w-accent) bg-(--w-accent) text-(--w-on-accent)" : "border-current"}`}>{t.done && <Check size={12} weight="bold" />}</span>
              <span className={`min-w-0 [overflow-wrap:anywhere] ${t.done ? "line-through opacity-70" : ""}`}>{t.text}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Countdown({ options: o }: Props<"countdown">) {
  const days = daysUntil(o.date, useNow("minute"));
  const n = Math.abs(days ?? 0);
  return (
    <div className="max-w-80">
      {days === null ? <p>Choose a date in Widget Studio.</p> : days === 0
        ? <p className="display text-6xl text-(--w-accent)">Today</p>
        : <p className="flex items-baseline gap-2.5 [justify-content:inherit]"><span className="display text-8xl leading-[0.85] text-(--w-accent)">{n}</span><span className="text-xl">{n === 1 ? "day" : "days"}{days < 0 ? " ago" : ""}</span></p>}
      <p className="mt-2 text-xl">{o.title}</p>
    </div>
  );
}

function Note({ options: o }: Props<"note">) {
  return <p className="display max-w-100 text-2xl leading-snug whitespace-pre-wrap [overflow-wrap:anywhere]">{o.text || "Empty note"}</p>;
}

/** Shows a line for a while, then stays quiet until the next one. In the studio it never goes quiet. */
export function Dialogue({ options: o, always, onSay }: Props<"dialogue"> & { always?: boolean; onSay?: (line: string) => void }) {
  const [said, say] = useState<{ n: number; on: boolean }>({ n: 0, on: true });
  const lines = o.lines.filter((l) => l.trim());
  useEffect(() => {
    if (always) return;
    return later("character",
      () => say((s) => (s.on ? { ...s, on: false } : { n: s.n + 1 + Math.floor(Math.random() * Math.max(1, lines.length - 1)), on: true })),
      said.on ? 9000 : o.minutes * 60_000);
  }, [said, always, o.minutes, lines.length]);
  const line = lines[said.n % lines.length], tell = useRef(onSay);
  tell.current = onSay;
  useEffect(() => { if (said.on && line) tell.current?.(line); }, [said, line]);
  if (!always && (!said.on || !lines.length)) return null;
  return <p key={said.n} className="rise max-w-64 text-lg leading-snug">{line ?? "Add some lines for your character."}</p>;
}

export const CONTENT: { [K in Exclude<WidgetKind, "dialogue">]: (p: Props<K>) => ReactNode } = {
  clock: Clock, calendar: Calendar, weather: Weather, music: Music, system: SystemLoad, todo: TodoList, countdown: Countdown, note: Note,
};
