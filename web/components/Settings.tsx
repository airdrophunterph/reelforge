"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, message } from "@/lib/api";
import { LANGUAGES, LENGTHS, PLATFORMS, SHAPES, SUBTITLES, TONES, TYPES, VOICES, WRITERS } from "@/lib/catalog";
import { SETTINGS } from "@/lib/settings";
import type { Audio, BrandData, Config, Connection, Defaults, Named } from "@/lib/types";
import { useApp } from "./App";
import { ago } from "@/lib/story";
import Connect from "./Connect";
import Load from "./Load";
import { useComputer } from "./useComputer";
import { Button, Dialog, Icon, IconButton, Input, Notice, Segmented, Select, Skeleton, Textarea } from "./ui";
import VoiceLibrary from "./VoiceLibrary";
import VoiceFields from "./VoiceFields";
import {PlanMeter} from "./PlanMeter";
import WriterSetup from "./WriterSetup";

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export default function Settings() {
  const q = useSearchParams(); const [find, setFind] = useState(""); const s = q.get("s"); const cur = SETTINGS.find((x) => x.id === s);
  const w = find.trim().toLowerCase().split(/\s+/).filter(Boolean); const list = SETTINGS.filter((x) => w.every((t) => `${x.title} ${x.line} ${x.words}`.toLowerCase().includes(t)));
  const shown = cur ?? SETTINGS[0]; const Body = { writer: Writer, voice: Voice, defaults: DefaultsForm, brand: Brand, look: Look, account: Account, computer: Computer }[shown.id]!; const { me } = useApp(); const away = !!me?.hosted && !me.connected && !["look", "account"].includes(shown.id);
  return (
    <div className="grid gap-x-12 md:grid-cols-[230px_minmax(0,1fr)] lg:grid-cols-[260px_minmax(0,1fr)]">
      <div className={`md:sticky md:top-9 md:self-start ${cur ? "max-md:hidden" : ""}`}>
        <h1 className="t-title">Settings</h1>
        <Input wrap="mt-5" label="Search settings" hideLabel type="search" placeholder="Search settings…" value={find} onChange={(e) => setFind(e.target.value)} />
        <nav aria-label="Settings" className="mt-4 max-md:[&>a]:border-t max-md:[&>a]:border-line">{list.map((x) => { const on = x.id === shown.id; return (
          <Link key={x.id} href={`/settings?s=${x.id}`} aria-current={on ? "page" : undefined} className={`flex items-center gap-3 rounded-ctl py-3 md:px-3 md:py-2.5 ${on ? "md:bg-sheet md:font-semibold" : "hover:bg-sheet"}`}><span className="min-w-0 flex-1"><span className="block font-semibold md:font-[inherit]">{x.title}</span><span className="block text-[14px] font-normal text-soft">{x.line}</span></span><Icon n="right" size={16} className="text-soft md:hidden" /></Link>); })}
          {!list.length && <p className="py-3 text-soft">No setting matches “{find}”. <button className="link" onClick={() => setFind("")}>Show all</button></p>}</nav>
      </div>
      {cur && <h1 className="sr-only md:hidden">Settings</h1>}
      <section aria-labelledby="s-h" className={`min-w-0 max-w-[640px] ${cur ? "" : "max-md:hidden"}`}>
        <div className="mb-1 flex items-center gap-1"><Link href="/settings" aria-label="All settings" className="btn btn-quiet btn-icon -ml-3 md:hidden"><Icon n="left" /></Link><h2 id="s-h" className="t-title md:text-[24px]">{shown.title}</h2></div>
        {away ? <Connect /> : <Body key={shown.id} />}
      </section>
    </div>
  );
}

