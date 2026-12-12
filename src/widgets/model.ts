import type { Widget, WidgetKind, WidgetOptions, WidgetStyle } from "../lib/api";

export const KINDS: Record<WidgetKind, { label: string; hint: string }> = {
  clock: { label: "Clock", hint: "Time, and the date if you like" },
  calendar: { label: "Calendar", hint: "This month, with today marked" },
  weather: { label: "Weather", hint: "Now and the next three days" },
  music: { label: "Music", hint: "What Music or Spotify is playing" },
  todo: { label: "To-do list", hint: "Tick things off on the desktop" },
  countdown: { label: "Countdown", hint: "Days left until something" },
  system: { label: "System", hint: "Processor, memory and disk" },
  dialogue: { label: "Speech", hint: "Things your character says" },
  note: { label: "Note", hint: "Any text you want to see" },
};

const usesFahrenheit = /-(US|BS|BZ|KY|PW|LR|FM|MH)$/.test(navigator?.language ?? "");
const uses24 = () => !new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12;

function options(kind: WidgetKind): WidgetOptions[WidgetKind] {
  const all: WidgetOptions = {
    clock: { layout: "stacked", hour24: uses24(), seconds: false, date: true },
    calendar: { monday: !usesFahrenheit },
    weather: { place: null, fahrenheit: usesFahrenheit, days: true },
    music: {},
    system: { disk: true },
    todo: { title: "To do", hideDone: false },
    countdown: { title: "New year", date: `${new Date().getFullYear() + 1}-01-01` },
    dialogue: { lines: ["You came back!", "Drink some water.", "Five more minutes…"], minutes: 5 },
    note: { text: "Write something here" },
  };
  return all[kind];
}

const base: WidgetStyle = {
  fill: null, text: null, accent: null, voice: null, corners: null, opacity: 0.94, border: 0, shadow: 0.35, align: "left", motion: "none",
};

export function makeWidget(kind: WidgetKind, at?: { x: number; y: number }): Widget {
  // Big lettering reads well straight on the wallpaper; anything with detail needs a surface.
  const bare = kind === "clock" || kind === "countdown";
  return {
    id: crypto.randomUUID(), kind, options: options(kind), scale: 1, ...(at ?? { x: 0.5, y: 0.5 }),
    style: { ...base, ...(bare && { opacity: 0, shadow: 0.6 }), ...(kind === "dialogue" && { align: "center", opacity: 1 }) },
  } as Widget;
}

/** Fits the left third, which generated wallpapers keep quiet. */
export const starterSet = (): Widget[] => [
  makeWidget("clock", { x: 0, y: 0 }), makeWidget("calendar", { x: 0, y: 0.52 }), makeWidget("todo", { x: 0, y: 1 }),
];

/** Pulls a dragged position onto the edges and the centre. */
export function snap(value: number, room: number): number {
  const reach = room > 0 ? 10 / room : 1;
  return [0, 0.5, 1].find((s) => Math.abs(value - s) < reach) ?? Math.min(1, Math.max(0, value));
}

/** Whole days from today until a date, counted on the calendar rather than in hours. */
export function daysUntil(date: string, now = new Date()): number | null {
  const [y, m, d] = date.split("-").map(Number);
  if (!y || !m || !d) return null;
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000);
}

/** Six or fewer weeks of day numbers, with nulls outside the month. */
export function monthGrid(year: number, month: number, monday: boolean): (number | null)[] {
  const first = (new Date(year, month, 1).getDay() + (monday ? 6 : 0)) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const cells = [...Array<null>(first).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  return [...cells, ...Array<null>((7 - (cells.length % 7)) % 7).fill(null)];
}
