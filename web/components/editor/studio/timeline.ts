/* The Studio timeline: what it holds, and every way it can change. Manual edits, the AI and the voice all go through
   `apply`, and the export (worker/compose.mjs) reads this same file, so what plays in Studio is what gets exported.
   Keep this file free of imports that run, and of enums or parameter properties: Node reads it by removing the types. */
import type { Scene, VideoState } from "../../../lib/types";

export const FPS = 30;
export const KEYED = ["x", "y", "scale", "rotate", "opacity", "volume"] as const;
export type Keyed = (typeof KEYED)[number];
/** `t` counts seconds from the start of the clip. */
export type Key = { t: number } & Partial<Record<Keyed, number>>;
export type Fx = { bright?: number; contrast?: number; sat?: number; warm?: number; blur?: number; vignette?: number };
export type TextLook = { text: string; font: string; size: number; color: string; box: string; outline: boolean; anim: "none" | "fade" | "pop" | "slide" | "type" };
export type Transition = { type: "fade" | "black" | "slide" | "wipe" | "zoom"; dur: number };
export type Kind = "scene" | "video" | "image" | "audio" | "text";
export type Item = {
  id: string; track: string; kind: Kind; src?: string; at: number; dur: number; in: number; speed: number;
  x: number; y: number; scale: number; rotate: number; opacity: number; volume: number; fadeIn: number; fadeOut: number;
  flip?: boolean; crop?: { l: number; t: number; r: number; b: number }; fx?: Fx; keys?: Key[]; trans?: Transition; text?: TextLook; duck?: boolean; loop?: boolean;
};
export type Track = { id: string; kind: "main" | "over" | "text" | "audio"; muted?: boolean; hidden?: boolean; locked?: boolean };
export type MarkKind = "circle" | "arrow" | "draw" | "highlight" | "object" | "range";
/** A note drawn on the picture. It stays out of the exported video unless `show` is on. `src` and `s` tie it to a moment of a clip, so it follows the clip around. */
export type Mark = { id: string; kind: MarkKind; at: number; until: number; x: number; y: number; w: number; h: number; points?: [number, number][]; note: string; src?: string; s?: number; show?: boolean };
export type Media = { id: string; name: string; kind: "video" | "image" | "audio"; file: string; play: string; seconds: number; w: number; h: number; sound: boolean; strip?: string; peaks?: string };
export type Timeline = { v: 2; tracks: Track[]; items: Item[]; marks: Mark[]; media: Media[]; known: string[]; captions: Record<string, { was: string; text: string }> };
export type Subs = VideoState["subtitles"];

/** What the timeline plays: the drawn scenes of the last preview, and the imported files. */
export type SceneAsset = { file: string; seconds: number; strip?: string; peaks?: number[]; captions: { t: string; a: number; b: number }[]; key?: string };
export type Assets = { scenes: Record<string, SceneAsset>; w: number; h: number };
export const NONE: Assets = { scenes: {}, w: 1080, h: 1920 };

const T = 1 / FPS; const EPS = 1e-6;
export const q = (t: number) => Math.round(t * FPS) / FPS;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
export const uid = () => Math.random().toString(36).slice(2, 9);
export const end = (i: Item) => i.at + i.dur;
export const isMain = (tl: Timeline, i: Item) => tl.tracks.find((t) => t.id === i.track)?.kind === "main";
export const main = (tl: Timeline) => tl.items.filter((i) => isMain(tl, i)).sort((a, b) => a.at - b.at);
export const length = (tl: Timeline) => q(Math.max(0, ...main(tl).map(end), ...tl.items.filter((i) => i.kind !== "audio").map(end)));
export const mediaOf = (tl: Timeline, i: Item) => tl.media.find((m) => m.id === i.src);
/** Seconds of material behind a clip. Pictures and text never run out. */
export const material = (tl: Timeline, a: Assets, i: Item) => (i.kind === "scene" ? a.scenes[i.src!]?.seconds ?? i.in + i.dur * i.speed : i.kind === "video" || (i.kind === "audio" && !i.loop) ? mediaOf(tl, i)?.seconds ?? i.in + i.dur * i.speed : Infinity);
export const hasSound = (tl: Timeline, i: Item) => i.kind === "scene" || i.kind === "audio" || (i.kind === "video" && !!mediaOf(tl, i)?.sound);

const base = { speed: 1, in: 0, x: 0.5, y: 0.5, scale: 1, rotate: 0, opacity: 1, volume: 1, fadeIn: 0, fadeOut: 0 };
export const TEXT: TextLook = { text: "Text", font: "Arial", size: 1, color: "#ffffff", box: "", outline: true, anim: "fade" };
const TRACKS: Track[] = [{ id: "main", kind: "main" }, { id: "over1", kind: "over" }, { id: "text1", kind: "text" }, { id: "audio1", kind: "audio" }];
export const blank = (): Timeline => ({ v: 2, tracks: TRACKS.map((t) => ({ ...t })), items: [], marks: [], media: [], known: [], captions: {} });
const sceneItem = (id: string, seconds: number, trans?: Transition): Item => ({ ...base, id: "c-" + id, track: "main", kind: "scene", src: id, at: 0, dur: q(seconds), ...(trans ? { trans } : {}) });

/** Clips on the main track follow each other without gaps; everything else keeps its own time. */
export function settle(tl: Timeline): Timeline {
  let t = 0; const at = new Map<string, number>(); for (const i of main(tl)) { at.set(i.id, q(t)); t += i.dur; }
  const items = tl.items.map((i) => { const p = at.get(i.id); return p === undefined || p === i.at ? i : { ...i, at: p }; });
  return { ...tl, items: items.some((i, k) => i !== tl.items[k]) ? items : tl.items };
}

