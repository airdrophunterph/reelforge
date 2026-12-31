"use client";
/* The state of one open Studio: what plays, what is selected, and `run`, the one way to change the timeline. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, message } from "@/lib/api";
import type { Job, VideoState } from "@/lib/types";
import { useApp } from "../../App";
import { active as busy, useJob } from "../../useJob";
import type { Video } from "../useVideo";
import { Player } from "./player";
import { aboutOf, apply, fit, NONE, restore, uid, upgrade, type Assets, type Cmd, type Done, type Media, type Timeline } from "./timeline";

type Opened = { w: number; h: number; scenes: Assets["scenes"]; stale: string[]; undrawn: string[]; problem: string; job: Job | null; video: string };
export type Pick = { kind: "item" | "mark" | "caption"; id: string } | null;
export type Upload = { id: string; name: string; share: number; stage: string; error?: string };
type Past = { before: VideoState; about: string[]; added: string[] };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function useStudio(v: Video, id: string, st: VideoState) {
  const { toast, me } = useApp(); const web = !!me?.hosted; const [player] = useState(() => new Player()); const [info, setInfo] = useState<Opened | null>(null); const [err, setErr] = useState(""); const [jid, setJid] = useState<string | null>(null); const [pick, setPick] = useState<Pick>(null);
  const [draft, setDraft] = useState<VideoState | null>(null); const [uploads, setUploads] = useState<Upload[]>([]); const pool = useRef(new Map<string, Media>()); const past = useRef<Past[]>([]); const want = useRef(new Set<string>()); const picked = useRef<Pick>(null); const alive = useRef(true);
  const assets: Assets = useMemo(() => (info ? { scenes: info.scenes, w: info.w, h: info.h } : NONE), [info]); const latest = useRef(assets); useEffect(() => { latest.current = assets; }, [assets]);
  const select = useCallback((p: Pick) => { picked.current = p; setPick(p); }, []);

  /** Asks what is ready, and has missing clips made when that needs no AI. */
  const open = useCallback(async (after = false) => {
    try {
      if (!(await v.flush())) throw new Error("Your last changes are not saved yet. Studio opens when they are."); const r = await api<Opened>(`/projects/${id}/studio`); if (!alive.current) return; setInfo(r); setErr("");
      for (const s of [...want.current]) if (!r.stale.includes(s)) want.current.delete(s);
      if (r.job && busy(r.job)) return setJid(r.job.id); if (after && r.job?.status === "failed") return;
      if (!r.problem && r.stale.length && (!r.undrawn.length || r.undrawn.every((s) => want.current.has(s)))) await prepare.current();
    } catch (e) { if (alive.current) setErr(message(e)); }
  }, [id, v]);
  const prepare = useRef(async () => {});
  useEffect(() => { prepare.current = async () => { try { if (!(await v.flush())) throw new Error("Your last changes are not saved yet. Try again in a moment."); const { jobId } = await api<{ jobId: string }>(`/projects/${id}/studio`, { method: "POST" }); if (alive.current) setJid(jobId); } catch (e) { if (alive.current) setErr(message(e)); } }; }, [id, v]);
  const job = useJob(jid, (j) => { if (!busy(j)) { setJid(null); void openRef.current(true); if (j.status === "failed") setErr(j.error); } }); const openRef = useRef(open); useEffect(() => { openRef.current = open; }, [open]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per video
  useEffect(() => { alive.current = true; void openRef.current(); return () => { alive.current = false; player.close(); }; }, [id]);

  // the timeline follows the video: new scenes come in, removed ones go, and data from the first Studio is brought over
  const raw = st.studio as Timeline | undefined;
  useEffect(() => {
    if (!info) return; if (raw && raw.v !== 2 && info.stale.some((s) => !info.scenes[s])) return;
    v.adopt((s) => { let t = (s.studio as Timeline | undefined)?.v === 2 ? fit(s.studio as Timeline, s.scenes, assets) : upgrade(s.studio, s.scenes, assets); const lost = [...pool.current.values()].filter((m) => !t.media.some((x) => x.id === m.id)); if (lost.length) t = { ...t, media: [...t.media, ...lost] }; return t === s.studio ? s : { ...s, studio: t }; });
  }, [info, assets, raw, st.scenes, v]);
  const shown = draft ?? st; const tl = (shown.studio as Timeline | undefined)?.v === 2 ? (shown.studio as Timeline) : null;
  useEffect(() => { if (tl) player.set({ tl, subs: shown.subtitles, assets }); }, [player, tl, shown.subtitles, assets]);

  const context = useCallback(() => ({ playhead: player.shown, selected: picked.current?.kind === "item" ? picked.current.id : null, assets: latest.current }), [player]);
  const took = useCallback((before: VideoState, cmds: Cmd[], d: Done, key = "") => {
    v.edit(() => d.state, key); past.current = [...past.current.slice(-40), { before, about: cmds.flatMap((c) => aboutOf(c, before.studio as Timeline)), added: d.added }];
    if (d.added.length) select({ kind: "item", id: d.added[d.added.length - 1] }); else if (picked.current?.kind === "item" && !(d.state.studio as Timeline).items.some((i) => i.id === picked.current!.id)) select(null);
    if (d.scenes.length) { d.scenes.forEach((s) => want.current.add(s)); void prepare.current(); }
  }, [v, select]);
  /** Changes the timeline. Throws an EditError that says what to do instead. */
  const change = useCallback((cmds: Cmd[], key = "", ctx = context()): Done => { const before = v.state(); const d = apply(before, cmds, ctx); took(before, cmds, d, key); return d; }, [context, took, v]);
  /** The same, for buttons: a refusal is shown to the person. */
  const run = useCallback((cmds: Cmd | Cmd[], key = "") => { try { return change(Array.isArray(cmds) ? cmds : [cmds], key); } catch (e) { toast(message(e), { bad: true }); return null; } }, [change, toast]);
  /** Shows the result of a drag without keeping it. */
  const preview = useCallback((cmds: Cmd[] | null) => { if (!cmds) return setDraft(null); try { setDraft(apply(v.state(), cmds, context()).state); } catch { /* past a limit: the last good position stays */ } }, [context, v]);
  const settle = useCallback((cmds: Cmd[] | null) => { setDraft(null); if (cmds) run(cmds); }, [run]);
  /** Takes back the last edit about one thing, and leaves the later ones in place. */
  const undoAbout = useCallback((what: string) => {
    const n = past.current.findLastIndex((x) => x.about.includes(what)); if (n < 0) throw new Error(`There is no ${what === "captions" ? "subtitle change" : what} edit to undo.`); const p = past.current[n]; past.current.splice(n, 1); const gone = p.added.filter((a) => (v.state().studio as Timeline).items.some((i) => i.id === a));
    if (gone.length) v.edit(() => apply(v.state(), [{ op: "deleteClip", ids: gone }], context()).state); else v.edit((s) => restore(s, p.before, what));
  }, [context, v]);

  const add = useCallback(async (jobId: string, up: string, name: string): Promise<Media> => {
    for (;;) { await wait(500); const j = await api<Job & { result: { media?: Media } }>(`/jobs/${jobId}`); if (j.status === "done" && j.result.media) { const m = { ...j.result.media, name }; pool.current.set(m.id, m); v.adopt((s) => ((s.studio as Timeline)?.v === 2 ? apply(s, [{ op: "importMedia", item: m }], { playhead: 0, assets: latest.current }).state : s)); setUploads((l) => l.filter((x) => x.id !== up)); return m; } if (!busy(j)) throw new Error(j.error || "The import was stopped."); setUploads((l) => l.map((x) => (x.id === up ? { ...x, share: 1, stage: j.stage || "Waiting" } : x))); }
  }, [v]);
  /** Brings files in. The originals are copied as they are; Studio plays a light copy. */
  const bring = useCallback(async (files: File[], then?: (m: Media) => void) => {
    for (const f of files) {
      const up = uid(); setUploads((l) => [...l, { id: up, name: f.name, share: 0, stage: "Copying" }]);
      try {
        if (web && f.size > 20 << 20) throw new Error("The web version takes files up to 20 MB. Add this one in Reelforge on your computer; it then shows here too.");
        const jobId = await new Promise<string>((ok, no) => { const x = new XMLHttpRequest(); x.open("PUT", `/api/studio/media?name=${encodeURIComponent(f.name)}`); x.upload.onprogress = (e) => e.lengthComputable && setUploads((l) => l.map((u) => (u.id === up ? { ...u, share: e.loaded / e.total } : u))); x.onerror = () => no(new ApiError("The file did not arrive. Check that Reelforge is running, then try again.", 0)); x.onload = () => { let j: { jobId?: string; error?: string } = {}; try { j = JSON.parse(x.responseText); } catch { /* shown below */ } if (x.status === 200 && j.jobId) ok(j.jobId); else no(new ApiError(j.error || "The file could not be copied. Try again.", x.status)); }; x.setRequestHeader("content-type", "application/octet-stream"); x.send(f); });
        const m = await add(jobId, up, f.name); then?.(m);
      } catch (e) { setUploads((l) => l.map((x) => (x.id === up ? { ...x, error: message(e) } : x))); }
    }
  }, [add, web]);
  /** Opens the finished video as one clip, for videos whose scenes were not kept. */
  const useFinished = useCallback(async () => { const up = uid(); setUploads([{ id: up, name: "Finished video", share: 1, stage: "Opening" }]); try { const { jobId } = await api<{ jobId: string }>(`/projects/${id}/studio/finished`, { method: "POST" }); const m = await add(jobId, up, "Finished video"); v.edit((s) => { const t = s.studio as Timeline; const own = { ...s, studio: { ...t, known: [...new Set([...t.known, ...s.scenes.map((x) => x.id)])] }, subtitles: { ...s.subtitles, style: "none" as const } }; return apply(own, [{ op: "addMedia", media: m.id, track: "main" }], { playhead: 0, assets: latest.current }).state; }); } catch (e) { setUploads((l) => l.map((x) => (x.id === up ? { ...x, error: message(e) } : x))); } }, [add, id, v]);
  const forget = useCallback((media: string) => { pool.current.delete(media); run({ op: "removeMedia", media }); }, [run]);
  const draw = useCallback(() => { setErr(""); info?.undrawn.forEach((s) => want.current.add(s)); void prepare.current(); }, [info]);
  return { v, id, st: shown, tl, assets, info, err, setErr, job: busy(job) ? job : null, open, draw, forget, player, pick, select, run, change, preview, settle, dragging: !!draft, undoAbout, context, bring, uploads, clearUpload: (x: string) => setUploads((l) => l.filter((u) => u.id !== x)), useFinished, drawing: want };
}
export type Studio = ReturnType<typeof useStudio>;
