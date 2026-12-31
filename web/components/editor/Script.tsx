"use client";
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { api, message } from "@/lib/api";
import { FEELINGS, PITCHES, SOUNDS } from "@/lib/catalog";
import { addSentence, clock, removeSentence, scriptWords, speakSeconds } from "@/lib/story";
import type { Audio, Direct, Emotion, Expression, LineAudio, LookPlan, Named, Pitch, Scene, Sentence, VideoState, VoiceList, VoiceMode } from "@/lib/types";
import { useApp } from "../App";
import { Button, Dialog, Empty, Icon, IconButton, Input, Notice, Progress, Range, Segmented, Select } from "../ui";
import VoiceFields from "../VoiceFields";
import { useSpeak } from "../useSpeak";
import type { StageProps } from "./Editor";
import { directScript, useLinePlayer, useLines } from "./useVoice";

const MODES: [VoiceMode, string, string][] = [["auto", "Auto Director", "The AI writer reads the whole story and directs every line."], ["assisted", "Assisted", "The AI directs, and you adjust the feeling, strength and pace."], ["manual", "Manual", "You decide everything yourself."]];
const START: Direct = { intensity: 0.6, speed: 0, pitch: "normal", pause_before_ms: 0, pause_after_ms: null, expression: "", emphasis: [], delivery: "", target_duration_seconds: 0, by: "you" };
const strength = (n: number) => (n < 0.25 ? "Barely there" : n < 0.5 ? "Light" : n < 0.7 ? "Clear" : n < 0.88 ? "Strong" : "All out");
const feeling = (e: Emotion) => FEELINGS.find(([x]) => x === e)?.[1] ?? e;
/** A recording belongs to a line only while the words are the same: it is out of date the moment somebody types. */
const plain = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const fits = (x: LineAudio | null | undefined, s: Sentence) => (x && plain(x.info.words.map((w) => w[0]).join("")) === plain(s.text) ? x : null);
const bare = (w: string) => w.toLowerCase().replace(/^[\s"'“”‘’.,!?…:;()[\]]+|[\s"'“”‘’.,!?…:;()[\]]+$/g, "");

const PHONE = "(max-width: 699px)";
/** On a phone the panel beside the lines becomes a dialog. Only one of the two exists at a time. */
const usePhone = () => useSyncExternalStore((f) => { const m = matchMedia(PHONE); m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, () => matchMedia(PHONE).matches, () => false);

/** The script and its voice in one place: write, direct, listen, record and fix every line. */
export default function Script({ v, p, st, go, ask, busy }: StageProps) {
  const { writer, toast, confirm } = useApp(); const { edit } = v; const phone = usePhone(); const fail = useCallback((m: string) => toast(m, { bad: true }), [toast]);
  const list = useMemo(() => st.script?.sentences ?? [], [st.script]); const audio = st.audio; const mode = audio.mode ?? "manual";
  const rec = useLines(p.id, p.rev, fail, useCallback(() => toast("Another video is being made. This line is recorded right after it."), [toast])); const player = useLinePlayer(rec.lines, fail); const [at, setAt] = useState(0); const [sheet, setSheet] = useState(false); const [settings, setSettings] = useState(false); const [hooks, setHooks] = useState(false); const [focus, setFocus] = useState(-1); const ol = useRef<HTMLOListElement>(null); const alt = st.script?.hooks ?? []; const [making, setMaking] = useState(-1);
  const [voices, setVoices] = useState<{ for: string; list: VoiceList["voices"] }>({ for: "", list: [] });
  useEffect(() => { let live = true; api<VoiceList>(`/voices?provider=${audio.provider}`).then((l) => live && setVoices({ for: audio.provider, list: l.voices }), () => {}); return () => { live = false; }; }, [audio.provider]);
  const sceneOf = useMemo(() => { const m: number[] = []; st.scenes.forEach((s, i) => s.sentences.forEach((n) => { m[n] = i; })); return m; }, [st.scenes]);
  const setAudio = useCallback((a: Audio) => edit((x) => ({ ...x, audio: { ...a, mode: a.mode ?? x.audio.mode ?? "manual" } }), "audio"), [edit]);
  useEffect(() => { if (focus >= 0) ol.current?.querySelectorAll("textarea")[focus]?.focus(); }, [focus]);
  if (!list.length) return <div className="px-4 md:px-11"><Empty title="No script yet" action={<Button look="ink" onClick={() => go("idea")}>Go to the idea</Button>}>Write the idea first, and the AI writer turns it into lines you can edit, direct and record here.</Empty></div>;
  const pick = Math.min(at, list.length - 1); const cur = list[pick];
  const write = (i: number, x: Partial<Sentence>, key = "") => edit((o) => ({ ...o, script: { ...o.script!, sentences: o.script!.sentences.map((y, k) => (k === i ? { ...y, ...x, ...(y.direct?.ok ? { direct: { ...y.direct, ok: false } } : {}) } : y)) } }), key);
  const add = (i: number) => { player.stop(); edit((o) => addSentence(o, i)); setAt(i + 1); setFocus(i + 1); };
  const drop = (i: number) => { player.stop(); edit((o) => removeSentence(o, i)); setFocus(-1); toast("Sentence removed", { action: { label: "Undo", run: v.undo } }); };
  const setLines = (f: (s: Sentence, i: number) => Sentence, key = "") => edit((o) => ({ ...o, audio: { ...o.audio, mode: o.audio.mode ?? "manual" }, script: { ...o.script!, sentences: o.script!.sentences.map(f) } }), key);
  const set = (i: number, x: Partial<Sentence>, d?: Partial<Direct>, key = "") => setLines((s, k) => (k !== i ? s : { ...s, ...x, ...(d ? { direct: { ...START, ...s.direct, ok: false, by: "you", ...d } } : {}) }), key && key + i);
  const have = list.map((s, i) => fits(rec.lines[i], s)); const done = have.filter(Boolean).length; const flagged = have.filter((x, i) => x?.info.notes.length && !list[i].direct?.ok).length; const lost = list.filter((s) => !s.direct).length;
  const total = have.reduce((n, x, i) => n + (x ? x.info.seconds + x.info.after : speakSeconds([list[i]])), 0);

  const listen = async (i: number) => {
    if (player.on === i) return player.stop(); if (have[i]) return player.play(i, false);
    const me = player.wake(); setMaking(i); // the sound player is made inside the click
    try { if (!(await v.flush())) throw new Error("Your last changes are not saved yet. Try again in a moment."); const a = await rec.record(i); if (a) player.play(i, false, a, me); } catch (e) { fail(message(e)); } finally { setMaking(-1); }
  };
  const again = async (i: number) => { set(i, { take: list[i].take + 1 }, list[i].direct?.ok ? { ok: false, by: list[i].direct!.by } : undefined); setMaking(i); const me = player.wake(); try { await v.flush(); const a = await rec.record(i); if (a) player.play(i, false, a, me); } catch (e) { fail(message(e)); } finally { setMaking(-1); } };
  const all = () => ask("record", async () => { if (!(await v.flush())) throw new Error("Your last changes are not saved yet. Try again in a moment."); if (!st.audio.mode) { setAudio(audio); await v.flush(); } await rec.record(); });
  const direct = async (only?: number[]) => {
    const mine = list.filter((s) => s.direct?.by === "you" || s.direct?.ok).length;
    if (!only && !lost && !(await confirm({ title: "Direct every line again?", yes: "Direct again", body: `The AI writer decides again how each line is said.${mine ? ` The ${mine === 1 ? "line" : `${mine} lines`} you set or approved ${mine === 1 ? "stays" : "stay"} as ${mine === 1 ? "it is" : "they are"}.` : ""} You can undo it.` }))) return;
    await ask("direct", async () => { const n = await directScript(v, p.id, only ? { only } : { all: !lost }); toast(n ? `${n === 1 ? "One line was" : `${n} lines were`} directed` : "Nothing to change: you set or approved every line"); });
  };
  const plan = async () => {
    const bad = list.findIndex((x) => !x.text.trim()); if (bad >= 0) { toast(`Sentence ${bad + 1} is empty. Write it or remove it.`, { bad: true }); ol.current?.querySelectorAll("textarea")[bad]?.focus(); return; }
    if (st.scenes.length && !(await confirm({ title: "Plan the scenes again?", yes: "Plan again", body: "Your changes to the current scenes are replaced. The current plan stays in History." }))) return;
    await ask("scenes", async () => { if (st.scenes.length) await v.keep("Before new scenes"); else await v.flush(); const r = await api<{ scenes: Scene[]; look: LookPlan }>("/ai/storyboard", { body: { project: p.id, type: st.type, topic: st.topic, config: st.config, brand: st.brand, script: st.script, styles: st.styles } }); edit((x) => ({ ...x, scenes: r.scenes, look: r.look })); await v.flush(); go("scenes"); });
  };
  const want = Number(st.config.duration); const off = st.topic.mode !== "script" && want && Math.abs(total - want) > want * 0.35;
  const known = voices.for === audio.provider ? voices.list : []; const cast = (who: string, voice: string) => edit((o) => ({ ...o, audio: { ...o.audio, cast: { ...o.audio.cast, [who]: { ...o.audio.cast?.[who], voice } } } }));
  const line = <Line key={pick} n={pick} s={cur} mode={mode} audio={audio} voices={known} got={have[pick]} scenes={st.scenes.length} busy={!!busy} canDirect={!!writer}
    set={(x, d, key) => set(pick, x, d, key)} onDirect={() => void direct([pick])} onAgain={() => void again(pick)} making={making === pick}
    onCast={cast}
    onCopy={(where) => { setSheet(false); const d = { ...START, ...cur.direct }; let n = 0; const same = (i: number) => i !== pick && !list[i].direct?.ok && (where === "video" || sceneOf[i] === sceneOf[pick]); list.forEach((_, i) => { if (same(i)) n++; });
      setLines((s, i) => (same(i) ? { ...s, emotion: cur.emotion, direct: { ...START, ...s.direct, intensity: d.intensity, speed: d.speed, pitch: d.pitch, pause_before_ms: d.pause_before_ms, pause_after_ms: d.pause_after_ms, by: "you" } } : s)); toast(n ? `Used for ${n} more ${n === 1 ? "line" : "lines"}` : "There are no other lines to change", n ? { action: { label: "Undo", run: v.undo } } : {}); }} />;
  return (
    <div className="mx-auto grid max-w-[1280px] gap-x-12 gap-y-8 px-4 py-6 md:grid-cols-[minmax(0,1fr)_280px] md:px-8 lg:grid-cols-[minmax(0,1fr)_340px] lg:px-11 lg:py-9">
      <section aria-labelledby="v-h" className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2"><h2 id="v-h" className="t-head flex-1 max-md:basis-full">Script and voice</h2><span className="text-[15px] tabular-nums text-soft max-md:flex-1">{scriptWords(list)} words, {done < list.length ? "about " : ""}{clock(total)}</span><Button className="md:hidden" onClick={() => setSettings(true)}>Voice settings</Button></div>
        {off && <p className="mt-1 text-[15px] text-soft">That is {total > want ? "longer" : "shorter"} than the {want} seconds you asked for.</p>}
        <Modes mode={mode} onChange={(m) => edit((o) => ({ ...o, audio: { ...o.audio, mode: m } }))} />
        <Strip list={list} have={have} scene={sceneOf} at={pick} on={player.on} t={player.at} onPick={(i) => { setAt(i); if (have[i]) player.play(i, true); }} />
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {rec.job ? <div className="min-w-0 flex-1 basis-64"><p role="status" className="mb-1.5 text-[15px]">{rec.job.stage || "Waiting for other work on this computer to finish"}</p><Progress value={rec.job.progress} label="Recording the voice" /></div>
            : <Button icon="mic" busy={busy === "record"} disabled={!!busy || !audio.voice} onClick={() => void all()}>{done === list.length ? "All lines are recorded" : done ? `Record the other ${list.length - done}` : "Record every line"}</Button>}
          {rec.job && <Button onClick={() => void api(`/jobs/${rec.job!.id}/cancel`, { method: "POST" }).catch((e) => fail(message(e)))}>Stop</Button>}
          <Button icon={player.on >= 0 ? "stop" : "play"} disabled={!done} onClick={() => (player.on >= 0 ? player.stop() : player.play(have[pick] ? pick : have.findIndex(Boolean), true))}>{player.on >= 0 ? "Stop" : "Play from here"}</Button>
          {mode !== "manual" && <Button icon="swap" busy={busy === "direct"} disabled={!!busy || !writer || !!rec.job} onClick={() => void direct()}>{busy === "direct" ? "Directing…" : lost ? "Direct the voice" : "Direct again"}</Button>}
        </div>
        {busy === "direct" && <p role="status" className="mt-3 text-soft">The AI writer is reading the whole story. You can keep editing: lines you change stay yours.</p>}
        {mode !== "manual" && !writer && <div className="mt-4"><Notice title="No AI writer is connected" action={<a className="btn" href="/settings?s=writer">Connect one</a>}>It directs the voice and plans the scenes. In Manual you can set every line yourself.</Notice></div>}
        {flagged > 0 && <div className="mt-4"><Notice title={`${flagged === 1 ? "One line needs" : `${flagged} lines need`} your ear`}>Reelforge recorded {flagged === 1 ? "it" : "them"} up to three times and kept the best. Listen, then approve or record again.</Notice></div>}
        {rec.err && <div className="mt-4"><Notice kind="bad" title="The recordings did not load" action={<Button onClick={() => void rec.load()}>Try again</Button>}>{rec.err}</Notice></div>}
        <ol ref={ol} className="rows mt-6">{list.map((s, i) => <Row key={i} i={i} n={list.length} s={s} got={have[i]} first={sceneOf[i] !== undefined && sceneOf[i] !== sceneOf[i - 1] ? sceneOf[i] : -1} picked={i === pick} on={player.on === i} making={making === i} off={!audio.voice || !s.text.trim() || (making >= 0 && making !== i)} again={audio.provider !== "kokoro"}
          onListen={() => { setAt(i); void listen(i); }} onPick={() => { setAt(i); if (phone) setSheet(true); }} onFocus={() => setAt(i)} onText={(text) => { if (player.on === i) player.stop(); setFocus(-1); write(i, { text }, "s" + i); }} onFeeling={(emotion) => (audio.mode ? set(i, { emotion }, {}) : write(i, { emotion }))} onAgain={() => { setAt(i); void again(i); }} onAdd={() => add(i)} onRemove={() => drop(i)} />)}</ol>
        <div className="mt-4 flex flex-wrap gap-2"><Button icon="plus" onClick={() => add(list.length - 1)}>Add a sentence</Button>{alt.length > 1 && <Button onClick={() => setHooks(true)}>Try another opening</Button>}</div>
        <div className="mt-8 flex flex-col gap-2 md:flex-row">{st.scenes.length > 0 && <Button look="mark" big onClick={() => go("scenes")}>Go to the scenes</Button>}<Button look={st.scenes.length ? "plain" : "mark"} big busy={busy === "scenes"} disabled={!writer || !!busy} onClick={() => void plan()}>{busy === "scenes" ? "Planning…" : st.scenes.length ? "Plan the scenes again" : "Plan the scenes"}</Button></div>
        {busy === "scenes" && <p role="status" className="mt-3 text-soft">This usually takes under a minute.</p>}
      </section>
      {!phone && <aside aria-label="Selected line and voice" className="md:border-l md:border-line md:pl-8"><div className="md:sticky md:top-6">{line}<h2 className="t-sub mt-10 mb-4 border-t border-line pt-6">Voice of this video</h2><Whole st={st} audio={audio} setAudio={setAudio} voices={known} onCast={cast} /></div></aside>}
      {hooks && <Dialog title="Choose an opening" width={560} onClose={() => setHooks(false)}><p className="mb-3 text-soft">It replaces the first sentence. The rest stays as it is.</p><ul className="rows">{alt.map((h, i) => <li key={i} className="row"><button aria-pressed={h.text === list[0].text} className="flex min-h-14 w-full items-center gap-3 py-2 text-left font-medium" onClick={() => { edit((o) => ({ ...o, script: { ...o.script!, chosen: i, sentences: o.script!.sentences.map((y, k) => (k ? y : { ...y, text: h.text, ...(y.direct ? { direct: { ...y.direct, ok: false } } : {}) })) } })); setHooks(false); }}><span className={`grid size-6 shrink-0 place-items-center rounded-ctl ${h.text === list[0].text ? "bg-mark text-markink" : ""}`}>{h.text === list[0].text && <Icon n="check" size={16} />}</span>{h.text}</button></li>)}</ul></Dialog>}
      {phone && settings && <Dialog title="Voice of this video" onClose={() => setSettings(false)}><Whole st={st} audio={audio} setAudio={setAudio} voices={known} onCast={cast} /></Dialog>}
      {phone && sheet && <Dialog title={`Line ${pick + 1}`} onClose={() => setSheet(false)}>{line}</Dialog>}
    </div>
  );
}

function Modes({ mode, onChange }: { mode: VoiceMode; onChange: (m: VoiceMode) => void }) {
  return <div className="mt-4"><Segmented label="Who directs the voice" value={mode} options={MODES.map(([a, b]) => [a, b] as const)} onChange={(m) => onChange(m as VoiceMode)} /><p className="mt-2 text-[15px] text-soft">{MODES.find(([m]) => m === mode)![2]}</p></div>;
}

/** A waveform as one path: the loudness, twenty times a second. */
const Wave = memo(function Wave({ peaks }: { peaks: number[] }) {
  const n = peaks.length || 1; const top = Math.max(0.3, ...peaks); const d = peaks.map((x, i) => { const h = Math.max(1, (x / top) * 46); return `M${i + 0.5} ${25 - h / 2}v${h}`; }).join("");
  return <svg aria-hidden="true" viewBox={`0 0 ${n} 50`} preserveAspectRatio="none" className="size-full"><path d={d} stroke="currentColor" strokeWidth={0.62} /></svg>;
});

function Strip({ list, have, scene, at, on, t, onPick }: { list: Sentence[]; have: (LineAudio | null)[]; scene: number[]; at: number; on: number; t: number; onPick: (i: number) => void }) {
  return (
    <div role="group" aria-label="Timeline of the voice" tabIndex={0} className="mt-5 overflow-x-auto rounded-media bg-well py-3 ring-1 ring-inset ring-line">
      <div className="flex w-max min-w-full items-stretch px-3">{list.map((s, i) => {
        const x = have[i]; const sec = x ? x.info.seconds : speakSeconds([s]) || 1; const gap = x ? x.info.after : 0.25;
        return (
          <button key={i} title={`${i + 1}. ${s.text}`} aria-label={`Line ${i + 1}, ${x ? `${sec.toFixed(1)} seconds` : "not recorded"}`} aria-current={i === at || undefined} onClick={() => onPick(i)} style={{ flex: `${sec} 0 ${Math.max(26, sec * 22)}px`, marginRight: Math.max(2, gap * 22) } as CSSProperties}
            className={`relative h-16 shrink-0 ${i === at ? "text-ink" : "text-soft"} ${scene[i] !== scene[i - 1] && i ? "border-l border-edge" : ""}`}>
            <span className={`absolute inset-x-0 ${x ? "top-0 h-12" : "top-5 h-2 rounded-ctl border border-dashed border-edge"}`}>{x && <Wave peaks={x.info.peaks} />}</span>
            <span className={`absolute inset-x-0 bottom-0 h-1 ${i === at ? "bg-mark" : x?.info.notes.length && !s.direct?.ok ? "bg-warn" : "bg-transparent"}`} />
            {on === i && x && <span className="absolute inset-y-0 w-0.5 bg-ink" style={{ left: `${Math.min(100, (t / x.info.seconds) * 100)}%` }} />}
          </button>);
      })}</div>
    </div>
  );
}

type RowProps = { i: number; n: number; s: Sentence; got: LineAudio | null; first: number; picked: boolean; on: boolean; making: boolean; off: boolean; again: boolean; onListen: () => void; onPick: () => void; onFocus: () => void; onText: (t: string) => void; onFeeling: (e: Emotion) => void; onAgain: () => void; onAdd: () => void; onRemove: () => void };
function Row({ i, n, s, got, first, picked, on, making, off, again, onListen, onPick, onFocus, onText, onFeeling, onAgain, onAdd, onRemove }: RowProps) {
  const d = s.direct; const bad = !!got?.info.notes.length && !d?.ok;
  const about = [s.speaker, d?.expression ? SOUNDS.find(([x]) => x === d.expression)?.[1] : "", d?.speed && Math.abs(d.speed - 1) > 0.04 ? (d.speed < 1 ? "Slower" : "Faster") : "", got ? `${got.info.seconds.toFixed(1)} s` : ""].filter(Boolean).join(", ");
  return (
    <li className="row py-1.5">
      {first >= 0 && <p className="t-small px-1 pt-2 text-soft">Scene {first + 1}</p>}
      <div className={`grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-1 rounded-ctl ${picked ? "bg-sheet" : ""}`}>
        <IconButton icon={on ? "stop" : got ? "play" : "mic"} busy={making} disabled={off} label={on ? "Stop" : got ? `Play line ${i + 1}` : `Record and play line ${i + 1}`} onClick={onListen} />
        <Grow label={`Sentence ${i + 1}`} value={s.text} onFocus={onFocus} onChange={onText} onEnter={onAdd} />
        <More i={i} n={n} again={again && !off} onTake={onAgain} onAdd={onAdd} onRemove={onRemove} />
        <div className="col-start-2 flex flex-wrap items-center gap-x-1 pb-1 text-[15px]">
          <Select wrap="w-fit" className="border-transparent bg-transparent text-soft" label={`Feeling of sentence ${i + 1}`} hideLabel value={s.emotion} onChange={(e) => onFeeling(e.target.value as Emotion)} options={FEELINGS} />
          <button type="button" aria-pressed={picked} onClick={onPick} className="flex min-h-[var(--tap)] flex-wrap items-center gap-x-3 rounded-ctl px-2 text-left text-soft hover:text-ink"><span className="flex items-center gap-1.5 tabular-nums"><Icon n="looks" size={16} />{about || "Voice"}<span className="sr-only"> of line {i + 1}</span></span>{bad && <span className="flex items-center gap-1 font-medium text-warn"><Icon n="warn" size={16} />Listen to this one</span>}{d?.ok && <span className="flex items-center gap-1 text-good"><Icon n="check" size={16} />Approved</span>}</button>
        </div>
      </div>
    </li>
  );
}

function Grow({ label, value, onChange, onEnter, onFocus }: { label: string; value: string; onFocus: () => void; onChange: (t: string) => void; onEnter: () => void }) {
  return <textarea aria-label={label} onFocus={onFocus} rows={1} maxLength={600} value={value} placeholder="Write this line…" onChange={(e) => onChange(e.target.value.replace(/\n/g, " "))} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); onEnter(); } }} className="bare field-sizing-content min-h-11 px-2 py-2 text-[17px] leading-normal" />;
}

