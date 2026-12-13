import { GearSix, X } from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { checkAccount, follow } from "./ai";
import { applySkin, deriveSkin } from "./design/skin";
import { Busy, Button, IconButton } from "./design/ui";
import { CharacterStudio } from "./features/CharacterStudio";
import { Creator } from "./features/Creator";
import { Home } from "./features/Home";
import { Library } from "./features/Library";
import { Settings } from "./features/Settings";
import { IconStudio } from "./features/IconStudio";
import { SecondEyes } from "./features/SecondEyes";
import { SkillsPage } from "./features/skills/SkillsPage";
import { SoundStudio } from "./features/SoundStudio";
import { ThemeEditor } from "./features/ThemeEditor";
import { WidgetStudio } from "./features/WidgetStudio";
import { native, onFileDrop, pickMedia } from "./lib/api";
import { checkClaude } from "./eyes/store";
import { loadSkills } from "./skills/store";
import { activeTheme, assetById, attempt, dismiss, flushAll, go, load, receive, useStudio, type View } from "./store";

const NAV: { view: View; label: string }[] = [
  { view: "home", label: "Dashboard" },
  { view: "creator", label: "Theme Creator" },
  { view: "character", label: "Character Studio" },
  { view: "widgets", label: "Widget Studio" },
  { view: "icons", label: "Icons" },
  { view: "editor", label: "Theme Editor" },
  { view: "sounds", label: "Sounds" },
  { view: "skills", label: "Skills & Memory" },
  { view: "library", label: "Library" },
];
const mac = navigator.platform.startsWith("Mac");
export const pickAndReceive = () => attempt(async () => receive(await pickMedia()));

export function App() {
  const { ready, failed, view, mode, importing, saving, toasts, assets } = useStudio();
  const theme = useStudio(activeTheme);
  const [hover, setHover] = useState(false);

  const source = assetById({ assets }, theme?.doc.paletteId);
  const skin = useMemo(() => deriveSkin(source?.analysis ?? null, theme?.doc.look ?? null, mode, source ?? undefined), [source, theme?.doc.look, mode]);
  useEffect(() => applySkin(skin), [skin]);

  useEffect(() => { void load().then(loadSkills).then(follow); void checkAccount(); void checkClaude(); }, []);
  useEffect(() => onFileDrop(setHover, (paths) => void receive(paths)), []);
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (!(mac ? e.metaKey : e.ctrlKey) || e.shiftKey || e.altKey) return;
      const target = NAV[Number(e.key) - 1]?.view;
      if (target) { e.preventDefault(); go(target); }
      if (e.key === ",") { e.preventDefault(); go("settings"); }
      if (e.key === "o") { e.preventDefault(); void pickAndReceive(); }
    };
    addEventListener("keydown", keys);
    // The web view's own menu offers to reload the page, which makes no sense in an app.
    const menu = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest("input, textarea, .select-text")) e.preventDefault(); };
    addEventListener("contextmenu", menu);
    const save = () => void flushAll();
    addEventListener("blur", save);
    addEventListener("pagehide", save);
    return () => { removeEventListener("keydown", keys); removeEventListener("contextmenu", menu); removeEventListener("blur", save); removeEventListener("pagehide", save); };
  }, []);

  const Screen = { home: Home, creator: Creator, character: CharacterStudio, widgets: WidgetStudio, icons: IconStudio, editor: ThemeEditor, sounds: SoundStudio, skills: SkillsPage, eyes: SecondEyes, library: Library, settings: Settings }[view];
  const dropText = view === "character" ? "Drop to start a new character"
    : view === "creator" && theme ? `Drop to add to ${theme.name}` : view === "editor" && theme ? "Drop to add a layer" : "Drop to start a new theme";

  return (
    <div className="relative flex h-full flex-col">
      <header data-tauri-drag-region className={`z-20 flex h-12 shrink-0 items-center gap-1 pr-3 ${native && mac ? "pl-22" : "pl-4"} ${view === "home" ? "absolute inset-x-0 bg-ground/85" : "relative border-b border-line/60 bg-ground"}`}>
        <nav className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none] max-xl:text-sm">
          {NAV.map(({ view: v, label }, i) => (
            <button key={label} onClick={() => go(v)} aria-current={view === v ? "page" : undefined} title={`${mac ? "⌘" : "Ctrl+"}${i + 1}`}
              className={`h-8 shrink-0 rounded-ui px-3 whitespace-nowrap transition-colors max-xl:px-2 ${view === v ? "bg-raised text-ink" : "text-muted hover:text-ink"}`}>
              {label}
            </button>
          ))}
        </nav>
        <div data-tauri-drag-region className="flex-1 self-stretch" />
        <span role="status" className="px-2 text-muted">{saving ? "Saving" : ""}</span>
        <IconButton label="Settings" onClick={() => go("settings")} aria-current={view === "settings" ? "page" : undefined}><GearSix size={19} /></IconButton>
      </header>

      <main className="min-h-0 flex-1">
        {ready ? <Screen /> : failed && (
          <div className="grid h-full place-items-center">
            <div className="max-w-md">
              <h1 className="text-3xl">The library didn't open</h1>
              <p className="mt-3 mb-5 text-muted">{failed}</p>
              <Button look="primary" onClick={() => void load()}>Try again</Button>
            </div>
          </div>
        )}
      </main>

      {hover && (
        <div className="pointer-events-none absolute inset-0 z-40 grid place-items-center bg-ground/85">
          <p className="display text-5xl">{dropText}</p>
        </div>
      )}
      <div aria-live="polite" data-floating className="pointer-events-none absolute inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 *:pointer-events-auto">
        {importing && (
          <div className="rise rounded-ui border border-line bg-panel px-4 py-3">
            <Busy label={importing.total > 1 ? `Adding ${importing.done + 1} of ${importing.total}: ${importing.name}` : `Adding ${importing.name}`} />
          </div>
        )}
        {toasts.map((t) => (
          <div key={t.id} role={t.bad ? "alert" : undefined} className="rise flex max-w-md items-center gap-3 rounded-ui border border-line bg-panel py-2 pr-2 pl-4">
            <span className={`select-text ${t.bad ? "text-danger" : ""}`}>{t.text}</span>
            {t.action && <Button onClick={t.action.run}>{t.action.label}</Button>}
            <IconButton label="Dismiss" onClick={() => dismiss(t.id)}><X size={16} /></IconButton>
          </div>
        ))}
      </div>
    </div>
  );
}
