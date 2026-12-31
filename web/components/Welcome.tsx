"use client";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { api, message } from "@/lib/api";
import { ideasFor, ROLES, WRITERS } from "@/lib/catalog";
import type { Audio, Config, Prefs } from "@/lib/types";
import App, { useApp } from "./App";
import { Mark } from "./Shell";
import { Button, Icon, Notice, Skeleton, Textarea } from "./ui";
import VoiceFields from "./VoiceFields";
import WriterSetup from "./WriterSetup";

const STEPS = ["What you make", "AI writer", "Voice", "First video"];

/** Four short questions, each saved as it is answered. Leaving and coming back continues at the same place. */
export default function Welcome() { return <App><Gate /></App>; }
function Gate() {
  const { me, conns, failed, reload } = useApp();
  if (failed) return <div className="mx-auto max-w-xl p-6"><Notice kind="bad" title="Reelforge could not load" action={<Button onClick={() => void reload()}>Try again</Button>}>{failed}</Notice></div>;
  return me && conns ? <Steps /> : <div className="mx-auto max-w-xl p-6"><Skeleton /></div>;
}

function Steps() {
  const router = useRouter(); const { me, saveMe, writer, toast } = useApp(); const p = me!.prefs;
  const [step, setStep] = useState(Math.min(3, p.setup?.done ? 0 : (p.setup?.step ?? 0))); const [role, setRole] = useState(p.setup?.role ?? ""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(""); const [adding, setAdding] = useState(false);
  const [audio, setAudio] = useState<Audio>(p.defaults?.audio ?? { provider: "kokoro", voice: "af_heart", speed: 1, pause: 0 }); const [idea, setIdea] = useState(""); const keepAudio = useCallback((a: Audio) => setAudio(a), []);
  const save = async (next: number, extra: Partial<Prefs> = {}, done = false) => { setErr(""); setBusy("next"); try { await saveMe({ prefs: { ...extra, setup: { step: next, role, done } } }); return true; } catch (e) { setErr(message(e)); return false; } finally { setBusy(""); } };
  const to = async (n: number, extra?: Partial<Prefs>) => { if (await save(n, extra)) { setStep(n); scrollTo(0, 0); document.getElementById("w-h")?.focus(); } };
  const pickRole = () => { const r = ROLES.find((x) => x.id === role); if (!r) return setErr("Choose the closest one. You can change everything later."); void to(1, { defaults: { ...p.defaults, ...r.defaults, config: { ...(p.defaults?.config as Partial<Config>), ...r.defaults.config } } }); };
  const later = async () => { if (await save(step)) router.push("/create"); };
  const make = async () => {
    const t = idea.trim(); if (!t) { setErr("Pick an idea or write your own first."); return; } setErr(""); setBusy("make");
    try { const { id } = await api<{ id: string }>("/projects", { body: { title: t.slice(0, 70), state: { topic: { mode: "idea", text: t } } } }); await saveMe({ prefs: { setup: { step: 3, role, done: true } } }); await api(`/projects/${id}/make`, { method: "POST" }).catch((e) => toast(message(e), { bad: true })); router.push(`/edit?id=${id}&stage=export`); } catch (e) { setErr(message(e)); setBusy(""); }
  };
  const next = (label: string, f: () => void, off = false) => <Button look="mark" big busy={!!busy} disabled={off} onClick={f}>{label}</Button>;
  return (
    <div className="mx-auto flex min-h-dvh max-w-[640px] flex-col px-5 md:px-8">
      <header className="flex items-center gap-3 py-5"><Mark size={26} /><span className="flex-1 font-semibold tracking-tight" translate="no">Reelforge</span><Button look="quiet" disabled={!!busy} onClick={() => void later()}>Finish later</Button></header>
      <ol aria-label="Setup steps" className="grid grid-cols-4 gap-2">{STEPS.map((s, i) => <li key={s} aria-current={i === step ? "step" : undefined} className="t-small"><span className={`mb-2 block h-1.5 ${i < step ? "bg-ink" : i === step ? "bg-mark outline outline-ink" : "bg-line"}`} /><span className={i === step ? "font-semibold" : "text-soft"}><span className="max-md:sr-only">{s}</span>{i === step && <span aria-hidden="true" className="md:hidden">{i + 1} of 4</span>}</span></li>)}</ol>
      <main className="flex-1 pt-8 pb-32 md:pt-12">
        <h1 id="w-h" tabIndex={-1} className="t-title outline-none">{["What will you make?", "Who writes the scripts?", "Who reads them aloud?", "Make your first video"][step]}</h1>
        {step === 0 && <><p className="mt-2 text-soft">This sets a good length, tone and shape. Setup takes about three minutes.</p>
          <fieldset className="rows mt-6"><legend className="sr-only">What will you make?</legend>{ROLES.map((r) => <label key={r.id} className="row flex min-h-20 cursor-pointer items-center gap-4 py-3 has-checked:bg-sheet has-focus-visible:outline-2 has-focus-visible:outline-ink md:px-3"><input type="radio" name="role" className="size-5" checked={role === r.id} onChange={() => { setRole(r.id); setErr(""); }} /><span><b className="block text-[17px] font-semibold">{r.name}</b><span className="text-soft">{r.line}</span></span></label>)}</fieldset></>}
        {step === 1 && <><p className="mt-2 text-soft">Reelforge uses an AI you already have. It turns your idea into a script and picks the scenes.</p>
          {writer && !adding ? <div className="mt-6 space-y-4"><Notice kind={writer.status === "failed" ? "bad" : "good"} title={writer.status === "failed" ? `${WRITERS[writer.provider]?.name} is saved, but did not answer` : `${WRITERS[writer.provider]?.name} is connected`}>{writer.status === "failed" ? writer.statusDetail : "You can switch at any time in Settings."}</Notice><Button onClick={() => setAdding(true)}>Connect a different one</Button></div> : <div className="mt-5"><WriterSetup onDone={() => { setAdding(false); void to(2); }} /></div>}</>}
        {step === 2 && <><p className="mt-2 mb-6 text-soft">Press Listen to hear each one.</p><VoiceFields simple value={audio} language={p.defaults?.config?.language} onChange={keepAudio} /></>}
        {step === 3 && <><p className="mt-2 text-soft">Pick one to try, or write your own. You can leave the page while it is made.</p>
          <ul className="rows mt-6">{ideasFor(role).map((i) => <li key={i} className="row"><button aria-pressed={idea === i} onClick={() => { setIdea(i); setErr(""); }} className="flex min-h-14 w-full items-center gap-3 py-2 text-left"><span className={`grid size-6 shrink-0 place-items-center rounded-ctl ${idea === i ? "bg-mark text-markink" : "text-soft"}`}><Icon n={idea === i ? "check" : "pen"} size={16} /></span>{i}</button></li>)}</ul>
          <Textarea wrap="mt-6" label="Your idea" rows={3} value={idea} onChange={(e) => { setIdea(e.target.value); setErr(""); }} />
          {!writer && <div className="mt-5"><Notice title="An AI writer is still missing" action={<Button onClick={() => setStep(1)}>Connect one</Button>}>It is needed to write the script.</Notice></div>}</>}
        {err && <p role="alert" className="mt-5 flex gap-2 font-medium text-bad"><Icon n="warn" />{err}</p>}
      </main>
      <footer className="safe-b fixed inset-x-0 bottom-0 z-10 border-t border-line bg-wall pt-3"><div className="mx-auto flex max-w-[640px] items-center gap-2 px-5 md:px-8">{step > 0 && <Button big disabled={!!busy} onClick={() => { setErr(""); setStep(step - 1); }}>Back</Button>}<span className="flex-1" />
        {step === 0 && next("Continue", pickRole)}{step === 1 && (writer && !adding ? next("Continue", () => void to(2)) : <Button big busy={!!busy} onClick={() => void to(2)}>Skip for now</Button>)}{step === 2 && next("Use this voice", () => void to(3, { defaults: { ...p.defaults, audio } }), !audio.voice)}{step === 3 && next("Make my video", () => void make(), !writer)}</div></footer>
    </div>
  );
}
