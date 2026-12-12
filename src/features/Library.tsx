import { Copy, DownloadSimple, Export, MagnifyingGlass, PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import { useState } from "react";
import { pickAndReceive } from "../App";
import { Button, Confirm, EditableName, IconButton } from "../design/ui";
import { fileUrl, pickThemes, type Theme } from "../lib/api";
import { activate, assetById, attempt, duplicate, editTheme, exportTheme, go, importThemes, remove, rename, useStudio } from "../store";

export function Library() {
  const { themes, assets, activeId } = useStudio();
  const [query, setQuery] = useState("");
  const [collection, setCollection] = useState<string | null>(null);
  const [doomed, setDoomed] = useState<Theme | null>(null);
  const collections = [...new Set(themes.map((t) => t.doc.collection).filter(Boolean))].sort();
  const current = collection && collections.includes(collection) ? collection : null;
  const q = query.trim().toLowerCase();
  const shown = themes
    .filter((t) => (!current || t.doc.collection === current) && `${t.name} ${t.doc.prompt} ${t.doc.collection}`.toLowerCase().includes(q))
    .sort((a, b) => b.created - a.created);

  return (
    <div className="h-full overflow-y-auto px-10 py-8">
      <div className="mb-7 flex items-center gap-3">
        <h1 className="mr-auto text-5xl">Library</h1>
        <label className="relative">
          <MagnifyingGlass size={17} className="absolute top-2.5 left-3 text-muted" />
          <input type="search" aria-label="Search themes" placeholder="Search themes" value={query} onChange={(e) => setQuery(e.target.value)} className="h-9 w-64 rounded-ui border border-line bg-panel pr-3 pl-9 placeholder:text-muted" />
        </label>
        <Button icon={<DownloadSimple size={18} />} onClick={() => void attempt(async () => importThemes(await pickThemes()))}>Import theme</Button>
        <Button look="primary" icon={<Plus size={18} weight="bold" />} onClick={() => { go("home"); void pickAndReceive(); }}>New theme</Button>
      </div>
      {collections.length > 0 && (
        <div className="mb-6 flex flex-wrap gap-1.5" role="group" aria-label="Collections">
          {[null, ...collections].map((c) => (
            <button key={c ?? ""} aria-pressed={c === current} onClick={() => setCollection(c)} className={`h-8 rounded-ui px-3 ${c === current ? "bg-raised" : "text-muted hover:text-ink"}`}>{c ?? "All themes"}</button>
          ))}
        </div>
      )}
      {!shown.length && <p className="text-lg text-muted">{themes.length ? "No themes match that search." : "Themes you make are kept here. Drop a picture to make the first one."}</p>}
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(270px,1fr))] gap-x-5 gap-y-8">
        {shown.map((t) => {
          const a = assetById({ assets }, t.doc.wallpaperId);
          return (
            <li key={t.id}>
              <button aria-label={`Preview ${t.name}`} aria-pressed={t.id === activeId} title="Preview in the studio" onClick={() => activate(t.id)} onDoubleClick={() => go("home")}
                className={`block aspect-video w-full overflow-hidden rounded-ui bg-raised ${t.id === activeId ? "outline-2 outline-offset-2 outline-accent" : ""}`}>
                {a?.thumb && <img src={fileUrl(a.thumb)} alt="" loading="lazy" className="size-full object-cover" />}
              </button>
              <div className="mt-2 flex items-center">
                <EditableName value={t.name} onChange={(n) => rename("themes", t.id, n)} className="-ml-1 px-1 py-0.5 text-xl" />
                <IconButton label={`Edit ${t.name}`} onClick={() => { activate(t.id); go("creator"); }}><PencilSimple size={17} /></IconButton>
                <IconButton label={`Duplicate ${t.name}`} onClick={() => void duplicate("themes", t.id)}><Copy size={17} /></IconButton>
                <IconButton label={`Save ${t.name} as a file`} onClick={() => void exportTheme(t)}><Export size={17} /></IconButton>
                <IconButton label={`Delete ${t.name}`} onClick={() => setDoomed(t)}><Trash size={17} /></IconButton>
              </div>
              <input key={t.doc.collection} aria-label={`Collection for ${t.name}`} placeholder="Add to a collection" defaultValue={t.doc.collection} list="collections" maxLength={40}
                onBlur={(e) => e.target.value.trim() !== t.doc.collection && editTheme(t.id, { collection: e.target.value.trim() })}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                className="-ml-1 w-full rounded-ui bg-transparent px-1 text-muted placeholder:text-muted hover:bg-raised/60 focus:bg-raised" />
            </li>
          );
        })}
      </ul>
      <datalist id="collections">{collections.map((c) => <option key={c} value={c} />)}</datalist>
      {doomed && <Confirm title="Delete this theme?" body={`${doomed.name} and its settings will be gone. Its uploads stay in the studio.`} action="Delete theme" onConfirm={() => void remove("themes", doomed.id)} onClose={() => setDoomed(null)} />}
    </div>
  );
}
