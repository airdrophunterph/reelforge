"use client";
import { useEffect, useRef, useState, type PointerEvent as P } from "react";
import { Icon, IconButton } from "../../ui";
import type { IconName } from "../../ui/Icon";
import { useTime } from "./bits";
import { boxOf, note } from "./draw";
import { active, end, isMain, main, mediaOf, q, sourceAt, uid, type Cmd, type Item, type Mark, type MarkKind } from "./timeline";
import type { Studio } from "./useStudio";

export type Tool = "point" | MarkKind;
const TOOLS: [Tool, string, IconName][] = [["point", "Select and move", "point"], ["draw", "Draw", "pen"], ["circle", "Circle", "ring"], ["arrow", "Arrow", "arrow"], ["highlight", "Highlight", "bright"], ["object", "Mark an object", "box"], ["range", "Mark a stretch of time", "span"]];
let probe: CanvasRenderingContext2D | null = null; const pen = () => (probe ??= document.createElement("canvas").getContext("2d")!);

/** The picture, with handles on the selected clip and tools to draw notes on it. */
export default function Preview({ s, tool, setTool }: { s: Studio; tool: Tool; setTool: (t: Tool) => void }) {
  const { player, assets } = s; const tl = s.tl!; const cv = useRef<HTMLCanvasElement>(null); const stage = useRef<HTMLDivElement>(null); const area = useRef<HTMLDivElement>(null); const [size, setSize] = useState({ w: 270, h: 480 }); const [live, setLive] = useState<Mark | null>(null); const [guide, setGuide] = useState<{ x?: boolean; y?: boolean }>({}); const over = useRef<HTMLCanvasElement>(null); const stopDrag = useRef(() => {});
  const k = 720 / Math.min(assets.w, assets.h); const W = Math.round(assets.w * k), H = Math.round(assets.h * k);
  useEffect(() => { player.attach(cv.current); return () => player.attach(null); }, [player, W, H]);
  useEffect(() => { const o = new ResizeObserver(([e]) => { const { width, height } = e.contentRect; const z = Math.min(width / W, height / H); setSize({ w: Math.floor(W * z), h: Math.floor(H * z) }); }); o.observe(area.current!); return () => o.disconnect(); }, [W, H]);
  useEffect(() => { const c = over.current!; const g = c.getContext("2d")!; g.clearRect(0, 0, c.width, c.height); if (live) note(g, live, c.width, c.height); }, [live, size]);
  useEffect(() => () => stopDrag.current(), []);
  const at = (e: { clientX: number; clientY: number }) => { const r = stage.current!.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
  const drag = (e: P, move: (m: PointerEvent) => void, done: (ok: boolean) => void) => { const el = e.currentTarget as HTMLElement; el.setPointerCapture(e.pointerId); const fin = (ok: boolean) => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); removeEventListener("pointercancel", no); removeEventListener("keydown", esc, true); stopDrag.current = () => {}; done(ok); }; const up = () => fin(true), no = () => fin(false), esc = (x: KeyboardEvent) => { if (x.key === "Escape") { x.preventDefault(); x.stopPropagation(); fin(false); } }; addEventListener("pointermove", move); addEventListener("pointerup", up); addEventListener("pointercancel", no); addEventListener("keydown", esc, true); stopDrag.current = no; };
  const natural = (i: Item) => { const m = mediaOf(tl, i); return i.kind === "scene" || !m ? { w: assets.w, h: assets.h } : { w: m.w, h: m.h }; };
  const boxAt = (i: Item, t: number) => { const b = boxOf(pen(), i, t, W, H, natural(i)); return { x: b.x / W, y: b.y / H, w: b.w / W, h: b.h / H, rotate: b.rotate }; };

  const press = (e: P) => {
    if (e.button) return; const a = at(e); if (tool === "range") return;
    if (tool !== "point") {
      e.preventDefault(); player.pause(); const t = q(player.shown); const c = main(tl).find((i) => active(i, t)); const m: Mark = { id: uid(), kind: tool, at: t, until: q(Math.max(t + 0.5, Math.min(t + 3, c ? end(c) : t + 3))), x: a.x, y: a.y, w: 0, h: 0, note: "", ...(c?.src ? { src: c.src, s: sourceAt(c, t) } : {}), ...(tool === "draw" ? { points: [[a.x, a.y]] as [number, number][] } : {}) }; let cur = m;
      drag(e, (x) => { const b = at(x); const c1 = (n: number) => Math.min(1, Math.max(0, n)); b.x = c1(b.x); b.y = c1(b.y); if (tool === "draw") { const l = cur.points!; const z = l[l.length - 1]; if (Math.hypot(z[0] - b.x, z[1] - b.y) > 0.006) cur = { ...cur, points: [...l, [b.x, b.y]] }; } else cur = tool === "arrow" ? { ...m, w: b.x - a.x, h: b.y - a.y } : { ...m, x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) }; setLive(cur); },
        (ok) => { setLive(null); if (cur.points) { const xs = cur.points.map((p) => p[0]), ys = cur.points.map((p) => p[1]); cur = { ...cur, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }; } if (!ok || Math.hypot(cur.w, cur.h) < 0.015) return; if (s.run({ op: "addMark", mark: cur })) { s.select({ kind: "mark", id: cur.id }); setTool("point"); } }); return;
    }
    // the topmost clip under the pointer
    const t = player.shown; const inside = (i: Item) => { const b = boxAt(i, t); const r = (-b.rotate * Math.PI) / 180, dx = (a.x - b.x) * W, dy = (a.y - b.y) * H; return Math.abs(dx * Math.cos(r) - dy * Math.sin(r)) <= (b.w * W) / 2 && Math.abs(dx * Math.sin(r) + dy * Math.cos(r)) <= (b.h * H) / 2; };
    const order = [...tl.tracks.filter((x) => x.kind === "text").reverse(), ...tl.tracks.filter((x) => x.kind === "over").reverse(), ...tl.tracks.filter((x) => x.kind === "main")]; const hit = order.filter((x) => !x.hidden && !x.locked).flatMap((x) => tl.items.filter((i) => i.track === x.id && active(i, t))).find((i) => inside(i)); if (!hit) return s.select(null); const was = s.pick?.id === hit.id; s.select({ kind: "item", id: hit.id }); if (isMain(tl, hit) && !was) return; player.pause(); move(e, hit);
  };
  const move = (e: P, i: Item) => { const a = at(e), b = boxAt(i, player.shown); let last: Cmd[] | null = null; drag(e, (m) => { const c = at(m); if (!last && Math.hypot((c.x - a.x) * size.w, (c.y - a.y) * size.h) < 3) return; let x = b.x + c.x - a.x, y = b.y + c.y - a.y; const gx = Math.abs(x - 0.5) * size.w < 6 && !m.altKey, gy = Math.abs(y - 0.5) * size.h < 6 && !m.altKey; if (gx) x = 0.5; if (gy) y = 0.5; setGuide({ x: gx, y: gy }); last = [{ op: "transformClip", id: i.id, x, y }]; s.preview(last); }, (ok) => { setGuide({}); s.settle(ok ? last : null); }); };
  const { t, playing } = useTime(player); const i = s.pick?.kind === "item" ? tl.items.find((x) => x.id === s.pick!.id) : undefined; const locked = tl.tracks.find((x) => x.id === i?.track)?.locked; const show = i && i.kind !== "audio" && active(i, t) && !playing && !locked && tool === "point"; const b = show ? boxAt(i, t) : null;
  const pull = (e: P, how: How) => {
    e.stopPropagation(); if (e.button || !i || !b) return; const r = stage.current!.getBoundingClientRect(); const cx = r.left + b.x * r.width, cy = r.top + b.y * r.height; const d0 = Math.max(8, Math.hypot(e.clientX - cx, e.clientY - cy)), a0 = Math.atan2(e.clientY - cy, e.clientX - cx); const s0 = boxOf(pen(), { ...i }, player.shown, W, H, natural(i)); const fit0 = (() => { const n = natural(i), c = i.crop ?? { l: 0, t: 0, r: 0, b: 0 }; return { n, c, k: Math.min(W / (n.w * (1 - c.l - c.r)), H / (n.h * (1 - c.t - c.b))) }; })(); const scale0 = i.kind === "text" ? 0 : s0.w / (fit0.n.w * (1 - fit0.c.l - fit0.c.r) * fit0.k); const sText = i.keys ? undefined : i.scale; const rot = (b.rotate * Math.PI) / 180; let last: Cmd[] | null = null;
    drag(e, (m) => {
      if (how === "size") last = [{ op: "transformClip", id: i.id, scale: (i.kind === "text" ? (sText ?? 1) : scale0) * (Math.hypot(m.clientX - cx, m.clientY - cy) / d0) }];
      else if (how === "turn") { let g = b.rotate + ((Math.atan2(m.clientY - cy, m.clientX - cx) - a0) * 180) / Math.PI; g = ((g + 540) % 360) - 180; const flat = Math.round(g / 45) * 45; if (Math.abs(g - flat) < 4 && !m.altKey) g = flat; last = [{ op: "transformClip", id: i.id, rotate: Math.round(g * 10) / 10 }]; }
      else { // the edge follows the pointer, and the rest of the picture stays where it is
        const px = ((m.clientX - e.clientX) * W) / r.width, py = ((m.clientY - e.clientY) * H) / r.height; const lx = px * Math.cos(rot) + py * Math.sin(rot), ly = -px * Math.sin(rot) + py * Math.cos(rot); const { n, c, k: k0 } = fit0; const c2 = { ...c }; const side = i.flip && (how === "l" || how === "r") ? (how === "l" ? "r" : "l") : how; const amount = how === "l" ? lx : how === "r" ? -lx : how === "t" ? ly : -ly; const whole = (how === "l" || how === "r" ? n.w : n.h) * k0 * scale0; const other = { l: "r", r: "l", t: "b", b: "t" }[side] as "l"; c2[side] = Math.min(0.9 - c[other], Math.max(0, c[side] + amount / whole)); const real = (c2[side] - c[side]) * whole; const k1 = Math.min(W / (n.w * (1 - c2.l - c2.r)), H / (n.h * (1 - c2.t - c2.b))); const sx = how === "l" ? real / 2 : how === "r" ? -real / 2 : 0, sy = how === "t" ? real / 2 : how === "b" ? -real / 2 : 0;
        last = [{ op: "transformClip", id: i.id, crop: c2, scale: (scale0 * k0) / k1, x: b.x + (sx * Math.cos(rot) - sy * Math.sin(rot)) / W, y: b.y + (sx * Math.sin(rot) + sy * Math.cos(rot)) / H }]; }
      s.preview(last);
    }, (ok) => s.settle(ok ? last : null));
  };
  return (
    <section aria-label="Preview" className="st-view">
      <div role="toolbar" aria-label="Notes" className="st-tools">{TOOLS.map(([id, label, ic]) => <button type="button" key={id} aria-pressed={tool === id} aria-label={label} title={label} onClick={() => setTool(tool === id ? "point" : id)}><Icon n={ic} /></button>)}</div>
      <div ref={area} className="st-area">
        <div ref={stage} className="st-stage" data-tool={tool} style={{ width: size.w, height: size.h }} onPointerDown={press}>
          <canvas ref={cv} width={W} height={H} role="img" aria-label="The video at the playhead" /><canvas ref={over} width={W} height={H} aria-hidden="true" className="pointer-events-none" />
          {guide.x && <i className="st-guide" style={{ left: "50%", top: 0, bottom: 0, width: 1 }} />}{guide.y && <i className="st-guide" style={{ top: "50%", left: 0, right: 0, height: 1 }} />}
          {b && i && <div className="st-frame" data-small={b.h * size.h < 84 || undefined} style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%`, transform: `translate(-50%,-50%) rotate(${b.rotate}deg)` }}><Handles sides={i.kind !== "text" && Math.min(b.w * size.w, b.h * size.h) > 84} on={pull} /></div>}
        </div>
      </div>
      <div className="st-under"><IconButton icon="big" label="Full screen" onClick={() => void stage.current?.requestFullscreen?.().catch(() => {})} />{player.stuck && <span role="status" className="t-small text-bad">{player.stuck}</span>}</div>
    </section>
  );
}
type How = "size" | "turn" | "l" | "r" | "t" | "b";
const Handles = ({ sides, on }: { sides: boolean; on: (e: P, how: How) => void }) => <>{["tl", "tr", "bl", "br"].map((c) => <span key={c} className="st-corner" data-c={c} onPointerDown={(e) => on(e, "size")} />)}{sides && (["l", "r", "t", "b"] as const).map((c) => <span key={c} className="st-side" data-c={c} onPointerDown={(e) => on(e, c)} />)}<span className="st-turn" onPointerDown={(e) => on(e, "turn")} /></>;
