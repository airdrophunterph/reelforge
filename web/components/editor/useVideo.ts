"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, message } from "@/lib/api";
import type { Project, VideoState } from "@/lib/types";

/** Unsaved edits are also kept in this browser, so a crash or a closed window loses nothing. */
const draft = {
  key: (id: string) => "rf-draft-" + id,
  put(x: Project) { try { localStorage.setItem(this.key(x.id), JSON.stringify({ rev: x.rev, state: x.state })); } catch { /* full or not allowed: the server copy still follows */ } },
  drop(id: string) { try { localStorage.removeItem(this.key(id)); } catch { /* nothing kept */ } },
  get(x: Project): VideoState | null { try { const d = JSON.parse(localStorage.getItem(this.key(x.id)) ?? "null"); return d && d.rev === x.rev && d.state?.scenes ? d.state : null; } catch { return null; } },
};
export type SaveState = "saved" | "waiting" | "saving" | "offline" | "conflict" | "gone";

/** One open video: its saved copy, the edits on screen, and the loop that turns the second into the first. */
export function useVideo(id: string) {
  const [p, setP] = useState<Project | null>(null); const [err, setErr] = useState(""); const [save, setSave] = useState<SaveState>("saved"); const [past, setPast] = useState(0); const [next, setNext] = useState(0);
  const now = useRef<Project | null>(null); const dirty = useRef(false); const run = useRef<Promise<boolean> | null>(null); const timer = useRef<ReturnType<typeof setTimeout>>(undefined); const hold = useRef<Promise<void> | null>(null);
  const undoL = useRef<VideoState[]>([]); const redoL = useRef<VideoState[]>([]); const mark = useRef<{ key: string; at: number }>({ key: "", at: 0 });
  const [found, setFound] = useState(false); const local = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = useCallback((x: Project) => { now.current = x; setP(x); }, []); const counts = () => { setPast(undoL.current.length); setNext(redoL.current.length); };

  const load = useCallback(async () => {
    setErr("");
    try { const x = await api<Project>(`/projects/${id}`); dirty.current = false; undoL.current = []; redoL.current = []; counts(); setSave("saved"); const d = draft.get(x); show({ ...x, state: d ?? { ...x.state, scenes: x.state.scenes ?? [] } }); if (d) { dirty.current = true; setSave("waiting"); setFound(true); } }
    catch (e) { setErr(e instanceof ApiError && e.status === 404 ? "404" : message(e)); }
  }, [id, show]);

  /** Sends what changed and resolves true once the server has it. Only one save runs at a time, and edits made meanwhile follow it. */
  const again = useRef<() => Promise<boolean>>(async () => true);
  const flush = useCallback((): Promise<boolean> => {
    clearTimeout(timer.current); if (hold.current) return hold.current.then(() => again.current()); if (run.current) return run.current.then(() => (dirty.current ? again.current() : true));
    if (!dirty.current || !now.current) return Promise.resolve(true);
    const x = now.current; dirty.current = false; setSave("saving");
    run.current = api<{ rev: number }>(`/projects/${id}`, { method: "PATCH", body: { title: x.title, state: x.state, rev: x.rev } }).then(({ rev }) => { show({ ...now.current!, rev, updatedAt: new Date().toISOString() }); setSave(dirty.current ? "waiting" : "saved"); if (!dirty.current) { clearTimeout(local.current); draft.drop(id); } return true; }, (e) => {
      dirty.current = true; const s = e instanceof ApiError ? e.status : 0;
      setSave(s === 409 ? "conflict" : s === 404 ? "gone" : "offline"); if (s !== 409 && s !== 404) timer.current = setTimeout(() => void again.current(), 5000); return false;
    }).finally(() => { run.current = null; });
    return run.current.then((ok) => (ok && dirty.current ? again.current() : ok));
  }, [id, show]);
  useEffect(() => { again.current = flush; }, [flush]);
  useEffect(() => { if (found) void flush(); }, [found, flush]);

  const put = useCallback((x: Project) => { show(x); dirty.current = true; clearTimeout(local.current); local.current = setTimeout(() => { if (dirty.current && now.current) draft.put(now.current); }, 120); setSave((s) => (s === "conflict" || s === "gone" ? s : "waiting")); clearTimeout(timer.current); timer.current = setTimeout(() => void flush(), 700); }, [flush, show]);
  /** `key` joins quick edits of one field into a single undo step. */
  const edit = useCallback((f: (s: VideoState) => VideoState, key = "") => {
    const x = now.current; if (!x) return; const st = f(x.state); if (st === x.state) return;
    if (!key || mark.current.key !== key || Date.now() - mark.current.at > 1500) { undoL.current = [...undoL.current.slice(-49), x.state]; redoL.current = []; counts(); }
    mark.current = { key, at: Date.now() }; put({ ...x, state: st });
  }, [put]);
  /** A change the program makes by itself, such as fitting the timeline to new scenes. It is saved, but it is not an undo step. */
  const adopt = useCallback((f: (s: VideoState) => VideoState) => { const x = now.current; if (!x) return; const st = f(x.state); if (st !== x.state) put({ ...x, state: st }); }, [put]);
  /** Lets the server change this video, as one step that can be undone. Whatever the person changes meanwhile stays: only the lines they left alone take the server's version. */
  const remote = useCallback(async <T,>(f: () => Promise<T>): Promise<T> => {
    if (!(await flush()) || !now.current) throw new Error("Your last changes are not saved yet. Try again in a moment.");
    const base = now.current.state; let free = () => {}; hold.current = new Promise<void>((k) => { free = k; });
    try {
      const out = await f(); const x = await api<Project>(`/projects/${id}`); const mine = now.current!; const theirs = { ...x.state, scenes: x.state.scenes ?? [] };
      undoL.current = [...undoL.current.slice(-49), mine.state]; redoL.current = []; mark.current = { key: "", at: 0 }; counts();
      if (mine.state === base) { show({ ...x, title: mine.title, state: theirs }); if (!dirty.current) { draft.drop(id); setSave("saved"); } }
      else { const was = base.script?.sentences ?? []; put({ ...mine, rev: x.rev, state: { ...mine.state, audio: mine.state.audio === base.audio ? theirs.audio : mine.state.audio, script: mine.state.script && { ...mine.state.script, sentences: mine.state.script.sentences.map((l) => { const k = was.indexOf(l); return (k >= 0 && theirs.script?.sentences[k]) || l; }) } } }); }
      return out;
    } finally { hold.current = null; free(); }
  }, [id, show, flush, put]);
  const step = useCallback((from: typeof undoL, to: typeof undoL) => { const x = now.current; const s = from.current.pop(); if (!x || !s) return; to.current.push(x.state); mark.current = { key: "", at: 0 }; counts(); put({ ...x, state: s }); }, [put]);
  const undo = useCallback(() => step(undoL, redoL), [step]); const redo = useCallback(() => step(redoL, undoL), [step]);
  const rename = useCallback((title: string) => { if (now.current && title.trim() && title !== now.current.title) put({ ...now.current, title: title.trim() }); }, [put]);
  /** After a conflict: keep what is on screen. The other version stays in History. */
  const keepMine = useCallback(async () => { try { const o = await api<Project>(`/projects/${id}`); await api(`/projects/${id}`, { method: "PATCH", body: { rev: o.rev, state: o.state, snapshot: "Changed somewhere else" } }).then((r) => show({ ...now.current!, rev: (r as { rev: number }).rev })); dirty.current = true; setSave("waiting"); await flush(); } catch (e) { setErr(message(e)); } }, [id, flush, show]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads from the server once
    void load();
    const back = () => { if (dirty.current) void flush(); }; const leave = (e: BeforeUnloadEvent) => { if (dirty.current || run.current) { e.preventDefault(); void flush(); } };
    addEventListener("online", back); addEventListener("rf-signed-in", back); addEventListener("beforeunload", leave);
    return () => { removeEventListener("online", back); removeEventListener("rf-signed-in", back); removeEventListener("beforeunload", leave); back(); };
  }, [load, flush]);
  const state = useCallback(() => now.current!.state, []);
  /** Keeps a named copy in History before something large is replaced. */
  const keep = useCallback(async (snapshot: string) => { if (!(await flush()) || !now.current) throw new Error("Your last changes are not saved yet. Try again in a moment."); const { rev } = await api<{ rev: number }>(`/projects/${id}`, { method: "PATCH", body: { rev: now.current.rev, state: now.current.state, snapshot } }); show({ ...now.current, rev }); }, [id, flush, show]);
  return { state, keep, remote, p, err, save, load, flush, edit, adopt, found, rename, undo, redo, canUndo: past > 0, canRedo: next > 0, keepMine };
}
export type Video = ReturnType<typeof useVideo>;