/** Makes the timeline fit the video as it is now: new scenes come in at their place, removed scenes go, and clips never run past their material. */
export function fit(tl: Timeline | undefined, scenes: Pick<Scene, "id" | "transition">[], a: Assets): Timeline {
  const t = tl?.v === 2 ? tl : blank(); const ids = new Set(scenes.map((s) => s.id)); let items = t.items.filter((i) => i.kind !== "scene" || ids.has(i.src!)); let changed = items.length !== t.items.length;
  const fresh = scenes.filter((s) => !t.known.includes(s.id) && a.scenes[s.id]);
  if (fresh.length) {
    changed = true; let line = main({ ...t, items });
    for (const s of fresh) {
      const n = scenes.findIndex((x) => x.id === s.id); let k = 0; line.forEach((i, j) => { if (i.kind === "scene" && scenes.findIndex((x) => x.id === i.src) < n) k = j + 1; });
      line = [...line.slice(0, k), sceneItem(s.id, a.scenes[s.id].seconds, s.transition === "fade" ? { type: "black", dur: 0.3 } : undefined), ...line.slice(k)];
    }
    items = [...line.map((i, n) => ({ ...i, at: n * 1e5 })), ...items.filter((i) => !line.includes(i) && !isMain(t, i))];
  }
  items = items.map((i) => { const m = material({ ...t, items }, a, i); if (!isFinite(m) || i.in + i.dur * i.speed <= m + T) return i; changed = true; const start = Math.min(i.in, Math.max(0, m - 0.2)); return { ...i, in: start, dur: Math.max(3 * T, q(Math.floor(((m - start) / i.speed) * FPS + EPS) / FPS)) }; });
  if (!changed && tl?.v === 2) return tl;
  return settle({ ...t, items, known: [...new Set([...t.known.filter((k) => ids.has(k)), ...fresh.map((s) => s.id)])] });
}

/** Studio data from before tracks existed: one strip of cuts through the whole video, in seconds of that video. */
type OldClip = { start: number; end: number; zoom?: number; endZoom?: number; x?: number; y?: number; volume?: number; speed?: number; text?: string; fade?: number };
export function upgrade(old: unknown, scenes: Pick<Scene, "id" | "transition">[], a: Assets): Timeline {
  const clips = (old as { clips?: OldClip[] })?.clips; if (!clips?.length) return fit(undefined, scenes, a);
  const starts: [string, number, number][] = []; let t = 0; for (const s of scenes) { const d = a.scenes[s.id]?.seconds; if (!d) continue; starts.push([s.id, t, t + d]); t += d; }
  const tl = blank(); let at = 0;
  for (const c of clips) for (const [id, from, to] of starts) {
    const s = Math.max(c.start, from), e = Math.min(c.end, to); if (e - s < 3 * T) continue; const speed = c.speed ?? 1; const dur = q((e - s) / speed);
    const zoom = c.zoom ?? 1; const pos = (z: number) => ({ x: 0.5 - ((c.x ?? 0.5) - 0.5) * (z - 1), y: 0.5 - ((c.y ?? 0.5) - 0.5) * (z - 1), scale: z });
    const it: Item = { ...base, ...pos(zoom), id: uid(), track: "main", kind: "scene", src: id, at, dur, in: s - from, speed, volume: c.volume ?? 1 };
    if (c.endZoom && c.endZoom !== zoom) it.keys = [{ t: 0, ...pos(zoom) }, { t: dur, ...pos(c.endZoom) }]; if (c.fade && s === c.start) it.fadeIn = c.fade;
    tl.items.push(it); if (c.text && s === c.start) tl.items.push({ ...base, id: uid(), track: "text1", kind: "text", at, dur, y: 0.8, text: { ...TEXT, text: c.text } }); at = q(at + dur);
  }
  tl.known = scenes.filter((s) => a.scenes[s.id]).map((s) => s.id); return settle(tl);
}

/* ---- reading the timeline at one moment ---- */
export function valueAt(i: Item, k: Keyed, t: number): number {
  const l = i.keys?.filter((x) => x[k] !== undefined); if (!l?.length) return i[k]; const s = t - i.at;
  if (s <= l[0].t) return l[0][k]!; const n = l.findIndex((x) => x.t >= s); if (n < 0) return l[l.length - 1][k]!;
  const a = l[n - 1], b = l[n]; const p = (s - a.t) / Math.max(EPS, b.t - a.t); return a[k]! + (b[k]! - a[k]!) * (k === "volume" ? p : p * p * (3 - 2 * p));
}
export const active = (i: Item, t: number) => t >= i.at - EPS && t < end(i) - EPS;
/** The moment of the material that shows at `t`. */
export const sourceAt = (i: Item, t: number) => Math.max(0, i.in + (t - i.at) * i.speed);
export const fadeAt = (i: Item, t: number) => Math.min(i.fadeIn ? clamp((t - i.at) / i.fadeIn, 0, 1) : 1, i.fadeOut ? clamp((end(i) - t) / i.fadeOut, 0, 1) : 1);

export type Caption = { key: string; text: string; a: number; b: number; was: string; scene: string };
/** Subtitles come from the narration of the scenes, so they follow every cut, move and change of speed. */
export function captionsOf(tl: Timeline, a: Assets): Caption[] {
  const out: Caption[] = [];
  for (const i of main(tl)) if (i.kind === "scene") a.scenes[i.src!]?.captions.forEach((c, n) => {
    const s = Math.max(c.a, i.in), e = Math.min(c.b, i.in + i.dur * i.speed); if (e - s < Math.min(0.12, (c.b - c.a) / 2)) return;
    const key = `${i.src}:${n}`; const ed = tl.captions[key]; out.push({ key, was: c.t, text: ed && ed.was === c.t ? ed.text : c.t, a: i.at + (s - i.in) / i.speed, b: i.at + (e - i.in) / i.speed, scene: i.src! });
  });
  return out;
}
/** Loudness of a clip at `t`. `talk` holds the moments someone speaks, for music that steps back. */
export function gainAt(tl: Timeline, i: Item, t: number, talk: [number, number][]): number {
  if (tl.tracks.find((x) => x.id === i.track)?.muted || !active(i, t)) return 0; let g = valueAt(i, "volume", t) * fadeAt(i, t);
  if (i.duck) { let near = 1; for (const [a, b] of talk) { const d = t < a ? a - t : t > b ? t - b : 0; if (d < near) near = d; } g *= 0.3 + 0.7 * clamp((near - 0.15) / 0.35, 0, 1); }
  return clamp(g, 0, 1);
}
/** Joins the subtitles into stretches of speech. */
export function talkOf(tl: Timeline, a: Assets): [number, number][] { const o: [number, number][] = []; for (const c of captionsOf(tl, a)) { const l = o[o.length - 1]; if (l && c.a - l[1] < 0.6) l[1] = Math.max(l[1], c.b); else o.push([c.a, c.b]); } return o; }

