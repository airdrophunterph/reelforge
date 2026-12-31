"use client";
import { useState } from "react";
import { api, message } from "@/lib/api";
import { WRITERS } from "@/lib/catalog";
import { useApp } from "./App";
import { useComputer } from "./useComputer";
import { Button, Icon, Input, Notice, Select } from "./ui";

/** Pick an AI writer, add what it needs, and test it, in one step. Writers found on this computer come first and need nothing. */
export default function WriterSetup({ onDone, skip = [] }: { onDone: (name: string) => void; skip?: string[] }) {
  const [signingIn, setSigningIn] = useState(false);
  const { loadConns } = useApp(); const c = useComputer(3000); const [picked, setPicked] = useState<string | null>(null);
  const [key, setKey] = useState(""); const [addr, setAddr] = useState(""); const [model, setModel] = useState(""); const [err, setErr] = useState(""); const [fieldErr, setFieldErr] = useState(""); const [busy, setBusy] = useState(false);
  if (!c || !c.connected) return <p role="status" className="py-4 text-soft">Looking for AI writers on this computer…</p>;
  const here = (id: string) => c.connected && (id === "claude_cli" ? c.caps.claude : id === "codex_cli" ? c.caps.codex : id === "ollama" && c.caps.ollama.length > 0);
  const ids = Object.keys(WRITERS).filter((i) => !skip.includes(i)).sort((a, b) => Number(here(b)) - Number(here(a)));
  const p = picked ?? ids.find(here) ?? ids[0]; const w = WRITERS[p]; const mdl = model || c.caps.ollama[0] || "";
  const connect = async (e: React.FormEvent, login = false) => {
    e.preventDefault(); setErr(""); setFieldErr("");
    if (w.needs === "key" && !key.trim()) return setFieldErr("Paste the key first.");
    setBusy(true);
    try {
      if (login) {
        setSigningIn(true);
        await api("/computer/signin/" + p, { method: "POST" });
        setSigningIn(false);
      }
      const { id } = await api<{ id: string }>("/connections", { body: { kind: "brain", provider: p, secret: key, endpoint: p === "ollama" ? addr : "", model: p === "ollama" ? mdl : "" } });
      if (p === "ollama" && !mdl) { const l = await api<string[]>(`/connections/${id}/models`); if (!l.length) throw new Error("Ollama answered, but it has no models yet. Add one in the Ollama app, then try again."); await api("/connections", { body: { kind: "brain", provider: p, endpoint: addr, model: l[0] } }); }
      const t = await api<{ ok: boolean; error?: string }>(`/connections/${id}/test`, { method: "POST" }); await loadConns();
      if (t.ok) { setKey(""); onDone(w.name); } else setErr(t.error || "It did not answer.");
    } catch (x) { setErr(message(x)); } finally { setSigningIn(false); setBusy(false); }
  };
  return (
    <form onSubmit={connect} noValidate>
      <fieldset className="rows" disabled={busy}><legend className="sr-only">AI writer</legend>{ids.map((i) => (
        <div key={i} className="row">
          <label className="flex min-h-16 cursor-pointer items-center gap-4 py-3 has-focus-visible:outline-2 has-focus-visible:outline-ink">
            <input type="radio" name="writer" value={i} checked={p === i} onChange={() => { setPicked(i); setErr(""); setFieldErr(""); setKey(""); }} className="size-5 shrink-0" />
            <span className="min-w-0 flex-1"><span className="flex flex-wrap items-baseline gap-x-3 font-semibold">{WRITERS[i].name}{here(i) && <span className="t-small flex items-center gap-1 font-medium text-good"><Icon n="check" size={14} />Found on this computer</span>}</span><span className="block text-[15px] text-soft">{WRITERS[i].line}</span></span>
          </label>
          {p === i && <div className="space-y-4 pb-5 pl-9">
            {w.needs === "signin" && !c.canSignIn && c.connected && !here(i) && <p className="text-soft">{w.name} was not found on this computer. Install it and sign in there. It appears here by itself.</p>}
            {w.needs === "key" && <Input label="Key" type="password" autoComplete="off" spellCheck={false} value={key} error={fieldErr} onChange={(e) => setKey(e.target.value)} hint="Stored encrypted, and never shown again." />}
            {i === "ollama" && (c.caps.ollama.length > 0 ? <Select label="Model" value={mdl} onChange={(e) => setModel(e.target.value)} options={c.caps.ollama.map((m) => [m, m] as const)} /> : <p className="text-soft">Ollama was not found. Open the Ollama app and it appears here by itself.</p>)}
            {i === "ollama" && <details><summary className="link w-fit text-[15px] text-soft">Use another address</summary><Input wrap="mt-3" label="Address" inputMode="url" placeholder="http://127.0.0.1:11434" value={addr} onChange={(e) => setAddr(e.target.value)} /></details>}
            {err && <Notice kind="bad" title={`${w.name} did not connect`}>{err}</Notice>}
            {w.needs === "signin" && c.canSignIn && <>
              <p className="text-soft" role="status">{signingIn ? "Preparing the AI tool. Finish signing in through your browser, then return here." : here(i) ? "Already signed in? Choose Connect and test." : "ReelForge downloads the official command-line tool for this computer and opens sign-in in your browser."}</p>
              <Button look={here(i) ? "quiet" : "ink"} type="button" busy={signingIn} onClick={(e) => void connect(e, true)}>Sign in with {i === "codex_cli" ? "ChatGPT" : "Claude"}</Button>
            </>}
            {(w.needs !== "signin" || here(i) || !c.canSignIn) && <Button look="ink" type="submit" busy={busy && !signingIn} disabled={w.needs === "signin" && !here(i)}>{busy && !signingIn ? "Testing…" : "Connect and test"}</Button>}
          </div>}
        </div>))}</fieldset>
    </form>
  );
}