function Conn({ c, only }: { c: Connection; only: boolean }) {
  const { loadConns, toast, confirm } = useApp(); const [busy, setBusy] = useState(false); const [models, setModels] = useState<string[] | null>(null); const [more, setMore] = useState(false);
  const name = (c.kind === "brain" ? WRITERS[c.provider]?.name : VOICES[c.provider]?.name) ?? c.provider;
  useEffect(() => { if (!more || c.kind !== "brain") return; let live = true; api<string[]>(`/connections/${c.id}/models`).then((m) => live && setModels(m), () => live && setModels([])); return () => { live = false; }; }, [more, c.id, c.kind]);
  const run = async (f: () => Promise<unknown>, ok?: string) => { setBusy(true); try { await f(); await loadConns(); if (ok) toast(ok); } catch (e) { toast(message(e), { bad: true }); } setBusy(false); };
  const test = () => run(async () => { const r = await api<{ ok: boolean; error?: string }>(`/connections/${c.id}/test`, { method: "POST" }); if (r.ok) toast(`${name} is working`); });
  const st = { ok: ["check", "Working", "text-good"], failed: ["warn", "Not answering", "text-bad"], untested: ["clock", "Not tested yet", "text-soft"] } as const; const [i, t, col] = st[c.status];
  return (
    <li className="row py-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3"><div className="min-w-0 flex-1 basis-48"><h3 className="t-sub">{name}{c.isDefault && !only && <span className="t-small ml-2 rounded-ctl bg-mark px-1.5 py-0.5 font-medium text-markink">In use</span>}</h3><p className={`mt-0.5 flex items-center gap-1.5 text-[14px] font-medium ${col}`}><Icon n={i} size={16} />{t}{c.model && <span className="truncate font-normal text-soft">{c.model}</span>}</p></div>
        <div className="flex gap-2">{!c.isDefault && <Button disabled={busy} onClick={() => run(() => api(`/connections/${c.id}/default`, { method: "POST" }), `Reelforge now uses ${name}`)}>Use this one</Button>}<Button busy={busy} onClick={test}>Test</Button><IconButton icon={more ? "up" : "down"} label={`${more ? "Hide" : "Show"} details of ${name}`} aria-expanded={more} onClick={() => setMore(!more)} /></div></div>
      {c.status === "failed" && <p className="mt-3 max-w-prose break-words text-[15px]">{c.statusDetail}</p>}
      {more && <div className="mt-4 space-y-4">
        {c.kind === "brain" && (models === null ? <p role="status" className="text-soft">Loading models…</p> : models.filter(Boolean).length > 0 && <Select label="Model" value={c.model} hint={c.provider.endsWith("_cli") ? "Leave on the plan’s own choice unless you need a certain one." : undefined} options={models.map((m) => [m, m ? cap(m) : "The plan’s own choice"] as const)} onChange={(e) => { const model = e.target.value; void run(() => api("/connections", { body: { kind: c.kind, provider: c.provider, model, endpoint: c.endpoint } }), "Model changed"); }} />)}
        <p className="t-small text-soft">{c.kind === "brain" ? `Asked ${c.calls.toLocaleString()} times, about ${Math.round((c.tokensIn + c.tokensOut) / 1000).toLocaleString()} thousand tokens` : `${c.charsSpoken.toLocaleString()} characters spoken through Reelforge`}</p>
        <Button look="bad" icon="trash" onClick={async () => { if (await confirm({ title: `Remove ${name}?`, danger: true, yes: "Remove", body: c.hasKey ? "The saved key is deleted from this computer. You would need to paste it again to reconnect." : "You can connect it again at any time." })) await run(() => api(`/connections/${c.id}`, { method: "DELETE" }), `${name} removed`); }}>Remove</Button></div>}
    </li>
  );
}

function Writer() {
  const { conns, toast } = useApp(); const [add, setAdd] = useState(false); const mine = (conns ?? []).filter((c) => c.kind === "brain");
  return (<><p className="max-w-prose text-soft">It writes your scripts and plans the scenes. It never sees your other files.</p>
    {mine.length > 0 && <ul className="rows mt-5">{mine.map((c) => <Conn key={c.id} c={c} only={mine.length === 1} />)}</ul>}
    {mine.filter(c=>["claude_cli","codex_cli"].includes(c.provider)).map(c=><div className="mt-4 max-w-md rounded-ctl border border-line p-4" key={c.id}><PlanMeter id={c.id}/></div>)}
    {mine.length > 0 && !add ? mine.length < Object.keys(WRITERS).length && <Button className="mt-5" icon="plus" onClick={() => setAdd(true)}>Connect another</Button> : <div className="mt-8">{mine.length > 0 && <h3 className="t-sub mb-2">Connect another</h3>}<WriterSetup skip={mine.filter((c) => c.status === "ok").map((c) => c.provider)} onDone={(n) => { setAdd(false); toast(`${n} is connected`); }} /></div>}</>);
}

