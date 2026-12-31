"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, fileUrl, message } from "@/lib/api";
import { ago, clock, phaseOf, PHASES, type Phase } from "@/lib/story";
import type { SeriesRow, VideoRow } from "@/lib/types";
import { useApp } from "./App";
import Continue from "./Continue";
import { Thumb } from "./Create";
import { Button, Dialog, Empty, Icon, IconButton, Input, Kbd, Notice, Progress, Select, Skeleton } from "./ui";

const FILTERS = [["all", "All"], ["ready", "Ready"], ["making", "Making"], ["draft", "Drafts"], ["failed", "Stopped"]] as const;
const SORTS = [["new", "Newest first"], ["old", "Oldest first"], ["name", "Name, A to Z"], ["long", "Longest first"]] as const;
const changed = () => dispatchEvent(new Event("rf-videos"));

export function Status({ v }: { v: VideoRow }) {
  const p = phaseOf(v); const c = { ready: "text-good", failed: "text-bad", making: "", draft: "text-soft" }[p]; const i = { ready: "check", failed: "warn", making: "clock", draft: "pen" } as const;
  return <span className={`inline-flex items-center gap-1.5 whitespace-nowrap text-[14px] font-medium ${c}`}><Icon n={i[p]} size={16} />{PHASES[p]}{p === "making" && <span className="">{Math.round(v.job!.progress * 100)}%</span>}</span>;
}

