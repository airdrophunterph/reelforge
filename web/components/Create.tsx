"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, fileUrl, message } from "@/lib/api";
import { COUNTS, ideasFor, LANGUAGES, LENGTHS, lookName, SHAPES } from "@/lib/catalog";
import { ago, clock, phaseOf, PHASES, renderMinutes, scenesFor, scriptWords, span } from "@/lib/story";
import type { Config, SeriesKind, Style, Topic, VideoRow } from "@/lib/types";
import { useApp } from "./App";
import { Kind } from "./Continue";
import { Clip, lookSrc } from "./Look";
import { usePace } from "./usePace";
import StyleDialog from "./StyleDialog";
import { Button, Icon, Input, Notice, Progress, Segmented, Select, Textarea } from "./ui";

const HELP = { idea: "A sentence is enough.", script: "Your words are used exactly as written.", page: "Reelforge reads the page and writes a script from it. Public pages only." };

export default function Create() {
  const router = useRouter(); const { me, conns, writer, toast } = useApp(); const d = me!.prefs.defaults;
  const [mode, setMode] = useState<NonNullable<Topic["mode"]>>("idea"); const [text, setText] = useState(""); const [url, setUrl] = useState(""); const [err, setErr] = useState("");
  const [cfg, setCfg] = useState<Partial<Config>>({}); const [styles, setStyles] = useState<string[]>(d?.styles ?? []); const [all, setAll] = useState<Style[]>([]); const [picking, setPicking] = useState(false);
  const [videos, setVideos] = useState<VideoRow[] | null>(null); const [busy, setBusy] = useState(""); const [parts, setParts] = useState("1"); const [kind, setKind] = useState<SeriesKind>("story"); const many = mode !== "script" && parts !== "1";
  const val = (k: keyof Config, f: string) => cfg[k] ?? d?.config?.[k] ?? f; const set = (k: keyof Config, v: string) => setCfg((c) => ({ ...c, [k]: v }));
  const working = videos?.some((v) => phaseOf(v) === "making");
  useEffect(() => { void api<Style[]>("/skills").then(setAll).catch(() => {}); }, []);
  useEffect(() => { let live = true; const f = () => void api<VideoRow[]>("/projects").then((l) => live && setVideos(l)).catch(() => {}); f(); const t = working ? setInterval(f, 4000) : undefined; return () => { live = false; clearInterval(t); }; }, [working]);

  const pace = usePace(); const secs = mode === "script" ? scriptWords([{ text, emotion: "conversational", take: 0 }]) / 2.65 : Number(val("duration", "30")); const scenes = scenesFor(secs); const takes = span(renderMinutes(scenes, pace, secs > 100));
  const go = async (now: boolean) => {
    const t = text.trim();
    if (mode === "page" ? !/^https?:\/\/\S+\.\S+/.test(url.trim()) : !t) { if (now || mode === "page") { setErr(mode === "page" ? "Paste a full link that starts with https://." : mode === "script" ? "Paste your script first." : "Write one sentence about the video first."); document.getElementById(mode === "page" ? "c-url" : "c-text")?.focus(); return; } }
    setErr(""); setBusy(now ? "make" : "open");
    try {
      if (many) { const r = await api<{ id: string }>("/series", { body: { topic: { text: t, url: mode === "page" ? url.trim() : "" }, kind, episodes: Number(parts), start: { config: cfg, styles } } }); router.push(`/series?id=${r.id}`); return; }
      const topic: Topic = mode === "page" ? { mode, text: t, url: url.trim() } : { mode, text: t };
      const { id } = await api<{ id: string }>("/projects", { body: { title: (t.split("\n")[0] || url.replace(/^https?:\/\//, "")).slice(0, 70), state: { topic, config: cfg, styles } } });
      if (now) await api(`/projects/${id}/make`, { method: "POST" }).catch((e) => toast(message(e), { bad: true }));
      router.push(`/edit?id=${id}&stage=${now ? "export" : "idea"}`);
    } catch (e) { setErr(message(e)); setBusy(""); }
  };
  const shown = styles.length ? styles : ["kurzgesagt"]; const setup = me!.prefs.setup; const looks = all.filter((s) => s.usable && s.hasPreview); const first = looks.find((s) => s.id === shown[0]) ?? looks[0];
  return (
    <>
      {setup && !setup.done ? <div className="mb-8"><Notice title="Your setup is not finished" action={<Link className="btn" href="/welcome">Continue setup</Link>}>{writer ? "Two short questions are left." : "Reelforge needs an AI writer before it can make a video."}</Notice></div>
        : conns && !writer && <div className="mb-8"><Notice title="No AI writer is connected" action={<Link className="btn" href="/settings?s=writer">Connect one</Link>}>It writes the script and plans the scenes. You can still draft an idea now.</Notice></div>}
      <div className="grid gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,1fr)_272px]">
        <section aria-labelledby="c-h">
          <h1 id="c-h" className="t-title lg:text-[40px]">What should {many ? "the series" : "the video"} be about?</h1>
          <Segmented label="Start from" className="mt-6 max-md:flex" value={mode} onChange={(v) => { setMode(v as typeof mode); setErr(""); }} options={[["idea", "An idea"], ["script", "My script"], ["page", "A web page"]]} />
          <form className="mt-4 space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); void go(true); }}>
            {mode === "page" && <Input id="c-url" label="Link" type="url" inputMode="url" placeholder="https://example.com/article" value={url} error={err} hint={HELP.page} onChange={(e) => setUrl(e.target.value)} />}
            <Textarea id="c-text" label={mode === "page" ? "What to focus on (optional)" : mode === "script" ? "Your script" : "Your idea"} hideLabel={mode !== "page"} rows={mode === "page" ? 2 : mode === "script" ? 8 : 4} className="p-4 text-[18px] lg:text-[18px]" value={text} error={mode === "page" ? undefined : err} hint={mode === "page" ? undefined : HELP[mode]}
              placeholder={mode === "script" ? "Paste the narration here, one sentence after another…" : mode === "page" ? "For example, only the part about history…" : ideasFor(setup?.role)[0] + "…"} onChange={(e) => { setText(e.target.value); setErr(""); }} onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); void go(true); } }} />
            <div className="grid grid-cols-2 gap-x-3 gap-y-4 md:grid-cols-3 xl:grid-cols-5">
              <Select label="Episodes" value={mode === "script" ? "1" : parts} onChange={(e) => setParts(e.target.value)} options={COUNTS.map((c) => [c, c === "1" ? "One video" : `${c} episodes`] as const)} disabled={mode === "script"} />
              <Select label={many ? "Length of each" : "Length"} value={val("duration", "30")} onChange={(e) => set("duration", e.target.value)} options={LENGTHS} disabled={mode === "script"} />
              <Select label="Language" value={val("language", "English")} onChange={(e) => set("language", e.target.value)} options={LANGUAGES} />
              <Select label="Shape" value={val("aspect", "9:16")} onChange={(e) => set("aspect", e.target.value)} options={SHAPES} />
              <div><span id="c-st" className="mb-1.5 block text-[15px] font-medium leading-snug">Style</span><button type="button" aria-labelledby="c-st c-stv" onClick={() => setPicking(true)} className="field flex items-center justify-between gap-2 text-left"><span id="c-stv" className="truncate">{styles.length === 0 ? "AI chooses" : styles.length === 1 ? lookName(styles[0]) : `${styles.length} styles`}</span><Icon n="right" size={14} /></button></div>
            </div>
            {many && <Kind value={kind} onChange={setKind} />}
            {writer && many && <p className="text-[15px] text-soft" aria-live="polite">First the AI plans all {parts} episodes, so you can change the plan. Then each one takes about {takes} to make.</p>}
            {writer && !many && secs > 0 && <p className="text-[15px] text-soft" aria-live="polite">{secs > 720 ? `That script takes about ${Math.round(secs / 60)} minutes to say. The longest video is 10 minutes.` : <>Takes about {takes} to make, with around {scenes} {scenes === 1 ? "scene" : "scenes"}.{scenes >= 15 && " Your AI plan may run out on the way, even more than once. Reelforge then waits for it to reset and carries on by itself, which adds to the time."}</>}</p>}
            <div className="flex flex-col gap-2 pt-2 md:flex-row"><Button look="mark" big type="submit" busy={busy === "make"} disabled={!writer || !!busy}>{many ? "Plan the series" : "Make video"}</Button>{!many && <Button big busy={busy === "open"} disabled={!!busy} onClick={() => void go(false)}>Edit step by step</Button>}</div>
          </form>
          {mode === "idea" && !text && <div className="mt-9"><h2 className="t-small font-medium text-soft">Or try one of these</h2><ul className="rows mt-2">{ideasFor(setup?.role).map((i) => <li key={i} className="row"><button className="flex min-h-12 w-full items-center gap-3 py-2 text-left hover:underline hover:underline-offset-4" onClick={() => { setText(i); document.getElementById("c-text")?.focus(); }}><Icon n="pen" size={16} className="text-soft" />{i}</button></li>)}</ul></div>}
        </section>
        <aside className="max-lg:hidden" aria-label="Style preview">{first && <><Clip src={lookSrc(first.id)} play /><p className="mt-3 text-[15px]"><b className="font-semibold">{lookName(first)}</b><span className="text-soft">{styles.length ? (styles.length > 1 ? ` and ${styles.length - 1} more` : "") : ", one of the styles the AI can choose"}</span></p></>}</aside>
      </div>
      {videos && videos.length > 0 && <section className="mt-14" aria-labelledby="c-r"><div className="flex items-baseline justify-between"><h2 id="c-r" className="t-head">Recent videos</h2><Link className="link text-[15px]" href="/videos">All {videos.length}</Link></div>
        <ul className="no-bar mt-4 flex snap-x gap-4 overflow-x-auto max-md:-mx-4 max-md:scroll-px-4 max-md:px-4 md:grid md:grid-cols-4 lg:grid-cols-6">{videos.slice(0, 6).map((v) => { const p = phaseOf(v); return (
          <li key={v.id} className="w-36 shrink-0 snap-start md:w-auto"><Link href={`/edit?id=${v.id}`} className="group block"><Thumb v={v} /><span className="mt-2 line-clamp-2 text-[15px] font-semibold leading-snug group-hover:underline group-hover:underline-offset-4">{v.title}</span><span className="t-small mt-0.5 block text-soft">{p === "ready" ? clock(v.video!.seconds) + ", " : p === "draft" ? "" : PHASES[p] + ", "}{ago(v.updatedAt).toLowerCase()}</span></Link></li>); })}</ul></section>}
      {picking && <StyleDialog all={all} value={styles} multi onClose={() => setPicking(false)} onSave={(s) => { setStyles(s); setPicking(false); }} />}
    </>
  );
}

/** Poster of a finished video, or what stage it has reached. */
export function Thumb({ v, small }: { v: VideoRow; small?: boolean }) {
  const p = phaseOf(v);
  if (v.video) return <span className="relative block">{v.video.poster
    ? <img src={fileUrl(v.video.poster)} alt="" width={270} height={480} loading="lazy" className="media aspect-9/16 w-full object-cover" /> : <video src={fileUrl(v.video.video) + "#t=2"} preload="metadata" muted playsInline aria-hidden="true" tabIndex={-1} className="media aspect-9/16 w-full object-cover" />}{p === "making" && !small && <span className="absolute inset-x-0 bottom-0"><Progress value={v.job!.progress} label={`Making ${v.title}`} /></span>}</span>;
  return <span className="media relative flex aspect-9/16 w-full flex-col justify-end border border-line p-3">{!small && <>{p === "making" ? <><span className="t-small mb-2 text-soft">{v.job!.stage || "Waiting"}</span><Progress value={v.job!.progress} label={`Making ${v.title}`} /></> : <span className="t-small text-soft">{p === "failed" ? "Stopped before it was done" : v.scenes ? `${v.scenes} scenes planned` : v.sentences ? "Script written" : "Just an idea"}</span>}</>}</span>;
}
