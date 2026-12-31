/* Draws one moment of the timeline. The preview and the export both call `paint`, on any size of canvas, so they cannot disagree.
   Safari's canvas has no `filter`, so the looks are made with blend modes, which every browser shares. Like timeline.ts, Node reads this file too. */
import { active, captionsOf, end, fadeAt, FPS, main, markSpan, sourceAt, valueAt } from "./timeline.ts";
import type { Assets, Caption, Fx, Item, Mark, Subs, TextLook, Timeline } from "./timeline";

export type Pic = { src: CanvasImageSource; w: number; h: number };
/** Gives the picture of a clip at a moment of its material. `held` asks for the last frame of a clip that already ended, for transitions. */
export type Pics = (i: Item, s: number, held: boolean) => Pic | null;
type G = CanvasRenderingContext2D;
export type Box = { x: number; y: number; w: number; h: number; rotate: number };
export type What = { tl: Timeline; subs: Subs; assets: Assets; captions?: Caption[] };

const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x)); const out = (x: number) => 1 - (1 - clamp(x)) ** 3; const back = (x: number) => { x = clamp(x); return 1 + 2.7 * (x - 1) ** 3 + 1.7 * (x - 1) ** 2; };
const spare: Record<string, HTMLCanvasElement> = {};
/** A canvas kept between frames, cleared and ready. */
function sheet(name: string, w: number, h: number): G { const c = (spare[name] ??= document.createElement("canvas")); w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h)); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } const g = c.getContext("2d")!; g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = "source-over"; g.clearRect(0, 0, w, h); return g; }

export function looks(g: G, w: number, h: number, f: Fx, solid: boolean) {
  const fill = (op: GlobalCompositeOperation, color: string | CanvasGradient, a: number) => { g.globalCompositeOperation = op; g.globalAlpha = clamp(a); g.fillStyle = color; g.fillRect(0, 0, w, h); g.globalAlpha = 1; g.globalCompositeOperation = "source-over"; };
  const keep = solid ? null : sheet("mask", w, h); keep?.drawImage(g.canvas, 0, 0);
  if (f.blur) { const k = clamp(1 / (1 + f.blur * 40), 0.02, 1); let sw = w, sh = h; const a = sheet("blur", w, h); a.imageSmoothingQuality = "high"; a.drawImage(g.canvas, 0, 0); while (sw * 0.5 > w * k) { a.globalCompositeOperation = "copy"; a.drawImage(a.canvas, 0, 0, sw, sh, 0, 0, sw / 2, sh / 2); sw /= 2; sh /= 2; } a.globalCompositeOperation = "copy"; a.drawImage(a.canvas, 0, 0, sw, sh, 0, 0, w * k, h * k); g.globalCompositeOperation = "copy"; g.imageSmoothingQuality = "high"; g.drawImage(a.canvas, 0, 0, w * k, h * k, 0, 0, w, h); g.globalCompositeOperation = "source-over"; }
  if (f.bright) fill(f.bright > 0 ? "screen" : "multiply", f.bright > 0 ? "#fff" : "#000", Math.abs(f.bright) * 0.6);
  if (f.contrast) { if (f.contrast > 0) { const c = sheet("copy", w, h); c.drawImage(g.canvas, 0, 0); g.globalCompositeOperation = "overlay"; g.globalAlpha = f.contrast * 0.8; g.drawImage(c.canvas, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = "source-over"; } else fill("source-over", "#808080", -f.contrast * 0.7); }
  if (f.sat) fill("saturation", f.sat > 0 ? "#f00" : "#808080", f.sat > 0 ? f.sat * 0.6 : -f.sat);
  if (f.warm) fill("soft-light", f.warm > 0 ? "#ff8a1f" : "#1f7bff", Math.abs(f.warm) * 0.8);
  if (f.vignette) { const r = Math.hypot(w, h) / 2; const v = g.createRadialGradient(w / 2, h / 2, r * 0.45, w / 2, h / 2, r); v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, "rgba(0,0,0,1)"); fill("source-over", v, f.vignette * 0.85); }
  if (keep) { g.globalCompositeOperation = "destination-in"; g.drawImage(keep.canvas, 0, 0); g.globalCompositeOperation = "source-over"; }
}

