import { useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type ReactNode } from "react";

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(" ");

const looks = {
  primary: "bg-accent text-on-accent hover:brightness-110 font-bold",
  solid: "bg-raised text-ink hover:bg-line",
  quiet: "text-muted hover:text-ink hover:bg-raised",
};

export function Button({ look = "solid", icon, className, children, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { look?: keyof typeof looks; icon?: ReactNode }) {
  return (
    <button type="button" {...rest} className={cx(
      "inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-ui px-3.5 whitespace-nowrap transition-[background-color,color,filter,transform] duration-150 active:translate-y-px disabled:pointer-events-none disabled:opacity-45",
      looks[look], className)}>
      {icon}{children}
    </button>
  );
}

export function IconButton({ label, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" aria-label={label} title={label} {...rest} className={cx(
      "grid size-8 shrink-0 place-items-center rounded-ui text-muted transition-colors hover:bg-raised hover:text-ink disabled:pointer-events-none disabled:opacity-40", className)}>
      {children}
    </button>
  );
}

export function Slider({ label, name, value, min, max, step = 0.01, show, onChange }: {
  label: string; name?: string; value: number; min: number; max: number; step?: number; show?: (v: number) => string; onChange: (v: number) => void;
}) {
  const fill = { "--fill": `${((value - min) / (max - min)) * 100}%` } as CSSProperties;
  return (
    <label className="block">
      <span className="flex justify-between gap-3"><span>{label}</span><span className="text-muted [font-variant-numeric:lining-nums_tabular-nums]">{show ? show(value) : value}</span></span>
      <input type="range" aria-label={name} style={fill} {...{ min, max, step, value }} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

export function Toggle({ label, name, checked, onChange }: { label: string; name?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-label={name} aria-checked={checked} onClick={() => onChange(!checked)} className="group flex w-full items-center justify-between gap-3 py-1 text-left">
      {label}
      <span className={cx("flex h-5 w-9 shrink-0 items-center rounded-[min(var(--radius),10px)] p-0.5 transition-colors", checked ? "bg-accent" : "bg-line")}>
        <span className={cx("size-4 rounded-[min(var(--radius),8px)] transition-transform", checked ? "translate-x-4 bg-on-accent" : "bg-ink")} />
      </span>
    </button>
  );
}

export function Choice<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-0.5 rounded-ui bg-ground p-0.5">
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}
          className={cx("h-8 flex-1 rounded-[calc(var(--radius)*0.8)] px-2.5 whitespace-nowrap transition-colors",
            o.value === value ? "bg-raised text-ink" : "text-muted hover:text-ink")}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Group({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-b border-line/60 px-5 py-5 last:border-0">
      <div className="mb-3 flex min-h-8 items-center justify-between gap-2">
        <h2 className="text-xl">{title}</h2>{aside}
      </div>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

/** Text that becomes a field when edited. Enter keeps the change, Escape drops it. */
export function EditableName({ value, onChange, className }: { value: string; onChange: (v: string) => void; className?: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <input aria-label="Name" value={draft} maxLength={60} onChange={(e) => setDraft(e.target.value)}
      onBlur={() => (draft.trim() ? draft !== value && onChange(draft) : setDraft(value))}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") { setDraft(value); requestAnimationFrame(() => (document.activeElement as HTMLElement)?.blur()); }
      }}
      className={cx("display w-full min-w-0 truncate rounded-ui bg-transparent hover:bg-raised/60 focus:bg-raised", className)} />
  );
}

export function Confirm({ title, body, action, onConfirm, onClose }: {
  title: string; body: string; action: string; onConfirm: () => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} onClose={onClose} className="rise w-[400px] rounded-ui border border-line bg-panel p-6 text-ink">
      <h2 className="text-2xl">{title}</h2>
      <p className="mt-2 mb-6 text-muted">{body}</p>
      <div className="flex justify-end gap-2">
        <Button onClick={() => ref.current?.close()}>Cancel</Button>
        <Button look="primary" onClick={() => { onConfirm(); ref.current?.close(); }}>{action}</Button>
      </div>
    </dialog>
  );
}

export function Busy({ label }: { label: string }) {
  return (
    <div role="status" className="w-56">
      <p className="mb-2 truncate">{label}</p>
      <div className="h-1 overflow-hidden rounded-full bg-line"><div className="sweep h-full w-1/3 bg-accent" /></div>
    </div>
  );
}

/** A window over the page. Escape and a click outside close it. */
export function Modal({ title, width = 560, onClose, children, footer }: { title: string; width?: number; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} aria-label={title} onClose={onClose} onPointerDown={(e) => { if (e.target === ref.current) ref.current?.close(); }} style={{ width }}
      className="rise max-h-[86vh] max-w-[92vw] overflow-hidden rounded-ui border border-line bg-panel p-0 text-ink">
      <div className="flex max-h-[86vh] flex-col">
        <h2 className="px-6 pt-5 pb-3 text-2xl">{title}</h2>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 pb-5">{children}</div>
        {footer && <div className="flex items-center gap-2 border-t border-line/60 px-6 py-4">{footer}</div>}
      </div>
    </dialog>
  );
}

/** Buttons that stay pressed, any number of them. */
export function Chips({ label, options, value, onChange }: { label: string; options: string[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const on = value.includes(o);
        return <button key={o} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== o) : [...value, o])}
          className={cx("rounded-ui border px-2.5 py-1 transition-colors", on ? "border-accent bg-raised text-ink" : "border-line text-muted hover:text-ink")}>{o}</button>;
      })}
    </div>
  );
}

export const field = "w-full rounded-ui border border-line bg-ground px-3 placeholder:text-muted";
