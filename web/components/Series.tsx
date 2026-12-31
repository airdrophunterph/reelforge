"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError, message } from "@/lib/api";
import { COUNTS, KINDS } from "@/lib/catalog";
import { phaseOf } from "@/lib/story";
import type { Episode, EpisodePlan, SeriesDetail, SeriesMember } from "@/lib/types";
import { useApp } from "./App";
import { Thumb } from "./Create";
import { Button, Dialog, Empty, Icon, IconButton, Input, Notice, Progress, Select, Skeleton, Spinner, Textarea } from "./ui";
import { Status } from "./Videos";

const changed = () => dispatchEvent(new Event("rf-videos"));

export default function Series() {
  const id = useSearchParams().get("id");
  return id && /^[\w-]{1,64}$/.test(id) ? <Open key={id} id={id} /> : <Missing />;
}
const Missing = () => <Empty title="This series is not here" action={<Link className="btn btn-ink" href="/videos">Your videos</Link>}>It may have been deleted, or it belongs to another account.</Empty>;

function Open({ id }: { id: string }) {
  const router = useRouter(); const { writer, toast, confirm } = useApp(); const [s, setS] = useState<SeriesDetail | null>(null); const [err, setErr] = useState(""); const [busy, setBusy] = useState("");
  const [open, setOpen] = useState<Episode | null>(null); const [ask, setAsk] = useState<"" | "about" | "more" | "again">("");
  const load = useCallback(() => api<SeriesDetail>(`/series/${id}`).then((x) => { setErr(""); setS(x); }, (e) => setErr(e instanceof ApiError && e.status === 404 ? "404" : message(e))), [id]);
  const live = !!s && (s.status === "planning" || s.auto || s.episodes.some((e) => e.video && phaseOf(e.video) === "making"));
  useEffect(() => { void load(); const t = live ? setInterval(() => void load(), 3000) : undefined; return () => clearInterval(t); }, [load, live]);
  useEffect(() => { if (s) document.title = `${s.title} | Reelforge`; }, [s]);
  if (err === "404") return <Missing />;
  if (!s) return err ? <Notice kind="bad" title="This series did not open" action={<Button onClick={() => void load()}>Try again</Button>}>{err}</Notice> : <Skeleton rows={4} />;

  const run = async (key: string, f: () => Promise<unknown>) => { setBusy(key); try { await f(); await load(); changed(); return true; } catch (e) { toast(message(e), { bad: true }); return false; } finally { setBusy(""); } };
  const list = s.episodes; const planning = s.status === "planning"; const ready = s.status === "ready"; const free = !busy && !planning;
  const next = list.find((e) => !e.video); const todo = list.filter((e) => !e.video || phaseOf(e.video) !== "ready"); const prev = next && list[next.n - 2]; const can = !!next && ready && (next.n === 1 || !!prev?.video?.sentences);
  const making = list.find((e) => e.video && phaseOf(e.video) === "making");
  const start = (n: number, make: boolean) => run(make ? "make" : "open", async () => { const r = await api<{ id: string }>(`/series/${id}/episode`, { body: { n, make } }); if (!make) router.push(`/edit?id=${r.id}&stage=idea`); });
  const plan = (body: object) => run("plan", () => api(`/series/${id}/plan`, { body }));
  const auto = (on: boolean) => run("auto", () => api(`/series/${id}/auto`, { body: { on } }));
  const gone = async () => { if (await confirm({ title: `Delete the series “${s.title}”?`, danger: true, yes: "Delete series", body: "This removes the plan and cannot be undone. The videos you made stay in Videos." })) try { await api(`/series/${id}`, { method: "DELETE" }); changed(); toast("Series deleted. Its videos are still here."); router.push("/videos"); } catch (e) { toast(message(e), { bad: true }); } };
  return (
    <>
      <div className="flex items-start gap-1"><Link href="/videos" className="btn btn-icon btn-quiet -ml-2" aria-label="Back to videos"><Icon n="left" /></Link><div className="min-w-0 flex-1"><h1 className="t-title break-words">{s.title}</h1><p className="mt-1.5 text-soft">{planning && !list.length ? "Being planned" : `${list.length} ${list.length === 1 ? "episode" : "episodes"}, ${list.length - todo.length} ready`}</p></div></div>
      {err && <div className="mt-6"><Notice kind="bad" title="This page is not up to date" action={<Button onClick={() => void load()}>Try again</Button>}>{err}</Notice></div>}
      {planning && <div role="status" className="mt-6 flex items-center gap-4 border-y border-line py-5"><Spinner /><div><p className="font-semibold">Planning {s.asked.count === 1 ? `episode ${s.asked.from}` : `episodes ${s.asked.from} to ${s.asked.from + s.asked.count - 1}`}</p><p className="text-[15px] text-soft">The AI decides what each one opens with, solves and leaves open. This can take a few minutes, and you can leave this page.</p></div></div>}
      {s.status === "failed" && <div className="mt-6"><Notice kind="bad" title="The episodes were not planned" action={<Button busy={busy === "plan"} disabled={!free || !writer} onClick={() => void plan({})}>Try again</Button>}>{s.error}</Notice></div>}
      {s.auto && ready && <div className="mt-6"><Notice kind="good" title="Making every episode, one after another" action={<Button busy={busy === "auto"} disabled={!free} onClick={() => void auto(false)}>{making ? "Stop after this one" : "Stop"}</Button>}>{making ? "Each one starts when the one before it is finished. Keep the computer on." : "It is waiting, because an episode stopped. Open that episode and press Try again."}</Notice></div>}
      <div className="mt-8 grid gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,1fr)_280px]">
        <section aria-labelledby="se-e" className="min-w-0"><h2 id="se-e" className="t-head">Episodes</h2>
          <ol className="rows mt-3">{list.map((e) => { const v = e.video; const mine = e === next; return (
            <li key={e.n} className="row grid grid-cols-[52px_minmax(0,1fr)] gap-x-4 py-4">
              <span className="w-[52px]">{v ? <Thumb v={v} small /> : <span className="media grid aspect-9/16 w-full place-items-center border border-line text-soft">{e.n}</span>}</span>
              <div className="min-w-0"><h3 className="font-semibold leading-snug">{v ? <Link href={`/edit?id=${v.id}`} className="hover:underline hover:underline-offset-4">Episode {e.n}: {v.title}</Link> : <>Episode {e.n}: {e.plan.title}</>}</h3>
                {e.plan.happens && <p className="mt-1 line-clamp-3 text-[15px] text-soft">{e.plan.happens}</p>}{e.plan.leaves && <p className="mt-1 line-clamp-2 text-[15px]"><span className="text-soft">Leaves open: </span>{e.plan.leaves}</p>}
                {e.behind && <p className="mt-2 flex gap-1.5 text-[15px]"><Icon n="warn" size={18} className="mt-0.5 shrink-0" />Episode {e.n - 1} changed after this was written. Check that they still fit.</p>}
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">{v ? <><Status v={v} />{phaseOf(v) === "making" && <span className="t-small text-soft">{v.job!.stage || "Waiting for its turn"}</span>}<Link className="btn" aria-label={`Open episode ${e.n}`} href={`/edit?id=${v.id}`}>Open</Link></>
                  : <>{mine && can && <Button disabled={!free || !writer} busy={busy === "open"} onClick={() => void start(e.n, false)}>Write it step by step</Button>}<Button aria-label={`Change the plan of episode ${e.n}`} disabled={!ready || !free} onClick={() => setOpen(e)}>Change the plan</Button></>}</div>
                {v && phaseOf(v) === "making" && <div className="mt-3 max-w-sm"><Progress value={v.job!.progress} label={`Making episode ${e.n}`} /></div>}</div>
            </li>); })}</ol>
          {ready && <div className="mt-6 flex flex-col gap-2 md:flex-row md:flex-wrap">
            {next && !s.auto && <Button look="mark" big busy={busy === "make"} disabled={!free || !can || !writer} onClick={() => void start(next.n, true)}>Make episode {next.n}</Button>}
            {todo.length > 1 && !s.auto && <Button big busy={busy === "auto"} disabled={!free || !writer} onClick={() => void auto(true)}>Make all {todo.length} that are left</Button>}
            {!next && <Button look="mark" big disabled={!free || !writer} onClick={() => setAsk("more")}>Add more episodes</Button>}</div>}
          {ready && next && !can && <p className="mt-3 text-[15px] text-soft">Episode {next.n} opens when episode {next.n - 1} has its script, because it continues from those words.</p>}
          {!writer && <div className="mt-4"><Notice title="No AI writer is connected" action={<Link className="btn" href="/settings?s=writer">Connect one</Link>}>It is needed to plan and write episodes.</Notice></div>}
        </section>
        <aside className="space-y-8 lg:border-l lg:border-line lg:pl-8">
          {(s.main || s.cast.length > 0) && <section aria-labelledby="se-a"><h2 id="se-a" className="t-sub">What stays the same</h2>{s.main && <p className="mt-2 text-[15px]">{s.main}</p>}
            <dl className="rows mt-3 text-[15px]">{s.cast.map((m) => <div key={m.name} className="row py-2.5"><dt className="font-semibold">{m.name}{m.role && <span className="font-normal text-soft">, {m.role}</span>}</dt><dd className="mt-0.5 line-clamp-3 text-soft">{m.design}</dd></div>)}</dl><p className="t-small mt-3 text-soft">{KINDS.find((k) => k[0] === s.kind)?.[1]}</p></section>}
          <div className="flex flex-col items-start gap-2">{ready && <><Button icon="pen" disabled={!free} onClick={() => setAsk("about")}>Change name and people</Button>{next && <Button icon="plus" disabled={!free || !writer} onClick={() => setAsk("more")}>Add more episodes</Button>}{next && !s.auto && <Button icon="swap" disabled={!free || !writer} onClick={() => setAsk("again")}>Plan the rest again</Button>}</>}<Button look="bad" icon="trash" onClick={() => void gone()}>Delete series</Button></div>
        </aside>
      </div>
      {open && <EditEpisode e={open} onClose={() => setOpen(null)} onSave={async (body) => { await api(`/series/${id}`, { method: "PATCH", body }); setOpen(null); await load(); toast(body.remove ? "Episode removed from the plan" : "Plan saved"); }} />}
      {ask === "about" && <About s={s} onClose={() => setAsk("")} onSave={async (body) => { await api(`/series/${id}`, { method: "PATCH", body }); setAsk(""); await load(); changed(); toast("Saved. The next episodes use it."); }} />}
      {(ask === "more" || ask === "again") && <More again={ask === "again"} from={next?.n ?? 1} onClose={() => setAsk("")} onGo={async (more, note) => { setAsk(""); await plan({ more, note }); }} />}
    </>
  );
}

