import { Books, Brain, CaretRight, ClockCounterClockwise, DownloadSimple, Export, FolderSimple, MagnifyingGlass, Plus, Rows, SquaresFour, Star, Trash } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type PointerEvent as Press, type ReactNode } from "react";
import { Button, Choice, Confirm, field, IconButton, Modal, Toggle } from "../../design/ui";
import { pickSkills } from "../../lib/api";
import { blankSkill, CATEGORIES, picturesOf, type Collection, type Skill } from "../../skills/model";
import { exportSkills, importSkills, removeEntry, saveCollection, saveSkill, setSkill, useSkills } from "../../skills/store";
import { attempt } from "../../store";
import { Memories } from "./Memories";
import { Records } from "./Records";
import { Pic, SkillEditor } from "./SkillEditor";

const IDEAS = ["Gothic Anime", "Cozy Desktop", "Premium Minimalist", "Retro Pixel Art", "Accurate Character Recreation", "Smooth Character Animation"];
type Filter = { by: "all" } | { by: "favorites" } | { by: "category"; id: string } | { by: "collection"; id: string };

export function SkillsPage() {
  const { ready, skills, collections, memories, usage, studying, open } = useSkills();
  const [filter, setFilter] = useState<Filter>({ by: "all" }), [query, setQuery] = useState(""), [view, setView] = useState<"cards" | "list">(() => (localStorage.getItem("skillView") === "list" ? "list" : "cards"));
  const [sort, setSort] = useState<"recent" | "used" | "name">("recent"), [naming, setNaming] = useState<Collection | "new" | null>(null), [doomed, setDoomed] = useState<Collection | null>(null), [leaving, setLeaving] = useState<Skill | null>(null);
  const [drag, setDrag] = useState<{ skill: Skill; x: number; y: number; over: string | null } | null>(null), moved = useRef(false);
  const tab = open.tab, show = (o: Partial<typeof open>) => useSkills.setState({ open: { ...open, skillId: null, ...o } });
  useEffect(() => localStorage.setItem("skillView", view), [view]);
  const editing = skills.find((s) => s.id === open.skillId);

  const used = (s: Skill) => usage[s.id]?.uses ?? 0, q = query.trim().toLowerCase();
  const inFilter = (s: Skill) => filter.by === "all" || (filter.by === "favorites" ? s.doc.favorite : filter.by === "category" ? s.doc.category === filter.id : !!collections.find((c) => c.id === filter.id)?.doc.skills.includes(s.id));
  const shown = skills.filter((s) => inFilter(s) && `${s.name} ${s.doc.description} ${s.doc.category} ${s.doc.tags.join(" ")} ${s.doc.rules.map((r) => r.text).join(" ")}`.toLowerCase().includes(q))
    .sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name) : sort === "used" ? used(b) - used(a) : b.updated - a.updated));
  const custom = [...new Set(skills.map((s) => s.doc.category))].filter((c) => !CATEGORIES.includes(c as never)).sort();
  const collection = filter.by === "collection" ? collections.find((c) => c.id === filter.id) : undefined;
  const waiting = memories.filter((m) => m.doc.status === "suggested").length;

  async function create() {
    const s = await attempt(() => saveSkill(null, "New skill", { ...blankSkill(), ...(filter.by === "category" && { category: filter.id }) }, "Created"));
    if (s) show({ skillId: s.id });
  }
  /** Skills can be dropped on a category or a collection. */
  function grab(e: Press<HTMLElement>, skill: Skill) {
    if (e.button !== 0 || (e.target as HTMLElement).closest("[data-nodrag]")) return;
    const from = { x: e.clientX, y: e.clientY };
    moved.current = false;
    const under = (m: PointerEvent) => (document.elementFromPoint(m.clientX, m.clientY)?.closest("[data-drop]") as HTMLElement | null)?.dataset.drop ?? null;
    const move = (m: PointerEvent) => { if (moved.current || Math.hypot(m.clientX - from.x, m.clientY - from.y) > 7) { moved.current = true; setDrag({ skill, x: m.clientX, y: m.clientY, over: under(m) }); } };
    const up = (m: PointerEvent) => {
      removeEventListener("pointermove", move); removeEventListener("pointerup", up);
      setDrag(null);
      const [kind, ...rest] = (moved.current ? under(m) : null)?.split(":") ?? [], id = rest.join(":");
      if (kind === "category" && !skill.doc.builtin) void setSkill(skill, { category: id });
      const c = kind === "collection" ? collections.find((x) => x.id === id) : undefined;
      if (c && !c.doc.skills.includes(skill.id)) void saveCollection({ ...c, doc: { ...c.doc, skills: [...c.doc.skills, skill.id] } });
    };
    addEventListener("pointermove", move); addEventListener("pointerup", up);
  }
  const side = (label: string, on: boolean, run: () => void, count: number | string, drop?: string, icon?: ReactNode) => (
    <button key={label} data-drop={drop} aria-current={on ? "true" : undefined} onClick={run} className={`flex h-8 w-full items-center gap-2 rounded-ui px-2.5 text-left transition-colors ${drop && drag?.over === drop ? "bg-accent text-on-accent" : on ? "bg-raised text-ink" : "text-muted hover:text-ink"}`}>
      {icon}<span className="min-w-0 flex-1 truncate">{label}</span><span className="text-sm">{count}</span>
    </button>
  );
  const pick = (f: Filter) => { setFilter(f); show({ tab: "skills" }); };
  const here = tab === "skills" && !editing;

  return (
    <div className="flex h-full select-none">
      <nav aria-label="Skills and memory" className="w-[232px] shrink-0 overflow-y-auto border-r border-line/60 bg-panel px-2.5 py-4">
        {side("Skills", tab === "skills", () => pick({ by: "all" }), skills.length, undefined, <Books size={17} />)}
        {side("Memory", tab === "memory", () => show({ tab: "memory" }), waiting ? `${waiting} new` : memories.length, undefined, <Brain size={17} />)}
        {side("Records", tab === "records", () => show({ tab: "records" }), "", undefined, <ClockCounterClockwise size={17} />)}
        <div className="mt-5 mb-1 flex items-center justify-between pl-2.5"><h2 className="text-base text-muted">Collections</h2><IconButton label="New collection" className="size-7" onClick={() => setNaming("new")}><Plus size={15} /></IconButton></div>
        {collections.map((c) => (
          <div key={c.id} className="flex items-center gap-1">
            <div className="min-w-0 flex-1">{side(c.name, here && filter.by === "collection" && filter.id === c.id, () => pick({ by: "collection", id: c.id }), c.doc.skills.length, `collection:${c.id}`, <FolderSimple size={16} weight={c.doc.active ? "fill" : "regular"} className={c.doc.active ? "text-accent" : ""} />)}</div>
          </div>
        ))}
        {!collections.length && <p className="px-2.5 text-sm text-muted">Group skills, and switch a whole group on at once.</p>}
        <h2 className="mt-5 mb-1 pl-2.5 text-base text-muted">Categories</h2>
        {side("Favorites", here && filter.by === "favorites", () => pick({ by: "favorites" }), skills.filter((s) => s.doc.favorite).length, undefined, <Star size={16} />)}
        {[...CATEGORIES, ...custom].map((c) => side(c, here && filter.by === "category" && filter.id === c, () => pick({ by: "category", id: c }), skills.filter((s) => s.doc.category === c).length || "", `category:${c}`))}
      </nav>

      {tab === "memory" ? <div className="min-w-0 flex-1"><Memories /></div> : tab === "records" ? <div className="min-w-0 flex-1"><Records /></div> : editing ? <SkillEditor key={editing.id} skill={editing} onClose={() => show({})} /> : (
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-2 px-8 pt-7 pb-4">
            <h1 className="mr-auto min-w-0 truncate text-4xl">{filter.by === "favorites" ? "Favorites" : filter.by === "category" ? filter.id : collection?.name ?? "Skills"}</h1>
            <label className="relative"><MagnifyingGlass size={17} className="absolute top-2.5 left-3 text-muted" /><input type="search" aria-label="Search skills" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} className={`${field} h-9 w-44 bg-panel pl-9`} /></label>
            <select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="h-9 rounded-ui border border-line bg-panel px-2 text-ink"><option value="recent">Newest</option><option value="used">Most used</option><option value="name">By name</option></select>
            <div className="w-20 shrink-0"><Choice label="View" value={view} onChange={setView} options={[{ value: "cards", label: <SquaresFour size={17} aria-label="Cards" /> }, { value: "list", label: <Rows size={17} aria-label="List" /> }]} /></div>
            <IconButton label="Open skill files" onClick={() => void attempt(async () => importSkills(await pickSkills()))}><DownloadSimple size={18} /></IconButton>
            <IconButton label="Save these skills as one file" disabled={!shown.length} onClick={() => void exportSkills(shown)}><Export size={18} /></IconButton>
            <Button look="primary" icon={<Plus size={17} weight="bold" />} onClick={() => void create()}>New skill</Button>
          </div>
          {collection && (
            <div className="mx-8 mb-4 flex items-center gap-4 rounded-ui bg-panel px-4 py-2.5">
              <p className="min-w-0 flex-1 text-muted">{collection.doc.active ? "Its skills are used wherever they can help." : "Switch it on to use its skills everywhere, or pick it for one theme in Theme Creator."}</p>
              <div className="w-44"><Toggle label="On everywhere" checked={collection.doc.active} onChange={(active) => void saveCollection({ ...collection, doc: { ...collection.doc, active } })} /></div>
              <Button look="quiet" onClick={() => setNaming(collection)}>Rename</Button><IconButton label="Delete collection" onClick={() => setDoomed(collection)}><Trash size={16} /></IconButton>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto px-8 pb-8">
            {ready && !shown.length && (
              <div className="max-w-lg pt-10 text-lg text-muted">
                {q ? "No skills match that search." : collection ? "Drag skills here from the list, or open a skill and tick this collection." : filter.by !== "all" ? "Nothing here yet." : "When something turns out well, press the bookmark beside it. The studio keeps what made it work and uses it again when it fits."}
              </div>
            )}
            {view === "cards" ? (
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-5">
                {shown.map((s) => (
                  <li key={s.id} onPointerDown={(e) => grab(e, s)} className={`rise flex flex-col overflow-hidden rounded-ui border border-line bg-panel transition-[border-color,opacity] hover:border-accent ${s.doc.enabled ? "" : "opacity-60"}`}>
                    <button onClick={() => !moved.current && show({ skillId: s.id })} className="flex-1 text-left">
                      {picturesOf(s.doc).length ? <span className="flex gap-px">{picturesOf(s.doc).slice(0, 2).map((id) => <Pic key={id} id={id} className="pointer-events-none h-32 flex-1 rounded-none" />)}</span> : <span className="grid h-32 place-items-center bg-raised"><Books size={38} weight="duotone" className="text-accent" /></span>}
                      <span className="block px-4 pt-3"><span className="display block truncate text-xl">{s.name}</span><span className="block text-sm text-muted">{studying.includes(s.id) ? "Being studied" : s.doc.category}</span><span className="mt-1.5 line-clamp-2 block min-h-[2.9em]">{s.doc.description || s.doc.rules[0]?.text}</span></span>
                    </button>
                    <div data-nodrag className="flex items-center gap-1 px-4 pt-1 pb-2.5"><Controls skill={s} uses={used(s)} onDelete={() => setLeaving(s)} /></div>
                  </li>
                ))}
              </ul>
            ) : (
              <ul>
                {shown.map((s) => (
                  <li key={s.id} onPointerDown={(e) => grab(e, s)} className={`flex items-center gap-3 border-t border-line/60 py-1.5 ${s.doc.enabled ? "" : "opacity-60"}`}>
                    <button onClick={() => !moved.current && show({ skillId: s.id })} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                      {picturesOf(s.doc)[0] ? <Pic id={picturesOf(s.doc)[0]} className="pointer-events-none h-9 w-14! shrink-0" /> : <span className="grid h-9 w-14 shrink-0 place-items-center rounded-ui bg-raised"><Books size={18} className="text-accent" /></span>}
                      <span className="w-60 shrink-0 truncate">{s.name}</span><span className="min-w-0 flex-1 truncate text-muted">{s.doc.description || s.doc.rules[0]?.text}</span><span className="w-36 shrink-0 truncate text-sm text-muted">{s.doc.category}</span>
                    </button>
                    <div data-nodrag className="flex w-52 items-center gap-1"><Controls skill={s} uses={used(s)} onDelete={() => setLeaving(s)} /></div><CaretRight size={14} className="text-muted" />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
      {drag && <div className="pointer-events-none fixed z-50 max-w-56 truncate rounded-ui border border-accent bg-panel px-3 py-1.5" style={{ left: drag.x + 12, top: drag.y + 10 }}>{drag.skill.name}</div>}
      {naming && <NameCollection at={naming} onClose={() => setNaming(null)} onDone={(c) => pick({ by: "collection", id: c.id })} />}
      {leaving && <Confirm title="Delete this skill?" body={leaving.doc.builtin ? `${leaving.name} only describes how the studio works, so your themes will be made the same way without it.` : `${leaving.name} and its history will be gone. Pictures and themes made with it stay.`} action="Delete skill" onConfirm={() => void removeEntry("skills", leaving.id)} onClose={() => setLeaving(null)} />}
      {doomed && <Confirm title="Delete this collection?" body={`${doomed.name} goes away. The skills in it stay.`} action="Delete collection" onConfirm={() => { pick({ by: "all" }); void removeEntry("collections", doomed.id); }} onClose={() => setDoomed(null)} />}
    </div>
  );
}

function Controls({ skill: s, uses, onDelete }: { skill: Skill; uses: number; onDelete: () => void }) {
  return (
    <>
      <span className="mr-auto text-sm text-muted">{s.doc.builtin ? "Built in" : uses ? `Used ${uses}×` : "Not used yet"}</span>
      <IconButton label={s.doc.favorite ? `Remove ${s.name} from favorites` : `Add ${s.name} to favorites`} aria-pressed={s.doc.favorite} onClick={() => void setSkill(s, { favorite: !s.doc.favorite })}><Star size={17} weight={s.doc.favorite ? "fill" : "regular"} className={s.doc.favorite ? "text-accent" : ""} /></IconButton>
      <IconButton label={`Delete ${s.name}`} onClick={onDelete}><Trash size={16} /></IconButton>
      {!s.doc.builtin && <div className="w-10"><Toggle label="" name={`Use ${s.name}`} checked={s.doc.enabled} onChange={(enabled) => void setSkill(s, { enabled })} /></div>}
    </>
  );
}

function NameCollection({ at, onClose, onDone }: { at: Collection | "new"; onClose: () => void; onDone: (c: Collection) => void }) {
  const [name, setName] = useState(at === "new" ? "" : at.name), taken = useSkills((s) => s.collections).map((c) => c.name);
  const save = (n: string) => void saveCollection(at === "new" ? { id: null, name: n, doc: { schemaVersion: 1, description: "", skills: [], active: false } } : { ...at, name: n }).then((c) => { if (c) onDone(c); onClose(); });
  return (
    <Modal title={at === "new" ? "New collection" : "Rename collection"} width={460} onClose={onClose} footer={<><Button className="ml-auto" onClick={onClose}>Cancel</Button><Button look="primary" disabled={!name.trim()} onClick={() => save(name.trim())}>Save</Button></>}>
      <input autoFocus aria-label="Collection name" value={name} maxLength={50} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && name.trim() && save(name.trim())} placeholder="Name" className={`${field} h-9`} />
      {at === "new" && <div className="flex flex-wrap gap-1.5">{IDEAS.filter((i) => !taken.includes(i)).map((i) => <button key={i} onClick={() => setName(i)} className="rounded-ui border border-line px-2.5 py-1 text-muted hover:text-ink">{i}</button>)}</div>}
    </Modal>
  );
}