function More({ i, n, again, onTake, onAdd, onRemove }: { i: number; n: number; again: boolean; onTake: () => void; onAdd: () => void; onRemove: () => void }) {
  const [open, setOpen] = useState(false); const run = (f: () => void) => () => { setOpen(false); f(); };
  return <><IconButton icon="more" label={`More for sentence ${i + 1}`} onClick={() => setOpen(true)} />{open && <Dialog title={`Sentence ${i + 1}`} width={340} onClose={() => setOpen(false)}><div className="grid gap-2 [&>*]:justify-start">{again && <Button icon="swap" onClick={run(onTake)}>Read it differently</Button>}<Button icon="plus" onClick={run(onAdd)}>Add a sentence after it</Button><Button look="bad" icon="trash" disabled={n < 2} onClick={run(onRemove)}>Remove</Button></div></Dialog>}</>;
}

type LineProps = {
  n: number; s: Sentence; mode: VoiceMode; audio: Audio; voices: VoiceList["voices"]; got: LineAudio | null; scenes: number; busy: boolean; canDirect: boolean; making: boolean;
  set: (x: Partial<Sentence>, d?: Partial<Direct>, key?: string) => void; onDirect: () => void; onAgain: () => void; onCopy: (where: "scene" | "video") => void; onCast: (who: string, voice: string) => void;
};
function Line({ n, s, mode, audio, voices, got, scenes, busy, canDirect, making, set, onDirect, onAgain, onCopy, onCast }: LineProps) {
  const d = { ...START, ...s.direct }; const full = mode === "manual"; const own = mode !== "auto"; const words = [...new Set(s.text.split(/\s+/).map(bare).filter((w) => w.length > 1))]; const local = audio.provider.startsWith("omnivoice"); const el = audio.provider === "elevenlabs";
  const people = Object.keys(audio.cast ?? {}); const [name, setName] = useState(false);
  const voice = (s.speaker && audio.cast?.[s.speaker]?.voice) || audio.voice; const row = voices.find((x) => x.id === voice);
  return (
    <div className="space-y-4">
      <h2 className="t-sub max-md:sr-only">Line {n + 1}</h2>
      {got && <Check info={got.info} ok={!!d.ok} />}
      <div className="flex flex-wrap gap-2">
        <Button icon="mic" busy={making} disabled={busy} onClick={onAgain}>Record again</Button>
        {got && <Button icon="check" look={d.ok ? "ink" : "plain"} aria-pressed={!!d.ok} onClick={() => set({}, { ok: !d.ok, by: d.by })}>{d.ok ? "Approved" : "Approve"}</Button>}
        {mode !== "manual" && <Button icon="swap" disabled={busy || !canDirect || d.ok} onClick={onDirect}>Direct this line</Button>}
      </div>
      {d.delivery && <p className="text-[15px] text-soft">{d.by === "ai" ? "The director says: " : "Note: "}{d.delivery}</p>}
      {mode === "auto" && <><p className="text-[15px]">{feeling(s.emotion)}, {strength(d.intensity).toLowerCase()}{d.emphasis.length ? `, stressing “${d.emphasis.join("” and “")}”` : ""}.</p><p className="t-small text-soft">To change this line yourself, choose Assisted or Manual.</p></>}
      {own && <>
        <Select label="Feeling" value={s.emotion} options={FEELINGS} onChange={(e) => set({ emotion: e.target.value as Emotion }, {})} hint={local && row?.feelings && !row.feelings.includes(s.emotion) && s.emotion !== "conversational" ? "This voice has no recording in this feeling. It uses the nearest one." : undefined} />
        <Range label="Strength" min={0} max={1} step={0.05} value={d.intensity} show={strength(d.intensity)} onChange={(intensity) => set({}, { intensity }, "int")} />
        <Range label="Speed" min={0.75} max={1.3} step={0.05} value={d.speed || 1} show={d.speed ? `${d.speed.toFixed(2)}×` : "Follows the feeling"} onChange={(speed) => set({}, { speed }, "spd")} />
        <Range label="Pause after" min={0} max={2000} step={50} value={d.pause_after_ms ?? 300} show={d.pause_after_ms === null ? "Follows the feeling" : `${(d.pause_after_ms / 1000).toFixed(2)} s`} onChange={(x) => set({}, { pause_after_ms: x }, "aft")} />
      </>}
      {full && <>
        <Range label="Pause before" min={0} max={1500} step={50} value={d.pause_before_ms} show={d.pause_before_ms ? `${(d.pause_before_ms / 1000).toFixed(2)} s` : "None"} onChange={(x) => set({}, { pause_before_ms: x }, "bef")} />
        <div className="grid grid-cols-2 gap-3"><Select label="Pitch" value={d.pitch} options={PITCHES} onChange={(e) => set({}, { pitch: e.target.value as Pitch })} />
          <Select label="Extra sound" value={d.expression} disabled={!local} options={SOUNDS} onChange={(e) => set({}, { expression: e.target.value as Expression })} /></div>
        {!local && <p className="t-small text-soft">{el ? "ElevenLabs" : "Kokoro"} cannot add laughs, sighs or whispers here. The Filipino voices can.</p>}
        <fieldset><legend className="mb-1.5 text-[15px] font-medium">Words to stress</legend><div className="flex flex-wrap gap-1.5">{words.map((w) => { const on = d.emphasis.includes(w); return <button key={w} type="button" aria-pressed={on} disabled={!on && d.emphasis.length >= 4} onClick={() => set({}, { emphasis: on ? d.emphasis.filter((x) => x !== w) : [...d.emphasis, w] })} className={`min-h-[var(--tap)] rounded-ctl border px-2.5 text-[15px] ${on ? "border-ink bg-ink font-semibold text-wall" : "border-edge bg-sheet"}`}>{w}</button>; })}</div></fieldset>
        <Select label="Language" value={d.language || "Taglish"} options={[["Filipino", "Filipino"], ["Taglish", "Taglish"], ["English", "English"]]} onChange={(e) => set({}, { language: e.target.value })} />
        <Range label="Fit into" min={0} max={20} step={0.5} value={d.target_duration_seconds} show={d.target_duration_seconds ? `${d.target_duration_seconds} s, if it still sounds natural` : "As long as it needs"} onChange={(x) => set({}, { target_duration_seconds: x }, "tgt")} />
      </>}
      {own && <>
        <Select label="Who says it" value={s.speaker ?? ""} options={[["", "Narrator"], ...people.map((x) => [x, x] as const), ...(s.speaker && !people.includes(s.speaker) ? [[s.speaker, s.speaker] as const] : []), ["+", "Someone new…"]]} onChange={(e) => (e.target.value === "+" ? setName(true) : set({ speaker: e.target.value || undefined }))} />
        {s.speaker && <Select label={`Voice of ${s.speaker}`} value={audio.cast?.[s.speaker]?.voice ?? audio.voice} options={voices.map((x) => [x.id, x.name] as const)} onChange={(e) => onCast(s.speaker!, e.target.value)} hint="Used for every line of this character, also in the next episodes." />}
        <div><p className="mb-1.5 text-[15px] font-medium">Use this feeling, pace and pitch for</p><div className="flex flex-wrap gap-2">{scenes > 1 && <Button onClick={() => onCopy("scene")}>This scene</Button>}<Button onClick={() => onCopy("video")}>The whole video</Button></div></div>
        {name && <NewPerson onClose={() => setName(false)} onAdd={(x) => { onCast(x, audio.cast?.[x]?.voice ?? audio.voice); set({ speaker: x }); setName(false); }} />}
      </>}
      {full && <p className="t-small text-soft">Pitch, stress and loudness are added to the recording afterwards, so keep them small. {local ? "Feelings come from recordings of this voice; laughs, sighs and whispers are its own." : el ? "Feelings change how steady and expressive the voice is." : "Feelings change the pace and the pauses."}</p>}
    </div>
  );
}