/** The size a picture has before scaling: as large as fits in the frame. */
const fitted = (i: Item, p: { w: number; h: number }, W: number, H: number) => { const c = i.crop; const w = p.w * (1 - (c ? c.l + c.r : 0)), h = p.h * (1 - (c ? c.t + c.b : 0)); const k = Math.min(W / w, H / h); return { w: w * k, h: h * k }; };
export function boxOf(g: G, i: Item, t: number, W: number, H: number, size?: { w: number; h: number }): Box {
  const s = valueAt(i, "scale", t); const b = i.kind === "text" ? textBlock(g, i.text!, W, H) : fitted(i, size ?? { w: W, h: H }, W, H); return { x: valueAt(i, "x", t) * W, y: valueAt(i, "y", t) * H, w: b.w * s, h: b.h * s, rotate: valueAt(i, "rotate", t) };
}
function clip(g: G, i: Item, t: number, p: Pic, W: number, H: number) {
  const f = fitted(i, p, W, H), s = valueAt(i, "scale", t); const c = i.crop ?? { l: 0, t: 0, r: 0, b: 0 }; const sx = c.l * p.w, sy = c.t * p.h, sw = p.w * (1 - c.l - c.r), sh = p.h * (1 - c.t - c.b); let src = p.src; let r: [number, number, number, number] = [sx, sy, sw, sh];
  if (i.fx) { const k = Math.min(1, Math.max(f.w * Math.max(1, s), 2) / sw); const w = Math.max(2, Math.round(sw * k)), h = Math.max(2, Math.round(sh * k)); const l = sheet("fx", w, h); l.drawImage(p.src, sx, sy, sw, sh, 0, 0, w, h); looks(l, w, h, i.fx, i.kind !== "image"); src = l.canvas; r = [0, 0, w, h]; }
  g.save(); g.globalAlpha *= clamp(valueAt(i, "opacity", t)) * fadeAt(i, t); g.translate(valueAt(i, "x", t) * W, valueAt(i, "y", t) * H); g.rotate((valueAt(i, "rotate", t) * Math.PI) / 180); g.scale(i.flip ? -s : s, s); g.drawImage(src, ...r, -f.w / 2, -f.h / 2, f.w, f.h); g.restore();
}

