"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api, fileUrl, message } from "@/lib/api";
import { FEELINGS } from "@/lib/catalog";
import type { Emotion, Job, JobResult, Named, OwnVoice, VoiceList, VoiceRow } from "@/lib/types";
import { useApp } from "./App";
import { useSpeak } from "./useSpeak";
import { Button, Dialog, IconButton, Input, Notice, Segmented, Select, Skeleton, Textarea } from "./ui";
import type { Preset } from "./editor/Script";

const HELLO = "Kumusta! Ganito ako magsalita kapag may ikinukuwento ako sa iyo.";
async function finished(jobId: string): Promise<JobResult | null> {
  for (let i = 0; i < 600; i++) { await new Promise((r) => setTimeout(r, i < 4 ? 250 : 800)); const j = await api<Job>(`/jobs/${jobId}`); if (j.status === "failed") throw new Error(j.error); if (j.status === "canceled") return null; if (j.status === "done") return j.result; }
  throw new Error("This took too long. Check This computer in Settings, then try again.");
}
async function send(file: File, language: string) {
  const r = await fetch(`/api/voice/recording?name=${encodeURIComponent(file.name)}&language=${language}`, { method: "PUT", body: file, credentials: "same-origin" }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new ApiError(j.error || "The file did not arrive. Try again.", r.status); return finished(j.jobId);
}
const facts = (v: VoiceRow) => [v.gender && v.gender[0].toUpperCase() + v.gender.slice(1), v.age === "old" ? "older" : v.age === "young" ? "young" : "", v.language].filter(Boolean).join(", ");

/** The person's own voices, the ones that come with Reelforge, saved ways of speaking, and how words are said. */
export default function VoiceLibrary() {
  const { toast, confirm } = useApp(); const fail = useCallback((m: string) => toast(m, { bad: true }), [toast]); const s = useSpeak(fail);
  const [list, setList] = useState<VoiceRow[] | null>(null); const [ready, setReady] = useState(false); const [open, setOpen] = useState<"copy" | "make" | OwnVoice | null>(null); const [saved, setSaved] = useState<Named<Preset>[]>([]);
  const load = useCallback(() => { api<VoiceList>("/voices?provider=omnivoice-fil").then((l) => { setList(l.voices); setReady(l.ready); }, (e) => { setList([]); fail(message(e)); }); api<Named<Preset>[]>("/voice-presets").then(setSaved, () => {}); }, [fail]);
  useEffect(() => { load(); }, [load]);
  const remove = async (v: VoiceRow) => { if (!(await confirm({ title: `Delete ${v.name}?`, yes: "Delete voice", danger: true, body: "Its recordings are deleted from this computer. Videos that are finished keep their sound. This cannot be undone." }))) return; try { await api(`/voice/own/${v.id}`, { method: "DELETE" }); load(); toast(`${v.name} deleted`); } catch (e) { fail(message(e)); } };
  const drop = async (x: Named<Preset>) => { try { await api(`/voice-presets/${x.id}`, { method: "DELETE" }); load(); toast(`${x.name} removed`, { action: { label: "Undo", run: () => void api("/voice-presets", { body: { name: x.name, data: x.data } }).then(load) } }); } catch (e) { fail(message(e)); } };
  const row = (v: VoiceRow) => (
    <li key={v.id} className="row flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5"><IconButton icon={s.on === v.id ? "stop" : "play"} busy={s.busy === v.id} disabled={!ready} label={s.on === v.id ? "Stop" : `Listen to ${v.name}`} onClick={() => (s.on === v.id ? s.stop() : void s.speak(v.id, { provider: "omnivoice-fil", voice: v.id, speed: 1, pause: 0 }, HELLO, "conversational", 0, "Taglish"))} />
      <span className="min-w-0 flex-1 basis-40"><b className="block font-semibold">{v.name}</b><span className="block text-[15px] text-soft">{[facts(v), v.kind === "copied" ? `Copied with permission of ${v.who}` : v.note].filter(Boolean).join(". ")}</span></span>
      {v.own && <span className="flex"><IconButton icon="pen" label={`Change ${v.name}`} onClick={() => void api<OwnVoice>(`/voice/own/${v.id}`).then(setOpen, (e) => fail(message(e)))} /><IconButton icon="trash" label={`Delete ${v.name}`} onClick={() => void remove(v)} /></span>}</li>);
  const mine = list?.filter((v) => v.own) ?? [];
  return (
    <>
      <section aria-labelledby="own-h" className="mt-10"><h3 id="own-h" className="t-head">Your voices</h3><p className="mt-1 text-[15px] text-soft">For the local voices. Make a new voice from a description, or copy a real one whose owner agreed.</p>
        {!list ? <div className="mt-4"><Skeleton rows={2} /></div> : mine.length > 0 && <ul className="rows mt-3">{mine.map(row)}</ul>}
        <div className="mt-4 flex flex-wrap gap-2"><Button icon="plus" disabled={!ready} onClick={() => setOpen("make")}>Make a voice</Button><Button icon="mic" disabled={!ready} onClick={() => setOpen("copy")}>Copy a voice</Button></div></section>
      {list && list.some((v) => !v.own) && <section aria-labelledby="in-h" className="mt-10"><h3 id="in-h" className="t-head">Voices that come with Reelforge</h3><p className="mt-1 text-[15px] text-soft">Made by the voice model. They belong to no real person.</p><ul className="rows mt-3">{list.filter((v) => !v.own).map(row)}</ul></section>}
      {saved.length > 0 && <section aria-labelledby="pre-h" className="mt-10"><h3 id="pre-h" className="t-head">Saved voices</h3><p className="mt-1 text-[15px] text-soft">A voice with its speed and pauses, saved in a video.</p><ul className="rows mt-3">{saved.map((x) => <li key={x.id} className="row flex items-center gap-3 py-2"><span className="min-w-0 flex-1 font-semibold">{x.name}</span><IconButton icon="trash" label={`Remove ${x.name}`} onClick={() => void drop(x)} /></li>)}</ul></section>}
      <Words voice={list?.[0]?.id ?? ""} />
      {open === "make" ? <Make onClose={() => setOpen(null)} onDone={() => { setOpen(null); load(); }} /> : open && <Copy was={open === "copy" ? null : open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); load(); }} />}
    </>
  );
}