function Voice() {
  const pc = useComputer(); const { conns, loadConns, toast } = useApp(); const [key, setKey] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false); const el = conns?.find((c) => c.provider === "elevenlabs");
  const save = async (e: React.FormEvent) => { e.preventDefault(); setErr(""); if (!key.trim()) return setErr("Paste the key first."); setBusy(true); try { const { id } = await api<{ id: string }>("/connections", { body: { kind: "voice", provider: "elevenlabs", secret: key } }); const t = await api<{ ok: boolean; error?: string }>(`/connections/${id}/test`, { method: "POST" }); await loadConns(); if (t.ok) { setKey(""); toast("ElevenLabs is connected"); } else setErr(t.error || "The key was not accepted."); } catch (x) { setErr(message(x)); } setBusy(false); };
  return (<><p className="max-w-prose text-soft">The Filipino voices and Kokoro are free and run on this computer. ElevenLabs is optional, and billed by ElevenLabs.</p>
    <ul className="rows mt-5"><li className="row flex items-center gap-4 py-4"><div className="flex-1"><h3 className="t-sub">Kokoro</h3><p className="text-[15px] text-soft">{VOICES.kokoro.line}</p></div><span className="flex items-center gap-1.5 text-[14px] font-medium text-good"><Icon n="check" size={16} />Built in</span></li>{(["omnivoice-fil", "omnivoice"] as const).map((x) => <li key={x} className="row flex items-center gap-4 py-4"><div className="flex-1"><h3 className="t-sub">{VOICES[x].name}</h3><p className="text-[15px] text-soft">{VOICES[x].line}</p></div>{(x === "omnivoice" ? pc?.caps.omni : pc?.caps.filipino) ? <span className="flex shrink-0 items-center gap-1.5 text-[14px] font-medium text-good"><Icon n="check" size={16} />Installed</span> : <span className="shrink-0 text-[14px] text-soft">Not installed</span>}</li>)}{el && <Conn c={el} only />}</ul>
    {pc && !pc.caps.filipino && <p className="mt-3 text-[15px] text-soft">To install the local voices, run <code className="rounded-ctl bg-well px-1">voice/fetch.sh</code> in the Reelforge folder. It downloads about 8 GB once.</p>}
    <VoiceLibrary />
    {(!el || el.status === "failed") && <form onSubmit={save} noValidate className="mt-8 space-y-4"><h3 className="t-sub">{el ? "Replace the ElevenLabs key" : "Add ElevenLabs"}</h3><Input label="Key" type="password" autoComplete="off" value={key} error={err} onChange={(e) => setKey(e.target.value)} hint="From your ElevenLabs profile, under API keys. Stored encrypted on this computer. ElevenLabs bills your balance per character." /><Button look="ink" type="submit" busy={busy}>Connect and test</Button></form>}
    <p className="mt-8 text-[15px] text-soft">Which voice new videos use is set in <Link className="link" href="/settings?s=defaults">New video defaults</Link>.</p></>);
}

