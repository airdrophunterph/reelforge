"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, message } from "@/lib/api";
import { ago } from "@/lib/story";
import type { Job, Project, Style, VideoState } from "@/lib/types";
import { useApp } from "../App";
import { active, useJob } from "../useJob";
import { Button, Dialog, Empty, Icon, IconButton, Notice, Skeleton } from "../ui";
import type { IconName } from "../ui/Icon";
import dynamic from "next/dynamic";
import Export from "./Export";
import Idea from "./Idea";
import Scenes from "./Scenes";
import Script from "./Script";
import { useVideo, type SaveState, type Video } from "./useVideo";

const Studio = dynamic(() => import("./studio/Studio"), { loading: () => <div className="p-6"><Skeleton rows={3} /></div> });
export const STAGES = [["idea", "Idea", "pen"], ["script", "Script", "copy"], ["scenes", "Scenes", "looks"], ["studio", "Studio", "cut"], ["export", "Export", "film"]] as const satisfies readonly (readonly [string, string, IconName])[];
export type StageId = (typeof STAGES)[number][0];
export type StageProps = { v: Video; p: Project; st: VideoState; styles: Style[]; go: (s: StageId) => void; ask: <T>(key: string, f: () => Promise<T>) => Promise<T | undefined>; busy: string };
const SAVE: Record<SaveState, string> = { saved: "Saved", waiting: "Saving…", saving: "Saving…", offline: "Not saved yet", conflict: "Not saved", gone: "Not saved" };

export default function Editor() {
  const q = useSearchParams(); const id = q.get("id");
  if (!id || !/^[\w-]{1,64}$/.test(id)) return <Missing />;
  return <Open key={id} id={id} />;
}
const Missing = () => <div className="px-4 md:px-8"><Empty title="This video is not here" action={<><Link className="btn btn-ink" href="/videos">Your videos</Link><Link className="btn" href="/videos?view=deleted">Recently deleted</Link></>}>It may have been deleted, or it belongs to another account.</Empty></div>;

