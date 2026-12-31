"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, message } from "@/lib/api";
import { lookLine, lookName } from "@/lib/catalog";
import type { Style } from "@/lib/types";
import { useApp } from "./App";
import { Clip, lookSrc, LookTile } from "./Look";
import { Button, Dialog, Empty, Input, Notice, Segmented, Skeleton } from "./ui";

export default function Styles() {
  const router = useRouter(); const { toast } = useApp(); const [all, setAll] = useState<Style[] | null>(null); const [err, setErr] = useState(""); const [q, setQ] = useState(""); const [kind, setKind] = useState("all"); const [open, setOpen] = useState<Style | null>(null); const [busy, setBusy] = useState(false);
  const load = useCallback(() => api<Style[]>("/skills").then((l) => { setErr(""); setAll(l); setOpen((o) => l.find((s) => s.id === o?.id) ?? null); }, (e) => setErr(message(e))), []);
  useEffect(() => { void load(); }, [load]);
  const use = async (s: Style) => { setBusy(true); try { const { id } = await api<{ id: string }>("/projects", { body: { state: { styles: [s.id] } } }); router.push(`/edit?id=${id}&stage=idea`); } catch (e) { toast(message(e), { bad: true }); setBusy(false); } };
  const ok = (all ?? []).filter((s) => s.usable && (kind === "all" || s.threeD === (kind === "3d")) && `${lookName(s)} ${s.name} ${s.description}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <h1 className="t-title">Styles</h1><p className="mt-2 max-w-prose text-soft">Each clip is a sample of how a style looks and moves. Your video gets new scenes, animated from scratch for your story.</p>
      <div className="mt-6 flex flex-wrap gap-3"><Input label="Search styles" hideLabel wrap="w-full md:w-72" type="search" placeholder="Search styles…" value={q} onChange={(e) => setQ(e.target.value)} /><Segmented label="Kind" value={kind} onChange={setKind} options={[["all", "All"], ["2d", "2D"], ["3d", "3D"]]} /></div>
      {err ? <div className="mt-6"><Notice kind="bad" title="The styles did not load" action={<Button onClick={() => void load()}>Try again</Button>}>{err}</Notice></div> : !all ? <div className="mt-8"><Skeleton rows={2} className="h-64" /></div>
        : ok.length ? <div className="mt-8 grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-4 md:gap-x-6 xl:grid-cols-5">{ok.map((s) => <div key={s.id} className="[&_[role=radio]]:cursor-pointer"><LookTile s={s} onPick={() => setOpen(s)} /></div>)}</div>
        : <Empty title="No style matches" action={<Button onClick={() => { setQ(""); setKind("all"); }}>Show all styles</Button>}>Try a plainer word, like “map” or “line”.</Empty>}
      {open && <Dialog title={lookName(open)} width={620} onClose={() => setOpen(null)} foot={<Button look="mark" busy={busy} onClick={() => void use(open)}>Start a video with this style</Button>}>
        <div className="grid gap-6 md:grid-cols-[220px_1fr]">{open.hasPreview ? <Clip src={lookSrc(open.id)} play className="max-md:mx-auto max-md:max-w-[220px]" /> : <div className="media grid aspect-9/16 place-items-center p-4 text-center text-soft max-md:mx-auto max-md:w-[220px]">No sample yet</div>}
          <div><p className="text-[17px] font-medium">{lookLine(open)}</p><dl className="rows mt-5 text-[15px]">{[["Kind", open.threeD ? "3D" : "2D"], ["Name in the kit", open.name]].map(([k, v]) => <div key={k} className="row flex justify-between gap-4 py-2.5"><dt className="text-soft">{k}</dt><dd className="text-right font-medium">{v}</dd></div>)}</dl></div></div></Dialog>}
    </>
  );
}