function Words({ voice }: { voice: string }) {
  const { toast } = useApp(); const [l, setL] = useState<Named<{ said: string }>[] | null>(null); const [w, setW] = useState(""); const [x, setX] = useState(""); const [err, setErr] = useState(""); const s = useSpeak(useCallback((m: string) => toast(m, { bad: true }), [toast])); const first = useRef<HTMLFormElement>(null);
  const load = useCallback(() => api<Named<{ said: string }>[]>("/lexicon").then(setL, (e) => { setL([]); setErr(message(e)); }), []); useEffect(() => { void load(); }, [load]);
  const add = async (e: React.FormEvent) => { e.preventDefault(); if (!w.trim() || !x.trim()) return setErr("Fill in both: the word, and how it sounds."); setErr(""); const old = l?.find((y) => y.name.toLowerCase() === w.trim().toLowerCase()); try { if (old) await api(`/lexicon/${old.id}`, { method: "PATCH", body: { data: { said: x.trim() } } }); else await api("/lexicon", { body: { name: w.trim(), data: { said: x.trim() } } }); setW(""); setX(""); await load(); first.current?.querySelector("input")?.focus(); } catch (y) { setErr(message(y)); } };
  return (
    <section aria-labelledby="lex-h" className="mt-10"><h3 id="lex-h" className="t-head">How words are said</h3><p className="mt-1 max-w-prose text-[15px] text-soft">For names and brands the voice says wrong. Write the sound the way you would spell it in Filipino. Subtitles keep the real spelling. Pesos, dates, times and short forms such as BIR are already read out properly.</p>
      <form ref={first} onSubmit={(e) => void add(e)} className="mt-4 grid items-end gap-3 md:grid-cols-[1fr_1fr_auto]"><Input label="Word" maxLength={60} value={w} placeholder="For example, SkyCode" onChange={(e) => setW(e.target.value)} /><Input label="Sounds like" maxLength={120} value={x} placeholder="For example, iskay kowd" onChange={(e) => setX(e.target.value)} /><Button look="ink" type="submit">Add word</Button></form>
      {err && <p role="alert" className="t-small mt-2 font-medium text-bad">{err}</p>}
      {!l ? <div className="mt-4"><Skeleton rows={2} className="h-11" /></div> : l.length > 0 && <ul className="rows mt-4">{l.map((y) => <li key={y.id} className="row flex items-center gap-2 py-1.5"><span className="min-w-0 flex-1"><b className="font-semibold">{y.name}</b> <span className="text-soft">sounds like {y.data.said}</span></span><IconButton icon={s.on === y.id ? "stop" : "play"} busy={s.busy === y.id} disabled={!voice} label={`Listen to ${y.name}`} onClick={() => (s.on === y.id ? s.stop() : void s.speak(y.id, { provider: "omnivoice-fil", voice, speed: 1, pause: 0 }, `Ito ang ${y.name}.`, "conversational", 0, "Taglish"))} /><IconButton icon="trash" label={`Remove ${y.name}`} onClick={() => void api(`/lexicon/${y.id}`, { method: "DELETE" }).then(load, (e) => setErr(message(e)))} /></li>)}</ul>}</section>
  );
}