export default function Videos() {
  const router = useRouter(); const q = useSearchParams(); const { toast, confirm } = useApp();
  const trash = q.get("view") === "deleted"; const find = q.get("q") ?? ""; const show = q.get("show") ?? "all"; const sort = q.get("sort") ?? "new"; const id = q.get("v");
  const [data, setData] = useState<{ trash: boolean; list: VideoRow[] } | null>(null); const [err, setErr] = useState(""); const [sel, setSel] = useState<string[]>([]); const [text, setText] = useState(find); const [menu, setMenu] = useState<VideoRow | null>(null); const [naming, setNaming] = useState<VideoRow | null>(null); const [help, setHelp] = useState(false); const [series, setSeries] = useState<SeriesRow[]>([]); const [more, setMore] = useState<string | null>(null);
  const all = data?.trash === trash ? data.list : null;
  const put = useCallback((o: Record<string, string | null>) => { const n = new URLSearchParams(location.search); for (const [k, v] of Object.entries(o)) if (v) n.set(k, v); else n.delete(k); router.replace("/videos" + (n.size ? "?" + n : ""), { scroll: false }); }, [router]);
  const load = useCallback(() => api<VideoRow[]>("/projects" + (trash ? "?deleted=1" : "")).then((list) => { setErr(""); setData({ trash, list }); }, (e) => setErr(message(e))), [trash]);
  const planning = series.some((s) => s.status === "planning");
  useEffect(() => { const f = () => void api<SeriesRow[]>("/series").then(setSeries).catch(() => {}); f(); const t = planning ? setInterval(f, 4000) : undefined; return () => clearInterval(t); }, [planning, all]);
  const busy = !!all?.some((v) => phaseOf(v) === "making");
  useEffect(() => { void load(); const t = busy ? setInterval(() => void load(), 4000) : undefined; return () => clearInterval(t); }, [load, busy]);
  useEffect(() => { const t = setTimeout(() => { if (text !== find) put({ q: text.trim() || null }); }, 200); return () => clearTimeout(t); }, [text, find, put]);

  const list = useMemo(() => {
    const w = find.toLowerCase().split(/\s+/).filter(Boolean);
    const l = (all ?? []).filter((v) => (trash || show === "all" || phaseOf(v) === show) && w.every((x) => `${v.title} ${v.topic} ${v.type} ${v.series?.title ?? ""}`.toLowerCase().includes(x)));
    const by: Record<string, (a: VideoRow, b: VideoRow) => number> = { new: (a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt), old: (a, b) => +new Date(a.updatedAt) - +new Date(b.updatedAt), name: (a, b) => a.title.localeCompare(b.title), long: (a, b) => (b.video?.seconds ?? 0) - (a.video?.seconds ?? 0) };
    return [...l].sort(by[sort] ?? by.new);
  }, [all, find, show, sort, trash]);
  const picked = sel.filter((x) => list.some((v) => v.id === x)); const cur = list.find((v) => v.id === id) ?? null; const count = (p: string) => (p === "all" ? all?.length : all?.filter((v) => phaseOf(v) === (p as Phase)).length) ?? 0;

  const act = useCallback(async (action: "delete" | "restore" | "purge", ids: string[]) => {
    const n = ids.length; const what = n === 1 ? `“${list.find((v) => v.id === ids[0])?.title ?? "this video"}”` : `${n} videos`;
    if (action === "purge" && !(await confirm({ title: `Delete ${what} for good?`, danger: true, yes: "Delete for good", body: `This removes the project, every version and every finished file made for ${n === 1 ? "it" : "them"}. It cannot be undone.` }))) return;
    if (action === "delete" && list.some((v) => ids.includes(v.id) && phaseOf(v) === "making") && !(await confirm({ title: `Stop and delete ${what}?`, danger: true, yes: "Stop and delete", body: "It is still being made. The video goes to Recently deleted, where you can bring it back." }))) return;
    try {
      const r = await api<{ count: number }>("/projects/bulk", { body: { action, ids } }); setSel((s) => s.filter((x) => !ids.includes(x))); await load(); changed();
      const name = r.count === 1 ? "Video" : `${r.count} videos`;
      if (action === "delete") toast(`${name} moved to Recently deleted`, { action: { label: "Undo", run: () => void api("/projects/bulk", { body: { action: "restore", ids } }).then(() => { void load(); changed(); }, (e) => toast(message(e), { bad: true })) } });
      else toast(action === "restore" ? `${name} restored` : `${name} deleted for good`);
    } catch (e) { toast(message(e), { bad: true }); }
  }, [confirm, list, load, toast]);
  const copy = async (v: VideoRow) => { try { const r = await api<{ id: string }>(`/projects/${v.id}/duplicate`, { method: "POST" }); await load(); changed(); toast("Copy made", { action: { label: "Open", run: () => router.push(`/edit?id=${r.id}`) } }); } catch (e) { toast(message(e), { bad: true }); } };

  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement; if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector("dialog[open]")) return;
      if (t.matches("input:not([type=checkbox]),textarea,select")) { if (e.key === "Escape") t.blur(); return; }
      const k = list.findIndex((v) => v.id === new URLSearchParams(location.search).get("v")); const cur = list[k] ?? null; const to = (n: number) => { const v = list[Math.max(0, Math.min(list.length - 1, n))]; if (v) { put({ v: v.id }); document.getElementById("v-" + v.id)?.scrollIntoView({ block: "nearest" }); } };
      if (e.key === "/") { e.preventDefault(); document.getElementById("v-find")?.focus(); }
      else if (e.key === "j" || (e.key === "ArrowDown" && !t.matches("a,button"))) { e.preventDefault(); to(k + 1); } else if (e.key === "k" || (e.key === "ArrowUp" && !t.matches("a,button"))) { e.preventDefault(); to(k - 1); }
      else if (e.key === "Enter" && cur && !trash && !t.matches("a,button,input")) router.push(`/edit?id=${cur.id}`);
      else if (e.key === "x" && cur) setSel((s) => (s.includes(cur.id) ? s.filter((y) => y !== cur.id) : [...s, cur.id]));
      else if (e.key === "n") router.push("/create"); else if (e.key === "?") setHelp(true);
      else if ((e.key === "Delete" || e.key === "Backspace") && (picked.length || cur)) { e.preventDefault(); void act(trash ? "purge" : "delete", picked.length ? picked : [cur!.id]); }
    };
    addEventListener("keydown", f); return () => removeEventListener("keydown", f);
  }, [list, picked, put, router, act, trash]);

  const actions = (v: VideoRow, close?: () => void) => trash
    ? <><Button icon="undo" onClick={() => { close?.(); void act("restore", [v.id]); }}>Restore</Button><Button look="bad" icon="trash" onClick={() => { close?.(); void act("purge", [v.id]); }}>Delete for good</Button></>
    : <><Link className="btn btn-ink" href={`/edit?id=${v.id}`}>Open</Link>{v.video&&<Link className="btn" href={`/edit?id=${v.id}&stage=studio`}>Studio</Link>}{v.video && <a className="btn" href={fileUrl(v.video.video, true)}><Icon n="save" />Download</a>}<Button icon="pen" onClick={() => { close?.(); setNaming(v); }}>Rename</Button><Button icon="copy" onClick={() => { close?.(); void copy(v); }}>Duplicate</Button>{v.series ? <Link className="btn" href={`/series?id=${v.series.id}`}>Open the series</Link> : v.sentences > 0 && <Button icon="plus" onClick={() => { close?.(); setMore(v.id); }}>Continue as a series</Button>}<Button look="bad" icon="trash" onClick={() => { close?.(); void act("delete", [v.id]); }}>Delete</Button></>;
  const detail = cur && <Detail key={cur.id} v={cur} trash={trash} actions={actions(cur)} onClose={() => put({ v: null })} />;
  const filtered = !!find || show !== "all";
  return (
    <div className={`md:grid md:h-dvh md:min-h-0 ${cur ? "md:grid-rows-[minmax(0,1fr)_auto] md:landscape:grid-cols-[minmax(0,1fr)_340px] md:landscape:grid-rows-1" : ""}`}>
      <div className="min-w-0 md:overflow-y-auto">
        <header className="px-4 pt-6 md:px-8 md:pt-9">
          <div className="flex items-center gap-3">{trash && <Link href="/videos" className="btn btn-icon btn-quiet -ml-2" aria-label="Back to videos"><Icon n="left" /></Link>}<h1 className="t-title flex-1">{trash ? "Recently deleted" : "Videos"}</h1>{!trash && <><span className="max-lg:hidden"><IconButton icon="more" label="Keyboard shortcuts" onClick={() => setHelp(true)} /></span><Link href="/videos?view=deleted" aria-label="Recently deleted" title="Recently deleted" className="btn btn-quiet btn-icon"><Icon n="trash" /></Link><Link href="/create" className="btn btn-ink"><Icon n="plus" />New video</Link></>}</div>
          {trash ? <p className="mt-2 text-soft">Bring a video back, or delete it for good to free the space.</p> : <div className="mt-5 grid grid-cols-[1fr_auto] gap-3 lg:grid-cols-[minmax(200px,320px)_auto_1fr_auto]">
            <Input id="v-find" label="Search videos" hideLabel type="search" placeholder="Search videos…" value={text} onChange={(e) => setText(e.target.value)} />
            <Select label="Sort" hideLabel className="lg:order-last" wrap="lg:order-last" value={sort} onChange={(e) => put({ sort: e.target.value === "new" ? null : e.target.value })} options={SORTS} />
            <div role="group" aria-label="Show" className="no-bar col-span-2 -mx-4 flex gap-1 overflow-x-auto px-4 lg:col-span-1 lg:mx-0 lg:px-0">{FILTERS.map(([k, l]) => <button key={k} aria-pressed={show === k} onClick={() => put({ show: k === "all" ? null : k })} className={`min-h-(--tap) shrink-0 rounded-ctl px-3 text-[15px] font-medium ${show === k ? "bg-ink text-wall" : "text-soft hover:text-ink"}`}>{l} <span className="ml-0.5">{count(k)}</span></button>)}</div></div>}
        </header>
        <div className="px-4 pt-4 pb-24 md:px-8 md:pb-10">
          {!trash && !filtered && series.length > 0 && <section aria-labelledby="v-se" className="mb-8"><h2 id="v-se" className="t-sub">Series</h2><ul className="rows mt-1 lg:grid lg:grid-cols-2 lg:gap-x-8">{series.map((s) => <li key={s.id} className="row"><Link href={`/series?id=${s.id}`} className="group flex min-h-16 items-center gap-4 py-2.5"><span className="media block aspect-9/16 w-8 shrink-0 border border-line bg-well">{s.poster && <img src={fileUrl(s.poster)} alt="" className="size-full object-cover" />}</span><span className="min-w-0 flex-1"><b className="line-clamp-1 font-semibold group-hover:underline group-hover:underline-offset-4">{s.title}</b><span className="block text-[15px] text-soft">{s.status === "planning" ? "Being planned" : s.status === "failed" && !s.episodes ? "Not planned yet" : `${s.made} of ${s.episodes} ready`}</span></span><Icon n="right" size={16} className="text-soft" /></Link></li>)}</ul></section>}
          {err ? <Notice kind="bad" title="Your videos did not load" action={<Button onClick={() => void load()}>Try again</Button>}>{err}</Notice> : !all ? <Skeleton rows={5} /> : !list.length ? (trash ? <Empty title="Nothing here">Videos you delete wait here until you delete them for good.</Empty> : filtered ? <Empty title="No video matches" action={<Button onClick={() => { setText(""); put({ q: null, show: null }); }}>Clear search and filters</Button>}>Try another word, or show all videos.</Empty> : <Empty title="Your first video starts with a sentence" action={<Link className="btn btn-mark" href="/create">Write an idea</Link>}>Type an idea, and the finished video appears here with its subtitles, ready to download.</Empty>)
            : <table className="block w-full text-left lg:table lg:border-collapse">
              <caption className="sr-only">{trash ? "Deleted videos" : "Your videos"}</caption>
              <thead className="hidden lg:table-header-group"><tr className="t-small text-soft"><th className="w-10 py-2 pl-2"><input type="checkbox" aria-label="Select all" className="size-4 align-middle" checked={picked.length === list.length} ref={(e) => { if (e) e.indeterminate = picked.length > 0 && picked.length < list.length; }} onChange={(e) => setSel(e.target.checked ? list.map((v) => v.id) : [])} /></th><th className="py-2 font-medium">Title</th><th className="py-2 pr-6 font-medium">Status</th><th className="py-2 pr-6 text-right font-medium max-xl:hidden">Length</th><th className="py-2 pr-6 font-medium">{trash ? "Deleted" : "Edited"}</th><th className="w-12"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody className="rows block lg:table-row-group">{list.map((v) => (
                <tr key={v.id} id={"v-" + v.id} aria-selected={v.id === id} className={`row grid grid-cols-[52px_minmax(0,1fr)_auto] items-center gap-x-4 py-3 md:grid-cols-[32px_52px_minmax(0,1fr)_auto_auto] md:px-2 lg:table-row ${v.id === id ? "bg-sheet" : "hover:bg-sheet"}`}>
                  <td className="hidden md:block lg:table-cell lg:py-2 lg:pl-2"><label className="grid min-h-11 place-items-center lg:min-h-0 lg:justify-start"><input type="checkbox" aria-label={`Select ${v.title}`} className="size-5 lg:size-4" checked={sel.includes(v.id)} onChange={() => setSel((s) => (s.includes(v.id) ? s.filter((x) => x !== v.id) : [...s, v.id]))} /></label></td>
                  <td className="contents lg:table-cell lg:py-2 lg:pr-6"><span className="contents lg:flex lg:items-center lg:gap-4"><span className="w-[52px] shrink-0 lg:w-8"><Thumb v={v} small /></span>
                    <span className="min-w-0"><button aria-pressed={v.id === id} className="flex min-h-(--tap) w-full items-center text-left font-semibold leading-snug hover:underline hover:underline-offset-4 max-md:hidden" onClick={() => put({ v: v.id })} onDoubleClick={() => !trash && router.push(`/edit?id=${v.id}`)}><span className="line-clamp-2">{v.title}</span></button>
                      {trash ? <span className="line-clamp-2 font-semibold leading-snug md:hidden">{v.title}</span> : <Link href={`/edit?id=${v.id}`} className="line-clamp-2 py-0.5 font-semibold leading-snug md:hidden">{v.title}</Link>}
                      {v.series && <Link href={`/series?id=${v.series.id}`} className="t-small line-clamp-1 w-fit py-1.5 text-soft hover:underline">Episode {v.series.n} of {v.series.title}</Link>}
                      <span className="mt-0.5 flex items-center gap-3 lg:hidden"><Status v={v} /><span className="t-small truncate text-soft">{ago(v.deletedAt ?? v.updatedAt)}</span></span></span></span></td>
                  <td className="hidden lg:table-cell lg:pr-6"><Status v={v} /></td><td className="hidden pr-6 text-right xl:table-cell">{v.video ? clock(v.video.seconds) : ""}</td><td className="hidden whitespace-nowrap text-soft lg:table-cell lg:pr-6">{ago(v.deletedAt ?? v.updatedAt)}</td>
                  <td className="lg:text-right"><IconButton icon="more" label={`Actions for ${v.title}`} onClick={() => setMenu(v)} /></td>
                </tr>))}</tbody></table>}
        </div>
      </div>
      {detail && <aside aria-label="Selected video" className="hidden min-h-0 overflow-y-auto border-line bg-sheet md:block md:portrait:max-h-[42dvh] md:portrait:border-t md:landscape:border-l">{detail}</aside>}
      {picked.length > 0 && <div role="region" aria-label="Selected videos" className="fixed bottom-6 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-box bg-raised py-2 pr-2 pl-5 shadow-(--float) max-md:hidden"><span className="mr-3 font-semibold whitespace-nowrap">{picked.length} selected</span>{trash ? <><Button icon="undo" onClick={() => void act("restore", picked)}>Restore</Button><Button look="bad" icon="trash" onClick={() => void act("purge", picked)}>Delete for good</Button></> : <Button look="bad" icon="trash" onClick={() => void act("delete", picked)}>Delete</Button>}<Button look="quiet" onClick={() => setSel([])}>Clear</Button></div>}
      {menu && <Dialog title={menu.title} onClose={() => setMenu(null)} width={380}><div className="grid gap-2 [&>*]:w-full [&>*]:justify-start">{actions(menu, () => setMenu(null))}</div></Dialog>}
      {more && <Continue id={more} onClose={() => setMore(null)} />}
      {naming && <Rename v={naming} onClose={() => setNaming(null)} onDone={() => { setNaming(null); void load(); changed(); toast("Renamed"); }} />}
      {help && <Dialog title="Keyboard shortcuts" onClose={() => setHelp(false)} width={400}><dl className="rows">{[["Search everything", "⌘K"], ["Search videos", "/"], ["Next or previous", "J  K"], ["Open", "Enter"], ["Select", "X"], ["Delete", "Delete"], ["New video", "N"]].map(([a, b]) => <div key={a} className="row flex items-center justify-between py-2.5"><dt>{a}</dt><dd><Kbd>{b}</Kbd></dd></div>)}</dl></Dialog>}
    </div>
  );
}

