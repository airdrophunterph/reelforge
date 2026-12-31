"use client";
/* Listening on this Mac. The app window turns speech into words by itself, on the device; nothing said leaves the computer.
   The page only tells it when to listen, and gets the words as they come. */
import { useCallback, useEffect, useRef, useState } from "react";
import { isStop, Listener } from "./phrases";

type Bridge = { postMessage: (m: string) => void };
const bridge = () => (typeof window === "undefined" ? undefined : (window as unknown as { webkit?: { messageHandlers?: { studioVoice?: Bridge } } }).webkit?.messageHandlers?.studioVoice);
export type VoiceMode = "off" | "starting" | "listening" | "holding";

export function useVoice(o: { onPhrase: (t: string) => void; onStop: () => void }) {
  const [mode, setMode] = useState<VoiceMode>("off"); const [heard, setHeard] = useState(""); const [error, setError] = useState(""); const [can, setCan] = useState(false); const cb = useRef(o); const line = useRef(new Listener()); const now = useRef<VoiceMode>("off"); const words = useRef(""); const stopped = useRef(false);
  useEffect(() => { cb.current = o; }); const set = (m: VoiceMode) => { now.current = m; setMode(m); };
  // eslint-disable-next-line react-hooks/set-state-in-effect -- only the browser knows whether the app is around it
  useEffect(() => { setCan(!!bridge()); }, []);
  useEffect(() => {
    const give = (l: string[]) => l.forEach((p) => cb.current.onPhrase(p)); const clear = () => { words.current = ""; setHeard(""); };
    const on = (e: Event) => {
      const { kind, text } = (e as CustomEvent<{ kind: string; text: string }>).detail; if (now.current === "off" && kind !== "error") return;
      if (kind === "ready") { if (now.current === "starting") set("listening"); } else if (kind === "partial") { words.current = text; setHeard(text); if (!stopped.current && isStop(text)) { stopped.current = true; cb.current.onStop(); } else if (!stopped.current) give(line.current.feed(text, performance.now())); }
      else if (kind === "final" || kind === "released") { const rest = line.current.finish(text); if (!stopped.current && !isStop(text)) give(rest); else if (!stopped.current) cb.current.onStop(); stopped.current = false; clear(); if (kind === "released") set("off"); }
      else if (kind === "error") { set("off"); clear(); setError(text); }
    };
    // words that have settled are used even when nothing new is heard
    const tick = setInterval(() => { if (words.current && !stopped.current) give(line.current.feed(words.current, performance.now())); }, 250);
    addEventListener("studioSpeech", on); return () => { removeEventListener("studioSpeech", on); clearInterval(tick); if (now.current !== "off") bridge()?.postMessage("stop"); };
  }, []);
  const begin = useCallback((m: "start" | "hold") => { setError(""); line.current = new Listener(); stopped.current = false; words.current = ""; setHeard(""); set(m === "hold" ? "holding" : "starting"); bridge()?.postMessage(m); }, []);
  const stop = useCallback(() => { const w = words.current; set("off"); setHeard(""); words.current = ""; bridge()?.postMessage("stop"); if (w && !stopped.current) line.current.finish(w).forEach((p) => cb.current.onPhrase(p)); }, []);
  const release = useCallback(() => { if (now.current === "holding") bridge()?.postMessage("release"); }, []);
  return { can, mode, heard, error, start: useCallback(() => begin("start"), [begin]), stop, hold: useCallback(() => { if (now.current === "off") begin("hold"); }, [begin]), release };
}
export type Voice = ReturnType<typeof useVoice>;
