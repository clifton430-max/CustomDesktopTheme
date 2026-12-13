import { ArrowLeft, BookmarkSimple, ClockCounterClockwise, Eye, File, Flask, MagicWand, PencilSimple, Plus, Star, X } from "@phosphor-icons/react";
import { useEffect, useState, type ReactNode } from "react";
import { useAi } from "../../ai";
import { useEyes } from "../../eyes/store";
import { Button, Chips, Choice, Confirm, EditableName, field, Group, IconButton, Modal, Toggle } from "../../design/ui";
import { api, call, fileUrl, pickFolders, pickSave, reveal, type Target } from "../../lib/api";
import { describeParts, putParts } from "../../skills/apply";
import { toClaudeSkill, toMarkdown } from "../../skills/markdown";
import { BASIS, CATEGORIES, fingerprint, type Rule, type Skill, type SkillDoc } from "../../skills/model";
import { duplicateSkill, exportSkills, planOf, removeEntry, saveCollection, saveSkill, setPlan, setSkill, reader, studyLater, useSkills, versionsOf, withoutAvoid, type Version } from "../../skills/store";
import { activeTheme, attempt, openCharacter, say, useStudio } from "../../store";
import { bringIn } from "../../character/incoming";
import { AssetPicker } from "../ThemeEditor";
import { AddReference } from "./AddReference";
import { TestSkill } from "./TestSkill";

const TARGETS: Record<string, Target> = { Wallpapers: "wallpaper", Characters: "character", Layers: "layer", Icons: "icons" };
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

