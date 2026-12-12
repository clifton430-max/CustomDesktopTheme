/** Choose a picture, a part of one, or an animation, and say what to take from it. */
import { useState, type PointerEvent as Press } from "react";
import { cut, load, strip } from "../../character/pixels";
import { Button, Chips, Choice, field, Modal } from "../../design/ui";
import { api, fileUrl, type Asset, type Character, type Clip } from "../../lib/api";
import { attempt, keepAsset, useStudio } from "../../store";
import type { Reference } from "../../skills/model";
import { AssetPicker } from "../ThemeEditor";

const QUALITIES = ["Art style", "Line work", "Shading", "Lighting", "Colors", "Composition", "Texture", "Pixel edges", "Movement"];
const LIKENESS = ["Face", "Hair", "Headwear", "Outfit", "Colors", "Proportions"];

export function AddReference({ onAdd, onClose }: { onAdd: (r: Reference) => void; onClose: () => void }) {
  const characters = useStudio((s) => s.characters);
  const [from, setFrom] = useState<"picture" | "animation">("picture");
  const [asset, setAsset] = useState<Asset | null>(null);
  const [busy, setBusy] = useState(false);

  async function frames(c: Character, clip: Clip, at: number, only: number | null) {
    setBusy(true);
    const made = await attempt(async () => {
      const s = await api.render(c.doc.assetId, c.doc.recipe), size = { w: s.frameWidth, h: s.frameHeight };
      const all = cut(await load(s.sheet), size, clip.frames, at);
      const a = await api.keepFrames(only === null ? `${c.name} ${clip.name}` : `${c.name} ${clip.name} ${only + 1}`, strip(only === null ? all : [all[only]], size));
      keepAsset(a);
      return a;
    });
    setBusy(false);
    if (made) setAsset(made);
  }

  if (asset) return <Describe asset={asset} onBack={() => setAsset(null)} onAdd={onAdd} onClose={onClose} />;
  if (from === "picture") return <AssetPicker onPick={setAsset} onClose={onClose} extra={characters.length > 0 && <Button look="quiet" onClick={() => setFrom("animation")}>From an animation</Button>} />;
  return (
    <Modal title="Choose an animation" onClose={onClose} footer={<><Button look="quiet" className="mr-auto" onClick={() => setFrom("picture")}>From a picture</Button><Button onClick={onClose}>Cancel</Button></>}>
      {characters.map((c) => (
        <section key={c.id}>
          <h3 className="mb-1 text-lg">{c.name}</h3>
          {c.doc.recipe.clips.map((clip, at) => (
            <div key={at} className="flex items-center gap-2 py-1">
              <span className="min-w-0 flex-1 truncate">{clip.name}<span className="text-sm text-muted"> · {clip.frames} frames</span></span>
              <select aria-label={`One frame of ${clip.name}`} value="" disabled={busy} onChange={(e) => void frames(c, clip, at, Number(e.target.value))} className="h-9 rounded-ui border border-line bg-ground px-2 text-ink">
                <option value="" disabled>One frame</option>{Array.from({ length: clip.frames }, (_, i) => <option key={i} value={i}>Frame {i + 1}</option>)}
              </select>
              <Button disabled={busy} onClick={() => void frames(c, clip, at, null)}>All frames</Button>
            </div>
          ))}
        </section>
      ))}
    </Modal>
  );
}

interface Box { x: number; y: number; width: number; height: number }

function Describe({ asset, onBack, onAdd, onClose }: { asset: Asset; onBack: () => void; onAdd: (r: Reference) => void; onClose: () => void }) {
  const [part, setPart] = useState<Box | null>(null), [likeness, setLikeness] = useState(false), [chosen, setChosen] = useState<string[]>([]), [other, setOther] = useState(""), [busy, setBusy] = useState(false);
  const qualities = [...chosen, ...(other.trim() ? [other.trim()] : [])].join(", ").toLowerCase();

  function drag(e: Press<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect(), at = (m: { clientX: number; clientY: number }) => [Math.min(1, Math.max(0, (m.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (m.clientY - r.top) / r.height))];
    const [x, y] = at(e);
    setPart(null);
    const move = (m: PointerEvent) => { const [a, b] = at(m); setPart({ x: Math.min(x, a), y: Math.min(y, b), width: Math.abs(a - x), height: Math.abs(b - y) }); };
    const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); setPart((p) => (p && p.width > 0.03 && p.height > 0.03 ? p : null)); };
    addEventListener("pointermove", move); addEventListener("pointerup", up);
  }
  async function add() {
    setBusy(true);
    const a = part ? await attempt(() => api.cropAsset(asset.id, part)) : asset;
    setBusy(false);
    if (!a) return;
    if (part) keepAsset(a);
    onAdd({ assetId: a.id, qualities, likeness, label: asset.name.replace(/\.[^.]+$/, "").slice(0, 60) });
    onClose();
  }
  return (
    <Modal title="What should be reused?" width={680} onClose={onClose} footer={<>
      <Button look="quiet" className="mr-auto" onClick={onBack}>Other picture</Button><Button onClick={onClose}>Cancel</Button>
      <Button look="primary" disabled={busy || !qualities} onClick={() => void add()}>Add reference</Button></>}>
      <div className="grid place-items-center rounded-ui bg-ground p-3">
        <div onPointerDown={drag} className="checker relative cursor-crosshair touch-none">
          <img src={fileUrl(asset.kind === "video" && asset.thumb ? asset.thumb : asset.file)} alt={asset.name} draggable={false} className="max-h-72 max-w-full" style={{ imageRendering: asset.width < 400 ? "pixelated" : undefined, minHeight: 120 }} />
          {part && <div className="pointer-events-none absolute border-2 border-accent shadow-[0_0_0_999px_rgba(0,0,0,.45)] [clip-path:inset(0)]" style={{ left: `${part.x * 100}%`, top: `${part.y * 100}%`, width: `${part.width * 100}%`, height: `${part.height * 100}%` }} />}
        </div>
      </div>
      <p className="text-sm text-muted">{part ? "Only the marked part is used. Click the picture to use all of it." : "Uses the whole picture. Drag over it to use only a part."}{asset.kind === "video" ? " Videos are studied as one still frame." : ""}</p>
      <Choice label="How to use it" value={likeness ? "who" : "how"} onChange={(v) => { setLikeness(v === "who"); setChosen([]); }} options={[{ value: "how", label: "Learn how it's made" }, { value: "who", label: "Keep who it shows" }]} />
      <Chips label="Qualities" options={likeness ? LIKENESS : QUALITIES} value={chosen} onChange={setChosen} />
      <input aria-label="Something else" value={other} maxLength={80} onChange={(e) => setOther(e.target.value)} placeholder="Something else" className={`${field} h-9`} />
    </Modal>
  );
}
