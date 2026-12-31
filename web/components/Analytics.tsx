"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { api, message } from "@/lib/api";
import { clock } from "@/lib/story";
import { csv, LANE, length, long, ORDER, parts, percent, squeeze, STEPS, sum, ticks, what, type Run, type Step } from "@/lib/timing";
import { Button, Empty, Icon, Notice, Segmented, Select, Skeleton, Spinner } from "./ui";

const live = (r?: { status: string } | null) => r?.status === "queued" || r?.status === "running";
/** A clock that moves only while something is running. `skew` is the difference with the computer that does the work. */
function useNow(on: boolean, from?: number) {
  const [now, setNow] = useState(0); const [skew, setSkew] = useState(0);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- the server's clock is the one the steps were timed with
  useEffect(() => { if (from) { setSkew(from - Date.now()); setNow(from); } }, [from]);
  useEffect(() => { if (!on) return; const t = setInterval(() => setNow(Date.now() + skew), 500); return () => clearInterval(t); }, [on, skew]);
  return on ? Math.max(now, from ?? 0) : from ?? 0;
}
/** One video's timing, asked again every two seconds while it is being made. */
function useRun(id: string | null) {
  const [run, setRun] = useState<Run | null>(null); const [err, setErr] = useState(""); const on = run?.id === id && live(run);
  useEffect(() => {
    if (!id) return; let ok = true; const f = () => void api<Run>(`/jobs/${id}/timing`).then((r) => { if (ok) { setRun(r); setErr(""); } }, (e) => { if (ok) setErr(message(e)); });
    f(); const t = on ? setInterval(f, 2000) : undefined; return () => { ok = false; clearInterval(t); };
  }, [id, on]);
  return { run: run?.id === id ? run : null, err };
}

/** The steps running at this moment, with their clocks. Shown while a video is made. */
export function Now({ id }: { id: string }) {
  const { run } = useRun(id); const now = useNow(live(run), run?.now); const open = run?.steps?.filter((s) => s.t1 === null) ?? [];
  if (!run?.steps?.length) return null;
  return <div className="mt-8"><Running steps={open} now={now} /><p className="mt-3"><Link className="link text-[15px]" href={`/analytics?v=${id}`}>See where the time goes</Link></p></div>;
}
const Running = ({ steps, now }: { steps: Step[]; now: number }) => (
  <section aria-label="Happening now"><h3 className="t-sub">Happening now</h3>{steps.length ? <ul className="rows mt-2">{steps.map((s) => <li key={`${s.kind}${s.scene}${s.t0}`} className="row flex items-center gap-3 py-2"><Spinner size={16} /><span className="min-w-0 flex-1">{what(s)}{s.try > 1 && <span className="text-soft">, try {s.try}</span>}</span><span className="num">{long(Math.floor(length(s, now) / 1000) * 1000)}</span></li>)}</ul> : <p className="mt-2 text-soft">Between two steps.</p>}</section>);