export function SkillEditor({ skill, onClose }: { skill: Skill; onClose: () => void }) {
  const { usage, studying, collections, feedback } = useSkills();
  const theme = useStudio(activeTheme), characters = useStudio((s) => s.characters), character = characters.find((c) => c.id === theme?.doc.companion?.characterId) ?? null;
  const ready = useAi((s) => s.account?.access === "ready");
  useEyes((s) => s.status);
  const who = reader();
  const [draft, setDraft] = useState<SkillDoc>(skill.doc), [name, setName] = useState(skill.name), [versions, setVersions] = useState<Version[]>([]);
  const [show, setShow] = useState<"test" | "reference" | "good" | "bad" | "delete" | "leave" | "script" | null>(null), [old, setOld] = useState<Version | null>(null);
  const [better, setBetter] = useState<{ description: string; rules: string[]; avoid: string[]; changes: string[] } | null>(null), [busy, setBusy] = useState(false);
  const busyStudying = studying.includes(skill.id), builtin = skill.doc.builtin;
  // Follow changes made elsewhere, such as ChatGPT finishing its study, unless something is being edited here.
  const [base, setBase] = useState(skill);
  const said = (d: SkillDoc, n: string) => JSON.stringify([n, { ...d, enabled: 0, favorite: 0, priority: 0, version: 0 }]);
  const dirty = said(draft, name) !== said(base.doc, base.name);
  useEffect(() => { if (skill !== base && !dirty) { setDraft(skill.doc); setName(skill.name); } setBase(skill); }, [skill]);
  useEffect(() => { void attempt(() => versionsOf(skill.id)).then((v) => v && setVersions(v)); }, [skill.id, skill.doc.version]);

  const set = (c: Partial<SkillDoc>) => setDraft((d) => ({ ...d, ...c }));
  const save = async (doc = draft, note = "Edited") => {
    const r = await attempt(() => saveSkill(skill.id, name, { ...doc, enabled: skill.doc.enabled, favorite: skill.doc.favorite, priority: skill.doc.priority }, note));
    if (r) { setDraft(r.doc); setBase(r); say("Skill saved"); }
    return r;
  };
  async function improve() {
    setBusy(true);
    const r = await attempt(() => call<NonNullable<typeof better>>("improveSkill", { claude: !!who?.claude, skill: { name, description: draft.description, rules: draft.rules.map((x) => x.text), avoid: draft.avoid.map((x) => x.text) } }));
    setBusy(false);
    if (r) setBetter({ ...r, avoid: r.avoid.map(withoutAvoid) });
  }
  const takeOver = (texts: string[], before: Rule[]): Rule[] => texts.map((text) => before.find((b) => b.text === text) ?? { text, basis: "reading" });
  async function claude() {
    const [folder] = await pickFolders("Choose where to put it, such as .claude/skills in a project");
    if (!folder) return;
    const c = toClaudeSkill(name, draft), dir = await attempt(() => call<string>("exportClaudeSkill", { folder, ...c }));
    if (dir) say("Saved for Claude Code", { action: { label: "Show folder", run: () => void reveal(dir) } });
  }
  async function markdown() {
    const path = await pickSave("Save as Markdown", name.replace(/[\\/:*?"<>|]/g, " "), "md", "Markdown");
    if (path && (await attempt(async () => { await api.writeText(path, toMarkdown(name, draft)); return true; }))) say("Saved", { action: { label: "Show file", run: () => void reveal(path) } });
  }
  const tests = feedback.filter((f) => f.doc.test?.skillId === skill.id), use = usage[skill.id];
  const plan = theme && planOf(theme), locked = !!plan?.locked.includes(skill.id);

  return (
    <div className="flex h-full min-w-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line/60 px-4">
          <IconButton label="Back to all skills" onClick={() => (dirty ? setShow("leave") : onClose())}><ArrowLeft size={18} /></IconButton>
          <span className="min-w-0 flex-1 truncate text-muted">{busyStudying ? `${who?.name ?? "ChatGPT"} is studying this result` : dirty ? "Not saved yet" : `Version ${skill.doc.version}`}</span>
          {!builtin && who && <Button look="quiet" icon={<MagicWand size={17} />} disabled={busy || !(draft.rules.length + draft.avoid.length)} onClick={() => void improve()}>{busy ? "Rewriting" : "Improve wording"}</Button>}
          {!builtin && ready && skill.doc.targets.length > 0 && <Button look="quiet" icon={<Flask size={17} />} disabled={dirty} onClick={() => setShow("test")}>Test</Button>}
          {builtin ? <Button look="primary" onClick={() => void duplicateSkill(skill).then((r) => r && say("Copied. Edit your own version now"))}>Duplicate to edit</Button>
            : <Button look="primary" disabled={!dirty || !name.trim()} onClick={() => void save()}>Save</Button>}
        </div>
        <fieldset disabled={builtin} className="min-h-0 min-w-0 flex-1 overflow-y-auto px-8 py-6">
          <div className="max-w-3xl space-y-8">
            <div>
              <EditableName value={name} onChange={setName} className="-mx-2 px-2 py-1 text-4xl" />
              <textarea aria-label="Description" rows={2} value={draft.description} maxLength={400} onChange={(e) => set({ description: e.target.value })} placeholder="When is this useful?" className={`${field} mt-2 resize-y py-2`} />
            </div>
            <Rules title="Do" rules={draft.rules} onChange={(rules) => set({ rules })} placeholder="Add something to do" />
            <Rules title="Avoid" rules={draft.avoid} onChange={(avoid) => set({ avoid })} placeholder="Add something to avoid" note="ChatGPT has no separate field for negative prompts, so these are sent as things to avoid." />
            {draft.leftOut.length > 0 && <section><h2 className="text-xl">Left out on purpose</h2><p className="mt-1 text-muted">These belong to the original subject, so other characters don't inherit them: {draft.leftOut.join(", ")}.</p></section>}
            <section>
              <Head title="Reference pictures"><Button className={EDITS} icon={<Plus size={16} />} onClick={() => setShow("reference")}>Add</Button></Head>
              {!draft.references.length && <p className="text-muted">Add a picture, part of one, or an animation, and say what to reuse. Up to two are sent with each generation.</p>}
              <div className="grid grid-cols-3 gap-3">
                {draft.references.map((r, i) => (
                  <figure key={i} className="group relative">
                    <Pic id={r.assetId} className="h-28" />
                    <figcaption className="mt-1.5 text-sm"><span className="text-muted">{r.likeness ? "Keep its" : "Learn its"}</span> {r.qualities}</figcaption>
                    <Drop label="Remove reference" onClick={() => set({ references: draft.references.filter((_, n) => n !== i) })} />
                  </figure>
                ))}
              </div>
            </section>
            {(["good", "bad"] as const).map((k) => (
              <section key={k}>
                <Head title={k === "good" ? "Good examples" : "Bad examples"}><Button className={EDITS} icon={<Plus size={16} />} onClick={() => setShow(k)}>Add</Button></Head>
                <div className="grid grid-cols-4 gap-3">{draft[k].map((id) => <div key={id} className="group relative"><Pic id={id} className="h-24" /><Drop label="Remove example" onClick={() => set({ [k]: draft[k].filter((x) => x !== id) })} /></div>)}</div>
                {!draft[k].length && <p className="text-muted">{k === "good" ? "Results that show this skill at its best." : "Results that show what goes wrong."} Examples are for you; they aren't sent.</p>}
              </section>
            ))}
            {draft.made && <Made made={draft.made} />}
            {!draft.made?.about && !builtin && who && skill.doc.good.length > 0 && !draft.rules.some((r) => r.basis === "reading") && <Button icon={<Eye size={17} />} disabled={busyStudying || dirty} onClick={() => void studyLater(skill)}>Let {who.name} study the examples</Button>}
          </div>
        </fieldset>
      </div>

      <aside className="w-[308px] shrink-0 overflow-y-auto border-l border-line/60 bg-panel">
        <Group title="Use" aside={<IconButton label={skill.doc.favorite ? "Remove from favorites" : "Add to favorites"} aria-pressed={skill.doc.favorite} onClick={() => void setSkill(skill, { favorite: !skill.doc.favorite })}><Star size={18} weight={skill.doc.favorite ? "fill" : "regular"} className={skill.doc.favorite ? "text-accent" : ""} /></IconButton>}>
          {builtin ? <p className="text-sm text-muted">Part of every generation already.</p> : <Toggle label="Switched on" checked={skill.doc.enabled} onChange={(enabled) => void setSkill(skill, { enabled })} />}
          {!builtin && <>
            <div><p className="mb-1.5">Importance</p><Choice label="Importance" value={String(skill.doc.priority)} onChange={(v) => void setSkill(skill, { priority: Number(v) })} options={["1", "2", "3", "4", "5"].map((v) => ({ value: v, label: v }))} /></div>
            {theme && <Toggle label={`Always use in ${theme.name}`} checked={locked} onChange={(on) => setPlan(theme, { locked: on ? [...plan!.locked, skill.id] : plan!.locked.filter((x) => x !== skill.id), off: plan!.off.filter((x) => x !== skill.id) })} />}
            <p className="text-sm text-muted">{use ? `Used ${use.uses} ${use.uses === 1 ? "time" : "times"}, last on ${day(use.last)}.` : "Not used yet."} Made {day(skill.created)}, changed {day(skill.updated)}.{tests.length ? ` Tested ${tests.length} ${tests.length === 1 ? "time" : "times"}.` : ""}</p>
          </>}
        </Group>
        <fieldset disabled={builtin}>
          <Group title="Fits">
            <label className="block">Category<input list="skill-categories" value={draft.category} maxLength={40} onChange={(e) => set({ category: e.target.value })} className={`${field} mt-1 h-9`} /></label>
            <datalist id="skill-categories">{CATEGORIES.map((c) => <option key={c} value={c} />)}</datalist>
            <div><p className="mb-1.5">Advises</p><Chips label="Advises" options={Object.keys(TARGETS)} value={Object.keys(TARGETS).filter((k) => draft.targets.includes(TARGETS[k]))} onChange={(v) => set({ targets: v.map((k) => TARGETS[k]) })} /></div>
            <Choice label="When it applies" value={draft.scope} onChange={(scope) => set({ scope })} options={[{ value: "technique", label: "Any subject" }, { value: "style", label: "Matching looks" }]} />
            <label className="block">Words it matches<input value={draft.tags.join(", ")} maxLength={300} onChange={(e) => set({ tags: e.target.value.split(",").map((t) => t.trimStart()) })} onBlur={() => set({ tags: draft.tags.map((t) => t.trim()).filter(Boolean) })} placeholder="gothic, pink, cozy" className={`${field} mt-1 h-9`} /></label>
          </Group>
          {describeParts(draft.parts).length > 0 && (
            <Group title="Saved settings">
              {draft.parts.palette && <div className="flex h-6 overflow-hidden rounded-ui">{draft.parts.palette.map((c) => <span key={c} title={c} className="flex-1" style={{ background: c }} />)}</div>}
              <p>{describeParts(draft.parts).join(", ").replace(/^./, (c) => c.toUpperCase())}.</p>
              {draft.parts.recipe && <p className="text-sm text-muted">New characters take these on when this skill is used.</p>}
              <Button className="w-full" disabled={!theme} onClick={() => putParts(draft.parts, theme, draft.parts.recipe ? character : null)}>Use in {theme?.name ?? "a theme"}</Button>
            </Group>
          )}
          <Group title="Aseprite script" aside={<Button look="quiet" onClick={() => setShow("script")}>{draft.script ? "Open" : "Add"}</Button>}>
            <p className="text-sm text-muted">{!draft.script ? "A Lua script this skill can run on a character." : draft.script.approved ? "Approved. It runs only when you press Run." : "Not approved, so it can't run."}</p>
          </Group>
        </fieldset>
        {collections.length > 0 && !builtin && (
          <Group title="Collections">
            {collections.map((c) => <Toggle key={c.id} label={c.name} checked={c.doc.skills.includes(skill.id)} onChange={(on) => void saveCollection({ ...c, doc: { ...c.doc, skills: on ? [...c.doc.skills, skill.id] : c.doc.skills.filter((x) => x !== skill.id) } })} />)}
          </Group>
        )}
        <Group title="History">
          <ol className="space-y-1">{versions.map((v) => (
            <li key={v.version}><button onClick={() => setOld(v)} className="flex w-full items-center gap-2 rounded-ui px-2 py-1.5 text-left hover:bg-raised"><ClockCounterClockwise size={15} className="shrink-0 text-muted" /><span className="min-w-0 flex-1"><span className="block truncate">{v.version}. {v.note}</span><span className="block text-sm text-muted">{day(v.created)}</span></span></button></li>
          ))}</ol>
        </Group>
        <Group title="Share and manage">
          <Button className="w-full" icon={<BookmarkSimple size={17} />} disabled={dirty} onClick={() => void exportSkills([skill])}>Save as a skill file</Button>
          <Button className="w-full" icon={<File size={17} />} onClick={() => void markdown()}>Save as Markdown</Button>
          <Button className="w-full" onClick={() => void attempt(claude)}>Save for Claude Code</Button>
          <p className="text-sm text-muted">The Claude Code version is a SKILL.md folder for that program. It doesn't change how this studio works.</p>
          <div className="flex gap-2"><Button className="flex-1" onClick={() => void duplicateSkill(skill)}>Duplicate</Button><Button className="flex-1" onClick={() => setShow("delete")}>Delete</Button></div>
        </Group>
      </aside>

      {show === "reference" && <AddReference onAdd={(r) => set({ references: [...draft.references, r] })} onClose={() => setShow(null)} />}
      {(show === "good" || show === "bad") && <AssetPicker onPick={(a) => { set({ [show]: [...new Set([...draft[show], a.id])] }); setShow(null); }} onClose={() => setShow(null)} />}
      {show === "test" && <TestSkill skill={skill} versions={versions} onClose={() => setShow(null)} />}
      {show === "script" && <Script draft={draft} onChange={(script) => set({ script })} onClose={() => setShow(null)} run={async (source, approved) => {
        if (!character) { say("Give the theme a character first", { bad: true }); return; }
        const out = await attempt(() => api.runScript(character.doc.assetId, character.doc.recipe, source, approved));
        if (out && (await attempt(async () => { await bringIn(character, null, out); return true; }))) openCharacter(character.id);
      }} />}
      {show === "delete" && <Confirm title="Delete this skill?" body={`${skill.name} and its history will be gone. Pictures and themes made with it stay.`} action="Delete skill" onConfirm={() => void removeEntry("skills", skill.id).then(onClose)} onClose={() => setShow(null)} />}
      {show === "leave" && <Confirm title="Leave without saving?" body="Your changes to this skill will be lost." action="Leave" onConfirm={onClose} onClose={() => setShow(null)} />}
      {old && <Compare title={`Version ${old.version}`} note={`${old.note}, ${day(old.created)}`} before={old.doc} after={skill.doc} names={[`Version ${old.version}`, "Now"]} onClose={() => setOld(null)}
        action={old.version !== skill.doc.version && !builtin ? <Button look="primary" onClick={() => void saveSkill(skill.id, old.name, old.doc, `Brought back version ${old.version}`).then(() => { setOld(null); say(`Version ${old.version} is back`); })}>Bring this version back</Button> : null} />}
      {better && <Compare title="Suggested wording" note={better.changes.join(" ")} before={draft} names={["Now", "Suggested"]} onClose={() => setBetter(null)}
        after={{ ...draft, description: better.description, rules: takeOver(better.rules, draft.rules), avoid: takeOver(better.avoid, draft.avoid) }}
        action={<Button look="primary" onClick={() => { const next = { ...draft, description: better.description, rules: takeOver(better.rules, draft.rules), avoid: takeOver(better.avoid, draft.avoid) }; setBetter(null); void save(next, `Wording improved by ${who?.name ?? "ChatGPT"}`); }}>Use the suggestion</Button>} />}
    </div>
  );
}

const Head = ({ title, children }: { title: string; children: ReactNode }) => <div className="mb-3 flex h-9 items-center justify-between"><h2 className="text-xl">{title}</h2>{children}</div>;
/** A built-in skill can only be read, so controls that change it are left out. */
const EDITS = "in-[fieldset:disabled]:hidden";
const Drop = ({ label, onClick }: { label: string; onClick: () => void }) => <IconButton label={label} onClick={onClick} className={`absolute top-1 right-1 size-7 bg-panel opacity-0 group-hover:opacity-100 focus-visible:opacity-100 ${EDITS}`}><X size={14} /></IconButton>;

export function Pic({ id, className = "" }: { id: string; className?: string }) {
  const a = useStudio((s) => s.assets.find((x) => x.id === id));
  return <span className={`checker block w-full overflow-hidden rounded-ui ${className}`}>{a?.thumb ? <img src={fileUrl(a.thumb)} alt={a.name} loading="lazy" className="size-full object-contain" /> : <span className="grid size-full place-items-center text-sm text-muted">Missing</span>}</span>;
}

const SIGNS = { fact: File, reading: Eye, you: PencilSimple };

function Rules({ title, rules, onChange, placeholder, note }: { title: string; rules: Rule[]; onChange: (r: Rule[]) => void; placeholder: string; note?: string }) {
  const [draft, setDraft] = useState("");
  const add = () => { if (draft.trim()) { onChange([...rules, { text: draft.trim(), basis: "you" }]); setDraft(""); } };
  return (
    <section>
      <h2 className="mb-2 text-xl">{title}</h2>
      <ul>
        {rules.map((r, i) => {
          const Sign = SIGNS[r.basis];
          return (
            <li key={i} className="group flex items-start gap-2.5 border-t border-line/60 py-1.5">
              <span title={BASIS[r.basis]} aria-label={BASIS[r.basis]} role="img" className="mt-1.5 text-muted"><Sign size={16} /></span>
              <textarea aria-label={`${title} ${i + 1}`} rows={1} value={r.text} maxLength={300} onChange={(e) => onChange(rules.map((x, n) => (n === i ? { text: e.target.value.replace(/\n/g, " "), basis: "you" } : x)))}
                className="min-w-0 flex-1 resize-none rounded-ui bg-transparent px-1.5 py-1 [field-sizing:content] hover:bg-raised/60 focus:bg-raised" />
              <IconButton label="Remove" className={`size-7 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 ${EDITS}`} onClick={() => onChange(rules.filter((_, n) => n !== i))}><X size={14} /></IconButton>
            </li>
          );
        })}
      </ul>
      <form className={`mt-1 flex gap-2 ${EDITS}`} onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input aria-label={placeholder} value={draft} maxLength={300} onChange={(e) => setDraft(e.target.value)} placeholder={placeholder} className={`${field} h-9`} /><Button type="submit" disabled={!draft.trim()}>Add</Button>
      </form>
      {note && <p className="mt-2 text-sm text-muted">{note}</p>}
    </section>
  );
}

function Made({ made }: { made: NonNullable<SkillDoc["made"]> }) {
  const [open, setOpen] = useState(false);
  return (
    <section>
      <h2 className="text-xl">How the original was made</h2>
      <p className="text-sm text-muted">Recorded by the app. Nothing here is guessed.</p>
      <ul className="mt-2 list-disc space-y-0.5 pl-5">{made.settings.map((s) => <li key={s}>{s}</li>)}</ul>
      {made.brief && <p className="mt-3"><span className="text-muted">Your brief:</span> {made.brief}</p>}
      {made.prompts.length > 0 && <Button look="quiet" className="mt-2 -ml-3" onClick={() => setOpen(!open)}>{open ? "Hide the prompts" : "Show the prompts"}</Button>}
      {open && made.prompts.map((p, i) => <pre key={i} className="mt-2 max-h-72 overflow-auto rounded-ui bg-ground p-3 font-sans text-sm whitespace-pre-wrap select-text">{p.prompt}</pre>)}
    </section>
  );
}

/** Two states of a skill with what was added and removed. */
function Compare({ title, note, before, after, names, action, onClose }: { title: string; note: string; before: SkillDoc; after: SkillDoc; names: [string, string]; action: ReactNode; onClose: () => void }) {
  const column = (d: SkillDoc, other: SkillDoc, name: string) => (
    <div className="min-w-0 flex-1">
      <h3 className="mb-2 text-lg">{name}</h3>
      <p className="mb-3 text-sm text-muted">{d.description}</p>
      {(["rules", "avoid"] as const).map((k) => d[k].length > 0 && (
        <div key={k} className="mb-3"><p className="text-sm text-muted">{k === "rules" ? "Do" : "Avoid"}</p>
          <ul className="space-y-1">{d[k].map((r) => <li key={r.text} className={other[k].some((o) => o.text === r.text) ? "text-muted" : "border-l-2 border-accent pl-2"}>{r.text}</li>)}</ul></div>
      ))}
    </div>
  );
  return <Modal title={title} width={860} onClose={onClose} footer={<><p className="mr-auto text-sm text-muted">Marked lines differ.</p><Button onClick={onClose}>Close</Button>{action}</>}><p>{note}</p><div className="flex gap-8">{column(before, after, names[0])}{column(after, before, names[1])}</div></Modal>;
}

function Script({ draft, onChange, onClose, run }: { draft: SkillDoc; onChange: (s: SkillDoc["script"]) => void; onClose: () => void; run: (source: string, approved: string) => Promise<void> }) {
  const [source, setSource] = useState(draft.script?.source ?? ""), [seen, setSeen] = useState(false), [print, setPrint] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => { void fingerprint(source).then(setPrint); }, [source]);
  const approved = !!source.trim() && draft.script?.approved === print;
  return (
    <Modal title="Aseprite script" width={760} onClose={onClose} footer={<>
      {draft.script && <Button look="quiet" className="mr-auto" onClick={() => { onChange(null); onClose(); }}>Remove</Button>}
      <Button onClick={onClose}>Close</Button>
      {approved ? <Button look="primary" disabled={busy} onClick={() => { setBusy(true); void run(source, print).finally(() => { setBusy(false); onClose(); }); }}>{busy ? "Running" : "Run on this theme's character"}</Button>
        : <Button look="primary" disabled={!source.trim() || !seen} onClick={() => onChange({ source, approved: print })}>Approve this script</Button>}</>}>
      <p>A script can do anything on this computer that you can, including reading and deleting files. Approve only what you understand or trust.</p>
      <textarea aria-label="Lua script" rows={14} spellCheck={false} value={source} onChange={(e) => { setSource(e.target.value); setSeen(false); onChange(e.target.value.trim() ? { source: e.target.value, approved: null } : null); }}
        placeholder={"-- The character is open as app.sprite\nfor _, frame in ipairs(app.sprite.frames) do\n  frame.duration = 0.12\nend"} className={`${field} py-2 font-mono text-sm`} />
      {!approved && source.trim() && <label className="flex items-center gap-2"><input type="checkbox" className="accent-accent" checked={seen} onChange={(e) => setSeen(e.target.checked)} />I've read this script and want it to run</label>}
      {approved && <p className="text-sm text-muted">Approved. Changing a single letter takes the approval away. It runs on a copy and the result comes back as edited frames. Save the skill to keep the approval.</p>}
    </Modal>
  );
}
