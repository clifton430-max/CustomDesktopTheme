import { useMemo, type CSSProperties, type ReactNode } from "react";
import { contrast, deriveSkin, skinVars, toHex, toLch, voiceVars, type Skin } from "../design/skin";
import type { Asset, Theme, Widget } from "../lib/api";
import { CONTENT, Dialogue } from "./content";

/** Space kept clear around the edge of the screen. */
export const EDGE = 28;

/** Widgets always follow the picture, even if the studio itself is forced light or dark. */
export function useThemeSkin(theme: Theme, palette: Asset | null): Skin {
  return useMemo(() => deriveSkin(palette?.analysis ?? null, theme.doc.look, "picture", palette ?? undefined), [palette, theme.doc.look]);
}

function better(on: string, a: string, b: string) {
  return contrast(on, a) >= contrast(on, b) ? a : b;
}

function look(w: Widget, skin: Skin): CSSProperties {
  const { style: s } = w, c = skin.colors;
  const fill = s.fill ?? c.panel;
  const solid = s.opacity > 0.45;
  // With little or no surface behind it, text has to stand out from the wallpaper instead.
  const auto = solid ? better(fill, c.ink, toHex([0.17, 0.03, toLch(fill)[2]])) : c.ink;
  const text = s.text ?? (solid && contrast(fill, auto) < 4.5 ? better(fill, "#ffffff", "#000000") : auto);
  const accent = s.accent ?? c.accent;
  const halo = contrast(text, "#000000") > 8 ? "0,0,0" : "255,255,255";
  const alpha = (v: string, a: number) => `color-mix(in srgb, ${v} ${Math.round(a * 100)}%, transparent)`;
  return {
    "--w-accent": accent, "--w-on-accent": better(accent, "#140b14", "#ffffff"), "--w-track": alpha(text, 0.18),
    "--w-radius": `${s.corners ?? skin.radius}px`, ...(s.voice && voiceVars(s.voice)),
    color: text, background: alpha(fill, s.opacity), borderRadius: "var(--w-radius)", fontFamily: "var(--face-body)",
    border: s.border ? `${s.border}px solid ${accent}` : undefined,
    padding: s.opacity > 0.02 || s.border ? "20px 22px" : 0,
    boxShadow: solid && s.shadow ? `0 10px 34px rgba(0,0,0,${s.shadow})` : undefined,
    textShadow: !solid && s.shadow ? `0 2px 14px rgba(${halo},${s.shadow}), 0 0 3px rgba(${halo},${s.shadow * 0.7})` : undefined,
    textAlign: s.align, justifyContent: { left: "start", center: "center", right: "end" }[s.align],
    animation: s.motion === "none" ? undefined : `${s.motion} 5s ease-in-out infinite`,
  } as CSSProperties;
}

export function WidgetView({ widget: w, skin, always }: { widget: Widget; skin: Skin; always?: boolean }) {
  if (w.kind === "dialogue") return <Bubble widget={w} skin={skin} always={always} />;
  const Content = CONTENT[w.kind] as (p: { options: Widget["options"] }) => ReactNode;
  return <div data-part="widgets" style={look(w, skin)} className="w-max text-[15px] leading-[1.4]"><Content options={w.options} /></div>;
}

/** Speech: the same surface with a tail, which `--tail` moves along the bottom edge. It disappears completely between lines. */
export function Bubble({ widget: w, skin, always, onSay }: { widget: Widget & { kind: "dialogue" }; skin: Skin; always?: boolean; onSay?: (line: string) => void }) {
  const style = look(w, skin);
  return (
    <div data-part="character" className="w-max not-has-[p]:hidden" style={{ animation: style.animation, transformOrigin: "bottom center" }}>
      <div className="relative" style={{ ...style, animation: undefined, padding: "12px 18px" }}>
        <Dialogue options={w.options} always={always} onSay={onSay} />
        <span className="absolute top-full -ml-2.5 h-3 w-5 [clip-path:polygon(0_0,100%_0,50%_100%)]" style={{ left: "clamp(18px, var(--tail, 50%), 100% - 18px)", marginTop: w.style.border, background: w.style.border ? "var(--w-accent)" : style.background }} />
      </div>
    </div>
  );
}

/** Places children by the widget's own rule: fractions of the free space, never off screen. */
export function Placed({ widget: w, children, ...rest }: { widget: Widget; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className={`absolute ${rest.className ?? ""}`} style={{
      left: `${w.x * 100}%`, top: `${w.y * 100}%`, transform: `translate(${-w.x * 100}%, ${-w.y * 100}%)`, zoom: w.scale,
    }}>{children}</div>
  );
}

/** The part of a screen widgets may use. */
export function Field({ skin, top = 0, floor = 0, children, ...rest }: { skin: Skin; top?: number; floor?: number; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div {...rest} className={`absolute ${rest.className ?? ""}`} style={{ ...skinVars(skin), inset: `${top + EDGE}px ${EDGE}px ${floor + EDGE}px` } as CSSProperties}>{children}</div>
  );
}

/** Speech belongs to the companion when the theme has one. */
export function speechOf(theme: Theme): (Widget & { kind: "dialogue" }) | null {
  return theme.doc.companion && !theme.doc.companion.hidden ? (theme.doc.widgets?.find((w) => w.kind === "dialogue" && !w.hidden) as never) ?? null : null;
}
export const placedWidgets = (theme: Theme) => (theme.doc.widgets ?? []).filter((w) => !w.hidden && !(w.kind === "dialogue" && theme.doc.companion));
