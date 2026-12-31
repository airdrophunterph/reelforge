"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, fileUrl, message } from "@/lib/api";
import type { Job, LineAudio } from "@/lib/types";
import { active, useJob } from "../useJob";
import type { Video } from "./useVideo";

/** The AI writer decides how each line is said. Answers with how many lines it directed. */
export const directScript = async (v: Pick<Video, "remote">, id: string, body: { only?: number[]; all?: boolean } = {}) => (await v.remote(() => api<{ lines: number }>(`/projects/${id}/direct`, { method: "POST", body }))).lines;

/** The recordings of a video's lines. A line whose words, voice or direction changed has none until it is recorded again. */
export function useLines(id: string, rev: number, onError: (m: string) => void, onWait: () => void) {
  const [lines, setLines] = useState<(LineAudio | null)[]>([]); const [jid, setJid] = useState<string | null>(null); const [err, setErr] = useState(""); const [ready, setReady] = useState(false); const seen = useRef(0);
  const load = useCallback(async () => {
    const me = ++seen.current;
    try { const r = await api<{ lines: (LineAudio | null)[]; job: Job | null }>(`/projects/${id}/voice`); if (seen.current === me) { setLines(r.lines); setErr(""); if (active(r.job)) setJid(r.job!.id); } }
    catch (e) { if (seen.current === me) setErr(message(e)); }
    finally { if (seen.current === me) setReady(true); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a save gives the video a new rev, and lines may no longer fit
  }, [id, rev]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads from the server
  useEffect(() => { void load(); }, [load]);
  const job = useJob(jid, (j) => { void load(); if (!active(j)) { setJid(null); if (j.status === "failed") onError(j.error); } });
  /** Records one line, or all that have no recording. Answers with the sound of a single line. */
  const record = useCallback(async (line?: number): Promise<LineAudio | null> => {
    const { jobId } = await api<{ jobId: string }>(`/projects/${id}/voice`, { method: "POST", body: line === undefined ? {} : { line } });
    if (line === undefined) { setJid(jobId); return null; }
    for (let i = 0; i < 900; i++) {
      await new Promise((r) => setTimeout(r, i < 4 ? 250 : 700)); const j = await api<Job>(`/jobs/${jobId}`);
      if (i === 7 && j.status === "queued") onWait(); if (j.status === "failed") throw new Error(j.error); if (j.status === "canceled") return null;
      if (j.status === "done") { await load(); return j.result.audio && j.result.info ? { file: j.result.audio, info: j.result.info } : null; }
    }
    throw new Error("The voice took too long. Check This computer in Settings, then try again.");
  }, [id, load, onWait]);
  return { lines, job: active(job) ? job : null, record, err, ready, load };
}

/** Plays recorded lines one after the other, with the pauses they will have in the video. */
export function useLinePlayer(lines: (LineAudio | null)[], onError: (m: string) => void) {
  const [on, setOn] = useState(-1); const [at, setAt] = useState(0); const el = useRef<HTMLAudioElement | null>(null); const run = useRef(0); const now = useRef(lines); const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { now.current = lines; }, [lines]);
  const stop = useCallback(() => { run.current++; clearTimeout(timer.current); el.current?.pause(); setOn(-1); setAt(0); }, []);
  useEffect(() => stop, [stop]);
  /** Called inside a click, before anything is awaited, so that phones allow the sound later. */
  const wake = useCallback(() => { stop(); el.current = new Audio(); return run.current; }, [stop]);
  const play = useCallback((from: number, all: boolean, given?: LineAudio, me = wake()) => {
    const a = el.current!; let i = from;
    const go = () => {
      const l = i === from && given ? given : now.current[i]; if (run.current !== me) return; if (!l) return stop();
      a.src = fileUrl(l.file); setOn(i); setAt(0); a.ontimeupdate = () => { if (run.current === me) setAt(a.currentTime); };
      a.onended = () => { if (run.current !== me) return; i++; if (!all || i >= now.current.length) return stop(); timer.current = setTimeout(go, l.info.after * 1000); };
      a.play().catch((e) => { if (run.current === me) { stop(); onError(message(e)); } });
    };
    go();
  }, [wake, stop, onError]);
  return { on, at, play, stop, wake };
}
