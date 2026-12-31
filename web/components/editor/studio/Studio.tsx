"use client";
/* Studio: the editing room. Everything here changes the timeline through useStudio's `run`, whether a hand, the AI or a voice asks. */
import { useEffect, useRef, useState } from "react";
import { fileUrl } from "@/lib/api";
import { useApp } from "../../App";
import { Button, Icon, Notice, Progress, Skeleton } from "../../ui";
import type { StageProps } from "../Editor";
import Assistant from "./Assistant";
import { useNarrow } from "./bits";
import Inspector from "./Inspector";
import Library, { PANES, type Pane } from "./Library";
import Preview, { type Tool } from "./Preview";
import "./studio.css";
import { end, FPS, length, main } from "./timeline";
import Tracks from "./Tracks";
import { useAssistant } from "./useAssistant";
import { useStudio } from "./useStudio";
import { useVoice } from "./useVoice";

const AI: Record<string, string> = { claude_cli: "Claude Code", codex_cli: "Codex", openai: "OpenAI", anthropic: "Anthropic", ollama: "Ollama" }; const memory = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }; const remember = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* not kept */ } };

export default function Studio({ v, p, st, go }: StageProps) {
  const s = useStudio(v, p.id, st); const { conns } = useApp(); const brains = (conns ?? []).filter((c) => c.kind === "brain"); const brain = brains.find((c) => c.isDefault) ?? brains[0]; const ai = brain ? (AI[brain.provider] ?? "your AI") : ""; const [pane, setPane] = useState<Pane | null>("media"); const [tool, setTool] = useState<Tool>("point"); const [frame, setFrame] = useState(() => memory("rf-studio-frame", "1") === "1"); const [talk, setTalk] = useState(() => memory("rf-studio-talk", "1") === "1"); const [tab, setTab] = useState<"add" | "edit" | "ask">("edit"); const narrow = useNarrow(700);
  const a = useAssistant(s, frame && !!brain); const voice = useVoice({ onPhrase: a.say, onStop: a.stop }); const { player, tl } = s; const keys = useRef<(e: KeyboardEvent, up: boolean) => void>(() => {});
  useEffect(() => { document.documentElement.dataset.studio = ""; return () => { delete document.documentElement.dataset.studio; }; }, []);
  useEffect(() => {
    keys.current = (e, up) => {
      const t = e.target as HTMLElement; if (!tl || document.querySelector("dialog[open]") || t.matches("input:not([type=range]):not([type=checkbox]),textarea,select")) return; if (e.code === "KeyV" && voice.can && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); if (up) voice.release(); else if (!e.repeat) voice.hold(); return; } if (up) return;
      const range = t.matches("input[type=range]"); const id = s.pick?.kind === "item" ? s.pick.id : null; const i = tl.items.find((x) => x.id === id); const now = player.shown; const cmd = e.metaKey || e.ctrlKey; const did = () => { e.preventDefault(); };
      if (cmd) { if (e.key.toLowerCase() === "d" && id) { did(); s.run({ op: "duplicateClip", id }); } return; } if (e.altKey) return;
      if (e.key === " " && !t.matches("button,summary,input[type=checkbox]")) { did(); player.toggle(); } else if (e.key === " " && t.matches("[data-clip]")) { did(); player.toggle(); }
      else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !range) { did(); player.pause(); player.seek(player.t + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 1 : 1 / FPS)); } else if (e.key === "Home") { did(); player.seek(0); } else if (e.key === "End") { did(); player.seek(length(tl)); }
      else if (e.key.toLowerCase() === "s") { did(); s.run({ op: "splitClip", at: now }); } else if (e.key === "Delete" || e.key === "Backspace") { if (s.pick) did(); if (id) s.run({ op: "deleteClip", id }); else if (s.pick?.kind === "mark") { s.run({ op: "deleteMark", id: s.pick.id }); s.select(null); } }
      else if (e.key.toLowerCase() === "i" && i && now > i.at) { did(); s.run({ op: "trimClip", id: i.id, start: now }); } else if (e.key.toLowerCase() === "o" && i && now < end(i)) { did(); s.run({ op: "trimClip", id: i.id, end: now }); } else if (e.key.toLowerCase() === "k" && i) { did(); s.run({ op: "setKeyframe", id: i.id, at: now }); }
      else if (e.key === "+" || e.key === "=" || e.key === "-") { did(); document.querySelector<HTMLButtonElement>(`.st-bar [aria-label="Zoom the timeline ${e.key === "-" ? "out" : "in"}"]`)?.click(); } else if (e.key === "Escape") { if (tool !== "point") setTool("point"); else s.select(null); }
    };
  });
  useEffect(() => { const d = (e: KeyboardEvent) => keys.current(e, false), u = (e: KeyboardEvent) => keys.current(e, true); addEventListener("keydown", d); addEventListener("keyup", u); return () => { removeEventListener("keydown", d); removeEventListener("keyup", u); }; }, []);
  const [seen, setSeen] = useState(s.pick); if (s.pick !== seen) { setSeen(s.pick); if (s.pick && narrow) setTab("edit"); }

  const { info } = s; const content = !!tl && main(tl).length > 0;
  if (!info) return <div className="p-4 md:p-8">{s.err ? <Notice kind="bad" title="Studio did not open" action={<Button onClick={() => void s.open()}>Try again</Button>}>{s.err}</Notice> : <Skeleton rows={3} />}</div>;
  if (!content) return <Start s={s} ai={ai} go={go} />;
  const say = (t: string) => { a.say(t); if (narrow) setTab("ask"); else if (!talk) setTalk(true); };
  const helper = <Assistant s={s} a={a} voice={voice} ai={ai} frame={frame} onFrame={(x) => { setFrame(x); remember("rf-studio-frame", x ? "1" : "0"); }} />; const props = <Inspector s={s} onAsk={say} ai={!!brain} />; const missing = info.undrawn.filter((x) => !s.drawing.current.has(x) && (!tl.known.includes(x) || tl.items.some((i) => i.src === x)));
  const rail = <nav aria-label="Add to the video" className="st-rail">{PANES.map(([id, l, ic]) => <button type="button" key={id} aria-pressed={pane === id} onClick={() => setPane(!narrow && pane === id ? null : id)}><Icon n={ic} />{l}</button>)}</nav>;
  return (
    <div className="st" data-pane={pane && !narrow ? "" : undefined}>
      {(s.err || missing.length > 0 || info.problem) && <div className="st-news">{s.err ? <Notice kind="bad" title="A scene could not be prepared" action={<div className="flex gap-2"><Button onClick={() => s.draw()}>Try again</Button><Button onClick={() => s.setErr("")}>Close</Button></div>}>{s.err}</Notice> : missing.length > 0 ? <Notice title={missing.length === 1 ? "One scene is not drawn yet" : `${missing.length} scenes are not drawn yet`} action={<Button disabled={!brain || !!s.job} busy={!!s.job} onClick={s.draw}>{missing.length === 1 ? "Draw it" : "Draw them"}</Button>}>They come in at their place when they are ready.</Notice> : null}</div>}
      {!narrow && rail}{!narrow && pane && <section aria-label={PANES.find((x) => x[0] === pane)![1]} className="st-lib"><Library s={s} pane={pane} /></section>}
      <Preview s={s} tool={tool} setTool={setTool} />
      {!narrow && <aside aria-label="Properties and assistant" className="st-side-bar"><div className="st-scrolls">{props}</div><section aria-label="Assistant" className="st-helper" data-open={talk || undefined}><button type="button" className="st-fold" aria-expanded={talk} onClick={() => { setTalk(!talk); remember("rf-studio-talk", talk ? "0" : "1"); }}><Icon n="spark" size={18} />Assistant{voice.mode !== "off" && <span className="t-small text-soft">Listening</span>}<Icon n={talk ? "down" : "up"} size={18} className="ml-auto" /></button>{talk && helper}</section></aside>}
      <Tracks s={s} range={tool === "range"} onRange={() => setTool("point")}>{!narrow && <Button look="mark" className="ml-2" onClick={() => go("export")}>Continue to export</Button>}</Tracks>
      {narrow && <section aria-label="Tools" className="st-tabs"><div role="tablist" className="st-tablist">{([["add", "Add"], ["edit", "Change"], ["ask", "Ask"]] as const).map(([id, l]) => <button type="button" key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{l}</button>)}</div>{tab === "add" ? <>{rail}<div className="p-4">{pane && <Library s={s} pane={pane} />}</div></> : tab === "edit" ? props : helper}</section>}
      {narrow && <div className="st-go"><Button look="mark" className="w-full" onClick={() => go("export")}>Continue to export</Button></div>}
    </div>
  );
}

