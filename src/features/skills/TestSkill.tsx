/** The same request with and without a skill, or with two versions of it, side by side. */
import { useEffect, useState } from "react";
import { compare, useAi } from "../../ai";
import { Button, Choice, field, Modal } from "../../design/ui";
import { api, fileUrl, type Guides, type Target } from "../../lib/api";
import { NO_PLAN } from "../../lib/normalize";
import { activeTheme, attempt, keepAsset, say, useStudio } from "../../store";
import type { Skill, SkillDoc } from "../../skills/model";
import { select } from "../../skills/select";
import { giveFeedback, saveSkill, type Version } from "../../skills/store";

const NAMES: Record<Target, string> = { wallpaper: "Wallpaper", character: "Character", layer: "Layer", icons: "Icons" };
const NONE = "none";

/** What this one skill adds, on its own. Other skills and memories stay out so only it can make a difference. */
export function aloneGuides(skill: Skill, doc: SkillDoc, target: Target): Guides {
  const one = { ...skill, doc: { ...doc, enabled: true, builtin: false } };
  return select({ targets: [target], brief: "", context: "", themeId: null, plan: { ...NO_PLAN, locked: [skill.id] } }, [one], [], []).guides;
}

export function TestSkill({ skill, versions, onClose }: { skill: Skill; versions: Version[]; onClose: () => void }) {
  const theme = useStudio(activeTheme), job = useAi((s) => s.job), finished = useAi((s) => s.finished);
  const [target, setTarget] = useState<Target>(skill.doc.targets[0] ?? "character"), [brief, setBrief] = useState(theme?.doc.prompt ?? "");
  const [a, setA] = useState(NONE), [b, setB] = useState(String(skill.doc.version)), [id, setId] = useState<string | null>(null), [better, setBetter] = useState<"first" | "second" | "same" | null>(null);
  const run = job?.id === id ? job : finished?.id === id ? finished : null;
  useEffect(() => { run?.compared.forEach(keepAsset); }, [run?.compared.length]);
  const docOf = (v: string) => versions.find((x) => String(x.version) === v)?.doc ?? skill.doc;
  const guidesOf = (v: string) => (v === NONE ? {} : aloneGuides(skill, docOf(v), target));
  const label = (v: string) => (v === NONE ? "Without the skill" : `Version ${v}`);
  const needsWords = target === "layer" && !brief.trim();

  async function choose(v: "first" | "second" | "same") {
    setBetter(v);
    await giveFeedback({ kind: "test", verdict: "test", reasons: [], comment: brief, assets: run?.compared.map((x) => x.id) ?? [], themeId: theme?.id ?? null, test: { skillId: skill.id, sides: [label(a), label(b)], better: v } });
  }
  const winner = better === "first" ? a : better === "second" ? b : null;
  const canReturn = winner && winner !== NONE && Number(winner) !== skill.doc.version;
  const pick = (value: string, set: (v: string) => void, name: string) => (
    <select aria-label={name} value={value} onChange={(e) => set(e.target.value)} className="h-9 w-full rounded-ui border border-line bg-ground px-2 text-ink">
      <option value={NONE}>Without the skill</option>{versions.map((v) => <option key={v.version} value={v.version}>Version {v.version}: {v.note}</option>)}
    </select>
  );
  return (
    <Modal title={`Test ${skill.name}`} width={920} onClose={onClose} footer={run?.done && run.compared.length === 2 ? (
      <>
        <p className="mr-auto text-muted">{better ? "Noted. The skill itself hasn't changed." : "Which one is better?"}</p>
        {canReturn && <Button onClick={() => void attempt(() => saveSkill(skill.id, skill.name, docOf(winner), `Brought back version ${winner} after a test`)).then((r) => r && (say(`Version ${winner} is in use again`), onClose()))}>Use version {winner}</Button>}
        <Button look={better ? "primary" : "solid"} onClick={better ? onClose : () => void choose("same")}>{better ? "Done" : "No difference"}</Button>
      </>
    ) : run && !run.done ? <><p className="mr-auto text-muted">You can close this and come back when it's finished.</p><Button onClick={() => void attempt(api.stopGeneration)}>Stop</Button></> : (
      <>
        <p className="mr-auto text-sm text-muted">Makes two results, so it uses your plan twice. Takes two to four minutes.</p>
        <Button onClick={onClose}>Cancel</Button>
        <Button look="primary" disabled={!theme || !!job || a === b || needsWords} onClick={() => theme && void compare(theme, target, brief, [guidesOf(a), guidesOf(b)]).then(setId)}>Make both</Button>
      </>
    )}>
      {!run && (
        <>
          {!theme && <p className="text-danger">Open a theme first. The test uses its pictures.</p>}
          {skill.doc.targets.length > 1 && <Choice label="What to make" value={target} onChange={setTarget} options={skill.doc.targets.map((t) => ({ value: t, label: NAMES[t] }))} />}
          <textarea aria-label="Request" rows={3} maxLength={2000} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder={target === "layer" ? "What should be drawn?" : "The same request goes to both sides"} className={`${field} resize-y py-2`} />
          <div className="grid grid-cols-2 gap-4"><div>{pick(a, setA, "Left side")}</div><div>{pick(b, setB, "Right side")}</div></div>
          {a === b && <p className="text-sm text-muted">Choose two different sides.</p>}
        </>
      )}
      {run && (
        <div className="grid grid-cols-2 gap-4">
          {([["first", a], ["second", b]] as const).map(([side, v], i) => {
            const x = run.compared[i];
            return (
              <figure key={side}>
                <div className={`checker grid h-80 place-items-center overflow-hidden rounded-ui ${better === side ? "outline-3 outline-accent" : ""}`}>
                  {x ? <img src={fileUrl(x.file)} alt={label(v)} className="rise max-h-full max-w-full object-contain" /> : !run.done && run.current === i ? <div className="w-40"><p className="mb-2 text-center">Making it</p><div className="h-1 overflow-hidden rounded-full bg-line"><div className="sweep h-full w-1/3 bg-accent" /></div></div> : <span className="text-muted">{run.done ? "Not made" : "Next"}</span>}
                </div>
                <figcaption className="mt-2 flex items-center justify-between">{label(v)}{run.done && run.compared.length === 2 && !better && <Button onClick={() => void choose(side)}>This one</Button>}</figcaption>
              </figure>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