/** Where a note is now. Notes follow the clip they were made on. */
export function markSpan(tl: Timeline, m: Mark): [number, number] | null {
  if (m.src === undefined || m.s === undefined) return [m.at, m.until];
  const hit = tl.items.find((i) => i.src === m.src && m.s! >= i.in - T && m.s! < i.in + i.dur * i.speed); if (!hit) return null; const a = hit.at + (m.s - hit.in) / hit.speed; return [a, a + (m.until - m.at)];
}

/* ---- changing the timeline ---- */
export type Cmd = {
  op: string; id?: string; ids?: string[]; at?: number; start?: number; end?: number; from?: number; to?: number; track?: string; index?: number; dur?: number; all?: boolean;
  x?: number; y?: number; w?: number; h?: number; scale?: number; rotate?: number; opacity?: number; volume?: number; speed?: number; fadeIn?: number; fadeOut?: number; flip?: boolean; duck?: boolean; loop?: boolean;
  crop?: Item["crop"] | null; type?: string; text?: string; font?: string; size?: number; color?: string; box?: string; outline?: boolean; anim?: string;
  key?: string; show?: boolean; style?: string; position?: number; preset?: string; fx?: Fx; media?: string; scene?: string; instruction?: string; mark?: Mark; note?: string; until?: number; muted?: boolean; hidden?: boolean; locked?: boolean; what?: string; item?: Media;
};
export const PRESETS: Record<string, Fx> = { none: {}, mono: { sat: -1, contrast: 0.1 }, warm: { warm: 0.55, bright: 0.04 }, cool: { warm: -0.5 }, vivid: { sat: 0.5, contrast: 0.2 }, faded: { sat: -0.35, contrast: -0.3, bright: 0.08 }, film: { contrast: 0.2, sat: -0.15, warm: 0.2, vignette: 0.55 }, dream: { blur: 0.12, bright: 0.12, sat: 0.15 } };
export const TRANSITIONS = ["fade", "black", "slide", "wipe", "zoom"] as const;
export const FONTS = ["Arial", "Georgia", "Impact", "Futura", "Avenir Next", "Marker Felt", "Courier New"] as const;
const ANIMS = ["none", "fade", "pop", "slide", "type"];
/** Said to the person, and to the AI, so it names what to do instead. */
export class EditError extends Error {}
const no = (s: string): never => { throw new EditError(s); };
export type Ctx = { playhead: number; selected?: string | null; assets: Assets };
type Look = Subs & { color?: string; box?: string; y?: number; font?: string };
export type Done = { state: VideoState; touched: string[]; scenes: string[]; added: string[] };

