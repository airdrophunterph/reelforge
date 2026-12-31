"use client";
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Icon } from "../../ui";
import type { Player } from "./player";

/** The moment on screen, for the few parts that change with every frame. */
export function useTime(p: Player) { const sub = useCallback((f: () => void) => p.on(f), [p]); const t = useSyncExternalStore(sub, () => p.shown, () => 0); const playing = useSyncExternalStore(sub, () => p.playing, () => false); return { t, playing }; }
/** A setting with a slider and a box to type an exact number in. */
export function Dial({ label, value, min, max, step = 0.01, unit = "", by = 1, onChange }: { label: string; value: number; min: number; max: number; step?: number; unit?: string; by?: number; onChange: (n: number) => void }) {
  const show = Math.round(value * by * 100) / 100; const [typed, setTyped] = useState<string | null>(null); const done = () => { if (typed !== null && typed.trim() && Number.isFinite(Number(typed))) onChange(Math.min(max, Math.max(min, Number(typed) / by))); setTyped(null); };
  return <div className="st-dial"><span>{label}</span><input type="range" className="range" aria-label={label} aria-valuetext={`${show}${unit}`} min={min} max={max} step={step} value={Math.min(max, Math.max(min, value))} onChange={(e) => onChange(Number(e.target.value))} /><span className="st-num"><input className="bare num" inputMode="decimal" aria-label={`${label}, exact`} value={typed ?? String(show)} onFocus={(e) => e.target.select()} onChange={(e) => setTyped(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); done(); e.currentTarget.select(); } if (e.key === "Escape") setTyped(null); }} />{unit}</span></div>;
}
export const Part = ({ title, children, open = true }: { title: string; children: ReactNode; open?: boolean }) => <details className="st-part" open={open}><summary>{title}<Icon n="down" size={16} /></summary><div>{children}</div></details>;
export const Toggle = ({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) => <label className="st-toggle"><input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />{label}</label>;
const COLORS = [["#ffffff", "White"], ["#111111", "Black"], ["#ffe600", "Yellow"], ["#ff3b30", "Red"], ["#34c759", "Green"], ["#3b82f6", "Blue"], ["#ff5fa2", "Pink"]] as const;
export function Colors({ label, value, none, onChange }: { label: string; value: string; none?: string; onChange: (c: string) => void }) {
  return <div role="group" aria-label={label} className="st-colors"><span>{label}</span><div>{none && <button type="button" aria-pressed={!value} onClick={() => onChange("")} className="st-none">{none}</button>}{COLORS.map(([c, n]) => <button type="button" key={c} aria-label={n} title={n} aria-pressed={value.toLowerCase() === c} style={{ background: c }} onClick={() => onChange(c)} />)}<label title="Any colour"><span className="sr-only">Any colour</span><input type="color" value={/^#[0-9a-f]{6}/i.test(value) ? value.slice(0, 7) : "#ffffff"} onChange={(e) => onChange(e.target.value)} /></label></div></div>;
}
/** True while the browser is narrower than `w`. */
export function useNarrow(w: number) { const [n, set] = useState(false); useEffect(() => { const m = matchMedia(`(max-width: ${w - 0.02}px)`); const f = () => set(m.matches); f(); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, [w]); return n; }
