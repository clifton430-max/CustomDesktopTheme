/** Like, dislike and save, next to anything the studio made. */
import { BookmarkSimple, DotsThree, ThumbsDown, ThumbsUp } from "@phosphor-icons/react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { improveResult, makeAgain, useAi } from "../../ai";
import { Button, Chips, field, IconButton, Modal } from "../../design/ui";
import { say } from "../../store";
import { assetsOf, type Result } from "../../skills/draft";
import { DISLIKED, KINDS, LIKED } from "../../skills/model";
import { giveFeedback, keepRecord, learnFrom, recordOf, saveAsSkill, showSkills, useSkills } from "../../skills/store";

type Asking = "save" | "dislike" | "why" | "remember" | "never" | "improve";

/** Opens toward whichever side of the window has room. */
function placed(button: HTMLElement): CSSProperties {
  const r = button.getBoundingClientRect(), left = Math.min(innerWidth - 232, Math.max(8, r.right - 224));
  return r.top > innerHeight / 2 ? { left, bottom: innerHeight - r.top + 6 } : { left, top: r.bottom + 6 };
}

export function ResultBar({ result, className = "" }: { result: Result; className?: string }) {
  const [asking, ask] = useState<Asking | null>(null);
  const [menu, setMenu] = useState<CSSProperties | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const feedback = useSkills((s) => s.feedback), snapshots = useSkills((s) => s.snapshots);
  const ready = useAi((s) => s.account?.access === "ready"), busy = useAi((s) => !!s.job);
  const assets = assetsOf(result), key = assets.join();
  const verdict = feedback.find((f) => f.doc.kind === result.kind && f.doc.assets.join() === key)?.doc.verdict;
  const record = assets.map((a) => recordOf(a, snapshots)).find(Boolean) ?? null, target = KINDS[result.kind].targets[0];
  const about = { kind: result.kind, assets, themeId: result.theme?.id ?? null };

  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => { if (!(e instanceof KeyboardEvent) ? !box.current?.contains(e.target as Node) : e.key === "Escape") setMenu(null); };
    addEventListener("pointerdown", close); addEventListener("keydown", close);
    return () => { removeEventListener("pointerdown", close); removeEventListener("keydown", close); };
  }, [menu]);

  function like() {
    void giveFeedback({ ...about, verdict: "like", reasons: [], comment: "" });
    say("Liked", { action: { label: "Say why", run: () => ask("why") } });
  }
  const items: [string, () => void, boolean?][] = [
    ["Save as skill…", () => ask("save")],
    ["Remember this style…", () => ask("remember")],
    ["Never do this again…", () => ask("never")],
    ["Make more like this", () => record && result.theme && void makeAgain(record, result.theme.id, true), !record || !ready || busy],
    ["Improve this…", () => ask("improve"), !target || !assets.length || !ready || busy || result.kind === "theme"],
    [record?.doc.saved ? "Record is saved" : "Save its record", () => record && void keepRecord(record.id).then((r) => r && say("Record saved", { action: { label: "See records", run: () => showSkills({ tab: "records" }) } })), !record || record.doc.saved],
  ];
  return (
    <div ref={box} className={`relative flex items-center gap-0.5 ${className}`} role="group" aria-label="Your opinion">
      <IconButton label="Like" aria-pressed={verdict === "like"} onClick={like}><ThumbsUp size={18} weight={verdict === "like" ? "fill" : "regular"} /></IconButton>
      <IconButton label="Dislike" aria-pressed={verdict === "dislike"} onClick={() => ask("dislike")}><ThumbsDown size={18} weight={verdict === "dislike" ? "fill" : "regular"} /></IconButton>
      <IconButton label="Save as a skill in one click" onClick={() => void saveAsSkill(result, [], "")}><BookmarkSimple size={18} /></IconButton>
      <IconButton label="More" aria-expanded={!!menu} aria-haspopup="menu" onClick={(e) => setMenu(menu ? null : placed(e.currentTarget))}><DotsThree size={20} weight="bold" /></IconButton>
      {menu && (
        <ul role="menu" style={menu} className="rise fixed z-30 w-56 rounded-ui border border-line bg-panel py-1.5">
          {items.map(([label, run, off]) => (
            <li key={label} role="none"><button role="menuitem" disabled={off} onClick={() => { setMenu(null); run(); }} className="w-full px-4 py-1.5 text-left hover:bg-raised disabled:pointer-events-none disabled:opacity-45">{label}</button></li>
          ))}
        </ul>
      )}
      {asking === "save" && <SaveSkill result={result} onClose={() => ask(null)} />}
      {asking && asking !== "save" && <Opinion asking={asking} about={about} onClose={() => ask(null)} onImprove={(what) => result.theme && target && void improveResult(result.theme, target, assets[0], what)} />}
    </div>
  );
}

