import { useCallback, useRef } from "react";
import type { Theme, ThemeDoc } from "../lib/api";
import { editTheme } from "../store";

const FIELDS = ["scene", "look", "companion", "widgets", "layers", "sound", "wallpaperId", "paletteId", "references", "eyesFor"] as const;
type Snapshot = Pick<ThemeDoc, (typeof FIELDS)[number]>;
const snapshot = (d: ThemeDoc) => Object.fromEntries(FIELDS.map((f) => [f, d[f]])) as Snapshot;

/** Undo for one theme. Quick changes with the same key, like one drag, count as a single step. */
export function useHistory(theme: Theme) {
  const past = useRef<Snapshot[]>([]), future = useRef<Snapshot[]>([]), last = useRef({ key: "", at: 0 });
  const now = useRef(theme.doc);
  now.current = theme.doc;
  const write = useCallback((change: Partial<ThemeDoc>) => { now.current = { ...now.current, ...change }; editTheme(theme.id, change); }, [theme.id]);
  const set = useCallback((change: Partial<ThemeDoc>, key = "") => {
    const t = Date.now();
    if (!key || key !== last.current.key || t - last.current.at > 900) past.current = [...past.current.slice(-80), snapshot(now.current)];
    last.current = { key, at: t };
    future.current = [];
    write(change);
  }, [write]);
  const step = useCallback((from: typeof past, to: typeof past) => {
    const target = from.current.at(-1);
    if (!target) return;
    from.current = from.current.slice(0, -1);
    to.current = [...to.current, snapshot(now.current)];
    last.current = { key: "", at: 0 };
    write(target);
  }, [write]);
  return {
    now, set, undo: () => step(past, future), redo: () => step(future, past),
    canUndo: past.current.length > 0, canRedo: future.current.length > 0,
  };
}

/** True when a key belongs to the focused field. Sliders and switches keep only their arrow keys. */
export function typing(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement;
  if (t.closest("dialog, textarea, select")) return true;
  const field = t.closest("input");
  return !!field && (!["range", "checkbox", "color"].includes(field.type) || e.key.startsWith("Arrow"));
}
