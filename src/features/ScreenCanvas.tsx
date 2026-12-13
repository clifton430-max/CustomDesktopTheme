/** A true-size screen shrunk to fit, so what is arranged here is what the desktop shows. */
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as Press, type ReactNode } from "react";
import type { Skin } from "../design/skin";
import type { Layer, Theme, Widget } from "../lib/api";
import { Backdrop } from "../layers/Backdrop";
import { useSprite } from "../stage/SpritePlayer";
import { useStudio } from "../store";
import { KINDS, snap } from "../widgets/model";
import { Bubble, Field, Placed, placedWidgets, speechOf, WidgetView } from "../widgets/WidgetView";

export const COMPANION = "companion";
const MENU_BAR = 34;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function follow(move: (e: PointerEvent) => void) {
  const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", up); };
  addEventListener("pointermove", move);
  addEventListener("pointerup", up);
  addEventListener("pointercancel", up);
}

export function ScreenCanvas({ theme, skin, selected, onSelect, onWidget, onLayer, still = false }: {
  theme: Theme; skin: Skin; selected: string | null; onSelect: (id: string | null) => void;
  onWidget: (id: string, change: Partial<Widget>, key: string) => void;
  /** Without this, layers are shown but can't be picked. */
  onLayer?: (id: string, change: Partial<Layer>, key: string) => void;
  /** Only shown: nothing can be picked and the view doesn't move. */
  still?: boolean;
}) {
  const assets = useStudio((s) => s.assets);
  const character = useStudio((s) => s.characters.find((c) => c.id === theme.doc.companion?.characterId));
  const { sprite } = useSprite(character?.doc.assetId, character?.doc.recipe, 0);
  const speech = speechOf(theme), companion = theme.doc.companion;
  const room = useRef<HTMLDivElement>(null), frame = useRef<HTMLDivElement>(null), field = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(0.5);
  const size = { w: screen.width, h: screen.height };
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setFit(Math.max(0.05, Math.min(e.contentRect.width / size.w, e.contentRect.height / size.h))));
    watch.observe(room.current!);
    return () => watch.disconnect();
  }, [size.w, size.h]);

  function dragWidget(e: Press<HTMLElement>, w: Widget) {
    e.stopPropagation();
    onSelect(w.id);
    if (w.locked) return;
    const area = field.current!.getBoundingClientRect(), box = e.currentTarget.getBoundingClientRect();
    const free = { x: area.width - box.width, y: area.height - box.height };
    const from = { x: e.clientX, y: e.clientY }, key = `drag${w.id}${Date.now()}`;
    const at = (start: number, delta: number, space: number) => (space > 1 ? snap(start + delta / space, space) : start);
    follow((m) => onWidget(w.id, { x: at(w.x, m.clientX - from.x, free.x), y: at(w.y, m.clientY - from.y, free.y) }, key));
  }

  function dragLayer(e: Press<HTMLElement>, l: Layer) {
    e.stopPropagation();
    onSelect(l.id);
    if (l.locked) return;
    const area = frame.current!.getBoundingClientRect(), from = { x: e.clientX, y: e.clientY }, key = `drag${l.id}${Date.now()}`;
    const centre = (v: number, space: number) => (Math.abs(v - 0.5) < 7 / space ? 0.5 : clamp(v, -0.5, 1.5));
    follow((m) => onLayer?.(l.id, { x: centre(l.x + (m.clientX - from.x) / area.width, area.width), y: centre(l.y + (m.clientY - from.y) / area.height, area.height) }, key));
  }

  /** Resizing and turning both measure from the middle of the item. */
  function pull(e: Press<HTMLElement>, centre: { x: number; y: number }, run: (ratio: number, turn: number, m: PointerEvent) => void) {
    e.stopPropagation();
    const a = { x: e.clientX - centre.x, y: e.clientY - centre.y }, start = Math.max(8, Math.hypot(a.x, a.y));
    follow((m) => {
      const b = { x: m.clientX - centre.x, y: m.clientY - centre.y };
      run(Math.hypot(b.x, b.y) / start, ((Math.atan2(b.y, b.x) - Math.atan2(a.y, a.x)) * 180) / Math.PI, m);
    });
  }
  const layerCentre = (l: Layer) => { const r = frame.current!.getBoundingClientRect(); return { x: r.left + l.x * r.width, y: r.top + l.y * r.height }; };

  const px = (n: number) => n / fit; // a size that looks the same however small the screen is drawn
  const ring = (on: boolean): CSSProperties => ({ outline: on ? `${px(2)}px solid var(--accent)` : undefined, outlineOffset: px(3) });
  const handle = (place: CSSProperties, cursor: string, label: string, round: boolean, start: (e: Press<HTMLElement>) => void) => (
    <span aria-hidden title={label} onPointerDown={start} className="pointer-events-auto absolute border-ground bg-accent"
      style={{ width: px(13), height: px(13), margin: px(-9), borderWidth: px(2), borderRadius: round ? "50%" : 0, cursor, ...place }} />
  );

  const wrapLayer = (l: Layer, content: ReactNode) => {
    if (!onLayer) return content;
    const on = l.id === selected;
    return (
      <div role="group" aria-label={l.name} tabIndex={0} onFocus={() => onSelect(l.id)} onPointerDown={(e) => dragLayer(e, l)}
        className={`relative ${l.locked && !on ? "pointer-events-none" : "pointer-events-auto"} ${l.locked ? "" : "cursor-move"}`} style={ring(on)}>
        <div className="pointer-events-none">{content}</div>
        {on && !l.locked && (
          <>
            {handle({ right: 0, bottom: 0 }, "nwse-resize", "Resize", false, (e) => {
              const key = `size${l.id}${Date.now()}`;
              pull(e, layerCentre(l), (ratio) => onLayer(l.id, { size: clamp(l.size * ratio, 0.005, 3) }, key));
            })}
            {handle({ left: "50%", top: px(-20) }, "grab", "Turn", true, (e) => {
              const key = `turn${l.id}${Date.now()}`;
              pull(e, layerCentre(l), (_, turn, m) => {
                const raw = ((l.rotation + turn + 540) % 360) - 180, grid = m.shiftKey ? 15 : 90;
                const near = Math.round(raw / grid) * grid;
                onLayer(l.id, { rotation: m.shiftKey || Math.abs(raw - near) < 3 ? near : Math.round(raw) }, key);
              });
            })}
          </>
        )}
      </div>
    );
  };

  return (
    <div className="min-h-0 flex-1 p-6" onPointerDown={() => onSelect(null)}>
      <div ref={room} className="grid size-full place-items-center overflow-hidden">
        <div ref={frame} data-screen inert={still} style={{ width: size.w * fit, height: size.h * fit }} className="relative overflow-hidden rounded-ui bg-ground">
          <div className="absolute top-0 left-0 origin-top-left" style={{ width: size.w, height: size.h, transform: `scale(${fit})` }}>
            <Backdrop theme={theme} assets={assets} skin={skin} frozen={still || (!!onLayer && selected !== null)} wrap={wrapLayer} />
            <Field skin={skin} top={MENU_BAR} className="pointer-events-none">
              <div ref={field} className="absolute inset-0">
                {placedWidgets(theme).map((w) => (
                  <Placed key={w.id} widget={w} onPointerDown={(e) => dragWidget(e, w)} onFocus={() => onSelect(w.id)} tabIndex={0} role="group" aria-label={KINDS[w.kind].label}
                    className={`${w.locked && w.id !== selected ? "pointer-events-none" : "pointer-events-auto"} ${w.locked ? "" : "cursor-move"}`}>
                    <div style={ring(w.id === selected)} className="relative">
                      <div className="pointer-events-none" inert><WidgetView widget={w} skin={skin} always /></div>
                      {w.id === selected && !w.locked && handle({ right: 0, bottom: 0, zoom: 1 / w.scale }, "nwse-resize", "Resize", false, (e) => {
                        const r = (e.currentTarget as HTMLElement).parentElement!.getBoundingClientRect(), key = `size${w.id}${Date.now()}`;
                        pull(e, { x: r.left + r.width * w.x, y: r.top + r.height * w.y }, (ratio) => onWidget(w.id, { scale: Math.round(clamp(w.scale * ratio, 0.5, 2.5) * 20) / 20 }, key));
                      })}
                    </div>
                  </Placed>
                ))}
              </div>
            </Field>
            {sprite && companion && !companion.hidden && (
              <div className={`pointer-events-none absolute bottom-0 ${companion.side === "left" ? "left-0" : "right-0"} grid place-items-center`} style={{ width: sprite.frameWidth * companion.scale }}>
                {speech && (
                  <div role="group" aria-label="Speech" tabIndex={0} onFocus={() => onSelect(speech.id)} onPointerDown={(e) => { e.stopPropagation(); onSelect(speech.id); }}
                    className={`pointer-events-auto absolute cursor-pointer ${companion.side === "left" ? "left-[var(--in)]" : "right-[var(--in)]"}`}
                    style={{
                      ...ring(speech.id === selected), bottom: sprite.stillHeight * companion.scale + 18, zoom: speech.scale,
                      ...({
                        "--in": `${16 / speech.scale}px`, "--radius": `${skin.radius}px`,
                        "--tail": ((x) => (companion.side === "left" ? `${x}px` : `calc(100% - ${x}px)`))((sprite.frameWidth * companion.scale) / 2 / speech.scale - 16 / speech.scale),
                      } as object),
                    }}>
                    <Bubble widget={speech} skin={skin} always />
                  </div>
                )}
                <img src={sprite.still} alt="" draggable={false} onPointerDown={(e) => { if (onLayer) { e.stopPropagation(); onSelect(COMPANION); } }}
                  className={onLayer ? "pointer-events-auto cursor-pointer" : ""}
                  style={{ width: sprite.stillWidth * companion.scale, imageRendering: "pixelated", ...ring(selected === COMPANION) }} />
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
