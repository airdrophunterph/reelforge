"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, fileUrl, message } from "@/lib/api";
import { SHAPES, SUBTITLES } from "@/lib/catalog";
import { ago, clock, renderMinutes, sceneSeconds, span } from "@/lib/story";
import type { Config, Job } from "@/lib/types";
import { useApp } from "../App";
import { Now } from "../Analytics";
import Continue from "../Continue";
import Load from "../Load";
import { useComputer } from "../useComputer";
import { usePace } from "../usePace";
import { active } from "../useJob";
import { Button, Dialog, Empty, Icon, Notice, Progress, Segmented, Select } from "../ui";
import type { StageProps } from "./Editor";

const LONG = "Keep the computer plugged in with its lid open. Your AI plan may run out on the way, even more than once. Reelforge then waits for it to reset and carries on, which adds to the time. If anything stops it, finished scenes are kept.";
const RATIO: Record<string, string> = { "9:16": "9/16", "1:1": "1/1", "4:5": "4/5", "16:9": "16/9" };

export default function Export({ v, p, st, go, job, jobs, onStart, reload }: StageProps & { job: Job | null; jobs: Job[]; onStart: (id: string) => void; reload: () => Promise<unknown> }) {
  const { toast, confirm } = useApp(); const pc = useComputer(); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false); const [show, setShow] = useState<Job | null>(null); const pace = usePace();
  const live = active(job) ? job : null; const done = jobs.filter((j) => j.status === "done" && j.result.video); const last = live ? null : jobs[0]; const cur = done[0]; const c = st.config; const stale = cur && cur.rev != null && cur.rev < p.rev;
  const cfg = (k: keyof Config, x: string) => v.edit((s) => ({ ...s, config: { ...s.config, [k]: x } }));
  const start = async (path: string) => {
    setErr(""); setBusy(true);
    try { if (!(await v.flush())) throw new Error("Your last changes are not saved yet. Try again in a moment."); const r = await api<{ jobId?: string }>(path, { method: "POST", body: path.endsWith("/render") ? { resolution: c.resolution, aspect: c.aspect } : undefined }); if (r.jobId) onStart(r.jobId); else await reload(); dispatchEvent(new Event("rf-videos")); } catch (e) { setErr(message(e)); }
    setBusy(false);
  };
  const cancel = async () => { if (!live || !(await confirm({ title: "Stop making this video?", yes: "Stop", danger: true, body: "Scenes that are already animated are kept, so starting again is faster." }))) return; try { await api(`/jobs/${live.id}/cancel`, { method: "POST" }); await reload(); toast("Stopped"); } catch (e) { toast(message(e), { bad: true }); } };
  if (!st.scenes.length && !live && !last) return <div className="px-4 md:px-11"><Empty title="Nothing to export yet" action={<Button look="ink" onClick={() => go(st.script ? "script" : "idea")}>{st.script ? "Go to the script" : "Go to the idea"}</Button>}>Write the script and plan the scenes first.</Empty></div>;
  const time = span(renderMinutes(st.scenes.length, pace, st.scenes.reduce((n, s) => n + sceneSeconds(st, s), 0) > 9 * st.scenes.length)); const long = st.scenes.length >= 15;
  return (
    <div className="mx-auto grid max-w-[1180px] gap-x-14 gap-y-8 px-4 py-6 md:grid-cols-[minmax(0,1fr)_280px] md:px-8 lg:grid-cols-[minmax(0,1fr)_340px] lg:px-11 lg:py-9">
      <section aria-label="Video" className="min-w-0">
        {live ? <div aria-live="polite"><h2 className="t-title">{live.type === "make" ? "Writing your video" : "Making your video"}</h2><p className="mt-2 text-soft">You can leave this page. It carries on, and the video appears here.</p>
          <div className="mt-6 flex items-baseline justify-between"><span className="font-semibold">{live.stage || (pc && !pc.connected ? "Waiting for your computer" : "Waiting for its turn")}</span><span className="t-title">{Math.round(live.progress * 100)}%</span></div><div className="mt-2"><Progress value={live.progress} label="Progress" /></div>
          <Now id={live.id} /><div className="mt-8"><Load large /></div><Button className="mt-8" icon="stop" onClick={() => void cancel()}>Stop</Button></div>
        : <>
          {last?.status === "failed" && <div className="mb-6"><Notice kind="bad" title="The video was not finished" action={<Button busy={busy} onClick={() => void start(`/jobs/${last.id}/retry`)}>Try again</Button>}><span className="line-clamp-6">{last.error}</span></Notice></div>}
          {cur ? <div className="grid gap-6 lg:grid-cols-[minmax(0,300px)_minmax(0,1fr)]"><Player j={cur} title={p.title} /><div><h2 className="t-title">{stale ? "Ready, with newer edits waiting" : "Your video is ready"}</h2><p className="mt-2 text-soft">{[clock(cur.result.seconds ?? 0), cur.result.resolution].filter(Boolean).join(", ")}, made {ago(cur.updatedAt!).toLowerCase()}</p><p className="mt-1"><Link className="link text-[15px]" href={`/analytics?v=${cur.id}`}>See where the time went</Link></p>{stale && <p className="mt-2 text-soft">You changed something after this was made. Make it again to see the changes.</p>}<Files j={cur} /></div></div>
            : !last || last.status !== "failed" ? <><h2 className="t-title">Ready to make</h2><p className="mt-2 max-w-prose text-soft">Your computer records the voice, then the AI animates each scene to it. Expect about {time} for {st.scenes.length} {st.scenes.length === 1 ? "scene" : "scenes"}.</p>{long && <p className="mt-2 max-w-prose text-soft">{LONG}</p>}</> : null}
          {done.length > 1 && <section className="mt-10" aria-labelledby="x-p"><h3 id="x-p" className="t-sub">Earlier exports</h3><ul className="rows mt-2">{done.slice(1).map((j) => <li key={j.id} className="row flex items-center gap-3 py-2.5"><span className="min-w-0 flex-1">{ago(j.updatedAt!)}<span className="block text-[15px] text-soft">{[clock(j.result.seconds ?? 0), j.result.aspect, j.result.resolution].filter(Boolean).join(", ")}</span></span><Button onClick={() => setShow(j)}>Open</Button></li>)}</ul></section>}</>}
      </section>
      <aside className="space-y-5 md:border-l md:border-line md:pl-8" inert={!!live}>
        <Select label="Shape" value={c.aspect} onChange={(e) => cfg("aspect", e.target.value)} options={SHAPES} hint={cur && cur.result.aspect !== c.aspect ? "Every scene is animated again for the new shape." : undefined} />
        <Select label="Quality" value={c.resolution} onChange={(e) => cfg("resolution", e.target.value)} options={[["720p", "720p, faster"], ["1080p", "1080p, sharper"]]} />
        <div><span className="mb-1.5 block text-[15px] font-medium">Subtitles</span><Segmented label="Subtitles" value={st.subtitles.style} onChange={(s) => v.edit((x) => ({ ...x, subtitles: { style: s as "classic" } }))} options={SUBTITLES} /></div>
        {err && <Notice kind="bad" title="It did not start">{err}</Notice>}
        {!live && <Button look={cur && !stale ? "plain" : "mark"} big className="w-full" busy={busy} disabled={!st.scenes.length} onClick={() => void start(`/projects/${p.id}/render`)}>{cur ? "Make it again" : "Make video"}</Button>}
        {!live && !!st.script?.sentences.length && <Next p={p} onFlush={v.flush} />}
        {!live && cur && <p className="t-small text-soft">About {time} at most. Scenes you did not change are reused.</p>}
      </aside>
      {show && <Dialog title="Earlier export" width={420} onClose={() => setShow(null)}><Player j={show} title={p.title} /><Files j={show} /></Dialog>}
    </div>
  );
}

