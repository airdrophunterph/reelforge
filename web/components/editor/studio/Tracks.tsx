"use client";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as P, type ReactNode } from "react";
import { fileUrl } from "@/lib/api";
import { Icon, IconButton } from "../../ui";
import type { IconName } from "../../ui/Icon";
import { useTime } from "./bits";
import { captionsOf, edges, end, FPS, isMain, length, main, markSpan, mediaOf, q, snap, uid, type Caption, type Item, type Timeline, type Track } from "./timeline";
import type { Studio } from "./useStudio";

const HEAD = 104, REACH = 8; const TALL: Record<string, number> = { main: 60, over: 44, text: 32, audio: 44 }; const KIND: Record<string, [string, IconName]> = { main: ["Main", "film"], over: ["Overlay", "looks"], text: ["Text", "text"], audio: ["Sound", "music"] };
const STEPS = [1 / FPS, 5 / FPS, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
export const stamp = (t: number) => { const f = Math.round(t * FPS); const s = Math.floor(f / FPS); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}.${String(f % FPS).padStart(2, "0")}`; };
const loud = new Map<string, number[] | "wait">();
/** Loudness of an imported file, fetched once. */
function usePeaks(file?: string) { const [, more] = useState(0); useEffect(() => { if (!file || loud.has(file)) return; loud.set(file, "wait"); fetch(fileUrl(file)).then((r) => (r.ok ? r.json() : [])).then((l) => { loud.set(file, Array.isArray(l) ? l : []); more((n) => n + 1); }, () => { loud.delete(file); }); }, [file]); const l = file ? loud.get(file) : undefined; return l === "wait" ? undefined : l; }

function Wave({ peaks, i, px, from, to, total }: { peaks: number[]; i: Item; px: number; from: number; to: number; total: number }) {
  const d = useMemo(() => { const n = Math.max(2, Math.round((to - from) / 2)); let up = ""; const dn: string[] = []; for (let k = 0; k <= n; k++) { const x = from + ((to - from) * k) / n; let s = i.in + (x / px) * i.speed; if (i.loop && total) s %= total; const a = Math.floor(s * 20), b = Math.max(a + 1, Math.floor((s + (((to - from) / n) / px) * i.speed) * 20)); let m = 0; for (let z = a; z < b; z++) m = Math.max(m, peaks[z] ?? 0); const h = Math.max(0.03, Math.min(1, m * 1.3)) * 48; up += `${k ? "L" : "M"}${x.toFixed(1)} ${50 - h}`; dn.unshift(`L${x.toFixed(1)} ${50 + h}`); } return up + dn.join("") + "Z"; }, [peaks, i.in, i.speed, i.loop, px, from, to, total]);
  return <svg className="st-wave" aria-hidden="true" preserveAspectRatio="none" viewBox={`0 0 ${Math.max(1, i.dur * px)} 100`}><path d={d} /></svg>;
}
function Film({ s, i, px, tall, from, to }: { s: Studio; i: Item; px: number; tall: number; from: number; to: number }) {
  const m = mediaOf(s.tl!, i), a = i.kind === "scene" ? s.assets.scenes[i.src!] : undefined; const strip = a?.strip ?? m?.strip; if (!strip) return null; const w = Math.max(18, tall * (a ? s.assets.w / s.assets.h : m!.w / Math.max(1, m!.h))); const seconds = a?.seconds ?? m!.seconds; const n = i.kind === "image" ? 1 : Math.max(1, Math.min(120, Math.ceil(seconds))); const out = [];
  for (let k = Math.max(0, Math.floor(from / w)); k * w < to; k++) { const t = i.in + (((k + 0.5) * w) / px) * i.speed; const z = i.kind === "image" ? 0 : Math.min(n - 1, Math.max(0, Math.floor((t / seconds) * n))); out.push(<span key={k} style={{ left: k * w, width: w, backgroundImage: `url("${fileUrl(strip)}")`, backgroundSize: `${n * w}px 100%`, backgroundPosition: `${-z * w}px 0` }} />); }
  return <span className="st-film" aria-hidden="true">{out}</span>;
}
const nameOf = (s: Studio, i: Item) => (i.kind === "text" ? i.text!.text : i.kind === "scene" ? `Scene ${s.st.scenes.findIndex((x) => x.id === i.src) + 1}` : (mediaOf(s.tl!, i)?.name ?? "File"));

type Drag = { id: string; mode: "move" | "left" | "right"; x: number; y: number; base: Timeline; item: Item; moved: boolean };
function Clip({ s, i, px, tall, view, on, grab }: { s: Studio; i: Item; px: number; tall: number; view: [number, number]; on: boolean; grab: (e: P, i: Item, mode: Drag["mode"]) => void }) {
  const left = i.at * px, wide = i.dur * px; const from = Math.max(0, view[0] - left - 200), to = Math.min(wide, view[1] - left + 200); const seen = to > from; const media = mediaOf(s.tl!, i); const file = usePeaks(seen && i.kind !== "scene" ? media?.peaks : undefined); const peaks = i.kind === "scene" ? s.assets.scenes[i.src!]?.peaks : file; const name = nameOf(s, i); const drawing = i.kind === "scene" && s.job && s.drawing.current.has(i.src!);
  return (
    <div className={`st-clip st-${i.kind}`} data-on={on || undefined} style={{ left, width: Math.max(4, wide), height: tall }}>
      <button type="button" data-clip={i.id} aria-pressed={on} aria-label={`${name}, from ${stamp(i.at)}, ${i.dur.toFixed(1)} seconds`} className="st-body" onPointerDown={(e) => grab(e, i, "move")} onClick={(e) => { if (!e.detail) s.select({ kind: "item", id: i.id }); }} onDoubleClick={() => s.player.seek(i.at)}>
        {seen && i.kind !== "audio" && i.kind !== "text" && <Film s={s} i={i} px={px} tall={tall} from={from} to={to} />}{seen && peaks && peaks.length > 0 && <Wave peaks={peaks} i={i} px={px} from={from} to={to} total={media?.seconds ?? 0} />}
        <span className="st-name">{drawing ? "Drawing the new version" : name}{i.speed !== 1 ? `, ${i.speed}x` : ""}</span>
      </button>
      {i.trans && <span className="st-trans" title={`Transition: ${i.trans.type}`} style={{ width: Math.max(10, i.trans.dur * px) }} />}{on && i.keys?.map((k) => <button type="button" key={k.t} className="st-key" style={{ left: k.t * px }} aria-label={`Keyframe at ${stamp(i.at + k.t)}`} onClick={() => s.player.seek(i.at + k.t)} />)}
      <span className="st-edge" data-side="l" onPointerDown={(e) => grab(e, i, "left")} /><span className="st-edge" data-side="r" onPointerDown={(e) => grab(e, i, "right")} />
    </div>
  );
}

function Head({ s, t, n }: { s: Studio; t: Track; n: number }) {
  const [name, icon] = KIND[t.kind]; const full = n > 1 ? `${name} ${n}` : name; const set = (c: object) => s.run({ op: "setTrack", id: t.id, ...c }); const soundy = t.kind === "main" || t.kind === "audio";
  return <div className="st-head" style={{ height: TALL[t.kind] }}><span className="st-kind"><Icon n={icon} size={16} />{full}</span><span className="flex">{soundy ? <button type="button" aria-pressed={!!t.muted} aria-label={`Mute ${full}`} title="Mute" onClick={() => set({ muted: !t.muted })}><Icon n={t.muted ? "mute" : "sound"} size={16} /></button> : null}{t.kind !== "audio" ? <button type="button" aria-pressed={!!t.hidden} aria-label={`Hide ${full}`} title="Hide" onClick={() => set({ hidden: !t.hidden })}><Icon n={t.hidden ? "noeye" : "eye"} size={16} /></button> : null}<button type="button" aria-pressed={!!t.locked} aria-label={`Lock ${full}`} title="Lock" onClick={() => set({ locked: !t.locked })}><Icon n={t.locked ? "lock" : "unlock"} size={16} /></button></span></div>;
}

function Ruler({ px, view, total }: { px: number; view: [number, number]; total: number }) {
  const step = STEPS.find((x) => x * px >= 64) ?? 600; const l = []; for (let k = Math.max(0, Math.floor(view[0] / px / step)); k * step <= Math.min(total + 30, view[1] / px + step); k++) l.push(k * step);
  return <>{l.map((t) => <span key={t} className="st-tick num" style={{ left: t * px }}>{step < 1 ? stamp(t) : `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, "0")}`}</span>)}</>;
}

export default function Tracks({ s, range, onRange, children }: { s: Studio; range: boolean; onRange: () => void; children?: ReactNode }) {
  const tl = s.tl!; const { player } = s; const total = length(tl); const box = useRef<HTMLDivElement>(null); const head = useRef<HTMLDivElement>(null); const [px, setPx] = useState(60); const [view, setView] = useState<[number, number]>([0, 1200]); const [sticky, setSticky] = useState(true); const [line, setLine] = useState<number | null>(null); const [span, setSpan] = useState<[number, number] | null>(null); const drag = useRef<Drag | null>(null); const undoDrag = useRef<() => void>(() => {}); const keepAt = useRef<{ t: number; x: number } | null>(null); const auto = useRef(false);
  const look = useCallback(() => { const b = box.current; if (b) setView([b.scrollLeft, b.scrollLeft + b.clientWidth]); }, []); const room = () => (box.current?.clientWidth ?? 800) - HEAD - 32; const fitAll = useCallback(() => { setPx(Math.min(300, Math.max(0.5, room() / Math.max(1, total)))); box.current?.scrollTo({ left: 0 }); }, [total]);
  useEffect(() => { if (!auto.current && total) { auto.current = true; fitAll(); } }, [total, fitAll]); useEffect(() => { const o = new ResizeObserver(look); o.observe(box.current!); return () => o.disconnect(); }, [look]);
  /** Zooms while the moment under the pointer, or the playhead, stays where it is. */
  const zoom = useCallback((k: number, clientX?: number) => { const b = box.current!; const r = b.getBoundingClientRect(); setPx((p) => { const x = clientX === undefined ? Math.min(b.clientWidth - HEAD, Math.max(0, player.t * p - b.scrollLeft)) : clientX - r.left - HEAD; keepAt.current = { t: (b.scrollLeft + x) / p, x }; return Math.min(600, Math.max(0.5, p * k)); }); }, [player]);
  useLayoutEffect(() => { const k = keepAt.current; if (k && box.current) { box.current.scrollLeft = k.t * px - k.x; keepAt.current = null; } look(); }, [px, look]);
  useEffect(() => { const b = box.current!; const f = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); zoom(Math.exp(-e.deltaY * 0.01), e.clientX); }; b.addEventListener("wheel", f, { passive: false }); return () => b.removeEventListener("wheel", f); }, [zoom]);
  useEffect(() => { const f = () => { const x = player.t * px; if (head.current) head.current.style.transform = `translateX(${x}px)`; const b = box.current; if (head.current && b) head.current.style.opacity = x < b.scrollLeft - 1 ? "0" : ""; if (b && player.playing) { const w = b.clientWidth - HEAD; if (x > b.scrollLeft + w * 0.92 || x < b.scrollLeft) b.scrollLeft = Math.max(0, x - w * 0.15); } }; f(); return player.on(f); }, [player, px]);
  const time = (clientX: number) => { const b = box.current!; return Math.max(0, (clientX - b.getBoundingClientRect().left - HEAD + b.scrollLeft) / px); };

  /** Follows one pointer until it lets go, wherever it is: a clip that changes places loses its hold on the pointer. Escape puts everything back. */
  const track = (e: P, move: (e: PointerEvent) => void, done: (ok: boolean) => void) => {
    const el = e.currentTarget as HTMLElement; try { el.setPointerCapture(e.pointerId); } catch { /* it already let go */ } const stop = (ok: boolean) => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", no); removeEventListener("keydown", esc, true); setLine(null); done(ok); }; const up = () => stop(true), no = () => stop(false); const esc = (k: KeyboardEvent) => { if (k.key === "Escape") { k.preventDefault(); k.stopPropagation(); stop(false); } };
    addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", no); addEventListener("keydown", esc, true); undoDrag.current = no;
  };
  useEffect(() => () => undoDrag.current(), []);
  const grab = (e: P, item: Item, mode: Drag["mode"]) => {
    if (e.button) return; e.stopPropagation(); s.select({ kind: "item", id: item.id }); if (tl.tracks.find((t) => t.id === item.track)?.locked) return; const d: Drag = (drag.current = { id: item.id, mode, x: e.clientX, y: e.clientY, base: tl, item, moved: false }); let last: Parameters<Studio["settle"]>[0] = null; const spots = sticky ? edges(tl, item.id, player.t) : []; const on = isMain(tl, item); const line0 = box.current!.scrollLeft; // where it stood when the drag began
    track(e, (m) => {
      if (!d.moved && Math.hypot(m.clientX - d.x, m.clientY - d.y) < 4) return; d.moved = true; const by = (m.clientX - d.x + box.current!.scrollLeft - line0) / px; const near = (t: number) => (sticky && !m.altKey ? snap(t, spots, REACH / px) : null);
      if (mode === "move") {
        const row = document.elementsFromPoint(m.clientX, m.clientY).find((x) => (x as HTMLElement).dataset?.track) as HTMLElement | undefined; const to = row?.dataset.track; const kind = tl.tracks.find((t) => t.id === to)?.kind; const own = tl.tracks.find((t) => t.id === item.track)!.kind; const seen = item.kind !== "text" && item.kind !== "audio"; const ok = kind === own || (seen && (kind === "main" || kind === "over"));
        if ((ok ? kind : own) === "main") { setLine(null); last = [{ op: "moveClip", id: item.id, at: time(m.clientX), track: "main" }]; } else { let at = Math.max(0, (on ? time(m.clientX) - item.dur / 2 : item.at + by)); const a = near(at), b = near(at + item.dur); const hit = a !== null && (b === null || Math.abs(a - at) <= Math.abs(b - at - item.dur)) ? a : b !== null ? b - item.dur : null; if (hit !== null) at = Math.max(0, hit); setLine(hit === null ? null : hit === a ? a : b); last = [{ op: "moveClip", id: item.id, at, track: ok ? to : item.track }]; }
      } else { let t = (mode === "left" ? item.at : end(item)) + by; const hit = near(t); if (hit !== null) t = hit; setLine(hit); t = mode === "left" ? Math.min(t, end(item) - 3 / FPS) : Math.max(t, item.at + 3 / FPS); last = [{ op: "trimClip", id: item.id, [mode === "left" ? "start" : "end"]: q(t) }]; }
      s.preview(last);
    }, (ok) => { drag.current = null; s.settle(ok && d.moved ? last : null); });
  };
  const scrub = (e: P) => {
    if (e.button) return; const was = player.playing; player.pause(); if (range) { const a = q(time(e.clientX)); let b = a; setSpan([a, a]); track(e, (m) => { b = q(Math.min(total, time(m.clientX))); setSpan([Math.min(a, b), Math.max(a, b)]); }, (ok) => { setSpan(null); onRange(); if (ok && Math.abs(b - a) >= 0.1) { const id = uid(); s.run({ op: "addMark", mark: { id, kind: "range", at: Math.min(a, b), until: Math.max(a, b), x: 0, y: 0, w: 1, h: 1, note: "" } }); s.select({ kind: "mark", id }); player.seek(Math.min(a, b)); } }); return; }
    const spots = edges(tl, undefined, 0); const go = (x: number, alt: boolean) => { const t = Math.min(total, time(x)); const h = sticky && !alt ? snap(t, spots, 5 / px) : null; player.seek(h ?? q(t)); }; go(e.clientX, e.altKey); track(e, (m) => go(m.clientX, m.altKey), () => { if (was) player.play(); });
  };
  const rows = [...tl.tracks.filter((t) => t.kind === "text").reverse(), ...tl.tracks.filter((t) => t.kind === "over").reverse(), ...tl.tracks.filter((t) => t.kind === "main"), ...tl.tracks.filter((t) => t.kind === "audio")]; const caps = s.st.subtitles.style === "none" ? [] : captionsOf(tl, s.assets); const wide = Math.max(total * px + 240, view[1] - view[0] - HEAD);
  const nth = (t: Track) => tl.tracks.filter((x) => x.kind === t.kind).indexOf(t) + 1; const inView = (a: number, b: number) => b * px > view[0] - 200 && a * px < view[1] + 200;
  return (
    <section aria-label="Timeline" className="st-time">
      <div className="st-bar">
        <IconButton icon="cut" label="Split at the playhead (S)" onClick={() => s.run({ op: "splitClip", at: player.shown })} /><IconButton icon="trash" label="Delete the selected clip" disabled={s.pick?.kind !== "item"} onClick={() => s.run({ op: "deleteClip", id: s.pick!.id })} /><IconButton icon="copy" label="Duplicate the selected clip" disabled={s.pick?.kind !== "item"} onClick={() => s.run({ op: "duplicateClip", id: s.pick!.id })} />
        <Clock s={s} total={total} />
        <IconButton icon="magnet" label="Snapping" aria-pressed={sticky} className={sticky ? "st-on" : ""} onClick={() => setSticky(!sticky)} /><IconButton icon="minus" label="Zoom the timeline out" onClick={() => zoom(1 / 1.5)} /><IconButton icon="plus" label="Zoom the timeline in" onClick={() => zoom(1.5)} /><IconButton icon="span" label="Show the whole video" onClick={fitAll} />{children}
      </div>
      <div ref={box} className="st-scroll" onScroll={() => { look(); const x = player.t * px; if (head.current) head.current.style.opacity = x < box.current!.scrollLeft - 1 ? "0" : ""; }} tabIndex={-1}>
        <div className="st-lanes" style={{ width: wide + HEAD }}>
          <div className="st-row st-rule"><div className="st-head" /><div className="st-lane" data-range={range || undefined} role="slider" tabIndex={0} aria-label="Playhead" aria-valuemin={0} aria-valuemax={q(total)} aria-valuenow={0} aria-valuetext="Use the arrow keys to move" onPointerDown={scrub}><Ruler px={px} view={view} total={total} /></div></div>
          {tl.marks.length > 0 && <div className="st-row"><div className="st-head" style={{ height: 26 }}><span className="st-kind"><Icon n="pen" size={16} />Notes</span></div><div className="st-lane" style={{ height: 26 }}>{tl.marks.map((m) => { const p = markSpan(tl, m); if (!p || !inView(p[0], p[1])) return null; return <button type="button" key={m.id} className="st-mark" data-on={s.pick?.id === m.id || undefined} style={{ left: p[0] * px, width: Math.max(14, (p[1] - p[0]) * px) }} aria-label={`Note: ${m.note || m.kind}, at ${stamp(p[0])}`} onClick={() => { s.select({ kind: "mark", id: m.id }); player.seek(p[0]); }}>{m.note || (m.kind === "range" ? "Range" : "Note")}</button>; })}</div></div>}
          {rows.map((t) => <div className="st-row" key={t.id} data-off={t.hidden || t.muted || undefined}><Head s={s} t={t} n={nth(t)} /><div className="st-lane" data-track={t.id} style={{ height: TALL[t.kind] }} onPointerDown={(e) => { if (e.target === e.currentTarget) { s.select(null); scrub(e); } }}>{(t.kind === "main" ? main(tl) : tl.items.filter((i) => i.track === t.id)).map((i) => <Clip key={i.id} s={s} i={i} px={px} tall={TALL[t.kind] - 4} view={view} on={s.pick?.kind === "item" && s.pick.id === i.id} grab={grab} />)}</div></div>)}
          {caps.length > 0 && <div className="st-row"><div className="st-head" style={{ height: 30 }}><span className="st-kind"><Icon n="subs" size={16} />Subtitles</span></div><div className="st-lane" style={{ height: 30 }}>{caps.map((c, n) => inView(c.a, c.b) && <Cap key={c.key + n} c={c} px={px} on={s.pick?.id === c.key} go={() => { s.select({ kind: "caption", id: c.key }); player.seek(c.a + 0.01); }} />)}</div></div>}
          {(span || line !== null) && <div className="st-over" style={{ left: HEAD }}>{span && <span className="st-span" style={{ left: span[0] * px, width: (span[1] - span[0]) * px }} />}{line !== null && <span className="st-snap" style={{ left: line * px }} />}</div>}
          <div ref={head} className="st-play" style={{ left: HEAD }} aria-hidden="true"><i /></div>
        </div>
      </div>
    </section>
  );
}
/** A subtitle too narrow to press reliably is left to the pointer; the Subtitles panel lists every one. */
function Cap({ c, px, on, go }: { c: Caption; px: number; on: boolean; go: () => void }) {
  const w = Math.max(4, (c.b - c.a) * px - 1), p = { className: "st-cap", "data-on": on || undefined, style: { left: c.a * px, width: w }, title: c.text, onClick: go };
  return w < 24 ? <span aria-hidden="true" {...p}>{c.text}</span> : <button type="button" aria-label={`Subtitle: ${c.text || "empty"}`} {...p}>{c.text}</button>;
}
function Clock({ s, total }: { s: Studio; total: number }) {
  const { t, playing } = useTime(s.player);
  return <div className="st-clock"><IconButton icon={playing ? "pause" : "play"} label={playing ? "Pause (Space)" : "Play (Space)"} onClick={() => s.player.toggle()} /><span className="num" aria-live="off"><b>{stamp(t)}</b> <span className="text-soft">of {stamp(total)}</span></span></div>;
}
