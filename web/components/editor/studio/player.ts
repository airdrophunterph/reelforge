/* Plays the timeline. Light copies of the clips play in hidden video elements, and draw.ts puts them together on one canvas,
   the same way the export does. The clock follows the clip on the main track, so picture and voice stay together. */
import { fileUrl } from "@/lib/api";
import { paint, type Pic, type What } from "./draw";
import { active, captionsOf, end, FPS, gainAt, length, main, mediaOf, sourceAt, talkOf, type Item } from "./timeline";

type Src = { el: HTMLVideoElement | HTMLAudioElement; url: string; seen: number };
const AHEAD = 2.5, LEAD = 0.13;
export class Player {
  t = 0; playing = false; notes = true; what: What | null = null; stuck = "";
  private canvas: HTMLCanvasElement | null = null; private els = new Map<string, Src>(); private imgs = new Map<string, HTMLImageElement>(); private raf = 0; private last = 0; private chain = new Map<string, string>(); private talk: [number, number][] = []; private subs = new Set<() => void>(); private wait = 0; private from = -1; // where the first clip stood when Play was pressed; the clock starts when it moves
  private queued = 0; private master = 1;

  on = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  private tell() { this.subs.forEach((f) => f()); }
  attach(c: HTMLCanvasElement | null) { this.canvas = c; if (c) this.refresh(); }
  get size() { return this.canvas ? { w: this.canvas.width, h: this.canvas.height } : { w: 540, h: 960 }; }
  set volume(v: number) { this.master = v; }
  get total() { return this.what ? length(this.what.tl) : 0; }

  set(what: What) {
    this.what = { ...what, captions: captionsOf(what.tl, what.assets) }; this.talk = talkOf(what.tl, what.assets);
    // the two halves of a split clip share one element, so a cut that changes nothing cannot be heard or seen
    this.chain = new Map(); const line = main(what.tl); line.forEach((i, n) => { const p = line[n - 1]; const goesOn = p && p.src === i.src && p.speed === i.speed && !i.trans && Math.abs(p.in + p.dur * p.speed - i.in) < 0.02; this.chain.set(i.id, goesOn ? this.chain.get(p.id)! : i.id); });
    if (this.t > this.total) this.t = this.total; this.refresh();
  }
  private url(i: Item) { const w = this.what!; const f = i.kind === "scene" ? w.assets.scenes[i.src!]?.file : mediaOf(w.tl, i)?.play; return f ? fileUrl(f) : ""; }
  private key(i: Item) { return this.chain.get(i.id) ?? i.id; }
  private element(key: string, i: Item): Src | null {
    const url = this.url(i); if (!url) return null; const o = this.els.get(key); if (o && o.url === url) { o.seen = performance.now(); return o; } if (o) this.drop(key);
    const el = document.createElement(i.kind === "audio" ? "audio" : "video") as HTMLVideoElement; el.preload = "auto"; el.playsInline = true; if (key.startsWith("held:")) el.muted = true; el.src = url; const again = () => this.later(); for (const e of ["loadeddata", "seeked", "canplay"]) el.addEventListener(e, again); el.addEventListener("error", () => { this.stuck = "One clip could not be played. Its file may be missing."; this.tell(); });
    const s = { el, url, seen: performance.now() }; this.els.set(key, s); return s;
  }
  private drop(key: string) { const s = this.els.get(key); if (!s) return; s.el.pause(); s.el.removeAttribute("src"); s.el.load(); this.els.delete(key); }
  private image(url: string) { let m = this.imgs.get(url); if (!m) { m = new Image(); m.onload = () => this.later(); m.src = url; this.imgs.set(url, m); } return m.complete && m.naturalWidth ? m : null; }
  private later() { if (this.playing || this.queued) return; this.queued = requestAnimationFrame(() => { this.queued = 0; this.sync(); this.draw(); }); }
  refresh() { this.sync(); this.later(); this.tell(); }