function Detail({ v, trash, actions, onClose }: { v: VideoRow; trash: boolean; actions: React.ReactNode; onClose: () => void }) {
  const p = phaseOf(v);
  return (
    <div className="gap-6 p-6 md:portrait:grid md:portrait:grid-cols-[150px_1fr]">
      <div className="md:landscape:mb-5">{v.video && !trash ? <video key={v.video.video} src={fileUrl(v.video.video)} poster={v.video.poster ? fileUrl(v.video.poster) : undefined} controls playsInline preload="metadata" aria-label={v.title} className="media mx-auto max-h-[52dvh] w-full bg-black object-contain" /> : <div className="mx-auto max-w-[180px]"><Thumb v={v} small /></div>}</div>
      <div><div className="flex items-start gap-2"><h2 className="t-head min-w-0 flex-1 break-words">{v.title}</h2><IconButton icon="x" label="Close details" onClick={onClose} className="-mt-1.5 -mr-2" /></div>
        <div className="mt-1"><Status v={v} /></div>{p === "making" && <div className="mt-3"><Progress value={v.job!.progress} label="Progress" /><p className="t-small mt-1.5 text-soft">{v.job!.stage || "Waiting for its turn"}</p></div>}
        <dl className="rows mt-4 text-[15px]">{[["Type", v.type], ["Scenes", v.scenes || "Not planned yet"], ["Length", v.video ? clock(v.video.seconds) : "Not made yet"], ["Edited", ago(v.updatedAt)]].map(([k, x]) => <div key={k} className="row flex justify-between gap-4 py-2"><dt className="text-soft">{k}</dt><dd className="text-right">{x}</dd></div>)}</dl><div className="mt-5 flex flex-wrap gap-2">{actions}</div></div>
    </div>
  );
}

function Rename({ v, onClose, onDone }: { v: VideoRow; onClose: () => void; onDone: () => void }) {
  const [t, setT] = useState(v.title); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const go = async (e: React.FormEvent) => { e.preventDefault(); if (!t.trim()) return setErr("Give it a name."); setBusy(true); try { await api(`/projects/${v.id}`, { method: "PATCH", body: { title: t, rev: v.rev } }); onDone(); } catch (x) { setErr(message(x)); setBusy(false); } };
  return <Dialog title="Rename video" onClose={onClose}><form onSubmit={go} className="space-y-4"><Input data-first label="Name" value={t} maxLength={120} error={err} onChange={(e) => setT(e.target.value)} /><Button look="ink" type="submit" busy={busy}>Save name</Button></form></Dialog>;
}
