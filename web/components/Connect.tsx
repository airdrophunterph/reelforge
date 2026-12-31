"use client";
import { useEffect, useState } from "react";
import { api, message } from "@/lib/api";
import { useApp } from "./App";
import { Button } from "./ui";

/** Web version only: links this computer. The app opens from the link, asks once, and connects by itself. */
export default function Connect() {
  const { me } = useApp(); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false); const [slow, setSlow] = useState(false);
  useEffect(() => { if (!busy) return; const t = setTimeout(() => setSlow(true), 9000); return () => clearTimeout(t); }, [busy]);
  if (!me?.hosted || me.connected) return null;
  const go = async () => {
    setErr(""); setSlow(false); setBusy(true);
    try { const { code } = await api<{ code: string }>("/devices/pair", { method: "POST" }); location.href = `reelforge://connect?server=${encodeURIComponent(location.origin)}&code=${code}`; } catch (e) { setErr(message(e)); setBusy(false); }
  };
  return (
    <section className="max-w-[560px]">
      <h1 className="t-title">Connect your computer</h1>
      <p className="mt-4 text-soft">Your projects and videos are kept on your own computer, and it makes them too. This website only shows them, so your computer has to be on with Reelforge open.</p>
      <Button look="mark" big className="mt-7 max-md:hidden" busy={busy && !slow} onClick={() => void go()}>{busy && !slow ? "Waiting for the app…" : "Connect this computer"}</Button>
      <p className="mt-7 font-medium md:hidden">Open this website on that computer and press Connect there. Then this phone shows your videos too.</p>
      <p className="mt-4 text-[15px] text-soft">Connected before? Open Reelforge on that computer. This page carries on by itself.</p>
      {slow && <p role="status" className="mt-4 font-medium">Nothing opened? Install the Reelforge app on this computer, open it once, then press Connect again.</p>}
      {err && <p role="alert" className="mt-4 font-medium text-bad">{err}</p>}
    </section>
  );
}
