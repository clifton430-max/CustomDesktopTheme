/** Keeps widget data fresh. Nothing is requested unless a widget that needs it can be seen. */
import { useCallback, useEffect, useState } from "react";
import { onPhase, phaseOf } from "../power/power";
import { api, listen, type Todo, type TodoChange } from "../lib/api";

/** The time, updated exactly when the shown second or minute changes. */
export function useNow(every: "second" | "minute"): Date {
  const [now, set] = useState(() => new Date());
  useEffect(() => {
    const size = every === "second" ? 1000 : 60_000;
    let timer = 0;
    const tick = () => {
      clearTimeout(timer);
      if (phaseOf("widgets") !== "live") return;
      set(new Date());
      timer = window.setTimeout(tick, size - (Date.now() % size) + 5);
    };
    tick();
    const stop = onPhase("widgets", tick);
    return () => { stop(); clearTimeout(timer); };
  }, [every]);
  return now;
}

/** Repeats a request, pausing while nobody can see the answer and never overlapping itself. */
export function usePolled<T>(load: () => Promise<T>, ms: number): { value: T | null; error: string | null; refresh: () => void } {
  const [state, set] = useState<{ value: T | null; error: string | null }>({ value: null, error: null });
  const [round, again] = useState(0);
  useEffect(() => {
    let stale = false, timer = 0, busy = false, asked = -Infinity;
    const run = async () => {
      clearTimeout(timer);
      if (stale || busy || phaseOf("widgets") !== "live") return;
      const wait = asked + ms - Date.now();
      if (wait > 0) { timer = window.setTimeout(run, wait); return; }
      busy = true;
      try { const value = await load(); if (!stale) set({ value, error: null }); }
      catch (e) { if (!stale) set((s) => ({ ...s, error: (e as Error).message })); }
      busy = false;
      asked = Date.now();
      void run();
    };
    void run();
    // Coming back asks at once if the last answer is too old, and otherwise when it would have been.
    const stop = onPhase("widgets", () => void run());
    return () => { stale = true; stop(); clearTimeout(timer); };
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
