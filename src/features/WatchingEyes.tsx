import { useEffect, useRef } from "react";

/** First-run greeting, and a hint of what marked eyes will do: two eyes that follow the cursor. */
export function WatchingEyes() {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const look = (e: PointerEvent) => {
      for (const iris of ref.current?.querySelectorAll<SVGGElement>("g") ?? []) {
        const r = (iris.parentNode as SVGElement).getBoundingClientRect();
        const left = iris.dataset.side === "left";
        const dx = e.clientX - (r.left + r.width * (left ? 0.25 : 0.75)), dy = e.clientY - (r.top + r.height / 2);
        const len = Math.hypot(dx, dy) || 1, pull = Math.min(1, len / 180);
        iris.style.transform = `translate(${(dx / len) * pull * 30}px, ${(dy / len) * pull * 40}px)`;
      }
    };
    addEventListener("pointermove", look);
    return () => removeEventListener("pointermove", look);
  }, []);
  return (
    <svg ref={ref} viewBox="0 0 400 240" aria-hidden className="w-[min(42vw,540px)] shrink-0">
      {[{ x: 100, side: "left" }, { x: 300, side: "right" }].map(({ x, side }) => (
        <ellipse key={side} cx={x} cy="120" rx="88" ry="108" fill="var(--panel)" />
      ))}
      {[{ x: 100, side: "left" }, { x: 300, side: "right" }].map(({ x, side }) => (
        <g key={side} data-side={side} className="transition-transform duration-150 ease-out">
          <ellipse cx={x} cy="120" rx="46" ry="58" fill="var(--accent)" />
          <ellipse cx={x} cy="120" rx="22" ry="30" fill="var(--ink)" />
          <circle cx={x + 17} cy="96" r="11" fill="var(--panel)" />
        </g>
      ))}
    </svg>
  );
}