export function SaveSkill({ result, onClose }: { result: Result; onClose: () => void }) {
  const [liked, setLiked] = useState<string[]>(["Everything"]), [comment, setComment] = useState(""), [name, setName] = useState("");
  const ready = useAi((s) => s.account?.access === "ready");
  const pick = (next: string[]) => {
    const all = next.includes("Everything") && !liked.includes("Everything");
    setLiked(all || !next.length ? ["Everything"] : next.filter((x) => x !== "Everything"));
  };
  const save = () => { void saveAsSkill(result, liked, comment, name); onClose(); };
  return (
    <Modal title="What did you like?" onClose={onClose} footer={<>
      <p className="mr-auto text-sm text-muted">{ready ? "ChatGPT then studies the result, using your plan." : "Keeps the settings the app recorded."}</p>
      <Button onClick={onClose}>Cancel</Button><Button look="primary" onClick={save}>Save skill</Button></>}>
      <Chips label="What you liked" options={["Everything", ...Object.keys(LIKED)]} value={liked} onChange={pick} />
      <textarea aria-label="In your own words" rows={3} maxLength={300} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="In your own words, if you like" className={`${field} resize-y py-2`} />
      <input aria-label="Skill name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Name it, or leave this to the studio" className={`${field} h-9`} />
    </Modal>
  );
}

const TEXT: Record<Exclude<Asking, "save">, { title: string; hint: string; action: string }> = {
  dislike: { title: "What went wrong?", hint: "Anything else that bothered you", action: "Send" },
  why: { title: "What do you like about it?", hint: "Anything else that works well", action: "Save" },
  remember: { title: "What should be remembered?", hint: "Such as: subtle pink light on dark rooms", action: "Remember" },
  never: { title: "What should never happen again?", hint: "Such as: blurry sprite edges", action: "Avoid it" },
  improve: { title: "What should be better?", hint: "Such as: bigger horns, and a calmer background", action: "Redraw" },
};

function Opinion({ asking, about, onClose, onImprove }: {
  asking: Exclude<Asking, "save">; about: { kind: Result["kind"]; assets: string[]; themeId: string | null }; onClose: () => void; onImprove: (what: string) => void;
}) {
  const [reasons, setReasons] = useState<string[]>([]), [comment, setComment] = useState("");
  const learning = useSkills((s) => s.learning), ready = useAi((s) => s.account?.access === "ready");
  const { title, hint, action } = TEXT[asking], liked = asking === "why" || asking === "remember", always = asking === "remember" || asking === "never";
  const empty = !reasons.length && !comment.trim();
  function send() {
    if (asking === "improve") onImprove(comment.trim());
    else {
      void giveFeedback({ ...about, verdict: liked ? "like" : "dislike", reasons, comment: comment.trim() });
      void learnFrom({ ...about, liked, reasons, comment }, always);
    }
    onClose();
  }
  const note = asking === "improve" ? "Sends the picture to ChatGPT. The current one stays available."
    : always ? (empty && ready ? "Leave it empty and ChatGPT names the style." : "Remembered right away. You can change it in Memory.")
    : learning === "manual" ? "Learning is set to manual, so this is only noted." : learning === "assisted" ? "You approve anything learned from this." : "Anything learned from this is remembered.";
  return (
    <Modal title={title} onClose={onClose} footer={<>
      <p className="mr-auto text-sm text-muted">{note}</p><Button onClick={onClose}>Cancel</Button>
      <Button look="primary" disabled={empty && (asking === "improve" || asking === "why" || (always && !ready))} onClick={send}>{action}</Button></>}>
      {asking !== "improve" && <Chips label="Reasons" options={Object.keys(liked ? LIKED : DISLIKED)} value={reasons} onChange={setReasons} />}
      <textarea autoFocus aria-label={title} rows={3} maxLength={600} value={comment} onChange={(e) => setComment(e.target.value)} placeholder={hint} className={`${field} resize-y py-2`} />
    </Modal>
  );
}
