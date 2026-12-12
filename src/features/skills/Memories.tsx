import { Check, Trash, X } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { Button, Choice, field, IconButton, Toggle } from "../../design/ui";
import type { Target } from "../../lib/api";
import type { Learning, Memory, MemoryDoc } from "../../skills/model";
import { newMemory, removeEntry, saveMemory, setLearning, useSkills } from "../../skills/store";
import { activeTheme, useStudio } from "../../store";

const MODES: Record<Learning, string> = {
  manual: "Nothing is remembered unless you write it here or choose Remember this style.",
  assisted: "When you like or dislike something, preferences are suggested. You approve each one.",
  automatic: "Your own reasons for liking or disliking something are remembered right away.",
};
const FOR: Record<string, MemoryDoc["targets"]> = { Everything: [], Characters: ["character"], Wallpapers: ["wallpaper"], Layers: ["layer"], Icons: ["icons"], "Only a note": ["interface"] };
const SOURCE: Record<MemoryDoc["source"], string> = { you: "You wrote this", feedback: "From your feedback", reading: "ChatGPT's reading of your feedback" };

export function Memories() {
  const { memories, learning } = useSkills();
  const [text, setText] = useState(""), [kind, setKind] = useState<MemoryDoc["kind"]>("prefer");
  const waiting = memories.filter((m) => m.doc.status === "suggested"), kept = memories.filter((m) => m.doc.status === "kept");
  const add = () => { if (text.trim()) void saveMemory(newMemory(text.trim(), kind)).then((r) => r && setText("")); };
  return (
    <div className="h-full overflow-y-auto px-8 py-7">
      <div className="max-w-3xl space-y-9">
        <section>
          <h1 className="text-4xl">Memory</h1>
          <p className="mt-2 mb-4 text-muted">General likes and dislikes, used in every generation they fit. They stay on this computer until a generation sends them to ChatGPT.</p>
          <div className="max-w-md"><Choice<Learning> label="How the studio learns" value={learning} onChange={setLearning} options={[{ value: "manual", label: "Manual" }, { value: "assisted", label: "Assisted" }, { value: "automatic", label: "Automatic" }]} /></div>
          <p className="mt-2 text-sm text-muted">{MODES[learning]}</p>
        </section>
        {waiting.length > 0 && (
          <section>
            <h2 className="mb-2 text-2xl">To review</h2>
            {waiting.map((m) => (
              <div key={m.id} className="flex items-center gap-3 border-t border-line/60 py-2.5">
                <span className="min-w-0 flex-1"><span className="text-muted">{m.doc.kind === "avoid" ? "Avoid: " : "Prefer: "}</span>{m.name}<span className="block text-sm text-muted">{SOURCE[m.doc.source]}</span></span>
                <Button icon={<X size={15} />} onClick={() => void removeEntry("memories", m.id)}>No</Button>
                <Button look="primary" icon={<Check size={15} weight="bold" />} onClick={() => void saveMemory({ ...m, doc: { ...m.doc, status: "kept" } })}>Remember</Button>
              </div>
            ))}
          </section>
        )}
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <div className="w-44 shrink-0"><Choice label="Kind" value={kind} onChange={setKind} options={[{ value: "prefer", label: "Prefer" }, { value: "avoid", label: "Avoid" }]} /></div>
          <input aria-label="New memory" value={text} maxLength={240} onChange={(e) => setText(e.target.value)} placeholder={kind === "prefer" ? "Subtle pink and purple lighting" : "Blurry sprite edges"} className={`${field} h-9`} />
          <Button type="submit" disabled={!text.trim()}>Remember</Button>
        </form>
        {(["prefer", "avoid"] as const).map((k) => {
          const list = kept.filter((m) => m.doc.kind === k);
          return (
            <section key={k}>
              <h2 className="mb-1 text-2xl">{k === "prefer" ? "What you prefer" : "What to avoid"}</h2>
              {list.map((m) => <Row key={m.id} memory={m} />)}
              {!list.length && <p className="text-muted">{k === "prefer" ? "Nothing yet. Write a preference above, or like a result and say why." : "Nothing yet. Dislike a result and say why, and it can end up here."}</p>}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function Row({ memory: m }: { memory: Memory }) {
  const theme = useStudio(activeTheme), other = useStudio((s) => s.themes.find((t) => t.id === m.doc.themeId));
  const [text, setText] = useState(m.name);
  useEffect(() => setText(m.name), [m.name]);
  const set = (c: Partial<MemoryDoc>) => void saveMemory({ ...m, doc: { ...m.doc, ...c } });
  const key = (t: readonly (Target | "interface")[]) => [...t].sort().join(), now = Object.keys(FOR).find((k) => key(FOR[k]) === key(m.doc.targets));
  return (
    <div className="group flex items-center gap-2 border-t border-line/60 py-2">
      <div className="min-w-0 flex-1">
        <input aria-label="Memory" value={text} maxLength={240} onChange={(e) => setText(e.target.value)} onBlur={() => { if (text.trim() && text !== m.name) void saveMemory({ ...m, name: text.trim() }); else setText(m.name); }} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          className={`-ml-1.5 w-full rounded-ui bg-transparent px-1.5 py-0.5 hover:bg-raised/60 focus:bg-raised ${m.doc.enabled ? "" : "text-muted line-through"}`} />
        <p className="text-sm text-muted">{SOURCE[m.doc.source]}{m.doc.targets.includes("interface") ? ". Not about pictures, so no generation uses it" : ""}</p>
      </div>
      <select aria-label="Used for" value={now ?? "mixed"} onChange={(e) => set({ targets: FOR[e.target.value] })} className="h-9 rounded-ui border border-line bg-ground px-2 text-ink">
        {!now && <option value="mixed">Several</option>}{Object.keys(FOR).map((k) => <option key={k}>{k}</option>)}
      </select>
      <select aria-label="Where it applies" value={m.doc.themeId ?? ""} onChange={(e) => set({ themeId: e.target.value || null })} className="h-9 max-w-36 rounded-ui border border-line bg-ground px-2 text-ink">
        <option value="">All themes</option>{theme && <option value={theme.id}>Only {theme.name}</option>}{m.doc.themeId && m.doc.themeId !== theme?.id && <option value={m.doc.themeId}>Only {other?.name ?? "a deleted theme"}</option>}
      </select>
      <div className="w-11"><Toggle label="" name="In use" checked={m.doc.enabled} onChange={(enabled) => set({ enabled })} /></div>
      <IconButton label="Forget" onClick={() => void removeEntry("memories", m.id)}><Trash size={16} /></IconButton>
    </div>
  );
}
