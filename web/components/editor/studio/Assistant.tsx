"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Button, Icon, IconButton, Spinner } from "../../ui";
import { Toggle } from "./bits";
import type { Assistant as A } from "./useAssistant";
import type { Studio } from "./useStudio";
import type { Voice } from "./useVoice";

export default function Assistant({ s, a, voice, ai, frame, onFrame }: { s: Studio; a: A; voice: Voice; ai: string; frame: boolean; onFrame: (v: boolean) => void }) {
  const [t, setT] = useState(""); const log = useRef<HTMLDivElement>(null); useEffect(() => { if (a.turns.length || voice.heard) log.current?.scrollTo({ top: log.current.scrollHeight }); }, [a.turns, voice.heard]); const on = voice.mode !== "off"; const send = () => { if (t.trim()) { a.say(t); setT(""); } };
  const state = a.thinking ? "Thinking" : s.job ? s.job.stage || "Waiting to draw" : voice.mode === "listening" ? "Listening" : voice.mode === "holding" ? "Listening while you hold" : voice.mode === "starting" ? "Turning the microphone on" : a.turns.at(-1)?.who === "studio" ? { done: "Done", failed: "That did not work", stopped: "Stopped" }[a.turns.at(-1)!.state as "done"] ?? "Ready" : "Ready";
  return (
    <div className="st-ask"><p role="status" className="st-state" data-live={on || undefined}>{a.thinking || s.job ? <Spinner size={16} /> : <Icon n={on ? "mic" : "check"} size={16} />}<span className="truncate">{state}</span>{s.job && !a.thinking && <span className="num text-soft">{Math.round(s.job.progress * 100)}%</span>}</p>
      <div ref={log} className="st-log" role="log" aria-label="Conversation" tabIndex={0}>
        {!a.turns.length && <div className="text-soft"><p>Say or type what to change. You can ask for several things at once.</p><p className="mt-2">“Cut the first two seconds, lower the music and make the subtitles yellow.”</p>{!ai && <p className="mt-2">Common edits work right away. For anything else, <Link className="link" href="/settings">connect an AI in Settings</Link>.</p>}</div>}
        {a.turns.map((x) => <div key={x.id} data-who={x.who} data-state={x.state}><p>{x.text}</p>{x.undo && x.id === a.turns.at(-1)?.id && <button type="button" className="link t-small" onClick={() => a.say("undo")}>Undo</button>}</div>)}
        {voice.heard && <div data-who="you" data-state="heard"><p>{voice.heard}</p></div>}
      </div>
      {voice.error && <p role="alert" className="t-small flex gap-1.5 px-4 pb-2 text-bad"><Icon n="warn" size={16} />{voice.error}</p>}
      <form className="st-say" onSubmit={(e) => { e.preventDefault(); send(); }}><textarea aria-label="What to change" rows={1} className="field" placeholder="What should change?" value={t} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }} />{a.thinking ? <IconButton icon="stop" look="ink" label="Stop" onClick={() => a.stop()} /> : <IconButton icon="send" look="ink" type="submit" label="Send" disabled={!t.trim()} />}</form>
      <div className="st-mic">{voice.can ? <><Button icon="mic" aria-pressed={on && voice.mode !== "holding"} className={on && voice.mode !== "holding" ? "st-on" : ""} onClick={() => (on ? voice.stop() : voice.start())}>{on && voice.mode !== "holding" ? "Stop listening" : "Listen"}</Button><Button aria-pressed={voice.mode === "holding"} className={voice.mode === "holding" ? "st-on" : ""} disabled={voice.mode === "listening" || voice.mode === "starting"} onPointerDown={(e) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); voice.hold(); }} onPointerUp={voice.release} onPointerCancel={voice.release} onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); voice.hold(); } }} onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") voice.release(); }}>Hold to talk</Button></> : <p className="t-small text-soft">Voice works in the Reelforge app for Mac, which understands speech on the computer itself.</p>}</div>
      {ai && <div className="px-4 pb-3"><Toggle label={`Let ${ai} see the current picture`} on={frame} onChange={onFrame} /></div>}
    </div>
  );
}