export default function Analytics() {
  const q = useSearchParams(); const router = useRouter(); const [data, setData] = useState<{ runs: Run[] } | null>(null); const [err, setErr] = useState(""); const [n, setN] = useState(0);
  const making = data?.runs.some(live);
  useEffect(() => { let ok = true; const f = () => void api<{ runs: Run[] }>("/analytics").then((d) => { if (ok) { setData(d); setErr(""); } }, (e) => { if (ok) setErr(message(e)); }); f(); const t = setInterval(() => { if (document.visibilityState === "visible") f(); }, making ? 5000 : 15000); return () => { ok = false; clearInterval(t); }; }, [making, n]);
  const all = q.get("v") === "all"; const runs = data?.runs ?? []; const cur = all ? null : q.get("v") ?? runs.find(live)?.id ?? runs[0]?.id ?? null; const go = (v: string) => router.replace(`/analytics?v=${v}`, { scroll: false });
  if (err && !data) return <Notice kind="bad" title="The timings could not load" action={<Button onClick={() => setN(n + 1)}>Try again</Button>}>{err}</Notice>;
  if (!data) return <Skeleton rows={5} />;
  if (!runs.length) return <><h1 className="t-title">Analytics</h1><Empty title="Nothing measured yet" action={<Link className="btn btn-ink" href="/create">Make a video</Link>}>From now on every video is timed while it is made: each step, live, and kept so you can see which part is slowest.</Empty></>;
  return (
    <>
      <h1 className="t-title">Analytics</h1><p className="mt-2 max-w-prose text-soft">Where the time goes while a video is made. Every number is measured, and updates live.</p>
      <div className="mt-6 flex flex-col gap-3 md:flex-row md:items-end">
        <Segmented label="Show" className="max-md:flex" value={all ? "all" : "one"} onChange={(v) => go(v === "all" ? "all" : runs.find(live)?.id ?? runs[0].id)} options={[["one", "One video"], ["all", "All videos"]]} />
        {!all && <Select label="Video" hideLabel wrap="md:w-80" value={cur ?? ""} onChange={(e) => go(e.target.value)} options={runs.map((r) => [r.id, `${r.title}${live(r) ? " (making now)" : ""}`] as const)} />}
      </div>
      {all ? <All runs={runs} /> : cur && <One key={cur} id={cur} />}
      <section className="mt-12" aria-labelledby="a-v"><h2 id="a-v" className="t-head">Measured videos</h2>
        <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[620px] text-left text-[15px]"><thead className="t-small text-soft"><tr>{["Video", "Length", "Time to make", "Scenes animated", "Slowest part"].map((h, i) => <th key={h} scope="col" className={`py-2 pr-4 font-medium ${i && i < 4 ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
          <tbody>{runs.map((r) => { const top = parts(r.parts)[0]; return <tr key={r.id} className="border-t border-line"><td className="max-w-64 py-2.5 pr-4"><button className="link block max-w-full truncate text-left font-medium" aria-current={r.id === cur || undefined} onClick={() => { go(r.id); scrollTo({ top: 0 }); }}>{r.title}</button>{r.status !== "done" && <span className="t-small text-soft">{live(r) ? "Making now" : "Stopped"}</span>}</td>
            <td className="num py-2.5 pr-4 text-right">{r.seconds ? clock(r.seconds) : "Not finished"}</td><td className="num py-2.5 pr-4 text-right">{long(r.elapsed)}</td><td className="num py-2.5 pr-4 text-right">{r.written} of {r.scenes || "?"}</td><td className="py-2.5">{top ? `${STEPS[top[0]].name}, ${percent(top[1], r.elapsed)}` : ""}</td></tr>; })}</tbody></table></div>
      </section>
    </>
  );
}

function All({ runs }: { runs: Run[] }) {
  const t = useMemo(() => sum(runs), [runs]); const done = runs.filter((r) => r.status === "done" && r.seconds && r.written && r.written === r.scenes); const made = done.reduce((n, r) => n + r.seconds, 0); const took = done.reduce((n, r) => n + r.elapsed, 0);
  return <><Head big={long(t.elapsed)} line={`of work on ${runs.length} measured ${runs.length === 1 ? "video" : "videos"}.${made ? ` Finished videos took about ${long(took / made)} for each second of video.` : ""}`} p={t.parts} all={t.elapsed} /><Bars p={t.parts} all={t.elapsed} /></>;
}

function Head({ big, line, p, all, on }: { big: string; line: string; p: Run["parts"]; all: number; on?: boolean }) {
  const top = parts(p)[0];
  return <div className="mt-8"><p className="num text-[40px] leading-none font-semibold tracking-tight">{big}</p><p className="mt-2 text-soft">{line}</p>{top && all > 0 && <p className="mt-4 max-w-prose text-[17px]"><b className="font-semibold">{STEPS[top[0]].name} is the slowest part{on ? " so far" : ""}, with {percent(top[1], all)} of the time.</b>{STEPS[top[0]].tip && <> {STEPS[top[0]].tip}</>}</p>}</div>;
}

function Bars({ p, all, open = [] }: { p: Run["parts"]; all: number; open?: Step[] }) {
  const l = parts(p); const max = l[0]?.[1] ?? 1;
  return (
    <section className="mt-8" aria-labelledby="a-b"><h2 id="a-b" className="t-head">Time by step</h2>
      <ul className="mt-4 space-y-3.5">{l.map(([k, v]) => (
        <li key={k} title={STEPS[k].what} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 md:grid-cols-[210px_minmax(0,1fr)_150px] md:items-center">
          <span className="text-[15px] font-medium">{STEPS[k].name}{open.some((s) => s.kind === k) && <span className="t-small ml-2 font-normal text-soft">now</span>}</span>
          <span className="max-md:order-3 max-md:col-span-2"><span className="block h-3 min-w-0.5 rounded-r-[4px] bg-ink transition-[width] duration-500" style={{ width: `${(v / max) * 100}%` }} /></span>
          <span className="num text-right text-[15px]">{long(v)}<span className="ml-2 inline-block min-w-10 text-soft">{percent(v, all)}</span></span>
        </li>))}</ul>
      <p className="t-small mt-4 max-w-prose text-soft">When several scenes are worked on at once, that time is shared between them, so the steps add up to the whole.</p></section>);
}

