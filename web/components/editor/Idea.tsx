"use client";
import { useEffect, useState } from "react";
import { api, message } from "@/lib/api";
import { LANGUAGES, LENGTHS, lookName, PLATFORMS, TONES, TYPES } from "@/lib/catalog";
import type { BrandData, Config, Defaults, Named, Script, Topic } from "@/lib/types";
import { useApp } from "../App";
import { Thumbs } from "../Look";
import StyleDialog from "../StyleDialog";
import { Button, Dialog, Input, Notice, Segmented, Select, Textarea } from "../ui";
import type { StageProps } from "./Editor";
import { directScript } from "./useVoice";

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export default function Idea({ v, p, st, styles, go, ask, busy }: StageProps) {
  const { writer, toast, confirm } = useApp(); const [picking, setPicking] = useState(false); const [saving, setSaving] = useState(false); const [err, setErr] = useState("");
  const [kits, setKits] = useState<Named<BrandData>[]>([]); const [pre, setPre] = useState<Named<Defaults>[]>([]);
  useEffect(() => { void api<Named<BrandData>[]>("/brand-kits").then(setKits).catch(() => {}); void api<Named<Defaults>[]>("/presets").then(setPre).catch(() => {}); }, []);
  const mode = st.topic.mode ?? "idea"; const topic = (x: Partial<Topic>, key = "") => { setErr(""); v.edit((s) => ({ ...s, topic: { ...s.topic, ...x } }), key); };
  const cfg = (k: keyof Config, x: string, key = "") => v.edit((s) => ({ ...s, config: { ...s.config, [k]: x } }), key);
  const write = async () => {
    if (mode === "page" ? !/^https?:\/\/\S+\.\S+/.test(st.topic.url?.trim() ?? "") : !st.topic.text?.trim()) { setErr(mode === "page" ? "Paste a full link that starts with https://." : mode === "script" ? "Paste your script first." : "Write one sentence about the video first."); document.getElementById(mode === "page" ? "i-url" : "i-text")?.focus(); return; }
    if (st.script?.sentences.length && !(await confirm({ title: "Write a new script?", yes: "Write a new script", body: "It replaces the script and clears the scene plan. The current one stays in History." }))) return;
    const ok = await ask("script", async () => {
if (st.script) await v.keep("Before a new script"); else await v.flush();
      const script = await api<Script>("/ai/script", { body: { project: p.id, type: st.type, topic: v.state().topic, config: st.config, brand: st.brand, audio: st.audio } });
      v.edit((s) => ({ ...s, script, scenes: [] })); if (script.title && /^Untitled/.test(p.title)) v.rename(script.title); await v.flush(); go("script"); return true;
    });
    if (ok && v.state().audio.mode === "auto") await ask("direct", () => directScript(v, p.id)); // the script is already there to read and edit
  };
  const apply = (id: string) => { const x = pre.find((k) => k.id === id); if (!x) return; v.edit((s) => ({ ...s, type: x.data.type ?? s.type, config: { ...s.config, ...x.data.config }, audio: x.data.audio ?? s.audio, subtitles: x.data.subtitles ?? s.subtitles, brand: x.data.brand === undefined ? s.brand : x.data.brand, styles: x.data.styles ?? s.styles })); toast(`“${x.name}” applied`, { action: { label: "Undo", run: v.undo } }); };
  const c = st.config;
  return (
    <div className="mx-auto grid max-w-[1180px] gap-x-14 gap-y-10 px-4 py-6 md:grid-cols-[minmax(0,1fr)_260px] md:px-8 lg:grid-cols-[minmax(0,1fr)_320px] lg:px-11 lg:py-9">
      <section aria-labelledby="i-h"><h2 id="i-h" className="t-head">What it is about</h2>
        <Segmented className="mt-4 max-md:flex" label="Start from" value={mode} onChange={(m) => topic({ mode: m as Topic["mode"] })} options={[["idea", "An idea"], ["script", "My script"], ["page", "A web page"]]} />
        <div className="mt-4 space-y-4">
          {mode === "page" && <Input id="i-url" label="Link" type="url" inputMode="url" placeholder="https://example.com/article" value={st.topic.url ?? ""} error={err} hint="Reelforge reads the page and writes a script from it. Public pages only." onChange={(e) => topic({ url: e.target.value }, "url")} />}
          <Textarea id="i-text" label={mode === "page" ? "What to focus on (optional)" : mode === "script" ? "Your script" : "Your idea"} hideLabel={mode !== "page"} rows={mode === "script" ? 10 : 4} className="p-4 text-[17px] lg:text-[17px]" value={st.topic.text ?? ""} error={mode === "page" ? undefined : err} placeholder={mode === "script" ? "Paste the narration here…" : "Say it like you would to a friend…"} hint={mode === "script" ? "Your words are used exactly as written." : undefined} onChange={(e) => topic({ text: e.target.value }, "text")} />
        </div>
        <fieldset className="mt-8 grid gap-4 md:grid-cols-2"><legend className="t-sub mb-3">How to tell it</legend>
          <Select label="Type" value={st.type} onChange={(e) => v.edit((s) => ({ ...s, type: e.target.value }))} options={TYPES.map((t) => [t, t] as const)} /><Select label="Tone" value={c.tone} onChange={(e) => cfg("tone", e.target.value)} options={TONES.map((t) => [t, cap(t)] as const)} />
          <Select label="Language" value={c.language} onChange={(e) => cfg("language", e.target.value)} options={LANGUAGES} /><Select label="Length" disabled={mode === "script"} value={c.duration} onChange={(e) => cfg("duration", e.target.value)} options={LENGTHS} />
          <Input label="Who it is for" value={c.audience} placeholder="For example, busy parents…" onChange={(e) => cfg("audience", e.target.value, "aud")} /><Select label="Where you post" value={c.platform} onChange={(e) => cfg("platform", e.target.value)} options={PLATFORMS.map((t) => [t, t] as const)} /></fieldset>
        <div className="mt-8">{writer ? <Button look="mark" big className="max-md:w-full" busy={busy === "script"} disabled={!!busy} onClick={() => void write()}>{busy === "script" ? "Writing…" : st.script ? "Write a new script" : "Write the script"}</Button> : <Notice title="No AI writer is connected" action={<a className="btn" href="/settings?s=writer">Connect one</a>}>It is needed to write the script.</Notice>}
          {busy === "script" && <p role="status" className="mt-3 text-soft">This usually takes under a minute. You can stay on this page.</p>}</div>
      </section>
      <aside className="space-y-8 md:border-l md:border-line md:pl-8">
        <section aria-labelledby="i-s"><h2 id="i-s" className="t-sub">Styles</h2><p className="mt-1 text-[15px] text-soft">{st.styles.length ? st.styles.map((s) => lookName(styles.find((x) => x.id === s) ?? s)).join(", ") : "The AI picks the styles that fit your words."}</p>{st.styles.length > 0 && <Thumbs ids={st.styles} />}<Button className="mt-3" onClick={() => setPicking(true)}>{st.styles.length ? "Change styles" : "Choose styles"}</Button></section>
        <section><Select label="Brand voice" value={st.brand?.id ?? ""} hint={kits.length ? undefined : <>Make one in <a className="link" href="/settings?s=brand">Settings</a>.</>} onChange={(e) => { const k = kits.find((x) => x.id === e.target.value); v.edit((s) => ({ ...s, brand: k ? { id: k.id, name: k.name, ...k.data } : null })); }} options={[["", "None"], ...(st.brand && !kits.some((k) => k.id === st.brand!.id) ? [[st.brand.id, st.brand.name] as const] : []), ...kits.map((k) => [k.id, k.name] as const)]} /></section>
        <section aria-labelledby="i-p"><h2 id="i-p" className="t-sub">Preset</h2>{pre.length > 0 && <Select wrap="mt-2" label="Use a preset" hideLabel value="" onChange={(e) => apply(e.target.value)} options={[["", "Use a preset…"], ...pre.map((k) => [k.id, k.name] as const)]} />}<Button className="mt-3" onClick={() => setSaving(true)}>Save these settings</Button></section>
      </aside>
      {picking && <StyleDialog all={styles} value={st.styles} multi onClose={() => setPicking(false)} onSave={(s) => { v.edit((x) => ({ ...x, styles: s })); setPicking(false); }} />}
      {saving && <SavePreset data={{ type: st.type, config: st.config, audio: st.audio, subtitles: st.subtitles, brand: st.brand, styles: st.styles }} onClose={() => setSaving(false)} onDone={(x) => { setPre((l) => [x, ...l]); setSaving(false); toast("Preset saved"); }} />}
    </div>
  );
}

function SavePreset({ data, onClose, onDone }: { data: Defaults; onClose: () => void; onDone: (p: Named<Defaults>) => void }) {
  const [name, setName] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const go = async (e: React.FormEvent) => { e.preventDefault(); if (!name.trim()) return setErr("Give it a name."); setBusy(true); try { const { id } = await api<{ id: string }>("/presets", { body: { name, data } }); onDone({ id, name, data }); } catch (x) { setErr(message(x)); setBusy(false); } };
  return <Dialog title="Save as a preset" onClose={onClose}><form onSubmit={go} className="space-y-4"><p className="text-soft">Keeps the type, tone, length, voice, subtitles and styles, so another video can start from them.</p><Input data-first label="Name" value={name} maxLength={80} error={err} onChange={(e) => { setName(e.target.value); setErr(""); }} /><Button look="ink" type="submit" busy={busy}>Save preset</Button></form></Dialog>;
}