const unit = (W: number, H: number) => W * (H > W ? 0.075 : 0.05);
const fontOf = (name: string, px: number) => `${name === "Impact" ? "" : "bold "}${px}px "${name}", "Arial", sans-serif`;
function wrap(g: G, text: string, max: number) { const l: string[] = []; for (const part of text.split("\n")) { let cur = ""; for (const w of part.split(/\s+/)) { const n = cur ? cur + " " + w : w; if (cur && g.measureText(n).width > max) { l.push(cur); cur = w; } else cur = n; } l.push(cur); } return l; }
function textBlock(g: G, x: TextLook, W: number, H: number) { const px = unit(W, H) * x.size; g.font = fontOf(x.font, px); const lines = wrap(g, x.text, W * 0.88); const pad = px * 0.35; return { lines, px, pad, w: Math.max(...lines.map((l) => g.measureText(l).width)) + pad * 2, h: lines.length * px * 1.22 + pad * 1.2 }; }
function words(g: G, x: TextLook, W: number, H: number, shown = Infinity) {
  const b = textBlock(g, x, W, H); if (x.box) { g.fillStyle = x.box; g.beginPath(); g.roundRect(-b.w / 2, -b.h / 2, b.w, b.h, b.px * 0.18); g.fill(); }
  g.font = fontOf(x.font, b.px); g.textAlign = "left"; g.textBaseline = "middle"; g.lineJoin = "round"; let left = shown;
  b.lines.forEach((l, n) => { const at = -g.measureText(l).width / 2; const s = left >= l.length ? l : l.slice(0, Math.max(0, left)); left -= l.length; if (!s) return; const y = (n - (b.lines.length - 1) / 2) * b.px * 1.22 + b.px * 0.04; if (x.outline) { g.strokeStyle = "#000"; g.lineWidth = b.px * 0.2; g.strokeText(s, at, y); } g.fillStyle = x.color; g.fillText(s, at, y); });
}
function title(g: G, i: Item, t: number, W: number, H: number) {
  const x = i.text!, a = t - i.at; g.save(); g.globalAlpha *= clamp(valueAt(i, "opacity", t)) * fadeAt(i, t) * (x.anim === "fade" || x.anim === "slide" ? clamp(a / 0.25) : 1); g.translate(valueAt(i, "x", t) * W, valueAt(i, "y", t) * H + (x.anim === "slide" ? (1 - out(a / 0.35)) * H * 0.06 : 0)); g.rotate((valueAt(i, "rotate", t) * Math.PI) / 180);
  const s = valueAt(i, "scale", t) * (x.anim === "pop" ? Math.max(0.01, back(a / 0.3)) : 1); g.scale(i.flip ? -s : s, s); words(g, x, W, H, x.anim === "type" ? Math.floor(a / Math.min(0.045, (i.dur * 0.6) / Math.max(1, x.text.length))) : Infinity); g.restore();
}
export const captionLook = (s: Subs): TextLook => ({ text: "", font: s.font || "Arial", size: s.size ?? 1, color: s.color || (s.style === "pop" ? "#ffe600" : "#ffffff"), box: s.box || "", outline: !s.box, anim: "none" });
export const captionY = (s: Subs, W: number, H: number) => s.y ?? (H > W ? 0.82 : 0.86);
function subtitle(g: G, c: Caption, s: Subs, W: number, H: number) { if (!c.text) return; g.save(); g.translate(W / 2, captionY(s, W, H) * H); words(g, { ...captionLook(s), text: c.text }, W, H); g.restore(); }

export function note(g: G, m: Mark, W: number, H: number) {
  const k = Math.min(W, H) / 200; const x = m.x * W, y = m.y * H, w = m.w * W, h = m.h * H; g.save(); g.lineWidth = k * 1.6; g.lineCap = "round"; g.lineJoin = "round"; g.strokeStyle = "#ffd21f"; g.shadowColor = "rgba(0,0,0,.65)"; g.shadowBlur = k * 1.2; g.beginPath();
  if (m.kind === "highlight") { g.shadowBlur = 0; g.fillStyle = "rgba(255,210,31,.38)"; g.fillRect(x, y, w, h); } else if (m.kind === "circle") { g.ellipse(x + w / 2, y + h / 2, Math.abs(w / 2), Math.abs(h / 2), 0, 0, 7); g.stroke(); } else if (m.kind === "object") { g.setLineDash([k * 4, k * 3]); g.strokeRect(x, y, w, h); }
  else if (m.kind === "arrow") { const a = Math.atan2(h, w), l = k * 9; g.moveTo(x, y); g.lineTo(x + w, y + h); for (const d of [2.6, -2.6]) { g.moveTo(x + w, y + h); g.lineTo(x + w + Math.cos(a + d) * l, y + h + Math.sin(a + d) * l); } g.stroke(); }
  else if (m.kind === "draw") { m.points?.forEach(([a, b], n) => (n ? g.lineTo(a * W, b * H) : g.moveTo(a * W, b * H))); g.stroke(); } g.restore();
}

