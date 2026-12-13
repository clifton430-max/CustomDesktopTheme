/** Everything behind the desktop icons: the live wallpaper, its adjustments, and the layers on it. */
import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { VOICES, type Skin } from "../design/skin";
import { fileUrl, type Asset, type Layer, type Theme } from "../lib/api";
import { aimAt, CAMERA_EASE, CAMERA_SLIDE, Stage } from "../stage/Stage";
import { loop } from "../power/power";
import { Film, Gif } from "../stage/Film";
import { Effect } from "./Effect";
import { PLAIN } from "./model";

export function Backdrop({ theme, assets, skin, frozen = false, wrap }: {
  theme: Theme; assets: Asset[]; skin: Skin; frozen?: boolean;
  /** Lets the editor add handles around a layer. */
  wrap?: (layer: Layer, content: ReactNode) => ReactNode;
}) {
  const { scene, layers = [], wallpaperId } = theme.doc;
  const wallpaper = assets.find((a) => a.id === wallpaperId);
  const a = scene.adjust ?? PLAIN;
  const filter = [
    a.brightness !== 1 && `brightness(${a.brightness})`, a.contrast !== 1 && `contrast(${a.contrast})`,
    a.saturation !== 1 && `saturate(${a.saturation})`, a.blur > 0 && `blur(${a.blur}px)`,
  ].filter(Boolean).join(" ");
  return (
    <div className="absolute inset-0 overflow-hidden [container-type:size]">
      {wallpaper && (
        // Blur fades at the edges, so the picture is drawn a little past them.
        <div className="absolute" style={{ inset: a.blur ? -a.blur * 2 : 0, filter: filter || undefined }}>
          <Stage src={fileUrl(wallpaper.file)} video={wallpaper.kind === "video"} scene={scene} frozen={frozen} />
        </div>
      )}
      {a.tintAmount > 0 && <div className="pointer-events-none absolute inset-0 mix-blend-color" style={{ background: a.tint ?? skin.colors.accent, opacity: a.tintAmount }} />}
      {a.vignette > 0 && <div className="pointer-events-none absolute inset-0" style={{ background: `radial-gradient(ellipse at center, transparent 45%, rgba(0,0,0,${a.vignette}) 115%)` }} />}
      <Camera amount={scene.camera} frozen={frozen} active={layers.some((l) => !l.hidden && l.kind !== "effect" && l.depth > -1)}>
        {layers.filter((l) => !l.hidden).map((l) => {
          const content = <Content layer={l} assets={assets} skin={skin} />;
          if (l.kind === "effect") return <div key={l.id} className="pointer-events-none absolute inset-0" style={{ opacity: l.opacity }}>{content}</div>;
          return <Placed key={l.id} layer={l}>{wrap ? wrap(l, content) : content}</Placed>;
        })}
      </Camera>
    </div>
  );
}

/** Shares the wallpaper camera's motion with the layers, as two CSS variables. */
function Camera({ amount, frozen, active, children }: { amount: number; frozen: boolean; active: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const set = (x: number, y: number) => { el.style.setProperty("--cx", `${-x * 100}cqw`); el.style.setProperty("--cy", `${-y * 100}cqw`); };
    const size = amount * CAMERA_SLIDE;
    if (!active || frozen || !amount || matchMedia("(prefers-reduced-motion: reduce)").matches) { set(0, 0); return; }
    let aim = { x: 0, y: 0 }, at = { x: 0, y: 0 };
    const frames = loop(["wallpaper"], (seconds) => {
      const ease = 1 - Math.exp(-Math.min(seconds, 0.05) * CAMERA_EASE);
      at = { x: at.x + (aim.x - at.x) * ease, y: at.y + (aim.y - at.y) * ease };
      set(at.x * size, at.y * size);
      return Math.abs(aim.x - at.x) + Math.abs(aim.y - at.y) > 0.001;
    });
    const go = (next: typeof aim) => { aim = next; frames.start(); };
    const move = (e: PointerEvent) => go(aimAt(e.clientX, e.clientY));
    const leave = () => go({ x: 0, y: 0 });
    addEventListener("pointermove", move);
    document.documentElement.addEventListener("pointerleave", leave);
    return () => { frames.stop(); removeEventListener("pointermove", move); document.documentElement.removeEventListener("pointerleave", leave); };
  }, [amount, frozen, active]);
  return <div ref={ref} className="absolute inset-0">{children}</div>;
}

function Placed({ layer: l, children }: { layer: Layer; children: ReactNode }) {
  const near = 1 + l.depth;
  return (
    <div className="pointer-events-none absolute size-0" style={{ left: `${l.x * 100}%`, top: `${l.y * 100}%`, transform: `translate(calc(var(--cx, 0px) * ${near}), calc(var(--cy, 0px) * ${near}))` }}>
      <div className="absolute w-max" style={{ transform: `translate(-50%, -50%) rotate(${l.rotation}deg)` }}>{children}</div>
    </div>
  );
}

function Content({ layer: l, assets, skin }: { layer: Layer; assets: Asset[]; skin: Skin }) {
  const c = skin.colors;
  const motion: CSSProperties = { opacity: l.opacity, animation: l.motion === "none" ? undefined : `${l.motion} 6s ease-in-out infinite` };
  switch (l.kind) {
    case "effect": return <Effect options={l.options} color={l.options.color ?? (l.options.effect === "petals" ? c.accent : l.options.effect === "embers" || l.options.effect === "fireflies" ? "#ffcf7a" : "#ffffff")} />;
    case "picture": {
      const a = assets.find((x) => x.id === l.options.assetId);
      const style: CSSProperties = { width: `${l.size * 100}cqw`, transform: l.options.flip ? "scaleX(-1)" : undefined, imageRendering: l.options.pixelated ? "pixelated" : undefined };
      if (!a) return <div data-part="effects" style={{ ...motion, ...style }} className="grid aspect-square place-items-center border border-dashed border-current p-4 text-center">This picture is missing</div>;
      return (
        <div data-part="effects" style={{ ...motion, mixBlendMode: l.options.blend }}>
          {a.kind === "video" ? <Film src={fileUrl(a.file)} style={style} className="block" /> : a.kind === "gif" ? <Gif src={fileUrl(a.file)} style={style} className="block max-w-none" /> : <img src={fileUrl(a.file)} alt="" draggable={false} style={style} className="block max-w-none" />}
        </div>
      );
    }
    case "text": {
      const v = VOICES[l.options.voice ?? skin.voice], color = l.options.color ?? c.ink;
      return (
        <p data-part="effects" style={{ ...motion, fontFamily: `${v.display}, serif`, fontWeight: v.weight, fontSize: `${l.size * 100}cqw`, color, textShadow: l.options.shadow ? `0 .04em .25em rgba(0,0,0,${l.options.shadow})` : undefined }}
          className="text-center leading-[1.05] whitespace-pre">{l.options.text || " "}</p>
      );
    }
    case "shape": {
      const { form, ratio, fill, corners, outline } = l.options, paint = fill ?? c.accent;
      return <div data-part="effects" style={{
        ...motion, width: `${l.size * 100}cqw`, aspectRatio: ratio, borderRadius: form === "ellipse" ? "50%" : `${corners * l.size * 100}cqw`,
        ...(outline ? { border: `${outline}px solid ${paint}` } : { background: paint }),
      }} />;
    }
  }
}