type Save = { episode?: EpisodePlan & { n: number }; remove?: number };
function EditEpisode({ e, onClose, onSave }: { e: Episode; onClose: () => void; onSave: (b: Save) => Promise<void> }) {
  const [p, setP] = useState(e.plan); const [err, setErr] = useState(""); const [busy, setBusy] = useState(""); const set = (k: keyof EpisodePlan) => (x: { target: { value: string } }) => { setErr(""); setP((o) => ({ ...o, [k]: x.target.value })); };
  const go = async (key: string, b: Save) => { setBusy(key); try { await onSave(b); } catch (x) { setErr(message(x)); setBusy(""); } };
  return <Dialog title={`Episode ${e.n}`} width={560} onClose={onClose}><form className="space-y-4" onSubmit={(x) => { x.preventDefault(); void go("save", { episode: { n: e.n, ...p } }); }}>
    <Input data-first label="Title" maxLength={120} value={p.title} onChange={set("title")} /><Textarea label="How it opens" rows={2} maxLength={500} value={p.opens} onChange={set("opens")} hint={e.n > 1 ? "It answers what the episode before leaves open." : undefined} /><Textarea label="What happens" rows={5} maxLength={1500} value={p.happens} onChange={set("happens")} />
    <Textarea label="What it solves" rows={2} maxLength={500} value={p.solves} onChange={set("solves")} /><Textarea label="What it leaves open" rows={2} maxLength={500} value={p.leaves} onChange={set("leaves")} hint="The next episode starts from this." />
    {err && <Notice kind="bad" title="Not saved">{err}</Notice>}<div className="flex flex-wrap gap-2"><Button look="ink" type="submit" busy={busy === "save"} disabled={!!busy}>Save plan</Button><Button look="bad" icon="trash" busy={busy === "remove"} disabled={!!busy} onClick={() => void go("remove", { remove: e.n })}>Remove episode</Button></div></form></Dialog>;
}