/** `part` limits the drawing to the main clip or to what lies over it; the export uses that to skip work on plain stretches. */
export function paint(g: G, W: number, H: number, w: What, t: number, pics: Pics, o: { notes?: boolean; part?: "main" | "over" } = {}) {
  const { tl } = w; g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = "source-over"; g.imageSmoothingQuality = "high"; if (o.part === "over") g.clearRect(0, 0, W, H); else { g.fillStyle = "#000"; g.fillRect(0, 0, W, H); }
  if (o.part !== "over" && !tl.tracks.find((x) => x.kind === "main")?.hidden) {
    const line = main(tl), n = line.findIndex((i) => active(i, t)), i = line[n]; const now = i && pics(i, sourceAt(i, t), false); const show = () => now && clip(g, i, t, now, W, H); const p = i?.trans && n > 0 ? (t - i.at) / Math.min(i.trans.dur, i.dur) : 1;
    if (p >= 1) show(); else {
      const prev = line[n - 1], at = end(prev) - 1 / FPS; const last = pics(prev, sourceAt(prev, at), true); const old = () => last && clip(g, prev, at, last, W, H); const e = p * p * (3 - 2 * p); const veil = (a: number) => { g.save(); g.globalAlpha = a; g.fillStyle = "#000"; g.fillRect(0, 0, W, H); g.restore(); };
      if (i.trans!.type === "black") { if (p < 0.5) { old(); veil(p * 2); } else { show(); veil(2 - p * 2); } } else if (i.trans!.type === "slide") { g.save(); g.translate(-W * e, 0); old(); g.restore(); g.save(); g.beginPath(); g.rect(W * (1 - e), 0, W * e, H); g.clip(); g.fillStyle = "#000"; g.fillRect(0, 0, W, H); g.translate(W * (1 - e), 0); show(); g.restore(); }
      else if (i.trans!.type === "wipe") { old(); g.save(); g.beginPath(); g.rect(0, 0, W * e, H); g.clip(); g.fillStyle = "#000"; g.fillRect(0, 0, W, H); show(); g.restore(); } else if (i.trans!.type === "zoom") { g.save(); g.translate(W / 2, H / 2); g.scale(1 + e * 0.6, 1 + e * 0.6); g.translate(-W / 2, -H / 2); old(); g.restore(); g.save(); g.globalAlpha = e; g.translate(W / 2, H / 2); g.scale(0.85 + e * 0.15, 0.85 + e * 0.15); g.translate(-W / 2, -H / 2); show(); g.restore(); }
      else { old(); g.save(); g.globalAlpha = p; show(); g.restore(); }
    }
  }
  if (o.part === "main") return;
  for (const kind of ["over", "text"] as const) {
    if (kind === "text" && w.subs.style !== "none") { const c = (w.captions ?? captionsOf(tl, w.assets)).find((x) => t >= x.a - 1e-6 && t < x.b - 1e-6); if (c) subtitle(g, c, w.subs, W, H); }
    for (const tr of tl.tracks) if (tr.kind === kind && !tr.hidden) for (const i of tl.items) if (i.track === tr.id && active(i, t)) { if (i.kind === "text") title(g, i, t, W, H); else { const p = pics(i, sourceAt(i, t), false); if (p) clip(g, i, t, p, W, H); } }
  }
  for (const m of tl.marks) if (m.kind !== "range" && (o.notes || m.show)) { const s = markSpan(tl, m); if (s && t >= s[0] - 1e-6 && t < s[1]) note(g, m, W, H); }
}
/** True when everything over the main picture looks the same for the whole stretch from `a` to `b`. */
export function still(w: What, a: number, b: number): boolean {
  const over = w.tl.items.filter((i) => { const t = w.tl.tracks.find((x) => x.id === i.track)!; return (t.kind === "over" || t.kind === "text") && !t.hidden && i.at < b - 1e-6 && end(i) > a + 1e-6; });
  return over.every((i) => i.kind !== "video" && !i.keys && a >= i.at + Math.max(i.fadeIn, i.text && i.text.anim !== "none" ? (i.text.anim === "type" ? i.dur : 0.36) : 0) - 1e-6 && b <= end(i) - i.fadeOut + 1e-6);
}
/** True when the main picture is only the clip itself, so it can be copied instead of drawn. */
export const plain = (i: Item | undefined, a: number) => !!i && i.kind !== "image" && !i.keys && !i.fx && !i.crop && !i.flip && !i.fadeIn && !i.fadeOut && !i.rotate && i.scale === 1 && i.x === 0.5 && i.y === 0.5 && i.opacity === 1 && (!i.trans || a >= i.at + i.trans.dur - 1e-6);