const num = (v: unknown, what: string, a: number, b: number): number => { const n = typeof v === "string" && v.trim() ? Number(v) : v; if (typeof n !== "number" || !Number.isFinite(n)) return no(`${what} needs a number.`); return clamp(n, a, b); };
const colour = (v: unknown): string => { if (v === "") return ""; const s = String(v).trim().toLowerCase(); const named: Record<string, string> = { white: "#ffffff", black: "#111111", yellow: "#ffe600", red: "#ff3b30", blue: "#3b82f6", green: "#34c759", orange: "#ff9500", pink: "#ff5fa2", purple: "#a55eea", cyan: "#32d4ff", none: "" }; if (s in named) return named[s]; return /^#[0-9a-f]{6}([0-9a-f]{2})?$/.test(s) ? s : no(`Use a colour name or a code like #ffe600, not “${s.slice(0, 20)}”.`); };
const cleanKeys = (keys: Key[], dur: number) => { const l = keys.filter((k) => k.t >= -EPS && k.t <= dur + EPS && KEYED.some((p) => k[p] !== undefined)).map((k) => ({ ...k, t: q(clamp(k.t, 0, dur)) })).sort((a, b) => a.t - b.t); return l.length ? l : undefined; };
/** The keys of a piece of a clip, starting and ending with the values they had there. */
function sliceKeys(i: Item, from: number, to: number): Key[] | undefined {
  if (!i.keys) return undefined; const edge = (s: number) => { const k: Key = { t: s - from }; for (const p of KEYED) if (i.keys!.some((x) => x[p] !== undefined)) k[p] = valueAt(i, p, i.at + s); return k; };
  return cleanKeys([edge(from), ...i.keys.filter((k) => k.t > from + EPS && k.t < to - EPS).map((k) => ({ ...k, t: k.t - from })), edge(to)], to - from);
}
/** Keeps only the seconds from..to of a clip, counted from its start. Either may reach past the clip while there is material. */
function piece(tl: Timeline, a: Assets, i: Item, from: number, to: number): Item {
  const m = material(tl, a, i); from = Math.max(from, isFinite(m) || i.kind === "audio" ? -i.in / i.speed : -i.at); if (isFinite(m)) to = Math.min(to, (m - i.in) / i.speed); from = q(from); to = Math.floor(to * FPS + 0.01) / FPS;
  if (to - from < 3 * T - EPS) no("That would leave nothing of the clip. Delete it instead."); const dur = q(to - from);
  const keys = i.keys && sliceKeys({ ...i, keys: i.keys }, from, to); const n = { ...i, in: Math.max(0, i.in + from * i.speed), dur, fadeIn: Math.min(i.fadeIn, dur), fadeOut: Math.min(i.fadeOut, dur), keys };
  if (!keys) delete n.keys; return n;
}

export function apply(st: VideoState, cmds: Cmd[], ctx: Ctx): Done {
  if (!Array.isArray(cmds) || !cmds.length || cmds.length > 80) no("There is nothing to change."); const a = ctx.assets;
  let tl = st.studio as Timeline; if (tl?.v !== 2) no("Open Studio again to finish preparing the timeline."); let subs = st.subtitles as Look; let scenes = st.scenes; let sel = ctx.selected ?? null;
  const touched = new Set<string>(); const redo = new Set<string>(); const added: string[] = [];
  const put = (items: Item[]) => { tl = settle({ ...tl, items }); };
  const under = (t: number) => main(tl).find((i) => active(i, t)) ?? main(tl).at(-1);
  const locked = (i: Item) => { if (tl.tracks.find((t) => t.id === i.track)?.locked) no("That track is locked. Unlock it first."); return i; };
  const get = (id: string | undefined, sort?: (i: Item) => boolean): Item => {
    if (id === "selected" || !id) { const s = tl.items.find((i) => i.id === sel); if (s && (!sort || sort(s))) return locked(s); const u = under(ctx.playhead); if (u && (!sort || sort(u))) return locked(u); return no("Select a clip first."); }
    if (id === "music") return locked(tl.items.find((i) => i.kind === "audio") ?? no("There is no music on the timeline yet. Add a sound file first."));
    return locked(tl.items.find((i) => i.id === id) ?? no(`There is no clip “${String(id).slice(0, 30)}” on the timeline.`));
  };
  const many = (c: Cmd, sort: (i: Item) => boolean): Item[] => { const l = c.all || c.id === "all" ? tl.items.filter(sort) : c.id === "voice" ? tl.items.filter((i) => i.kind === "scene") : c.id === "music" ? tl.items.filter((i) => i.kind === "audio") : (c.ids ?? [c.id]).map((id) => get(id as string, sort)); if (!l.length) no(c.id === "music" ? "There is no music on the timeline yet. Add a sound file first." : "There is no clip for that yet."); return l.map(locked); };
  const swap = (n: Item) => { touched.add(n.id); put(tl.items.map((i) => (i.id === n.id ? n : i))); };
  const ripple = (from: number, by: number) => {
    const items = tl.items.map((i) => (!isMain(tl, i) && i.at >= from - EPS ? { ...i, at: Math.max(0, q(i.at + by)) } : i)); const free = new Map<string, number>(); // a long clip may reach under the ones that moved up to it
    const at = new Map([...items].filter((i) => !isMain(tl, i)).sort((a, b) => a.at - b.at || end(a) - end(b)).map((i) => { const p = Math.max(i.at, free.get(i.track) ?? 0); free.set(i.track, p + i.dur); return [i.id, q(p)]; })); tl = { ...tl, items: items.map((i) => { const p = at.get(i.id); return p === undefined || p === i.at ? i : { ...i, at: p }; }) };
  };
  /** A place for something new: the wanted track when it is free there, else the next free one, else a new track. */
  const room = (kind: Track["kind"], at: number, dur: number, want?: string, me?: string): string => {
    const free = (t: Track) => !t.locked && !tl.items.some((i) => i.track === t.id && i.id !== me && i.at < at + dur - EPS && end(i) > at + EPS);
    const l = tl.tracks.filter((t) => t.kind === kind); const w = l.find((t) => t.id === want); if (w && free(w)) return w.id; const f = l.find(free); if (f) return f.id;
    if (l.length >= 8) no("There are 8 tracks of that kind already. Move or delete something first."); const id = kind + uid(); const at_ = tl.tracks.map((t) => t.kind).lastIndexOf(kind); tl = { ...tl, tracks: [...tl.tracks.slice(0, at_ + 1), { id, kind }, ...tl.tracks.slice(at_ + 1)] }; return id;
  };
  const add = (i: Item) => { if (tl.items.length >= 600) no("This timeline is full."); tl = settle({ ...tl, items: [...tl.items, i] }); touched.add(i.id); added.push(i.id); sel = i.id; };
  const insertMain = (i: Item, index: number) => { const l = main(tl); const k = clamp(index, 0, l.length); add({ ...i, track: "main", at: k === 0 ? -1 : l[k - 1].at + EPS * 10 }); };
  const look = (i: Item, c: Cmd): TextLook => {
    const t = { ...(i.text ?? TEXT) }; if (c.text !== undefined) { const s = String(c.text).trim().slice(0, 400); if (!s) no("Write some text, or delete the clip."); t.text = s; }
    if (c.font !== undefined) t.font = (FONTS as readonly string[]).includes(c.font) ? c.font : no(`Pick one of these fonts: ${FONTS.join(", ")}.`); if (c.size !== undefined) t.size = num(c.size, "Text size", 0.3, 4);
    if (c.color !== undefined) t.color = colour(c.color) || "#ffffff"; if (c.box !== undefined) t.box = colour(c.box); if (c.outline !== undefined) t.outline = !!c.outline; if (c.anim !== undefined) t.anim = ANIMS.includes(c.anim) ? (c.anim as TextLook["anim"]) : no(`Text can move in these ways: ${ANIMS.join(", ")}.`); return t;
  };
  const place = (i: Item, c: Cmd): Item => {
    const n = { ...i }; const lim: Record<Keyed, [number, number]> = { x: [-2, 3], y: [-2, 3], scale: [0.02, 10], rotate: [-360, 360], opacity: [0, 1], volume: [0, 1] };
    for (const k of KEYED) if (c[k] !== undefined) { const v = num(c[k], k, ...lim[k]); if (n.keys?.some((x) => x[k] !== undefined)) { const was = valueAt(i, k, clamp(ctx.playhead, i.at, end(i))); n.keys = n.keys.map((x) => (x[k] === undefined ? x : { ...x, [k]: k === "scale" ? clamp((x[k]! * v) / Math.max(EPS, was), ...lim[k]) : clamp(x[k]! + v - was, ...lim[k]) })); } n[k] = v; }
    if (c.flip !== undefined) n.flip = !!c.flip; if (c.crop !== undefined) { if (!c.crop) delete n.crop; else { const e = (v: unknown) => num(v ?? 0, "Crop", 0, 0.95); const r = { l: e(c.crop.l), t: e(c.crop.t), r: e(c.crop.r), b: e(c.crop.b) }; if (r.l + r.r > 0.95 || r.t + r.b > 0.95) no("That crop leaves nothing to see."); if (r.l + r.r + r.t + r.b < 0.001) delete n.crop; else n.crop = r; } }
    return n;
  };
  const sound = (i: Item) => hasSound(tl, i); const seen = (i: Item) => i.kind !== "audio";
  const cut = (i: Item, t: number): [Item, Item] => { const s = q(t - i.at); if (s < 3 * T - EPS || i.dur - s < 3 * T - EPS) no("Too close to the edge of the clip to split there."); const l = piece(tl, a, i, 0, s), r = { ...piece(tl, a, i, s, i.dur), id: uid(), at: i.at + s }; delete r.trans; r.fadeIn = 0; l.fadeOut = 0; return [l, r]; };

  for (const c of cmds) switch (c?.op) {
    case "trimClip": {
      const i = get(c.id); const from = c.start === undefined ? 0 : num(c.start, "Start", -1e5, 1e5) - i.at, to = c.end === undefined ? i.dur : num(c.end, "End", -1e5, 1e5) - i.at; const n = piece(tl, a, i, from, to); const moved = n.in !== i.in || i.kind === "image" || i.kind === "text" ? from : 0;
      if (isMain(tl, i)) { const e = end(i); swap(n); ripple(e, n.dur - i.dur); put(tl.items); } else { const at = q(Math.max(0, i.at + (c.start === undefined ? 0 : Math.max(moved, -i.at)))); const next = { ...n, at }; next.track = room(tl.tracks.find((t) => t.id === i.track)!.kind, at, n.dur, i.track, i.id); swap(next); } break; }
    case "splitClip": { const t = c.at === undefined ? ctx.playhead : num(c.at, "The place to split", 0, 1e5); const i = c.id && c.id !== "selected" ? get(c.id) : (tl.items.find((x) => x.id === sel && active(x, t)) ?? main(tl).find((x) => active(x, t)) ?? no("There is no clip there to split.")); const [l, r] = cut(locked(i), t); touched.add(l.id).add(r.id); added.push(r.id); sel = r.id; put([...tl.items.map((x) => (x.id === i.id ? l : x)), r]); break; }
    case "deleteClip": for (const i of many(c, () => true)) { const e = end(i), m = isMain(tl, i); touched.add(i.id); put(tl.items.filter((x) => x.id !== i.id)); if (m) { ripple(e, -i.dur); put(tl.items); } } sel = null; break;
    case "cutRange": {
      const from = q(num(c.from ?? 0, "From", 0, 1e5)), to = q(Math.min(length(tl), num(c.to, "To", 0, 1e5))); if (to - from < T) no("That part is empty."); if (from <= EPS && to >= length(tl) - EPS) no("That would delete the whole video."); const out: Item[] = [];
      for (const i of tl.items) {
        if (i.at >= to - EPS) { out.push(isMain(tl, i) ? i : { ...i, at: q(i.at - (to - from)) }); continue; } if (end(i) <= from + EPS) { out.push(i); continue; } locked(i); touched.add(i.id); const m = isMain(tl, i);
        const keepL = from - i.at >= 3 * T - EPS, keepR = end(i) - to >= 3 * T - EPS; if (keepL) out.push({ ...piece(tl, a, i, 0, from - i.at) }); if (keepR) { const r = { ...piece(tl, a, i, to - i.at, i.dur), ...(keepL ? { id: uid() } : {}), at: m ? to : from }; delete r.trans; out.push(r); }
      } put(out); break; }
    case "moveClip": {
      const i = get(c.id); const want = tl.tracks.find((t) => t.id === c.track); const m = isMain(tl, i); const family = (k: Kind) => (k === "audio" ? "audio" : k === "text" ? "text" : "over"); const goMain = want ? want.kind === "main" : m && c.at === undefined ? true : m;
      if (goMain && family(i.kind) !== "over") no("Only pictures and video fit on the main track."); if (want && want.kind !== "main" && want.kind !== family(i.kind)) no("That kind of clip does not fit on that track.");
      if (goMain) {
        const rest = main(tl).filter((x) => x.id !== i.id); let k = c.index; if (k === undefined) { const t = num(c.at, "Where to move it", 0, 1e5); let p = 0; k = rest.length; for (const [n, x] of rest.entries()) { if (t < p + x.dur / 2) { k = n; break; } p += x.dur; } }
        k = clamp(Math.round(num(k, "The new place", 0, 1e4)), 0, rest.length); const line = [...rest.slice(0, k), { ...i, track: "main" }, ...rest.slice(k)].map((x, n) => ({ ...x, at: n * 1e5 })); const ids = new Set(line.map((x) => x.id)); touched.add(i.id); put([...line, ...tl.items.filter((x) => !ids.has(x.id))]);
      } else { if (m && main(tl).length === 1) no("Keep at least one clip on the main track."); const at = q(num(c.at ?? i.at, "Where to move it", 0, 1e5)); const n = { ...i, at }; delete n.trans; n.track = room(family(i.kind) as Track["kind"], at, i.dur, c.track ?? i.track, i.id); swap(n); } break; }
    case "duplicateClip": { const i = get(c.id); const n = { ...i, id: uid() }; if (isMain(tl, i)) insertMain(n, main(tl).findIndex((x) => x.id === i.id) + 1); else { const at = q(end(i)); add({ ...n, at, track: room(tl.tracks.find((t) => t.id === i.track)!.kind, at, i.dur, i.track) }); } break; }
    case "setSpeed": for (const i of many(c, (x) => x.kind === "scene" || x.kind === "video" || x.kind === "audio")) { if (i.kind === "image" || i.kind === "text") no("Speed only changes video and sound."); const s = num(c.speed, "Speed", 0.25, 4), k = i.speed / s; const e = end(i), dur = Math.max(3 * T, Math.floor(i.dur * k * FPS + 0.01) / FPS); const n = { ...i, speed: s, dur, ...(i.keys ? { keys: cleanKeys(i.keys.map((x) => ({ ...x, t: Math.min(dur, x.t * k) })), dur) } : {}) }; if (isMain(tl, i)) { swap(n); ripple(e, dur - i.dur); put(tl.items); } else { n.track = room(tl.tracks.find((t) => t.id === i.track)!.kind, i.at, dur, i.track, i.id); swap(n); } } break;
    case "addText": { const at = q(num(c.at ?? ctx.playhead, "When it starts", 0, 1e5)), dur = q(num(c.dur ?? 3, "How long it stays", 0.2, 600)); const i = place({ ...base, id: c.id && !tl.items.some((x) => x.id === c.id) && /^[\w-]{1,24}$/.test(c.id) ? c.id : uid(), track: "", kind: "text", at, dur, y: 0.3 }, { ...c, op: "" }); i.text = look(i, { ...c, text: c.text ?? "Text" }); i.track = room("text", at, dur, c.track); add(i); break; }
    case "setText": for (const i of many(c, (x) => x.kind === "text")) { if (i.kind !== "text") no("Select a text clip first."); swap({ ...place(i, c), text: look(i, c) }); } break;
    case "addMedia": {
      const m = tl.media.find((x) => x.id === c.media) ?? no("Import that file first."); const at = q(num(c.at ?? ctx.playhead, "When it starts", 0, 1e5)); const kind = m.kind; let dur = kind === "image" ? 4 : Math.floor(m.seconds * FPS + 0.01) / FPS; const total = length(tl); if (kind === "audio" && total > at) dur = c.loop ? q(total - at) : Math.min(dur, q(total - at)); if (c.dur !== undefined) dur = Math.min(q(num(c.dur, "How long it stays", 0.1, 3600)), kind === "image" || c.loop ? 3600 : dur); dur = Math.max(3 * T, dur);
      const i: Item = { ...base, id: uid(), track: "", kind, src: m.id, at, dur, ...(kind === "audio" ? { volume: 0.35, duck: true, fadeOut: Math.min(1, dur / 4), ...(c.loop ? { loop: true } : {}) } : {}) };
      if (c.track === "main" || c.index !== undefined) { if (kind === "audio") no("Sound goes on a sound track."); const l = main(tl); let k = c.index ?? l.length; if (c.index === undefined && c.at !== undefined) k = l.findIndex((x) => at < x.at + x.dur / 2); insertMain(place(i, c), k < 0 ? l.length : k); break; }
      const n = place({ ...i, ...(kind === "audio" ? {} : { scale: 0.45, x: 0.7, y: 0.25 }) }, c); if (c.duck !== undefined) n.duck = !!c.duck; n.track = room(kind === "audio" ? "audio" : "over", at, dur, c.track); add(n); break; }
    case "addScene": { const s = st.scenes.find((x) => x.id === c.scene) ?? no("That scene is not in this video."); const d = a.scenes[s.id]?.seconds ?? no("That scene is not drawn yet."); insertMain({ ...sceneItem(s.id, d), id: uid() }, c.index ?? main(tl).length); break; }
    case "replaceMedia": { const i = get(c.id); const m = tl.media.find((x) => x.id === c.media) ?? no("Import the new file first."); if ((m.kind === "audio") !== (i.kind === "audio") || i.kind === "text") no("Replace a picture with a picture, and a sound with a sound."); const len = m.kind === "image" || i.loop ? Infinity : m.seconds; const dur = Math.max(3 * T, Math.min(i.dur, Math.floor((len / i.speed) * FPS + 0.01) / FPS)); swap({ ...i, kind: m.kind, src: m.id, in: 0, dur }); break; }
    case "transformClip": for (const i of many(c, seen)) { if (!seen(i)) no("Sound has no place in the picture."); swap(place(i, { ...c, volume: undefined })); } break;
    case "adjustVolume": for (const i of many(c, sound)) { if (!sound(i)) no("That clip has no sound."); const n = place(i, { op: "", volume: c.volume }); if (c.fadeIn !== undefined) n.fadeIn = num(c.fadeIn, "Fade in", 0, i.dur / 2); if (c.fadeOut !== undefined) n.fadeOut = num(c.fadeOut, "Fade out", 0, i.dur / 2); if (c.duck !== undefined && i.kind === "audio") n.duck = !!c.duck; if (c.loop !== undefined && i.kind === "audio") { n.loop = !!c.loop; if (!n.loop) n.dur = Math.min(n.dur, q(Math.max(3 * T, (mediaOf(tl, i)?.seconds ?? n.dur) - n.in))); } swap(n); } break;
    case "setFade": for (const i of many(c, () => true)) swap({ ...i, fadeIn: c.fadeIn === undefined ? i.fadeIn : num(c.fadeIn, "Fade in", 0, i.dur / 2), fadeOut: c.fadeOut === undefined ? i.fadeOut : num(c.fadeOut, "Fade out", 0, i.dur / 2) }); break;
    case "addTransition": { const l = main(tl); const pick = c.all || c.id === "all" ? l.slice(1) : [get(c.id, (i) => isMain(tl, i))]; for (const i of pick) { if (!isMain(tl, i)) no("Transitions go between clips on the main track."); const k = l.findIndex((x) => x.id === i.id); if (k === 0) no("The first clip has nothing before it. Pick a later clip, or fade it in."); const n = { ...i }; if (c.type === "none" || c.type === "cut") delete n.trans; else { if (!(TRANSITIONS as readonly string[]).includes(c.type ?? "fade")) no(`Pick one of these transitions: ${TRANSITIONS.join(", ")}, or none.`); n.trans = { type: (c.type ?? "fade") as Transition["type"], dur: q(num(c.dur ?? 0.5, "Transition length", 0.1, Math.min(2, i.dur))) }; } swap(n); } break; }
    case "setKeyframe": { const i = get(c.id); const t = q(clamp(num(c.at ?? ctx.playhead, "When", -1e5, 1e5) - i.at, 0, i.dur)); const l = [...(i.keys ?? [])]; const n = l.findIndex((k) => Math.abs(k.t - t) < T / 2); const k: Key = n >= 0 ? { ...l[n] } : { t }; const p = place({ ...i, keys: undefined }, c); const any = KEYED.filter((x) => c[x] !== undefined); for (const x of any.length ? any : i.kind === "audio" ? (["volume"] as const) : (["x", "y", "scale"] as const)) k[x] = any.length ? p[x] : valueAt(i, x, i.at + t); if (n >= 0) l[n] = k; else l.push(k); swap({ ...i, keys: cleanKeys(l, i.dur) }); break; }
    case "removeKeyframe": { const i = get(c.id); const t = c.at === undefined && !c.all ? ctx.playhead - i.at : (c.at ?? 0) - i.at; const n = { ...i, keys: c.all ? undefined : cleanKeys((i.keys ?? []).filter((k) => Math.abs(k.t - t) > T), i.dur) }; if (!n.keys) { const v: Record<string, number> = {}; for (const k of KEYED) v[k] = c.all && k === "scale" && isMain(tl, i) ? 1 : c.all && (k === "x" || k === "y") && isMain(tl, i) ? 0.5 : valueAt(i, k, ctx.playhead); Object.assign(n, v); } swap(n); break; }
    case "zoomToRegion": {
      const i = get(c.id, seen); if (!seen(i)) no("Pick a clip with a picture to zoom."); const w = num(c.w ?? 0, "Width", 0, 1), h = num(c.h ?? 0, "Height", 0, 1); const cx = num(c.x ?? 0.5, "x", 0, 1), cy = num(c.y ?? 0.45, "y", 0, 1); const z = c.scale !== undefined ? num(c.scale, "Zoom", 1, 6) : w || h ? clamp(0.85 / Math.max(w, h, 0.14), 1, 6) : 1.6; const s0 = i.keys ? 1 : i.scale;
      const lim = (v: number) => clamp(v, 0.5 - (z - 1) / 2, 0.5 + (z - 1) / 2); const goal = { x: lim(0.5 + (0.5 - cx) * z), y: lim(0.5 + (0.5 - cy) * z), scale: z }; if (z <= 1.001) { const n = { ...i, x: 0.5, y: 0.5, scale: 1, keys: i.keys && cleanKeys(i.keys.map((k) => { const m = { ...k }; delete m.x; delete m.y; delete m.scale; return m; }), i.dur) }; if (!n.keys) delete n.keys; swap(n); break; }
      const from = clamp((c.from ?? c.at ?? (active(i, ctx.playhead) ? ctx.playhead : i.at)) - i.at, 0, i.dur - 0.2), ease = Math.min(num(c.dur ?? 0.6, "Zoom time", 0.03, 10), i.dur - from), to = c.to === undefined ? null : clamp(num(c.to, "To", 0, 1e5) - i.at, from + ease, i.dur);
      const rest = (i.keys ?? []).map((k) => { const m = { ...k }; delete m.x; delete m.y; delete m.scale; return m; }); const start = { x: s0 === i.scale ? i.x : 0.5, y: s0 === i.scale ? i.y : 0.5, scale: s0 }; const l: Key[] = [{ t: from, ...start }, { t: from + ease, ...goal }]; if (to !== null && i.dur - to > 0.1) l.push({ t: to, ...goal }, { t: Math.min(i.dur, to + ease), ...start });
      const all = [...rest]; for (const k of l) { const m = all.find((x) => Math.abs(q(k.t) - x.t) < T / 2); if (m) Object.assign(m, { ...k, t: m.t }); else all.push(k); } swap({ ...i, keys: cleanKeys(all, i.dur) }); break; }
    case "setEffect": for (const i of many(c, (x) => seen(x) && x.kind !== "text")) { if (!seen(i) || i.kind === "text") no("Effects go on pictures and video."); let f: Fx = c.preset !== undefined ? { ...(PRESETS[c.preset] ?? no(`Pick one of these looks: ${Object.keys(PRESETS).join(", ")}.`)) } : { ...i.fx }; const lo: Fx = { bright: -1, contrast: -1, sat: -1, warm: -1, blur: 0, vignette: 0 }; for (const [k, v] of Object.entries(c.fx ?? {})) if (k in lo) f = { ...f, [k]: num(v, k, lo[k as keyof Fx]!, 1) }; const n: Item = { ...i, fx: f }; if (!Object.values(f).some((v) => v)) n.fx = undefined; swap(n); } break;
    case "updateCaption": {
      if (c.key !== undefined) { const cap = captionsOf(tl, a).find((x) => x.key === c.key) ?? no("That subtitle is not on the timeline."); const t = String(c.text ?? "").trim().slice(0, 200); const l = { ...tl.captions }; if (t === cap.was) delete l[cap.key]; else l[cap.key] = { was: cap.was, text: t }; tl = { ...tl, captions: l }; touched.add("captions"); break; }
      const s: Look = { ...subs }; if (c.style !== undefined) { if (!["classic", "pop", "none"].includes(c.style)) no("Subtitles can be classic, pop or none."); s.style = c.style as Subs["style"]; delete s.color; } if (c.show !== undefined) s.style = c.show ? (s.style === "none" ? "classic" : s.style) : "none"; if (c.size !== undefined) s.size = num(c.size, "Subtitle size", 0.4, 2.5); if (c.color !== undefined) s.color = colour(c.color) || undefined; if (c.box !== undefined) s.box = colour(c.box) || undefined; if (c.font !== undefined) s.font = (FONTS as readonly string[]).includes(c.font) ? c.font : no(`Pick one of these fonts: ${FONTS.join(", ")}.`);
      if (c.y !== undefined || c.position !== undefined) s.y = num(c.y ?? c.position, "Subtitle height", 0.05, 0.96); if (s.style === "none" && (c.size !== undefined || c.color !== undefined || c.y !== undefined) && c.show !== false && c.style === undefined) s.style = "classic"; subs = s; touched.add("subtitles"); break; }
    case "regenerateScene": {
      const it = c.id && c.id !== "selected" ? tl.items.find((i) => i.id === c.id) : !c.scene ? get(c.id, (i) => i.kind === "scene") : undefined; const id = c.scene ?? it?.src; const k = scenes.findIndex((s) => s.id === id); if (k < 0) no("Select a scene to animate again. Imported files cannot be redrawn.");
      const s = scenes[k]; const ask = String(c.instruction ?? "").trim().slice(0, 1200); scenes = scenes.map((x, n) => (n !== k ? x : ask ? { ...s, fixes: [...(s.fixes ?? []), ask].slice(-12) } : { ...s, take: (s.take ?? 0) + 1, fixes: undefined })); redo.add(s.id); touched.add("scene:" + s.id); break; }
    case "addMark": case "updateMark": { const m = c.mark ?? no("Draw the note first."); const old = tl.marks.find((x) => x.id === m.id); if (!old && tl.marks.length >= 200) no("There are 200 notes already. Delete some first."); const n: Mark = { ...m, note: String(m.note ?? "").slice(0, 500), points: m.points?.slice(0, 400) }; tl = { ...tl, marks: old ? tl.marks.map((x) => (x.id === m.id ? n : x)) : [...tl.marks, n] }; touched.add("mark:" + m.id); break; }
    case "deleteMark": tl = { ...tl, marks: c.all ? [] : tl.marks.filter((m) => m.id !== c.id) }; touched.add("mark:" + c.id); break;
    case "importMedia": { const m = c.item ?? no("Choose a file first."); if (tl.media.length >= 300) no("There are 300 files already. Remove some first."); tl = { ...tl, media: [...tl.media.filter((x) => x.id !== m.id), m] }; touched.add("media:" + m.id); break; }
    case "removeMedia": { for (const i of tl.items.filter((x) => x.src === c.media && x.kind !== "scene")) { const e = end(i), m = isMain(tl, i); put(tl.items.filter((x) => x.id !== i.id)); if (m) { ripple(e, -i.dur); put(tl.items); } } tl = { ...tl, media: tl.media.filter((m) => m.id !== c.media) }; break; }
    case "setTrack": { const t = tl.tracks.find((x) => x.id === c.id) ?? no("That track is not here."); const n = { ...t }; for (const k of ["muted", "hidden", "locked"] as const) if (c[k] !== undefined) n[k] = !!c[k]; tl = { ...tl, tracks: tl.tracks.map((x) => (x.id === t.id ? n : x)) }; touched.add("track:" + t.id); break; }
    default: no(`Studio cannot do “${String(c?.op).slice(0, 30)}”.`);
  }
  if (!main(tl).length && main(st.studio as Timeline).length) no("Keep at least one clip on the main track."); if (length(tl) > 3600) no("Keep the video under one hour.");
  const extra = tl.tracks.filter((t) => TRACKS.some((x) => x.id === t.id) || tl.items.some((i) => i.track === t.id) || t.locked || t.muted || t.hidden); if (extra.length !== tl.tracks.length) tl = { ...tl, tracks: extra };
  return { state: { ...st, scenes, subtitles: subs, studio: tl }, touched: [...touched], scenes: [...redo], added };
}

/** What to undo by name after a later edit ("undo the zoom"): the settings each word stands for. */
export const TOPICS: Record<string, readonly (keyof Item)[]> = { zoom: ["x", "y", "scale", "keys"], position: ["x", "y", "scale", "rotate", "keys"], volume: ["volume", "fadeIn", "fadeOut", "duck"], music: ["volume", "fadeIn", "fadeOut", "duck"], effect: ["fx"], transition: ["trans"], speed: ["speed", "dur"], text: ["text"], captions: [], crop: ["crop"] };
/** Puts one thing back to how it was in `before`, and leaves every other edit in place. */
export function restore(now: VideoState, before: VideoState, what: string): VideoState {
  if (what === "captions" || what === "subtitles") return { ...now, subtitles: before.subtitles, studio: { ...(now.studio as Timeline), captions: (before.studio as Timeline).captions } };
  const props = TOPICS[what]; if (!props) return no("Say what to undo, for example the zoom, the music or the subtitles."); const old = new Map((before.studio as Timeline).items.map((i) => [i.id, i])); const tl = now.studio as Timeline;
  return { ...now, studio: settle({ ...tl, items: tl.items.map((i) => { const o = old.get(i.id); if (!o || (what === "music" && i.kind !== "audio")) return i; const n: Record<string, unknown> = { ...i }; for (const k of props) if (o[k] === undefined) delete n[k]; else n[k] = o[k]; return n as Item; }) }) };
}
/** True when nothing in `touched` changed between the two moments, so a late answer cannot overwrite newer work. */
export function untouched(was: VideoState, now: VideoState, touched: string[]): boolean {
  if (was === now) return true; const a = was.studio as Timeline, b = now.studio as Timeline; const same = (x: unknown, y: unknown) => x === y || JSON.stringify(x) === JSON.stringify(y);
  return touched.every((k) => k === "subtitles" ? same(was.subtitles, now.subtitles) : k === "captions" ? same(a.captions, b.captions) : k.startsWith("scene:") ? same(was.scenes.find((s) => s.id === k.slice(6)), now.scenes.find((s) => s.id === k.slice(6))) : k.startsWith("mark:") ? same(a.marks.find((m) => m.id === k.slice(5)), b.marks.find((m) => m.id === k.slice(5))) : k.startsWith("track:") ? same(a.tracks.find((t) => t.id === k.slice(6)), b.tracks.find((t) => t.id === k.slice(6)))
    : (() => { const x = a.items.find((i) => i.id === k), y = b.items.find((i) => i.id === k); if (!x) return !y; if (!y) return false; const drop = (i: Item) => (isMain(a, i) ? { ...i, at: 0 } : i); return same(drop(x), drop(y)); })());
}

/** Moments worth sticking to while dragging, and the nearest one within reach. */
export const edges = (tl: Timeline, skip: string | undefined, playhead: number) => [0, playhead, length(tl), ...tl.items.filter((i) => i.id !== skip).flatMap((i) => [i.at, end(i)])];
export const snap = (t: number, to: number[], reach: number) => { let best: number | null = null; for (const e of to) if (Math.abs(e - t) <= reach && (best === null || Math.abs(e - t) < Math.abs(best - t))) best = e; return best; };

/** Moves the times in commands along with clips that shifted since the question was asked. */
export function follow(cmds: Cmd[], was: Timeline, now: Timeline): Cmd[] {
  const a = main(was), b = new Map(main(now).map((i) => [i.id, i])); if (a.every((i) => b.get(i.id)?.at === i.at)) return cmds;
  const go = (t: number | undefined) => { if (typeof t !== "number") return t; const i = a.find((x) => t >= x.at - EPS && t <= end(x) + EPS); const n = i && b.get(i.id); return i && n ? Math.max(0, n.at + (t - i.at)) : t; };
  return cmds.map((c) => { const n = { ...c }; for (const k of ["at", "from", "to", "start", "end"] as const) if (n[k] !== undefined) n[k] = go(n[k]); return n; });
}
/** What an edit is about, for "undo the zoom". */
export const aboutOf = (c: Cmd, tl: Timeline): string[] => { const i = tl.items.find((x) => x.id === c.id); const o: string[] = { zoomToRegion: ["zoom"], transformClip: c.crop !== undefined ? ["crop"] : ["position", "zoom"], setKeyframe: ["zoom", "position"], adjustVolume: ["volume"], setFade: ["volume"], setEffect: ["effect"], addTransition: ["transition"], setSpeed: ["speed"], addText: ["text"], setText: ["text"], updateCaption: ["captions"] }[c.op] ?? []; if (c.id === "music" || i?.kind === "audio" || (c.op === "addMedia" && tl.media.find((m) => m.id === c.media)?.kind === "audio")) o.push("music"); return o; };