const BASE_AUDIO: Audio = { provider: "kokoro", voice: "af_heart", speed: 1, pause: 0 };
function DefaultsForm() {
  const { me, saveMe, toast } = useApp(); const [d, setD] = useState<Defaults>(me!.prefs.defaults ?? {}); const [busy, setBusy] = useState(false); const [dirty, setDirty] = useState(false); const [kits, setKits] = useState<Named<BrandData>[]>([]);
  useEffect(() => { void api<Named<BrandData>[]>("/brand-kits").then(setKits).catch(() => {}); }, []);
  useEffect(() => { if (!dirty) return; const f = (e: BeforeUnloadEvent) => e.preventDefault(); addEventListener("beforeunload", f); return () => removeEventListener("beforeunload", f); }, [dirty]);
  const up = useCallback((x: Partial<Defaults>) => { setDirty(true); setD((o) => ({ ...o, ...x })); }, []); const cfg = (k: keyof Config, v: string) => up({ config: { ...d.config, [k]: v } }); const c = d.config ?? {}; const setAudio = useCallback((audio: Audio) => up({ audio }), [up]);
  const save = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); try { await saveMe({ prefs: { defaults: d } }); setDirty(false); toast("Defaults saved"); } catch (x) { toast(message(x), { bad: true }); } setBusy(false); };
  return (
    <form onSubmit={save} className="space-y-9"><p className="max-w-prose text-soft">You can still change any of this inside a video. Videos you already made stay as they are.</p>
      <fieldset className="grid gap-4 md:grid-cols-2"><legend className="t-sub mb-3">Story</legend>
        <Select label="Type" value={d.type ?? "Explainer"} onChange={(e) => up({ type: e.target.value })} options={TYPES.map((t) => [t, t] as const)} /><Select label="Language" value={c.language ?? "English"} onChange={(e) => cfg("language", e.target.value)} options={LANGUAGES} />
        <Select label="Tone" value={c.tone ?? "friendly"} onChange={(e) => cfg("tone", e.target.value)} options={TONES.map((t) => [t, cap(t)] as const)} /><Select label="Length" value={c.duration ?? "30"} onChange={(e) => cfg("duration", e.target.value)} options={LENGTHS} />
        <Input wrap="md:col-span-2" label="Who it is for" value={c.audience ?? ""} placeholder="For example, busy parents…" onChange={(e) => cfg("audience", e.target.value)} /><Select label="Where you post" value={c.platform ?? PLATFORMS[0]} onChange={(e) => cfg("platform", e.target.value)} options={PLATFORMS.map((t) => [t, t] as const)} />
        <Select label="Brand voice" value={d.brand?.id ?? ""} onChange={(e) => { const k = kits.find((x) => x.id === e.target.value); up({ brand: k ? { id: k.id, name: k.name, ...k.data } : null }); }} options={[["", "None"], ...kits.map((k) => [k.id, k.name] as const)]} /></fieldset>
      <fieldset className="grid gap-4 md:grid-cols-2"><legend className="t-sub mb-3">Picture</legend><Select label="Shape" value={c.aspect ?? "9:16"} onChange={(e) => cfg("aspect", e.target.value)} options={SHAPES} /><Select label="Quality" value={c.resolution ?? "720p"} onChange={(e) => cfg("resolution", e.target.value)} options={[["720p", "720p, faster"], ["1080p", "1080p, sharper"]]} />
        <div className="md:col-span-2"><span className="mb-1.5 block text-[15px] font-medium">Subtitles</span><Segmented label="Subtitles" value={d.subtitles?.style ?? "classic"} onChange={(v) => up({ subtitles: { style: v as "classic" } })} options={SUBTITLES} /></div></fieldset>
      <fieldset><legend className="t-sub mb-3">Voice</legend><VoiceFields value={d.audio ?? BASE_AUDIO} language={c.language} onChange={setAudio} /></fieldset>
      <div className="flex items-center gap-4"><Button look="ink" type="submit" busy={busy}>Save defaults</Button>{dirty && <span className="text-[15px] text-soft">Not saved yet</span>}</div>
    </form>
  );
}

