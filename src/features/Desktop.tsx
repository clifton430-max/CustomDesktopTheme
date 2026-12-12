/** What runs on the real desktop: the wallpaper, the widgets above the icons, and the companion. */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { skinVars } from "../design/skin";
import { api, desktop, type Asset, type Character, type Motion, type Theme, type ThemeSound } from "../lib/api";
import { clipTime, SpritePlayer, useSprite } from "../stage/SpritePlayer";
import { Backdrop } from "../layers/Backdrop";
import { normalizeCharacter, normalizeTheme } from "../lib/normalize";
import { babble, react, Soundscape } from "../sound/player";
import { Bubble, Field, Placed, placedWidgets, speechOf, useThemeSkin, WidgetView } from "../widgets/WidgetView";

interface Scene { quiet: boolean; theme: Theme; assets: Asset[]; palette: Asset | null; character: Character | null }

/** The theme on the desktop, reloaded whenever it's edited in the studio. */
function useDesktopTheme(): Scene | null {
  const [scene, set] = useState<Scene | null>(null);
  useEffect(() => {
    const refresh = async () => {
      const [{ themeId, muted, asleep }, data] = await Promise.all([desktop.state(), api.load()]);
      const found = data.themes.find((t) => t.id === themeId);
      const theme = found && { ...found, doc: normalizeTheme(found.doc) };
      const character = data.characters.find((c) => c.id === theme?.doc.companion?.characterId);
      set(theme ? {
        quiet: muted || asleep, theme, assets: data.assets,
        palette: data.assets.find((a) => a.id === theme.doc.paletteId) ?? null,
        character: character ? { ...character, doc: normalizeCharacter(character.doc) } : null,
      } : null);
    };
    void refresh().catch(console.error);
    return desktop.onChange(() => void refresh().catch(console.error));
  }, []);
  return scene;
}

export function DesktopWallpaper() {
  const scene = useDesktopTheme();
  // The window is behind the icons and never gets mouse events, so replay the real cursor.
  useEffect(() => desktop.onCursor((x, y) => dispatchEvent(new PointerEvent("pointermove", { clientX: x, clientY: y }))), []);
  return scene && <Wallpaper scene={scene} />;
}

function Wallpaper({ scene }: { scene: Scene }) {
  return <Backdrop theme={scene.theme} assets={scene.assets} skin={useThemeSkin(scene.theme, scene.palette)} />;
}

export function DesktopCompanion() {
  const scene = useDesktopTheme(), behind = !!scene?.theme.doc.companion?.behind;
  useEffect(() => { void desktop.front(!behind).catch(console.error); }, [behind]);
  if (!scene?.character || !scene.theme.doc.companion || scene.theme.doc.companion.hidden) return null;
  return <Roamer key={scene.character.id} character={scene.character} options={scene.theme.doc.companion} speechScale={speechOf(scene.theme)?.scale ?? 1} speech={<Speech theme={scene.theme} palette={scene.palette} quiet={scene.quiet} />}
    sound={scene.quiet ? undefined : scene.theme.doc.sound?.character} assets={scene.assets} />;
}

function Speech({ theme, palette, quiet }: { theme: Theme; palette: Asset | null; quiet: boolean }) {
  const skin = useThemeSkin(theme, palette);
  const speech = speechOf(theme);
  return speech && <div style={{ ...skinVars(skin), zoom: speech.scale } as CSSProperties}><Bubble widget={speech} skin={skin} onSay={(line) => { if (!quiet) babble(theme.doc.sound?.character, line); }} /></div>;
}

export function DesktopWidgets() {
  const scene = useDesktopTheme();
  // Take the mouse only over something that can be pressed, so icons underneath stay usable.
  useEffect(() => {
    let held = false;
    return desktop.onCursor((x, y) => {
      const over = !!document.elementFromPoint(x, y)?.closest("button");
      if (over !== held) { held = over; void desktop.grab(over); }
    });
  }, []);
  return scene && <><Background scene={scene} /><Widgets theme={scene.theme} palette={scene.palette} /></>;
}

/** The theme's background sound. It lives in this window because there is only ever one of it. */
function Background({ scene }: { scene: Scene }) {
  const skin = useThemeSkin(scene.theme, scene.palette);
  const player = useRef<Soundscape>(null);
  useEffect(() => {
    player.current ??= new Soundscape();
    player.current.update(scene.quiet ? null : scene.theme.doc.sound ?? null, scene.assets, skin.dark);
  }, [scene, skin.dark]);
  useEffect(() => () => { player.current?.close(); player.current = null; }, []);
  return null;
}

