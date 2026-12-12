/** Which skills the next generation will use, and why. */
import { CaretDown, LockSimple, LockSimpleOpen, Plus, X } from "@phosphor-icons/react";
import { useState } from "react";
import { IconButton, Toggle } from "../../design/ui";
import type { Target, Theme } from "../../lib/api";
import { choose, planOf, setPlan, showSkills, useSkills } from "../../skills/store";

export function Plan({ theme, targets, brief }: { theme: Theme; targets: Target[]; brief: string }) {
  const { skills, collections, ready } = useSkills();
  const [open, setOpen] = useState(false);
  const plan = planOf(theme), now = choose(theme, targets, brief), count = now.chosen.length, extra = now.memories.length;
  const mine = skills.filter((s) => !s.doc.builtin);
  if (!ready || (!mine.length && !extra)) return null;
  const without = (list: string[], id: string) => list.filter((x) => x !== id);
  const rest = mine.filter((s) => s.doc.enabled && s.doc.targets.some((t) => targets.includes(t)) && !now.chosen.some((c) => c.skill.id === s.id));
  const summary = plan.without ? "Not using saved skills" : [count && `${count} ${count === 1 ? "skill" : "skills"}`, extra && `${extra} ${extra === 1 ? "memory" : "memories"}`].filter(Boolean).join(" and ") || "No saved skills fit this";
  return (
    <div className="rounded-ui border border-line">
      <button aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-raised">
        <span className="min-w-0 flex-1"><span className="block">{summary}</span>{!open && !plan.without && count > 0 && <span className="block truncate text-sm text-muted">{now.chosen.map((c) => c.skill.name).join(", ")}</span>}</span>
        <CaretDown size={15} className={`text-muted transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="space-y-2.5 border-t border-line/60 px-3 py-3">
          <Toggle label="Use saved skills here" checked={!plan.without} onChange={(on) => setPlan(theme, { without: !on })} />
          {!plan.without && (
            <>
              <ul className="space-y-1">
                {now.chosen.map(({ skill, why, locked, priority }) => (
                  <li key={skill.id} className="flex items-center gap-1">
                    <button onClick={() => showSkills({ skillId: skill.id })} className="min-w-0 flex-1 text-left"><span className="block truncate">{skill.name}</span><span className="block truncate text-sm text-muted">{why}</span></button>
                    <select aria-label={`Importance of ${skill.name} here`} title="Importance here" value={priority} onChange={(e) => setPlan(theme, { priority: { ...plan.priority, [skill.id]: Number(e.target.value) } })} className="h-7 rounded-ui border border-line bg-ground px-1 text-sm text-ink">
                      {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n}</option>)}
                    </select>
                    <IconButton label={locked ? `Let the studio decide about ${skill.name}` : `Always use ${skill.name} in this theme`} className={`size-7 ${locked ? "text-accent" : ""}`} onClick={() => setPlan(theme, { locked: locked ? without(plan.locked, skill.id) : [...plan.locked, skill.id] })}>{locked ? <LockSimple size={15} weight="fill" /> : <LockSimpleOpen size={15} />}</IconButton>
                    <IconButton label={`Don't use ${skill.name} in this theme`} className="size-7" onClick={() => setPlan(theme, { off: [...without(plan.off, skill.id), skill.id], locked: without(plan.locked, skill.id) })}><X size={15} /></IconButton>
                  </li>
                ))}
              </ul>
              {extra > 0 && <p className="text-sm text-muted">Also remembered: {now.memories.map((m) => (m.doc.kind === "avoid" ? `avoid ${m.name.toLowerCase()}` : m.name.toLowerCase())).join("; ")}.</p>}
              {rest.length > 0 && (
                <div>
                  <p className="mb-1 text-sm text-muted">Not used</p>
                  {rest.slice(0, 8).map((s) => (
                    <div key={s.id} className="flex items-center gap-1">
                      <span className="min-w-0 flex-1 truncate text-muted">{s.name}<span className="text-sm"> · {now.skipped.find((x) => x.skill.id === s.id)?.why ?? "Off"}</span></span>
                      <IconButton label={`Use ${s.name} in this theme`} className="size-7" onClick={() => setPlan(theme, { off: without(plan.off, s.id), locked: [...without(plan.locked, s.id), s.id] })}><Plus size={15} /></IconButton>
                    </div>
                  ))}
                </div>
              )}
              {collections.map((c) => (
                <Toggle key={c.id} label={c.doc.active ? `${c.name} (on everywhere)` : c.name} checked={c.doc.active || plan.collections.includes(c.id)}
                  onChange={(on) => { if (!c.doc.active) setPlan(theme, { collections: on ? [...plan.collections, c.id] : without(plan.collections, c.id) }); }} />
              ))}
              <p className="text-sm text-muted">Your brief always wins over saved skills.</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
