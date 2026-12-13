/**
 * The live wallpaper. A camera looks at the picture and turns toward the cursor, marked eyes
 * follow it, and anything around those eyes sits slightly nearer. It stops while covered, and
 * after a long rest it swaps itself for a photograph of its last frame.
 */
import { useEffect, useRef, useState } from "react";
import type { Eye } from "../lib/api";
import { loop, onPhase, phaseOf, usePhase } from "../power/power";
import { Film } from "./Film";

const MAX_EYES = 8;
const FOCAL = 1.6;
const TURN = 0.075; // radians at full camera strength

const VERTEX = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D tex;
uniform vec2 res, img, cam;
uniform float amount, zoom, reach;
uniform int count;
uniform vec4 eyes[${MAX_EYES}];
uniform vec2 gaze[${MAX_EYES}];
uniform vec4 face;
out vec4 color;

void main(){
  vec2 p = gl_FragCoord.xy / res * 2. - 1.; p.y = -p.y;
  float ra = res.x / res.y, ia = img.x / img.y;
  vec2 cover = ra > ia ? vec2(1., ia / ra) : vec2(ra / ia, 1.);

  // Turn the camera, then see where this ray meets the picture plane.
  vec2 t = cam * amount * ${TURN.toFixed(4)};
  vec3 r = vec3(p.x, p.y / ra, ${FOCAL.toFixed(1)});
  r = vec3(r.x * cos(t.x) + r.z * sin(t.x), r.y, r.z * cos(t.x) - r.x * sin(t.x));
  r = vec3(r.x, r.y * cos(t.y) + r.z * sin(t.y), r.z * cos(t.y) - r.y * sin(t.y));
  vec2 uv = .5 + .5 * (r.xy / r.z * ${FOCAL.toFixed(1)}) * vec2(1., ra) * cover / zoom;

  if (face.z > 0.) {
    float near = 1. - smoothstep(.2, 1., length((uv - face.xy) / face.zw));
    uv += cam * near * amount * .012;
  }
  for (int i = 0; i < count; i++) {
    vec4 e = eyes[i];
    vec2 move = gaze[i] * e.zw * reach;
    float d = length((uv - e.xy - move * .6) / e.zw);
    uv -= move * (1. - smoothstep(.95, 2., d));
  }
  color = vec4(texture(tex, uv).rgb, 1.);
}`;

/** Zoom that keeps the picture's edge out of sight at the furthest turn. */
function safeZoom(amount: number, aspect: number): number {
  const t = amount * TURN;
  const x = 1 * Math.cos(t) + FOCAL * Math.sin(t), z1 = FOCAL * Math.cos(t) - Math.sin(t);
  const y0 = 1 / aspect;
  const y = y0 * Math.cos(t) + z1 * Math.sin(t), z = z1 * Math.cos(t) - y0 * Math.sin(t);
  return Math.max((x / z) * FOCAL, (y / z) * FOCAL * aspect);
}

function compile(gl: WebGL2RenderingContext) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader) ?? "shader");
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return program;
}

/** Where the camera looks for a cursor position, -1..1 each way. Layers use this too, to move together. */
export function aimAt(x: number, y: number): { x: number; y: number } {
  const n = (v: number, max: number) => { const k = Math.max(-1, Math.min(1, (v / max) * 2 - 1)); return Math.sign(k) * Math.abs(k) ** 1.4; };
  return { x: n(x, innerWidth), y: n(y, innerHeight) };
}
export const CAMERA_EASE = 5;
/** How far the wallpaper slides at full turn, as a fraction of the screen's width. */
export const CAMERA_SLIDE = (FOCAL * Math.tan(TURN)) / 2;

export interface Scene { camera: number; reach: number; eyes: Eye[] }

/** Where each wallpaper was when it was released, so it can carry on from there. */
interface Spot { x: number; y: number }
const kept = new Map<string, { cam: Spot; aim: Spot; pointer: Spot | null; gaze: Float32Array; time: number }>();

/** `frozen` holds the camera and eyes straight ahead, for editing. */
export function Stage({ src, video, scene, frozen = false, className = "" }: { src: string; video: boolean; scene: Scene; frozen?: boolean; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef(scene);
  const wake = useRef(() => {});
  const [flat, setFlat] = useState(false); // fall back to a plain picture without WebGL
  const hold = useRef(frozen);
  const wallpaper = usePhase("wallpaper"), film = usePhase("video");
  const released = wallpaper === "released" && (!video || film === "released");
  const [shot, setShot] = useState<string | null>(null), photo = useRef<string | null>(null); // stands in for the canvas while released, and until it has drawn again
  useEffect(() => () => { if (photo.current) URL.revokeObjectURL(photo.current); }, []);
  const leaving = useRef(false), rested = useRef<string | null>(null);
  leaving.current = released;
  live.current = scene;
  hold.current = frozen;
  useEffect(() => wake.current(), [scene, frozen]);

  useEffect(() => {
    if (released) return;
    const el = canvas.current;
    const gl = el?.getContext("webgl2", { antialias: false, alpha: true });
    if (!el || !gl) { setFlat(true); return; }
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    const program = compile(gl);
    gl.useProgram(program);
    const at = (n: string) => gl.getUniformLocation(program, n);
    const u = Object.fromEntries(["res", "img", "cam", "amount", "zoom", "reach", "count", "eyes", "gaze", "face"].map((n) => [n, at(n)]));
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(program, "p");
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_MIN_FILTER, video ? gl.LINEAR : gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);

    let size: [number, number] | null = null;
    let gone = false;
    const before = kept.get(src);
    kept.delete(src);
    const aim = before?.aim ?? { x: 0, y: 0 }, cam = before?.cam ?? { x: 0, y: 0 };
    let pointer: Spot | null = before?.pointer ?? null;
    const gaze = before?.gaze ?? new Float32Array(MAX_EYES * 2);

    const media = video
      ? Object.assign(document.createElement("video"), { muted: true, loop: true, playsInline: true, preload: "auto" })
      : new Image();
    media.crossOrigin = "anonymous";
    const upload = () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, media);
    const loaded = () => {
      if (gone) return;
      size = media instanceof HTMLVideoElement ? [media.videoWidth, media.videoHeight] : [media.naturalWidth, media.naturalHeight];
      upload();
      // The graphics card has its own copy now.
      if (!video) { gl.generateMipmap(gl.TEXTURE_2D); media.removeAttribute("src"); }
      if (media instanceof HTMLVideoElement && before?.time) { media.currentTime = before.time; before.time = 0; }
      roll();
      start();
    };
    /** A video decodes only while somebody can see it. */
    const roll = () => {
      if (!(media instanceof HTMLVideoElement) || !size) return;
      if (phaseOf("video") === "live" && !still.matches) void media.play().catch(() => {}); else media.pause();
    };
    const stopRolling = onPhase("video", () => { roll(); start(); });
    media.addEventListener(video ? "loadeddata" : "load", loaded);
    media.addEventListener("error", () => !gone && setFlat(true));
    media.src = src;

    let seen: DOMRect | null = null;
    const draw = (seconds: number): boolean => {
      if (!size) return false;
      // Once it has left the page it has no size, but its last frame still has to be photographed.
      const box = el.isConnected ? (seen = el.getBoundingClientRect()) : seen;
      if (!box?.width || !box.height) return false;
      // Drawing more pixels than the picture has adds cost and no detail, so stop a little above that.
      const zoomed = safeZoom(live.current.camera, box.width / box.height);
      const enough = Math.max(size[0] / box.width, size[1] / box.height) * zoomed * 1.15;
      const dpr = Math.min(devicePixelRatio, 2, Math.max(0.75, enough));
      const w = Math.round(box.width * dpr), h = Math.round(box.height * dpr);
      if (el.width !== w || el.height !== h) { el.width = w; el.height = h; }
      const s = live.current, eyes = s.eyes.slice(0, MAX_EYES);
      const amount = still.matches ? 0 : s.camera;
      const zoom = safeZoom(s.camera, w / h);

      const dt = Math.min(seconds, 0.05);
      const ease = 1 - Math.exp(-dt * CAMERA_EASE), quick = 1 - Math.exp(-dt * 12);
      let moving = 0;
      for (const k of ["x", "y"] as const) { const d = ((hold.current ? 0 : aim[k]) - cam[k]) * ease; cam[k] += d; moving += Math.abs(d); }

      const ra = w / h, ia = size[0] / size[1];
      const cover = ra > ia ? [1, ia / ra] : [ra / ia, 1];
      eyes.forEach((e, i) => {
        let gx = 0, gy = 0;
        if (pointer && !still.matches && !hold.current) {
          const sx = box.left + (((e.x - 0.5) / cover[0]) * zoom - cam.x * amount * TURN * FOCAL * 0.5 + 0.5) * box.width;
          const sy = box.top + (((e.y - 0.5) / cover[1]) * zoom - cam.y * amount * TURN * FOCAL * 0.5 * ra + 0.5) * box.height;
          const dx = pointer.x - sx, dy = pointer.y - sy, len = Math.hypot(dx, dy) || 1;
          const pull = Math.min(1, len / (Math.min(box.width, box.height) * 0.3));
          gx = (dx / len) * pull; gy = (dy / len) * pull;
        }
        const mx = (gx - gaze[i * 2]) * quick, my = (gy - gaze[i * 2 + 1]) * quick;
        gaze[i * 2] += mx; gaze[i * 2 + 1] += my; moving += Math.abs(mx) + Math.abs(my);
      });

      if (video && (media as HTMLVideoElement).readyState >= 2) upload();
      gl.viewport(0, 0, w, h);
      gl.uniform2f(u.res, w, h);
      gl.uniform2f(u.img, size[0], size[1]);
      gl.uniform2f(u.cam, cam.x, cam.y);
      gl.uniform1f(u.amount, amount);
      gl.uniform1f(u.zoom, zoom);
      gl.uniform1f(u.reach, s.reach);
      gl.uniform1i(u.count, eyes.length);
      if (eyes.length) {
        gl.uniform4fv(u.eyes, eyes.flatMap((e) => [e.x, e.y, e.rx, e.ry]));
        gl.uniform2fv(u.gaze, gaze.subarray(0, eyes.length * 2));
      }
      const mid = (k: "x" | "y") => eyes.reduce((t, e) => t + e[k], 0) / (eyes.length || 1);
      const spread = Math.max(0.16, ...eyes.map((e) => Math.hypot((e.x - mid("x")) * ia, e.y - mid("y")) * 2.6));
      gl.uniform4f(u.face, mid("x"), mid("y"), eyes.length ? spread / ia : 0, spread);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      // Sleep once everything has settled, so an idle wallpaper costs nothing.
      return moving > 0.0004 || (video && !still.matches && phaseOf("video") === "live");
    };
    const frames = loop(video ? ["wallpaper", "video"] : ["wallpaper"], (seconds) => {
      const more = draw(seconds);
      // The canvas shows the same picture again.
      if (photo.current) { URL.revokeObjectURL(photo.current); photo.current = null; setShot(null); }
      return more;
    });
    const start = () => { if (!gone && size) frames.start(); };
    wake.current = start;

    const move = (e: PointerEvent) => {
      pointer = { x: e.clientX, y: e.clientY };
      Object.assign(aim, aimAt(e.clientX, e.clientY));
      start();
    };
    const leave = () => { pointer = null; aim.x = aim.y = 0; start(); };
    const resize = new ResizeObserver(start);
    resize.observe(el);
    addEventListener("pointermove", move);
    document.documentElement.addEventListener("pointerleave", leave);
    still.addEventListener("change", start);
    return () => {
      gone = true;
      frames.stop();
      stopRolling();
      resize.disconnect();
      removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", leave);
      still.removeEventListener("change", start);
      if (leaving.current && size) {
        draw(0);
        rested.current = src;
        kept.set(src, { cam, aim, pointer, gaze, time: media instanceof HTMLVideoElement ? media.currentTime : 0 });
        el.toBlob((b) => { if (b) setShot((photo.current = URL.createObjectURL(b))); }, "image/jpeg", 0.92);
      }
      if (media instanceof HTMLVideoElement) { media.pause(); media.removeAttribute("src"); media.load(); }
      gl.deleteTexture(texture); gl.deleteBuffer(quad); gl.deleteProgram(program);
      // Only then: the same canvas may be set up again in every other case.
      if (leaving.current) gl.getExtension("WEBGL_lose_context")?.loseContext();
    };
  }, [src, video, released]);

  if (flat) {
    return video
      ? <Film src={src} className={`size-full object-cover ${className}`} />
      : <img src={src} alt="" className={`size-full object-cover ${className}`} />;
  }
  // Keyed by source: a new picture gets a fresh context and fades in.
  const back = rested.current === src;
  return (
    <>
      {!released && <canvas key={src} ref={canvas} className={`${back ? "" : "rise"} block size-full ${className}`} />}
      {shot && back && <img src={shot} alt="" className={`absolute inset-0 size-full ${className}`} />}
    </>
  );
}
