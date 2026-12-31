"use client";
/* The assistant. Common requests are understood here and happen at once; the rest goes to the AI chosen in Settings.
   Its answers are commands, which run through the same engine as every button. */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, message } from "@/lib/api";
import type { VideoState } from "@/lib/types";
import { sceneText } from "@/lib/story";
import { hear, isCorrection, isStop, topicOf, type Hearing } from "./phrases";
import { apply, captionsOf, end, follow, length, main, mediaOf, markSpan, uid, untouched, valueAt, type Cmd, type Mark, type Timeline } from "./timeline";
import type { Studio } from "./useStudio";

export type Turn = { id: string; who: "you" | "studio"; text: string; state?: "waiting" | "thinking" | "done" | "failed" | "stopped"; undo?: boolean };
type Ask = { id: string; text: string; turn: string; was?: VideoState; ctx?: ReturnType<Studio["context"]>; stop: AbortController };
const r2 = (n: number) => Math.round(n * 100) / 100;

/** What the AI gets to see: the clips, the notes and the last few things said. Long timelines are cut around the playhead. */
export function describe(s: VideoState, x: { playhead: number; selected?: string | null; assets: Studio["assets"] }, turns: Turn[], mark?: string | null) {
  const tl = s.studio as Timeline; const near = (a: number, b: number, w: number) => b > x.playhead - w && a < x.playhead + w; const wide = tl.items.length > 120 ? 90 : 1e9;
  const clip = (i: Timeline["items"][number], n?: number) => { const sc = i.kind === "scene" ? s.scenes.find((y) => y.id === i.src) : undefined; const o: Record<string, unknown> = { id: i.id, kind: i.kind, ...(n === undefined ? { track: i.track } : { index: n }), start: r2(i.at), end: r2(end(i)) }; if (sc) { o.scene = sc.id; o.shows = (sc.shot ?? "").slice(0, 300); o.narration = sceneText(s, sc).slice(0, 200); } else if (i.text) o.text = i.text; else o.file = mediaOf(tl, i)?.name; if (i.speed !== 1) o.speed = i.speed; if (i.volume !== 1) o.volume = i.volume; if (i.trans) o.transition = i.trans; if (i.fx) o.fx = i.fx; if (i.crop) o.crop = i.crop; if (i.keys) o.keyframes = i.keys.length; if (i.kind !== "audio" && (i.keys || i.x !== 0.5 || i.y !== 0.5 || i.scale !== 1)) Object.assign(o, { x: r2(valueAt(i, "x", x.playhead)), y: r2(valueAt(i, "y", x.playhead)), scale: r2(valueAt(i, "scale", x.playhead)) }); return o; };
  const notes = tl.marks.map((m) => [m, markSpan(tl, m)] as const).filter(([m, p]) => p && (m.id === mark || near(p[0], p[1], 20))).slice(-20).map(([m, p]) => ({ id: m.id, kind: m.kind, from: r2(p![0]), to: r2(p![1]), ...(m.kind === "range" ? {} : { x: r2(m.x), y: r2(m.y), w: r2(m.w), h: r2(m.h) }), ...(m.note ? { says: m.note } : {}), ...(m.id === mark ? { selected: true } : {}) }));
  return { playhead: r2(x.playhead), length: r2(length(tl)), frame: { w: x.assets.w, h: x.assets.h }, selected: x.selected ?? null, main: main(tl).map(clip).filter((c) => near(c.start as number, c.end as number, wide)), other: tl.items.filter((i) => i.track !== "main" && near(i.at, end(i), wide)).map((i) => clip(i)), tracks: tl.tracks.filter((t) => t.muted || t.hidden || t.locked), subtitles: s.subtitles, subtitlesNow: captionsOf(tl, x.assets).filter((c) => near(c.a, c.b, 6)).map((c) => ({ key: c.key, text: c.text, from: r2(c.a), to: r2(c.b) })), files: tl.media.slice(-60).map((m) => ({ id: m.id, name: m.name, kind: m.kind, seconds: r2(m.seconds) })), notes, saidBefore: turns.slice(-8).map((t) => `${t.who === "you" ? "Person" : "You"}: ${t.text}`) };
}

