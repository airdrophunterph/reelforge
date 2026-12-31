"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, message } from "@/lib/api";
import { COUNTS, KINDS } from "@/lib/catalog";
import type { SeriesKind } from "@/lib/types";
import { Button, Dialog, Notice, Select, Textarea } from "./ui";

export const Kind = ({ value, onChange }: { value: SeriesKind; onChange: (k: SeriesKind) => void }) => (
  <fieldset><legend className="mb-1.5 text-[15px] font-medium">How the episodes connect</legend><div className="rows">{KINDS.map(([k, name, line]) => (
    <label key={k} className="row flex min-h-14 cursor-pointer items-start gap-3 py-2.5"><input type="radio" name="kind" className="mt-1 size-4 shrink-0" checked={value === k} onChange={() => onChange(k)} /><span><b className="block font-semibold">{name}</b><span className="text-[15px] text-soft">{line}</span></span></label>))}</div></fieldset>);

/** Turns a video that is already written into episode 1 of a series. */
export default function Continue({ id, onClose }: { id: string; onClose: () => void }) {
  const router = useRouter(); const [kind, setKind] = useState<SeriesKind>("story"); const [n, setN] = useState("3"); const [note, setNote] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const go = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); setErr(""); try { const r = await api<{ id: string }>("/series", { body: { video: id, kind, episodes: Number(n), note } }); router.push(`/series?id=${r.id}`); } catch (x) { setErr(message(x)); setBusy(false); } };
  return <Dialog title="Continue as a series" onClose={onClose} width={520}><form onSubmit={go} className="space-y-5"><p className="text-soft">This video becomes episode 1. The next ones follow from its last words, with the same people, voice and style.</p>
    <Select data-first label="Episodes to add" value={n} onChange={(e) => setN(e.target.value)} options={COUNTS.map((c) => [c, c === "1" ? "1 episode" : `${c} episodes`] as const)} /><Kind value={kind} onChange={setKind} />
    <Textarea label="What should happen next? (optional)" rows={3} maxLength={2000} value={note} placeholder="Leave it empty and the AI decides…" onChange={(e) => setNote(e.target.value)} />
    {err && <Notice kind="bad" title="It did not start">{err}</Notice>}<Button look="mark" type="submit" busy={busy}>Plan the episodes</Button></form></Dialog>;
}
