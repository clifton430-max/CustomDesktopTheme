/** Everything known about past generations, and ways to make them again. */
import { ArrowsClockwise, BookmarkSimple, Shuffle, Trash } from "@phosphor-icons/react";
import { useState } from "react";
import { makeAgain, useAi } from "../../ai";
import { Button, Confirm, field, Modal } from "../../design/ui";
import { api, pickSave, reveal, type ThemeDoc } from "../../lib/api";
import type { SaveKind, Snapshot } from "../../skills/model";
import { keepRecord, removeEntry, saveAsSkill, showSkills, useSkills } from "../../skills/store";
import { activate, activeTheme, attempt, go, say, useStudio } from "../../store";
import { Pic } from "./SkillEditor";

const when = (t: number) => new Date(t).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const picturesOf = (s: Snapshot) => [s.doc.outputs.wallpaper, s.doc.outputs.character, s.doc.outputs.layer, ...s.doc.outputs.icons.slice(0, 3).map((i) => i.assetId)].filter((x): x is string => !!x);

export function Records() {
  const snapshots = useSkills((s) => s.snapshots);
  const [openId, setOpen] = useState<string | null>(null), open = snapshots.find((s) => s.id === openId);
  const saved = snapshots.filter((s) => s.doc.saved), recent = snapshots.filter((s) => !s.doc.saved);
  const grid = (list: Snapshot[]) => (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-5">
      {list.map((s) => (
        <button key={s.id} onClick={() => setOpen(s.id)} className="group text-left">
          <span className="flex h-32 gap-1 overflow-hidden rounded-ui transition-opacity group-hover:opacity-90">{picturesOf(s).slice(0, 2).map((id) => <Pic key={id} id={id} className="h-32 flex-1" />)}</span>
          <span className="mt-2 block truncate">{s.name}</span><span className="block text-sm text-muted">{when(s.created)}</span>
        </button>
      ))}
    </div>
  );
  return (
    <div className="h-full overflow-y-auto px-8 py-7">
      <h1 className="text-4xl">Records</h1>
      <p className="mt-2 mb-7 max-w-2xl text-muted">How each result was made: the exact prompts, pictures, settings and skills. Save the ones you may want to make again; the rest are kept until 40 newer ones exist.</p>
      {saved.length > 0 && <><h2 className="mb-3 text-2xl">Saved</h2>{grid(saved)}</>}
      {recent.length > 0 && <><h2 className={`mb-3 text-2xl ${saved.length ? "mt-10" : ""}`}>Recent</h2>{grid(recent)}</>}
      {!snapshots.length && <p className="text-lg text-muted">Nothing has been generated yet. The next thing ChatGPT makes for you shows up here.</p>}
      {open && <Detail key={open.id} s={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function Detail({ s, onClose }: { s: Snapshot; onClose: () => void }) {
  const themes = useStudio((x) => x.themes), active = useStudio(activeTheme), assets = useStudio((x) => x.assets), characters = useStudio((x) => x.characters);
  const ready = useAi((x) => x.account?.access === "ready"), job = useAi((x) => x.job);
  const [note, setNote] = useState(s.doc.note ?? ""), [doomed, setDoomed] = useState(false);
  const theme = themes.find((t) => t.id === s.doc.themeId) ?? active, { about, order, outputs } = s.doc;
  const exact = s.doc.calls.some((c) => !c.schema), missing = (order.references ?? []).some((id) => !assets.some((a) => a.id === id));
  const kind: SaveKind = outputs.wallpaper && outputs.character ? "theme" : outputs.wallpaper ? "wallpaper" : outputs.character ? "character" : outputs.layer ? "layer" : "icons";
  const facts = [
    ["Provider", about?.provider ?? "Not recorded"], ["Model", about?.model ? `${about.model}${about.effort ? `, ${about.effort} effort` : ""}` : "Not recorded"], ["Image model", about?.imageModel ?? (about ? "Not reported by the provider" : "Not recorded")],
    ["Seed", about?.seed != null ? String(about.seed) : "Not supported by the provider"], ["Software", about?.software ?? "Not recorded"], ["Studio", s.doc.app], ["Screen shape", order.shape ?? ""], ["Took", s.doc.seconds ? `${Math.round(s.doc.seconds)} seconds` : "Not recorded"],
  ].filter(([, v]) => v);
  const again = (vary: boolean) => { if (theme) { void makeAgain(s, theme.id, vary); activate(theme.id); go("creator"); } };

  async function asTheme() {
    if (!s.doc.theme) return;
    const doc: ThemeDoc = { ...s.doc.theme, ...(s.doc.character && s.doc.theme.companion && !characters.some((c) => c.id === s.doc.theme!.companion!.characterId) && { companion: null }) };
    const t = await attempt(() => api.save("themes", null, `${s.name} copy`.slice(0, 60), doc));
    if (t) { useStudio.setState((x) => ({ themes: [t, ...x.themes] })); activate(t.id); go("home"); say(`Opened as ${t.name}`); }
  }
  async function file() {
    const path = await pickSave("Save the record", s.name.replace(/[\\/:*?"<>|]/g, " "), "json", "Record");
    if (path && (await attempt(async () => { await api.writeText(path, JSON.stringify({ name: s.name, created: s.created, ...s.doc }, null, 2)); return true; }))) say("Record saved as a file", { action: { label: "Show file", run: () => void reveal(path) } });
  }
  return (
    <Modal title={s.name} width={820} onClose={onClose} footer={<>
      <Button look="quiet" icon={<Trash size={16} />} onClick={() => setDoomed(true)}>Delete</Button><Button look="quiet" className="mr-auto" onClick={() => void file()}>Save as a file</Button>
      <Button icon={<Shuffle size={17} />} disabled={!ready || !!job || !theme || missing} onClick={() => again(true)}>Make similar</Button>
      <Button look="primary" icon={<ArrowsClockwise size={17} />} disabled={!ready || !!job || !theme || missing} onClick={() => again(false)}>Make again</Button></>}>
      <div className="flex gap-3">{picturesOf(s).map((id) => <Pic key={id} id={id} className="h-44 min-w-0 flex-1" />)}</div>
      <p className="text-sm text-muted">{missing ? "A picture this was made from is gone, so it can't be made again." : exact ? "Make again sends the same prompts word for word. The image model draws differently every time, so expect a close relative, not a copy." : "The exact prompts weren't recorded, so Make again starts over from the same brief and pictures."}</p>
      <div className="flex flex-wrap gap-2">
        {!s.doc.saved && <Button onClick={() => void keepRecord(s.id).then((r) => r && say("Record saved"))}>Save this record</Button>}
        <Button icon={<BookmarkSimple size={17} />} onClick={() => void saveAsSkill({ kind, theme: theme ?? null, assetId: outputs.wallpaper ?? outputs.layer, character: characters.find((c) => c.doc.assetId === outputs.character) }, [], "")}>Save as skill</Button>
        {s.doc.theme && <Button onClick={() => void asTheme()}>Open its setup as a new theme</Button>}
      </div>
      <textarea aria-label="Note" rows={2} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} onBlur={() => note !== (s.doc.note ?? "") && void keepRecord(s.id, note)} placeholder="Add a note" className={`${field} resize-y py-2`} />
      {order.brief && <p><span className="text-muted">Brief:</span> {order.brief}</p>}
      <div className="grid grid-cols-2 gap-x-8">{facts.map(([k, v]) => <div key={k} className="flex justify-between gap-4 border-t border-line/60 py-1.5"><span className="text-muted">{k}</span><span className="truncate text-right" title={v}>{v}</span></div>)}</div>
      <section><h3 className="mb-1 text-lg">Skills and memories used</h3>{s.doc.applied.length ? <ul>{s.doc.applied.map((a) => <li key={a.kind + a.id}>{a.kind === "skill" ? <button className="text-left hover:text-accent" onClick={() => { onClose(); showSkills({ skillId: a.id }); }}>{a.name}, version {a.version}</button> : <span>{a.name}</span>}</li>)}</ul> : <p className="text-muted">None.</p>}</section>
      {(order.references?.length ?? 0) > 0 && <section><h3 className="mb-2 text-lg">Made from</h3><div className="grid grid-cols-5 gap-2">{order.references!.map((id) => <Pic key={id} id={id} className="h-20" />)}</div></section>}
      {s.doc.calls.map((c, i) => <details key={i} className="border-t border-line/60 pt-2"><summary className="cursor-pointer">{c.schema ? `Question: ${c.step}` : `Picture: ${c.step}`}</summary><pre className="mt-2 max-h-64 overflow-auto rounded-ui bg-ground p-3 font-sans text-sm whitespace-pre-wrap select-text">{c.prompt}{c.answer ? `\n\nAnswer:\n${JSON.stringify(c.answer, null, 2)}` : ""}{c.revised ? `\n\nReworded by the image model:\n${c.revised}` : ""}</pre></details>)}
      {doomed && <Confirm title="Delete this record?" body="Its pictures and themes stay. Only the notes about how it was made go." action="Delete record" onConfirm={() => void removeEntry("snapshots", s.id).then(onClose)} onClose={() => setDoomed(false)} />}
    </Modal>
  );
}
