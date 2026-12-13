import { useEffect, useRef, type CSSProperties } from "react";
import { onPhase, phaseOf, usePhase, type Phase } from "../power/power";

/** A looping video that stops decoding while it can't be seen, and lets go of the file after a long rest. */
export function Film({ src, className, style }: { src: string; className?: string; style?: CSSProperties }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current!;
    let time = 0;
    const follow = (now: Phase) => {
      if (now === "live") {
        if (!el.getAttribute("src")) {
          el.src = src;
          el.addEventListener("loadedmetadata", () => { el.currentTime = time; }, { once: true });
        }
        void el.play().catch(() => {});
        return;
      }
      el.pause();
      if (now !== "released" || !el.videoWidth) return;
      time = el.currentTime;
      const c = Object.assign(document.createElement("canvas"), { width: el.videoWidth, height: el.videoHeight });
      c.getContext("2d")!.drawImage(el, 0, 0);
      // PNG, because some videos have a see-through background.
      try { el.poster = c.toDataURL("image/png"); } catch { return; }
      el.removeAttribute("src");
      el.load();
    };
    el.src = src;
    follow(phaseOf("video"));
    const stop = onPhase("video", follow);
    return () => { stop(); el.pause(); el.removeAttribute("src"); el.load(); };
  }, [src]);
  return <video ref={ref} muted loop playsInline crossOrigin="anonymous" preload="auto" className={className} style={style} />;
}

/** An animated picture. While it rests, its current frame takes its place, because an image can't be paused. */
export function Gif({ src, className, style }: { src: string; className?: string; style?: CSSProperties }) {
  const img = useRef<HTMLImageElement>(null), held = useRef<HTMLCanvasElement>(null);
  const live = usePhase("video") === "live";
  useEffect(() => {
    if (live) return;
    const el = img.current!, c = held.current!;
    const hold = () => {
      Object.assign(c, { width: el.naturalWidth, height: el.naturalHeight });
      c.getContext("2d")!.drawImage(el, 0, 0);
      c.style.display = "block";
      el.style.display = "none"; // an image that isn't laid out doesn't advance
    };
    if (el.complete && el.naturalWidth) hold(); else el.addEventListener("load", hold);
    return () => { el.removeEventListener("load", hold); el.style.display = ""; c.style.display = "none"; c.width = c.height = 0; };
  }, [live, src]);
  return (
    <>
      <img ref={img} src={src} alt="" draggable={false} className={className} style={style} />
      <canvas ref={held} width={0} height={0} className={className} style={{ ...style, display: "none" }} />
    </>
  );
}