const AGES = [["teenager", "Teenager"], ["young adult", "Young adult"], ["middle-aged", "Middle-aged"], ["elderly", "Older"]] as const;
function Make({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { toast } = useApp(); const [g, setG] = useState("female"); const [age, setAge] = useState("young adult"); const [pitch, setPitch] = useState("normal"); const [seed, setSeed] = useState(1); const [got, setGot] = useState<JobResult | null>(null); const [name, setName] = useState(""); const [busy, setBusy] = useState(""); const [err, setErr] = useState("");
  const again = (f: () => void) => { f(); setGot(null); };
  const make = async () => { setBusy("make"); setErr(""); try { const { jobId } = await api<{ jobId: string }>("/voice/design", { body: { gender: g, age, pitch, seed } }); const r = await finished(jobId); setSeed(seed + 1); setGot(r); } catch (e) { setErr(message(e)); } setBusy(""); };
  const save = async () => { setBusy("save"); setErr(""); try { await api("/voice/own", { body: { name, gender: g, language: "Taglish", note: AGES.find(([a]) => a === age)![1], kind: "designed", refs: { neutral: { file: got!.ref, text: got!.text } } } }); toast(`${name.trim()} is in your voices`); onDone(); } catch (e) { setErr(message(e)); setBusy(""); } };
  return (
    <Dialog title="Make a voice" onClose={onClose} foot={<><Button busy={busy === "make"} disabled={!!busy} look={got ? "plain" : "ink"} onClick={() => void make()}>{got ? "Make another one" : "Make the voice"}</Button>{got && <Button look="ink" busy={busy === "save"} disabled={!!busy || !name.trim()} onClick={() => void save()}>Save voice</Button>}</>}>
      <div className="space-y-4"><p className="text-[15px] text-soft">The voice model makes up someone new. Every try gives a different person.</p>
        <Segmented label="Woman or man" value={g} options={[["female", "Woman"], ["male", "Man"]]} onChange={(v) => again(() => setG(v))} />
        <div className="grid grid-cols-2 gap-3"><Select label="Age" value={age} options={AGES} onChange={(e) => again(() => setAge(e.target.value))} /><Select label="Pitch" value={pitch} options={[["low", "Low"], ["normal", "Normal"], ["high", "High"]]} onChange={(e) => again(() => setPitch(e.target.value))} /></div>
        {got && <><audio controls autoPlay src={fileUrl(got.audio!)} className="w-full" aria-label="The new voice" /><Input label="Name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></>}
        {err && <Notice kind="bad" title="That did not work">{err}</Notice>}</div>
    </Dialog>
  );
}

type Ref = { file: string; text: string; dir?: string; notes?: string[] };
function Copy({ was, onClose, onDone }: { was: OwnVoice | null; onClose: () => void; onDone: () => void }) {
  const { toast } = useApp(); const made = was?.consent.kind === "designed"; const [name, setName] = useState(was?.name ?? ""); const [g, setG] = useState(was?.gender || "female"); const [lang, setLang] = useState(was?.language || "Taglish"); const [who, setWho] = useState(was?.consent.who ?? ""); const [agreed, setAgreed] = useState(false);
  const [refs, setRefs] = useState<Record<string, Ref>>(was ? Object.fromEntries(Object.entries(was.refs).map(([k, r]) => [k, { ...r, dir: was.dir }])) : {}); const [next, setNext] = useState<string>(was ? "happy" : "neutral"); const [busy, setBusy] = useState(""); const [err, setErr] = useState(""); const input = useRef<HTMLInputElement>(null);
  const label = (k: string) => (k === "neutral" ? "Normal voice" : k === "whisper" ? "Whispering" : FEELINGS.find(([x]) => x === (k as Emotion))?.[1] ?? k);
  const take = async (f?: File) => { if (!f) return; setBusy("read"); setErr(""); try { const r = await send(f, lang); if (r) { setRefs((o) => ({ ...o, [next]: { file: r.ref!, text: r.text ?? "", dir: r.audio!.replace(/[^/]+$/, ""), notes: r.notes } })); if (next === "neutral") setNext("happy"); } } catch (e) { setErr(message(e)); } setBusy(""); };
  const save = async () => { setBusy("save"); setErr(""); try { await api(was ? `/voice/own/${was.id}` : "/voice/own", { method: was ? "PUT" : "POST", body: { name, gender: g, language: lang, note: was?.note ?? "", who, agreed, kind: made ? "designed" : "copied", refs: Object.fromEntries(Object.entries(refs).map(([k, r]) => [k, { file: r.file, text: r.text }])) } }); toast(`${name.trim()} is saved`); onDone(); } catch (e) { setErr(message(e)); setBusy(""); } };
  const ok = !!refs.neutral && !!name.trim() && Object.values(refs).every((r) => r.text.trim()) && (made || (agreed && !!who.trim()));
  return (
    <Dialog title={was ? `Change ${was.name}` : "Copy a voice"} width={560} onClose={onClose} foot={<><Button onClick={onClose}>Cancel</Button><Button look="ink" busy={busy === "save"} disabled={!ok || !!busy} onClick={() => void save()}>Save voice</Button></>}>
      <div className="space-y-5">
        {!made && <Notice title="Only with permission">Copy your own voice, or the voice of someone who agreed to it. Never copy a public figure or anyone who does not know about it.</Notice>}
        <div className="grid gap-3 md:grid-cols-2"><Input label="Name of the voice" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /><Select label="Language" value={lang} options={[["Taglish", "Taglish"], ["Filipino", "Filipino"], ["English", "English"]]} onChange={(e) => setLang(e.target.value)} /></div>
        <Segmented label="Woman or man" value={g} options={[["female", "Woman"], ["male", "Man"]]} onChange={setG} />
        {Object.keys(refs).length > 0 && <ul className="rows">{Object.entries(refs).map(([k, r]) => <li key={k} className="row space-y-2 py-3"><div className="flex items-center gap-2"><b className="flex-1 font-semibold">{label(k)}</b>{k !== "neutral" && <IconButton icon="trash" label={`Remove the recording ${label(k)}`} onClick={() => setRefs((o) => Object.fromEntries(Object.entries(o).filter(([x]) => x !== k)))} />}</div><audio controls src={fileUrl((r.dir ?? "") + r.file)} className="w-full" aria-label={`Recording: ${label(k)}`} />{r.notes?.map((n) => <p key={n} className="t-small font-medium text-warn">{n} The voice will sound like that too.</p>)}<Textarea label="What is said in it" hint="Correct any mistakes. The voice learns from this." rows={2} maxLength={600} value={r.text} onChange={(e) => setRefs((o) => ({ ...o, [k]: { ...o[k], text: e.target.value } }))} /></li>)}</ul>}
        {!made && <div><h3 className="t-sub">{refs.neutral ? "Add a feeling" : "Add a recording"}</h3><p className="mt-1 mb-3 text-[15px] text-soft">{refs.neutral ? "Record the same person really happy, sad or angry. Lines with that feeling then sound like it." : "5 to 15 seconds of one person speaking naturally, without music or noise."}</p>
          <div className="flex flex-wrap items-end gap-2">{refs.neutral && <Select label="Feeling" value={next} options={[...FEELINGS.filter(([x]) => x !== "conversational"), ["whisper", "Whispering"] as const]} onChange={(e) => setNext(e.target.value)} />}<Button icon="plus" busy={busy === "read"} disabled={!!busy} onClick={() => input.current?.click()}>{busy === "read" ? "Listening…" : "Choose a sound file"}</Button><input ref={input} type="file" accept="audio/*,.m4a,.mp3,.wav,.ogg,.flac" className="hidden" aria-label="Sound file" onChange={(e) => { void take(e.target.files?.[0]); e.target.value = ""; }} /></div></div>}
        {!made && <div className="space-y-3 border-t border-line pt-5"><Input label="Whose voice is this?" maxLength={80} value={who} placeholder="Your name, or the name of the person who agreed" onChange={(e) => setWho(e.target.value)} /><label className="flex min-h-11 items-start gap-3 py-1"><input type="checkbox" className="mt-1 size-5 shrink-0" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} /><span>This is my own voice, or its owner gave me permission to copy it and use it in my videos.</span></label></div>}
        {err && <Notice kind="bad" title="That did not work">{err}</Notice>}
      </div>
    </Dialog>
  );
}