function Check({ info, ok }: { info: LineAudio["info"]; ok: boolean }) {
  const bad = info.notes.length > 0 && !ok; if (!info.checked && !bad) return <p className="t-small text-soft">Recorded, but not checked: the checking model is not installed.</p>;
  return <div className="text-[15px]"><p className={`flex gap-1.5 font-medium ${bad ? "text-warn" : "text-good"}`}><Icon n={bad ? "warn" : "check"} size={18} className="mt-0.5" />{bad ? info.notes.join(". ") + "." : "The words are clear"}{info.tries > 1 ? ` (${info.tries} tries)` : ""}</p>{bad && info.heard && <p className="mt-1 text-soft">Heard: “{info.heard}”</p>}<p className="t-small mt-1 text-soft">This checks words, sound and pace. Whether the feeling is right is for you to hear.</p></div>;
}

function NewPerson({ onClose, onAdd }: { onClose: () => void; onAdd: (n: string) => void }) {
  const [t, setT] = useState(""); const ok = t.trim().length > 0 && t.trim() !== "+";
  return <Dialog title="Who says it?" width={380} onClose={onClose} foot={<><Button onClick={onClose}>Cancel</Button><Button look="ink" disabled={!ok} onClick={() => onAdd(t.trim())}>Add</Button></>}><Input data-first label="Name of the character" maxLength={40} value={t} onChange={(e) => setT(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && ok) onAdd(t.trim()); }} /></Dialog>;
}