  /** Puts every element that sounds or shows now, or soon, at its moment. */
  private sync() {
    const w = this.what; if (!w) return; const t = this.t, wanted = new Set<string>(); const line = main(w.tl); let clock: { s: Src; i: Item } | null = null; const now = new Set<string>();
    const near = w.tl.items.filter((i) => i.kind !== "image" && i.kind !== "text" && i.at < t + AHEAD && end(i) > t - 0.3).sort((a, b) => Number(active(b, t)) - Number(active(a, t)));
    for (const i of near) {
      const key = this.key(i); const on = active(i, t); if (!on && now.has(key)) continue; const s = this.element(key, i); if (!s) continue; wanted.add(key); if (on) now.add(key); const { el } = s; const len = isFinite(el.duration) ? el.duration : 0;
      let at = on ? sourceAt(i, t) : i.in; if (i.loop && len) { at %= len; el.loop = true; } else if (len) at = Math.min(at, Math.max(0, len - 0.02));
      if (on && this.playing) { el.volume = Math.min(1, gainAt(w.tl, i, t, this.talk) * this.master); if (el.playbackRate !== i.speed) el.playbackRate = i.speed; if (Math.abs(el.currentTime - at) > 0.28 && !el.seeking) el.currentTime = at; if (el.paused && !el.ended) el.play().catch(() => {}); if (line.includes(i)) clock = { s, i }; }
      // a clip needs a moment to get going, so it starts silently just before its turn
      else if (this.playing && !on && i.at > t && i.at - t < LEAD && el.readyState >= 3) { el.volume = 0; el.playbackRate = i.speed; if (el.paused) el.play().catch(() => {}); }
      else { if (!el.paused) el.pause(); if (el.readyState > 0 && !el.seeking && Math.abs(el.currentTime - at - 0.002) > (on ? 0.008 : 0.03)) el.currentTime = at + 0.002; }
    }
    for (const [n, i] of line.entries()) if (i.trans && n && t > i.at - AHEAD && t < i.at + i.trans.dur) { const p = line[n - 1]; if (p.kind === "image") continue; const key = "held:" + p.id; const s = this.element(key, p); if (!s) continue; wanted.add(key); const at = sourceAt(p, end(p) - 1 / FPS) + 0.002; if (s.el.readyState > 0 && !s.el.seeking && Math.abs(s.el.currentTime - at) > 0.01) s.el.currentTime = at; }
    for (const [k, s] of this.els) if (!wanted.has(k)) { if (!s.el.paused) s.el.pause(); if (performance.now() - s.seen > 8000 || this.els.size > 14) this.drop(k); }
    return clock;
  }
  private pic = (i: Item, _s: number, held: boolean): Pic | null => {
    if (i.kind === "image") { const m = this.image(this.url(i)); return m ? { src: m, w: m.naturalWidth, h: m.naturalHeight } : null; }
    const el = this.els.get(held ? "held:" + i.id : this.key(i))?.el as HTMLVideoElement | undefined; return el && el.readyState >= 2 && el.videoWidth ? { src: el, w: el.videoWidth, h: el.videoHeight } : null;
  };
  /** False while the picture of the main clip has not arrived yet; the last picture then stays up. */
  private draw() {
    const c = this.canvas, w = this.what; if (!c || !w) return true; const i = main(w.tl).find((x) => active(x, this.shown)); if (i && !this.pic(i, 0, false) && this.url(i)) return false;
    paint(c.getContext("2d")!, c.width, c.height, w, this.shown, this.pic, { notes: this.notes }); return true;
  }
  /** At the very end the last frame stays, instead of black. */
  get shown() { return this.total && this.t >= this.total ? this.total - 0.5 / FPS : this.t; }

  seek(t: number) { this.t = Math.min(this.total, Math.max(0, t)); this.refresh(); }
  play() { if (!this.what || !this.total) return; if (this.t >= this.total - 0.02) this.t = 0; this.playing = true; this.last = performance.now(); this.wait = 0; this.from = -1; this.tell(); cancelAnimationFrame(this.raf); this.raf = requestAnimationFrame(this.loop); this.sync(); }
  pause() { if (!this.playing) return; this.playing = false; cancelAnimationFrame(this.raf); this.t = Math.round(this.t * FPS) / FPS; this.refresh(); }
  toggle() { if (this.playing) this.pause(); else this.play(); }
  private loop = (now: number) => {
    if (!this.playing) return; const dt = Math.min(0.1, (now - this.last) / 1000); this.last = now; const m = this.sync(); const el = m?.s.el;
    if (el && this.from < 0) this.from = el.currentTime; const still = el && this.from >= 0 && el.currentTime === this.from && this.wait < 0.6; if (el && !still) this.from = Infinity;
    if (still || (el && (el.readyState < 3 || el.seeking) && this.wait < 3)) this.wait += dt; // the clip is not loaded yet, so the clock waits for it
    else { this.wait = 0; this.t += dt; if (el && m && !el.paused && !el.ended) { const e = m.i.at + (el.currentTime - m.i.in) / m.i.speed - this.t; if (Math.abs(e) < 0.28) this.t += e * 0.15; } }
    if (this.t >= this.total) { this.t = this.total; this.playing = false; this.sync(); this.draw(); this.tell(); return; } this.draw(); this.tell(); this.raf = requestAnimationFrame(this.loop);
  };
  /** The frame on screen as a small JPEG, with the notes on it, for the AI. */
  picture(max = 640): string { const c = this.canvas; if (!c) return ""; const k = Math.min(1, max / Math.max(c.width, c.height)); const s = document.createElement("canvas"); s.width = Math.round(c.width * k); s.height = Math.round(c.height * k); s.getContext("2d")!.drawImage(c, 0, 0, s.width, s.height); try { return s.toDataURL("image/jpeg", 0.8).split(",")[1] ?? ""; } catch { return ""; } }
  /** The middle of the picture, for the small samples of each effect. */
  copy(g: CanvasRenderingContext2D, w: number, h: number) { const c = this.canvas; if (!c) return; const k = Math.min(c.width / w, c.height / h); g.globalCompositeOperation = "source-over"; g.globalAlpha = 1; g.drawImage(c, (c.width - w * k) / 2, (c.height - h * k) / 2, w * k, h * k, 0, 0, w, h); }
  close() { this.playing = false; cancelAnimationFrame(this.raf); cancelAnimationFrame(this.queued); [...this.els.keys()].forEach((k) => this.drop(k)); this.subs.clear(); }
}
