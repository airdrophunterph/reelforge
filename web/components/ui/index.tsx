"use client";
import { useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import Icon, { Spinner, type IconName } from "./Icon";
export { default as Icon, Spinner } from "./Icon";

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { look?: "mark" | "ink" | "plain" | "quiet" | "bad"; icon?: IconName; busy?: boolean; big?: boolean };
export function Button({ look = "plain", icon, busy, big, className = "", children, disabled, type = "button", ...p }: BtnProps) {
  return <button type={type} {...p} disabled={disabled || busy} aria-busy={busy || undefined} className={`btn ${look === "plain" ? "" : "btn-" + look} ${big ? "btn-big" : ""} ${children ? "" : "btn-icon"} ${className}`}>{busy ? <Spinner /> : icon && <Icon n={icon} />}{children}</button>;
}
/** An icon on its own always needs a name, for screen readers and as a tooltip. */
export const IconButton = ({ label, ...p }: Omit<BtnProps, "children"> & { label: string; icon: IconName }) => <Button look="quiet" {...p} aria-label={label} title={label} />;

type FieldBase = { label: string; hint?: ReactNode; error?: string; hideLabel?: boolean; wrap?: string };
function Field({ label, hint, error, hideLabel, wrap = "", id, children }: FieldBase & { id: string; children: (a: { id: string; "aria-invalid"?: true; "aria-describedby"?: string }) => ReactNode }) {
  const d = [error && id + "-e", hint && id + "-h"].filter(Boolean).join(" ") || undefined;
  return (
    <div className={wrap}>
      <label htmlFor={id} className={hideLabel ? "sr-only" : "mb-1.5 block text-[15px] font-medium leading-snug"}>{label}</label>
      {children({ id, "aria-invalid": error ? true : undefined, "aria-describedby": d })}
      {error && <p id={id + "-e"} className="t-small mt-1.5 flex gap-1.5 font-medium text-bad"><Icon n="warn" size={16} />{error}</p>}
      {hint && <p id={id + "-h"} className="t-small mt-1.5 text-soft">{hint}</p>}
    </div>
  );
}
export function Input({ label, hint, error, hideLabel, wrap, className = "", ...p }: FieldBase & InputHTMLAttributes<HTMLInputElement>) {
  const auto = useId(); return <Field {...{ label, hint, error, hideLabel, wrap }} id={p.id ?? auto}>{(a) => <input {...p} {...a} className={`field ${className}`} />}</Field>;
}
export function Textarea({ label, hint, error, hideLabel, wrap, className = "", ...p }: FieldBase & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const auto = useId(); return <Field {...{ label, hint, error, hideLabel, wrap }} id={p.id ?? auto}>{(a) => <textarea {...p} {...a} className={`field ${className}`} />}</Field>;
}
export type Option = readonly [value: string, label: string, disabled?: boolean];
export function Select({ label, hint, error, hideLabel, wrap, options, className = "", ...p }: FieldBase & Omit<SelectHTMLAttributes<HTMLSelectElement>, "children"> & { options: readonly Option[] }) {
  const auto = useId(); const has = options.some((o) => o[0] === p.value);
  return <Field {...{ label, hint, error, hideLabel, wrap }} id={p.id ?? auto}>{(a) => <select {...p} {...a} className={`field ${className}`}>{!has && p.value !== undefined && <option value={String(p.value)}>{String(p.value) || "Choose…"}</option>}{options.map(([v, l, off]) => <option key={v} value={v} disabled={off}>{l}</option>)}</select>}</Field>;
}
export function Range({ label, value, show, onChange, ...p }: { label: string; value: number; show: string; onChange: (n: number) => void; min: number; max: number; step: number }) {
  const id = useId();
  return <div><div className="flex justify-between text-[15px]"><label htmlFor={id} className="font-medium">{label}</label><span className="text-soft">{show}</span></div><input id={id} type="range" className="range" value={value} aria-valuetext={show} onChange={(e) => onChange(Number(e.target.value))} {...p} /></div>;
}
export function Segmented({ label, value, options, onChange, className = "" }: { label: string; value: string; options: readonly Option[]; onChange: (v: string) => void; className?: string }) {
  const name = useId();
  return <div role="radiogroup" aria-label={label} className={`seg ${className}`}>{options.map(([v, l]) => <label key={v}><input type="radio" name={name} className="absolute inset-0 cursor-pointer opacity-0" checked={value === v} onChange={() => onChange(v)} />{l}</label>)}</div>;
}

/** A native dialog: centred on larger screens, a sheet from the bottom on phones. Focus, Escape and the backdrop come from the browser. */
export function Dialog({ title, onClose, children, foot, width = 460, full, hideTitle, locked }: { title: string; onClose: () => void; children: ReactNode; foot?: ReactNode; width?: number; full?: boolean; hideTitle?: boolean; locked?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null); const id = useId();
  useEffect(() => {
    const d = ref.current!; const from = document.activeElement as HTMLElement | null; if (!d.open) d.showModal();
    (d.querySelector<HTMLElement>("[data-first]") ?? d).focus({ preventScroll: true });
    const y = document.documentElement.style.overflow; document.documentElement.style.overflow = "hidden";
    return () => { document.documentElement.style.overflow = y; if (d.open) d.close(); if (from?.isConnected) from.focus({ preventScroll: true }); };
  }, []);
  return (
    <dialog ref={ref} tabIndex={-1} aria-labelledby={id} data-full={full || undefined} style={{ "--w": width + "px" } as React.CSSProperties} className="outline-none"
      onCancel={(e) => { if (e.target !== ref.current) return; e.preventDefault(); if (!locked) onClose(); }} onMouseDown={(e) => { if (e.target === ref.current && !locked) onClose(); }} onKeyDown={(e) => e.stopPropagation()}>
      <div className="flex min-h-0 flex-1 flex-col">
        <div className={`flex items-center gap-3 py-3 pr-3 pl-5 md:pl-6 ${hideTitle ? "sr-only" : ""}`}><h2 id={id} className="t-head flex-1">{title}</h2>{!locked && <IconButton icon="x" label="Close" onClick={onClose} />}</div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5 md:px-6 md:pb-6">{children}</div>
        {foot && <div className="safe-b flex flex-col-reverse gap-2 border-t border-line px-5 pt-3 md:flex-row md:justify-end md:px-6">{foot}</div>}
      </div>
    </dialog>
  );
}

export function Notice({ kind = "warn", title, children, action }: { kind?: "warn" | "bad" | "good"; title: string; children?: ReactNode; action?: ReactNode }) {
  const c = { warn: "text-warn", bad: "text-bad", good: "text-good" }[kind];
  return <div role={kind === "bad" ? "alert" : "status"} className="flex flex-wrap items-start gap-x-4 gap-y-3 rounded-ctl border border-edge bg-sheet p-4"><Icon n={kind === "good" ? "check" : "warn"} className={`mt-0.5 ${c}`} /><div className="min-w-0 flex-1 basis-52"><p className="font-semibold">{title}</p>{children && <div className="mt-0.5 break-words text-soft">{children}</div>}</div>{action}</div>;
}
export const Empty = ({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) => <div className="max-w-md py-10"><h2 className="t-head">{title}</h2><p className="mt-2 text-soft">{children}</p>{action && <div className="mt-5 flex flex-wrap gap-2">{action}</div>}</div>;
export function Progress({ value, label }: { value: number; label: string }) {
  const v = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return <div role="progressbar" aria-label={label} aria-valuenow={v} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-media bg-well ring-1 ring-inset ring-line"><div className="h-full border-r-2 border-ink bg-mark transition-[width] duration-500" style={{ width: `${v}%` }} /></div>;
}
export const Skeleton = ({ rows = 3, className = "h-16" }: { rows?: number; className?: string }) => <div role="status" className="space-y-3"><span className="sr-only">Loading…</span>{Array.from({ length: rows }, (_, i) => <div key={i} className={`skeleton ${className}`} />)}</div>;
export const Kbd = ({ children }: { children: ReactNode }) => <kbd className="t-small rounded-ctl border border-line px-1.5 font-sans text-soft">{children}</kbd>;