/** Every character who speaks, with the voice that plays them. */
function People({ st, audio, voices, onCast }: { st: VideoState; audio: Audio; voices: VoiceList["voices"]; onCast: (who: string, voice: string) => void }) {
  const { toast } = useApp(); const s = useSpeak(useCallback((m: string) => toast(m, { bad: true }), [toast])); const list = st.script?.sentences ?? []; const who = [...new Set(list.map((x) => x.speaker).filter((x): x is string => !!x))];
  if (!who.length) return null;
  return (
    <section aria-labelledby="w-c" className="border-t border-line pt-4"><h3 id="w-c" className="font-semibold">Characters</h3><p className="t-small mt-0.5 mb-3 text-soft">The voice above is the narrator’s. A voice you choose here stays with that character.</p>
      <ul className="space-y-3">{who.map((w) => { const v = audio.cast?.[w]?.voice || ""; const mine = list.filter((x) => x.speaker === w); return (
        <li key={w} className="flex items-end gap-2"><Select wrap="min-w-0 flex-1" label={`${w}, ${mine.length === 1 ? "1 line" : `${mine.length} lines`}`} value={v} options={[...(v && voices.some((x) => x.id === v) ? [] : [[v, "Same as the narrator"] as const]), ...voices.map((x) => [x.id, x.name] as const)]} onChange={(e) => onCast(w, e.target.value)} />
          <IconButton icon={s.on === w ? "stop" : "play"} busy={s.busy === w} disabled={!voices.length} label={s.on === w ? "Stop" : `Listen to ${w}`} onClick={() => (s.on === w ? s.stop() : void s.speak(w, { ...audio, voice: v || audio.voice }, mine[0].text, mine[0].emotion, 0, st.config.language))} /></li>); })}</ul>
    </section>
  );
}