function Brand() {
  const { toast, confirm } = useApp(); const [kits, setKits] = useState<Named<BrandData>[] | null>(null); const [pre, setPre] = useState<Named<Defaults>[] | null>(null); const [edit, setEdit] = useState<{ table: "brand-kits" | "presets"; id?: string; name: string; tone: string; signoff: string } | null>(null); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false); const [bad, setBad] = useState("");
  const load = useCallback(() => Promise.all([api<Named<BrandData>[]>("/brand-kits"), api<Named<Defaults>[]>("/presets")]).then(([a, b]) => { setBad(""); setKits(a); setPre(b); }, (e) => setBad(message(e))), []);
  useEffect(() => { void load(); }, [load]);
  const save = async (e: React.FormEvent) => { e.preventDefault(); if (!edit!.name.trim()) return setErr("Give it a name."); setBusy(true); setErr("");
    try { const body = edit!.table === "presets" ? { name: edit!.name } : { name: edit!.name, data: { tone: edit!.tone, signoff: edit!.signoff } }; await api(`/${edit!.table}${edit!.id ? "/" + edit!.id : ""}`, { method: edit!.id ? "PATCH" : "POST", body }); await load(); setEdit(null); toast("Saved"); } catch (x) { setErr(message(x)); } setBusy(false); };
  const del = async (table: "brand-kits" | "presets", k: { id: string; name: string }) => { if (!(await confirm({ title: `Delete “${k.name}”?`, danger: true, yes: "Delete", body: "Videos that already use it keep their settings. This cannot be undone." }))) return; try { await api(`/${table}/${k.id}`, { method: "DELETE" }); await load(); toast("Deleted"); } catch (x) { toast(message(x), { bad: true }); } };
  const row = (table: "brand-kits" | "presets", k: Named<BrandData & Defaults>, line: string) => <li key={k.id} className="row flex items-center gap-2 py-3"><div className="min-w-0 flex-1"><b className="font-semibold">{k.name}</b><span className="block truncate text-[15px] text-soft">{line}</span></div><IconButton icon="pen" label={`Edit ${k.name}`} onClick={() => { setErr(""); setEdit({ table, id: k.id, name: k.name, tone: k.data.tone ?? "", signoff: k.data.signoff ?? "" }); }} /><IconButton icon="trash" label={`Delete ${k.name}`} onClick={() => void del(table, k)} /></li>;
  if (bad) return <div className="mt-4"><Notice kind="bad" title="These did not load" action={<Button onClick={() => void load()}>Try again</Button>}>{bad}</Notice></div>;
  if (!kits || !pre) return <div className="mt-4"><Skeleton /></div>;
  return (<>
    <h3 className="t-sub mt-5">Brand voices</h3><p className="mt-1 max-w-prose text-soft">How your videos should sound, and the line they end with. The AI writer follows it.</p>
    {kits.length > 0 && <ul className="rows mt-3">{kits.map((k) => row("brand-kits", k as Named<BrandData & Defaults>, k.data.tone || "No tone set"))}</ul>}<Button className="mt-4" icon="plus" onClick={() => { setErr(""); setEdit({ table: "brand-kits", name: "", tone: "", signoff: "" }); }}>New brand voice</Button>
    <h3 className="t-sub mt-12">Presets</h3><p className="mt-1 max-w-prose text-soft">A video’s settings, saved to use again. {pre.length ? "" : "Save one from the Idea stage of any video."}</p>
    {pre.length > 0 && <ul className="rows mt-3">{pre.map((k) => row("presets", k as Named<BrandData & Defaults>, [k.data.type, k.data.config?.language, k.data.config?.duration && `${k.data.config.duration} seconds`].filter(Boolean).join(", ") || "Video settings"))}</ul>}
    {edit && <Dialog title={edit.id ? "Edit" : "New brand voice"} onClose={() => setEdit(null)}><form onSubmit={save} className="space-y-4"><Input data-first label="Name" value={edit.name} error={err} maxLength={80} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />{edit.table === "brand-kits" && <><Textarea label="How it sounds" rows={3} placeholder="Warm, plain, a little funny. Never pushy…" value={edit.tone} onChange={(e) => setEdit({ ...edit, tone: e.target.value })} /><Input label="Closing line" hint="Optional" placeholder="Visit us at…" value={edit.signoff} onChange={(e) => setEdit({ ...edit, signoff: e.target.value })} /></>}<Button look="ink" type="submit" busy={busy}>Save</Button></form></Dialog>}</>);
}

function Look() {
  const { me, saveMe, toast } = useApp();
  return <><p className="mb-5 max-w-prose text-soft">The greys are neutral on purpose, so the colours in your videos look right in both.</p><Segmented label="Theme" value={me!.theme} onChange={(v) => void saveMe({ theme: v as "light" }).catch((e) => toast(message(e), { bad: true }))} options={[["light", "Light"], ["dark", "Dark"], ["system", "Like this device"]]} /></>;
}

function Account() {
  const { me, saveMe, toast, signOut } = useApp(); const [name, setName] = useState(me!.name); const [pw, setPw] = useState({ current: "", next: "" }); const [e, setE] = useState<{ current?: string; next?: string }>({}); const [busy, setBusy] = useState("");
  const saveName = async (x: React.FormEvent) => { x.preventDefault(); setBusy("name"); try { await saveMe({ name }); toast("Name saved"); } catch (y) { toast(message(y), { bad: true }); } setBusy(""); };
  const savePw = async (x: React.FormEvent) => { x.preventDefault(); const bad: typeof e = {}; if (!pw.current) bad.current = "Enter the password you use now."; if (pw.next.length < 8) bad.next = "Use at least 8 characters."; setE(bad); if (bad.current || bad.next) return; setBusy("pw"); try { await api("/me/password", { body: { current: pw.current, new: pw.next } }); setPw({ current: "", next: "" }); toast("Password changed. Other devices are signed out."); } catch (y) { const m = message(y); setE(m.includes("current") ? { current: m } : { next: m }); } setBusy(""); };
  return (<><form onSubmit={saveName} className="mt-4 space-y-4"><Input label="Name" autoComplete="name" value={name} maxLength={80} onChange={(x) => setName(x.target.value)} />{me!.desktop ? <p className="text-soft">This profile belongs to your computer account. Open ReelForge to return to it.</p> : <Input label="Email" value={me!.email} readOnly hint="This is what you sign in with. It cannot be changed yet." />}<Button type="submit" busy={busy === "name"} disabled={name.trim() === me!.name}>Save name</Button></form>
    {!me!.desktop && <><form onSubmit={savePw} noValidate className="mt-12 space-y-4"><h3 className="t-sub">Change password</h3><input type="email" autoComplete="username" value={me!.email} readOnly hidden /><Input label="Current password" type="password" autoComplete="current-password" value={pw.current} error={e.current} onChange={(x) => setPw({ ...pw, current: x.target.value })} /><Input label="New password" type="password" autoComplete="new-password" value={pw.next} error={e.next} hint="8 characters or more. Every other device is signed out." onChange={(x) => setPw({ ...pw, next: x.target.value })} /><Button type="submit" busy={busy === "pw"}>Change password</Button></form>
    <div className="mt-12 border-t border-line pt-6"><Button icon="out" onClick={() => void signOut()}>Sign out</Button></div></>}</>);
}