function Widgets({ theme, palette }: { theme: Theme; palette: Asset | null }) {
  const skin = useThemeSkin(theme, palette);
  return (
    <Field skin={skin} top={top} floor={floor}>
      {placedWidgets(theme).map((w) => <Placed key={w.id} widget={w}><WidgetView widget={w} skin={skin} /></Placed>)}
    </Field>
  );
}

const edges = new URLSearchParams(location.hash.slice(1));
const floor = Number(edges.get("floor")) || 0, top = Number(edges.get("top")) || 0;
const PLACE = "companionPlace";
const SLEEP_AFTER = 60_000;

function Roamer({ character, options, speech, speechScale, sound, assets }: { character: Character; options: NonNullable<Theme["doc"]["companion"]>; speech: ReactNode; speechScale: number; sound: ThemeSound["character"] | undefined; assets: Asset[] }) {
  const { clips } = character.doc.recipe;
  const noise = useRef<(m: "poke" | "lift" | "drop") => void>(() => {});
  noise.current = (m) => react(sound, m, assets);
  const { sprite } = useSprite(character.doc.assetId, character.doc.recipe, 0);
  const box = useRef<HTMLDivElement>(null), bubble = useRef<HTMLDivElement>(null);
  const rest = Math.min(options.clip, clips.length - 1);
  const [clip, setClip] = useState(rest);
  const [left, setLeft] = useState(false);
  const roam = options.roam ?? true;
  const { scale } = options;
  const width = (sprite?.frameWidth ?? 0) * scale, height = (sprite?.frameHeight ?? 0) * scale;
  // Feet position, so changing the size doesn't make the character float.
  const at = useRef<{ x: number; y: number } | null>(null);
  const held = useRef<{ dx: number; dy: number; moved: boolean } | null>(null);
  const find = useCallback((...wanted: Motion[]) => {
    for (const m of wanted) { const i = clips.findIndex((c) => c.motion === m); if (i >= 0) return i; }
    return -1;
  }, [clips]);

  const place = useCallback(() => {
    const p = at.current;
    if (!p || !box.current) return;
    p.x = Math.min(innerWidth - width / 4, Math.max(width / 4, p.x));
    p.y = Math.min(innerHeight - floor, Math.max(height / 2, p.y));
    box.current.style.transform = `translate(${Math.round(p.x - width / 2)}px, ${Math.round(p.y - height)}px)`;
    // Near an edge, slide the speech inward so it stays readable.
    const half = (bubble.current?.offsetWidth ?? 0) / 2 + 12;
    const slide = Math.max(0, half - p.x) - Math.max(0, p.x + half - innerWidth);
    if (bubble.current) {
      bubble.current.style.marginLeft = `${slide}px`;
      bubble.current.style.setProperty("--tail", `calc(50% - ${slide / speechScale}px)`);
    }
  }, [width, height, speechScale]);

  useEffect(() => {
    if (!width) return;
    if (!at.current) {
      const saved = JSON.parse(localStorage.getItem(PLACE) ?? "null") as { x: number; y: number; side: string } | null;
      at.current = saved?.side === options.side
        ? { x: saved.x * innerWidth, y: saved.y * innerHeight }
        : { x: options.side === "left" ? width / 2 : innerWidth - width / 2, y: innerHeight - floor };
    }
    place();
    const speaking = new ResizeObserver(place);
    if (bubble.current) speaking.observe(bubble.current);
    addEventListener("resize", place);
    return () => { speaking.disconnect(); removeEventListener("resize", place); };
  }, [width, place, options.side]);

  // Choosing the other corner in the studio moves the character there.
  const side = useRef(options.side);
  useEffect(() => {
    if (side.current === options.side) return;
    side.current = options.side;
    at.current = { x: options.side === "left" ? width / 2 : innerWidth - width / 2, y: innerHeight - floor };
    place();
  }, [options.side, width, place]);

  // Behaviour: rest, stroll now and then, nap when the mouse has been still, react to a click.
  useEffect(() => {
    if (!width) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let mode: "rest" | "walk" | "sleep" | "react" = "rest";
    let until = performance.now() + 5000, target = 0, last = performance.now(), frame = 0;
    let active = performance.now(), inside = false, pointer = { x: 0, y: 0 };
    const enter = (next: typeof mode, index: number, ms: number) => { mode = next; until = performance.now() + ms; setClip(index < 0 ? rest : index); };
    setClip(rest);

    const over = () => {
      const canvas = box.current?.querySelector("canvas"), r = canvas?.getBoundingClientRect();
      if (!canvas || !r) return false;
      const px = Math.floor(((pointer.x - r.left) / r.width) * canvas.width), py = Math.floor(((pointer.y - r.top) / r.height) * canvas.height);
      if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) return false;
      const flipped = canvas.style.transform.includes("-1");
      return canvas.getContext("2d")!.getImageData(flipped ? canvas.width - 1 - px : px, py, 1, 1).data[3] > 0;
    };
    const check = () => {
      if (held.current) return;
      const now = over();
      if (now !== inside) { inside = now; void desktop.grab(now); }
    };
    const stopCursor = desktop.onCursor((x, y) => {
      pointer = { x, y };
      active = performance.now();
      if (mode === "sleep") enter("rest", rest, 4000);
      check();
    });

    const step = (now: number) => {
      // Thirty steps a second is plenty for pixel art and halves the cost of compositing a whole screen.
      if (mode === "walk" && now - last < 30) { frame = requestAnimationFrame(step); return; }
      const dt = Math.min(now - last, 50);
      last = now;
      if (held.current) { until = now + 4000; frame = requestAnimationFrame(step); return; }
      if (mode === "walk" && at.current) {
        const speed = (clips[find("walk", "run")]?.motion === "run" ? 0.09 : 0.045) * Math.max(1, scale / 2);
        const gap = target - at.current.x;
        at.current.x += Math.sign(gap) * Math.min(Math.abs(gap), speed * dt);
        place();
        check();
        if (Math.abs(gap) < 1) { enter("rest", rest, 6000 + Math.random() * 12_000); save(); }
      } else if (now > until) {
        if (mode === "react") enter("rest", rest, 4000 + Math.random() * 6000);
        else if (now - active > SLEEP_AFTER && find("sleep") >= 0) enter("sleep", find("sleep"), Infinity);
        else if (roam && !calm && mode === "rest" && find("walk", "run") >= 0 && at.current) {
          const reach = 120 + Math.random() * 260;
          const toLeft = at.current.x < width ? false : at.current.x > innerWidth - width ? true : Math.random() < 0.5;
          target = Math.min(innerWidth - width / 2, Math.max(width / 2, at.current.x + (toLeft ? -reach : reach)));
          setLeft(target < at.current.x);
          enter("walk", find("walk", "run"), Infinity);
        } else until = now + 3000;
      }
      // Resting needs no animation frames from here; the sprite player keeps its own slow timer.
      if (mode === "walk") frame = requestAnimationFrame(step);
      else timer = window.setTimeout(() => { last = performance.now(); frame = requestAnimationFrame(step); }, 250);
    };
    let timer = 0;
    frame = requestAnimationFrame(step);

    const el = box.current!;
    const down = (e: PointerEvent) => {
      el.setPointerCapture(e.pointerId);
      held.current = { dx: e.clientX - at.current!.x, dy: e.clientY - at.current!.y, moved: false };
    };
    const move = (e: PointerEvent) => {
      const h = held.current;
      if (!h || !at.current) return;
      const x = e.clientX - h.dx, y = e.clientY - h.dy;
      if (!h.moved && Math.hypot(x - at.current.x, y - at.current.y) < 4) return;
      if (!h.moved) noise.current("lift");
      h.moved = true;
      at.current = { x, y };
      place();
    };
    const up = () => {
      const h = held.current;
      held.current = null;
      if (!h) return;
      noise.current(h.moved ? "drop" : "poke");
      if (h.moved) { enter("rest", rest, 8000); save(); return; }
      const index = find("poke", "jump", "dance");
      const c = clips[index];
      enter("react", index, c ? clipTime(c) : 0);
    };
    const save = () => {
      if (at.current) localStorage.setItem(PLACE, JSON.stringify({ x: at.current.x / innerWidth, y: at.current.y / innerHeight, side: options.side }));
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    return () => {
      stopCursor();
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      void desktop.grab(false);
      held.current = null;
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
  }, [width, clips, rest, roam, scale, find, place, options.side]);

  return (
    <div ref={box} className="absolute top-0 left-0 cursor-grab touch-none active:cursor-grabbing">
      {sprite && <SpritePlayer sprite={sprite} clips={clips} clip={clip} scale={scale} flip={left} />}
      {sprite && clips[clip]?.motion !== "sleep" && (
        <div ref={bubble} className="pointer-events-none absolute left-1/2" style={{ bottom: sprite.stillHeight * scale + 18, translate: "-50% 0" }}>{speech}</div>
      )}
    </div>
  );
}