/** Before there is anything on the timeline. */
function Start({ s, ai, go }: { s: ReturnType<typeof useStudio>; ai: string; go: StageProps["go"] }) {
  const { info, job } = s; const file = useRef<HTMLInputElement>(null); const up = s.uploads[0]; const n = info!.undrawn.length; const bring = (l: FileList | null) => { if (l?.length) void s.bring([...l], (m) => m.kind !== "audio" && s.run({ op: "addMedia", media: m.id, track: "main" })); };
  const own = <><input ref={file} type="file" multiple className="sr-only" tabIndex={-1} aria-label="Pictures and video files" accept="image/png,image/jpeg,image/webp,image/gif,video/*,.mkv,.mov" onChange={(e) => { bring(e.target.files); e.target.value = ""; }} /><Button icon="plus" onClick={() => file.current?.click()}>Start with my own files</Button></>;
  if (job) return <div className="mx-auto max-w-lg p-6 md:pt-20"><h2 className="t-head">Getting your scenes ready to edit</h2><p className="mt-2 mb-5 text-soft">{n ? "Your AI draws each scene once. Scenes that are finished are kept, so you can close this and come back." : "This happens once, and takes a few seconds for each scene."}</p><Progress value={job.progress} label="Preparing" /><p role="status" className="mt-2 flex justify-between gap-4 text-soft"><span>{job.stage || "Waiting for the video that is being made"}</span><span className="num">{Math.round(job.progress * 100)}%</span></p></div>;
  if (up && !up.error) return <div className="mx-auto max-w-lg p-6 md:pt-20"><h2 className="t-head">Opening {up.name}</h2><div className="mt-5"><Progress value={up.share} label={up.name} /></div><p role="status" className="mt-2 text-soft">{up.stage}</p></div>;
  return (
    <div className="mx-auto max-w-lg p-6 md:pt-16">
      {(s.err || up?.error) && <div className="mb-6"><Notice kind="bad" title="That did not work" action={<Button onClick={() => { if (up) s.clearUpload(up.id); void s.open(); }}>Try again</Button>}>{s.err || up?.error}</Notice></div>}
      {info!.video ? <><video className="media mb-6 max-h-64 w-auto" src={fileUrl(info!.video)} preload="metadata" muted playsInline aria-label="The finished video" /><h2 className="t-head">Edit this video</h2></> : <h2 className="t-head">Nothing to edit yet</h2>}
      {info!.problem ? <p className="mt-2 text-soft">{info!.problem}</p> : n > 0 ? <p className="mt-2 text-soft">{n === 1 ? "One scene is" : `${n} scenes are`} not drawn yet. With the scenes drawn, you can change each one by itself. Your AI needs several minutes for each scene{info!.video ? ", or you can edit the finished video as one clip now" : ""}.</p> : <p className="mt-2 text-soft">Write a script and plan the scenes first, or start with your own files.</p>}
      <div className="mt-5 flex flex-wrap gap-2">{info!.video && <Button look="mark" onClick={() => void s.useFinished()}>Edit the finished video</Button>}{n > 0 && !info!.problem && <Button look={info!.video ? "plain" : "mark"} disabled={!ai} onClick={s.draw}>{n === 1 ? "Draw the scene" : `Draw ${n} scenes`}</Button>}{info!.problem && !info!.video && <Button look="mark" onClick={() => go("script")}>Go to the script</Button>}{own}</div>{n > 0 && !ai && !info!.problem && <p className="t-small mt-3 text-soft">Connect an AI in Settings to draw scenes.</p>}
    </div>
  );
}