function Open({ id }: { id: string }) {
  const router = useRouter(); const q = useSearchParams(); const { toast } = useApp(); const v = useVideo(id); const { p, load } = v;
  const [styles, setStyles] = useState<Style[]>([]); const [jobs, setJobs] = useState<Job[] | null>(null); const [jid, setJid] = useState<string | null>(null); const [busy, setBusy] = useState(""); const [hist, setHist] = useState(false); const main = useRef<HTMLDivElement>(null);
  const st = p?.state; const done: Record<StageId, boolean> = { idea: !!(st?.topic?.text || st?.topic?.url), script: !!st?.script?.sentences?.length, scenes: !!st?.scenes.length, studio: !!st?.studio?.items?.length, export: !!jobs?.some((j) => j.status === "done") };
  const asked = (q.get("stage") === "voice" ? "script" : q.get("stage")) as StageId | null; const stage: StageId = STAGES.some(([s]) => s === asked) ? asked! : done.export ? "export" : done.scenes ? "scenes" : done.script ? "script" : "idea";
  const go = useCallback((s: StageId) => { router.replace(`/edit?id=${id}&stage=${s}`, { scroll: false }); main.current?.scrollTo(0, 0); scrollTo(0, 0); }, [router, id]);

  const loadJobs = useCallback(() => api<Job[]>(`/projects/${id}/jobs`).then((l) => { const r = l.filter((j) => j.type === "render_video" || j.type === "make"); setJobs(r); setJid(r.find(active)?.id ?? null); }).catch(() => {}), [id]);
  useEffect(() => { void loadJobs(); void api<Style[]>("/skills").then(setStyles).catch(() => {}); }, [loadJobs]);
  const job = useJob(jid, (j, prev) => {
    if (prev?.type === "make" && j.type === "render_video") void load(); // the script and scenes were just written
    if (prev && active(prev) && !active(j)) { void loadJobs(); if (j.type === "make" || prev.type === "make") void load(); dispatchEvent(new Event("rf-videos")); if (j.status === "done") toast("Your video is ready"); }
  });
  const writing = active(job) && job?.type === "make";

  const ask: StageProps["ask"] = async (key, f) => { setBusy(key); try { return await f(); } catch (e) { toast(message(e), { bad: true }); } finally { setBusy(""); } };
  const { undo, redo } = v;
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement; if (document.querySelector("dialog[open]")) return; const typing = t.matches("input:not([type=radio]):not([type=checkbox]):not([type=range]),textarea,select");
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z" && !typing) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void v.flush(); }
      if (e.altKey && !e.metaKey && !e.ctrlKey && /^Digit[1-5]$/.test(e.code)) { e.preventDefault(); go(STAGES[Number(e.code[5]) - 1][0]); }
    };
    addEventListener("keydown", f); return () => removeEventListener("keydown", f);
  }, [undo, redo, go, v]);
  useEffect(() => { if (v.found) toast("Your last changes were recovered"); }, [v.found, toast]);
  useEffect(() => { if (p) document.title = `${p.title} | Reelforge`; }, [p]);

  if (v.err === "404" || v.save === "gone") return <Missing />;
  if (v.err && !p) return <div className="p-6"><Notice kind="bad" title="This video did not open" action={<Button onClick={() => void load()}>Try again</Button>}>{v.err}</Notice></div>;
  if (!p || !st || !jobs) return <div className="p-6"><Skeleton rows={4} /></div>;
  const props: StageProps = { v, p, st, styles, go, ask, busy };
  return (
    <div className="flex min-h-dvh flex-col md:h-dvh md:min-h-0">
      <header className="sticky top-0 z-20 border-b border-line bg-wall md:static">
        <div className="flex items-center gap-1 px-2 py-2 md:px-6 md:pt-4 lg:px-8">
          <Link href="/videos" aria-label="Back to videos" className="btn btn-quiet btn-icon"><Icon n="left" /></Link>
          <Title key={p.title} value={p.title} onSave={v.rename} />
          {p.series && <Link href={`/series?id=${p.series.id}`} className="link shrink-0 px-2 text-[15px]" title={p.series.title}>Episode {p.series.n}<span className="max-md:hidden"> of {p.series.episodes || p.series.n}</span></Link>}
          <span role="status" className={`t-small shrink-0 px-2 ${v.save === "saved" ? "text-soft max-md:sr-only" : v.save === "offline" || v.save === "conflict" ? "font-medium text-bad" : "text-soft"}`}>{SAVE[v.save]}</span>
          <IconButton icon="undo" label="Undo" disabled={!v.canUndo || writing} onClick={v.undo} /><span className="max-lg:hidden"><IconButton icon="undo" className="-scale-x-100" label="Redo" disabled={!v.canRedo || writing} onClick={v.redo} /></span><IconButton icon="clock" label="History" onClick={() => setHist(true)} />
        </div>
        <nav aria-label="Stages" className="hidden gap-7 px-9 md:flex lg:px-11">{STAGES.map(([s, l], i) => <button key={s} aria-current={s === stage ? "step" : undefined} title={`Option ${i + 1}`} onClick={() => go(s)} className={`-mb-px flex min-h-11 items-center gap-2 border-b-3 font-semibold ${s === stage ? "border-ink" : "border-transparent text-soft hover:text-ink"}`}>{l}{done[s] && <Icon n="check" size={16} className="text-good" />}</button>)}</nav>
      </header>
      {v.save === "conflict" && <div className="px-4 pt-4 md:px-8"><Notice kind="bad" title="This video was changed in another window" action={<div className="flex flex-wrap gap-2"><Button onClick={() => void load()}>Load the other version</Button><Button look="ink" onClick={() => void v.keepMine()}>Keep mine</Button></div>}>If you keep yours, the other version stays in History.</Notice></div>}
      {writing && stage !== "export" && <div className="px-4 pt-4 md:px-8"><Notice kind="good" title={job.stage || "Writing"} action={<Button onClick={() => go("export")}>See progress</Button>}>Editing opens again in a moment, when the script and scenes are in place.</Notice></div>}
      <div ref={main} inert={writing && stage !== "export"} className={`min-h-0 flex-1 pb-28 md:overflow-y-auto md:pb-0 ${writing && stage !== "export" ? "opacity-50" : ""}`}>
        {stage === "idea" ? <Idea {...props} /> : stage === "script" ? <Script {...props} /> : stage === "scenes" ? <Scenes {...props} pics={jobs.find((j) => j.status === "done" && j.result.scenes)?.result.scenes ?? {}} /> : stage === "studio" ? <Studio {...props} /> : <Export {...props} job={job} jobs={jobs} onStart={(x) => setJid(x)} reload={loadJobs} />}
      </div>
      <nav aria-label="Stages" className="thumb fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-line bg-sheet px-2 pt-1.5 pb-[max(6px,env(safe-area-inset-bottom))] md:hidden">{STAGES.map(([s, l, ic]) => <button key={s} aria-current={s === stage ? "step" : undefined} onClick={() => go(s)} className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-[13px] font-medium ${s === stage ? "text-ink" : "text-soft"}`}><span className={`grid h-7 w-14 place-items-center rounded-ctl ${s === stage ? "bg-mark text-markink" : ""}`}><Icon n={ic} /></span>{l}</button>)}</nav>
      {hist && <History id={id} v={v} onClose={() => setHist(false)} />}
    </div>
  );
}

function Title({ value, onSave }: { value: string; onSave: (t: string) => void }) {
  const [t, setT] = useState(value);
  return <h1 className="min-w-0 flex-1"><input aria-label="Video title" maxLength={120} value={t} onChange={(e) => setT(e.target.value)} onBlur={() => (t.trim() ? onSave(t) : setT(value))} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { setT(value); } }} className="bare truncate px-2 py-1.5 text-[17px] font-semibold tracking-tight" /></h1>;
}

type Version = { rev: number; label: string; createdAt: string };
function History({ id, v, onClose }: { id: string; v: Video; onClose: () => void }) {
  const { toast } = useApp(); const [l, setL] = useState<Version[] | null>(null); const [err, setErr] = useState(""); const [busy, setBusy] = useState(0);
  useEffect(() => { void v.flush().then(() => api<Version[]>(`/projects/${id}/versions`)).then(setL, (e) => setErr(message(e))); // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when opened
  }, [id]);
  const back = async (x: Version) => { setBusy(x.rev); try { await v.flush(); await api(`/projects/${id}/versions/${x.rev}/restore`, { method: "POST" }); await v.load(); onClose(); toast("Earlier version restored. The one you had is in History."); } catch (e) { setErr(message(e)); setBusy(0); } };
  return (
    <Dialog title="History" onClose={onClose}><p className="text-soft">Reelforge keeps a copy as you work, and before every render.</p>
      {err && <div className="mt-4"><Notice kind="bad" title="That did not work">{err}</Notice></div>}
      {!l ? !err && <div className="mt-4"><Skeleton /></div> : l.length ? <ul className="rows mt-4">{l.map((x) => <li key={x.rev} className="row flex items-center gap-3 py-2.5"><span className="min-w-0 flex-1"><b className="block font-semibold">{x.label || "Saved while editing"}</b><span className="text-[15px] text-soft">{ago(x.createdAt)}</span></span><Button busy={busy === x.rev} disabled={!!busy} aria-label={`Restore the version from ${ago(x.createdAt)}`} onClick={() => void back(x)}>Restore</Button></li>)}</ul> : <p className="mt-4">No copies yet. The first is made when you change something.</p>}
    </Dialog>
  );
}
