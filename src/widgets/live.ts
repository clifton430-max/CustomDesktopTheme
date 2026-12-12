/** Keeps widget data fresh. Nothing is requested unless a widget that needs it is on screen. */
import { useCallback, useEffect, useState } from "react";
import { api, listen, type Todo, type TodoChange } from "../lib/api";

/** The time, updated exactly when the shown second or minute changes. */
export function useNow(every: "second" | "minute"): Date {
  const [now, set] = useState(() => new Date());
  useEffect(() => {
    const size = every === "second" ? 1000 : 60_000;
    let timer = 0;
    const tick = () => { set(new Date()); timer = window.setTimeout(tick, size - (Date.now() % size) + 5); };
    tick();
    return () => clearTimeout(timer);
  }, [every]);
  return now;
}

/** Repeats a request, pausing while hidden and never overlapping itself. */
export function usePolled<T>(load: () => Promise<T>, ms: number): { value: T | null; error: string | null; refresh: () => void } {
  const [state, set] = useState<{ value: T | null; error: string | null }>({ value: null, error: null });
  const [round, again] = useState(0);
  useEffect(() => {
    let stale = false, timer = 0;
    const run = async () => {
      if (!document.hidden) {
        try { const value = await load(); if (!stale) set({ value, error: null }); }
        catch (e) { if (!stale) set((s) => ({ ...s, error: (e as Error).message })); }
      }
      if (!stale) timer = window.setTimeout(run, ms);
    };
    void run();
    return () => { stale = true; clearTimeout(timer); };
  }, [load, ms, round]);
  return { ...state, refresh: useCallback(() => again((n) => n + 1), []) };
}

/** One list shared by every theme, the studio and the desktop. */
export function useTodos(): [Todo[], (change: TodoChange) => Promise<void>] {
  const [list, set] = useState<Todo[]>([]);
  useEffect(() => {
    void api.todos().then(set, () => {});
    const local = (e: Event) => set((e as CustomEvent<Todo[]>).detail);
    addEventListener("todos", local);
    const stop = listen<Todo[]>("todos-changed", set);
    return () => { removeEventListener("todos", local); stop(); };
  }, []);
  const change = useCallback(async (c: TodoChange) => { dispatchEvent(new CustomEvent("todos", { detail: await api.todos(c) })); }, []);
  return [list, change];
}