export type Preset = { audio: Pick<Audio, "provider" | "voice" | "speed" | "pause"> };
/** The voice of the whole video, and saved ways of speaking. */
function Whole({ st, audio, setAudio, voices, onCast }: { st: VideoState; audio: Audio; setAudio: (a: Audio) => void; voices: VoiceList["voices"]; onCast: (who: string, voice: string) => void }) {
  const { toast } = useApp(); const [l, setL] = useState<Named<Preset>[]>([]); const [naming, setNaming] = useState(false); const [t, setT] = useState("");
  const load = useCallback(() => api<Named<Preset>[]>("/voice-presets").then(setL, () => {}), []); useEffect(() => { void load(); }, [load]);
  const same = l.find((x) => (["provider", "voice", "speed", "pause"] as const).every((k) => x.data.audio?.[k] === audio[k]));
  /** A service or voice the person picks stays. Another service has other voices, so its characters start without one. */
  const change = (a: Audio) => { const other = a.provider !== audio.provider; const far = other && !(a.provider.startsWith("omnivoice") && audio.provider.startsWith("omnivoice")); setAudio({ ...a, ...(other || (audio.voice && a.voice !== audio.voice) ? { picked: true } : {}), ...(far && a.cast ? { cast: Object.fromEntries(Object.entries(a.cast).map(([k, x]) => [k, { ...x, voice: "" }])) } : {}) }); };
  const save = async () => { try { await api("/voice-presets", { body: { name: t, data: { audio: { provider: audio.provider, voice: audio.voice, speed: audio.speed, pause: audio.pause } } } }); setNaming(false); setT(""); void load(); toast("Voice saved"); } catch (e) { toast(message(e), { bad: true }); } };
  return (
    <div className="space-y-4">
      {l.length > 0 && <Select label="Saved voices" value={same?.id ?? ""} options={[["", "Choose…"], ...l.map((x) => [x.id, x.name] as const)]} onChange={(e) => { const x = l.find((y) => y.id === e.target.value); if (x) change({ ...audio, ...x.data.audio }); }} />}
      <VoiceFields value={audio} language={st.config.language} type={st.type} onChange={change} />
      <People st={st} audio={audio} voices={voices} onCast={onCast} />
      <div className="flex flex-wrap gap-2">{!same && <Button disabled={!audio.voice} onClick={() => setNaming(true)}>Save this voice</Button>}<a className="btn" href="/settings?s=voice">Voice library</a></div>
      {naming && <Dialog title="Save this voice" width={380} onClose={() => setNaming(false)} foot={<><Button onClick={() => setNaming(false)}>Cancel</Button><Button look="ink" disabled={!t.trim()} onClick={() => void save()}>Save</Button></>}><Input data-first label="Name" maxLength={80} value={t} onChange={(e) => setT(e.target.value)} hint="Keeps the voice, its speed and its pauses, to use in other videos." /></Dialog>}
    </div>
  );
}