/** What comes after this video: the next episode of its series, or a series that starts with it. */
function Next({ p, onFlush }: { p: StageProps["p"]; onFlush: () => Promise<boolean> }) {
  const router = useRouter(); const { writer, toast } = useApp(); const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const s = p.series;
  const go = async () => { setBusy(true); try { if (!(await onFlush())) throw new Error("Your last changes are not saved yet. Try again in a moment."); await api(`/series/${s!.id}/episode`, { body: { n: s!.n + 1, make: true } }); dispatchEvent(new Event("rf-videos")); router.push(`/series?id=${s!.id}`); } catch (e) { toast(message(e), { bad: true }); setBusy(false); } };
  return <section aria-labelledby="x-n" className="border-t border-line pt-5"><h2 id="x-n" className="t-sub">{s ? `Episode ${s.n} of ${s.episodes || s.n}` : "What happens next?"}</h2><p className="mt-1 text-[15px] text-soft">{s ? s.title : "Turn this into a series. New episodes follow from its last words."}</p>
    <div className="mt-3 flex flex-col items-start gap-2">{!s ? <Button icon="plus" disabled={!writer} onClick={() => setOpen(true)}>Continue as a series</Button> : <>{s.n < s.episodes && !s.auto && <Button busy={busy} disabled={!writer} onClick={() => void go()}>Make episode {s.n + 1}</Button>}<Link className="btn" href={`/series?id=${s.id}`}>Open the series</Link></>}</div>
    {open && <Continue id={p.id} onClose={() => setOpen(false)} />}</section>;
}

const Player = ({ j, title }: { j: Job; title: string }) => <video key={j.id} controls playsInline preload="metadata" aria-label={title} src={fileUrl(j.result.video!)} poster={j.result.poster ? fileUrl(j.result.poster) : undefined} style={{ aspectRatio: RATIO[j.result.aspect ?? "9:16"] }} className="media mx-auto max-h-[70dvh] w-full max-w-[300px] bg-black" />;
const Files = ({ j }: { j: Job }) => <div className="mt-5 flex flex-col items-start gap-2"><a className="btn btn-ink max-md:w-full" href={fileUrl(j.result.video!, true)}><Icon n="save" />Download video</a><details className="w-full"><summary className="link w-fit py-2 text-[15px] text-soft">Subtitle files</summary><div className="flex flex-wrap gap-2 pt-1">{j.result.srt && <a className="btn" href={fileUrl(j.result.srt, true)}>SRT</a>}{j.result.vtt && <a className="btn" href={fileUrl(j.result.vtt, true)}>VTT</a>}</div></details></div>;