function One({ id }: { id: string }) {
  const { run: r, err } = useRun(id); const on = live(r); const now = useNow(on, r?.now);
  if (err && !r) return <div className="mt-8"><Notice kind="bad" title="This video has no timings">{err}</Notice></div>;
  if (!r) return <div className="mt-8"><Skeleton rows={4} /></div>;
  const steps = r.steps ?? []; if (!steps.length) return <Empty title="This one was not measured">It was made before Reelforge started to time its work.</Empty>;
  const extra = on && steps.some((s) => s.t1 === null) ? now - r.now : 0; const open = steps.filter((s) => s.t1 === null); const slow = [...steps].filter((s) => s.kind !== "wait" && s.kind !== "queue").sort((a, b) => length(b, now) - length(a, now)).slice(0, 6);
  const save = () => { const u = URL.createObjectURL(new Blob([csv(r)], { type: "text/csv" })); const a = document.createElement("a"); a.href = u; a.download = `timing-${r.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40) || "video"}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); };
  const line = [r.seconds ? `to make ${clock(r.seconds)} of video` : on ? "so far" : "before it stopped", r.written ? `${r.written} ${r.written === 1 ? "scene" : "scenes"} animated${r.scenes > r.written && !on ? `, ${r.scenes - r.written} reused` : ""}` : "", r.tokensOut ? `${r.tokensOut.toLocaleString()} tokens written by the AI` : ""].filter(Boolean).join(", ");
  return (
    <>
      <Head big={long(on ? Math.floor((r.elapsed + extra) / 1000) * 1000 : r.elapsed)} line={line + "."} p={r.parts} all={r.elapsed} on={on} />
      {on && <div className="mt-8 max-w-xl"><Running steps={open} now={now} /></div>}
      <Bars p={r.parts} all={r.elapsed} open={open} />
      <Timeline steps={steps} now={now} />
      <section className="mt-12" aria-labelledby="a-s"><h2 id="a-s" className="t-head">Slowest single steps</h2><ol className="rows mt-3">{slow.map((s) => <li key={`${s.kind}${s.scene}${s.t0}`} className="row flex items-baseline gap-4 py-2.5"><span className="min-w-0 flex-1">{what(s)}{s.try > 1 && `, try ${s.try}`}{s.t1 === null && <span className="t-small ml-2 text-soft">now</span>}{s.tokensOut > 0 && <span className="t-small block text-soft">{s.tokensOut.toLocaleString()} tokens written{s.note ? `, ${s.note.replace("claude_cli", "Claude Code").replace("codex_cli", "Codex")}` : ""}</span>}</span><span className="num">{long(length(s, now))}</span></li>)}</ol></section>
      <details className="mt-8"><summary className="link w-fit py-2 text-[15px]">Every step as a table</summary>
        <div className="mt-2 max-h-[480px] overflow-auto" tabIndex={0} role="region" aria-label="Every step"><table className="w-full min-w-[520px] text-left text-[14px]"><thead className="text-soft"><tr>{["Step", "Scene", "Try", "Started", "Took", "Result"].map((h) => <th key={h} scope="col" className="py-1.5 pr-4 font-medium">{h}</th>)}</tr></thead><tbody>{steps.map((s, i) => <tr key={i} className="border-t border-line"><td className="py-1.5 pr-4">{STEPS[s.kind].name}</td><td className="num pr-4">{s.scene === null ? "" : s.scene + 1}</td><td className="num pr-4">{s.try}</td><td className="num pr-4">{new Date(s.t0).toLocaleTimeString()}</td><td className="num pr-4">{long(length(s, now))}</td><td>{s.t1 === null ? "Running" : s.ok ? "Done" : "Stopped"}</td></tr>)}</tbody></table></div></details>
      <Button className="mt-4" icon="save" onClick={save}>Save as a spreadsheet</Button>
    </>
  );
}

const say = (s: Step, now: number) => `${what(s)}${s.try > 1 ? `, try ${s.try}` : ""}: ${long(length(s, now))}${s.t1 === null ? " so far" : s.ok === false ? ", stopped" : ""}`;
/** Each scene on its own line, against the clock, so it shows what ran at the same time and what held the rest up. */
function Timeline({ steps, now }: { steps: Step[]; now: number }) {
  const [pick, setPick] = useState<Step | null>(null); const { at, total, cuts } = squeeze(steps, now); const marks = ticks(total);
  const n = steps.reduce((m, s) => Math.max(m, s.scene ?? -1), -1) + 1; const rows: { name: string; full: string; l: Step[] }[] = [];
  const base = steps.filter((s) => s.scene === null); if (base.length) rows.push({ name: "All", full: "Whole video", l: base });
  for (let i = 0; i < n; i++) { const l = steps.filter((s) => s.scene === i); if (l.length) rows.push({ name: String(i + 1), full: `Scene ${i + 1}`, l }); }
  const thin = rows.length > 16; const shown = pick && steps.find((s) => s.t0 === pick.t0 && s.kind === pick.kind && s.scene === pick.scene);
  return (
    <section className="mt-12" aria-labelledby="a-t"><h2 id="a-t" className="t-head">Scene by scene</h2>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[14px]">{[...LANE, "voice" as const, "wait" as const].map((k) => <li key={k} className="flex items-center gap-2"><span aria-hidden="true" className={`viz viz-${LANE.includes(k as "write") ? k : k === "wait" ? "wait" : "base"} size-3 rounded-[2px]`} />{k === "voice" ? "Whole video" : k === "wait" ? "Waiting" : STEPS[k].name}</li>)}</ul>
      <p className="mt-3 min-h-6 text-[15px]" aria-live="polite">{shown ? say(shown, now) : <span className="text-soft">Point at a bar, or tap it, to see its time.</span>}</p>
      <div className="mt-1 grid grid-cols-[28px_minmax(0,1fr)] gap-x-2" onMouseLeave={() => setPick(null)}>
        {rows.map((r) => <div key={r.full} className="contents"><span className={`num self-center text-right text-soft ${thin ? "text-[13px] leading-none" : "text-[13px]"}`} title={r.full}>{r.name}</span>
          <div role="img" aria-label={`${r.full}: ${r.l.map((s) => `${STEPS[s.kind].name.toLowerCase()} ${long(length(s, now))}`).slice(0, 12).join(", ")}`} className={`relative border-b border-line/60 ${thin ? "h-4" : "h-7"}`}>
            {marks.map((m) => <span key={m} aria-hidden="true" className="absolute inset-y-0 w-px bg-line" style={{ left: `${(m / total) * 100}%` }} />)}
            {r.l.map((s, i) => { const a = at(s.t0); const b = at(s.t1 ?? now); const c = LANE.includes(s.kind as "write") ? s.kind : ORDER.includes(s.kind) && ["wait", "limit", "queue"].includes(s.kind) ? "wait" : "base"; return <span key={i} onMouseEnter={() => setPick(s)} onClick={() => setPick(s)} className="absolute inset-y-0 min-w-1.5 cursor-pointer" style={{ left: `${(a / total) * 100}%`, width: `${((b - a) / total) * 100}%` }}><span className={`viz viz-${c} absolute inset-x-px rounded-[2px] ${thin ? "inset-y-[3px]" : "inset-y-1.5"} ${pick === s ? "outline-2 outline-ink" : ""}`} /></span>; })}
          </div></div>)}
        <span /><div aria-hidden="true" className="num t-small relative h-6 text-soft">{marks.map((m) => <span key={m} className={`absolute top-1 whitespace-nowrap ${m ? "-translate-x-1/2" : ""} ${m / total > 0.96 ? "hidden" : ""}`} style={{ left: `${(m / total) * 100}%` }}>{m ? long(m) : "0"}</span>)}</div>
      </div>
      {cuts > 0 && <p className="t-small mt-2 flex items-center gap-1.5 text-soft"><Icon n="clock" size={16} />Time when the video was stopped is left out.</p>}
    </section>);
}
