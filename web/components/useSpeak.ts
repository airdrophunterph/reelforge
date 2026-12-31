"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, fileUrl, message } from "@/lib/api";
import type { Audio as Voice, Emotion, Job } from "@/lib/types";

/** Speaks one line at a time. `busy` is the line being prepared, `on` the one playing. */
export function useSpeak(onError: (m: string) => void) {
  const [busy, setBusy] = useState(""); const [on, setOn] = useState(""); const el = useRef<HTMLAudioElement | null>(null); const run = useRef(0);
  const stop = useCallback(() => { run.current++; el.current?.pause(); el.current = null; setBusy(""); setOn(""); }, []);
  useEffect(() => stop, [stop]);
  const speak = useCallback(async (key: string, v: Voice, text: string, emotion: Emotion = "conversational", take = 0, language?: string) => {
    stop(); const me = run.current; setBusy(key);
    const a = new Audio(); el.current = a; // made inside the click, so phones allow it to play later
    try {
      const { jobId } = await api<{ jobId: string }>("/voice/preview", { body: { provider: v.provider, voice: v.voice, text, emotion, speed: v.speed, take, language } });
      for (let i = 0; ; i++) {
        if (i > 600) throw new Error("The voice took too long. Check that Reelforge's worker is running in Settings, This computer.");
        await new Promise((r) => setTimeout(r, i < 4 ? 250 : 700)); if (run.current !== me) return;
        const j = await api<Job>(`/jobs/${jobId}`); if (run.current !== me) return;
        if (j.status === "failed") throw new Error(j.error); if (j.status === "canceled") return stop();
        if (j.status === "done") { a.src = fileUrl(j.result.audio!); a.onended = () => { if (run.current === me) setOn(""); }; await a.play(); setBusy(""); setOn(key); return; }
      }
    } catch (e) { if (run.current === me) { stop(); onError(message(e)); } }
  }, [onError, stop]);
  return { speak, stop, busy, on };
}