function About({ s, onClose, onSave }: { s: SeriesDetail; onClose: () => void; onSave: (b: object) => Promise<void> }) {
  const [title, setTitle] = useState(s.title); const [main, setMain] = useState(s.main); const [world, setWorld] = useState(s.world); const [cast, setCast] = useState<SeriesMember[]>(s.cast); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const set = (i: number, x: Partial<SeriesMember>) => setCast((l) => l.map((m, k) => (k === i ? { ...m, ...x } : m)));
  const go = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); try { await onSave({ title, main, world, cast }); } catch (x) { setErr(message(x)); setBusy(false); } };
  return <Dialog title="What stays the same" width={600} onClose={onClose}><form className="space-y-4" onSubmit={go}><p className="text-soft">Every new episode follows this. Episodes that are already written do not change.</p>
    <Input data-first label="Name of the series" maxLength={120} value={title} onChange={(e) => { setTitle(e.target.value); setErr(""); }} /><Textarea label="The question that carries it" rows={2} maxLength={500} value={main} onChange={(e) => setMain(e.target.value)} /><Textarea label="Where it takes place" rows={2} maxLength={800} value={world} onChange={(e) => setWorld(e.target.value)} />
    <ul className="rows">{cast.map((m, i) => <li key={i} className="row space-y-3 py-4"><div className="flex items-end gap-2"><Input wrap="flex-1" label={`Name of person ${i + 1}`} maxLength={80} value={m.name} onChange={(e) => set(i, { name: e.target.value })} /><IconButton icon="trash" label={`Remove ${m.name || "this person"}`} onClick={() => setCast((l) => l.filter((_, k) => k !== i))} /></div><Input label="Who they are" maxLength={200} value={m.role} onChange={(e) => set(i, { role: e.target.value })} /><Textarea label="How they are drawn" rows={3} maxLength={600} value={m.design} onChange={(e) => set(i, { design: e.target.value })} /></li>)}</ul>
    <Button icon="plus" disabled={cast.length >= 12} onClick={() => setCast((l) => [...l, { name: "", role: "", design: "" }])}>Add a person</Button>{err && <Notice kind="bad" title="Not saved">{err}</Notice>}<div><Button look="ink" type="submit" busy={busy}>Save</Button></div></form></Dialog>;
}

function More({ again, from, onClose, onGo }: { again: boolean; from: number; onClose: () => void; onGo: (more: number, note: string) => Promise<void> }) {
  const [n, setN] = useState("3"); const [note, setNote] = useState("");
  return <Dialog title={again ? "Plan the rest again" : "Add more episodes"} onClose={onClose}><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void onGo(again ? 0 : Number(n), note); }}>
    <p className="text-soft">{again ? `The plan from episode ${from} on is replaced, including your changes to it. Episodes that have started stay as they are.` : "They go on from the last planned episode, with the same people."}</p>
    {!again && <Select data-first label="How many" value={n} onChange={(e) => setN(e.target.value)} options={COUNTS.map((c) => [c, c === "1" ? "1 episode" : `${c} episodes`] as const)} />}
    <Textarea data-first={again || undefined} label={again ? "What should be different? (optional)" : "What should happen? (optional)"} rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} /><Button look="ink" type="submit">{again ? "Plan again" : "Plan them"}</Button></form></Dialog>;
}
