/**
 * The live wallpaper. A camera looks at the picture and turns toward the cursor, marked eyes
 * follow it, and anything around those eyes sits slightly nearer. Knows nothing about the
 * studio, so the desktop wallpaper window can mount this same component later.
 */
import { useEffect, useRef, useState } from "react";
import type { Eye } from "../lib/api";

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

/** `frozen` holds the camera and eyes straight ahead, for editing. */
export function Stage({ src, video, scene, frozen = false, className = "" }: { src: string; video: boolean; scene: Scene; frozen?: boolean; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef(scene);
  const wake = useRef(() => {});
  const [flat, setFlat] = useState(false); // fall back to a plain picture without WebGL
  const hold = useRef(frozen);
  live.current = scene;
  hold.current = frozen;
  useEffect(() => wake.current(), [scene, frozen]);

  useEffect(() => {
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
    let frame = 0, last = 0, gone = false;
    const aim = { x: 0, y: 0 }, cam = { x: 0, y: 0 };
    let pointer: { x: number; y: number } | null = null;
    const gaze = new Float32Array(MAX_EYES * 2);

    const media = video
      ? Object.assign(document.createElement("video"), { muted: true, loop: true, playsInline: true, autoplay: true })
      : new Image();
    media.crossOrigin = "anonymous";
    const upload = () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, media);
    const loaded = () => {
      if (gone) return;
      size = media instanceof HTMLVideoElement ? [media.videoWidth, media.videoHeight] : [media.naturalWidth, media.naturalHeight];
      upload();
      if (!video) gl.generateMipmap(gl.TEXTURE_2D);
      if (media instanceof HTMLVideoElement && !still.matches) void media.play().catch(() => {});
      start();
    };
    media.addEventListener(video ? "loadeddata" : "load", loaded);
    media.addEventListener("error", () => !gone && setFlat(true));
    media.src = src;

    const draw = (time: number) => {
      frame = 0;
      if (!size) return;
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height) return;
      // Drawing more pixels than the picture has adds cost and no detail, so stop a little above that.
      const zoomed = safeZoom(live.current.camera, box.width / box.height);
      const enough = Math.max(size[0] / box.width, size[1] / box.height) * zoomed * 1.15;
      const dpr = Math.min(devicePixelRatio, 2, Math.max(0.75, enough));
      const w = Math.round(box.width * dpr), h = Math.round(box.height * dpr);
      if (el.width !== w || el.height !== h) { el.width = w; el.height = h; }
      const s = live.current, eyes = s.eyes.slice(0, MAX_EYES);
      const amount = still.matches ? 0 : s.camera;
      const zoom = safeZoom(s.camera, w / h);

      const dt = Math.min((time - last) / 1000 || 0.016, 0.05);
      last = time;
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
      if (moving > 0.0004 || (video && !still.matches)) start();
    };
    const start = () => { if (!frame && !gone && !document.hidden) frame = requestAnimationFrame(draw); };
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
    document.addEventListener("visibilitychange", start);
    still.addEventListener("change", start);
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      resize.disconnect();
      removeEventListener("pointermove", move);
      document.documentElement.removeEventListener("pointerleave", leave);
      document.removeEventListener("visibilitychange", start);
      still.removeEventListener("change", start);
      if (media instanceof HTMLVideoElement) { media.pause(); media.removeAttribute("src"); media.load(); }
      gl.deleteTexture(texture); gl.deleteBuffer(quad); gl.deleteProgram(program);
    };
  }, [src, video]);

  if (flat) {
    return video
      ? <video src={src} muted loop autoPlay playsInline className={`size-full object-cover ${className}`} />
      : <img src={src} alt="" className={`size-full object-cover ${className}`} />;
  }
  // Keyed by source: a new picture gets a fresh context and fades in.
  return <canvas key={src} ref={canvas} className={`rise block size-full ${className}`} />;
}
