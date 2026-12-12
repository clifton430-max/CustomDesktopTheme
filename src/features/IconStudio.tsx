import { ArrowCounterClockwise, FolderOpen, MagicWand, PaintBucket, Stop, X } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { drawIcons, putIcons, useAi } from "../ai";
import { Button, Group, IconButton } from "../design/ui";
import { drawIcon, SLOT_NAMES } from "../icons/draw";
import { api, fileUrl, pickFolders, SLOTS, type DressedFolder, type Slot, type Theme } from "../lib/api";
import { activeTheme, assetById, attempt, say, useStudio } from "../store";
import { useThemeSkin } from "../widgets/WidgetView";
import { STEPS } from "./Creator";
import { Plan } from "./skills/Plan";
import { ResultBar } from "./skills/ResultBar";
import { input } from "./WidgetPanels";
import { NeedsTheme } from "./WidgetStudio";

export function IconStudio() {
  const theme = useStudio(activeTheme);
  if (!theme) return <NeedsTheme title="Icons belong to a theme" body="They take their colors and style from its picture. Start a theme first, then come back here." />;
  return <Studio key={theme.id} theme={theme} />;
}

const nameOf = (path: string) => path.split("/").filter(Boolean).pop() ?? path;

function Studio({ theme }: { theme: Theme }) {
  const assets = useStudio((s) => s.assets);
  const skin = useThemeSkin(theme, assetById({ assets }, theme.doc.paletteId));
  const ready = useAi((s) => s.account?.access === "ready"), job = useAi((s) => s.job);
  const icons = theme.doc.icons ?? [];
  const wallpaper = assetById({ assets }, theme.doc.wallpaperId);
  const [slot, select] = useState<Slot>("folder");
  const [wishes, setWishes] = useState("");
  const [busy, setBusy] = useState(false);
  const [folders, setFolders] = useState<DressedFolder[]>([]);
  useEffect(() => { void attempt(api.folders).then((f) => f && setFolders(f)); }, []);

  const pictureOf = (s: Slot) => assetById({ assets }, icons.find((i) => i.slot === s)?.assetId);
  const current = pictureOf(slot);
  const here = folders.filter((f) => f.slot === slot);
  // Folders still wearing another theme's icon, or an older set's.
  const outdated = folders.filter((f) => !f.missing && icons.some((i) => i.slot === f.slot && i.assetId !== f.assetId));

  async function run(work: () => Promise<DressedFolder[]>, done?: string) {
    setBusy(true);
    const next = await attempt(work);
    // After a failure some folders may already have changed, so ask what is really there.
    setFolders(next ?? (await api.folders().catch(() => folders)));
    setBusy(false);
    if (next && done) say(done);
  }
  async function simple() {
    setBusy(true);
    await attempt(async () => {
      const made = [];
      for (const s of SLOTS) made.push(await api.keepIcon(s, await drawIcon(skin, s)));
      putIcons(theme, made);
    });
    setBusy(false);
  }
  const choose = async () => {
    const paths = await pickFolders(`Choose folders for the ${SLOT_NAMES[slot]} icon`);
    if (paths.length && current) await run(() => api.dressFolders(paths.map((path) => ({ path, slot, assetId: current.id }))), paths.length === 1 ? `${nameOf(paths[0])} has its new icon` : `${paths.length} folders have their new icon`);
  };

  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="relative min-h-0 flex-1 overflow-y-auto">
          {wallpaper?.thumb && <img src={fileUrl(wallpaper.thumb)} alt="" className="absolute inset-0 size-full scale-110 object-cover opacity-35 blur-xl" />}
          <div className="relative mx-auto grid min-h-full max-w-3xl grid-cols-3 content-center gap-x-6 gap-y-8 p-10" role="radiogroup" aria-label="Icons">
            {SLOTS.map((s) => {
              const a = pictureOf(s);
              return (
                <button key={s} role="radio" aria-checked={s === slot} onClick={() => select(s)} className="group flex flex-col items-center gap-2.5">
                  <span className={`grid size-36 place-items-center rounded-ui border-2 transition-colors ${s === slot ? "border-accent bg-panel/60" : "border-transparent group-hover:bg-panel/40"}`}>
                    {a?.thumb ? <img key={a.id} src={fileUrl(a.file)} alt="" className="rise size-32" /> : <FolderOpen size={64} weight="thin" className="text-muted" />}
                  </span>
                  <span className={`rounded-ui px-2 ${s === slot ? "bg-accent text-on-accent" : ""}`}>{SLOT_NAMES[s]}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="flex h-14 shrink-0 items-center gap-2 border-t border-line/60 px-4">
          <p className="truncate text-muted">{folders.length ? `${folders.length} ${folders.length === 1 ? "folder wears" : "folders wear"} an icon from here` : "No folders changed yet. Pick an icon, then choose folders for it."}</p>
          <span className="flex-1" />
          {icons.length > 0 && <ResultBar result={{ kind: "icons", theme }} />}
          {folders.length > 0 && <Button icon={<ArrowCounterClockwise size={17} />} disabled={busy} onClick={() => void run(() => api.undressFolders(null), "Your folders look the way they did before")}>Restore all folders</Button>}
          {outdated.length > 0 && <Button look="primary" disabled={busy} onClick={() => void run(() => api.dressFolders(outdated.map((f) => ({ path: f.path, slot: f.slot, assetId: icons.find((i) => i.slot === f.slot)!.assetId }))), "Your folders match this theme")}>Update {outdated.length} {outdated.length === 1 ? "folder" : "folders"} to this set</Button>}
        </div>
      </div>

      <aside className="w-[340px] shrink-0 overflow-y-auto border-l border-line/60 bg-panel">
        <Group title={icons.length ? "Make a new set" : "Make icons"}>
          {job ? (
            <div role="status" className="space-y-3">
              <p>{STEPS[job.steps[job.current]]}</p>
              <div className="h-1 overflow-hidden rounded-full bg-line"><div className="sweep h-full w-1/3 bg-accent" /></div>
              <Button icon={<Stop size={16} weight="fill" />} onClick={() => void attempt(api.stopGeneration)}>Stop</Button>
            </div>
          ) : (
            <>
              {ready && (
                <form className="space-y-2 pb-2" onSubmit={(e) => { e.preventDefault(); void drawIcons(theme, wishes); }}>
                  <textarea aria-label="Wishes for the icons" rows={2} maxLength={600} value={wishes} onChange={(e) => setWishes(e.target.value)} placeholder="Anything special, such as little horns on each folder" className={`${input} h-auto resize-y py-2`} />
                  <Button type="submit" look="primary" className="w-full" icon={<MagicWand size={17} />} disabled={busy}>Draw with ChatGPT</Button>
                  <Plan theme={theme} targets={["icons"]} brief={wishes} />
                  <p className="text-sm text-muted">Nine illustrated folders in your wallpaper's style. Sends the wallpaper to OpenAI and takes about a minute.</p>
                </form>
              )}
              <Button className="w-full" icon={<PaintBucket size={17} />} disabled={busy} onClick={() => void simple()}>Make a simple set now</Button>
              <p className="text-sm text-muted">Clean folders in the theme's colors, made on this computer.</p>
            </>
          )}
        </Group>
        <Group title={SLOT_NAMES[slot]}>
          {current ? (
            <>
              <div className="flex items-end gap-5 pb-1" aria-hidden>
                {[64, 32, 16].map((n) => <img key={n} src={fileUrl(current.file)} alt="" style={{ width: n, height: n }} />)}
              </div>
              <Button className="w-full" icon={<FolderOpen size={17} />} disabled={busy} onClick={() => void attempt(choose)}>Use on folders</Button>
              <ul>
                {here.map((f) => (
                  <li key={f.path} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate" title={f.path}>{nameOf(f.path)}{f.missing && <span className="text-muted"> (moved or deleted)</span>}</span>
                    <IconButton label={f.missing ? `Forget ${nameOf(f.path)}` : `Give ${nameOf(f.path)} its old icon back`} disabled={busy} onClick={() => void run(() => api.undressFolders([f.path]))}>{f.missing ? <X size={16} /> : <ArrowCounterClockwise size={16} />}</IconButton>
                  </li>
                ))}
              </ul>
              <p className="text-sm text-muted">You can put every folder back at any time. Apps and system folders can't be changed.</p>
            </>
          ) : <p className="text-muted">Make a set first, then choose which folders wear it.</p>}
        </Group>
      </aside>
    </div>
  );
}