function Computer() {
  const { toast, confirm } = useApp(); const c = useComputer(4000);
  if (!c) return <div className="mt-4"><Skeleton /></div>;
  const can: [string, string, boolean][] = [["Kokoro", "Free voices", c.caps.kokoro], ["Claude Code", "Writes with your Claude plan", c.caps.claude], ["Codex", "Writes with your ChatGPT plan", c.caps.codex], ["Ollama", "Free models that run here", c.caps.ollama.length > 0]];
  const drop = async (d: { id: string; name: string }) => { if (!(await confirm({ title: `Disconnect ${d.name}?`, yes: "Disconnect", danger: true, body: "This website stops showing its videos. Nothing on that computer is deleted, and you can connect it again at any time." }))) return; try { await api(`/devices/${d.id}`, { method: "DELETE" }); toast("Disconnected"); } catch (e) { toast(message(e), { bad: true }); } };
  const unlink = async () => { if (!(await confirm({ title: "Disconnect from the web version?", yes: "Disconnect", danger: true, body: "Your videos stay here. The website stops showing them until you connect again." }))) return; try { await api("/link", { method: "DELETE" }); toast("Disconnected"); } catch (e) { toast(message(e), { bad: true }); } };
  return (<><p className="max-w-prose text-soft">Voices, scenes and videos are made here, on your own computer. It gets busy while a video renders.</p>
    <div className="mt-6">{!c.connected ? <Notice title="Starting…">The part that makes videos starts by itself. This takes a few seconds.</Notice> : <><p className="mb-6 flex items-center gap-2 font-medium text-good"><Icon n="check" />{c.name ? `${c.name} is ready` : "Ready to make videos"}</p><Load large /></>}</div>
    {c.connected && <><h3 className="t-sub mt-10">What it can use</h3><ul className="rows mt-3">{can.map(([n, d, ok]) => <li key={n} className="row flex items-center gap-4 py-3"><span className="min-w-0 flex-1"><b className="font-semibold">{n}</b><span className="block text-[15px] text-soft">{d}</span></span><span className={`flex items-center gap-1.5 text-[14px] font-medium ${ok ? "text-good" : "text-soft"}`}>{ok && <Icon n="check" size={16} />}{ok ? "Found" : "Not installed"}</span></li>)}</ul></>}
    {c.link && <><h3 className="t-sub mt-10">Web version</h3><div className="mt-3 flex items-center gap-4 border-y border-line py-3"><span className="min-w-0 flex-1"><b className="block truncate font-semibold">{c.link.replace(/^https?:\/\//, "")}</b><span className="block text-[15px] text-soft">Shows the videos on this computer while Reelforge is open</span></span><Button onClick={() => void unlink()}>Disconnect</Button></div></>}
    {c.devices && c.devices.length > 0 && <><h3 className="t-sub mt-10">Connected computers</h3><ul className="rows mt-3">{c.devices.map((d) => <li key={d.id} className="row flex items-center gap-4 py-3"><span className="min-w-0 flex-1"><b className="font-semibold">{d.name}</b><span className="block text-[15px] text-soft">{d.seenAt ? `Last seen ${ago(d.seenAt).toLowerCase()}` : "Never seen"}</span></span><Button onClick={() => void drop(d)}>Disconnect</Button></li>)}</ul></>}</>);
}