export function useAssistant(s: Studio, seeFrame: boolean) {
  const [turns, setTurns] = useState<Turn[]>([]); const list = useRef<Turn[]>([]); const asks = useRef<Ask[]>([]); const working = useRef(false); const cur = useRef(s); const frame = useRef(seeFrame); useEffect(() => { cur.current = s; frame.current = seeFrame; });
  const put = useCallback((f: (l: Turn[]) => Turn[]) => { list.current = f(list.current).slice(-60); setTurns(list.current); }, []); const mark = useCallback((id: string, state: Turn["state"]) => put((l) => l.map((t) => (t.id === id ? { ...t, state } : t))), [put]);
  const answer = useCallback((text: string, state: Turn["state"] = "done", undo = false) => put((l) => [...l, { id: uid(), who: "studio", text, state, undo }]), [put]);
  const drop = useCallback((a: Ask) => { asks.current = asks.current.filter((x) => x !== a); a.stop.abort(); if (a.was) void api(`/ai/studio/${a.id}/cancel`, { method: "POST" }).catch(() => {}); if (!asks.current.some((x) => x.turn === a.turn)) mark(a.turn, "stopped"); }, [mark]);
  const stop = useCallback(() => { const l = [...asks.current]; l.forEach(drop); if (l.length) answer("Stopped. Nothing was changed by that request.", "stopped"); return l.length > 0; }, [answer, drop]);

  /** Runs commands in order. Undo and redo belong to the editor, so the rest is grouped around them. */
  const carry = useCallback((cmds: Cmd[], ctx?: ReturnType<Studio["context"]>) => {
    const e = cur.current; let group: Cmd[] = []; const flush = () => { if (group.length) e.change(group, "", ctx); group = []; };
    for (const c of cmds) { if (c.op !== "undo" && c.op !== "redo") { group.push(c); continue; } flush(); if (c.op === "redo") e.v.redo(); else if (c.what) e.undoAbout(topicOf(c.what) ?? c.what); else e.v.undo(); } flush();
  }, []);
  const next = useCallback(async () => {
    if (working.current) return; working.current = true;
    try {
      for (let a = asks.current[0]; a; a = asks.current[0]) {
        const e = cur.current; const was = e.v.state(), ctx = e.context(); a.was = was; a.ctx = ctx; mark(a.turn, "thinking"); const m = e.pick?.kind === "mark" ? e.pick.id : null;
        try {
          const image = frame.current ? e.player.picture() : ""; const r = await api<{ commands: Cmd[]; say: string }>("/ai/studio", { body: { ask: a.id, say: a.text, image, context: describe(was, ctx, list.current.filter((t) => t.id !== a.turn), m) }, signal: a.stop.signal }); if (!asks.current.includes(a)) continue;
          if (r.commands.length) {
            const now = cur.current.v.state(); const cmds = follow(r.commands, was.studio as Timeline, now.studio as Timeline); const at = follow([{ op: "", at: ctx.playhead }], was.studio as Timeline, now.studio as Timeline)[0].at!; const real = cmds.filter((c) => c.op !== "undo" && c.op !== "redo"); const c2 = { ...ctx, playhead: at, assets: cur.current.assets };
            if (real.length && real.length === cmds.length) { const d = apply(now, cmds, c2); if (!untouched(was, now, d.touched.filter((t) => !d.added.includes(t)))) throw new Error("You changed that while I was thinking, so I left your version. Ask again if you still want it."); }
            carry(cmds, c2);
          }
          mark(a.turn, "done"); answer(r.say || (r.commands.length ? "Done." : "I could not find anything to change."), "done", r.commands.length > 0);
        } catch (x) { if (!asks.current.includes(a)) continue; mark(a.turn, "failed"); answer(message(x), "failed"); }
        asks.current = asks.current.filter((x) => x !== a);
      }
    } finally { working.current = false; }
  }, [answer, carry, mark]);

  const say = useCallback((text: string) => {
    text = text.trim(); if (!text) return; const e = cur.current; if (!e.tl) return; if (isStop(text)) { put((l) => [...l, { id: uid(), who: "you", text }]); if (!stop()) answer("Nothing is running."); return; }
    const id = uid(); const tl = e.v.state().studio as Timeline; const m: Mark | undefined = e.pick?.kind === "mark" ? tl.marks.find((x) => x.id === e.pick!.id) : tl.marks.filter((x) => { const p = markSpan(tl, x); return x.kind !== "range" && p && p[0] <= e.player.shown + 0.1 && p[1] > e.player.shown; }).at(-1); const music = tl.items.find((i) => i.kind === "audio");
    const h: Hearing = { playhead: e.player.shown, total: length(tl), selected: e.pick?.kind === "item", note: m, musicVolume: music?.volume, captionSize: e.st.subtitles.size }; let parts = hear(text, h);
    const last = asks.current.at(-1); if (last && isCorrection(text) && !parts.some((p) => p.cmds)) { drop(last); parts = [{ text: `${last.text}. Then the person corrected themselves: ${text}`, cmds: null }]; }
    const later: string[] = []; const said: string[] = []; let failed = "", did = 0; put((l) => [...l, { id, who: "you", text, state: "waiting" }]);
    for (const p of parts) {
      if (!p.cmds) { later.push(p.text); continue; }
      const u = p.cmds.find((c) => c.op === "undo"); if (u) { const hit = u.what ? later.findLastIndex((t) => topicOf(t) === u.what) : later.length - 1; if (hit >= 0) { later.splice(hit, 1); continue; } const w = asks.current.findLast((a) => !u.what || topicOf(a.text) === u.what); if (w) { drop(w); said.push("Stopped that one."); continue; } } // taken back before it was done
      try { const at = cur.current.context(); carry(p.cmds.map((c) => (c.op === "cutRange" ? { ...c, to: Math.min(c.to ?? 0, length(cur.current.v.state().studio as Timeline)) } : c)), at); did++; } catch (x) { failed = message(x); }
    }
    if (failed) said.push(failed); if (later.length) { asks.current.push({ id: uid(), text: later.join(". "), turn: id, stop: new AbortController() }); if (said.length) answer(said.join(" "), failed ? "failed" : "done"); void next(); } else { mark(id, failed && !did ? "failed" : "done"); if (failed) answer(failed, "failed"); else if (did) answer(did > 1 ? `Done, ${did} changes.` : "Done.", "done", true); else if (said.length) answer(said.join(" ")); }
  }, [answer, carry, drop, mark, next, put, stop]);
  useEffect(() => () => { asks.current.forEach((a) => { a.stop.abort(); if (a.was) void api(`/ai/studio/${a.id}/cancel`, { method: "POST" }).catch(() => {}); }); asks.current = []; }, []);
  return { turns, say, stop, thinking: turns.some((t) => t.state === "thinking" || t.state === "waiting") };
}
export type Assistant = ReturnType<typeof useAssistant>;
